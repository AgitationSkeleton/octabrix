# Octabrix tracker music research

Status: research and tooling notes, 2026-12-11. Tools are in [tools/trackergen](../../tools/trackergen/README.md).
The brief is `../reference/tracker-music/Octabrix_Music_References.md` (§6 is the creative target,
§7 the usage boundaries).

> **Superseded for composition (2026-12-11).** On listening, the trackergen pieces sounded like noise: no
> progression, and timbres nothing like the references. The current music is hand-scored and uses real
> FluidR3 GM samples (MIT). It is built by [tools/scoregen](../../tools/scoregen/README.md), and the
> results are in `review/music/original/`. From trackergen we still use the analysis below and the
> similarity guard.

**Provenance.** All Octabrix music made by trackergen is **original and procedural**:
- The composer is rule-based and seeded.
- Every instrument sample is synthesised by our own code.
- The reference modules were used only to measure **aggregate** style statistics, listed below.
- No sample, pattern, melody, rhythm or transcription from them is in the repo or in the output.
- A runtime similarity guard checks every generated piece against the references.

---

## 1. Sources and method

| Reference | File | Use |
|---|---|---|
| *The Great Strategy*, BadLiZ (2005) | `bz_pif.it` | analysed (aggregates) |
| *Winds of Fjords*, Minomus (2001) | `a-windf.it` | analysed (aggregates) |
| *Voyage to Eternity*, Big Jim (1995) | `bj-vte.s3m` | analysed (aggregates) |
| *StarMarch*, Newalks (2008) | mp3 | coarse tempo/key/loudness only (§4) |

The files stay in `../reference/tracker-music`, outside the repo. `tools/trackergen/analyze.py`
parses them with our own reader (`modfile.py`), which decodes headers, order lists and patterns.

Sample PCM is touched in memory for two numbers only:
- a zero-crossing rate, which tells kick, snare and hat apart;
- an autocorrelation pitch estimate, which corrects a sample's tuning. Composers often play a
  sample with a nominal note that is octaves away from the pitch you hear.

Neither the PCM nor these numbers are stored per sample.

The playback walk follows the order list and handles pattern breaks, forward jumps and changes
of speed and tempo. It does not expand pattern loops.

**Roles** are inferred per instrument, from heuristics:
- **drums**: one or two pitches, unlooped, short or noisy sample;
- **bass**: sounding median below D3;
- **arp**: dense notes of half a beat or shorter;
- **pad**: long notes or notes struck as chords;
- **lead / counter**: the rest, ranked by register and activity.

**Key** comes from Krumhansl–Kessler correlation of a pitch-class histogram weighted by duration
and volume. **Chords** come from 2-beat windows matched against triad, sus4 and power-chord
templates, then labelled as scale degrees of the detected key.

What a profile may contain is enforced by `check_profile_safe()`:
- histograms, percentiles and counts;
- fixed-size averages: a 16-step position probability per drum class, a 12-bin pitch-class
  weight, a 10-bin density curve;
- chord-function **bigrams**.

No numeric list of any other length and no n-gram longer than 2 can be written.

---

## 2. Findings per module

### 2.1 Overview

