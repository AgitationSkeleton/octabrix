# Octabrix research: rendering, brick geometry, editor tooling

Status: research notes, 2026-12. Items marked **[unverified]** are from memory or community lore and were not confirmed against a primary source; check them before building anything that depends on them.

Scope: engine choice, mid-2000s fixed-function look, octagonal-stud brick geometry, build tools, level format, character customization, period UI.

Reference images (kept outside the repository) are mood reference only. Do not copy any of them (or any asset, logo, decal, print or sound from the toy bricks or games they show) into the repo. Every shipped asset is original.

What the references show (summary from viewing them):

- **Reference sandbox game, 2007-09** (period screenshots folder): flat, saturated part colours with strong per-face shading. Directional light gives a clear lit/unlit face contrast. There is a soft white specular sheen on heads and limbs, a pastel skybox, and a faint *circular* stud texture tiled on the baseplate (embossed ring, tinted by part colour). Characters have no bevels and no outlines.
- **Torque-based 2000s brick game** (its screenshots folder): mostly un-textured flat bricks. The top face carries a square-grid stud texture that reads as a bevelled tile. Side faces have a subtle vertical gradient. You get hard drop-shadows (v21) and hazy distance fog into a cloudy skybox, with serif nameplates over players.
- **Octabrix concept** (`concepts/`): chamfered octagonal-section head, torso and limbs; an octagonal emblem recess on the chest; ball-and-socket feel at the shoulders; bright primaries; a soft studio key light with a gentle specular highlight.

---

## 1. Engine / stack (2026 browsers)

| Option | Pros | Cons for Octabrix |
|---|---|---|
| **three.js** (WebGLRenderer, WebGL2) | Small and unopinionated. `ShaderMaterial`/`RawShaderMaterial` give full control of GLSL ES 3.0, which is exactly what a hand-written fixed-function pipeline needs. Has `InstancedMesh` and `BatchedMesh` (multi-draw, per-instance colour via `setColorAt`) [1]. Huge ecosystem: TransformControls gizmos, examples, Discourse. `WebGPURenderer` + TSL is available with automatic WebGL2 fallback [2][3]. | No built-in physics, GUI or inspector (bring your own). WebGPURenderer is still labelled experimental in places [3], and anything WebGPU-only (compute) is lost on the WebGL2 fallback [4]. |
| **Babylon.js** | Batteries included: physics (Havok plugin), GUI, inspector, gizmos, and built-in LINEAR/EXP/EXP2 fog. Strong WebGPU support. | A heavier PBR-first material system. Retro per-vertex lighting means fighting `StandardMaterial` or writing `ShaderMaterial`s anyway. Bigger bundle. |
| **Custom WebGL2** | The look is simple (Gouraud + fog + textures), so a renderer is roughly 2-4k LOC. | You rebuild picking, gizmos, loaders, text, culling and debugging tools. Time goes to engine instead of game. |

**Recommendation: three.js on `WebGLRenderer` (WebGL2) with custom `RawShaderMaterial`s. Build with Vite + TypeScript (strict), pnpm, Vitest for unit tests (geometry generator, serializer) and Playwright for smoke tests.**

Reasons:

1. The fixed-function look is *our* shader anyway. A thin renderer that gets out of the way beats a feature-rich PBR engine.
2. WebGL2 runs on effectively every 2026 desktop and mobile browser, and the target look needs nothing WebGPU-specific.
3. Keep a seam open for `WebGPURenderer` later. Write the lighting maths once in plain TS-mirrored GLSL. If we ever port, re-express it in TSL, which compiles to both WGSL and GLSL [4].
4. Physics: use Rapier (WASM, deterministic option, good for server-authoritative combat) or a custom AABB/OBB solver. Brick worlds are mostly static boxes, so a custom grid broadphase is very effective.
5. Networking and the editor are independent of the renderer choice.

Suggested layout: `packages/engine` (renderer, shaders, mesh gen), `packages/format` (schema, codec), `apps/client` (Vite), `apps/server` (Node/Bun WebSocket). Share `format` and `mesh-gen` between client and server for authoritative collision.

---

## 2. Emulating Direct3D 7/8/9 fixed-function lighting

### 2.1 The D3D9 fixed-function equation (Microsoft docs)

Vertex colour = Ambient + Diffuse + Specular + Emissive [5]:

```
Ambient  = Ca * (Ga + Σi Atten_i * Spot_i * La_i)
Diffuse  = Σi Cd * Ld_i * max(N·Ldir_i, 0) * Atten_i * Spot_i
Specular = Cs * Σi Ls_i * max(N·H_i, 0)^P * Atten_i * Spot_i      (only if D3DRS_SPECULARENABLE)
Emissive = Ce
```

