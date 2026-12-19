# trackergen

Original, procedurally composed tracker music for Octabrix, in the style of late-1990s and
early-2000s PC tracker and demoscene music.

- **analyze**: reads `.it`, `.s3m`, `.xm` and `.mod` files with our own parser and writes
  aggregate style statistics only (`profiles/*.json`).
- **generate**: a seeded composer that writes FastTracker 2 `.xm` modules. Every instrument
  sample is synthesised by `trackergen/synth.py`.
- **similarity guard**: rejects any piece that resembles the reference modules too closely.
- **verify / preview**: a strict XM structure check, a cell round-trip, and a render with the
  official `openmpt123`.

Background and analysis results: [docs/research/tracker-music.md](../../docs/research/tracker-music.md).

## Provenance

The output is original and procedural.
- No reference sample, pattern, melody or rhythm is copied, stored or transcribed.
- The reference modules live outside the repo, in `../reference/tracker-music`. They are read
  only at runtime, by `analyze.py` and by the guard.
- Profiles hold histograms, percentiles, fixed-size position averages and chord-function
  bigrams. `check_profile_safe()` refuses to write a profile that contains a numeric list of
  any other length or an n-gram key longer than 2.

## Setup

```sh
cd tools/trackergen
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt      # Windows; use .venv/bin/python elsewhere
```

Rendering previews needs `openmpt123`, from the official libopenmpt build at
<https://lib.openmpt.org/libopenmpt/download/>. Unzip it into `tools/openmpt-dl/ex/`, which is
gitignored. You can also set `OPENMPT123=/path/to/openmpt123`. Without it, `generate.py` still
writes and verifies the `.xm` files and skips the previews.

The reference folder defaults to `../reference/tracker-music`, a sibling of the repo. Override
it with `OCTABRIX_TRACKER_REFS` or `--refs`.

## Run

```sh
# 1. style profiles from the reference modules (aggregates only)
.venv/Scripts/python analyze.py                 # -> profiles/<module>.json + profiles/aggregate.json
.venv/Scripts/python analyze.py some.xm         # analyse any module, e.g. our own output

# 1b. per-instrument timbre descriptors (numbers only) for the reference-style instrument sets
.venv/Scripts/python analyze.py --timbre ../../../reference/tracker-music/a-windf.it ../../../reference/tracker-music/bz_pif.it
#     -> profiles/a-windf-timbre.json, profiles/bz_pif-timbre.json

# 2. compose the four demo pieces (guarded, verified, previewed)
.venv/Scripts/python generate.py                # all roles
.venv/Scripts/python generate.py --role action --seed 42
.venv/Scripts/python generate.py --no-preview   # skip openmpt123
# reference-style sets (2 pieces each), with OGG copies for listening
.venv/Scripts/python generate.py --role fjords --role strategy --ogg-dir ../../review/music

# 3. self-tests: instrument tuning (rendered, measured), XM writer/reader, profile safety
.venv/Scripts/python selftest.py

# optional: coarse tempo/key/loudness of an audio file
.venv/Scripts/python audio_probe.py out/octabrix_theme.wav
```

Outputs:

| Path | What | Git |
|---|---|---|
| `client/public/music/<name>.xm` | the module the game loads | committed |
| `tools/trackergen/out/<name>.wav` | 44.1 kHz preview rendered by openmpt123 | ignored |
| `tools/trackergen/out/<name>.report.json` | seed, key/mode, progressions, guard scores, verification | ignored |

Roles and default seeds: `heroic` (menu/trailer theme) 1101, `explore` 2202,
`action` (Brickbattle) 3303, `hangout` 4404.

Reference-style sets, written as `octabrix_fjordstyle_{1,2}` and
`octabrix_strategystyle_{1,2}`:
- `fjords` (5505, 5606) and `strategy` (6707, 6808).
- They use instruments synthesised from the timbre descriptors (`trackergen/timbre_synth.py`).

If the guard rejects a candidate, the seed advances
by 1000 and the piece is composed again, up to 12 times. The seed that was used is in the report.

## Layout

| File | Role |
|---|---|
| `trackergen/modfile.py` | IT / S3M / XM / MOD reader that decodes headers, orders and patterns. It does not decode sample PCM. |
| `trackergen/analysis.py` | Aggregate statistics, role inference, key and chord estimation, `check_profile_safe()` |
| `trackergen/synth.py` | Procedural instruments: additive, subtractive, FM, Karplus-Strong, noise drums |
| `trackergen/timbre.py` | Per-instrument timbre descriptors: envelope, loop, 12-harmonic fingerprint, centroid, noise, ensemble width, usage |
| `trackergen/timbre_synth.py` | Builds the fjords-style and strategy-style instruments from those descriptor numbers, using our own oscillators and noise only |
| `trackergen/compose.py` | Rule-based composer. The profile tunes its distributions. |
| `trackergen/xm.py` | XM 1.04 writer: delta-coded 8/16-bit samples, envelopes, auto-vibrato |
| `trackergen/guard.py` | Similarity guard. It works at runtime only and writes nothing to disk. |
| `trackergen/verify.py` | Strict XM structure walk, round-trip, openmpt123 info/render, WAV statistics |

## Similarity guard

For each monophonic line (channel × instrument), in both the candidate and the references, the
guard compares:

- distinct 5-interval contours. A piece is rejected if more than 20 % of its contours appear in
  the references.
- any shared 8-interval contour. One is enough to reject.
- distinct 2-bar onset masks. A piece is rejected if more than 40 % of its masks appear in the
  references.

- harmony: collapsed chord-root degree sequences. A piece is rejected if more than 50 % of its
  distinct 4-chord sequences appear in the references, or if any 6-chord sequence does.

Low-information material is ignored: mostly repeated notes, a single repeated step, period-2
trills, sparse or strictly periodic pulses. The thresholds are in `guard.DEFAULTS`. As a check,
each reference module scores 100 % against the set and is rejected. Our four pieces score
0.2–1.1 % melodic and 2–4 % rhythmic overlap.
