"""Instruments synthesised from timbre *descriptors* (profiles/<module>-timbre.json).

Every waveform here is generated from scratch with our own oscillators and noise:
- additive partials whose levels come from the 12-value harmonic fingerprint, or from a
  spectral tilt fitted to the measured centroid;
- detuned voices whose spread comes from the measured ensemble width;
- vowel-formant weighting for choir-like "aah" pads;
- filtered noise for drums, shaped by the measured band energies and envelope times.

The reference audio is never resampled, cropped or reconstructed. Only the descriptor numbers
(rates, bit depths, loop lengths, envelope times, fingerprints) are used.
"""
from __future__ import annotations

import json
import math
import os

import numpy as np

from . import synth
from .synth import Instrument, _norm, _svf

PROFILE_DIR = os.path.join(os.path.dirname(__file__), "..", "profiles")
_profiles: dict = {}


def desc(module_stem: str, inst_id: str) -> dict:
    if module_stem not in _profiles:
        with open(os.path.join(PROFILE_DIR, f"{module_stem}-timbre.json"), encoding="utf-8") as fh:
            _profiles[module_stem] = {e["id"]: e for e in json.load(fh)["instruments"]}
    return _profiles[module_stem][inst_id]


def _midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def _harm_lin(d, n=48, base_hz=262.0, rate=22050):
    """Partial amplitudes 1..n from the fingerprint (dB). Above the 12th, continue the measured
    slope of harmonics 7-12. If the fingerprint is unusable, fit a 1/h^p tilt to the centroid."""
    hd = d.get("harmonics_db")
    if hd and d.get("f0_reliable", True):
        vals = [None if v is None else 10 ** (v / 20) for v in hd]
        known = [(i + 1, v) for i, v in enumerate(vals) if v is not None]
        tail = [(h, v) for h, v in known if h >= 7 and v > 1e-4]
        if len(tail) >= 2:
            hs, vs = zip(*tail)
            p = -np.polyfit(np.log(hs), np.log(vs), 1)[0]
            p = float(min(4.0, max(1.0, p)))
        else:
            p = 2.0
        last_h, last_v = known[-1]
        amps = []
        for h in range(1, n + 1):
            if h <= len(vals) and vals[h - 1] is not None:
                amps.append(vals[h - 1])
            else:
                amps.append(last_v * (last_h / h) ** p if h > last_h else 0.0)
    else:
        target = (d.get("centroid_hz") or 600) / base_hz
        best = None
        for p in np.linspace(0.6, 3.5, 30):
            a = np.array([h ** -p for h in range(1, n + 1)])
            c = float((np.arange(1, n + 1) * a ** 2).sum() / (a ** 2).sum())
            if best is None or abs(c - target) < best[0]:
                best = (abs(c - target), a)
        amps = list(best[1])
    out = []
    for h, a in enumerate(amps, 1):
        out.append(a if h * base_hz < rate * 0.45 else 0.0)
    return np.array(out)


def _formant_gain(f, vowel="ah"):
    F = {"ah": [(730, 90, 1.0), (1090, 110, 0.5), (2440, 160, 0.25)],
         "oo": [(300, 60, 1.0), (870, 90, 0.3), (2240, 150, 0.1)]}[vowel]
    g = 0.04
    for fc, bw, a in F:
        g += a / (1 + ((f - fc) / bw) ** 2)
    return g


def _loop_partials(rate, L, cycles, amps, detune_cycles, rng, freqs_mult=None, gain_fn=None):
    t = np.arange(L) / L
    out = np.zeros(L)
    for d in detune_cycles:
        mults = freqs_mult or [1]
        for mlt in mults:
            for h, a in enumerate(amps, 1):
                if a <= 1e-5:
                    continue
                k = int(round((cycles + d) * mlt)) * h if mlt == 1 else int(round(cycles * mlt + d)) * h
                f = k * rate / L
                if f >= rate * 0.45:
                    continue
                g = gain_fn(f) if gain_fn else 1.0
                out += a * g * np.sin(2 * np.pi * k * t + rng.uniform(0, 2 * np.pi))
    return out


def _detunes(cycles, width_cents, voices):
    if voices <= 1:
        return [0]
    spread = cycles * (2 ** (width_cents / 2 / 1200) - 1)
    ds = sorted({int(round(spread * x)) for x in np.linspace(-1, 1, voices)})
    return ds if len(ds) > 1 else [0, 1]