| | The Great Strategy | Winds of Fjords | Voyage to Eternity |
|---|---|---|---|
| Format / tracker | IT, ModPlug Tracker 1.09–1.16 | IT, ModPlug b3.2–1.09 | S3M, Scream Tracker 3.20 (GUS) |
| Channels used | 34 | 29 (of 30) | 16 |
| Initial speed / tempo | 8 / 128 | 6 / 110 | 6 / 120, but speed 3 for 62 % of rows |
| Effective tempo (4 rows per beat) | 96 BPM | 110 BPM | 120 BPM nominal. The speed-3 sections run 8 rows per beat at the same 120 BPM. |
| Length (single pass) | 5:24 | 3:34 | 3:00 |
| Orders / unique patterns | 32 / 31 | 25 / 20 | 33 / 29 |
| Rows per pattern | 64 (one 96) | 64 (one 32) | 64 |
| Pattern reuse | almost none: 30 of 31 patterns used once | 5 patterns used twice | 4 patterns used twice |
| Samples used | 29: 28 at 16-bit, 22–44 kHz | 13: all 8-bit, 12 at 8363 Hz | 24: all 8-bit, mostly 8363 Hz |
| Looped samples | 72 % (45 % ping-pong) | 54 % | 29 % |
| Median sample length | 2.3 s | 1.4 s | 1.1 s |
| Total sample data | ~3.2 MiB | ~166 KiB | ~288 KiB |
| Instruments | 14 (4 multisampled), NNA 5 fade / 9 cut, 29 % with volume envelope | 13, all NNA cut, 15 % with volume envelope | none (S3M) |
| Detected key | C minor (r = 0.73) | D minor (r = 0.90) | F major (r = 0.63, weakest) |
| Max simultaneous voices | 25 | 20 | 16 |

Sample and instrument *names* in all three files carry credits and greetings, not instrument
names, so instrument categories cannot be read from them. That is why roles are inferred from
usage and signal features.

### 2.2 Texture and roles

| | The Great Strategy | Winds of Fjords | Voyage to Eternity |
|---|---|---|---|
| Inferred instruments by role | lead 1, counter 4, bass 1, drums 8 | pad 7, arp 1, drums 5 (no single lead instrument) | lead 1, counter 3, pad 5, bass 5, drums 10 |
| Lead onsets per beat | 6.8: a fast ostinato-like line across 4 channels | – | 1.7 |
| Lead intervals | 43 % repeats, 18 % steps, 32 % leaps of 5 or more semitones | – | 47 % repeats, 25 % steps, 26 % leaps |
| Pads | – | mostly stepwise (41 %), quiet (median volume 30/64) | mostly stepwise (51 %), very quiet (median volume 32, p10 = 4) |
| Bass | sparse, 0.2 onsets per beat | – | ~1 onset per beat, 57 % repeated notes, fifth/octave leaps |
| Density curve | strong drop at about 65 % of the song (breakdown), then the densest section | builds up to about 65 %, then a long sparse coda | two peaks (about 15 % and 65 %), then a thinning coda |

Winds of Fjords spreads its melody over several instruments and channels, and the heuristic
labels them all "pad" or "arp". It is a counterpoint-and-layers piece, not lead plus backing.

### 2.3 Harmony

| | The Great Strategy | Winds of Fjords | Voyage to Eternity |
|---|---|---|---|
| Chord qualities (2-beat windows) | power chord 47 %, sus4 25 %, minor 17 %, major 10 % | power 45 %, major 20 %, sus4 17 %, minor 15 % | power 38 %, minor 33 %, major 23 % |
| Most common degrees | i, iv, bII, bIII | i, iv, V/Vsus, bVI | vi, I, IV, bIII |
| Median harmonic rhythm | 2 beats | 2 beats | 2 beats |
| Notable bigrams | i → bII, iv → i, i → iv, iv → isus4 | V → bVI (deceptive), i → V, Vsus4 → V | IV → vi, vi → I, i → bIII (modal mixture) |

"Power chord" mostly means the window had no audible third: thin, doubled or open voicings.
That is an aggregate tendency, not a measurement of single chords.

### 2.4 Effects, mixing and echo

| Commands per 1000 rows | The Great Strategy | Winds of Fjords | Voyage to Eternity |
|---|---|---|---|
| Volume slide | 324 | – | 827 |
| Channel volume (Mxx) | – | 1088 | – |
| Tone portamento | 48 | 253 | 508 |
| Vibrato (+ vibrato with volume slide) | – | 339 (+320) | 267 (+218) |
| Tremolo | – | – | 409 |
| Set panning | – | 307 | – (SAx stereo control: 61) |
| Note delay | 112 | 102 | – |
| Retrigger | 13 | – | 19 |
| Arpeggio | 0 | 0 | 0 |

