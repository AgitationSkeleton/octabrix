"""Self-tests for trackergen (no reference files needed).

    python selftest.py

1. Tuning: every pitched synthesised instrument plays A-4 (440 Hz) in a one-off XM, rendered
   with openmpt123; the measured fundamental must be within 15 cents.
2. Writer/reader: strict structure walk and cell round-trip of that XM.
3. Profile safety: check_profile_safe() on every committed profile JSON.
"""
import glob
import json
import math
import os
import sys
import tempfile
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from trackergen import analysis, synth, timbre_synth, verify, xm  # noqa: E402
timbre_synth.register()


def measure_f0(path, start_s, dur_s):
    with wave.open(path, "rb") as w:
        sr, ch = w.getframerate(), w.getnchannels()
        w.setpos(int(start_s * sr))
        a = np.frombuffer(w.readframes(int(dur_s * sr)), dtype="<i2").astype(float).reshape(-1, ch).mean(1)
    a *= np.hanning(len(a))
    n = 1 << 18
    spec = np.abs(np.fft.rfft(a, n))
    freqs = np.fft.rfftfreq(n, 1 / sr)
    band = (freqs > 300) & (freqs < 600)          # A4 fundamental region
    return float(freqs[band][np.argmax(spec[band])])


def main():
    pitched = [k for k in synth.BUILDERS if synth.build(k).base_hz]
    insts = [synth.build(k) for k in pitched]
    rows = 32 * len(insts)
    nch = 2
    pats = []
    for i, _ in enumerate(insts):
        p = [[xm.XCell() for _ in range(nch)] for _ in range(32)]
        p[0][0] = xm.XCell(note=xm.midi_to_xm(69), ins=i + 1, vol=0x50)
        p[24][0] = xm.XCell(note=xm.KEY_OFF)
        pats.append(p)
    song = xm.Song("tuning test", nch, pats, list(range(len(pats))), insts, speed=6, bpm=125)
    data = xm.write(song)
    print("structure:", verify.strict_structure(data))
    print("roundtrip cells:", verify.roundtrip(song, data))
    exe = verify.find_openmpt123()
    ok = True
    if exe:
        with tempfile.TemporaryDirectory() as td:
            p = os.path.join(td, "tune.xm")
            with open(p, "wb") as fh:
                fh.write(data)
            verify.openmpt_render(exe, p, os.path.join(td, "tune.wav"))
            row_s = 6 * 2.5 / 125
            for i, k in enumerate(pitched):
                f = measure_f0(os.path.join(td, "tune.wav"), i * 32 * row_s + 0.15, 0.5)
                cents = 1200 * math.log2(f / 440.0)
                flag = "ok" if abs(cents) <= 15 else "OUT OF TUNE"
                ok &= abs(cents) <= 15
                print(f"  {k:9s} {f:7.2f} Hz  {cents:+6.1f} cents  {flag}")
    else:
        print("openmpt123 not found: tuning render skipped")
    for f in glob.glob(os.path.join(HERE, "profiles", "*.json")):
        with open(f, encoding="utf-8") as fh:
            analysis.check_profile_safe(json.load(fh))
    print("profiles: safe")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
