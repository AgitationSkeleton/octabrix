"""Extract the instrument samples scoregen needs from FluidR3_GM.sf2 into samples/.

    python -I extract.py PATH/TO/FluidR3_GM.sf2

Writes samples/<instrument>/<zone>.flac (mono, 16-bit, at most 22050 Hz, loop-length-exact
resampling) and samples/bank.json (root key, tuning, loop points, key range, gain and the SF2 volume
envelope for every zone). See SAMPLES_LICENSE.md for the source and licence.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dsp  # noqa: E402
import sf2  # noqa: E402

OUT = os.path.join(HERE, "samples")
MAX_RATE = 22050

# name: (bank, program, options)
#   step:  keep every n-th zone (by root key) to save space; key ranges are re-derived at compile time
#   roots: (lo, hi) only zones whose root key is in this range
#   cap:   seconds; longer unlooped data is cut with a fade. Looped data longer than `cap` is
#          un-looped and faded unless sustain=True (pads, strings, voices, winds).
#   key:   drum kit: the single key to take
CATALOGUE = {
    "piano":    (0, 0,  dict(step=2, roots=(38, 96), cap=2.2)),
    "celesta":  (0, 8,  dict(cap=1.6)),
    "glock":    (0, 9,  dict(step=2, cap=1.4)),
    "vibes":    (0, 11, dict(step=2, roots=(50, 90), cap=1.8)),
    "tubular":  (0, 14, dict(cap=2.5)),
    "fbass":    (0, 33, dict(step=2, cap=4.4, sustain=True)),
    "synbass":  (0, 38, dict(cap=1.0)),
    "timpani":  (0, 47, dict(cap=2.4)),
    "strings":  (0, 48, dict(step=2, cap=4.0, sustain=True)),
    "slowstr":  (0, 49, dict(alias="strings")),   # same samples as strings, slower envelope
    "choir":    (0, 52, dict(step=2, cap=4.0, sustain=True, retune=True)),   # FluidR3 choir zones sit 20-35 c flat
    "oohs":     (0, 53, dict(cap=4.0, sustain=True)),
    "orchhit":  (0, 55, dict(cap=1.2)),
    "horn":     (0, 60, dict(cap=4.0, sustain=True)),
    "brass":    (0, 61, dict(step=2, cap=4.0, sustain=True)),
    "flute":    (0, 73, dict(step=2, cap=3.0, sustain=True)),
    "sawlead":  (0, 81, dict(cap=1.0, sustain=True, first_layer=True)),
    "warmpad":  (0, 89, dict(cap=4.0, sustain=True, only="Synth Strings 1")),
    "voxpad":   (0, 91, dict(cap=4.0, sustain=True, only="solo_vox")),
    "kick":     (128, 0, dict(key=36, cap=0.6)),
    "snare":    (128, 0, dict(key=38, cap=0.6)),
    "hat":      (128, 0, dict(key=42, cap=0.35)),
    "ohat":     (128, 0, dict(key=46, cap=1.0)),
    "crash":    (128, 0, dict(key=49, cap=2.5)),
    "tomlo":    (128, 0, dict(key=45, cap=1.0)),
    "tommid":   (128, 0, dict(key=47, cap=1.0)),
    "tomhi":    (128, 0, dict(key=50, cap=1.0)),
}


def tc2s(tc):
    return 0.0 if tc <= -12000 else float(2.0 ** (tc / 1200.0))


def pick_zones(zones, opt):
    zs = [z for z in zones if z["stype"] != 2]            # drop right halves of stereo pairs
    if "key" in opt:
        zs = [z for z in zs if z["key_lo"] <= opt["key"] <= z["key_hi"]][:1]
        return zs
    if "only" in opt:
        zs = [z for z in zs if z["sample"].name.startswith(opt["only"])]
    seen, uniq = set(), []
    for z in zs:                                         # one zone per key range (drops pan/detune layers)
        k = (z["key_lo"], z["key_hi"])
        if k in seen or any(u["sample"].name == z["sample"].name for u in uniq):
            continue
        if opt.get("first_layer") and any(z["root"] == u["root"] for u in uniq):
            continue
        seen.add(k)
        uniq.append(z)
    if "roots" in opt:
        lo, hi = opt["roots"]
        uniq = [z for z in uniq if lo <= z["root"] <= hi] or uniq
    uniq.sort(key=lambda z: z["root"])
    step = opt.get("step", 1)
    if step > 1 and len(uniq) > 2:
        keep = uniq[::step]
        if keep[-1] is not uniq[-1]:
            keep.append(uniq[-1])
        uniq = keep
    return uniq


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    path = sys.argv[1]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for blk in iter(lambda: f.read(1 << 20), b""):
            h.update(blk)
    font = sf2.load(path)
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    bank = {"source": os.path.basename(path), "sha256": h.hexdigest(), "instruments": {}}
    total = 0
    for name, (b, p, opt) in CATALOGUE.items():
        pname, zones = sf2.preset_zones(font, b, p)
        if "alias" in opt:
            z0 = [z for z in zones if z["stype"] != 2][0]
            bank["instruments"][name] = dict(bank["instruments"][opt["alias"]], preset=pname, program=p, env=dict(
                attack=tc2s(z0["attack"]), hold=tc2s(z0["hold"]), decay=tc2s(z0["decay"]),
                sustain_db=z0["sustain"] / 10.0, release=tc2s(z0["release"])))
            print(f"{name:9s} {pname:22s} alias of {opt['alias']}")
            continue
        zs = pick_zones(zones, opt)
        os.makedirs(os.path.join(OUT, name))
        entries = []
        for i, z in enumerate(zs):
            s = z["sample"]
            raw = font.smpl[z["start"]:z["end"]].astype(np.float64) / 32768.0
            loop = None
            if z["loop"] and z["loop_end"] - z["loop_start"] >= 8:
                loop = (z["loop_start"] - z["start"], z["loop_end"] - z["start"])
            cap = int(opt["cap"] * s.rate)
            if loop and loop[1] > cap and not opt.get("sustain"):
                loop = None
            if not loop and len(raw) > cap:
                raw = raw[:cap].copy()
                n = int(len(raw) * 0.2)
                raw[-n:] *= np.linspace(1, 0, n) ** 2
            if loop:
                raw = raw[:loop[1]]
            target = min(s.rate, MAX_RATE)
            data, rate, ls, ll = dsp.resample_sample(raw, s.rate, target, loop)
            data = np.clip(data, -1, 1)
            tune = z["tune_cents"]
            if opt.get("retune") and ll:
                cyc = data[ls:ls + ll]
                seg = np.tile(cyc, int(np.ceil(0.8 * rate / ll)))
                expect = 440 * 2 ** ((z["root"] - 69) / 12) * 2 ** (-tune / 1200)
                dev = 1200 * np.log2(dsp.pitch_near(seg, rate, expect) / expect)
                tune -= int(round(dev))
                print(f"   retune {name} root {z['root']}: measured {dev:+.0f} c")
            fn = f"{i:02d}_{z['root']}.flac"
            sf.write(os.path.join(OUT, name, fn), data, int(round(rate)), subtype="PCM_16")
            total += len(data) * 2
            key = opt.get("key")
            entries.append(dict(file=f"{name}/{fn}", rate=rate, root=z["root"], tune_cents=tune,
                                loop_start=ls, loop_len=ll, key_lo=key if key else z["key_lo"],
                                key_hi=key if key else z["key_hi"], gain=10 ** (-z["atten"] / 200.0),
                                sample_name=s.name))
        z0 = zs[0]
        bank["instruments"][name] = dict(
            preset=pname, bank=b, program=p, drum_key=opt.get("key"), zones=entries,
            env=dict(attack=tc2s(z0["attack"]), hold=tc2s(z0["hold"]), decay=tc2s(z0["decay"]),
                     sustain_db=z0["sustain"] / 10.0, release=tc2s(z0["release"])))
        print(f"{name:9s} {pname:22s} zones={len(entries)}")
    with open(os.path.join(OUT, "bank.json"), "w") as f:
        json.dump(bank, f, indent=1)
    print(f"pcm bytes (16-bit) {total}, sf2 sha256 {h.hexdigest()}")


if __name__ == "__main__":
    main()