def _xm_env(d, bpm, attack_override=None, sustain=True):
    """Volume envelope (XM ticks at speed-independent tick length 2.5/bpm s)."""
    tick = 2500.0 / bpm
    att = attack_override if attack_override is not None else d.get("attack_ms") or 0
    sus_db = d.get("sustain_db")
    sus = 64 if sus_db is None else max(8, min(64, int(round(64 * 10 ** (sus_db / 20) / 10 ** (-1 / 20)))))
    a_t = max(1, int(round(att / tick)))
    pts = [(0, 0 if att > 30 else 64), (a_t, 64)]
    dec = d.get("decay_ms") or 0
    if sus < 64:
        pts.append((a_t + max(1, int(round(max(dec, 60) / tick))), sus))
    ie = (d.get("instrument") or {}).get("vol_env")
    if ie and ie.get("total_ms"):
        pts.append((max(pts[-1][0] + 1, int(round(ie["total_ms"] / tick))), 0))
    return pts, (len(pts) - 2 if ie and ie.get("total_ms") else len(pts) - 1) if sustain else None


def _fadeout(d):
    fo = (d.get("instrument") or {}).get("fadeout_it") or 8
    return int(min(4095, fo * 32))


def _bits(d):
    return 16 if d.get("bits") == 16 else 8