- `Ca, Cd, Cs, Ce` are the material colours. With `D3DRS_COLORVERTEX` + `*MATERIALSOURCE`, any of them can come from the per-vertex colour, which is how per-brick paint "drives" diffuse.
- `Ga` is the global ambient (`D3DRS_AMBIENT`).
- **Attenuation** [6]: `Atten = 1 / (att0 + att1*d + att2*d²)`. It is 1 for directional lights and 0 beyond `Range`.
- **Spot** [6]: 1 inside θ, 0 outside φ, and `((cosα - cos(φ/2)) / (cos(θ/2) - cos(φ/2)))^falloff` between them.
- **Specular half-vector** [7]: with `D3DRS_LOCALVIEWER=TRUE`, `H = norm(norm(Cam - V) + Ldir)`. With FALSE, `H = norm((0,0,1) + Ldir)` in view space, which is cheaper and gives a "sticky" highlight that is very period-correct.
- Specular is clamped *after* all lights. Under `D3DRS_SPECULARENABLE` it is carried in a **separate interpolated specular colour** that is **added after texture blending** [7]. That is the key to the 2008 look: highlights stay white on top of stud textures and paint colour instead of being tinted by them.
- Hardware T&L caps typically exposed **8 active lights** (`MaxActiveLights`) **[unverified per-device; 8 is the classic GL/D3D minimum]**. We cap at 8 per draw: 1 sun + 1 fill + up to 6 nearest point lights chosen per chunk on the CPU.
- **Fog** [8][9]: linear `f = (end - d)/(end - start)`, exp `f = 1/e^(d*density)`, exp2 `f = 1/e^((d*density)²)`, then `final = f*colour + (1-f)*fogColour`.
  - *Vertex fog* is computed per vertex by the T&L engine and can be **range-based** (true eye distance).
  - *Table (pixel) fog* is per pixel and uses depth (Z or W), never range [8][9].
  - Visible artefact to reproduce: with vertex fog, big polygons fog in a linear smear between vertices, and the world "swims" when you rotate the camera (Z-based fog).
  - Default to range-based per-pixel fog for comfort. Offer "Vertex fog" as a retro option.

### 2.2 Shader pseudo-code (GLSL ES 3.0, Gouraud)

```glsl
// ---- vertex ----
#define MAX_LIGHTS 8
uniform mat4 modelView, proj; uniform mat3 normalMat;
uniform vec3 uGlobalAmbient;                         // D3DRS_AMBIENT
uniform vec3 uTopAmbient, uBottomAmbient;            // optional hemisphere ambient (period-style)
uniform int  uNumLights;
uniform vec4 uLightPos[MAX_LIGHTS];                  // view space; w=0 directional, w=1 point/spot
uniform vec3 uLightDiffuse[MAX_LIGHTS], uLightSpecular[MAX_LIGHTS], uLightAmbient[MAX_LIGHTS];
uniform vec4 uLightAtten[MAX_LIGHTS];                // att0, att1, att2, range
uniform vec4 uSpotDirCos[MAX_LIGHTS];                // dir.xyz, cos(phi/2) ; extra uniform for theta/falloff
uniform bool uSpecularEnable, uLocalViewer;
uniform float uPower;                                // material power, ~20-40 for plastic
uniform vec3 uMatSpecular, uMatEmissive;
uniform vec2 uFog;  uniform int uFogMode;            // start/end or density

in vec3 position, normal; in vec2 uv; in vec4 color; // color = brick paint (rgb) + opacity (a)
out vec4 vDiffuse; out vec3 vSpecular; out vec2 vUv; out float vFog; out float vEyeDist;

void main() {
  vec4 Pv = modelView * vec4(position,1.0);
  vec3 N = normalize(normalMat * normal);
  vec3 V = uLocalViewer ? normalize(-Pv.xyz) : vec3(0,0,1);
  // hemisphere blend stands in for D3D's flat global ambient (the period renderer's "Top/Bottom ambient" feel)
  vec3 amb = uGlobalAmbient + mix(uBottomAmbient, uTopAmbient, N_world_y*0.5+0.5);
  vec3 diff = vec3(0), spec = vec3(0);
  for (int i=0;i<MAX_LIGHTS;i++){ if(i>=uNumLights) break;
    vec3 L; float att = 1.0;
    if (uLightPos[i].w == 0.0) L = normalize(uLightPos[i].xyz);
    else { vec3 d = uLightPos[i].xyz - Pv.xyz; float dist = length(d); L = d/dist;
           vec4 a = uLightAtten[i];
           att = dist > a.w ? 0.0 : 1.0/(a.x + a.y*dist + a.z*dist*dist); }
    float spot = 1.0; /* D3D spot cone formula here */
    float k = att*spot;
    amb  += uLightAmbient[i]*k;
    float nl = max(dot(N,L),0.0);
    diff += uLightDiffuse[i]*nl*k;
    if (uSpecularEnable && nl > 0.0) {
      vec3 H = normalize(L + V);
      spec += uLightSpecular[i]*pow(max(dot(N,H),0.0), uPower)*k;
    }
  }
  vDiffuse  = vec4(clamp(color.rgb*(amb+diff) + uMatEmissive, 0.0, 1.0), color.a); // material src = vertex color
  vSpecular = clamp(uMatSpecular*spec, 0.0, 1.0);
  float d = length(Pv.xyz);           // range-based vertex fog
  vFog = uFogMode==1 ? clamp((uFog.y-d)/(uFog.y-uFog.x),0.,1.)
       : uFogMode==2 ? exp(-d*uFog.x)
       : uFogMode==3 ? exp(-pow(d*uFog.x,2.)) : 1.0;
  vEyeDist = d; vUv = uv;
  gl_Position = proj * Pv;
}

// ---- fragment ----
uniform sampler2D uSurfaceTex;    // grey stud/inlet/hinge decal, modulate
uniform vec3 uFogColor; uniform bool uDither16;
in vec4 vDiffuse; in vec3 vSpecular; in vec2 vUv; in float vFog;
out vec4 outColor;
void main(){
  vec4 tex = texture(uSurfaceTex, vUv);         // D3DTOP_MODULATE
  vec3 c = vDiffuse.rgb * tex.rgb;
  c += vSpecular;                               // specular ADDED after texturing (D3D semantics)
  c = mix(uFogColor, c, vFog);
  if (uDither16) c = quantize565(c + bayer4x4(gl_FragCoord.xy)/32.0);  // optional 16-bit look
  outColor = vec4(c, vDiffuse.a);
}
```

