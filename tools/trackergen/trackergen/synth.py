"""Procedural instrument set. Every sample is synthesised here from oscillators, noise and
simple filters (additive, subtractive, FM, Karplus-Strong). No recorded audio is used.

Samples are rendered at period-typical low resolution: 8- or 16-bit, 8-22 kHz.
Each instrument carries the metadata the XM writer needs (loop, envelope, auto-vibrato) and
`base_hz`: the fundamental heard when the sample is played back at its own `rate`.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np


@dataclass
class Instrument:
    name: str
    data: np.ndarray            # float32 in [-1, 1]
    rate: int
    bits: int = 8
    base_hz: float | None = None   # None = unpitched (drum): plays at native rate on C-4
    loop_start: int = 0
    loop_len: int = 0
    pingpong: bool = False
    volume: int = 64
    pan: int = 128
    vol_env: list = field(default_factory=list)   # [(tick, 0..64)]
    vol_sustain: int | None = None
    fadeout: int = 0
    vib: tuple = (0, 0, 0, 0)   # (type, sweep, depth, rate)
    role: str = ""


def _rng(seed):
    return np.random.default_rng(seed)


def _onepole_lp(x, a):
    """y[n] = y[n-1] + a*(x[n]-y[n-1]); a in (0,1]. Vectorised via cumulative trick is unstable,
    so use a short loop over blocks (samples are tiny)."""
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += a * (x[i] - acc)
        y[i] = acc
    return y


def _svf(x, rate, cutoff, q=0.7, mode="lp"):
    """RBJ biquad (low/band/high-pass), direct form I, scalar cutoff."""
    f0 = min(float(cutoff), rate * 0.45)
    w0 = 2 * np.pi * f0 / rate
    alpha = np.sin(w0) / (2 * q)
    cw = np.cos(w0)
    if mode == "lp":
        b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]
    elif mode == "hp":
        b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
    else:
        b = [alpha, 0.0, -alpha]
    a0, a1, a2 = 1 + alpha, -2 * cw, 1 - alpha
    b0, b1, b2 = b[0] / a0, b[1] / a0, b[2] / a0
    a1, a2 = a1 / a0, a2 / a0
    y = np.empty_like(x, dtype=np.float64)
    x1 = x2 = y1 = y2 = 0.0
    for i in range(len(x)):
        xi = x[i]
        yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, xi, y1, yi
        y[i] = yi
    return y


def _norm(x, peak=0.95):
    m = np.max(np.abs(x)) or 1.0
    return (x / m * peak).astype(np.float32)


def _loop_osc(rate, L, cycles, partials, detunes=(0,), phase_seed=0):
    """Additive periodic signal of exactly L samples where every component completes an integer
    number of cycles, so the whole buffer loops seamlessly. partials: list of (harmonic, amp).
    detunes: extra integer cycles per voice over the loop (ensemble/chorus)."""
    t = np.arange(L) / L
    out = np.zeros(L)
    rng = _rng(phase_seed)
    for d in detunes:
        for h, amp in partials:
            k = cycles * h + d * h
            if k * rate / L > rate / 2.2:
                continue
            out += amp * np.sin(2 * np.pi * k * t + rng.uniform(0, 2 * np.pi))
    return out


def _saw_partials(n, roll=1.0):
    return [(h, (1.0 / h) ** roll) for h in range(1, n + 1)]


def _square_partials(n, duty=0.5):
    # pulse wave Fourier series
    return [(h, abs(math.sin(math.pi * h * duty)) / h) for h in range(1, n + 1) if abs(math.sin(math.pi * h * duty)) > 1e-6]


def brass(rate=16000):
    L, c = 8192, 132                      # base = 132*16000/8192 = 257.8 Hz
    body = _loop_osc(rate, L, c, _saw_partials(24, 1.15), detunes=(0, 1, -1), phase_seed=1)
    # attack: brighter "blat" pre-roll, then the loop
    att_n = 1600
    t = np.arange(att_n) / rate
    f0 = c * rate / L
    att = sum((1 / h ** 0.9) * np.sin(2 * np.pi * f0 * h * t * (1 + 0.01 * np.exp(-t * 40))) for h in range(1, 20) if f0 * h < rate / 2.2)
    att *= np.minimum(1, t * 60)
    loop = body / np.max(np.abs(body)) * np.max(np.abs(att))
    x = np.concatenate([att, loop])
    return Instrument("Brass Stack (synth)", _norm(x), rate, 8, f0, att_n, L,
                      vol_env=[(0, 0), (4, 64), (12, 50), (40, 44)], vol_sustain=3, fadeout=900,
                      vib=(0, 24, 3, 12), role="lead")


def strings(rate=22050):
    L, c = 16384, 191                     # ~257 Hz, 6-voice ensemble
    x = _loop_osc(rate, L, c, _saw_partials(30, 1.3), detunes=(0, 1, -1, 2, -2, 3), phase_seed=2)
    return Instrument("Ensemble Strings (synth)", _norm(x * 0.8), rate, 16, c * rate / L, 0, L,
                      vol_env=[(0, 0), (16, 48), (30, 56), (60, 52)], vol_sustain=3, fadeout=400,
                      vib=(0, 64, 2, 6), role="pad")


def glass_pad(rate=22050):
    L, c = 16384, 191
    f0 = c * rate / L
    t = np.arange(L) / L
    # FM pad with integer modulator cycles so it loops: carrier c, modulator 2c, slow index wobble
    idx = 1.2 + 0.4 * np.sin(2 * np.pi * 2 * t)
    x = np.sin(2 * np.pi * c * t + idx * np.sin(2 * np.pi * 2 * c * t)) \
        + 0.5 * np.sin(2 * np.pi * (c + 1) * t + 0.8 * np.sin(2 * np.pi * 2 * (c + 1) * t))
    return Instrument("Glass Pad (FM)", _norm(x), rate, 16, f0, 0, L,
                      vol_env=[(0, 0), (24, 52), (40, 48)], vol_sustain=2, fadeout=300,
                      vib=(0, 80, 2, 4), role="pad")


def square_lead(rate=16726):
    L = 64                                # single-cycle chip pulse, 8-bit
    t = np.arange(L)
    x = np.where(t < L // 4, 1.0, -1.0)
    x = x - x.mean()
    return Instrument("Pulse 25% (chip)", _norm(x, 0.7), rate, 8, rate / L, 0, L,
                      vol_env=[(0, 64), (6, 52), (20, 44)], vol_sustain=2, fadeout=1200,
                      vib=(0, 16, 2, 10), role="lead")


def saw_lead(rate=16726):
    L, c = 512, 8                         # 8 cycles, slight detune voice for width
    x = _loop_osc(rate, L, c, _saw_partials(40, 1.0), detunes=(0,), phase_seed=3)
    x += 0.6 * _loop_osc(rate, L, c, _square_partials(30, 0.5), detunes=(0,), phase_seed=4)
    return Instrument("Saw Lead (synth)", _norm(x, 0.8), rate, 8, c * rate / L, 0, L,
                      vol_env=[(0, 64), (8, 56), (30, 50)], vol_sustain=2, fadeout=1000,
                      vib=(0, 20, 3, 14), role="lead")


def flute(rate=16000):
    L, c = 8192, 132
    f0 = c * rate / L
    x = _loop_osc(rate, L, c, [(1, 1.0), (2, 0.25), (3, 0.12), (4, 0.04)], phase_seed=5)
    noise = _rng(6).standard_normal(L)
    breath = _svf(noise, rate, f0 * 3, q=4, mode="bp")
    # make breath loopable: crossfade end into start
    n = 512
    w = np.linspace(0, 1, n)
    breath[-n:] = breath[-n:] * (1 - w) + breath[:n] * w
    x = x / np.max(np.abs(x)) + 0.08 * breath / (np.max(np.abs(breath)) or 1)
    return Instrument("Breathy Flute (additive)", _norm(x), rate, 8, f0, 0, L,
                      vol_env=[(0, 0), (6, 60), (14, 54)], vol_sustain=2, fadeout=700,
                      vib=(0, 40, 4, 10), role="lead")


def pluck(rate=22050, seed=7):
    """Karplus-Strong string, one-shot ~1.2 s."""
    f0 = 261.63
    N = int(rate * 1.2)
    p = int(round(rate / f0))
    f0 = rate / p
    buf = _rng(seed).uniform(-1, 1, p)
    buf = _onepole_lp(buf, 0.6)
    out = np.empty(N)
    for i in range(N):
        v = buf[i % p]
        out[i] = v
        nxt = buf[(i + 1) % p]
        buf[i % p] = 0.996 * 0.5 * (v + nxt)
    return Instrument("KS Pluck (Karplus-Strong)", _norm(out), rate, 8, f0, fadeout=0, role="arp")


def bell(rate=22050):
    """FM bell/mallet: carrier:modulator 1:3.5, decaying index."""
    f0 = 261.63
    N = int(rate * 1.6)
    t = np.arange(N) / rate
    env = np.exp(-t * 2.8)
    idx = 3.0 * np.exp(-t * 5)
    x = env * np.sin(2 * np.pi * f0 * t + idx * np.sin(2 * np.pi * f0 * 3.5 * t))
    x += 0.3 * np.exp(-t * 9) * np.sin(2 * np.pi * f0 * 4.0 * t)
    return Instrument("FM Bell", _norm(x), rate, 8, f0, role="lead")


def epiano(rate=22050):
    """Two-operator FM electric piano tine, one-shot."""
    f0 = 261.63
    N = int(rate * 1.8)
    t = np.arange(N) / rate
    idx = 1.8 * np.exp(-t * 6) + 0.25
    x = np.exp(-t * 1.6) * np.sin(2 * np.pi * f0 * t + idx * np.sin(2 * np.pi * f0 * t))
    x += 0.15 * np.exp(-t * 12) * np.sin(2 * np.pi * f0 * 14 * t)     # tine click
    return Instrument("FM E-Piano", _norm(x), rate, 16, f0, fadeout=600, role="pad")


def synth_bass(rate=11025):
    L, c = 512, 6                         # 6*11025/512 = 129.2 Hz single-cycle loop
    x = _loop_osc(rate, L, c, _saw_partials(24, 1.0), phase_seed=8)
    x = np.tanh(1.5 * x / np.max(np.abs(x)))
    return Instrument("Saw Bass (synth)", _norm(x, 0.9), rate, 8, c * rate / L, 0, L,
                      vol_env=[(0, 64), (4, 48), (16, 36)], vol_sustain=2, fadeout=1600, role="bass")


def sub_bass(rate=11025):
    L, c = 256, 3
    x = _loop_osc(rate, L, c, [(1, 1.0), (2, 0.35), (3, 0.15)], phase_seed=9)
    return Instrument("Round Bass (additive)", _norm(x, 0.9), rate, 8, c * rate / L, 0, L,
                      vol_env=[(0, 64), (10, 50), (30, 44)], vol_sustain=2, fadeout=1200, role="bass")


# ---------------- drums (unpitched: base_hz None) ----------------

def kick(rate=16000):
    N = int(rate * 0.35)
    t = np.arange(N) / rate
    f = 45 + 110 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / rate
    x = np.sin(ph) * np.exp(-t * 9) + 0.3 * np.exp(-t * 300) * _rng(10).uniform(-1, 1, N)
    return Instrument("Kick (sine sweep)", _norm(np.tanh(2 * x)), rate, 8, None, role="drums")


def snare(rate=16000):
    N = int(rate * 0.25)
    t = np.arange(N) / rate
    noise = _svf(_rng(11).standard_normal(N), rate, 3500, q=0.8, mode="bp")
    tone = np.sin(2 * np.pi * (180 + 40 * np.exp(-t * 40)) * t)
    x = 0.8 * noise / np.max(np.abs(noise)) * np.exp(-t * 18) + 0.6 * tone * np.exp(-t * 25)
    return Instrument("Snare (noise+tone)", _norm(x), rate, 8, None, role="drums")


def hat(rate=22050, open_=False):
    N = int(rate * (0.35 if open_ else 0.06))
    t = np.arange(N) / rate
    # metallic: sum of inharmonic squares + highpassed noise
    sq = sum(np.sign(np.sin(2 * np.pi * f * t)) for f in (317, 421, 563, 739, 877, 1031))
    n = _rng(12).standard_normal(N)
    x = _svf(sq * 0.3 + n, rate, 6500, q=0.7, mode="hp")
    x *= np.exp(-t * (8 if open_ else 70))
    return Instrument("Open Hat (metal noise)" if open_ else "Closed Hat (metal noise)", _norm(x, 0.8), rate, 8, None, role="drums")


def crash(rate=16000):
    N = int(rate * 1.4)
    t = np.arange(N) / rate
    n = _rng(13).standard_normal(N)
    sq = sum(np.sign(np.sin(2 * np.pi * f * t)) for f in (293, 389, 467, 613, 821))
    x = _svf(n + 0.2 * sq, rate, 5000, q=0.6, mode="hp") * np.exp(-t * 2.6)
    return Instrument("Crash (noise)", _norm(x, 0.8), rate, 8, None, role="drums")


def tom(rate=16000):
    N = int(rate * 0.5)
    t = np.arange(N) / rate
    f = 90 + 70 * np.exp(-t * 14)
    x = np.sin(2 * np.pi * np.cumsum(f) / rate) * np.exp(-t * 7)
    return Instrument("Tom/Timpani (sine sweep)", _norm(x), rate, 8, None, role="drums")


def clap(rate=16000):
    N = int(rate * 0.22)
    t = np.arange(N) / rate
    n = _svf(_rng(14).standard_normal(N), rate, 1600, q=1.5, mode="bp")
    env = np.zeros(N)
    for d in (0, 0.011, 0.022):
        i = int(d * rate)
        env[i:] += np.exp(-(t[: N - i]) * 60)
    env += 0.5 * np.exp(-t * 14)
    return Instrument("Clap (noise bursts)", _norm(n * env), rate, 8, None, role="drums")


def shaker(rate=16000):
    N = int(rate * 0.09)
    t = np.arange(N) / rate
    n = _svf(_rng(15).standard_normal(N), rate, 7000, q=0.7, mode="hp")
    env = np.minimum(1, t * 200) * np.exp(-t * 45)
    return Instrument("Shaker (noise)", _norm(n * env, 0.7), rate, 8, None, role="drums")


BUILDERS = {
    "brass": brass, "strings": strings, "glasspad": glass_pad, "square": square_lead,
    "sawlead": saw_lead, "flute": flute, "pluck": pluck, "bell": bell, "epiano": epiano,
    "sawbass": synth_bass, "subbass": sub_bass, "kick": kick, "snare": snare,
    "hat": hat, "openhat": lambda: hat(open_=True), "crash": crash, "tom": tom, "clap": clap,
    "shaker": shaker,
}

_cache: dict = {}


def build(name: str) -> Instrument:
    if name not in _cache:
        _cache[name] = BUILDERS[name]()
    return _cache[name]
