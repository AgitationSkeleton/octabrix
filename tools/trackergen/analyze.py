"""Analyse tracker modules into aggregate style profiles.

    python analyze.py [--refs DIR] [--out profiles/] [files...]
    python analyze.py --timbre REF/a-windf.it REF/bz_pif.it     # per-instrument timbre descriptors

Writes one profile per module plus `aggregate.json`. Profiles hold aggregate statistics only
(see trackergen/analysis.py); they are validated with check_profile_safe() before writing.
"""
import argparse
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from trackergen import analysis, modfile  # noqa: E402
from trackergen.config import reference_dir  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*")
    ap.add_argument("--refs", default=None, help="reference module folder (default: config / env OCTABRIX_TRACKER_REFS)")
    ap.add_argument("--timbre", action="store_true",
                    help="write per-instrument timbre descriptors (<module>-timbre.json) instead of style profiles")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "profiles"))
    a = ap.parse_args()
    files = a.files
    if not files:
        d = a.refs or reference_dir()
        if not d or not os.path.isdir(d):
            sys.exit(f"reference folder not found: {d!r} (set OCTABRIX_TRACKER_REFS or pass --refs)")
        files = sorted(f for ext in ("it", "s3m", "xm", "mod") for f in glob.glob(os.path.join(d, f"*.{ext}")))
    os.makedirs(a.out, exist_ok=True)
    if a.timbre:
        from trackergen import timbre
        for f in files:
            name = os.path.basename(f)
            t = timbre.module_timbre(modfile.load(f), name)
            analysis.check_profile_safe(t)
            out = os.path.join(a.out, os.path.splitext(name)[0] + "-timbre.json")
            with open(out, "w", encoding="utf-8") as fh:
                json.dump(t, fh, indent=1)
            print(f"{name}: {len(t['instruments'])} instruments -> {os.path.basename(out)}")
        return
    profiles = []
    for f in files:
        m = modfile.load(f)
        name = os.path.basename(f)
        p = analysis.analyse_module(m, name)
        analysis.check_profile_safe(p)
        profiles.append(p)
        stem = os.path.splitext(name)[0]
        with open(os.path.join(a.out, f"{stem}.json"), "w", encoding="utf-8") as fh:
            json.dump(p, fh, indent=1)
        print(f"{name}: {p['tonality']['key']} {p['tonality']['mode']}, {p['timing']['effective_bpm']} bpm, "
              f"{p['mix']['channels_used']} ch, roles {p['role_instrument_counts']}")
    if len(profiles) > 1:
        agg = analysis.aggregate(profiles)
        analysis.check_profile_safe(agg)
        with open(os.path.join(a.out, "aggregate.json"), "w", encoding="utf-8") as fh:
            json.dump(agg, fh, indent=1)
        print("wrote aggregate.json")


if __name__ == "__main__":
    main()