Notes:

- **Gouraud on boxes:** a cube with 4 verts per face lights each face flat, which is good. Gouraud only shows on big stretched faces with point lights: a 64-stud baseplate lit by a torch looks wrong, exactly as in 2005. Mitigation that keeps the look: tessellate large faces into roughly 4x4-stud quads during chunk meshing. Also offer a "Per-pixel (modern)" toggle that runs the same maths in the fragment shader.
- **Vertex snapping / no perspective correction?** Those are PS1 artefacts, not D3D7-9. Do **not** add them.
- **Shadows:**
  - Period-correct options are (a) none; (b) **blob shadows**, a dark octagonal decal projected under characters and items onto the nearest surface below (cheap, very 2004); (c) **stencil shadow volumes**, which the reference sandbox game used in that era via OGRE [10][11]. Volumes are hard-edged and can be done in WebGL2 with the stencil buffer, but the CPU silhouette cost is high.
  - The Torque brick game's v21 (2012, "Shadows and Shaders") moved to GLSL shadow maps [12], which is later than our target.
  - **Recommendation:** blob shadows always on. Offer one optional low-res (1024²) hard sun shadow map with no PCF, which looks like the period hard shadows (brick game v21, reference sandbox game).
- **Post / AA:**
  - Default MSAA 4x (WebGL2 `antialias:true`). Use no FXAA, no SSAO and no tonemapping (keep sRGB-ish clamped LDR maths).
  - Optional "bloom-lite": a single downsampled bright-pass plus one blur, at low intensity. That is 2006 HDR-fake glare for neon bricks and the sun only.
  - Optional 16-bit 4x4 Bayer dither + 565 quantize.
  - Optional "640x480 mode": render at a low internal resolution with nearest upscale.
- **Colour pipeline:** do lighting in gamma space like the old hardware did (no linear workflow). That gives the punchy saturated plastic. In three.js, set `outputColorSpace = LinearSRGBColorSpace` and feed sRGB values directly to our shaders so nothing converts them.

### 2.3 2008 reference sandbox game look specifics

- Lighting was the "Compatibility" technology with brightness 1, no global shadows, probably no fog, and a skybox [13].
- **Studs and inlets were only on top and bottom faces**, used until late 2009. Characters carried stud textures too [13]. Surfaces were *textures*, not geometry: a grey-scale embossed ring decal modulated by part colour.
- Old Lighting had separate top/bottom ambient and a "spotlight" colour (property names like `TopAmbientV9`/`BottomAmbientV9`/`SpotLightV9`) **[unverified, names not found in official docs]**. Our hemisphere ambient term above reproduces this.
- Cylinders showed a thin white cross on the flat ends [13].
- Glossy plastic: a moderately tight specular (power ~20-30), white specular colour at ~0.4-0.6 intensity, and LOCALVIEWER off.
- No outlines in 2008. Faint dark edge lines came later as an option **[unverified]**. Octabrix: offer an optional "edge darkening" baked into the surface texture border (1-2 px darker rim), which reads as a bevel without geometry.

Octabrix surface textures (originals to author, grey-scale, 64x64 per stud cell, tiled by UV = world stud coords):

- `tex_studs`: an octagonal raised boss with a light upper-left chamfer and a dark lower-right chamfer.
- `tex_inlet`: an octagonal recessed ring, with inverted shading.
- `tex_weld`: a diagonal stitched hatch.
- `tex_hinge`: a centred octagon pin, plus a `tex_motor` variant with a yellow-tinted ring baked in an extra channel.
- `tex_smooth`: flat white.

Bake all of these into one texture array or atlas, indexed per face. Per-face index lives in the vertex data so one draw call handles all surfaces.

### 2.4 Torque-based brick game look specifics

- Torque Game Engine (OpenGL) [12]. Pre-v21, lighting was a sun direction plus ambient applied per vertex/face with no dynamic shadows **[unverified detail]**. v21 (Aug 2012) added GLSL shaders, shadows, custom skyboxes and day/night [12].
- Bricks are `.blb` files with explicit geometry and a **coverage** block per face so that hidden faces between touching bricks are culled [14][15]. That idea is directly reusable.
- Top faces use a bevelled stud texture. Sides get a vertical gradient. Fog fades into the sky colour.

Octabrix "look presets" (uniform bundles):

