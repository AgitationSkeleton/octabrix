"""Coarse tempo / key / loudness estimate for a rendered or released audio file.

    python audio_probe.py FILE [FILE...]

Used for listening-level context on references that exist only as audio (e.g. the StarMarch
mp3) and to sanity-check our own previews. Outputs a few numbers only.
Needs `soundfile` (pip) for mp3/ogg; WAV works with it as well.
"""
import sys

import numpy as np
import soundfile as sf

_KK_MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
_KK_MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def probe(path):
    a, sr = sf.read(path, always_2d=True)
    mono = a.mean(axis=1)
    # downsample to ~11 kHz by decimation after a crude moving-average low-pass
    k = max(1, sr // 11025)
    if k > 1:
        mono = np.convolve(mono, np.ones(k) / k, mode="same")[::k]
        sr //= k
    hop, win = 256, 1024
    frames = np.lib.stride_tricks.sliding_window_view(mono, win)[::hop] * np.hanning(win)
    spec = np.abs(np.fft.rfft(frames, axis=1))
    freqs = np.fft.rfftfreq(win, 1 / sr)
    # onset strength: positive spectral flux
    flux = np.maximum(0, np.diff(np.log1p(spec), axis=0)).sum(axis=1)
    flux -= flux.mean()
    ac = np.correlate(flux, flux, "full")[len(flux) - 1:]
    fps = sr / hop
    lags = np.arange(len(ac)) / fps
    bpm_range = (lags > 60 / 180) & (lags < 60 / 70)
    lag = lags[bpm_range][np.argmax(ac[bpm_range])]
    bpm = 60 / lag
    # chroma from a longer FFT over the whole file (energy per pitch class, 55 Hz - 2 kHz)
    n = 1 << 14
    chroma = np.zeros(12)
    for i in range(0, len(mono) - n, n // 2):
        s = np.abs(np.fft.rfft(mono[i:i + n] * np.hanning(n)))
        f = np.fft.rfftfreq(n, 1 / sr)
        band = (f > 55) & (f < 2000)
        midi = np.round(69 + 12 * np.log2(f[band] / 440)).astype(int)
        np.add.at(chroma, midi % 12, s[band] ** 2)
    best = max(((np.corrcoef(chroma, np.roll(p, t))[0, 1], t, m) for m, p in (("major", _KK_MAJ), ("minor", _KK_MIN)) for t in range(12)))
    rms = 20 * np.log10(np.sqrt(np.mean(a ** 2)) + 1e-12)
    return {"file": path.replace("\\", "/").split("/")[-1], "seconds": round(len(a) / (sr * k), 1),
            "tempo_bpm_est": round(float(bpm), 1), "key_est": f"{NAMES[best[1]]} {best[2]}",
            "key_corr": round(float(best[0]), 3), "rms_dbfs": round(float(rms), 1)}


if __name__ == "__main__":
    for p in sys.argv[1:]:
        print(probe(p))
