# Octabrix physics research

Status: research notes, 2026-12-11. Every claim below is labelled:
- **[V]** verified against a primary source (official engine API docs, developer forum posts or a cited article; non-branded links are given inline),
- **[R]** recalled from the classic-era community / memory, not re-verified (treat as plausible, test against old builds or footage before relying on it),
- **[I]** inferred / design opinion.

---

## 0. What is "implicit3d"?

The brief says "Physics should resemble the implicit3d." I could not verify any game engine, physics engine, or component of the reference sandbox game with that name.

Searches run (Dec 2026): "implicit3d" together with the reference game's name, its early engine, `"implicit 3D" OR "implicit3d" physics engine game`, `Implicit3D github`, and the reference game's solver history. Nothing links the name to the reference sandbox game, the Torque-based brick game, Knowledge Revolution, or brick games.

Candidates I found, with evidence:

| Candidate | Evidence | Fit |
|---|---|---|
| hmeyer/implicit3d, a Rust library for implicit-surface (SDF) geometry with rounded CSG | [V] https://github.com/hmeyer/implicit3d | Geometry modelling, not rigid-body physics. Poor fit. |
| Implicit3DUnderstanding (CVPR 2021 scene reconstruction), lwneal/implicit3d (6D pose ML) | [V] https://github.com/chengzhag/Implicit3DUnderstanding, https://github.com/lwneal/implicit3d | Machine learning. No fit. |
| An internal name of the reference game's early physics engine | Not found. The founders' history is verified: they built *Interactive Physics* at Knowledge Revolution, and the game was prototyped under an earlier name around 2003-04 ([V] a 2019 TechCrunch profile and the founder's Wikipedia page). No source names an "implicit" engine. | Unverified. Plausible as the user's private shorthand, but don't present it as fact. |
| "Implicit" as a description of the classic solver (implicit integration of springs) | The reference game's pre-2015 solver was a **spring (penalty) solver** ([V] the developer's 2020 newsroom post on its advanced physics solver: "analytical methods ... as opposed to penalty methods that were used before"; the legacy solver is called "spring solver" in the developer-forum deprecation notice). I found **no** source saying it used implicit integration. The only "implicit time integration" mention is a 2025 patent by the same company for a newer primal solver ([V] https://patents.google.com/patent/US12412328). | Speculative. |

**Working assumption [I]:** the user means "physics like the classic (2006-2010) reference sandbox game, i.e. the legacy spring-solver era". Everything below targets that feel. **Ask the user what "implicit3d" refers to.** If it's a specific engine, demo or build, section 2 may change.

---

## 1. Reference behaviour

### 1.1 The classic reference sandbox game (2006-2010)

**Engine history**
- [V] The legacy solver was a spring/penalty solver. PGS (Projected Gauss-Seidel) arrived as an option in mid-2015, became the default for new places in 2016, and was forced on all games on 2019-03-04. Sources: the 2020 newsroom post (above) and the developer-forum announcement of the March 2019 PGS migration.
- [V] Developers described PGS as "too stiff" next to the old spring solver (devforum threads above). So the classic feel is **soft, slightly springy contacts and joints**: towers wobble, stacks jitter, and collisions are a bit squishy.
- [V] Kevin He (the game's physics lead), *Scaling a Physics Engine to Millions of Players*, Game Developer, 2012-07-12, https://gamedeveloper.com/programming/scaling-a-physics-engine-to-millions-of-players:
  - Parts that don't move relative to each other are grouped into **assemblies** and simulated as one rigid body ("welded ships are simulated as a single rigid body").
  - Anchored structures are compressed into static "featherweight" parts.
  - Assemblies are formed, split and merged at runtime as joints are added or removed. Clients and server must build them in the same order.
  - Physics is distributed. Each player simulates a dynamic region of bodies near them and is the authority there. The other side blends remote updates (position, velocity, timestamp).
  - Example rates: 30 Hz physics step, 15 Hz network updates.
  - Glued parts break "with enough separation force". Characters come apart when their joints break.

**Units and constants**
- [V] Gravity: `Workspace.Gravity` defaults to **196.2 studs/s²** (official API reference, `Workspace` class). That is 9.81 m/s² × 20, which implies 1 stud = 5 cm. [I]
- [V] Humanoid: WalkSpeed **16** studs/s, JumpPower **50** (range 0-1000), JumpHeight 7.2 studs, MaxSlopeAngle 89° (official API reference, `Humanoid` class).
  - Check [I]: v = 50 studs/s against g = 196.2 gives an apex of 50² / (2 × 196.2) ≈ 6.37 studs.
- [V] Humanoids die when the Neck joint breaks (`RequiresNeck`, default true). Explosions kill by breaking the neck joint (Explosion.md, below). This is how classic "explode = fall to pieces" deaths worked.

**Surfaces to joints** ([V] `Workspace:MakeJoints` in the official API reference):

| Surface on A | Surface on B | Joint created |
|---|---|---|
| Smooth | anything | none |
| Glue | (touching) | **Glue** joint, breakable by force ([V] "Glue is a type of joint that can break when enough force is applied", API reference `Glue` class; per-face strengths F0-F3) |
| Weld | anything except Unjoinable | **Weld** (rigid) |
| Studs / Inlet / Universal | another of Studs / Inlet / Universal | **Snap** (rigid, "functions the same as a Weld", API reference `Snap` class) |
| Hinge | (touching) | **Rotate** (free hinge) |
| Motor | (touching) | **RotateV** (velocity motor). Newer `JoinToOutsiders` docs say RotateP. |

Other details:
- [V] SurfaceType enum: Smooth 0, Glue 1, Weld 2, Studs 3, Inlet 4, Universal 5, Hinge 6, Motor 7, SteppingMotor 8, SmoothNoOutlines 10.
- [V] Joints only form between **planar touching surfaces**. A joint needs face contact, not just overlapping bounding boxes.
- [R] Studs-on-Studs (stud facing stud) made **no** joint, so you had to put Inlet under Studs. Classic bricks in the reference game had Studs on top and Inlet on the bottom by default.
- [R] Motor speed came from per-surface `ParamA` / `ParamB` and `SurfaceInput` (NoInput / Constant / Sin). Constant spun at ParamB rad/frame. Sin oscillated as ParamA·sin(ParamB·t). [V] that `*SurfaceInput` exists and `NoInput` "stops the motor altogether" (BasePart.md).
- [V] Explicit `Motor` joint: `DesiredAngle` in radians, and **MaxVelocity in radians per physics frame (1/60 s)**. The motor steps toward DesiredAngle at up to MaxVelocity per frame (API reference `Motor` class).

**"Build it, press Play, it falls apart"** ([R], consistent with [V] docs):
- In Studio edit mode nothing simulated. Joints were (re)made by `MakeJoints` when you dropped or moved a part with the build tools, or at game start.
- Bricks resting with face-to-face Studs/Inlet contact became one rigid assembly.
- Bricks without proper contact stayed free. Examples: Smooth faces, slightly misaligned, side-by-side with Smooth sides, or touching only along an edge.
- At Play, each assembly fell or toppled on its own. Smooth-sided walls stacked only vertically held together through the Studs/Inlet chain, so a whole column moved as one. Side neighbours weren't connected, so walls split into columns when hit.
- [V] Classic towers ("Doomspire") kept the bottom anchored and every neighbour welded/snapped, so the whole tower was one assembly rooted on the anchored base. Default explosions break welds, so a rocket cut out a chunk that fell (developer-forum thread on how the Doomspire physics work).

**Anchored and Locked**
- [V] `Anchored`: the part "will never change position due to gravity". An anchored part becomes the assembly root and everything welded to it is implicitly anchored. Two anchored parts in one assembly split it (official docs, "Assemblies").
- [V] `Locked`: blocks selection in Studio. It's an editing guard, not a physics flag (BasePart.md).
- [R] In-game classic build tools (HopperBin Grab/Clone/Hammer/Delete) also ignored Locked parts. That made Locked the "players can't edit this" flag on maps, while Anchored was "doesn't move". The two are independent.

**Explosions** ([V] API reference `Explosion` class):
- Applies force to BaseParts inside `BlastRadius` (0-100 studs). Partially-inside parts count.
- Breaks JointInstances and WeldConstraints, but **not** Constraints (hinge/rope constraint objects).
- **Joint breaking is geometric, not force-based.** Every joint within `DestroyJointRadiusPercent × BlastRadius` is destroyed. "BlastPressure ... does not determine the degree to which joints are broken." Outside that inner radius, parts only get the push.
- The push does **not** fall off with distance in the current docs.
- [V] Current defaults per the API mirror: BlastPressure 500000, BlastRadius 4, DestroyJointRadiusPercent 1, ExplosionType Craters (a community API mirror). The mirror records these as set in v553 (2022). Classic-era defaults may differ: unverified.
- [R] Classic rocket launcher (2007-2010 Brickbattle): explosion BlastRadius ≈ 4 with high pressure. Bricks inside lost all joints and were flung outward. Characters inside died (neck joint broken).

**Materials, friction, elasticity**
- [V] Today, friction/elasticity/density come from `Material` or `CustomPhysicalProperties`. The old per-part `Friction` / `Elasticity` properties are deprecated (BasePart.md).
- [R] Classic parts had per-part Friction (~0.3) and Elasticity (~0.5) defaults, and only cosmetic materials (Plastic, Wood, Slate, Concrete, CorrodedMetal, DiamondPlate, Foil, Grass, Ice). Ice felt slippery. Bricks bounced noticeably: classic bricks were "bouncy plastic".
- [V] Water buoyancy exists in the modern engine (density vs terrain water), but terrain water came later [R]. Classic-era physics was effectively **buoyancy-free**.

**Sleeping**
- [R] Resting assemblies went to sleep. Thrown bricks would sometimes freeze mid-wobble when they slept too early, and wake on touch.
- Not verified from docs. Every modern engine below has sleeping anyway.

### 1.2 The Torque-based 2000s brick game (Torque Game Engine)

- [V] Bricks are static. A shot or explosion with enough force can **fake-kill** a brick: it flies off under physics for a while, then resets.
  - Fake-killed bricks don't affect players or damage structures that aren't fake-killed too.
  - Brick physics arrived in v11 (community wiki "Physics" page via search summary; page itself returned 402).
  - The event system has a `fakeKillBrick` output with a fly direction in bricks/s and a duration (the game's official forum).
- [I] The brick game's structure model: bricks are never mutually jointed. A build is a static scene. Destruction is cosmetic and temporary: the brick turns into a debris rigid body, then respawns in place. Only vehicles and players are truly dynamic. This is far cheaper than the reference sandbox game's approach and fully deterministic for the static world, but you can't build working machines out of plain bricks.

**Design consequence [I]:** Octabrix should have classic-sandbox-style assemblies, joints, motors and breakable structures as the core. A brick-game-style "fake-kill debris that respawns" can be a **server/world option** for minigames, e.g. a non-destructive deathmatch where maps self-heal.

---

## 2. Physics engine choice

npm data pulled from registry.npmjs.org on 2026-12-11 [V]. "Unpacked" is the whole npm package, not what ships to the browser.

| | Rapier (`@dimforge/rapier3d-compat` / `-deterministic-compat`) | Jolt (`jolt-physics`, JoltPhysics.js) | Havok (`@babylonjs/havok`) | ammo.js (Bullet) | cannon-es | Box3D (`box3d-wasm`) |
|---|---|---|---|---|---|---|
| Latest | 0.21.0, 2026-09-25 | 1.1.2, 2026-11-21 | 1.3.14, 2026-07-29 | npm 0.0.10 (2016). Real builds come from GitHub/vendored copies | 0.20.0, 2022-08-12 | 0.2.0, 2026-07-02 (community wrapper) |
| License | Apache-2.0 | MIT | MIT ([V] Babylon docs: "free to use, under the MIT license") | zlib | MIT | MIT |
| Maintained by engine author | yes ([V] PlayCanvas comparison) | yes ([V]) | Babylon/Havok | no (stale) | no ([V] no release since 2022) | upstream yes (alpha, [V]). Wrapper is third-party. |
| Cross-machine determinism | **Yes, out of the box** with the `-deterministic` build ([V] https://rapier.rs/docs/user_guides/javascript/determinism: identical snapshot MD5 across browsers/OS/CPUs, given the same insertion order and deterministic inputs) | Only if you **compile it yourself** with `CROSS_PLATFORM_DETERMINISTIC`. Prebuilt npm packages don't set it ([V] PlayCanvas page). Upstream WASM determinism listed as new/unreleased in Jolt notes. | Not advertised [I] | No [I] | JS floats in practice, but untested and slow [I] | Designed for it ([V] press), but alpha |
| Compound colliders | yes (many colliders on one rigid body) | yes (StaticCompound / MutableCompound shapes) | yes | yes | yes | yes |
| Fixed + revolute joints with motors | yes: `configureMotorVelocity/Position`, `setLimits` ([V] impulse_joint.ts 0.19.3) | yes: Fixed, Hinge with `SetMotorState`, `SetTargetAngularVelocity` ([V] JoltJS.idl) | yes | yes | yes (basic) | yes |
| Read joint force (for breakable joints) | **Not exposed in JS** ([V] no impulse accessor in impulse_joint.ts 0.19.3. The Rust guide says fixed joints exist precisely so you can read their force). Workaround: contact-force events, or estimate from relative velocity. | **Yes**: `GetTotalLambdaPosition/Rotation` on Fixed, Hinge etc. ([V] JoltJS.idl lines ~1374-1445) | Not easily ([V] forum thread on querying constraint "strain") | yes (applied impulse on btTypedConstraint, `setBreakingImpulseThreshold`) | partial | unknown |
| Snapshot / rollback | `world.takeSnapshot()` / restore ([V]) | via state recorder (native). JS exposure unverified. | no | no | manual | recording/replay ([V] press) |
| Threads | single-threaded WASM (SIMD build exists) | multithreaded WASM build available ([V] README) | single | single | JS | SIMD + optional threads ([V]) |

**Recommendation [I]: Rapier, deterministic-compat build.**

1. Cross-machine determinism is guaranteed and documented out of the box. That keeps lockstep and rollback options open for P2P, and gives cheap desync detection (hash snapshots).
2. Compound colliders on one rigid body match the "assembly = one body" design (section 3), so we barely need joints.
3. Snapshots make host migration and late join trivial: send the snapshot bytes.
4. Apache-2.0, actively maintained, first-class JS/TS API, wide three.js use.

**Its gap:** no joint-force readout in JS.
- We mostly don't need one. Welds are not physics joints in our design (they're compound shapes), and breaking is driven by explosions and an impact heuristic (section 3.4).
- If force-based breaking of *hinge/motor* joints becomes important, compute it ourselves: the impulse needed to cancel relative velocity at the anchor, from body masses and velocities, after each step.

**Runner-up: Jolt.** Better large-scene performance and multithreading, and it exposes constraint lambdas, which makes breakable joints trivial. But cross-platform determinism means maintaining our own Emscripten build with `CROSS_PLATFORM_DETERMINISTIC` (and multithreaded WASM needs COOP/COEP headers). Switch to Jolt if:
- (a) we choose host-authoritative snapshots over lockstep (determinism stops mattering), and
- (b) profiling shows Rapier can't handle our dynamic body counts.

**Rejected:**
- cannon-es: unmaintained since 2022, slow.
- ammo.js: stale, heavy, not deterministic.
- Havok: no determinism story, awkward constraint introspection, tied to Babylon packaging.
- Box3D: very promising (MIT, deterministic-by-design, Catto), but alpha with only a community WASM wrapper as of Dec 2026. Re-evaluate in 2027.

**Keep the engine behind an interface** (`PhysicsWorld` with `addAssembly`, `addHinge`, `step`, `snapshot`, `raycast`) so swapping to Jolt or Box3D later is a contained change.

### Scale expectations [I]
- Thousands of bricks: anchored/static bricks merge into a few **static compound bodies** (one per anchored assembly, or per spatial chunk). Broadphase cost stays low.
- Never create one Rapier body per brick for static geometry.
- Dozens of dynamic assemblies with tens of colliders each are well within Rapier's range on desktop. The number to profile is total *contacts*, not bricks.
- Collider shape: use a cuboid per brick and ignore studs for collision (the reference game did too [R]). Studs are visual only.

---

## 3. Octabrix design

### 3.1 Units
- [I] Copy the reference game for feel: 1 stud = grid unit, gravity 196.2 studs/s², walk speed 16, jump velocity 50.
- Rapier doesn't care about units as long as masses and sizes are sane. Pick brick density so a 2×4×1.2 brick is ~1 mass unit.
- Fixed step **60 Hz**, matching the reference engine's 1/60 s physics frame ([V] Motor docs). Run several substeps (or Rapier's `numSolverIterations`) if motors jitter.
- Interpolate rendering between steps.

### 3.2 Surface types to connections

Each brick face has a surface type: `flat | studs | inlet | weld | hinge | motor`. Plus `glue` if we want force-breakable bonds. When two faces are **coplanar, opposite-facing and overlapping in area** (test on the integer grid, with a tolerance), create a connection edge.

| Face A | Face B | Connection | Physics realisation |
|---|---|---|---|
| studs | inlet | `rigid` (snap) | merged into the same compound body |
| studs/inlet | weld, or weld | anything | `rigid` (weld) | same |
| flat | flat, or studs | studs, or inlet | inlet | none | separate bodies, contact only |
| glue | anything | `rigid`, breakable by impact | same compound, flagged breakable |
| hinge | anything | `hinge` | Rapier revolute joint between two *assemblies*. Axis = face normal, anchor = centre of the overlap area. Free, no motor. |
| motor | anything | `motor` | revolute joint + `configureMotorVelocity(targetVel, factor)`. Speed set per face (analogue of the reference engine's ParamB). Expose a max torque via the motor factor. |

The classic reference game explicitly made Studs-on-Studs non-joining [R], so keep that.

**Anchor and axis rules [I]**
- Hinge/motor connections only form when exactly one face is hinge/motor. If both are, pick one and ignore the other.
- Disable collision between the two jointed assemblies (`setContactsEnabled(false)`) to stop hinge jitter.
- **Motor control:** constant velocity (rad/s), optionally sine. If the authentic period units matter, convert ParamB "rad/frame" ×60 to rad/s.

### 3.3 Assembly building (union-find)

This is the core trick. It matches what the reference engine does internally ([V] He 2012; [V] modern assemblies doc).

1. Nodes = bricks. Union every pair connected by a `rigid` edge (snap, weld, glue). Hinge/motor edges are **not** unioned.
2. Each resulting set = **assembly** = one Rapier rigid body, with one cuboid collider per brick.
   - Mass and inertia are computed by Rapier from the collider densities.
   - Body origin = the root brick (largest brick, or anchored brick: same priority as the reference engine [V]).
3. Hinge/motor edges become revolute joints **between assemblies**. Joint count = number of hinge/motor faces, not bricks.
4. If any brick in a set is `anchored`, the whole assembly is a **fixed** (static) body.
   - [I] Unlike the reference engine, we don't split on two anchored parts. A rigid set with any anchored member is simply static.
5. Static assemblies may be further merged per spatial chunk into big static compounds for broadphase efficiency. Rebuild a chunk only when it's edited or damaged.

**Incremental updates**
- Union-find doesn't support delete. When a connection is removed, by an edit or a blast, re-flood-fill (BFS over rigid edges) only the **affected assembly**.
- Each resulting component becomes a new body. Copy the old body's linear/angular velocity, adding ω × r for each fragment's offset, so pieces keep their momentum.
- Determinism: process fragments in a canonical order, sorted by lowest brick ID, and insert bodies/colliders/joints in that order. Rapier's guarantee depends on identical insertion order ([V]). The reference engine also needed clients and server to form assemblies in the same order ([V] He 2012).

**Play-mode transition** ("press play and it falls apart")
- Edit mode: no simulation. All bricks render from their saved transforms.
- On Play (or when a build is placed in a live server), compute connections → assemblies → bodies.
- Unanchored assemblies with no support fall. Builds that look connected but rely on flat/flat contact separate. That's the authentic classic behaviour.

**Sleep:** use Rapier's sleeping. Assemblies at rest cost almost nothing, which matters with many settled debris piles.

### 3.4 Breaking: explosions and impacts

**Explosion model (faithful to the reference engine) [V] semantics, [I] numbers**
- `radius` R (rocket default ≈ 4 studs, the reference engine's default [V]).
- `jointRadius` = `destroyJointRadiusPercent × R` (default 1.0).
- `pressure` P.

Algorithm:
1. Query bricks whose AABB intersects the sphere of radius R. Partial overlap counts ([V] reference-engine semantics).
2. For each brick within `jointRadius`: delete **all** its rigid connections and its hinge/motor joints.
   - Option [I]: each connection breaks with probability proportional to proximity, which makes ragged holes instead of perfect spheres. Off by default for faithfulness.
   - Re-split the affected assemblies (3.3).
   - Anchored bricks hit by a blast also become **unanchored**? Classic reference game: no, anchored stays anchored [R]. Make it a per-world setting, `blastUnanchors`, default off.
3. For each dynamic body with a brick inside R: apply an impulse along (bodyCentre − blastCentre) normalised.
   - Magnitude ∝ P × brick count in range (≈ exposed area), clamped. The reference engine doesn't fall off with distance [V]. Add an optional linear falloff toggle.
   - Add a small random torque for tumble. It must come from a deterministic seeded RNG, never `Math.random` or `Math.sin` on lockstep paths ([V] Rapier caveat).
4. Characters in R: break the neck (classic death, [V]).
5. Rockets also push the shooter. Rocket-jumping was a classic Brickbattle thing [R].

**Impact breaking (glue) [I]**
- Classic glue broke under separation force ([V] He 2012, Glue docs). Rapier JS gives no joint force, but glue bonds sit inside one compound body. Approximate it:
  - Turn on contact-force events on glue-bearing assemblies (`setContactForceEventThreshold`).
  - When a contact force above threshold T hits brick b, break b's glue connections within k grid units and re-split.
- Alternative: break when |Δv| of the assembly in one step exceeds a threshold (crash detection).
- Both are deterministic given deterministic events.

**Debris policy [I]**
- Fragments get a despawn timer (world setting) or a cap on live debris bodies.
- Brick-game-style option: fragment → debris for N seconds → respawn the brick at its original transform (`fakeKill` mode).

### 3.5 Anchored vs Locked

| Flag | Meaning | Physics | Tools |
|---|---|---|---|
| `anchored` | Brick never moves due to physics. Its rigid assembly is static. | fixed body | editable |
| `locked` | Brick can't be selected, dragged, deleted or painted by build tools (except owner/admin) | no effect | blocked |

Both are independent, as in the reference engine ([V] Locked = selection guard, Anchored = physics). Typical map baseplate: anchored + locked. Typical player creation: neither, or anchored base only.

### 3.6 Networking (P2P)

Two viable models:

**A. Host-authoritative simulation + snapshot interpolation. Recommended for v1 [I]**
- One peer (the host) runs physics. Others send inputs, receive compressed state for awake bodies at 20-30 Hz, and render ~100 ms in the past with interpolation.
  - Per-body state: position quantised to 1/512 stud, smallest-three quaternion, plus a sleep bit.
- Local player: client-side prediction of the own character controller, reconciled against host state.
- Structural events (connection broken, assembly split with new body IDs, brick placed) are sent as **reliable ordered events**. Clients rebuild assemblies with the same canonical algorithm, so only motion needs streaming.
- Pros: works with any engine and any float behaviour. Tolerates joins, leaves and lag. Scales to chaos (hundreds of debris bodies; send only awake ones, prioritised by distance).
- Cons: the host's upload is the bottleneck. Host migration needs a full-state transfer (Rapier snapshot bytes plus game state).
- The reference engine's own model is a refinement of this: distributed authority, where each client owns physics near it ([V] He 2012). Optional later step [I]: give each player authority over the assemblies they're driving or touching, to hide latency for vehicles.

**B. Deterministic lockstep (or rollback). Possible because Rapier-deterministic exists**
- All peers simulate. Only inputs are exchanged. Tiny bandwidth and perfect consistency for huge destruction scenes.
- Requirements:
  - Every input to physics must be bit-identical: fixed-point or integer grid coordinates for placement.
  - No `Math.sin/cos/random` on the sim path: use deterministic LUT/polynomial trig and a seeded PRNG.
  - Identical insertion order, identical engine version on all peers (pin the npm version exactly).
  - Character controller inside the deterministic sim.
- Desync detection: hash `world.takeSnapshot()` every N ticks ([V] Rapier docs); on mismatch, resync from the host snapshot.
- Cons:
  - Input delay equals the slowest peer's RTT (or rollback cost: re-simulating several frames of a busy Rapier world per incoming late input can be expensive).
  - One slow machine slows everyone. Late join needs a snapshot anyway.

**Recommendation [I]:** build A first, but keep the simulation lockstep-ready from day one: deterministic build, canonical ordering, seeded RNG, no transcendental functions in sim code, integer grid placement. That's cheap discipline, and it keeps the option to move small sessions (2-4 players, e.g. LAN/WebRTC duels) to lockstep later. It also gives free desync diagnostics and replay recording (record inputs plus initial snapshot).

### 3.7 What was built (play-mode physics, client/src/physics/)

- **Engine:** `@dimforge/rapier3d-deterministic-compat` 0.21.0, loaded on demand when play starts
  (it is a 4 MB chunk; it starts loading in the background 1.5 s after the page opens). Fixed 60 Hz
  steps with an accumulator (at most 4 per frame), poses interpolated for rendering, seeded random
  numbers, bodies created in lowest-brick-id order.
- **connect.ts:** the connection rules of 3.2 on the grid (studs+inlet / universal / weld = rigid,
  hinge / motor = revolute; wheels and balls never snap by studs; walk-through bricks never connect).
  It uses `footprint`, `PLATE_HEIGHT` and the brick box helpers only, so the finer grid later
  changes nothing here.
- **physics.ts:**
  - Every solid grid brick gets a static collider on one fixed body.
  - Loose bricks are grouped by BFS over rigid edges. A group with a rigid edge to an anchored brick
    is held and stays in the grid (the weld rule). Any other group leaves the grid and becomes one
    dynamic body with a collider per brick, drawn as its own mesh.
  - Hinge and motor edges become revolute joints with contacts off; motors are velocity motors.
  - Edits during play come in through `EditSession.observers`. Removing a brick re-checks the loose
    bricks around it, so whatever was welded only to it falls as one piece. A loose unsupported
    brick placed during play drops.
  - **Explosions:** loose grid bricks within 0.7 R, and small anchored bricks within 0.3 R, are
    knocked out as single bodies. Moving bodies lose every connection of their bricks within
    0.7 R and re-split, keeping momentum (v + w x r). Everything in R is pushed outward with a
    seeded tumble. Knocked-out grid bricks come back after the level/host setting `brickRegen`
    (net/settings.ts, the same one the old debris used; 0 = not while playing).
  - **Water** buoys bodies per brick by submerged share, with water drag.
  - **Characters** keep their kinematic grid controller. Moving bodies block it (box overlap
    query), carry it when it stands on them, push it when they hit it, and get shoved when it walks
    into them. `collideBox()` and `groundVelocity()` are public for NPC controllers.
  - **Performance:** sleeping bodies, past 300 moving bodies or 3000 moving bricks the oldest
    debris freezes, bodies that fall below y -200 stop simulating.
  - **Leaving play** tears the world down and puts lifted bricks back; `EditSession.endPlay()` then
    restores the level exactly. The saved level is never changed by physics, and autosave waits
    while bricks are out of the grid.
- **vehicles.ts:** a moving body that holds a vehicle seat drives as the seat's mode once someone
  sits on it. A seat in an anchored or held build only seats you (play/specials.ts).
  - Car: Rapier ray-cast vehicle controller. The wheels are the wheel/ball bricks hinged to the
    chassis, drawn spinning and steering. Every axle is set to forward x up, so mirrored wheels
    never push backwards. Steering lock fades with speed (halved at 30 studs/s), otherwise the
    front wheels just slide at top speed.
  - Plane: thrust along the nose, lift proportional to airspeed squared, keel and drag. The throttle
    stays where it is left. A/D bank and turn; nose up/down on E/Q or alt/duck. Wings level
    themselves. The plane's colliders use low friction with the Min combine rule so it can slide
    along on its belly to take off.
  - Boat: while wet, thrust along the bow, steering, and a keel against sideways drift.
  - Input: W/S and A/D, or the analog moveX/moveY from a gamepad or touch (input/). Jump gets up.
    The camera swings round behind the vehicle unless the player is looking around.
- **Not done yet:** glue and impact breaking, networking of bodies, NPCs (the hooks are ready),
  motor speed per face, and settling toppled bricks back into the grid (they stay bodies until
  play ends).

---

## 4. Open questions for the user
1. What exactly is "implicit3d"? A link, video or build would settle it. Nothing public matches (section 0).
2. Should anchored bricks survive explosions (classic) or get knocked loose?
3. Should Octabrix include Glue (force-breakable) surfaces or only snap/weld?
4. Is a brick-game-style self-healing "fake-kill" mode wanted?
5. Target player count per server. It decides host-authoritative vs lockstep pressure.

## 5. Sources
- Reference engine solver history: the developer's 2020 newsroom post on the advanced physics solver; developer-forum notices deprecating the legacy spring solver and moving all games to PGS (March 2019)
- Kevin He, Scaling a Physics Engine to Millions of Players (2012): https://gamedeveloper.com/programming/scaling-a-physics-engine-to-millions-of-players
- Reference engine API docs (official): Workspace, Humanoid, Explosion, Glue, Motor, Snap, BasePart, SurfaceType enum, and the "Assemblies" physics page
- Explosion defaults: a community API mirror
- Doomspire thread: developer forum, "How do the physics in Doomspire work"
- Torque-based brick game: its official forum (event system thread) and community wiki "Physics" page (via search summary)
- Rapier determinism: https://rapier.rs/docs/user_guides/javascript/determinism ; joints guide https://rapier.rs/docs/user_guides/rust/joints
- Rapier JS joint API: https://app.unpkg.com/@dimforge/rapier3d-deterministic@0.19.3/files/src/dynamics/impulse_joint.ts
- JoltJS IDL: https://raw.githubusercontent.com/jrouwe/JoltPhysics.js/main/JoltJS.idl
- Engine comparison: https://developer.playcanvas.com/user-manual/physics/ammo-alternatives/
- Havok license: https://www.npmjs.com/package/@babylonjs/havok ; Babylon Havok plugin docs
- Box3D: https://github.com/erincatto/box3d ; https://github.com/monteslu/box3d-wasm
- npm registry metadata (versions, dates, licenses), queried 2026-12-11.
