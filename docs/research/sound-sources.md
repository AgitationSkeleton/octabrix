# Octabrix sound-effect sources

Status: first stock SFX pass, 2026-12-11. The files are in `client/public/sounds/<category>/`.
Per-file credits are in [`client/public/sounds/CREDITS.md`](../../client/public/sounds/CREDITS.md).
To listen, open `http://localhost:5180/sounds/index.html` on the dev server, or open
`client/public/sounds/index.html` straight from disk.

**Brief.** Use stock sounds that feel like a 2000s brick sandbox: snappy plastic clacks, cartoony punchy
weapons, short UI blips, simple footsteps, and a comic plastic "break apart" for deaths. Nothing may
come from a commercial game.

**Result.** 73 files, all **CC0 1.0**. No CC-BY material was needed, so the game owes no attribution.
The credits are kept anyway so every sound can be traced back to its source.

| Category | Files |
|---|---|
| physics | 13 (click x3, light hit x2, heavy hit x2, clatter x3, break x2, rolling-ball loop) |
| player | 12 (footstep x4, jump x2, land, death break-apart x2, "ouch" voice, spawn x2) |
| weapons | 28 (sword swing x3 / hit x2, saber ignite / hum loop / swing x2 / clash x2, blaster x3 + hit x2, rocket, explosion x3, railgun x2, paintball shot + splat x2, slingshot, reload, equip) |
| build | 13 (place, delete pop/break, paint spray, stretch ratchet/zip, move pickup/drop, weld clunk/click, copy sparkle, lock, unlock) |
| ui | 7 (click, hover tick, menu open/close, error, notify, chat blip) |

## 1. Method

1. Licence filter first. Only CC0 / public domain was taken. CC-BY 3.0/4.0 was allowed (with
   attribution) but turned out not to be needed. Excluded: CC-BY-NC, CC-BY-ND, CC-BY-SA, GPL-only,
   "royalty-free" bundles that forbid redistribution (for example the Sonniss GDC packs), anything
   with an unclear licence, and anything ripped from a game.
2. The Kenney CC0 audio packs were the base layer. They are consistent, short, clean and very "2000s
   web game". Casino Audio was the surprise winner for bricks: plastic poker chips and dice give the
   tight plastic clack and clatter the brief asks for.
3. Freesound (CC0 filter) and OpenGameArt (CC0) filled the gaps: sword whooshes, the beam saber set,
   rocket, railgun, paintball, spray, ratchet, sparkle, rolling ball, real plastic-brick drops and a
   voice "ouch".
4. Freesound originals need a login to download. The public **high-quality MP3 previews** (about
   128 kbps) were used instead. They carry the same licence and are plenty for sub-second SFX.
   If you want lossless masters, log in and download the originals from the URLs in CREDITS.md,
   then re-run the processing.
5. Processing (ffmpeg plus a small Python step):
   - cut an excerpt where needed;
   - mix down to mono and peak-normalise to -1 dBFS (loops to -3 dBFS);
   - trim leading and trailing audio below -50 dB, relative to the normalised peak;
   - add a 10–40 ms fade-out;
   - encode OGG Vorbis q3 at 44.1 kHz.

   Every file is under 35 KB, and the whole set is about 580 KB. Peak normalisation makes everything
   loud, so set relative levels in the game's mixer. UI sounds in particular will want roughly -10 dB.
6. Nothing was synthesised or arranged. Every file is a straight excerpt of a recorded or published
   sound.

## 2. Sources used

| Source | Licence | What came from it |
|---|---|---|
| kenney.nl: Casino Audio, Impact Sounds, Interface Sounds, UI Audio, Digital Audio, Sci-fi Sounds, RPG Audio | CC0 (licence files copied to `client/public/sounds/licenses/`) | brick clicks and clatter, impacts, footsteps, UI, lasers, explosions, metal clicks |
| freesound.org (CC0 only) | CC0 | saber set, swings, sword clash, rocket, railgun, paintball shot, slingshot, spray, ratchet, sparkle, jump, spawn, ouch, rolling ball, real plastic-brick drops |
| opengameart.org | CC0 | swish (artisticdude), paint splats (EZduzziteh), weld clunk/click (BMacZero), zipper (AntumDeluge), lock/unlock (rubberduck) |

## 3. Things to check by ear

- **`player/death_ow.ogg`** (a CC0 voice clip) was dropped: figures, players and NPCs alike, now
  make the Character Setup flinch sound (`physics/brick_hit_light_1`) when hurt.
