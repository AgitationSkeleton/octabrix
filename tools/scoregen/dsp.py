"""Resampling that keeps sustain loops seamless.

A looped sample is resampled so that the new loop length is an exact integer number of samples:
the ratio is nudged (new_rate = rate * newL / L) and the nudge is absorbed by the XM finetune.
The attack part uses a windowed-sinc resampler; the loop body is resampled as a periodic signal in
the frequency domain, sampled at the same phase the attack part ends on, so the join and the loop
wrap are continuous.
"""
from __future__ import annotations

import numpy as np


def sinc_resample(x: np.ndarray, r: float, n_out: int | None = None, taps: int = 24) -> np.ndarray:
    """Resample x by ratio r (output rate / input rate). Output sample n sits at input time n / r."""
    x = np.asarray(x, dtype=np.float64)
    if n_out is None:
        n_out = int(np.floor(len(x) * r))
    cut = min(1.0, r)
    t = np.arange(n_out) / r
    base = np.floor(t).astype(np.int64)
    frac = t - base
    out = np.zeros(n_out)
    xp = np.concatenate([np.zeros(taps), x, np.zeros(taps + 1)])
    for k in range(-taps + 1, taps + 1):
        d = frac - k                      # distance from tap position (base + k) to t
        w = np.sinc(d * cut) * cut * (0.5 + 0.5 * np.cos(np.pi * np.clip(d / taps, -1, 1)))
        out += w * xp[base + k + taps]
    return out


def periodic_resample(loop: np.ndarray, new_len: int, phase: float = 0.0) -> np.ndarray:
    """Band-limited periodic interpolation of one loop cycle to new_len samples, starting at input
    position `phase` (in input samples)."""
    L = len(loop)
    X = np.fft.rfft(loop)
    k = np.arange(len(X))
    X = X * np.exp(2j * np.pi * k * phase / L)
    keep = min(len(X), new_len // 2 + 1)
    Y = np.zeros(new_len // 2 + 1, dtype=complex)
    Y[:keep] = X[:keep]
    if new_len < L and new_len % 2 == 0:
        Y[-1] = Y[-1].real
    return np.fft.irfft(Y, n=new_len) * (new_len / L)


def resample_sample(x, rate, target, loop=None):
    """Return (data, new_rate, loop_start, loop_len). loop = (start, end) or None."""
    r0 = target / rate
    if not loop or loop[1] - loop[0] < 8:
        y = sinc_resample(x, r0)
        return y, rate * r0, 0, 0
    ls, le = loop
    L = le - ls
    new_L = max(2, int(round(L * r0)))
    r = new_L / L
    new_ls = int(round(ls * r))
    # attack: resample the head plus two loop cycles of context, keep [0, new_ls)
    ext = np.concatenate([x[:le], x[ls:le], x[ls:le]])
    head = sinc_resample(ext, r, n_out=new_ls) if new_ls else np.zeros(0)
    body = periodic_resample(x[ls:le], new_L, phase=new_ls / r - ls)
    return np.concatenate([head, body]), rate * r, new_ls, new_L


def pitch_near(x, sr, expect, span_cents=150):
    """Fundamental near `expect` Hz: harmonic-sum search over +-span_cents (no octave errors)."""
    x = np.asarray(x, dtype=np.float64)
    x = x * np.hanning(len(x))
    n = 1 << 18
    X = np.abs(np.fft.rfft(x, n))
    best, bf = -1.0, expect
    for c in np.linspace(-span_cents, span_cents, 2 * span_cents + 1):
        f = expect * 2 ** (c / 1200)
        s = 0.0
        for h in range(1, 6):
            i = int(round(f * h * n / sr))
            if i < len(X):
                s += X[max(0, i - 2):i + 3].max() / h
        if s > best:
            best, bf = s, f
    return bf