- **Echo:** we count a note as echoed when the same note and instrument repeat on another channel
  1–8 rows later at lower volume. That holds for 7 % of pitched onsets in The Great Strategy,
  mostly 3 rows later, and for 26 % in Voyage to Eternity, mostly 1, 2 or 4 rows later. Winds of
  Fjords has no echo channel and uses vibrato, portamento and panning automation instead.
- **Panning:** The Great Strategy keeps most channels near the centre with a few pushed out to
  the sides. Winds of Fjords pans with commands, mostly hard left, centre and hard right.
  Voyage to Eternity alternates left and right per channel (ST3 default).
- **Vibrato:** typical parameters are speed 8–9 and depth 1–4.

### 2.5 Groove: position probabilities over a 16-row bar

Averaged over the bars in which each drum class plays:
- **Hats** play on every 8th (0.76–0.90 on even rows) with light 16th ghosts (~0.3).
- **Snare-class hits** peak on **row 8, beat 3, at 0.92**. Rows 0, 4, 12 and 14 sit around 0.5.
  That is a half-time backbeat feel, plus a lot of fill and pickup material.
- **Low drums** (toms, kicks with long decay) land on rows 0 and 12.

---

## 3. Aggregate profile: what the generator uses

`profiles/aggregate.json` merges the three module profiles.

| Statistic | Aggregate | How trackergen uses it |
|---|---|---|
| Tempo | 96–120 BPM (mean 109), 4 rows per beat, 64-row patterns | Role tempos 92 / 100 / 108 / 140 BPM. Action goes faster on purpose, following the brief's trance-influenced target. Always 64-row, 4-bar patterns at speed 6. |
| Sample format | 68 % 8-bit, ~50 % at 8363 Hz C5 speed, ~50 % looped | Most instruments are 8-bit at 11–22 kHz. Strings and glass pad stay 16-bit to avoid hiss on long tones. Sustained instruments are looped single cycles or ensemble loops. |
| Lead intervals | repeats 45 %, steps 22 %, leaps of 5+ semitones 29 %, more descending than ascending | 50/50 blend with a generic singable prior. Unisons are damped ×0.25, because echo and ornament lines inflate the repeat count. |
| Chord bigrams | top weights i→iv, iv→i, V→bVI, IV→vi, vi→I, i→bIII … | Added to a textbook functional-harmony prior. Each weight is mapped onto chords that are diatonic in the chosen mode, at 6× its fractional weight. |
| Harmonic rhythm | 2 beats median | One chord per bar, sometimes two at cadences. Kept slower than the references, because the generated textures are thinner. |
| Echo | ~11 % of onsets, delay mode 3 rows | Echo channel: lead copied 3 rows later at 42 % volume, panned opposite. |
| Effect rates | volume slide, tone portamento, vibrato and note delay dominate | Portamento-into-note probability scales with the toneporta rate. Note-delay "humanising" scales with the notedelay rate. Vibrato on long lead notes. Volume-slide swells and fades. |
| Groove | 8th-note hats, strong beat-3 snare | Blended at 15 % into hand-written role templates. Each pattern samples one bar groove and repeats it with small variations, and the section's last bar is a fill. |
| Density curve | thin intro, plateau, dip at about 60–70 %, thinning coda | Scales each section's drum intensity across the song. Each role also uses a section plan: intro, A, B, A', bridge, B'/A'', outro. |

**Arpeggio (0xy).** None of the three references uses it. The generator still uses the
classic chip arpeggio in the action and hangout pieces, because the brief asks for it and it is
a period idiom from the wider tracker vocabulary. That choice comes from the brief, not from
the measurements.

---

## 4. StarMarch (mp3)

Analysed with `audio_probe.py` only: decode, spectral-flux tempo, chroma key.

