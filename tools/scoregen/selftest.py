"""Tuning self-test: every pitched instrument plays a few notes; the render is pitch-tracked and
compared with the written pitch (and loop wrap continuity of every looped zone is checked).

    python -I selftest.py --work DIR
"""
from __future__ import annotations

import argparse
import os
import sys

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import check  # noqa: E402
import compile as C  # noqa: E402

TESTS = {  # instrument: notes to test (MIDI), within each instrument's normal range
    "piano": [45, 57, 69, 81], "celesta": [72, 84], "glock": [79, 91], "vibes": [60, 72],
    "tubular": [64, 72], "fbass": [33, 40, 45], "synbass": [33, 45], "timpani": [40, 45],
    "strings": [48, 60, 72], "choir": [52, 64, 69], "oohs": [57, 69], "horn": [53, 62, 67],
    "brass": [55, 67], "flute": [67, 76, 84], "sawlead": [57, 69], "warmpad": [57, 69],
    "voxpad": [57, 69], "orchhit": [60, 72],
}
NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def name(m):
    return f"{NAMES[m % 12]}{m // 12 - 1}"


def f0(x, sr, expect):
    """Pitch near the expected frequency: harmonic-sum search over +-1.5 semitones (avoids octave picks)."""
    x = x * np.hanning(len(x))
    n = 1 << 18
    X = np.abs(np.fft.rfft(x, n))
    freqs = np.fft.rfftfreq(n, 1 / sr)
    best, bf = -1, expect
    for c in np.linspace(-150, 150, 601):
        f = expect * 2 ** (c / 1200)
        s = 0.0
        for h in range(1, 6):
            i = int(round(f * h * n / sr))
            if i < len(X):
                s += X[max(0, i - 2):i + 3].max() / h
        if s > best:
            best, bf = s, f
    return bf


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    a = ap.parse_args()
    os.makedirs(a.work, exist_ok=True)
    worst = 0.0
    fails = []
    for bits, rate in ((16, 22050), (8, 16000)):
        lines = ["title tuning", "tempo 120", f"quality {bits} {rate}"]
        for inst in TESTS:
            lines.append(f"inst {inst} {inst} vol=60")
        total = sum(len(v) for v in TESTS.values())
        lines.append(f"section s {total}")
        bar = 0
        for inst, notes in TESTS.items():
            toks = ["rw"] * bar + [f"{name(m)}h rh" for m in notes] + ["rw"] * (total - bar - len(notes))
            lines.append(f"  {inst}: " + " | ".join(toks))
            bar += len(notes)
        lines.append("order s")
        path = os.path.join(a.work, "tuning.txt")
        with open(path, "w") as f:
            f.write("\n".join(lines) + "\n")
        sc, data, info = C.compile_score(path)
        xm = os.path.join(a.work, "tuning.xm")
        with open(xm, "wb") as f:
            f.write(data)
        wav = os.path.join(a.work, "tuning.wav")
        check.render(xm, wav)
        x, sr = check.read_wav(wav)
        mono = x.mean(axis=1)
        bar_s = 2.0
        bar = 0
        for inst, notes in TESTS.items():
            for m in notes:
                t0 = bar * bar_s + 0.15
                seg = mono[int(t0 * sr):int((t0 + 0.6) * sr)]
                exp = 440 * 2 ** ((m - 69) / 12)
                got = f0(seg, sr, exp)
                cents = 1200 * np.log2(got / exp)
                worst = max(worst, abs(cents))
                tol = 60 if inst == "tubular" else 25   # bell: the heard strike tone is not the partial series
                flag = "" if abs(cents) < tol else "  <-- off"
                if flag:
                    fails.append((bits, inst, name(m), round(cents)))
                print(f"{bits:2d}-bit {inst:8s} {name(m):4s} {exp:7.1f} Hz -> {got:7.1f} Hz  {cents:+6.1f} c{flag}")
                bar += 1
        for p in (path, xm, wav):
            os.remove(p)
    # loop continuity on the stored bank
    bank = C.load_bank()
    jumps = []
    for iname, inst in bank["instruments"].items():
        for z in inst["zones"]:
            if not z["loop_len"]:
                continue
            d, _ = sf.read(os.path.join(C.BANK_DIR, z["file"]))
            ls, le = z["loop_start"], z["loop_start"] + z["loop_len"]
            seg = d[ls:le]
            rms = np.sqrt(np.mean(seg ** 2)) + 1e-9
            step = abs(d[le - 1] - d[ls]) / rms
            typical = np.median(np.abs(np.diff(seg))) / rms + 1e-9
            jumps.append((step / typical, iname, z["file"]))
    jumps.sort(reverse=True)
    print("largest loop-wrap steps (relative to the median sample step inside the loop):")
    for j in jumps[:6]:
        print(f"   {j[0]:6.2f}x  {j[1]} {j[2]}")
    print(f"worst tuning error {worst:.1f} cents; failures: {fails or 'none'}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
