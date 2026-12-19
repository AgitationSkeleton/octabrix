"""Per-instrument timbre descriptors (numbers only) for a reference module.

For every instrument actually played, sample PCM is decoded *in memory* and reduced to a
handful of descriptors: format, loop, envelope times, auto-vibrato, filter, a 12-value harmonic
fingerprint (dB, normalised), spectral centroid / rolloff, noise-vs-tone ratio, ensemble
(detune) width, plus how the module uses it (role, sounding register, effect commands).
Nothing else is kept: no sample data, no waveform, no note sequence.
"""
from __future__ import annotations

import math
from collections import Counter, defaultdict

import numpy as np

from . import analysis, modfile

NH = 12


def _pcm_all(m, s):
    if not s or not s.length or s.compressed or not s.ptr or s.stereo:
        return None
    a = analysis._pcm(m, s, 0, s.length)
    if a is None:
        return None
    full = 32768.0 if s.bits == 16 else 128.0
    return a / full


def _rms_env(x, rate, hop_ms=5.0):
    hop = max(1, int(rate * hop_ms / 1000))
    n = len(x) // hop
    if n < 1:
        return np.array([np.sqrt(np.mean(x ** 2))]), hop_ms
    fr = x[: n * hop].reshape(n, hop)
    return np.sqrt(np.mean(fr ** 2, axis=1)) + 1e-9, hop_ms