| Measure | Value |
|---|---|
| Length | 2:26 |
| Tempo estimate | ~117–118 BPM (could be half or double) |
| Key estimate | A minor, low confidence (r = 0.49) |
| Loudness | −13.9 dBFS RMS: a loud 2008-style master, about 6–7 dB louder than our module renders |

These numbers are only a check on the brief's description. The brief describes it as melodic
electronic grooves with layered synths, steady forward motion and an optimistic,
technological mood. That fits the *hangout* and *action* roles: steady 4/4, synth layers. We
can't listen to audio, so the description here comes from the brief, not from us.

---

## 5. Generator design (summary)

- **Instruments** (`synth.py`), all procedural:
  - Melodic and pad: brass stack (detuned additive saws), ensemble strings (6-voice loop), FM
    glass pad, chip pulse 25 %, saw lead, breathy flute (additive plus filtered noise),
    Karplus-Strong pluck, FM bell, FM e-piano.
  - Bass: saw bass, round sub bass.
  - Drums: kick (sine sweep), snare (noise plus tone), closed and open hat (inharmonic squares
    plus noise), crash, tom, clap, shaker.
  - Loops contain a whole number of cycles of every partial, so they loop without clicks.
  - Tuning comes from the XM relative note and finetune. `selftest.py` renders each pitched
    instrument at A-4 and measures it within ±10 cents; the detuned ensembles read about
    ±10 cents by design.
- **Composer** (`compose.py`):
  - Picks a key and mode per role: heroic aeolian, explore dorian, action aeolian, hangout
    mixolydian.
  - Builds Markov chord progressions for A, B and the bridge.
  - Writes a 4-bar antecedent and consequent theme from rhythm motifs and sampled intervals.
    Strong beats snap to chord tones, others to the scale, and phrases end with a cadence.
  - The second phrase reuses the first one's rhythm and contour, with variation.
  - Accompaniment: a counter-melody in contrary motion, a broken-chord ostinato or 0xy chip
    arpeggio, 3-voice voice-led pads, role-specific bass patterns (offbeat octave bass for
    action, chromatic approach notes for hangout), and drums with fills.
  - XM features used: Fxx speed and BPM, 8xx pan, 4xy vibrato, 3xx portamento, Axy volume
    slides, EDx swing and humanising delays, E9x retrigger rolls, key-off, volume envelopes
    with sustain and fadeout, instrument auto-vibrato.
  - Structure is set by the order list, with pattern reuse and a restart position after the
    intro, so the game can loop a piece seamlessly.
- **Guard** (`guard.py`): details in the trackergen README.
  - Distinct 5-interval contours: reject above 20 % overlap. Any shared 8-interval contour
    rejects.
  - 2-bar onset masks per line: reject above 40 % overlap.
  - Reference sequences are computed at check time and held in memory only. Without the
    reference folder the guard reports `skipped`.
  - Calibration: each reference scores 100 % and is rejected. The demo pieces score 0.2–1.1 %
    melodic and 2–4 % rhythmic overlap.
  - An earlier, looser triviality filter rejected candidates whose only "match" was
    repeated-note or trill contours. The filter now ignores those.

## 6. Demo pieces (client/public/music)

| File | Role | Key / mode | BPM | Length (1 pass) | Size |
|---|---|---|---|---|---|
| `octabrix_theme.xm` | heroic theme (menu / trailer) | D aeolian | 108 | 1:56 | 127 KiB |
| `octabrix_explore.xm` | atmospheric build / explore | E dorian | 92 | 2:16 | 158 KiB |
| `octabrix_brickbattle.xm` | energetic action (combat) | F aeolian | 140 | 1:29 | 93 KiB |
| `octabrix_hangout.xm` | relaxed hangout | C mixolydian | 100 | 2:05 | 138 KiB |

**Objective checks (all pass):**
- strict XM structure walk and cell-by-cell round-trip;
- loads in libopenmpt 0.8.10 (`openmpt123 --info` reports `xm (FastTracker 2 v1.04)` with the
  expected channel, pattern and instrument counts);