- **`physics/brick_clatter_3`, `physics/brick_break_1` and `player/death_breakapart_1`** are real
  recordings of plastic toy bricks (Freesound, CC0). Their original Freesound titles name a toy brand.
  To keep that word out of the repo, CREDITS.md links the source page and does not repeat the title.
  They are home recordings of toys, not game assets.
- **Saber clash** has no dedicated CC0 recording. `saber_clash_1` is a 50 Hz "hit" (IanStarGem) and
  `saber_clash_2` is Kenney's forceField_001. Both are stand-ins.
- **`saber_hum_loop`** is a 3 s excerpt with 10 ms edge fades and no crossfade, so the seam may click.
  If it does, crossfade the loop or pick another window of freesound 67878 (58 s long).
- **Quiet sources** were boosted a lot (`weapons/equip` +22 dB, `build/copy_sparkle` +22 dB,
  `build/paint_spray` +15 dB, `physics/brick_break_1` +10 dB). Listen for hiss.
- `weapons/sword_swing_1` (0.16 s) is very short and snappy. `sword_swing_3` (0.6 s) is the
  fullest of the three.

## 4. Candidates not used (downloadable if wanted)

| Purpose | URL | Licence | Note |
|---|---|---|---|
| Saber hum + swings (long take) | https://freesound.org/people/Sheyvan/sounds/703384/ | CC0 | 53 s; might contain better swings or a cleaner loop |
| Saber hum/whooshes | https://freesound.org/people/JavierZumer/sounds/426058/ | CC0 | 38 s |
| Energy sword take | https://freesound.org/people/Apenguin73/sounds/351812/ | CC0 | 35 s, many separate hits; downloaded, not auditioned |
| Saber off | https://freesound.org/people/RyanKingArt/sounds/591433/ | CC0 | for unequip |
| Lightsaber-like whoosh | https://freesound.org/people/h2p34/sounds/650564/ | CC0 | |
| Cartoon explosion | https://freesound.org/people/modusmogulus/sounds/784205/ | CC0 | 3.7 s, more comic than the picks |
| Cartoon jump | https://freesound.org/people/Bastianhallo/sounds/462958/ | CC0 | |
| Boing | https://freesound.org/people/suzenako/sounds/537060/ | CC0 | |
| Cartoon knocked-out scream | https://freesound.org/people/el_boss/sounds/751702/ | CC0 | alternative death voice |
| Magic sparkle (longer) | https://freesound.org/people/qubodup/sounds/856641/ | CC0 | |
| Rolling ball on wood | https://freesound.org/people/twinpix/sounds/533476/ | CC0 | |
| Rocket launches pack | https://opengameart.org/content/rocket-launch-pack | CC-BY 3.0 (dklon) | would need attribution |
| Pickup (plastic) | https://opengameart.org/content/pickupplastic-sound | CC-BY 3.0 (vinrax) | would need attribution |
| Battle sound effects (swishes, bow) | https://opengameart.org/content/battle-sound-effects | CC0 / CC-BY / GPL (multi) | |
| 100 CC0 SFX, 100 CC0 SFX #2 | https://opengameart.org/content/100-cc0-sfx , https://opengameart.org/content/100-cc0-sfx-2 | CC0 | not auditioned |
| 202 More Sound Effects | https://opengameart.org/content/202-more-sound-effects | CC0 | 15 MB, not auditioned |
| Kenney Voiceover packs | https://kenney.nl/assets/voiceover-pack | CC0 | announcer lines ("ready", "go", "you win") for game modes |
| Paintball gun (alt) | https://freesound.org/people/fabianofa/sounds/98188/ | CC0 | |

Rejected: Freesound items under CC-BY-NC, and the OpenGameArt "Tools in plastic toolbox" clip
(GPL 3.0 only). Pixabay and Sonniss were not used: Pixabay's content licence forbids redistributing
files on their own, which an open repo arguably does, and Sonniss is not allowed by the brief.

## 5. Gaps

- No purpose-made **saber clash** (stand-ins only).
- No truly **cartoony "ow"**. The included voice is unaudited and optional.
- No dedicated **paint brush/swish**. The spray burst covers it.
- No **reload** recording made for a blaster. The RPG metal click stands in.

## 6. Additions for combat feel (2026-12-12)

Three more CC0 files, processed the same way (Freesound HQ preview, mono, peak-normalised, OGG q3):

