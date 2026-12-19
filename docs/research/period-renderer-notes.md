# Period renderer (2007–2010): notes from client data files

Purpose: calibrate Octabrix's "Classic'08" look (PLAN.md §8, rendering-bricks-editor.md §2) against
what the period clients actually shipped. These are reviewer's notes: behaviour, formulas and numbers.
No file, shader, texture or asset from the sources was copied into this repo.

## Sources and method

| Source | What it is | What was read |
|---|---|---|
| **A**: a community archive of period clients (launcher bundle v1.2.0.1, 511 MB, from archive.org; called ORRH below) | Launcher bundle. Clients 2007E (Mar 2007) to 2013L, plus sample places in `maps\Base\<era>\*.rbxl.gz` | OGRE `.material` scripts, Cg `.cgfx`/`.cgh` shader sources, `AppSettings.xml`, `ReflectionMetadata.xml`, ORRH per-client config JSON notes, the `Lighting` and `Part` properties in the XML place files. Surface/sky textures were measured (size, mean, histogram, alpha) and looked at, not reproduced. |
| **B**: `reference\0.3.503.0-whole.7z` | Client build 0.3.503.0. Files dated 2007-08-28/29, so roughly the Aug 2007 ("2007M") era. | `AppSettings.xml`, `ReflectionMetadata.xml`, `content\fonts\character.rbxm` (XML), the surface and sky textures (measured). |

Nothing was executed, and no binary was disassembled. Before 2009 the lighting and material setup is
compiled into the exe, so the text files say little about it. Those eras are described from place-file
property values and texture measurements, and every such conclusion is marked **inferred**.

Notation: **[found: path]** means the statement is read directly from that file inside the archive.
**[inferred]** means it is my reasoning from what was found.

## 1. Eras at a glance

