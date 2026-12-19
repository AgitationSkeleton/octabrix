# Octabrix: plan

Status: planning, 2026-12-11. Research lives in [docs/research/](research/):

| Doc | Covers |
|---|---|
| [combat-jk2-q3.md](research/combat-jk2-q3.md) | JK2 saber, blaster and rocket behaviour, Q3 railgun, paintball proposal, netcode port plan |
| [physics.md](research/physics.md) | Classic 2000s sandbox and brick-game physics, engine comparison, assembly/joint design |
| [rendering-bricks-editor.md](research/rendering-bricks-editor.md) | Stack, fixed-function lighting shaders, octagonal brick geometry, editor tools, level format, characters, UI |

## 1. Vision

A browser game for building with plastic bricks and fighting in what you build. It should feel like
classic toy bricks and the 2000s sandbox and brick games without copying any of them. The look is deliberately
mid-2000s: saturated plastic, per-vertex fixed-function lighting, glossy specular highlights, fog,
painted skyboxes, and gray menus in Comic Sans.

The signature is the **octagon**:
- Studs and inlets are octagonal.
- The character (concept: `../reference/concepts/octabrikkian*.png`) is a chamfered, octagonal-section
  figure with peg-and-socket joints.

Hard rules:
- **No** logins or economy. Behaviour comes from **special brick presets** and **tool/weapon
  presets**, and (since 1.1) from optional **level scripts** in Lua, run sandboxed: no web, no files,
  limits on time, memory, parts and messages (client/src/script/).
- **No borrowed code or assets.** Items are our own designs, loosely in the spirit
  of classic toy-figure accessories, and must not resemble any existing game's.
- The JK2 and Q3 sources are GPLv2. We reimplement their *behaviour and constants* and never copy their code.
- Hosts can remove players from their lobby. No accounts.

## 2. Game modes (world presets)

| Preset | Items | Notes |
|---|---|---|
| Build | Building tools only | Default sandbox, solo or collaborative |
| Combat (Brickbattle) | Sword, rocket launcher, blaster, paintball, railgun plus some building tools | Destructible builds, respawn |
| Swordfight | Sword / beam saber only | JK2-style duels and free-for-all |
| Rocket Arena | Rocket launcher only | Q3-style movement matters most here |
| No Items | None | Obby / hangout |

The host can switch the preset per room, and a level remembers its default preset.

## 3. Controls

- **Edit mode ↔ Play mode** toggle in single-player and in online rooms where you have edit rights.
  Edit mode is a free fly-cam using the tools. Play mode is the walking character.
- **Third person** by default, as in the period sandbox games.
- **Movement is classic-sandbox-style everywhere** (decided 2026-12-11): gravity 196.2 studs/s², walk 16,
  jump 50. This applies in first person too. The earlier idea of Quake 3 air control and
  strafe-jumping is dropped unless revisited.
- **With the sword or saber out, you control like a JK2 Jedi**: stances, swing direction from your
  movement keys, automatic blocking in a front cone, and jump attacks.

## 4. Building

### Units and geometry
- 1 world unit = 1 stud (8 mm). A brick is 1.2 tall, a plate 0.4.
- Octagonal studs are 4.8 mm across the flats. Octagonal tubes underneath are 6.51 mm across the flats
  and touch the four surrounding studs face-to-face. Details are in the rendering doc, §3.
- Studs are drawn as a texture by default. Real octagonal stud meshes appear only near the camera (LOD).
- The world is merged into 16×16-stud chunks, meshed in a Web Worker, with hidden faces dropped.

### Brick types
Brick, plate, slope, wheel and ball, all parametric, so the Stretcher tool can resize them.

### Tools (8)
1. **Placer**: brick, plate, slope, wheel or ball. A ghost preview snaps to the grid. R turns, T tips onto the side, Y flips.
   Keys nudge the brick, as in the Torque-based 2000s brick game.
