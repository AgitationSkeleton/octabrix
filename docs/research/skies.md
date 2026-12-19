# Cube-map skies (Bryce-style, wireframe, gradient)

Updated 2026-12-13. Plan background: [PLAN.md §9](../PLAN.md).

The game has cube-map skies next to its six procedural ones. They are **Bryce-style renders made
by us**, not made with Bryce: everything is generated procedurally in Blender (shader maths, noise
textures, generated meshes). No photos, box art or other existing images are used, traced or
copied. If real Bryce skies are made later, they can sit alongside in the same format (see
"Adding skies").

## Families

| Family | Look | Skies |
|---|---|---|
| `bryce` | Late-90s Bryce look: saturated gradient skies, cumulus and cirrus banks shaded toward the sun, hazy horizons, a sun with glow, fractal mountain rings fading into aerial haze, glassy infinite planes, water. | Bryce Noon, Golden Afternoon, Sunset Water, Purple Dusk, Starry Night, Overcast Hills, Alien Mesa, Checker Plain Morning |
| `wire` | Retro sci-fi space: navy-to-black space, star fields and faint nebulae, a glowing neon grid floor receding to a horizon glow, wireframe planets with rings, solid ringed planets. | Ice Planet Grid (icy blue/white), Space Police Grid (black and yellow), Classic Space Grid (blue/grey, ringed planet, orange sun), Phosphor Radar (green) |
| `gradient` | Flat catalogue backgrounds: smooth vertical colour gradients, no clouds or simple flat ones. | Town Blue, Harbour Blue and Gold, Castle Dusk, Forest Fog, Pink Dawn, Night Castle |

## How they are made

`tools/skygen/` (Blender 5.2 headless, Cycles on the GPU):

- `presets.py`: one dictionary per sky (colours as sRGB hex, directions in the game's convention:
  elevation / azimuth, azimuth 0 = +X, 90 = +Z) plus the game lighting (`meta`).
- `skygen.py`: builds each scene and renders the six faces.
  - **World shader** (per view direction): colour ramp over elevation, horizon haze band
    strongest toward the sun, sun or moon disc with layered glow, cloud decks (fBm noise
    projected on a plane above the camera, thresholded, lit edge from a second sample offset
    toward the sun, silver lining, fading into the horizon colour), Voronoi star fields, nebula
    noise, horizon glow, planet halos, flat two-tone clouds for the gradient family.
  - **Objects**: an infinite ground plane (glossy, checker, mottled or rippled water) and
    ridged or mesa fractal mountain rings (`mathutils.noise`), both mixed toward the horizon colour
    by ray length (aerial perspective); a neon grid floor whose lines widen and dim with distance
    (no moiré) and fade into the horizon glow; wireframe planets (UV sphere + Wireframe modifier
    over a dark, partly transparent core with a rim glow), wireframe or banded rings, solid banded
    planets lit by a sun lamp; neon wireframe edges on low mountains.
  - Six 90° perspective renders from one point. Emission-only skies need no denoising; skies with
    lit geometry use OpenImageDenoise. Standard view transform, dither on, JPEG quality 88-90.
  - After rendering it measures the horizon colour (a band just above the horizon on the four
    side faces) and the zenith colour, and writes `client/public/skies/index.json`.
- `nodes.py`: a small helper that builds node trees from GLSL-like expressions. Nodes are created
  by type id, never looked up by display name.
- `facecheck.mjs`: renders a sky's faces through three.js and compares them with the source
  images (orientation check).

### Face orientation

three.js samples a loaded cube texture (not a render target) with x mirrored, so with the GL face
table the image named `px` is the view toward **-X**, `nx` toward +X; `py` looks up with -Z at the
top, `ny` looks down with +Z at the top, `pz` / `nz` look toward +Z / -Z; side faces have +Y up. All
faces appear upright and unmirrored. Checked with the `debug` preset (labelled axis markers) and
`facecheck.mjs`: every face matches three.js's own rendering (mean difference about 0.2 of 255,
against about 26 for a mirrored face).

## Regenerating

```
blender -b --factory-startup --python tools/skygen/skygen.py -t 4 -- --size 1024
```

Run from the repo root. All skies render one after another in one process (about 15-20 minutes
on an RTX 3060 Ti); `--only id1,id2` renders some and keeps the rest of `index.json`;
`--preview DIR` also writes a small cross-layout PNG per sky; `--list` prints the ids.
Orientation check:

```
blender ... skygen.py -t 4 -- --only debug --size 256 --out <tmp>
node tools/skygen/facecheck.mjs <tmp>/debug
```

## In the game

- `client/src/render/cubeSkies.ts` reads `skies/index.json` once at start-up and turns each sky into
  an environment: sun direction and colour, hemisphere ambient, shadow colour and shadows from the
  metadata, fog colour = the measured horizon colour. The six faces are fetched only when a sky is
  chosen; a plain zenith-horizon gradient shows until they arrive.
- The cube texture is the scene background as it is; the fixed-function look is unchanged.
- View menu: three submenus (Bryce-style, Wireframe, Gradient skies) under the procedural ones.
  Level Settings: the Sky list has them in option groups. The ids are listed in
  `client/src/net/settings.ts` (`CUBE_SKIES`, shared with the server); an unknown id in a level
  falls back to the default. A cube sky keeps its light at every hour, also when time cycles.
- Title screen: after each procedural day one of a few cube skies (`TITLE_SKIES` in
  `menu/backdrop.ts`) fades in, stays for half a minute and fades out; its light blends in too.
- Test: `scripts/skytest.mjs` (every sky from the View menu, GL errors, lighting, level settings,
  title screen; review renders and contact sheet in `review/renders/skies/`).

## Adding skies

Add a preset to `presets.py`, render it with `--only <id>`, add the id to `CUBE_SKIES` in
`net/settings.ts`, and run `scripts/skytest.mjs`. Hand-made skies (e.g. from Bryce, using the
6-frame cube camera trick in skyboxes-bryce.md §3) can be added the same way: six 90° faces named
as above, and an entry in `index.json` with the lighting fields filled in by hand.