| Era (ORRH label) | Renderer | Lighting properties in saved places | Surface texture | Notes |
|---|---|---|---|---|
| 0.3.503 (B), 2007E, 2007M | Pre-OGRE (G3D-style; sky file names match G3D's stock sky) **[inferred]** | `TopAmbientV9`, `BottomAmbientV9`, `SpotLightV9`, `ClearColor`, `TimeOfDay`, `GeographicLatitude` **[found: maps\Base\2006L…2007M\*.rbxl]** | `textures\Surfaces.png`, opaque grey, 128-centred | Round "R" studs. Parts carry `CastsShadows` **[found]** |
| 2007L (Dec 2007), 2008E/M/L | OGRE. ORRH: "Introduces a new graphical look … using the OGRE rendering engine. Introduces bevels" **[found: data\clients\2007L\ (per-client config JSON)]**. Materials still compiled into the exe (no `.material` files shipped) | 2008E onward: `Ambient`, `Brightness`, `ColorShift_Top`, `ColorShift_Bottom`, `ShadowColor`, `TimeOfDay`, `GeographicLatitude` **[found: maps\Base\2008E…]** | Same `Surfaces.png` as 2007 (identical MD5) | 2008E "Miners Haven" still has the V9 properties *plus* `ShadowColor`, so the format was in transition |
| 2009E–2010L | OGRE + Cg. Quality tiers: Low = fixed-function, Med/High = shaders **[found: …\materials\scripts\plastic.material and the 2009E base material script]** | Same as 2008 | `textures\surfacesAlpha.png` (RGBA decal), square "R" studs from 2009E/M | Material system (wood, slate, aluminium …) |
| 2011E (for reference) | Adds `Fog*` properties and an SSAO compositor **[found: maps\Base\2011E\*.rbxl; data\clients\2011E\Player\shaders\materials\scripts\ssao.*]** | + `FogColor`, `FogStart`, `FogEnd` | | Out of our target period |

## 2. Lighting model

### 2.1 2007 (pre-OGRE, including build 0.3.503): hemisphere ambient + one "spotlight"

**Found** (place files, `Lighting` item): three colour properties, `TopAmbientV9`, `BottomAmbientV9`
and `SpotLightV9`, plus `ClearColor` (background, black in every file), `TimeOfDay` (14:00:00 in almost
every file) and `GeographicLatitude` (41.7332993 in every file that has it). This settles the
**[unverified]** tag in rendering-bricks-editor.md §2.3: the V9 names are real.

Values seen in the sample places (RGB 0–255):

| Place [found: maps\Base\…] | TopAmbientV9 | BottomAmbientV9 | SpotLightV9 |
|---|---|---|---|
| 2007M Happy Home | 210,209,218 | 122,124,120 | 192,192,192 |
| 2007M Train2 | 217,216,225 | 122,142,120 | 160,145,102 |
| 2007M Community Construction | 228,227,236 | 122,153,120 | 171,156,102 |
| 2007L First Person Camera Testgrounds | 224,223,232 | 122,149,120 | 167,152,102 |
| 2008E Uber-Mini-golf | 213,212,221 | 122,138,120 | 195,195,195 |
| 2007M Glass Houses (stylised) | 255,102,255 | 218,255,255 | 255,255,102 |

**Inferred:**
- The same pattern repeats in every file: top ambient is a near-white lavender (R, R-1, R+9), and bottom
  ambient has R=122 and B=120 with only G varying. So these are edits of a shared default. The most
  untouched-looking set (Happy Home) is top ≈ (0.82, 0.82, 0.85), bottom ≈ (0.48, 0.49, 0.47),
  sun/spot ≈ (0.75, 0.75, 0.75).
- The model is "ambient = lerp(bottom, top, normal.y)" plus one directional key light. That is exactly
  Octabrix's `uSkyAmbient`/`uGroundAmbient` hemisphere.
- The top ambient (≈0.82) plus a 0.75 sun would clip the tops of most colours. The engine probably scaled
  these values, or the hemisphere term was weighted (for example ambient×0.5). I could not find that
  scale in any text file. Relative to each other the values say: **the top is about 1.7× brighter than
  the bottom, the top is slightly cool and the bottom slightly warm/green.**
- Latitude 41.7333 is G3D's stock default latitude, and the sky files (§4.3) are G3D's stock sky. So the
  2007 sun position probably came from a G3D-style `LightingParameters(time, latitude)`. At 14:00, on an
  equinox-like declination of 0 and latitude 41.73°, the sun sits about **40° above the horizon, about 41°
  past due south toward the west** (sin(alt) = cos 41.73° · cos 30° ≈ 0.646). Which world axis is "south"
  in the reference engine's world space is not recoverable from text.

### 2.2 2008 (OGRE, fixed-function): single ambient + sun, Brightness, ColorShift

**Found** (`Lighting` in 2008E–2010L places): `Ambient`, `Brightness`, `ColorShift_Top`,
`ColorShift_Bottom`, `ShadowColor`, `TimeOfDay`, `GeographicLatitude`.

| Place [found] | Ambient | Brightness | ColorShift T/B | ShadowColor | TimeOfDay |
|---|---|---|---|---|---|
| 2008E Bread Factory Tycoon | 129,129,129 | 1 | 0 / 0 | 130,130,130 | 14:00 |
| 2008M Bloxopoly | 132,132,132 | 1 | 0 / 0 | 227,227,227 | 14:00 |
| 2008L Rotris | 153,153,153 | 1 | 0 / 0 | 204,204,209 | 14:00 |
| 2008L Chess Tournament | 167,167,167 | 0.4 | 0 / 0 | 218,218,223 | 14:00 |
| 2009L Truss and Slate and Badges Demo (an official demo place) | 136,136,136 | 1 | 0 / 0 | 187,187,192 | 14:00 |
| 2009M Solitaire | 141,141,141 | 0 | 0 / 0 | 192,192,197 | 14:00 |
| 2010E Zeke and Luther Skatepark | 138,138,138 | 1 | 0 / 0 | 189,189,194 | 14:00 |
| 2010L Blazing Man (official) | **128,128,128** | **1** | **0 / 0** | **179,179,184** | 14:01, lat 30 |
| 2011E official welcome/building place (same place later) | 128,128,128 | 1.4 | 0 / 0 | 179,179,184 | 14:01, lat 30; FogColor 192,192,192, FogStart 0, FogEnd 100000 |

**Inferred:**
- `ColorShift_Top/Bottom` were black (0,0,0) in every place, so they are additive tints that default to off.
- Ambient is a single flat grey around 0.5. The OGRE materials use `ambient vertexcolour`, so the result is
  paint × 0.5 in shadow. That is brighter than most modern "realistic" setups and gives the flat,
  well-lit 2008 look.
- `ShadowColor` is a slightly blue light grey (179,179,184, about 0.70/0.70/0.72) that tints stencil
  shadows (§4.1). In almost every place it has a +5 blue bias, so it is meant to read as faint sky-tinted shade.

### 2.3 2009–2010: what the shader and material text says (best evidence)

**Fixed-function tier ("Low", and the studless/"Smooth" material in every tier)**
[found: data\clients\2009E\…\scripts\ (base material script), 2010L\Player\content\materials\scripts\plastic.material]:
- Plastic: `ambient vertexcolour`, `diffuse vertexcolour`, **`specular 0.9 0.9 0.9 50`**. The part colour
  drives ambient and diffuse, and the specular colour is a 0.9 white at **power 50**.
- The texture stage uses `colour_op alpha_blend` with `surfacesAlpha.png`. That is a *decal* blend:
  result = lerp(litColour, texRGB, texAlpha). It is not a modulate.
- OGRE's fixed-function pipeline under D3D9 uses separate specular, so the highlight is added after the
  texture stage **[inferred, standard D3D9/OGRE behaviour]**. That matches Octabrix.
- The transparent variants take alpha from the vertex colour and ignore the texture alpha. A comment notes
  that using a fixed alpha of 1 is "VERY IMPORTANT FOR OFF-SCREEN RENDERING" (thumbnails).

**Shader tiers (Med and High)** [found: …\materials\programs\include\plastic.cgh, common.cgh; params in plastic.material]:
- **Two lights only** (`max_lights 2`): Lamp0 (key/sun) and Lamp1 (secondary). Ambient is OGRE's scene
  `ambient_light_colour`, one flat colour.
- Diffuse: `paint × (sat(N·L0)·Lamp0 + sat(N·L1)·Lamp1 + Ambient)`. A source comment says outright that
  the second light gets no specular.
- Specular: `Ks × lit(N·L0, N·H0, SpecExpon).z × Lamp0Color`, where H uses the **true per-pixel view
  vector** (local viewer). The specular is tinted by the **sun's diffuse colour**, not pure white.
  Plastic uses **Ks = 0.75, SpecExpon = 81** (both tiers, 2009L to 2011E).
- Medium tier: diffuse and ambient are computed **per vertex** (Gouraud). The fragment program does
  the per-pixel specular and the stud decal. High tier does everything per pixel.
- Composition order (both tiers):
  `result = lerp(diffuseLit, studTex.rgb, studTex.a); result += spec; result = lerp(result, envReflection, fresnel)`.
  So the stud decal replaces part of the *lit* colour (the stud highlights are *not* shaded by the
  lights) and the specular goes on top.
- Reflections (High only): cube map `textures\penv.dds` (256² per face, mid grey-blue, mean ≈ 0.6),
  `Kr = 0.45`, `FresnelMin = 0.05`, `FresnelExp = 3.55`, with fresnel = lerp(Kr, Kr·FresnelMin, |N·V|^(1/3.55)).
  A comment says the engine lerps Kr and FresnelMin toward 1 by sqrt(`Reflectance`) "to emulate legacy
  style reflection parameter". With Reflectance 0, plastic still gets about 2% reflection at normal
  incidence and up to 45% at grazing angles. 2009L *added* the reflection; 2010 changed it to a lerp
  (diff between the 2009L and 2010L `plastic.cgh`).
- The Medium program is passed Kr 0.35 and FresnelMin 0.05, but `plastic_med.cgfx` only defines
  `ENABLE_STUDS`, so Medium has no environment reflection in practice.

### 2.4 Per-material specular (2009L–2010L) [found: 2010L\Player\content\materials\scripts\*.material]

| Material | Fixed-function fallback `specular` (colour, power) | Shader Ks / SpecExpon | Other |
|---|---|---|---|
| Plastic / Smooth plastic | 0.9, 50 | 0.75 / 81 | Kr 0.45 (High) |
| Wood | 0.2696, 4 | Ks1 0.32, Ks2 0.16 / 4 | Procedural rings. The FF fallback adds `WoodFallback.png` with `add_signed`. LOD switch at 200 |
| Concrete | 0.19, 14 | n/a | LOD 160 |
| Slate | 0.1, 40 | 0.1 / 40 | LOD 320 |
| Grass | 0.1, 50 | 0.1 / 50 | |
| Rust | 0.12, 70 | 0.12 / 70 | |
| Aluminium | 0 (FF gets no spec!), 25 | 0.9 / 25 | Kr 0.7, Fresnel 0.6 |
| Diamond plate | 0, 25 | 0.9 / 25 | |
| Ice | 0, 25 | 0.4 / 25 | Kr 0.55, Fresnel 0.5 |

In 2009–10 the FF fallbacks for the special materials all use `colour_op_ex add_signed` (tex + current − 0.5)
for their detail textures. That is the same "128 = no change" convention described in §3.1.

## 3. Part surfaces

### 3.1 2007–2008 (including 0.3.503): `textures\Surfaces.png`

**Found (measured):** 64×512 RGB, no alpha, eight 64×64 tiles stacked vertically, the same file (same
MD5) in 0.3.503, 2007E, 2007M, 2007L and 2008E/M/L. **Each 64×64 tile covers 2×2 studs (32 px per stud).**
Tiles come in near-identical pairs:

| Tiles | Surface | Description |
|---|---|---|
| 0–1 | Studs | Round stud tops with an embossed "R" logo, lit from the upper left (a baked highlight on the upper-left rim and shadow on the lower right), with a soft dark halo around each stud on a mid-grey field |
| 2–3 | Inlets | A square recessed socket per stud with a small domed bump in the middle, also baked-lit, noticeably darker (tile mean 0.44) |
| 4–5 | Weld | A thin embossed diagonal "X" corner to corner across the tile |
| 6–7 | Glue | A single wavy embossed blob outline |

There are no hinge, motor or universal tiles. Those surfaces were geometry or not textured
**[inferred; known historically as 3D hinge/motor pins]**.

Histogram: the flat background of every tile is exactly **128** (the most common value; for weld and glue
it is 3,300 of 4,096 pixels). Studs sit slightly above (136–137), and the darkest crease is about 40.
**Inferred:** 128 is "no change", so the texture was combined with the part colour as **MODULATE2X**
(or an equivalent signed add). A plain modulate would halve every brick's brightness. With 2×, a flat
face shows exactly the lit paint, and the emboss brightens or darkens it by up to about ±45%.
The 2009 wood fallback's `add_signed` uses the same convention.

From place files [found]: in 2007 almost every top surface is Studs (token 3); 2006L Santa's has 2,817
Studs, 360 Weld and 178 Smooth. Surface enum tokens seen: 0 Smooth, 2 Weld, 3 Studs, 4 Inlet (character
head bottom) **[enum names inferred from the reference engine's usual enum order]**.

### 3.2 2009–2010: `textures\surfacesAlpha.png`

**Found (measured):** 64×640 RGBA, ten tiles (2009L–2010L; 2009E has a different short-lived version).
- 0–1 studs: rounded *square* studs with "R" (from 2009M).
- 2–3 inlets: plain rounded-square recesses.
- 4–5 weld "X". 6–7 glue blob.
- 8–9 **universal**: a 2×2 checkerboard of stud and inlet.
- Pixels are fully transparent on the flat field (about 45–80% of each tile). Highlights are white with
  alpha up to about 0.6 (stud rims, alpha ≤ 152/255). Shadows are black with alpha ≤ about 0.35.
- Weld and glue are very faint (alpha ≤ about 0.23).

Combined with the material's `colour_op alpha_blend` / shader `lerp(diffuse, tex.rgb, tex.a)`, the
emboss is a **white/black decal over the lit colour**. Highlights wash toward white and do not darken
with the lighting, so studs on the shaded side of a brick still show bright rims. `Surfaces.png`
(opaque, 64×640, same layout) is still shipped, presumably for UI/thumbnails **[inferred]**. Filtering is
`trilinear` (mipmapped) for all surface textures **[found]**.

### 3.3 Smooth plastic, outlines, bevels

- **Smooth** = the `PlasticStudless` material: the same lighting (FF specular 0.9 / 50) with no texture
  stage **[found]**. Smooth faces get the same gloss as studded ones.
- **Outlines:** no outline or edge pass appears in any material, compositor or shader up to 2011E **[found:
  nothing matching in any shader/material text]**.
- **Bevels:** ORRH says 2007L "Introduces bevels" **[found: ORRH config text]**. Those were geometry
  generated in the exe. Nothing in the text shows how they were built.

## 4. Shadows, fog, sky, AA, gamma

### 4.1 Shadows
- 0.3.503/2007: every `Part` has `CastsShadows` (true on the character parts) **[found: character.rbxm,
  2006L/2007M places]**. The property is gone from saved files by 2008M.
- 2008+: `ShadowColor` in Lighting, default about (0.70, 0.70, 0.72). ORRH warns that "Enabling bevels and
  shadows yields … chaotic results" on the Dec 2007 OGRE client, which fits **stencil shadow volumes**
  (they break on generated bevel geometry) **[inferred]**. No shadow technique is defined in the shipped
  material text, so it was set up in code. No shadow maps appear before the 2011+ G-buffer and SSAO files.

### 4.2 Fog
- **No fog properties exist in any 2006–2010 place file**; they first appear in 2011E with defaults
  `FogStart 0`, `FogEnd 100000`, `FogColor 192,192,192` **[found]**. So fog was effectively off throughout
  2007–2010 (and even in 2011 the default end distance is unreachable).
- None of the 2009–2010 Cg shaders compute fog **[found]**.

### 4.3 Sky
**Found (measured):** `content\sky\`
- `null_plainsky512_{bk,dn,ft,lf,rt,up}.jpg`: a cube map (G3D's stock sky naming). In 2007–2008 and 0.3.503
  the faces are 256²: a pale pastel blue with a warm peach/pink haze toward one band, overall mean about
  (0.70, 0.73, 0.85). From 2009M a new 512² sky is deeper blue at the zenith (mean up-face about 0.40/0.44/0.60)
  with a bright pale horizon. ORRH: "A new default sky is introduced to replace the low quality version".
- `sun.jpg` 128² (a mostly black field with a small bright disc, meant for additive blending), `sun-rays.jpg`
  128² (dim warm rays), `moon.jpg` + `moon-alpha.jpg` 128² (grey moon, separate alpha mask), `lensflare.jpg`
  256², and `skyspheremap.jpg` 256² (in 2007M+, *absent* in 0.3.503).
- Star field: no texture is shipped, so it was procedural (as in G3D's sky) **[inferred]**.
- `ClearColor` black in all place files **[found]**, so it shows only where the sky does not cover.

### 4.4 AA and gamma
No AA, gamma or tone-mapping settings appear in any shipped text (AppSettings has only ContentFolder and
BaseUrl). All shader maths is plain gamma-space LDR with `saturate`. There is no linearisation anywhere,
which supports Octabrix's gamma-space choice **[found by absence in the .cgh sources]**.

## 5. Characters
- 0.3.503 and 2007M ship the same `character.rbxm` (identical bytes) **[found]**. The parts are ordinary
  `Part`s (Head 2×1×1 with a SpecialMesh, TopSurface Smooth, BottomSurface Inlet), `Reflectance 0`,
  `CastsShadows true`, plus a face `Decal`.
- No character-specific material or shader exists in 2009–2010. Characters use the same plastic materials
  as bricks **[found by absence; inferred]**. So limbs get the same white power-50/81 highlight.

## 6. Default Lighting for a new place (best estimate per era)

| Era | Values | Confidence |
|---|---|---|
| 2007 (incl. 0.3.503) | TopAmbientV9 ≈ (210,209,218), BottomAmbientV9 ≈ (122,124,120), SpotLightV9 ≈ (192,192,192), ClearColor black, TimeOfDay 14:00, Latitude 41.7333 | Inferred from the recurring pattern across places; exact default not stated in text |
| 2008–2010 | Ambient (128,128,128), Brightness 1, ColorShift_Top/Bottom (0,0,0), ShadowColor (179,179,184), TimeOfDay 14:00, Latitude 41.7333 (official 2010 place: 30) | High: seen exactly in official 2010L/2011E places; other places deviate only slightly |
| 2011 | as 2008–10 + FogColor (192,192,192), FogStart 0, FogEnd 100000 | Found |

## 7. Build 0.3.503.0 (source B) compared with archive A

- Era: file dates 2007-08-28/29, which puts it with **2007M** (Aug 2007). Pre-OGRE.
- `AppSettings.xml` only sets `ContentFolder` (no `BaseUrl`, which A's 2008M has).
- `ReflectionMetadata.xml` lists the `Lighting` class, but no property docs.
- `Surfaces.png` is byte-identical to A's 2007E–2008L file. The sky faces, sun, moon and flare are
  identical to 2008M. It lacks `skyspheremap.jpg`, which A's 2007M already has.
- `character.rbxm` is identical to A's 2007M.
- No lighting values (it has no place files). Use the 2007 row of §6 for it.
- Net: B adds no rendering information beyond A. It confirms the 2007 surface and sky assets were stable
  from mid-2007 to late 2008.

## 8. Recommended adjustments to Octabrix "Classic'08" (`client/src/render/lookPresets.ts`, `ffMaterial.ts`)

These are proposals only; no code was changed. "Classic'08" sits between the 2007 hemisphere model and
the 2009–10 shader numbers. I recommend anchoring it on the **2008 OGRE fixed-function** values, with the
2007 hemisphere kept as a mild gradient.

| Uniform / field | Current | Recommended | Why |
|---|---|---|---|
| `power` (`uPower`) | 24 | **50** | FF plastic `specular … 50` in every OGRE material file; the shader tiers use 81. 24 is broader than any shipped value |
| `matSpecular` (`uMatSpecular`) | 0.5 | **0.8** (0.75–0.9) | FF 0.9, shader Ks 0.75 |
| Sun light `specular` (in `applyLook`) | white (1,1,1) | **= sun diffuse** (or white × 0.9) | Shader specular = Ks × Lamp0 *diffuse* colour |
| Fill light `specular` | 0 | keep 0 | "don't do specular calculations for second light" |
| `uLocalViewer` | 0 | **1** for Classic'08 | The shaders use the real per-pixel view vector |
| `skyAmbient` | (0.5, 0.5, 0.52) | **(0.52, 0.52, 0.54)** | 2008+ Ambient 128 grey; keep a hint of the 2007 cool top |
| `groundAmbient` | (0.30, 0.29, 0.27) | **(0.40, 0.40, 0.38)** | 2008 used one flat 0.5 ambient; 2007 had a bottom/top ratio of about 0.58. 0.40/0.52 ≈ 0.77 keeps a gentle gradient without the dark undersides Classic'08 has now |
| `sun` | (0.68, 0.66, 0.60) | **(0.70, 0.70, 0.68)** | Brightness 1 with ColorShift 0 means a neutral sun; 2007 SpotLight default 0.75 grey. Watch top-face clipping: 0.52 + 0.70·sin40° ≈ 0.97 |
| `fill` | (0.10, 0.11, 0.14) | **(0.12, 0.12, 0.14)** | The second light exists (Lamp1) but its colour isn't in text; keep it weak and cool, in the spirit of ShadowColor's +5 blue |
| Sun direction (`scene.sunDir`) | (scene) | **elevation ≈ 40°, azimuth ≈ 40° off the scene's "south" axis** | TimeOfDay 14:00 @ 41.73° |
| `fog` | Linear 120–420 | **None** (or Linear start ≈ 600, end ≈ 2000, colour (0.75, 0.75, 0.75)) | No fog in 2007–2010; the 2011 default is FogEnd 100000 with colour 192 grey. Keep the current fog only for the low-end/draw-distance option |
| `uFogColor` | (0.75, 0.84, 0.95) | (0.75, 0.75, 0.75) if fog is on | 2011 default FogColor 192 grey |
| Surface texture blend (FRAG `c = diffuse * tex`) | Modulate | **Add a blend-mode switch:** `modulate2x` (author textures 128-centred: `c = diffuse * tex * 2`) for Classic'08, or `decal` (`c = mix(diffuse, tex.rgb, tex.a)`) for a "2010" variant | 2007–08 `Surfaces.png` is 128-centred (§3.1); 2009–10 is an alpha decal (§3.2). Octabrix's own textures stay original. Only the convention changes |
| Stud texel density | 64 px per stud cell | Fine as is (the period renderer used 32 px per stud, 2×2 studs per 64² tile, trilinear) | Higher density than period is harmless; keep the mipmaps |
| `uEdgeDarken` | 1 (0.72 rim) | **0, or a lighter 0.85 rim** for strict Classic'08 | No outline or edge treatment in any shipped material; bevels were geometry |
| Reflectance | (none) | Optional: grazing-angle env term `lerp(Kr, Kr·0.05, |N·V|^(1/3.55))` with Kr 0.45, only for a "2010 High" preset | 2009L+ High tier only; not 2008 |
| Blob shadow tint | (scene) | Multiply by ≈ (0.70, 0.70, 0.72) | ShadowColor default 179,179,184 |
| Sky | (skybox doc) | Pastel blue cube with a warm peach haze band, 256² faces, additive sun disc sprite, moon with alpha, procedural stars | The 2007–08 stock sky (§4.3) |

Two small caveats:
- The 2007 V9 ambient values as stored (top ≈ 0.82) can't have been used at face value with a 0.75
  sun without heavy clipping. The renderer's scale factor is not in any text file, so the numbers above
  match *ratios and hues*, not raw values.
- Sun azimuth relative to the reference engine's world axes is not recoverable from data files; pick whichever gives the
  classic lit-front/shaded-side read in the default editor camera.