2. **Mover**: drag-select and move; snap to 1 stud or 1 plate, or a fine 0.2 step.
3. **Deleter**.
4. **Painter**: palette colour plus opacity. Opacity creates a transparent pass, sorted per chunk.
5. **Stretcher**: resize handles; the number of studs scales with the size.
6. **Surface Painter**: per face, sets flat, weld, hinge or motor. Studs and inlets are implicit on
   top and bottom faces.
7. **Copier**: duplicate a selection or assembly.
8. **Lock/Unlock**: locked bricks can't be selected or edited; host and owner can override.

### Special brick presets (in place of scripting)
Lava, water, motor, hinge, conveyor belt, jump pad, teleporter (paired), spawn, door, floating
(anti-gravity), turret, vehicle seat (car / flying / aquatic), wheel.

Each preset is a brick type with a small property panel: speed, target, team, damage and so on. They
are all implemented natively, with no user code.

### Level format
- Binary brick records: type, size, grid position, 24-way rotation, palette index, opacity, 4 bits per
  face for surface type, flags such as locked/anchored, and preset properties.
- A per-level colour palette, with extension blocks that older loaders skip (an idea taken from
  a 2000s brick game's text save format).
- Compressed with the browser's `CompressionStream`. A JSON mirror exists for debugging.
- Saved locally as file download/upload and in IndexedDB. Shared through the cloud with a short code
  (§6). Small builds can also go in the URL fragment.

## 5. Physics: "like the old sandbox games"

The target is the springy, soft-jointed feel of the pre-2015 reference sandbox game (see physics.md §0).

- **Engine: Rapier** (`@dimforge/rapier3d-deterministic-compat`), the only one that is deterministic
  across machines out of the box. Runner-up: Jolt.
- **Assemblies:**
  - Bricks joined by stud/inlet, weld or glue are grouped with union-find into one compound rigid body.
  - Hinge and motor faces become revolute joints between those bodies. Motors are velocity motors.
  - Anchored bricks are static. Unanchored builds fall and topple.
  - Anchoring is set per brick with the Lock tool's Anchor mode (saved as the "loose" flag; bricks
    start anchored). The Lock tool's Lock mode is separate: it only stops players picking up or
    changing a brick in play mode.
  - **Weld rule:** a weld holds loose (unanchored) bricks to what they touch until something disturbs
    it: an explosion, or the brick it is welded to being destroyed or moved. When a brick's base is
    disturbed, everything still welded to it comes along as one piece.
- **Explosions** (rockets) follow the reference sandbox game's model: break every joint and weld within a share of the
  blast radius, push parts outward, then re-split the affected assemblies in a fixed order.
  Brickbattle-style builds come apart.
- Character: kinematic capsule controller (§3), not a ragdoll. Ragdoll on death is optional later.
- **Networking:**
  - The host simulates and sends snapshots; clients interpolate them.
  - The code is kept ready for lockstep: seeded random numbers, no `Math.sin`/`Math.cos` in the
    simulation, and integer grid placement.

## 6. Online: rooms, collaborative editing, sharing

Base: **ShareDoom's Cloudflare server** (`server/src/room.js`, `lobby.js`, `http.js`). It is the newest
and most hardened of the three: host migration, chunked snapshots for late joiners, reconnect tokens,
and rate limits.

- **Room codes:** 6 characters, with no 0/O/1/I/L. There is a lobby list for public rooms. Private
  rooms are reached by code only, with an optional password.
- **Transport:**
  - The Durable Object WebSocket relay stays as the default and the fallback.
  - WebRTC data channels are added for P2P, signalled over the same WebSocket. They are unreliable for
    entity state and reliable for edits.
  - TURN is needed for hard NATs (e.g. Cloudflare Calls TURN). This is new work; none of the three
    reference projects has WebRTC.
- **Authority:** the host runs the simulation and decides combat hits, with lag compensation for the
  railgun and for saber-on-body hits. Clients predict their own movement and projectiles.