- **Classic'08**: hemisphere ambient, sun + fill, specular on, no shadow, blob shadows, light fog.
- **Torque'05**: flat ambient, sun only, specular off, side gradient on, exp2 fog.
- **v21**: adds a hard shadow map and a day/night cycle.

---

## 3. Brick geometry

### 3.1 Real toy-brick unit system (nominal, community-measured; not an official spec)

| Feature | Value | Source |
|---|---|---|
| Stud pitch | 8.0 mm | [16][17] |
| Brick height (no stud) | 9.6 mm | [16][17] |
| Plate height | 3.2 mm (1/3 brick) | [16][17] |
| Stud diameter / height | 4.8 mm / ~1.7 mm (sources say 1.6-1.8) | [16][17] |
| Tube (2xN underside) OD / ID | ~6.51 mm / 4.8 mm. OD = √2·8 − 4.8, so the tube touches the four surrounding studs | [17][18] |
| Wall thickness | ~1.2-1.6 mm; side gap 0.1 mm per side (brick is 7.8 mm wide per stud) | [17] **[verify]** |
| Measured | brick 9.582, plate 3.194, pitch 7.985 mm | [17] |

### 3.2 Octabrix units

- **1 world unit = 1 stud = 8 mm.** Brick height 1.2, plate height 0.4, matching the 2008 reference engine's 1x1.2x1 "Brick" form factor and the 0.4 "Plate" [13][19]. Its default new part was 4x1.2x2 [13].
- Positions live on an integer grid of **(1 stud, 1 plate, 1 stud)**: X/Z in studs, Y in plates (0.4). A brick is 3 plates tall. This is the Torque brick game's model (its bricks are also 1/3-height plate units) and keeps everything integer.
- Optional "fine grid" in the editor: 1/5 stud on X/Z (the 2008 reference engine offered 1, 1/5, and free) [13]. Fine-placed bricks are stored with sub-grid offsets in a separate high-precision field, are excluded from stud-snapping and chunk face-culling, and are flagged `offGrid`.
- **Octagonal studs:** a regular octagon with **across-flats 0.6 (4.8 mm)**, across-corners 0.6/cos(22.5°) ≈ 0.649, height ≈ 0.2125 (1.7 mm), oriented with **flat faces normal to X, Z and both diagonals**.
  - Pleasing consequence: along the diagonal toward a 2x2 cell centre, the stud presents a *flat*, not a corner.
  - So an **octagonal tube** with the same orientation and **across-flats ≈ 0.814 (6.51 mm)** touches all four studs *face-to-face*: tube apothem 3.257 mm + stud apothem 2.4 mm = 5.657 mm = half-diagonal of the 8 mm cell. The real toy-brick tube rule carries over exactly to octagons.
  - Inner tube across-flats = 0.6 so a single stud also seats inside a tube.
- **Inlets (anti-studs):** on 1xN bricks the underside gets octagonal sockets (real toy bricks use thin bars/pins). On 2x2 and larger, octagonal tubes sit at cell intersections. Visual only; gameplay snapping is grid-based.
- Studs bevel: one 0.02-unit chamfer ring on the stud top edge (8 extra quads). That is what makes the octagon read at a glance.
- Stud logo: none, or an original embossed octagon "8" mark in the surface texture. Never a toy-brick-style wordmark.

### 3.3 Parametric generators (all in `mesh-gen`, pure functions → indexed geometry with per-face surface IDs)

| Type | Params | Generation |
|---|---|---|
| **Brick / plate** | `sx, sz` studs, `sy` plates (plate = 1, brick = 3, any N) | Box of `sx × sy*0.4 × sz`, with 4 verts per face and UVs in stud units so textures tile. Top stud count = `sx*sz`, scaling with stretch automatically. Underside tubes at `(sx-1)*(sz-1)` interior intersections. |
| **Slope / wedge** | `sx, sz, sy`, `flatDepth` (studs of flat top, default 1), slope direction | Profile polygon extruded along X. Studs only on the flat strip. The sloped face gets the `slope` surface texture (a period "grit" texture). Inverted-slope variant. |
| **Wheel** | `diameter` (studs), `width`, `hubSides=8` | **Octagonal-prism-based**: tyre as a 16- or 24-gon prism (cheap, readable), hub as an octagon with an octagonal axle socket. Separate rim colour slot. |
| **Ball** | `diameter` | Low-poly UV sphere (12x8) or an *octahedral* geodesic, level 2. Fits the octagon theme and keeps a faceted 2005 look. |
| **Cylinder / round** | `diameter`, `height` | 16-gon prism with the "cross" end-cap decal option (period nod) [13]. |

