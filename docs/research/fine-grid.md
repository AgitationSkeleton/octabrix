# Finer grid: 0.2-stud steps, tipped and flipped bricks

The design choice: a grid in 0.2-stud steps on all axes (5 steps per
stud, 2 per plate), so a brick can lie on its side or be upside down and still sit exactly on the
grid. This note is the plan written before coding, kept up to date with what was built.

## Units

- One **fine unit** is 0.2 world units on every axis: 5 per stud, 2 per plate (a plate is 0.4).
- `Brick.x / z / sx / sz` stay in **studs** and `y / sy` in **plates**, as before, but may now be
  fractional: multiples of 0.2 stud and 0.5 plate. Every consumer that turns a brick into world
  units (`b.x`, `b.y * PLATE_HEIGHT`, `footprint()`) keeps working unchanged, and so do the
  templates, presets and the test scripts, which all build in whole studs and plates.
- Values are kept canonical: `cloneBrickData` snaps x/z/sx/sz to `round(v * 5) / 5` and y/sy to
  `round(v * 2) / 2`, so the same position is always the same double and saving is exact.
- Integer work (occupancy, overlap, contact areas, the file format) uses **fine integer boxes**
  (`fineBox(b)`: x0..x1, y0..y1, z0..z1, half-open), never floats.

## Orientation

- `rot` (0..3, quarter turns about +Y) is kept for compatibility. A new optional `tilt` (0..5,
  absent = 0) gives the full 24 axis-aligned orientations: orientation = Ry(rot) * T(tilt), with
  T = identity, Rz(+90), Rz(180), Rz(-90), Rx(+90), Rx(-90) (local +Y to +Y, -X, -Y, +X, +Z, -Z).
  Every (rot, tilt) pair is a distinct rotation, so the 24 orientations are `rot + 4 * tilt`.
- `world/brick.ts` gets the 3x3 integer matrices, `orientDir`, a general `localToWorld`,
  `footprint`, and face mapping (`worldFaceOf`, `localFaceOf`). `rotateDir(rot, ...)` stays.
- **Boxes stay canonical**, as today: a brick or plate never has rot or tilt; tipping it swaps its
  sizes and moves its surfaces to the new world faces (studs end up on a side face). A tipped plate
  becomes a `brick` (its height is no longer one plate). So boxes, the bulk of every level, need no
  orientation code at all in collision, meshing or physics.
- Slopes, wheels and balls keep local sizes (whole studs and plates) and carry rot + tilt. Their
  geometry is already built in local space (mesher, physics hull), so a general orientation matrix
  makes inverted and sideways slopes and vertical-axle wheels work.

## Occupancy (the data structure)

Storing 0.2-unit cells naively would be 5 x 5 x 2 = 50 cells per old stud-plate cell (125 per
cubic stud). Instead the world keeps the **old coarse cells** (1 stud x 1 plate x 1 stud) and
adds fine extents:

- `cells: Map<cellKey, id>`: coarse cells **fully** covered by one brick (as today).
- `partial: Map<cellKey, id[]>`: coarse cells a brick covers only in part, listing every such
  brick. Bricks never overlap, so a cell is either full (one owner) or partial (one or more).
- `fbox: Map<id, FineBox>`: each brick's exact fine box.

A level built on whole studs and plates (every existing level and template) has no partial cells
at all, so memory and speed are what they were. A sideways or offset brick adds partial entries
only along its unaligned faces. Queries:

- `fits(box)`: full cells collide; partial cells compare fine boxes.
- `brickAt(cx, cy, cz)`: the full owner, else the partial brick holding the cell centre (kept for
  coarse callers such as templates). `brickAtPoint(x, y, z)` in world units is exact.
- `queryBox(fineBox, fn)`: each brick overlapping a fine box once (neighbours, blasts, contact).
- `solidBoxHit(world box)`: figure collision; `covered(fineBox, pred)`: face culling;
  `groundHeight` handles fractional tops.

## Picking and placement

- The DDA walk stays on coarse cells. A full cell is hit on entry as now; in a partial cell the ray
  is tested against each listed brick's box (nearest entry wins), giving the exact face.
- A hit carries the face plane (fine units), the hit brick's corner (the snapping lattice) and
  whether the face snaps (studs / inlet / universal).
- Placement: on the normal axis the stamp sits flush on the face plane. Along the face it snaps to
  the hit brick's lattice (its own corner, so studs meet inlets even on an offset or tipped brick):
  whole studs horizontally, plates vertically, and whole studs vertically on a studded side face.
  Against the ground it snaps to the world grid. On aligned bricks this is exactly the old rule.