- the renders have no clipping and no silent 2-second blocks, with a peak of 0.51–0.70 and
  −19.6 to −21.4 dBFS RMS;
- `audio_probe.py` run on the renders finds the intended key and tempo for all four pieces,
  which also confirms the instruments are in tune with each other.

**Musical quality has not been judged by ear.**

## 7. Known weaknesses and next steps

**Analysis**
- Three modules is a thin sample.
- Role inference is heuristic. It found no lead in Winds of Fjords.
- Pitch correction fails on chord samples, which are then left at the nominal note.
- Pattern loops (SBx/E6x) are not expanded.
- Phrase detection is coarse: most "phrases" come out as 8 bars, because lines seldom rest.

**Composer**
- It is rule-based. Themes are motif-and-variation over 8 bars, with no long-range development.
- Counter-melodies are simple. Harmony is triadic, with no sevenths or suspensions.

**Sound**
- "Orchestral" is approximated by simple synth patches. A brass or string patch made with
  more care (formant filtering, multisampling across octaves) would help the heroic theme most.
- Renders are quiet by modern standards. Apply gain in the game's audio mixer, or raise volumes
  in `compose.py`.

**Guard**
- It compares intervals and onsets per line only. It does not judge harmony, timbre or
  arrangement similarity, so a human should listen before release.

**Next steps**
- Listen to the previews.
- Tune the role presets and instrument patches by ear.
- Consider an in-browser XM player (libopenmpt.js, or a small custom player) for
  `client/public/music`.

---

## 8. Timbre analysis: Winds of Fjords and The Great Strategy

Added 2026-12-11. The owner asked for tracks that come closer to these two modules'
*instrumentation and sample character*.

`analyze.py --timbre` writes per-instrument descriptors to `profiles/a-windf-timbre.json` and
`profiles/bz_pif-timbre.json`. For every instrument the module actually plays, it records:
- format: rate, bit depth, loop and loop length;
- envelope: attack, decay, sustain level and tail from the sample's RMS shape, plus the IT
  volume envelope, fadeout and NNA;
- auto-vibrato and filter settings;
- a 12-harmonic fingerprint in dB, plus spectral centroid, rolloff, band energies, flatness,
  noise-to-tone ratio, even/odd balance and ensemble (detune) width;
- how the module uses it: role, sounding register, effect commands per role.

Sample PCM is decoded in memory only. No sample data, waveform or note sequence is stored.

### 8.1 Winds of Fjords (a-windf.it)

All 13 instruments it plays are **8-bit**, mostly at 8363 Hz (some at 6652 Hz and one at
16.7 kHz). There are no auto-vibrato settings and no filters. Every instrument uses NNA cut.

| Role | Count | What the descriptors show |
|---|---|---|
| Ensemble / chord pads | 5 | Mostly **multi-pitch chord samples**: the strongest partials fall at 4:6:8 or 1:2:3 ratios, i.e. open fifths, which explains the 45 % power-chord windows in §2.3. Loops are long, 0.4–1.9 s. Baked-in attacks run 80–400 ms. Energy sits almost entirely below 2 kHz. Ensemble width is 10–16 cents. |
| String pad | 1 | Single pitch around C3/C4. Very slow 1.1 s attack. Harmonics 1–4 are near-equal, then drop 18–30 dB: dark and muffled. Played around MIDI 50–65. |
| Choir / soft pad | 1 | Recorded at 16.7 kHz. Harmonics 1–2 dominate, the rest sit 12–25 dB down. 275 ms attack, 0.9 s loop, narrow ensemble. Played high, around MIDI 65–81. |
| Soft mallet / pluck ("arp") | 1 | Recorded at 6652 Hz, one-shot. 25 ms attack, decays over about 1.3 s. Nearly a sine: harmonics 2–3 sit 17 dB down, the rest below −28 dB. A 7-point fade envelope. This is the ostinato voice. |
| Drums | 5 | Two low booms (centroid 25–110 Hz, decays of 440–490 ms); a roomy snare (centroid ~720 Hz, flatness 0.19, 375 ms decay); a short closed hat (~3.8 kHz, 150 ms); a cymbal *swell* (165 ms attack, 1.3 s decay). |