- **Collaborative editing:**
  - Edits are numbered operations (place, move, delete, paint, stretch, surface, lock), validated by
    the host and broadcast to everyone.
  - Roles are host, builder and visitor; the host invites or promotes players.
  - Late joiners get a compressed world snapshot sent in pieces, then the pending operations.
  - The room autosaves to Durable Object storage, so an editing session survives the host leaving.
- **Level sharing:**
  - Levels are uploaded to R2, with metadata and an 8-character share code in D1.
  - There are no accounts. An anonymous author key in localStorage lets you update or delete your own
    uploads (taken from CrystAlien / World Builder).

## 7. Combat

Full detail and constants are in combat-jk2-q3.md. Summary:

| Weapon | Behaviour |
|---|---|
| Sword / beam saber | JK2 model: 3 stances (fast 35 dmg, medium 60, heavy ramping to 120). The blade is a 40-unit segment swept between frames, with finer substeps than JK2. Automatic front-cone blocking, bounces, deflects, knockaways, parry breaks, and bolt deflection while blocking. The sword is the plain-blade variant: same system, a different model and effects, and **no** bolt deflection. |
| Blaster | JK2 E-11: 2300 u/s bolt, 20 dmg; primary every 350 ms, alt every 150 ms with ±1.6° spread |
| Rocket launcher | JK2: 900 u/s, 100 direct + 100 splash over a 160-unit radius; homing alt-fire with a 750 ms lock. Breaks joints (§5). |
| Railgun | Q3: hitscan, 100 dmg, 1.5 s refire, passes through up to 4 targets, 400 ms core beam, "impressive" for two hits in a row |
| Paintball | *Proposal*: projectile with a gravity arc, low damage or a tag mode, splat decals that tint bricks and players |

- Knockback is roughly 5 u/s per point of damage, capped at 200 damage, as in JK2.
- First version leaves out: saber locks, dismemberment, guided saber throw and flip attacks.
- All weapon models are original designs that echo classic toy-figure accessories (cutlass, blaster, saber hilt,
  launcher). They are made procedurally or by hand, never copied.

## 8. Rendering and look

- **Stack:** three.js on WebGL2, TypeScript, Vite. Custom `ShaderMaterial`s; three.js's PBR materials
  are not used.
- **Lighting:** D3D9 fixed-function lighting in the shaders. Per-vertex Gouraud, up to 8 lights,
  global + material ambient/diffuse/specular/emissive. Specular is added *after* the texture, so
  highlights stay white. Linear/exp/exp2 fog. Equations and pseudo-code are in rendering doc §2.
- **Look presets:** "Classic'08" (default), "Torque'05" and "v21" (hard sun shadow).
- **Shadows:** blob shadows by default; an optional hard sun shadow.
- **Post-processing:** 4× MSAA; optional faint bloom, 16-bit dithering and a low-resolution mode.
- **Character:**
  - The chamfered octagonal figure from the concept art, with peg-and-socket joints.
  - Customization: head shape, face decal, headwear, torso print, arm/leg/torso colours, and an
    accessory.
  - All original designs, built on the reference *categories* (knights, pirates, space, forest folk,
    city).
- **UI:** gray 2000s menus, a glossy toolbar and brick palette.
  - Font stack: `"Comic Sans MS"` (present on Windows), with **Comic Neue** (OFL) bundled as a fallback.
    Comic Sans itself is not ours to ship.
  - Sounds are original plastic-clack recordings, sfxr-style blips and CC0 packs.

## 9. Skyboxes: "Sky Lab"

- **Bryce can't be driven automatically:** no scripting, no CLI and no documented scene format
  (skyboxes-bryce.md).
- **No maintained open-source Bryce/Terragen clone exists.** Picogen has been dead since 2010;
  Spacescape (MIT) makes space skies only.

So we build our own Bryce-*style* generator, **Sky Lab**, in `tools/skylab/`:
- A shader page with Bryce-Sky-Lab-like sliders:
  - gradient sky, sun or moon with halo and rings
  - puffy cloud layer plus thin wispy clouds
  - horizon haze, distant fractal mountain outlines
  - reflective water plane, stars, optional rainbow