| File | Source | Licence | Use |
|---|---|---|---|
| `player/scream.ogg` | https://commons.wikimedia.org/wiki/File:Wilhelm_Scream.ogg (Sunset Editorial library via https://archive.org/details/SSE_Library_VOICES) | CC0 | the Wilhelm scream, death sound, played at a random rate 0.85-1.2 |
| `weapons/saber_burn.ogg` | https://freesound.org/people/bottles/sounds/382313/ ("Sizzle / Acid Burn", 0.75 s excerpt) | CC0 | beam saber burning into a brick |
| `weapons/rocket_flight_loop.ogg` | https://freesound.org/people/qubodup/sounds/171106/ ("Rocket Flight Loop") | CC0 | rocket in flight |

**The death sound is the Wilhelm scream.** The Sunset Editorial effects library it comes from
(given to USC's School of Cinematic Arts in 1990) was restored by CalArts professor Craig Smith and
released under CC0 in 2023: the session went up on Freesound, the whole library was mirrored on the
Internet Archive (SSE Library) under CC0, and Wikimedia Commons hosts the scream as CC0. An earlier
pass here wrongly ruled those uploads out and used a CC0 stand-in (Artmasterrich,
`freesound.org/people/Artmasterrich/sounds/345455/`); that has been replaced.

Gaps still open: no purpose-made saber-hits-wall sound (the sizzle plus the existing clash stand-ins
cover it), and the rocket loop seam is not crossfaded.

## 7. Special bricks (2026-12-12)

Twelve more CC0 files in `client/public/sounds/specials/`, for the special bricks in play mode
(`client/src/play/specialFx.ts`). Same processing as above: mono, peak-normalised (one-shots -1 dBFS,
loops -3 dBFS), silence-trimmed, OGG Vorbis q3. The three loops are excerpts whose tail is crossfaded
into their head (0.4-0.5 s), so the seam should not click. Freesound files are the HQ MP3 previews;
each sound page was checked to show CC0.

| File | Source | Licence | Use |
|---|---|---|---|
| `specials/teleport_whoosh.ogg` | https://freesound.org/people/GammaGool/sounds/735062/ ("Fast Warp In") | CC0 | teleporter, at both ends |
| `specials/jumppad_boing.ogg` | https://freesound.org/people/suzenako/sounds/537060/ ("boing.wav", first boing) | CC0 | jump pad (it was on the candidates list in section 4) |
| `specials/heal_chime.ogg` | https://freesound.org/people/Assetsmith/sounds/876169/ ("Healing Spell Chime (Fantasy RPG)", first 1.6 s) | CC0 | health pad heals |
| `specials/heal_ready.ogg` | Kenney Interface Sounds, toggle_002.ogg | CC0 | health pad ready again (soft click) |
| `specials/pickup_take.ogg` | Kenney Digital Audio, powerUp4.ogg | CC0 | item picked up |
| `specials/pickup_return.ogg` | Kenney Interface Sounds, maximize_006.ogg | CC0 | item pickup comes back |
| `specials/seat_sit.ogg` | Kenney Impact Sounds, impactSoft_medium_001.ogg | CC0 | sitting down on a seat |
| `specials/seat_stand.ogg` | Kenney RPG Audio, cloth3.ogg | CC0 | getting up |
| `specials/spawn_pad.ogg` | Kenney Sci-fi Sounds, forceField_000.ogg | CC0 | spawning on a spawn brick (with the existing respawn sound) |
| `specials/lava_sizzle_loop.ogg` | https://freesound.org/people/HECKFRICKER/sounds/753538/ ("Frying Bacon, Seamless Loop", 4 s excerpt) | CC0 | loop while touching lava |
| `specials/water_loop.ogg` | https://freesound.org/people/minian89/sounds/222752/ ("babbling_brook_loop.wav") | CC0 | ambient loop near water |
| `specials/lava_loop.ogg` | https://freesound.org/people/Fission9/sounds/474849/ ("Lava Loop 1", 6 s excerpt) | CC0 | ambient loop near lava |

Not auditioned by ear (picked from titles, lengths and loudness envelopes). Things to check:

- `seat_stand` was boosted +7.7 dB; listen for hiss.
- The lava sizzle is frying bacon; if it reads too "kitchen", `weapons/saber_burn` (also a sizzle) or a
  longer excerpt of freesound 382313 could replace it.
- Candidates seen but not used: freesound 802452 (Sadiquecat, "Stick - Whoosh 10 (Teleport)", 0.36 s),
  751699 (el_boss, "Game Jump Sound - Boing", very quiet), 456806 (Breviceps, "Hot Bubbling Mud"),
  548767 (steaq, "Relaxing river stream running water seamless loop"), 822565 (qubodup, "Picking Up A
  Small Item"). All CC0.