**Habits:**
- 29 channels, 20 voices at most, 110 BPM, speed 6.
- No echo channel.
- Mix and pan automation is done by hand, with very frequent `Mxx` channel-volume and `Xxx`
  pan commands. The pans are hard left, centre or hard right.
- Pads use vibrato (speed 9, depth 3) and tone portamento.

### 8.2 The Great Strategy (bz_pif.it)

The 14 instruments it plays are **16-bit** at 11–44 kHz. Four of them are multisampled across
the keyboard. The pitched instruments use NNA fade with a very short fadeout (IT value 4) and
sustain-point volume envelopes.

| Role | Count | What the descriptors show |
|---|---|---|
| Piano ("lead", ostinato) | 1 | 44.1 kHz. A low-recorded piano whose decay settles into a −12 dB loop. Fundamental dominant; harmonics 2–5 sit 18–24 dB down. Played across MIDI ~48–67 as a dense 16th-note ostinato, about 7 onsets per beat over 4 channels. |
| Choir / soft pads | 2 | 37–42 kHz. Smooth, falling spectra (harmonic 2 about 3–6 dB down, harmonic 12 about 31–35 dB down). Slow attacks of 0.6–1.3 s, long 1.5–2.5 s loops, narrow ensemble. One plays around MIDI 55, the other very high, around MIDI 99. |
| Bright strings | 1 | 23 kHz. Harmonics 2–8 all within 7 dB of each other: bright and saw-like. 185 ms attack, 0.63 s loop. |
| Bell / mallet | 1 | 11 kHz. Fundamental plus two weak harmonics. Decays into a −28 dB loop. Played high. |
| Bass | 1 | 29 kHz. **Chorused low ensemble**: 20 cents of width, with harmonic 2 the strongest. Short 0.32 s loop. Half of its notes glide in with tone portamento. |
| Drums | 8 | A tonal thud kick (77 Hz body); a boomy timpani-like drum (centroid ~100 Hz, 600 ms); closed hat, bright shaker and open hat (centroids from 2.4 to 14 kHz); two long swells or orchestral-style hits (attacks around 100 ms, tails of 1.5–3.9 s). |

**Habits:**
- 34 channels, 25 voices at most.
- Speed 8, tempo 128, which gives 96 BPM.
- An echo channel 3 rows behind the lead (5 rows less often).
- Heavy volume slides and note delays, retriggered rolls, and mostly centred pans.

### 8.3 New instruments and how they map

All of these are generated by `trackergen/timbre_synth.py` from the descriptor numbers. They
use our own oscillators and noise. The reference audio is never resampled, cropped or
reconstructed. Rate and bit depth follow the reference role.