- Presets are JSON files. A batch mode runs in headless Chrome and renders all six cube faces
  (512–1024 px JPG) for every preset. No GUI input, so the desktop is never touched.
- Output is labelled as made by Sky Lab, **not** by Bryce. Hand-made Bryce skies (Bryce 7.1 Pro, ≈$22), those can sit alongside, using the 6-frame cube-face camera trick at a 112.5° field
  of view (skyboxes-bryce.md §3).
- **Status (2026-12-13):** built as `tools/skygen/`, a headless Blender generator (procedural world
  shaders and meshes, Cycles) instead of a browser shader page; presets are Python dictionaries.
  18 skies ship in three families; see [research/skies.md](research/skies.md).

## 10. Repository layout (proposed)

```
client/          three.js game (Vite + TS)
  src/render/    fixed-function shaders, chunk mesher (worker), sky, character
  src/world/     brick model, grid, level format, special brick presets
  src/edit/      the 8 tools, fly-cam, selection, ops
  src/play/      Q3/JK2 movement, weapons, combat
  src/physics/   Rapier wrapper, assemblies, joints, explosions
  src/net/       WebSocket/WebRTC transport, snapshots, op log, lag compensation
  src/ui/        menus, toolbar, palette, character editor
server/          Cloudflare Worker + Durable Objects (based on ShareDoom), R2/D1 level sharing
tools/skylab/    skybox generator + batch renderer
docs/            plan, research, handoff
```

## 11. Milestones

1. **M0 Skeleton:** Vite+TS+three.js. Fixed-function shader and fog. One octagonal-stud brick with LOD.
   Fly-cam. Static test world.
2. **M1 Single-player builder:** all 5 brick types, Placer/Mover/Deleter/Painter/Stretcher/Copier/Lock,
   chunk mesher, save/load locally, undo/redo.
3. **M2 Play mode:** character (concept figure) with a kinematic controller. Classic-sandbox and Q3-like
   movement profiles. Edit↔play toggle. Spawn bricks.
4. **M3 Physics:** Rapier, assemblies via union-find, Surface Painter (weld/hinge/motor), anchoring,
   special presets part 1 (motor, hinge, wheel, conveyor, jump pad, lava, floating).
5. **M4 Sky Lab:** generator plus the first batch of ~10 skyboxes.
6. **M5 Online:** server fork from ShareDoom, rooms, codes, lobby list, WebSocket relay first, then
   WebRTC. Collaborative editing op log, roles, snapshots for late joiners, autosave.
7. **M6 Combat:** blaster, rocket (with joint breaking), railgun, paintball, then the saber system.
   Host-authoritative with lag compensation. Brickbattle / Swordfight / Rocket Arena presets.
8. **M7 Presets part 2 and vehicles:** water, teleporter, door, turret, vehicle seats (car / flying /
   aquatic).
9. **M8 Sharing and polish:** R2/D1 share codes, character customizer, sounds, menus, look presets.

## 12. Decisions (2026-12-11)

1. Movement and gravity: classic-sandbox-style everywhere.
2. The plain sword does **not** deflect blaster bolts; only the beam saber does.
3. Skyboxes: Sky Lab only for now.
4. Hosting: a new Cloudflare Worker on the existing account, with R2 + D1.
5. Player cap per room: 16.

## 13. Music

The direction is original tracker music in the late-90s/early-2000s demoscene style that the early sandbox games
drew on (The Great Strategy, Winds of Fjords). The brief and its limits are in
`../reference/tracker-music/Octabrix_Music_References.md`.

- `tools/trackergen/` analyses the reference modules for **aggregate style statistics only**.
- It composes original seeded `.xm` modules with self-synthesized instruments.
- A similarity guard rejects anything too close to the references.
- In game, modules play through libopenmpt (WASM).
- Write-up: [research/tracker-music.md](research/tracker-music.md).
