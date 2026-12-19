# scoregen

Hand-written text scores compiled into FastTracker 2 (`.xm`) modules. The instruments are real
samples from the MIT-licensed FluidR3 General MIDI SoundFont; see
[SAMPLES_LICENSE.md](SAMPLES_LICENSE.md).

This replaces the statistical composer and the synthesised instruments of `tools/trackergen`.
From trackergen we still use only the similarity guard and the reference-module reader.

| File | What |
|---|---|
| `scores/*.txt` | the compositions (one file per piece; the header comment gives form, key and texture) |
| `compile.py` | score → `.xm` in `client/public/music/original/` |
| `check.py` | objective self-checks: render, loudness, stems, silence, sustain, texture, similarity guard |
| `selftest.py` | tuning test: renders every instrument and pitch-tracks it, and checks loop-wrap continuity |
| `extract.py` | one-off: SoundFont → `samples/*.flac` + `samples/bank.json` |
| `sf2.py`, `dsp.py`, `score.py` | SoundFont reader, loop-exact resampling, score parser |

## Setup and run

```sh
cd tools/scoregen
python -m venv .venv
.venv/Scripts/python -m pip install numpy soundfile          # .venv/bin/python elsewhere

.venv/Scripts/python -I compile.py scores/frostlight.txt      # -> client/public/music/original/frostlight.xm
.venv/Scripts/python -I check.py scores/frostlight.txt --work /tmp/sg --wav-out ../../review/music/original --ogg
.venv/Scripts/python -I selftest.py --work /tmp/sg
```

`check.py` and `selftest.py` render with the official `openmpt123`, which is expected in
`tools/openmpt-dl/ex/openmpt123/amd64/` (gitignored; see `tools/trackergen/README.md`).

The samples are already extracted and committed, so you do not need the SoundFont.
To re-extract, download it (see SAMPLES_LICENSE.md) and run
`python -I extract.py PATH/TO/FluidR3_GM.sf2`.

## Score format

Line-based. `#` followed by a space starts a comment; `F#4` is a note, not a comment.

```
title    Frostlight Harbor
tempo    100                 # BPM; 1 row = one 16th note, 16 rows per 4/4 bar (XM speed 6)
key      E minor             # documentation
quality  8 16000             # sample bits and rate the samples are converted to
restart  A1                  # section the module loops back to
gain     64                  # XM global volume 0..64
mix      1.25                # multiplies every part volume (each capped at 64)

inst NAME BANK [vol=0..64] [pan=-64..64] [voices=N] [alt] [hold] [echo=rows,factor,pan]
              [attack=s] [decay=s] [sustain_db=dB] [release=s] [vib=type,sweep,depth,rate]
              [share=OTHERPART] [oneshot] [hot]

def NAME = tokens ...        # reusable material; use as $NAME or $NAME*4

section NAME BARS
  chords: Em | C | G | D     # chord plan, for the reader and the README
  PART:   tokens | tokens ...  # several lines for one part are joined; every bar must sum to 16

order intro A1 A2 B1 ...
```

### Tokens

- **Note**: `E5q`, `F#4h.`, `Bb3w+q`. Durations: `w` 16, `h` 8, `q` 4, `e` 2, `s` 1 sixteenths.
  A trailing `.` makes the value dotted; `+` adds values together.
- **Chord**: `[E3 B3 G4]w`. Voice *i* gets the *i*-th note. With `hold`, a voice whose pitch does
  not change keeps sounding across the chord change; it is not struck again.
- **Rest**: `rq`. **Tie**: `~q` lengthens the previous note. A part line that starts with a tie
  carries its note across the section boundary.
- **Dynamics**: `v40` sets the level (0–64, relative to the part volume) for the notes that follow.
  `@56` after a duration accents one note.
- **Figure**: `fig(e: 1 2 3 4 3 2 3 4)`. Each later chord token is played as a broken chord: the
  chord tones in that index order, at the given rate. Index *n* + 4 on a four-note chord is the
  first tone an octave up. `fig()` turns the figure off.
- **Roll**: `E2w!roll` repeats the note every 32nd (`E93` retrigger on every row), with a
  crescendo.
- **Drum grid**: for drum parts, 16 characters per bar: `X` 64, `x` 50, `o` 34, `.` rest.

### Behaviour that matters musically

- **Note lengths are exact.** A note sounds until its written end. A key-off, which starts the
  envelope release, is written only where a rest follows, or at a section start where the part
  is absent. Layers therefore enter and leave only at section boundaries or at written rests.
- **`alt`** gives each voice two channels. A new note starts on the other channel, and the
  previous note is released while the new one attacks, so pads and leads connect without gaps.
  Slot parity carries across sections in play order.
- **`echo=3,0.45,-52`** is a delayed copy of voice 1 on its own channel: 3 rows later, at 45 %
  volume, panned to -52.
- **Instruments**: SF2 key zones become XM multisample keymaps. Only the zones the score
  actually uses are kept. Every sample is tuned via relative note + finetune from its root key
  and SF2 tuning. Sustain loops are kept, and the loop length stays an exact sample count after
  resampling. The SF2 volume envelope becomes an XM envelope with a sustain point, and the
  release becomes the XM fadeout.
- **`hot`** normalises an instrument to its 99.7th percentile and soft-clips the few attack peaks
  above it. Sustained horn, brass and string tones then sit louder at the same channel volume.