| Ours | From descriptor | Synthesis |
|---|---|---|
| Open-Fifth Strings | Fjords chord-sample pads | 8-bit, 8363 Hz. Root, fifth and octave partial stacks; 4 detuned voices about 14 cents wide; spectral tilt fitted to the measured centroid; 200 ms attack via volume envelope. Plays the root; a string layer adds the third. |
| Dark Ensemble Strings | Fjords string pad | 8-bit, 8363 Hz. Measured 12-harmonic fingerprint (dark roll-off), 4 voices 10 cents wide, 1.1 s attack, 1.5 s loop. Also used down an octave as the low line. |
| Aah Choir Pad | Fjords choir | 8-bit, 16.7 kHz. Fingerprint with an "ah" vowel formant weighting (730, 1090 and 2440 Hz), 4 voices, 275 ms attack. |
| Soft Mallet | Fjords "arp" | 8-bit, 6652 Hz. Decaying additive partials, upper partials decaying faster, 1.3 s decay. |
| Soft Lead | Fjords choir fingerprint, "oo" formant | 8-bit, 16.7 kHz, 40 ms attack. Fjords has no single lead, so this one is derived. |
| Fjords drums | 5 drum descriptors | 8-bit. Band-weighted filtered noise plus a sine body, with the measured attack, decay and tail. |
| Grand-ish Piano | Strategy piano | 16-bit, 44.1 kHz. Decaying partials from the fingerprint, a hammer-noise transient, and a seamless constant-amplitude loop tail at −12 dB. |
| Bright Strings | Strategy strings | 16-bit, 23 kHz. Fingerprint, 4 voices 8 cents wide. |
| Aah Choir / High Choir Strings | Strategy pads | 16-bit, 37–42 kHz. Fingerprint plus vowel formants, slow attacks. |
| Glass Bell | Strategy bell | 16-bit, 11 kHz. Decay into a loop. |
| Low Ensemble Bass | Strategy bass | 16-bit, 29 kHz. 3 voices 16 cents wide, 0.32 s loop. The composer glides into new chord roots with tone portamento. |
| Thud Kick, Timpani-ish Drum, hats, shaker, swell, Orchestral-style Stab | Strategy drums | 16-bit. Filtered noise plus a sine body. The stab adds a root/fifth/octave brass-like partial chord. |

`selftest.py` renders every pitched instrument at A-4. All of them measure within 10 cents.

### 8.4 Reference-style pieces

Two new composer presets, `fjords` and `strategy`, use these instruments and follow the habits
above.

**`fjords`:**
- Layering grows section by section: open-fifth pads alone, then the mallet ostinato and
  strings, then the lead, then choir and drums.
- No echo channel.
- Pads alternate hard-left and hard-right pans and carry vibrato (speed 9, depth 3).
- Drums are half-time, with the snare on beat 3.

**`strategy`:**
- Speed 8 at tempo 128 (96 BPM).
- A 16th-note piano ostinato, a string lead echoed 3 rows later, choir layers, and a gliding
  ensemble bass.
- A timpani-like backbeat with retriggered rolls, plus orchestral-style stabs at section starts.

Both presets run 16 channels: the original 12 plus a 3-voice choir layer and a stab channel.

The similarity guard now also checks **harmony**. Chord-root degree sequences come from the
same estimator as §2.3. A piece is rejected if more than 50 % of its distinct 4-chord sequences
appear in the references, or if any 6-chord sequence with at least 3 different roots does.

Calibration:
- Each reference scores 100 % against the set.
- Of the earlier demo pieces, `octabrix_theme.xm` shares one common 6-chord root sequence
  (i–bVI–iv–i–iv–bVII). It predates this check and has not been regenerated.

| Track | Key / tempo | Guard: melodic / long / rhythm / harmony overlap / long harmony | Size |
|---|---|---|---|
| `octabrix_fjordstyle_1.xm` | D aeolian, 110 BPM, 2:11 | 0.8 % / 0 / 3.7 % / 8.7 % / 0 | 132 KiB |
| `octabrix_fjordstyle_2.xm` | A dorian, 110 BPM, 2:11 | 1.0 % / 0 / 4.0 % / 11.8 % / 0 | 132 KiB |
| `octabrix_strategystyle_1.xm` | C aeolian, 96 BPM, 2:10 | 0.2 % / 0 / 1.7 % / 17.4 % / 0 | 849 KiB |
| `octabrix_strategystyle_2.xm` | G aeolian, 96 BPM, 2:10 | 0.6 % / 0 / 0 % / 22.6 % / 0 | 849 KiB |

**Strategy piece 1 needed several seeds.** The first candidates kept failing on 8-interval
melodic matches: a broken-triad piano ostinato tends to land on the same contours as the
reference's ostinato. The guard rejected those candidates, as it should.

**Limitations:**
- Descriptors are coarse. The heuristic role and timbre labels are guesses from numbers, not
  from listening.