- **Stretcher semantics:** stretch changes `sx/sy/sz` on the record. The mesh is regenerated, so stud count tracks size and textures never stretch. Cap at 64x64 footprint, 96 plates tall (same order as the reference engine's 512 limit [13] and the brick game's 64x64 baseplates).
- **Face culling (the brick game's coverage idea [14]):** while meshing a chunk, drop any face fully covered by a neighbour's opposite face, keyed by an occupancy map of `(x, y, z)` cells. Also drop studs whose top cell is occupied by a non-transparent brick. This typically removes 40-70% of faces in solid builds **[estimate]**.

### 3.4 LOD and stud rendering budget

- 100k bricks × ~8 studs ≈ 800k studs. A geometric octagonal stud with chamfer is ~40 tris, so ~32M tris. Not viable.
- **Tier 0 (default, period-correct):** studs as **texture only** (the 2008 period approach in both reference games). Draw cost is zero beyond the face itself.
- **Tier 1 ("3D studs" setting):** real stud geometry within ~24-32 studs of the camera, drawn as one `InstancedMesh` per chunk ring from the chunk's visible-stud list. Beyond that, fall back to texture. Cross-fade with screen-door dither over 2 studs.
- **Far chunks:** skip surface textures (sample a 1x1 mip); merge whole-chunk meshes; optionally an impostor/heightfield for >256 studs.
- Use mipmaps + anisotropic 4x on the stud atlas. Bias the mip so stud rings don't moiré.

### 3.5 Instancing vs merged chunks (10k-100k bricks)

- **Chunks of 16x16 studs (full height)** with one merged mesh per chunk per material class (opaque, alpha), rebuilt in a **Web Worker** on edit. Rebuilds are incremental: edit → mark chunk dirty → worker remeshes in under 5 ms → transfer `ArrayBuffer`s.
  - Vertex format (packed): position as `Int16×3` in plate/stud fixed-point, normal as an `Int8×4` octahedral normal or face ID, UV as `Uint16×2`, colour as `Uint8×4`, surface ID as `Uint8`. ~16 bytes/vertex.
- **Why not plain `InstancedMesh` per brick type?** Stretchable bricks mean nearly every brick is a unique geometry. Instancing only works for identical shapes, and it can't do neighbour face culling.
- **`BatchedMesh`** [1] (WEBGL_multi_draw) is a good middle ground for *dynamic* bricks: physics debris, moving or motorized assemblies, ghost previews. Use per-instance colour via `setColorAt`. Per-instance opacity is not built in [20], so put opacity in a custom attribute or data texture.
- Expected budget: 100k bricks → ~6.4M tris before culling, ~2-3M after. ~400 chunk draws. Comfortable on integrated GPUs at 60 fps.

### 3.6 Transparency (opacity painting)

- Opacity is a per-brick byte. Quantize the palette to steps (0, 25, 50, 75, 100%) like the brick game's colour palette, which had transparent shades.
- Transparent bricks go to a separate per-chunk "alpha" mesh. Sort chunks back-to-front each frame and, within a chunk, sort bricks by centroid distance when the camera moves more than 2 studs (worker). Use `depthWrite=false`, back faces first, then front.
- **Alternative/option:** screen-door (dithered) transparency with alpha-to-coverage under MSAA. It is order independent and has a slightly retro look. Good fallback for very large glass builds.
- Fully invisible (0%) bricks are not drawn but keep collision, which mirrors the brick game's "rendering" vs "collision" flags [21].

---

## 4. Editor tool UX research → Octabrix tools

### 4.1 Prior art

**Reference sandbox game 2007-09 (Studio and in-game "build tools"):**

- Grid: move snapping 1 stud, 1/5 stud, or off. Auto-join snapped to the 1-stud grid [13].
- Surfaces: Smooth, Studs, Inlet, Weld, Glue, Hinge, Motor, plus Universal. Studs↔Inlet joined like toy bricks via a `Snap`. Weld joined with anything. Glue was breakable under force. A Hinge spun freely under gravity. A Motor spun unanchored parts automatically [22][23][24].
- Tools: Drag/Move (click-drag on the surface under the cursor; **R rotates** about Y and **T tilts** **[unverified key mapping detail]**), Clone/Copy, Delete (the "hammer"), Paint bucket (colour palette), Resize handles (axis arrows in 1-stud increments), Surface tool (apply a surface type to the clicked face), and Anchor / Lock.
- The "advanced dragger" was used for vehicles [13].

**Torque-based brick game:**

- Bricks are chosen from a brick inventory and placed via a translucent **ghost brick**. You move the ghost with **numpad keys** (shift by 1 stud, up/down by 1 plate, rotate 90°; Super-shift for bigger steps) and **plant** it with Enter **[unverified exact bindings]**.
- The **hammer** breaks bricks. The **wand** (admin) deletes any brick in a stack; anything it supported falls [25].
- **Spray can** paint with a 64-colour palette including transparent colours and FX (the .bls save holds a 64-entry colour table plus colorFx/shapeFx per brick) [21].
- **Duplicator** add-on: duplicates a brick and everything it supports, with saved selections [26].
- Ownership / trust per brick (`+-OWNER` lines) [21].

### 4.2 Octabrix tool set

Common rules:

- All tools snap to the (stud, plate, stud) grid, with **Alt** for the 1/5 fine grid.
- Hover shows a face highlight. A ghost preview is translucent with a **red tint when the spot is blocked**.
- Undo/redo (Ctrl+Z/Y) works on a command stack of record diffs.
- Number keys 1-9 pick tools. The hotbar is visible in both edit and play modes.

| Tool | Behaviour | Keys / mouse |
|---|---|---|
| **Placer** (brick / plate / slope / wheel / ball) | Palette picks type + size. The ghost follows the cursor, sticking to the hovered face (top: studs-aligned; side: aligned with face). Click to plant. Hold Shift-drag to paint a line/area of copies. | R / Shift+R: yaw ±90°. T: tip onto side (24-orientation set). Arrow keys / numpad: nudge 1 stud. PgUp/PgDn: ±1 plate. Ctrl+arrows: nudge 1/5 (fine). Enter or click: plant. |
| **Mover** | Click-drag the selected brick across surfaces (classic sandbox drag). A 3-axis gizmo appears for precise moves. Rubber-band box select plus Ctrl+click multi-select. | Same rotate keys. G toggles gizmo. |
| **Deleter** | "Hammer": deletes the clicked brick. Shift+click deletes the connected group (flood fill over welds/studs). Shows a red outline preview. | Ctrl+Del on selection. |
| **Painter** | "Spray can": palette of 32 original colours × opacity steps + "glow" (emissive) FX. Click to paint a brick; drag to paint a run. Eyedropper with Alt+click. | Q/E cycle colour. [ ] cycle opacity. |
| **Stretcher** | Six face handles (octagonal knobs). Dragging extends or shrinks in stud (X/Z) or plate (Y) increments, with live stud count. Shows size readout `4×3p×2`. | Shift: symmetric stretch. |
| **Surface Painter** | Click a face to apply **Smooth / Weld / Hinge / Motor** (plus Studs / Inlet as visual-only variants). The hovered face previews the texture. Motor gets a speed/torque popup. | Q/E cycle surface type. |
| **Copier** | Click a brick to copy it as a ghost (classic sandbox Clone). Shift+click copies the supported structure (brick-game duplicator). Box-select copy. Saved "blueprints" go to a local library. | Ctrl+C / Ctrl+V. R/T rotate the whole ghost. |
| **Lock / Unlock** | Toggles `locked` (cannot be selected, moved or painted by other tools) and `anchored` (does not simulate). Padlock overlay icon on hover. | L. |

- **Camera modes:**
  - *Play*: walking player, 3rd-person orbit (classic-sandbox right-drag orbit, wheel zoom, first person at zoom 0). Tools act from the character with a reach limit (e.g. 20 studs) in multiplayer.
  - *Edit / Fly-cam*: toggled with F (or Tab). Free WASD + QE up/down, right-drag look, Shift speed-up, no reach limit. The character stays parked and ghosted. A server permission flag decides who may fly-edit.
- **Physics on/off:** the editor runs with simulation paused (like the period studio's "Run" vs edit). Play-test is one click and reverts on stop.

---

## 5. Level data format

### 5.1 Brick record (logical schema)

```ts
interface Brick {
  id: number;            // u32, unique per level (stable for netcode & undo)
  type: number;          // u8  enum: 0 brick,1 plate(=brick sy=1),2 slope,3 slopeInv,4 wheel,5 ball,6 cylinder,...
  size: [sx: number, sy: number, sz: number];   // u8 each: studs, plates, studs
  pos:  [x: number, y: number, z: number];      // i16/i16/i16 grid cells (stud, plate, stud), brick min-corner
  rot:  number;          // u8 0..23 : the 24 axis-aligned orientations (yaw 0-3 + up-axis 0-5); v1 UI uses yaw only
  color: number;         // u8 palette index (level carries palette, brick-game-style 64 entries) or u8x3 rgb in "free colour" mode
  opacity: number;       // u8 0..255 (UI steps of 64)
  surfaces: number;      // u32 : 6 faces × 4 bits (smooth, studs, inlet, weld, hinge, motor, ... ≤16 types)
  flags: number;         // u8 bitfield: locked, anchored, noCollide, invisible, glow, offGrid
  fine?: [dx: number, dy: number, dz: number];  // i8 sub-grid fifths, only if offGrid
  motor?: { speed: number; torque: number };    // only if any face is motor
  owner?: number;        // u16 index into level player table (multiplayer trust)
}
```

### 5.2 Encodings

- **JSON** (`.obx.json`, debugging, diffs, mod tools): `{ "format":"octabrix-level","version":1,"palette":[…],"bricks":[[id,type,sx,sy,sz,x,y,z,rot,color,opacity,surfaces,flags], …] }`. Use an array-of-tuples rather than objects to keep it ~3x smaller.
- **Binary** (`.obx`, default save + network snapshot):
  - Header: magic `OBX1`, `u16 version`, `u32 brickCount`, palette, then optional metadata (name, author, spawn points, sky/light preset).
  - **Columnar (struct-of-arrays)** body: all `type`s, then all `sx`, … then all `x` (delta-encoded after sorting by chunk then y then x, as zigzag varints). Columns compress far better under deflate than interleaved records.
  - Fixed part ≈ 1+3+6+1+1+1+4+1 = 18 bytes/brick raw. Columnar + delta + deflate typically gives ~3-6 bytes/brick **[estimate; benchmark]**, so a 100k-brick map is ≈ 0.3-0.6 MB.
- **Compression:** native `CompressionStream('deflate-raw' | 'gzip')`, available in all major browsers (Chrome 80+ for gzip/deflate, `deflate-raw` Chrome 103+, Firefox 113, Safari 16.4) [27][28]. No library is needed. On the server, Node's `zlib` handles the same format.
- **Share codes / URLs:**
  - Small builds (< ~2 KB compressed): `https://…/#b=<base64url(deflate-raw(binary))>`. Using the fragment keeps it off server logs. Practical cap ~8 KB of URL.
  - Larger builds: upload the blob, then share a short content hash ID (`/m/8c3f…`).
  - Prefix a version byte so old links stay readable.
- **A 2000s brick game's text save format as inspiration** [21][29]:
  - A plain-text, line-based format: a header line, a description line count + lines, a **64-line RGBA colour table**, an optional `Linecount N`, then one line per brick: `uiName" x y z angle isBaseplate colorIdx print colorFx shapeFx raycasting collision rendering`.
  - Extra `+-` lines attach owner / events / lights / emitters / items to the preceding brick.
  - Lessons: (1) a level-local palette keeps per-brick colour to one byte; (2) the open-ended `+-` extension lines let mods add data without breaking older loaders, so we mirror that with **TLV extension chunks** keyed by string tag; (3) a human-readable variant was a huge part of that game's sharing culture, so keep the JSON form first-class.

---

## 6. Character customization model (original designs)

The base figure follows the concept art: **chamfered octagonal-section** head, torso, upper/lower arms and legs, with **peg-and-socket joints** (octagonal peg on the torso shoulder, socket in the arm; hip peg). This is our own silhouette and must not be a classic toy figure: no C-shaped hands, no cylindrical head with a top stud, no trapezoid torso. It also differs from the reference sandbox game's box limbs.

```ts
interface Avatar {
  version: 1;
  head:      { shape: 'oct'|'octTall'|'octWide'|'gem'|'crate'; color: Rgb; face: FaceId };
  headwear?: { id: HeadwearId; colors: [Rgb, Rgb?] };   // helmet, visor helm, cap, hood, crown, tricorn-ish hat...
  torso:     { shape: 'std'|'armored'|'slim'; color: Rgb; print?: PrintId; emblem?: EmblemId; beltColor?: Rgb };
  shoulders?:{ id: ShoulderId; color: Rgb };            // pauldrons (concept 2)
  arms:      { left: Rgb; right: Rgb; hands: Rgb; gauntlets?: GearId };
  legs:      { left: Rgb; right: Rgb; hips: Rgb; boots?: GearId };
  back?:     { id: BackId };                            // cape, jetpack, quiver
  tool?:     ToolId;                                    // equipped item for combat mode
}
```

- **Faces:** decal textures on the front octagon flat. Start with roughly 12 originals (smile, grin, determined, visor-eyes, cyclops-lens, robot grille, skull-ish "bone" face, freckles, beard, etc.). Generic, inspired-by archetypes are fine; reproducing specific printed toy-figure faces is not.
- **Headwear:** generated as an octagonal shell over the head (offset mesh) plus attachments, so one template fits all head shapes. Archetypes from the reference *categories* (knight helm with visor, space helmet with tinted visor, pirate tricorn-style hat, crown, hood). Every model is new and designed around the octagon.
- **Torso prints:** decal on the front/back flat with 3 tint channels (R/G/B mask → user colours), so one print serves many colour schemes. Themes: knight crest, space emblem, pirate sash, police/fire uniforms, robe. Use an original **octagonal emblem** like the concept's chest recess.
- **Tools/weapons (combat):** sword, cutlass-like sabre, hammer, wrench, energy blade (glow FX + additive), blaster, rocket launcher. Low-poly, octagonal cross-sections, bright single colours with optional glow.
- **Joints:** peg/socket pairs define the skeleton pivots (neck, shoulders, hips, optional wrists). Animations are rigid-body rotations of whole parts (no skinning), like the 2008 reference sandbox game. The renderer is the same Gouraud pipeline with specular on, so figures get the glossy plastic sheen.
- Unlocks/cosmetics are data-driven (`avatar-parts.json`), and parts reuse brick palette colours so avatars match builds.

---

## 7. Period-feel UI

- **Style:** 2004-2008 skeuomorphic.
  - Glossy "aqua/Vista-lite" buttons: vertical gradient, 1 px inner highlight, 1 px dark border, 3-4 px radius.
  - Bevelled grey panels with chunky toolbar icons (32x32, drawn as little 3D plastic objects lit from upper-left).
  - Brick palette as a grid of rendered brick thumbnails: render them **with our own engine** into an atlas at build time, so they always match the in-game look.
  - Colour picker as a swatch grid like a spray-can palette.
  - Top menu bar (`Tools · Insert · Fullscreen · Help · Exit`, like the period reference) is a nice nod. Use our own labels.
- **Implementation:** plain DOM + CSS over the canvas (crisp text, accessibility, easy theming). Use CSS gradients and `box-shadow: inset` for the bevels. Avoid a canvas-GUI library.
- **Fonts (free licences, self-host, check each licence file before shipping):**
  - UI body in the Arial/Tahoma vein: **Liberation Sans** (SIL OFL, Arial-metric) [30] or **Noto Sans** (OFL) [31].
  - Playful headings: **Comic Neue** (OFL) [32] for the 2008 kid-web vibe, or **Fredoka** / **Lilita One** (OFL) [31] for chunky toy-box titles.
  - Period brick-game-style serif nameplates: **Tinos** (Apache 2.0, Times-metric) [31] or **Gentium Book** (OFL).
  - Pixel/HUD numbers (optional): **Silkscreen** (OFL) [31].
- **Sounds:** all original.
  - Record real plastic: clicks, snaps, rattles, a brick tumbling onto a table. Process them (pitch per brick size: bigger brick = lower click) and layer.
  - Generate retro blips for UI and combat with sfxr/jsfxr [33] (its output is ours to use).
  - Supplement with CC0 sources (e.g. Freesound CC0 filter, Kenney audio packs) [34][35], logged in `ASSETS.md` with licence.
  - Iconic cues to design: plant "click", break "crunch" + scatter rattle, paint "pssht", stretch "ratchet", weld "zap", jump "boing-ish", damage "plastic thud". No imitation of the reference game's "oof" or any of the brick game's sounds.
  - Use Web Audio with a small voice pool, pitch randomization ±5%, and distance attenuation matching the fog distance.

---

## Open questions / next steps

1. Prototype the Gouraud shader and three look presets on a 64x64 baseplate plus 1k random bricks. Compare against the reference screenshots side by side.
2. Build the octagonal stud texture vs geometry LOD and measure fps at 100k bricks on an Intel iGPU.
3. Decide the colour model: fixed 64-colour level palette (brick-game style) or free RGB (as the reference sandbox game did later). The recommendation is a palette for v1.
4. Joint/physics semantics of Weld / Hinge / Motor surfaces need their own physics research doc.

## Sources

1. three.js BatchedMesh docs: https://threejs.org/docs/pages/BatchedMesh.html
2. three.js manual, WebGPURenderer: https://threejs.org/manual/en/webgpurenderer
3. Remotion docs (WebGPURenderer fallback and experimental status): https://www.remotion.dev/docs/three-webgpu-canvas
4. three.js forum, "TSL and webgl2 vs webgpu": https://discourse.threejs.org/t/tsl-and-webgl2-vs-webgpu/87974
5. Microsoft, Mathematics of Lighting (Direct3D 9): https://learn.microsoft.com/en-us/windows/win32/direct3d9/mathematics-of-lighting
6. Microsoft, Attenuation and Spotlight Factor (D3D9): https://learn.microsoft.com/en-au/windows/win32/direct3d9/attenuation-and-spotlight-factor
7. Microsoft, Specular Lighting (D3D9): https://learn.microsoft.com/en-us/windows/win32/direct3d9/specular-lighting
8. Microsoft, Fog Formulas (D3D9): https://learn.microsoft.com/en-us/windows/win32/direct3d9/fog-formulas
9. Microsoft, Vertex Fog / Fog Parameters (D3D9): https://learn.microsoft.com/en-ie/Windows/Win32/direct3d9/vertex-fog , https://learn.microsoft.com/en-us/windows/win32/direct3d9/fog-parameters
10. Reference game developer forum, "Stencil Shadows Implementation" thread
11. OGRE manual, Stencil Shadows: https://www.ogre3d.org/docs/manual.old/manual_71.html
12. Wikipedia article on the Torque-based brick game
13. Reference game developer forum, thread on the characteristics of an accurate 2007-2009 game
14. io_scene_blb (Blender exporter for the brick game's .blb format, coverage/definition tokens): https://github.com/DemianWright/io_scene_blb
15. TCRF, the brick game's Beta 7 brick differences page (.blb stores geometry + coverage)
16. brickfact, toy-brick dimensions guidebook article
17. LUGNET FAQ, Build/dimensions: https://www.lugnet.com/~330/FAQ/Build/dimensions
18. A Tinkercad 2x4 toy-brick example (tube 6.51/4.8 mm), community-hosted
19. Reference game developer forum, Classic Building Guide (FormFactor heights 1.2 / 1 / 0.4)
20. three.js forum, BatchedMesh per-instance opacity: https://discourse.threejs.org/t/batchedmesh-set-per-instance-opacity/64170
21. bl_save crate source (reader for the brick game's .bls saves): https://docs.rs/crate/bl_save/latest/source/src/read.rs
22. Reference engine creator docs, SurfaceType enum
23. Reference game community wiki (Fandom), Surface page
24. RBXLegacy wiki, Brick Surface Types: https://rbxlegacy.wiki/index.php/Brick_Surface_Types
25. (Wand behaviour, via search) the brick game's community wiki
26. The brick game's community wiki, Duplicator page
27. MDN, CompressionStream() constructor: https://developer.mozilla.org/docs/Web/API/CompressionStream/CompressionStream
28. caniuse, CompressionStream deflate-raw: https://caniuse.com/mdn-api_compressionstream_compressionstream_deflate-raw
29. bls2brs (.bls → Brickadia save converter): https://github.com/brickadia/bls2brs
30. Liberation fonts: https://github.com/liberationfonts/liberation-fonts
31. Google Fonts (Noto Sans, Fredoka, Lilita One, Tinos, Silkscreen; licence shown per family): https://fonts.google.com/
32. Comic Neue: https://comicneue.com/
33. jsfxr: https://sfxr.me/
34. Freesound: https://freesound.org/
35. Kenney assets (CC0): https://kenney.nl/assets