def _steady(x, s, rate):
    """A steady-state excerpt: the loop region tiled, else the part after the attack."""
    if s.loop and s.loop_end > s.loop_start + 16 and s.loop_end <= len(x):
        loop = x[s.loop_start:s.loop_end]
        reps = max(1, int(np.ceil(16384 / len(loop))))
        return np.tile(loop, reps)[:max(16384, len(loop))], True
    st = min(len(x) // 4, int(0.05 * rate))
    return x[st:st + 16384], False


def _f0(seg, rate):
    if len(seg) < 512:
        return None
    a = seg[: min(len(seg), 8192)] * np.hanning(min(len(seg), 8192))
    f = np.fft.rfft(a, 2 * len(a))
    ac = np.fft.irfft(f * np.conj(f))[: len(a)]
    ac /= ac[0] + 1e-12
    lo, hi = max(2, rate // 2500), min(len(a) // 2, rate // 25)
    below = np.nonzero(ac[lo:hi] < 0.1)[0]
    if not len(below):
        return None
    z = lo + int(below[0])
    if hi - z < 3:
        return None
    peak = int(np.argmax(ac[z:hi])) + z
    if ac[peak] < 0.45 or peak >= hi - 1:
        return None
    for k in range(z + 1, peak):
        if ac[k] >= 0.85 * ac[peak] and ac[k] >= ac[k - 1] and ac[k] >= ac[k + 1]:
            peak = k
            break
    y0, y1, y2 = ac[peak - 1], ac[peak], ac[peak + 1]
    den = y0 - 2 * y1 + y2
    lag = peak + (0.5 * (y0 - y2) / den if den else 0.0)
    f0 = rate / lag
    return f0 if f0 >= 30 else None


def _hband(freqs, fh, f0):
    w = min(0.03 * fh, 0.25 * f0)
    return (freqs > fh - w) & (freqs < fh + w)


def _fix_suboctave(freqs, spec, f0, rate):
    """Autocorrelation can lock onto a sub-multiple of the true fundamental. If the energy sits
    almost entirely on every k-th harmonic, the real f0 is k*f0."""
    for k in (4, 3, 2):
        on = off = 0.0
        for h in range(1, 4 * k + 1):
            fh = f0 * h
            if fh >= rate * 0.45:
                break
            e = spec[_hband(freqs, fh, f0)].max(initial=0.0)
            if h % k == 0:
                on += e
            else:
                off += e
        if on > 0 and off / on < 0.1:
            return f0 * k
    return f0


def _spectrum(seg, rate, n=1 << 15):
    a = seg[:n]
    w = np.hanning(len(a))
    spec = np.abs(np.fft.rfft(a * w, n)) ** 2
    freqs = np.fft.rfftfreq(n, 1 / rate)
    return freqs, spec


def _descr_sample(m, s, rate_override=None):
    x = _pcm_all(m, s)
    if x is None or len(x) < 256:
        return None
    rate = rate_override or s.rate or 8363
    d = {"rate_hz": int(s.rate), "bits": s.bits, "length_ms": round(1000 * len(x) / rate),
         "loop": bool(s.loop), "pingpong": bool(s.pingpong),
         "loop_len_ms": round(1000 * (s.loop_end - s.loop_start) / rate) if s.loop else None,
         "default_volume": s.volume, "sample_global_volume": s.gvol,
         "default_pan": s.pan,
         "autovibrato": {"type": s.vibrato_type, "speed": s.vibrato_speed, "depth": s.vibrato_depth,
                         "sweep": s.vibrato_sweep}}
    env, hop = _rms_env(x, rate)
    pk = int(np.argmax(env))
    peak = env[pk]
    att = int(np.argmax(env >= 0.9 * peak))
    d["attack_ms"] = round(att * hop)
    if s.loop and s.loop_end > s.loop_start:
        sus = float(np.sqrt(np.mean(x[s.loop_start:s.loop_end] ** 2)) + 1e-9)
        sus_db = 20 * math.log10(sus / peak)
        d["sustain_db"] = round(max(-60.0, sus_db), 1)
        tgt = sus * 10 ** (1 / 20)
        after = np.nonzero(env[pk:] <= tgt)[0]
        d["decay_ms"] = round(after[0] * hop) if len(after) else 0
        d["tail_ms"] = None
    else:
        d["sustain_db"] = None
        a20 = np.nonzero(env[pk:] <= peak * 0.1)[0]
        a40 = np.nonzero(env[pk:] <= peak * 0.01)[0]
        d["decay_ms"] = round(a20[0] * hop) if len(a20) else round((len(env) - pk) * hop)
        d["tail_ms"] = round(a40[0] * hop) if len(a40) else round((len(env) - pk) * hop)
    seg, _ = _steady(x, s, rate)
    seg = seg - seg.mean()
    freqs, spec = _spectrum(seg, rate)
    tot = spec.sum() + 1e-18
    centroid = float((freqs * spec).sum() / tot)
    cum = np.cumsum(spec) / tot
    roll = float(freqs[min(len(freqs) - 1, int(np.searchsorted(cum, 0.85)))])
    d["centroid_hz"] = round(centroid)
    d["rolloff85_hz"] = round(roll)
    bands = [(0, 200), (200, 2000), (2000, 6000), (6000, rate / 2)]
    d["band_energy_db"] = [round(10 * math.log10(spec[(freqs >= a) & (freqs < b)].sum() / tot + 1e-12), 1) for a, b in bands]
    # spectral flatness (noise-likeness), 0..1
    sp = spec[(freqs > 40) & (freqs < rate * 0.45)] + 1e-18
    d["flatness"] = round(float(np.exp(np.mean(np.log(sp))) / np.mean(sp)), 4)
    f0 = _f0(seg, rate)
    if f0:
        f0 = _fix_suboctave(freqs, spec, f0, rate)
    d["f0_hz_at_native_rate"] = round(f0, 2) if f0 else None
    if f0:
        harm = []
        mask = np.zeros_like(spec, dtype=bool)
        for h in range(1, NH + 1):
            fh = f0 * h
            if fh >= rate * 0.48:
                harm.append(None)
                continue
            band = _hband(freqs, fh, f0)
            harm.append(float(spec[band].max()) if band.any() else None)
        hmax = max(v for v in harm if v is not None)
        decaying = d.get("sustain_db") is not None and d["sustain_db"] < -9
        if f0 < 60 and (harm[0] != hmax or not decaying):
            # a very low common period usually means a multi-pitch (chord) sample: report the
            # three strongest partial numbers so the interval content is visible (2:3 = fifth)
            order = sorted((i + 1 for i, v in enumerate(harm) if v is not None), key=lambda i: -harm[i - 1])
            d["strongest_partials"] = sorted(order[:3])
            d["f0_reliable"] = False
        else:
            d["f0_reliable"] = True
        d["harmonics_db"] = [None if v is None else round(max(-60.0, 10 * math.log10(v / hmax)), 1) for v in harm]
        h = 1
        while f0 * h < rate * 0.48:
            mask |= _hband(freqs, f0 * h, f0)
            h += 1
        tone = spec[mask].sum()
        noise = spec[~mask & (freqs > 30)].sum()
        d["noise_to_tone_db"] = round(10 * math.log10(noise / (tone + 1e-18) + 1e-12), 1)
        d["centroid_harmonic"] = round(centroid / f0, 2)
        even = [10 ** (v / 10) for i, v in enumerate(d["harmonics_db"][1:8]) if v is not None and i % 2 == 0]
        odd = [10 ** (v / 10) for i, v in enumerate(d["harmonics_db"][2:9]) if v is not None and i % 2 == 0]
        d["even_to_odd_db"] = round(10 * math.log10((sum(even) + 1e-12) / (sum(odd) + 1e-12)), 1) if even and odd else None
        # ensemble width: excess -6 dB peak width of the first harmonics over a pure tone's width
        widths = []
        n = 1 << 15
        bin_hz = rate / n
        ref_w = 4 * bin_hz * 0.72     # Hann main lobe -6 dB width ~ 1.44 bins each side
        for hh in range(1, 5):
            fh = f0 * hh
            if fh >= rate * 0.45:
                break
            band = np.nonzero(_hband(freqs, fh, f0 * 2))[0]
            if not len(band):
                continue
            pkb = band[np.argmax(spec[band])]
            thr = spec[pkb] / 4
            lo = pkb
            while lo > band[0] and spec[lo] > thr:
                lo -= 1
            hi = pkb
            while hi < band[-1] and spec[hi] > thr:
                hi += 1
            w = max(0.0, (hi - lo) * bin_hz - ref_w)
            widths.append(1200 * math.log2((fh + w / 2) / fh) * 2)
        d["detune_width_cents"] = round(float(np.median(widths)), 1) if widths else None
        e2, _ = _rms_env(seg, rate, 10)
        d["amplitude_modulation"] = round(float(np.std(e2) / (np.mean(e2) + 1e-12)), 3)
    return d


def _env_ms(nodes, tempo):
    tick_ms = 2500.0 / tempo
    if len(nodes) < 2:
        return None
    vals = [v for _, v in nodes]
    top = int(np.argmax(vals))
    return {"points": len(nodes), "attack_ms": round(nodes[top][0] * tick_ms),
            "start_level": nodes[0][1], "peak_level": max(vals), "end_level": nodes[-1][1],
            "total_ms": round(nodes[-1][0] * tick_ms)}


def _guess(role, d, perc_class):
    if role == "drums":
        if not d:
            return perc_class or "perc"
        c, fl, dec, att = d["centroid_hz"], d["flatness"], d["decay_ms"] or 0, d["attack_ms"]
        tail = d.get("tail_ms") or 0
        if att >= 80 and tail >= 900:
            return "swell / orchestral-style hit"
        if c < 250:
            return "low drum (timpani/tom)" if dec > 350 else "kick"
        if c < 1200:
            return "snare"
        if c > 5000:
            return "open hat / cymbal" if dec > 500 else "hat / shaker"
        return "closed hat" if dec < 200 else "cymbal / crash"
    if not d or d.get("f0_hz_at_native_rate") is None:
        return "unpitched/chord sample"
    if d.get("f0_reliable") is False and role in ("pad", "counter"):
        sp = d.get("strongest_partials") or []
        fifth = any(b * 2 == a * 3 for a in sp for b in sp)
        return "chord sample, open-fifth ensemble" if fifth else "chord sample, ensemble"
    att = d["attack_ms"]
    looped = d["loop"]
    ch = d.get("centroid_harmonic") or 0
    width = d.get("detune_width_cents") or 0
    eo = d.get("even_to_odd_db")
    if role == "bass":
        return "bass"
    sus = d.get("sustain_db")
    if looped and sus is not None and sus < -9 and d["length_ms"] > 2000:
        return "bell/mallet (decay into loop)" if (d["f0_hz_at_native_rate"] or 0) > 500 else "piano/struck (long decay into loop)"
    if not looped:
        if att <= 40 and ch < 2:
            return "soft mallet/pluck"
        if att <= 40 and (d.get("decay_ms") or 0) > 400:
            return "piano/struck" if ch < 6 else "bell/mallet"
        return "pluck" if att <= 40 else "one-shot pad/stab"
    if att >= 60 and width >= 12:
        return "ensemble strings/pad"
    if att >= 60:
        return "choir/soft pad" if ch < 3 else "string pad"
    if eo is not None and eo < -8 and ch < 4:
        return "flute/hollow lead"
    if ch >= 5:
        return "brass/bright lead"
    return "soft lead"


def module_timbre(m: modfile.Module, name: str) -> dict:
    prof = analysis.analyse_module(m, name)
    roles = m._roles
    offs = m._offsets
    perc = m._perc_class
    rows, events, _, _ = analysis._events(m)
    by_ins = defaultdict(list)
    for e in events:
        by_ins[e[3]].append(e)
    # effect commands attributed to the role of the instrument active on that channel
    role_fx = defaultdict(Counter)
    role_notes = Counter()
    cur = [None] * m.num_channels
    for (_, _, _, row, _, _) in rows:
        for ch, c in enumerate(row[: m.num_channels]):
            if c.ins:
                cur[ch] = c.ins
            r = roles.get(cur[ch])
            if r is None:
                continue
            if c.note is not None and c.note >= 0:
                role_notes[r] += 1
            if c.fx:
                role_fx[r][c.fx[0]] += 1
            if c.vfx:
                role_fx[r]["vol:" + c.vfx[0]] += 1
    tempo = m.tempo
    insts = []
    for idx, ins in enumerate(sorted(by_ins), 1):
        role = roles.get(ins)
        if role is None:
            continue
        evs = by_ins[ins]
        if m.instruments and m.fmt in ("it", "xm"):
            I = m.instruments[ins - 1]
            smp = [m.samples[i - 1] for i in I.samples_used if 1 <= i <= len(m.samples) and m.samples[i - 1].length]
        else:
            I = None
            smp = [m.samples[ins - 1]] if 1 <= ins <= len(m.samples) else []
        ds = [d for d in (_descr_sample(m, s) for s in smp) if d]
        if not ds:
            continue
        # combine multisamples: median of scalars, mean of harmonic dB
        d = dict(ds[0])
        for k in ("attack_ms", "decay_ms", "centroid_hz", "rolloff85_hz", "length_ms", "loop_len_ms",
                  "noise_to_tone_db", "centroid_harmonic", "detune_width_cents", "amplitude_modulation",
                  "flatness", "sustain_db", "tail_ms", "even_to_odd_db"):
            vals = [x.get(k) for x in ds if x.get(k) is not None]
            if vals:
                d[k] = round(float(np.median(vals)), 2)
        hs = [x["harmonics_db"] for x in ds if x.get("harmonics_db")]
        if hs:
            d["harmonics_db"] = [None if all(h[i] is None for h in hs) else
                                 round(float(np.mean([h[i] for h in hs if h[i] is not None])), 1) for i in range(NH)]
        d["multisample_count"] = len(ds)
        off = offs.get(ins, 0) if role != "drums" else 0
        f0s = [x["f0_hz_at_native_rate"] for x in ds if x.get("f0_hz_at_native_rate") and x.get("f0_reliable")]
        if role != "drums" and f0s and len(ds) == 1:
            off = round(12 * math.log2(f0s[0] / 261.63))
        notes = [e[2] + off for e in evs]
        vols = [e[4] for e in evs]
        entry = {"id": f"inst{idx:02d}", "role": role,
                 "timbre_guess": _guess(role, d, perc.get(ins)),
                 "notes_played": len(evs), "channels_used": len({e[1] for e in evs}),
                 "sounding_register_midi": analysis._pct(notes) if role != "drums" else None,
                 "note_volume": analysis._pct(vols)}
        entry.update(d)
        if I is not None:
            entry["instrument"] = {"nna": {0: "cut", 1: "continue", 2: "off", 3: "fade"}.get(I.nna, "?"),
                                   "fadeout_it": I.fadeout, "global_volume": I.global_volume,
                                   "default_pan": I.default_pan,
                                   "filter_cutoff": I.filter_cutoff, "filter_resonance": I.filter_resonance,
                                   "vol_env": _env_ms(I.vol_env_nodes, tempo) if I.vol_env else None,
                                   "vol_env_sustain": I.vol_env_sustain}
        insts.append(entry)
    per_role = {}
    for r in sorted(set(e["role"] for e in insts)):
        es = [e for e in insts if e["role"] == r]
        per_role[r] = {
            "instruments": len(es),
            "timbre_guesses": dict(Counter(e["timbre_guess"] for e in es)),
            "octave_range_midi": prof["roles"].get(r, {}).get("register_it_note"),
            "effects_per_100_notes": {k: round(100 * v / max(role_notes[r], 1), 1) for k, v in role_fx[r].most_common(8)},
        }
    return {
        "module": name, "title": m.title,
        "note": "descriptors only; no sample data, waveforms or note sequences",
        "module_habits": {
            "format": m.fmt, "channels_used": prof["mix"]["channels_used"],
            "speed": m.speed, "tempo": m.tempo, "effective_bpm": prof["timing"]["effective_bpm"],
            "global_volume": m.global_volume, "mix_volume": m.mix_volume,
            "echo_channel_onset_fraction": prof["echo"]["echoed_onset_fraction"],
            "echo_delay_rows_hist": prof["echo"]["delay_rows_hist"],
            "channel_pan_hist_0_64": prof["mix"]["channel_pan_hist_0_64"],
            "pan_command_hist_0_64": prof["mix"]["pan_command_hist_0_64"],
            "max_simultaneous_voices": prof["mix"]["max_simultaneous_voices"],
            "key": f'{prof["tonality"]["key"]} {prof["tonality"]["mode"]}',
        },
        "roles": per_role,
        "instruments": insts,
    }
