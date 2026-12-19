"""Generate original tracker pieces (.xm) with procedural instruments.

    python generate.py                       # all four roles, default seeds
    python generate.py --role action --seed 7
    python generate.py --no-preview          # skip openmpt123 rendering

Outputs:
  client/public/music/<name>.xm              the module (committed)
  tools/trackergen/out/<name>.wav            preview render (gitignored)
  tools/trackergen/out/<name>.report.json    composition metadata, guard + verification results
"""
import argparse
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from trackergen import compose, modfile, verify, xm  # noqa: E402
from trackergen.config import reference_dir  # noqa: E402
from trackergen.guard import Guard  # noqa: E402

REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
# role -> [(output name, default seed)]
TRACKS = {"heroic": [("octabrix_theme", 1101)], "explore": [("octabrix_explore", 2202)],
          "action": [("octabrix_brickbattle", 3303)], "hangout": [("octabrix_hangout", 4404)],
          "fjords": [("octabrix_fjordstyle_1", 5505, {"tonic": 2}),
                     ("octabrix_fjordstyle_2", 5606, {"tonic": 9, "mode": "dorian", "title": "Octabrix Northwind"})],
          "strategy": [("octabrix_strategystyle_1", 6707, {"tonic": 0}),
                       ("octabrix_strategystyle_2", 6808, {"tonic": 7, "title": "Octabrix Vanguard"})]}
DEFAULT_ROLES = ["heroic", "explore", "action", "hangout"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--role", choices=list(TRACKS), action="append",
                    help="default: the four original roles; fjords/strategy are the reference-style sets")
    ap.add_argument("--ogg-dir", default=None, help="also write OGG Vorbis copies of the previews here")
    ap.add_argument("--seed", type=int)
    ap.add_argument("--profile", default=os.path.join(HERE, "profiles", "aggregate.json"))
    ap.add_argument("--refs", default=None, help="reference folder for the similarity guard")
    ap.add_argument("--music-dir", default=os.path.join(REPO, "client", "public", "music"))
    ap.add_argument("--out", default=os.path.join(HERE, "out"))
    ap.add_argument("--max-tries", type=int, default=12)
    ap.add_argument("--no-preview", action="store_true")
    a = ap.parse_args()

    style = compose.load_style(a.profile)
    guard = Guard(a.refs or reference_dir())
    if not guard.available:
        print("similarity guard: reference folder not found -> SKIPPED (pieces are not checked)")
    os.makedirs(a.music_dir, exist_ok=True)
    os.makedirs(a.out, exist_ok=True)
    exe = None if a.no_preview else verify.find_openmpt123()
    if not a.no_preview and not exe:
        print("openmpt123 not found (set OPENMPT123); skipping previews")

    jobs = [(role, t[0], t[1], t[2] if len(t) > 2 else {}) for role in (a.role or DEFAULT_ROLES) for t in TRACKS[role]]
    for role, name, seed_default, overrides in jobs:
        seed0 = a.seed if a.seed is not None else seed_default
        attempts = []
        for t in range(a.max_tries):
            seed = seed0 + 1000 * t
            song, meta = compose.Composer(role, seed, style, **overrides).compose()
            data = xm.write(song)
            struct_info = verify.strict_structure(data)
            cells = verify.roundtrip(song, data)
            g = guard.check(modfile.read_xm(data))
            attempts.append({"seed": seed, "guard": {k: g.get(k) for k in ("status", "melodic_overlap", "long_ngram_matches",
                                                                          "rhythm_overlap", "harmony_overlap", "harmony_long_matches")}})
            if g["status"] != "reject":
                break
        else:
            sys.exit(f"{role}: no candidate passed the similarity guard in {a.max_tries} tries")
        path = os.path.join(a.music_dir, name + ".xm")
        with open(path, "wb") as fh:
            fh.write(data)
        try:
            rel = os.path.relpath(path, REPO).replace("\\", "/")
        except ValueError:
            rel = path
        report = {"file": rel, "seed": seed, "meta": meta,
                  "provenance": "original procedural composition; all samples synthesised by trackergen/synth.py",
                  "verify": {"strict_structure": struct_info, "roundtrip_cells": cells},
                  "guard": g, "attempts": attempts}
        if exe:
            tmp = os.path.join(a.out, name + ".xm")
            shutil.copyfile(path, tmp)
            report["verify"]["openmpt_info"] = verify.openmpt_info(exe, tmp)
            report["verify"]["preview"] = verify.openmpt_render(exe, tmp, os.path.join(a.out, name + ".wav"))
            os.remove(tmp)
            if a.ogg_dir:
                import soundfile as sf
                os.makedirs(a.ogg_dir, exist_ok=True)
                audio, sr = sf.read(os.path.join(a.out, name + ".wav"))
                ogg = os.path.join(a.ogg_dir, name + ".ogg")
                # write in blocks: one huge write overflows the stack inside libsndfile's encoder
                with sf.SoundFile(ogg, "w", sr, audio.shape[1], format="OGG", subtype="VORBIS",
                                  compression_level=0.55) as fh:
                    for i in range(0, len(audio), 16384):
                        fh.write(audio[i:i + 16384])
                report["verify"]["ogg_bytes"] = os.path.getsize(ogg)
        with open(os.path.join(a.out, name + ".report.json"), "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1)
        pv = report["verify"].get("preview", {})
        print(f"{role:8s} seed {seed:5d} -> {report['file']} ({struct_info['bytes'] // 1024} KiB) "
              f"guard={g['status']} mel={g.get('melodic_overlap')} long={g.get('long_ngram_matches')} "
              f"rhy={g.get('rhythm_overlap')} harm={g.get('harmony_overlap')}/{g.get('harmony_long_matches')} | {pv.get('seconds')} s, rms {pv.get('rms_dbfs')} dBFS, peak {pv.get('peak')}")


if __name__ == "__main__":
    main()