## Tools

- **T** (Shift+T back) tips the brick in hand (Placer stamp, copied stamp, brick being moved) a
  quarter turn about its long horizontal axis; four presses come back. **Y** flips it upside down
  (180 degrees about the horizontal axis that keeps a slope's high side at the back). Both are
  rebindable Editor and Play actions (`edit.tip`, `edit.tipBack`, `edit.flip`, `play.tip`...)
  shown in help. Stamps holding special bricks (pads, liquids, seats) refuse to tip: they work
  upright only.
- The Placer keeps one composite orientation matrix (R, T and Y compose), applied to the panel's
  preset, so cycling returns exactly to the start (a tipped plate is a plate again when upright).
- **Stretch / Axis Stretch / Axis Pull** step whole studs horizontally and plates vertically. On a
  sideways part the step follows the part: along a slope's local height axis it is a plate, and a
  box side that is not a whole number of studs steps in plates (or 0.2). Holding **Alt** gives 0.2
  steps on every axis.

## Level format v2

- Binary `.octb` version 2: 26-byte brick records: u8 type, i32 x, y, z (fifths of a stud; y is
  plates x 2), u16 sx, sy, sz (fifths), u8 orientation (rot | tilt << 2), u8 colour, u8 opacity,
  3 bytes surfaces, u8 flags. Extensions (EXT1) unchanged.
- Version 1 files load exactly: x, z x 5 and y x 2 into fifths, which in memory is the same studs
  and plates. Saving always writes v2. JSON mirror version 2 stores the same fifths (and `tilt`);
  version 1 JSON loads as before.
- The server validator (`server/src/levels.js`) accepts v1 (17-byte records) and v2 (26-byte).

## Everything else that assumed the old grid

- **Meshing:** box faces tile by fine extents (same 4-stud x 3-plate tiles from the brick's own
  corner) and cull with `covered()`. Studs are emitted on any studded face (boxes and a slope's
  flat strip in any orientation); stud lists carry the face (stride 7) and the 3D stud pass turns
  each instance onto its face. The near-camera texture hand-over then works on side studs too.
- **Collision:** the kinematic figure tests use `solidBoxHit`; landing, ceilings, step-up (3
  plates, now tried in 0.2 steps) and snap-down search the 0.2 grid, which on an aligned level
  gives exactly the old plate results.
- **Physics:** colliders already come from local geometry (slope hull through `localToWorld`,
  wheel axle through the orientation); contacts and connections use fine boxes (one-unit slab
  outside each face, overlap rectangle, centre in world units). Blasts, loose-neighbour checks and
  the water probe use `queryBox`.
- Specials (touch tests), NPCs, explosions, burn marks and spawns already work in world units from
  `footprint()`, so they follow automatically; only their cell loops change to `queryBox`.

## Testing

`scripts/gridtest.mjs`: T tipping a 2x4 onto its side (grid, size, surfaces), a flipped slope that
renders and that the player stands on, studs (texture and 3D) on tipped faces, stud-to-inlet
snapping between tipped and upright bricks, v1 to v2 conversion of every test world, exact v2
round trips, a tipped brick falling and welding in physics, and performance numbers on Castle and
a 400-brick loose wall. Then every existing suite, one at a time.

## Measurements (headless SwiftShader browser, main branch vs this branch, back to back)

| | main | fine grid |
|---|---|---|
| Castle (1708 bricks): template build | 179 ms | 200 ms |
| Castle: load into the editor | 148 ms | 182 ms |
| Castle: occupancy | 579 832 cells | 579 832 cells, 0 partial |
| Castle: 20 000 `fits` | 35 ms | 54 ms |
| Castle: 2 000 picks | 102 ms | 102 ms |
| Castle: physics start / 1 s simulated | 1435 / 106 ms | 1514 / 105 ms |
| 400-brick loose wall: place / physics start / 1 s | 8 / 24 / 13 ms | 10 / 22 / 14 ms |
| 400-brick wall: 20 000 `fits` | 21 ms | 18 ms |
| 400 tipped bricks 0.2 off the grid: place / physics / 1 s | n/a | 27 / 22 / 15 ms |

Meshing times swing between runs in the headless browser (0.8-1.9 s for Castle on both builds),
so they are not compared. Memory: an aligned 2x4 brick fills 24 coarse cells, as before; a tipped
4 x 1.2 x 5-plate brick 0.2 off the grid reaches into 50 coarse cells (about half of them partial
entries), where a naive 0.2 grid would need 1200 cells per brick.
