# Instrument samples: source and licence

Every instrument sample in `samples/` and in the modules under `client/public/music/original/`
comes from the **Fluid (R3) General MIDI SoundFont** (`FluidR3_GM.sf2`). The extraction is
done by `extract.py`. No other sample source is used: nothing comes from the reference modules,
and no instrument is synthesised.

## Source

| | |
|---|---|
| SoundFont | `FluidR3_GM.sf2`, Fluid Release 3, by Frank Wen |
| Downloaded from | Debian package `fluid-soundfont-gm` 3.1-6: <http://deb.debian.org/debian/pool/main/f/fluid-soundfont/fluid-soundfont-gm_3.1-6_all.deb> |
| Package SHA-256 | `9965fbcc6acee17d6f72b685d28c7f968ec64eba14645445b476d5c6cc2eee4c` |
| `FluidR3_GM.sf2` SHA-256 | `74594e8f4250680adf590507a306655a299935343583256f3b722c48a1bc1cb0` (also in `samples/bank.json`) |
| Licence statement | `/usr/share/doc/fluid-soundfont-gm/copyright` and `README` in the package |
| Upstream (per Debian) | originally distributed at `http://www.musescore.org/download/fluid-soundfont.tar.gz` |

The SoundFont's README says: *"I hereby release Fluid under the MIT license"*. It also says
Fluid was built from the author's own recordings and from public-domain samples that he edited.

The MIT licence allows us to use, copy, modify, merge, publish, distribute and sell the work,
on one condition: the copyright notice and the permission notice are included. That covers
extracting samples, resampling them and shipping them inside game music. **Keep this file, or
the notice below, with any distribution of the game's music, for example in the credits or
third-party notices.**

## What was extracted

The extraction:
- keeps the left channel of stereo pairs;
- keeps one zone per key range;
- thins some instruments to every second zone;
- resamples to at most 22 050 Hz, 16-bit, with loop lengths kept exact;
- stores each zone as FLAC, along with its root key, tuning, loop points and SF2 volume envelope.

The FluidR3 "Ahh Choir" zones are 20–60 cents flat. They were retuned by measurement, and the
correction is stored in `bank.json`.

| Name | GM preset | Name | GM preset |
|---|---|---|---|
| piano | 0 Yamaha Grand Piano | strings | 48 Strings |
| celesta | 8 Celesta | slowstr | 49 Slow Strings (same samples, slow envelope) |
| glock | 9 Glockenspiel | choir | 52 Ahh Choir |
| vibes | 11 Vibraphone | oohs | 53 Ohh Voices |
| tubular | 14 Tubular Bells | orchhit | 55 Orchestra Hit |
| fbass | 33 Fingered Bass | horn | 60 French Horns |
| synbass | 38 Synth Bass 1 | brass | 61 Brass Section |
| timpani | 47 Timpani | flute | 73 Flute |
| sawlead | 81 Saw Wave | warmpad | 89 Warm Pad (Synth Strings 1 layer) |
| voxpad | 91 Space Voice (solo vox layer) | kit | bank 128 Standard: kick 36, snare 38, closed hat 42, open hat 46, crash 49, toms 45/47/50 |

## Licence text (from the package)

```
Copyright (c) 2000-2002, 2008 Frank Wen <getfrank@gmail.com>
          2008 Toby Smithe

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```
