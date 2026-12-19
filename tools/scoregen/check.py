"""Objective self-checks for scoregen pieces (we cannot listen, so we measure).

    python -I check.py scores/frostlight.txt [--work DIR] [--wav-out DIR] [--ogg]

1. Full-mix render with openmpt123: peak (dBFS), integrated loudness (ITU-R BS.1770 K-weighted,
   gated; "LUFS"), clipping.
2. Stems: one render per part (--solo); RMS per part while it plays, and per section.
3. Silence: for every part, the longest stretch inside its scored sections where the stem is more
   than 30 dB below its own median, compared with the longest scored rest.
4. Sustain: pads/voices must have loop points on every sample and no releases inside a section
   other than the scored ones (counted from the score).
5. Texture: the set of active parts per section and what changes at every section boundary.
6. Similarity guard from tools/trackergen against the local reference modules.
Writes a JSON report next to the WAV output.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import compile as C  # noqa: E402

OPENMPT = os.path.join(C.REPO, "tools", "openmpt-dl", "ex", "openmpt123", "amd64", "openmpt123.exe")
SUSTAINED = {"slowstr", "strings", "choir", "oohs", "warmpad", "voxpad", "horn", "brass", "flute", "sawlead"}


def render(xm_path, wav_path, rate=44100):
    r = subprocess.run([OPENMPT, "--render", "--force", "--banner", "0", "--no-float", "--samplerate", str(rate),
                        "--output-type", "wav", xm_path], capture_output=True, text=True, timeout=900)
    produced = xm_path + ".wav"
    if r.returncode != 0 or not os.path.exists(produced):
        raise RuntimeError(f"openmpt123 failed: {r.stdout[-300:]} {r.stderr[-300:]}")
    os.replace(produced, wav_path)


def read_wav(path):
    with wave.open(path, "rb") as w:
        n, ch, sr = w.getnframes(), w.getnchannels(), w.getframerate()
        a = np.frombuffer(w.readframes(n), dtype="<i2").astype(np.float64).reshape(-1, ch) / 32768.0
    return a, sr


def _kweight(x, sr):
    """BS.1770 K-weighting via frequency-domain application of the two-stage filter response."""
    n = len(x)
    nfft = 1 << int(np.ceil(np.log2(n)))
    f = np.fft.rfftfreq(nfft, 1 / sr)
    s = 2j * np.pi * f
    # stage 1: high shelf (+4 dB above ~1.5 kHz); stage 2: high-pass ~38 Hz (RLB). Analog prototypes.
    w0 = 2 * np.pi * 1681.97
    q1 = 0.7072
    g = 10 ** (3.99984 / 20)
    shelf = (g * s ** 2 + np.sqrt(g) * w0 / q1 * s + w0 ** 2) / (s ** 2 + w0 / q1 * s + w0 ** 2)
    w1 = 2 * np.pi * 38.135
    hp = s ** 2 / (s ** 2 + w1 / 0.5003 * s + w1 ** 2)
    H = shelf * hp
    X = np.fft.rfft(x, n=nfft, axis=0)
    return np.fft.irfft(X * H[:, None], n=nfft, axis=0)[:n]


def lufs(a, sr):
    y = _kweight(a, sr)
    blk, hop = int(0.4 * sr), int(0.1 * sr)
    ms = []
    for i in range(0, len(y) - blk, hop):
        ms.append(np.sum(np.mean(y[i:i + blk] ** 2, axis=0)))
    ms = np.array(ms)
    lk = -0.691 + 10 * np.log10(ms + 1e-12)
    g = ms[lk > -70]
    if not len(g):
        return -99.0
    rel = -0.691 + 10 * np.log10(np.mean(g)) - 10
    g2 = ms[(lk > -70) & (lk > rel)]
    return float(-0.691 + 10 * np.log10(np.mean(g2)))


def db(x):
    return float(20 * np.log10(max(x, 1e-9)))


def section_spans(plan):
    t = 0.0
    spb = 60.0 / plan["tempo"]
    spans = []
    for o in plan["order"]:
        dur = plan["sections"][o]["bars"] * 4 * spb
        spans.append((o, t, t + dur))
        t += dur
    return spans


def scored_rest_max(plan, part):
    """Longest scored gap (seconds) inside sections where the part plays (between note end and next start,
    counting a decaying note's release as silence once it has ended)."""
    spb = 60.0 / plan["tempo"] / 4
    worst = 0.0
    for o in plan["order"]:
        sec = plan["sections"][o]
        vs = sec["parts"].get(part)
        if not vs:
            continue
        rows = sec["bars"] * 16
        on = np.zeros(rows, bool)
        for v in vs:
            for (r, d, *_rest) in v:
                on[r:r + d] = True
        run = best = 0
        for x in on:
            run = 0 if x else run + 1
            best = max(best, run)
        worst = max(worst, best * spb)
    return worst


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("score")
    ap.add_argument("--work", required=True)
    ap.add_argument("--wav-out", default=None)
    ap.add_argument("--ogg", action="store_true")
    ap.add_argument("--no-stems", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.work, exist_ok=True)
    name = os.path.splitext(os.path.basename(a.score))[0]
    sc, data, info = C.compile_score(a.score)
    plan = C.plan_json(sc, info)
    xm = os.path.join(a.work, name + ".xm")
    with open(xm, "wb") as f:
        f.write(data)
    wav = os.path.join(a.work, name + ".wav")
    render(xm, wav)
    mix, sr = read_wav(wav)
    rep = {"name": name, "seconds": round(len(mix) / sr, 1), "xm_bytes": len(data), "channels": info["nch"]}
    rep["peak_dbfs"] = round(db(np.max(np.abs(mix))), 2)
    rep["clipped_samples"] = int(np.sum(np.abs(mix) >= 0.9999))
    rep["lufs_integrated"] = round(lufs(mix, sr), 1)
    side = mix[:, 0] - mix[:, 1]
    mid = mix.mean(axis=1)
    rep["stereo_side_to_mid"] = round(float(np.sqrt(np.mean(side ** 2)) / (np.sqrt(np.mean(mid ** 2)) + 1e-12)), 3)
    spans = section_spans(plan)
    rep["section_rms_dbfs"] = {f"{i}:{o}": round(db(np.sqrt(np.mean(mid[int(t0 * sr):int(t1 * sr)] ** 2))), 1)
                               for i, (o, t0, t1) in enumerate(spans)}

    # texture per section (from the score) and boundary changes
    active = [(o, sorted(p for p, vs in plan["sections"][o]["parts"].items() if any(vs))) for o in plan["order"]]
    changes = []
    ri = plan["order"].index(plan["restart"]) if plan.get("restart") else 0
    for (o1, p1), (o2, p2) in zip(active, active[1:] + [active[ri]]):
        changes.append({"from": o1, "to": o2, "enter": sorted(set(p2) - set(p1)), "exit": sorted(set(p1) - set(p2)),
                        "loop_seam": o2 == active[ri][0] and o1 == active[-1][0]})
    rep["texture"] = {o: p for o, p in active}
    rep["boundaries"] = changes
    rep["boundaries_without_change"] = [c for c in changes if not c["enter"] and not c["exit"] and not c["loop_seam"]]

    # sustain: loops on sustained instruments, releases inside sections for multi-voice pads
    insts = {p: v["inst"] for p, v in plan["parts"].items()}
    bank = C.load_bank()
    loops = {}
    for p, inst in insts.items():
        if inst in SUSTAINED:
            zs = bank["instruments"][inst]["zones"]
            loops[p] = all(z["loop_len"] > 0 for z in zs)
    rep["sustain_loops_ok"] = loops
    rel = {}
    for p, v in plan["parts"].items():
        if v["voices"] < 2:
            continue
        cnt = []
        for o in plan["sections"]:
            sec = plan["sections"][o]
            rows = sec["bars"] * 16
            for vi, evs in enumerate(sec["parts"].get(p, [])):
                for k, (r, d, *_x) in enumerate(evs):
                    end = r + d
                    nxt = evs[k + 1][0] if k + 1 < len(evs) else None
                    if end < rows and (nxt is None or nxt > end):
                        cnt.append(f"{o}:v{vi + 1}@bar{end // 16 + 1}")
        held = sum(1 for o in plan["sections"] for evs in plan["sections"][o]["parts"].get(p, [])
                   for (r, d, *_x) in evs if d > 16)
        rel[p] = {"releases_inside_sections": cnt, "notes_held_over_a_barline": held}
    rep["pad_releases"] = rel

    # stems
    if not a.no_stems:
        stems = {}
        for p in plan["parts"]:
            _, sdata, _ = C.compile_score(a.score, solo=p)
            sx = os.path.join(a.work, f"{name}__{p}.xm")
            with open(sx, "wb") as f:
                f.write(sdata)
            sw = os.path.join(a.work, f"{name}__{p}.wav")
            render(sx, sw, rate=22050)
            s, ssr = read_wav(sw)
            m = np.sqrt(np.mean(s ** 2, axis=1))
            hop = int(ssr * 0.05)
            env = np.array([np.sqrt(np.mean(m[i:i + hop] ** 2)) for i in range(0, len(m) - hop, hop)])
            playing = np.zeros(len(env), bool)
            per_sec = {}
            for i, (o, t0, t1) in enumerate(spans):
                if any(plan["sections"][o]["parts"].get(p, [])):
                    i0, i1 = int(t0 / 0.05), int(t1 / 0.05)
                    playing[i0:i1] = True
                    seg = s[int(t0 * ssr):int(t1 * ssr)]
                    per_sec[f"{i}:{o}"] = round(db(np.sqrt(np.mean(seg ** 2))), 1)
            if not playing.any():
                continue
            act = env[playing[:len(env)]]
            med = np.median(act[act > 1e-6]) if np.any(act > 1e-6) else 1e-9
            quiet = act < med * 10 ** (-30 / 20)
            run = best = 0
            for q in quiet:
                run = run + 1 if q else 0
                best = max(best, run)
            dips = None
            if plan["parts"][p]["voices"] > 1:
                # pads: 50 ms frames more than 12 dB below the median of the surrounding 2 s
                idx = np.where(playing[:len(env)])[0]
                dips = 0
                dip_t = []
                for i in idx:
                    lo, hi = max(0, i - 20), min(len(env), i + 20)
                    if env[i] < np.median(env[lo:hi]) * 10 ** (-12 / 20):
                        dips += 1
                        dip_t.append(round(float(i) * 0.05, 2))
                print(f"   {p} dips at {dip_t[:12]}")
            stems[p] = {"pad_dips_50ms": dips, "rms_dbfs_while_playing": round(db(np.sqrt(np.mean(act ** 2))), 1),
                        "peak_dbfs": round(db(np.max(np.abs(s))), 1),
                        "longest_quiet_s": round(best * 0.05, 2),
                        "longest_scored_rest_s": round(scored_rest_max(plan, p), 2),
                        "per_section_rms": per_sec}
            os.remove(sx)
            os.remove(sw)
        rep["stems"] = stems
        rep["unexpected_silence"] = {p: v for p, v in stems.items()
                                     if v["longest_quiet_s"] > v["longest_scored_rest_s"] + 1.5}

    # similarity guard
    sys.path.insert(0, os.path.join(C.REPO, "tools", "trackergen"))
    try:
        from trackergen import modfile
        from trackergen.config import reference_dir
        from trackergen.guard import Guard
        g = Guard(reference_dir())
        rep["guard"] = g.check(modfile.read_xm(data))
        rep["guard"].pop("thresholds", None)
    except Exception as e:  # noqa: BLE001
        rep["guard"] = {"status": "error", "reason": repr(e)}

    if a.wav_out:
        os.makedirs(a.wav_out, exist_ok=True)
        if a.ogg:
            import soundfile as sf
            # libsndfile's Vorbis encoder crashes on very large single writes: stream in blocks
            with sf.SoundFile(os.path.join(a.wav_out, name + ".ogg"), "w", sr, mix.shape[1],
                              format="OGG", subtype="VORBIS") as fo:
                for i in range(0, len(mix), 16384):
                    fo.write(mix[i:i + 16384])
        with open(os.path.join(a.wav_out, name + ".check.json"), "w") as f:
            json.dump(rep, f, indent=1)
    os.remove(xm)
    os.remove(wav)
    print(json.dumps({k: rep[k] for k in rep if k not in ("stems", "section_rms_dbfs", "texture", "boundaries", "pad_releases")}, indent=1))
    if "stems" in rep:
        for p, v in rep["stems"].items():
            print(f"  {p:8s} rms {v['rms_dbfs_while_playing']:6.1f}  peak {v['peak_dbfs']:6.1f}  quiet {v['longest_quiet_s']:5.2f}s (scored rest {v['longest_scored_rest_s']:5.2f}s)" + (f"  pad dips {v['pad_dips_50ms']}" if v['pad_dips_50ms'] is not None else ""))


if __name__ == "__main__":
    main()