- Twelve harmonics plus a noise level cannot capture formant detail or attack transients, so
  the new instruments resemble the reference *categories* rather than the specific sounds.
- The strategy modules are large (849 KiB) because they keep the reference's 16-bit, 30–44 kHz
  sample format.
- No one has listened to these tracks yet. OGG previews for review are in `review/music/`.

## 9. Curated licensed modules

Alongside the generated pieces, the game can ship **real period tracker modules** whose authors
licensed them for reuse. The files are in `client/public/music/curated/`, with per-file credits
in `CREDITS.md` there. Preview OGGs and listening notes are in `review/music/curated/`.

**Approach:**
- The Mod Archive's browse-by-licence listings were scraped for Public Domain, Attribution and
  Attribution Share Alike: about 1,540 modules.
- The list was narrowed to uploads from before about 2009, plus a few 2009 pieces.
- Each candidate's module page was read for the exact licence text, licence URL, genre,
  channels and upload date.
- Each file's song text and sample names were read to check the composition year and authorship,
  and to look for third-party material.
- Each file's MD5 was checked against the module page.

OpenGameArt was also checked, but its tracker-tagged music is mostly modern and mostly shipped
as OGG/MP3 rather than module files, so none was taken from there.

**Accepted licences:** Public Domain / CC0, CC BY, and CC BY-SA (share-alike applies to modified
versions only). Rejected: anything Non-commercial or No-derivatives, and the default "Mod
Archive Distribution license", which covers most older uploads, both reference pieces included.
Covers and remixes of other people's songs were also rejected even when they carried a CC
licence, because the uploader cannot license the underlying composition. Examples are
Viklund's "Fable" and "Solar wind", and BLuRry's "Beyond the Horizon", which quotes a
commercial game melody.

**Picks (14):**

| Role | File | Artist, year | Licence |
|---|---|---|---|
| Menu | `menu_christofori_thunderhawkcommand.it` | Christofori, 1995/2001 | Public Domain |
| Menu | `menu_andreasviklund_themeofnjalssaga.xm` | Andreas Viklund & John Johansson (TSEC), c. 1997 | CC BY 4.0 |
| Menu | `menu_pipmalt_orquesta.it` | Pip Malt, 2009 | CC BY 4.0 |
| Build | `build_pipmalt_fjords.it` | Pip Malt, 2008 | CC BY 4.0 |
| Build | `build_christofori_christoforisdream.it` | Christofori, 2002 | Public Domain |
| Build | `build_blurry_pantheon.it` | BLuRry, 1999 | CC BY-SA 4.0 |
| Build | `build_pipmalt_horizonapproaching.it` | Pip Malt, 2009 | CC BY 4.0 |
| Combat | `combat_christofori_thunderhawkcommand2.it` | Christofori, 1995/2001 | Public Domain |
| Combat | `combat_andreasviklund_traxahsymphonee.xm` | Andreas Viklund, 1998 | CC BY 4.0 |
| Combat | `combat_andreasviklund_harmony.xm` | Andreas Viklund, 1997 | CC BY 4.0 |
| Combat | `combat_souldragon_goingtobattle.xm` | SoulDragon, 1996 | CC BY-SA 4.0 |
| Hangout | `hangout_andreasviklund_relaxing.xm` | Andreas Viklund, 1997 | CC BY 4.0 |
| Hangout | `hangout_andreasviklund_andreastheme.xm` | Andreas Viklund, 1999 | CC BY 4.0 |
| Hangout | `hangout_pipmalt_wecampinvalleys.it` | Pip Malt, 2008 | CC BY 4.0 |

**Caveats:**
- No short victory jingle was found.
- Loudness varies from -12.7 to -24.2 LUFS, so the player needs per-track gain.
- The two ThunderHawk pieces ask in their song text not to be modified. Ship them as is.
- Sample provenance in 1990s modules can't be fully verified. Several song texts credit
  samples to other trackers, sample CDs or GM/MIDI libraries.