def ensemble(d, name, bpm, base_midi=None, voices=None, width=None, vowel=None, chord=None,
             attack_override=None, loop_ms=None, rate=None, seed=1, brighten=1.0):
    rate = rate or d["rate_hz"]
    reg = (d.get("sounding_register_midi") or {}).get("p50") or 60
    base_midi = base_midi if base_midi is not None else int(round(reg / 12.0) * 12)
    target = _midi_hz(base_midi)
    lm = loop_ms or min(1500, max(250, d.get("loop_len_ms") or 600))
    L = int(rate * lm / 1000)
    cycles = max(2, int(round(target * L / rate)))
    base_hz = cycles * rate / L
    w = width if width is not None else max(4.0, d.get("detune_width_cents") or 6.0)
    v = voices or (5 if w >= 12 else 3 if w >= 4 else 1)
    amps = _harm_lin(d, 40, base_hz, rate)
    if brighten != 1.0:
        amps = amps * np.array([h ** (brighten - 1) for h in range(1, len(amps) + 1)])
    rng = np.random.default_rng(seed)
    gain = (lambda f: _formant_gain(f, vowel)) if vowel else None
    mults = chord or [1]
    x = np.zeros(L)
    for mlt in mults:
        x += _loop_partials(rate, L, cycles if mlt == 1 else int(round(cycles * mlt)), amps,
                            _detunes(cycles, w, v), rng, gain_fn=gain) * (1.0 if mlt == 1 else 0.7)
    nt = d.get("noise_to_tone_db")
    if nt is not None and nt > -40:
        noise = np.random.default_rng(seed + 7).standard_normal(L)
        noise = _svf(noise, rate, min(rate * 0.4, (d.get("centroid_hz") or 1500) * 1.5), q=0.7)
        n = min(L // 4, 400)
        ramp = np.linspace(0, 1, n)
        noise[-n:] = noise[-n:] * (1 - ramp) + noise[:n] * ramp
        x = x / (np.max(np.abs(x)) or 1) + 10 ** (nt / 20) * noise / (np.max(np.abs(noise)) or 1)
    pts, sus = _xm_env(d, bpm, attack_override)
    return Instrument(name, _norm(x), rate, _bits(d), base_hz, 0, L, volume=min(64, d.get("default_volume") or 64),
                      vol_env=pts, vol_sustain=sus, fadeout=_fadeout(d), role=d["role"])


def struck(d, name, bpm, base_midi=None, rate=None, length_ms=None, loop_tail=False, seed=2, hammer=0.15):
    """Decaying additive tone (piano / mallet / bell). Higher partials decay faster. With
    loop_tail, the decay settles into a constant, seamlessly looped tail at the measured
    sustain level, as in the reference's decay-into-loop samples."""
    rate = rate or d["rate_hz"]
    reg = (d.get("sounding_register_midi") or {}).get("p50") or 60
    base_midi = base_midi if base_midi is not None else int(round(reg / 12.0) * 12)
    target = _midi_hz(base_midi)
    Lp = max(64, int(rate * 0.25))
    cycles = max(2, int(round(target * Lp / rate)))
    base_hz = cycles * rate / Lp
    total_ms = length_ms or min(2500, d.get("length_ms") or 1500)
    N = int(rate * total_ms / 1000)
    if loop_tail:
        N1 = max(1, N // Lp) * Lp
        N = N1 + Lp                      # decay part + exactly one loop period
    else:
        N1 = N
    t = np.arange(N) / rate
    amps = _harm_lin(d, 32, base_hz, rate)
    dec_s = max(0.08, (d.get("decay_ms") or 600) / 1000)
    sus_db = d.get("sustain_db") if loop_tail else None
    rng = np.random.default_rng(seed)
    x = np.zeros(N)
    t_set = N1 / rate if loop_tail else None
    for h, a in enumerate(amps, 1):
        if a <= 1e-5:
            continue
        f = h * base_hz
        if f >= rate * 0.45:
            continue
        tau = dec_s / (2.3 * (1 + 0.45 * (h - 1)))       # -20 dB at decay_ms for the fundamental
        env = np.exp(-t / tau)
        if loop_tail and sus_db is not None:
            floor = 10 ** (sus_db / 20) / (1 + 0.6 * (h - 1))
            env = np.maximum(env, floor)
            env[t >= t_set * 0.999] = max(float(np.exp(-t_set / tau)), floor)
        x += a * env * np.sin(2 * np.pi * f * t + rng.uniform(0, 2 * np.pi))
    att = (d.get("attack_ms") or 5) / 1000
    x *= np.minimum(1.0, t / max(att, 0.002))
    if hammer:
        nz = np.random.default_rng(seed + 1).standard_normal(N) * np.exp(-t * 60)
        x += hammer * _svf(nz, rate, min(rate * 0.4, base_hz * 8), q=0.8) * (np.max(np.abs(x)) or 1)
    if loop_tail:
        x = x[: N1 + Lp]
        loop_start, loop_len = N1, Lp
        # the tail [N1, N1+Lp) has constant partial amplitudes and integer cycles: seamless loop
    else:
        loop_start, loop_len = 0, 0
    pts = [(0, 64), (1, 64)]
    return Instrument(name, _norm(x), rate, _bits(d), base_hz, loop_start, loop_len,
                      volume=min(64, d.get("default_volume") or 64), vol_env=pts, vol_sustain=1,
                      fadeout=_fadeout(d), role=d["role"])


def drum(d, name, rate=None, seed=3, max_ms=2200, tone_hz=None, chord_stab=False):
    rate = rate or d["rate_hz"]
    tail = d.get("tail_ms") or d.get("length_ms") or 400
    total = min(max_ms, max(80, tail + 40), d.get("length_ms") or max_ms)
    N = int(rate * total / 1000)
    t = np.arange(N) / rate
    rng = np.random.default_rng(seed)
    white = rng.standard_normal(N)
    bands = d.get("band_energy_db") or [-6, -6, -6, -6]
    parts = []
    edges = [(None, 200), (200, 2000), (2000, 6000), (6000, None)]
    for (lo, hi), db in zip(edges, bands):
        if db < -45 or (lo and lo >= rate * 0.45):
            parts.append(np.zeros(N)); continue
        if lo is None:
            y = _svf(white, rate, hi, q=0.7, mode="lp")
        elif hi is None:
            y = _svf(white, rate, lo, q=0.7, mode="hp")
        else:
            c = math.sqrt(lo * min(hi, rate * 0.45))
            y = _svf(white, rate, c, q=c / (min(hi, rate * 0.45) - lo), mode="bp")
        y = y / (np.sqrt(np.mean(y ** 2)) + 1e-12) * 10 ** (db / 20)
        parts.append(y)
    noise = sum(parts)
    att = (d.get("attack_ms") or 2) / 1000
    dec = max(0.03, (d.get("decay_ms") or 200) / 1000)
    env = np.minimum(1.0, t / max(att, 0.001)) * np.exp(-np.maximum(0, t - att) * (2.3 / dec))
    flat = d.get("flatness") or 0.1
    tone_w = max(0.0, 1.0 - 5 * flat)
    x = noise / (np.max(np.abs(noise)) or 1) * (1 - 0.6 * tone_w)
    if tone_w > 0.05 or tone_hz:
        f0 = tone_hz or d.get("f0_hz_at_native_rate") or max(45.0, min(180.0, (d.get("centroid_hz") or 100) * 0.8))
        f = f0 * (1 + 1.2 * np.exp(-t * 30))
        body = np.sin(2 * np.pi * np.cumsum(f) / rate)
        x = x + tone_w * body
    if chord_stab:
        # orchestral-style stab: root/fifth/octave brass-like partials, our own synthesis
        f0 = 130.8
        st = np.zeros(N)
        for mlt in (1, 1.5, 2, 3):
            for h in range(1, 14):
                fh = f0 * mlt * h
                if fh < rate * 0.45:
                    st += (1 / h ** 1.1) * np.sin(2 * np.pi * fh * t + rng.uniform(0, 6.28))
        x = 0.35 * x / (np.max(np.abs(x)) or 1) + st / (np.max(np.abs(st)) or 1)
    x *= env
    return Instrument(name, _norm(x), rate, _bits(d), None, volume=min(64, d.get("default_volume") or 64),
                      role="drums")


# ---------------------------------------------------------------------------------------------
# Style instrument sets. Keys are registered into synth.BUILDERS.
# ---------------------------------------------------------------------------------------------
W, B = "a-windf", "bz_pif"


def _fj(bpm=110):
    return {
        "fj_fifths": lambda: ensemble(desc(W, "inst02"), "Open-Fifth Strings (fjords-style synth)", bpm,
                                      base_midi=48, chord=[1, 1.5, 2], voices=4, width=14, seed=11),
        "fj_strings": lambda: ensemble(desc(W, "inst03"), "Dark Ensemble Strings (fjords-style synth)", bpm,
                                       base_midi=60, voices=4, width=10, seed=12),
        "fj_choir": lambda: ensemble(desc(W, "inst11"), "Aah Choir Pad (formant synth)", bpm, base_midi=72,
                                     voices=4, width=9, vowel="ah", seed=13),
        "fj_mallet": lambda: struck(desc(W, "inst05"), "Soft Mallet (fjords-style synth)", bpm, base_midi=60,
                                    hammer=0.05, seed=14),
        "fj_lead": lambda: ensemble(desc(W, "inst11"), "Soft Lead (fjords-style synth)", bpm, base_midi=72,
                                    voices=2, width=4, attack_override=40, seed=15, vowel="oo"),
        "fj_boom": lambda: drum(desc(W, "inst01"), "Low Boom (synth drum)", tone_hz=55, seed=16),
        "fj_tom": lambda: drum(desc(W, "inst10"), "Deep Tom (synth drum)", tone_hz=80, seed=17),
        "fj_snare": lambda: drum(desc(W, "inst06"), "Roomy Snare (synth drum)", seed=18),
        "fj_hat": lambda: drum(desc(W, "inst13"), "Closed Hat (synth drum)", seed=19),
        "fj_swell": lambda: drum(desc(W, "inst12"), "Cymbal Swell (synth drum)", seed=20),
    }


def _st(bpm=128):
    return {
        "st_piano": lambda: struck(desc(B, "inst01"), "Grand-ish Piano (strategy-style synth)", bpm, base_midi=48,
                                   length_ms=2200, loop_tail=True, rate=44100, hammer=0.12, seed=21),
        "st_strings": lambda: ensemble(desc(B, "inst03"), "Bright Strings (strategy-style synth)", bpm, base_midi=60,
                                       voices=4, width=8, seed=22),
        "st_choir": lambda: ensemble(desc(B, "inst02"), "Aah Choir (formant synth)", bpm, base_midi=60,
                                     voices=4, width=8, vowel="ah", seed=23),
        "st_highpad": lambda: ensemble(desc(B, "inst04"), "High Choir Strings (synth)", bpm, base_midi=72,
                                       voices=3, width=7, vowel="ah", seed=24),
        "st_bell": lambda: struck(desc(B, "inst05"), "Glass Bell (strategy-style synth)", bpm, base_midi=84,
                                  length_ms=1800, loop_tail=True, hammer=0.0, seed=25),
        "st_bass": lambda: ensemble(desc(B, "inst13"), "Low Ensemble Bass (synth)", bpm, base_midi=48,
                                    voices=3, width=16, attack_override=60, loop_ms=320, seed=26),
        "st_kick": lambda: drum(desc(B, "inst06"), "Thud Kick (synth drum)", seed=27),
        "st_hat": lambda: drum(desc(B, "inst07"), "Closed Hat (synth drum)", seed=28),
        "st_shaker": lambda: drum(desc(B, "inst08"), "Bright Shaker (synth drum)", seed=29),
        "st_openhat": lambda: drum(desc(B, "inst10"), "Open Hat (synth drum)", seed=30),
        "st_hit": lambda: drum(desc(B, "inst11"), "Orchestral-style Stab (synth)", chord_stab=True, seed=31),
        "st_timp": lambda: drum(desc(B, "inst12"), "Timpani-ish Drum (synth)", tone_hz=65, seed=32),
        "st_swell": lambda: drum(desc(B, "inst14"), "Long Crash Swell (synth drum)", seed=33),
    }


def register():
    for k, f in {**_fj(), **_st()}.items():
        synth.BUILDERS.setdefault(k, f)
