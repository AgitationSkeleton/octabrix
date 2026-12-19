/**
 * Capture the Flag maps (also team deathmatch maps: every team has its spawns):
 *
 *  - Twin Forts (2 teams): two walled forts facing each other across a field, mirrored. Each fort
 *    has a front gate, two side gates, a rampart along the front wall (stairs inside, a jump pad
 *    outside for attackers), the flag on a dais behind low cover walls, four spawns at the back, a
 *    health pad and a teleporter out to its own side of the north lane. In the middle a raised
 *    platform with a tower (rocket launcher on top, jump pads up), and two decks on the side lanes.
 *  - Tri-Keep (3 teams): three keeps round a central hub, each facing the hub, with outposts between
 *    them. Keeps are the same design turned to face the middle (the brick grid has no 120 degree
 *    turns, so the keeps sit at rounded positions; distances to the hub are equal within a stud).
 *  - Four Corners (4 teams): four keeps in the corners and a hub, built as one quarter turned four
 *    times about the centre, so the map is exactly the same for every team.
 *
 * A keep: 40 x 40 walls six bricks high with crenels in the team colour, a front gate and two side
 * gates, two corner towers at the back (stairs up, a blaster on each), the flag on a dais behind low
 * cover, four spawns, a health pad and a teleporter to the hub. The hub: a platform with stairs on
 * every side, a tower in the middle with the rocket launcher on top, jump pads up the tower.
 *
 * Everything is reachable on foot (steps of at most one brick, which figures and NPC paths walk up);
 * jump pads and teleporters are shortcuts.
 */
import { Col } from '../palette';
import type { BrickData } from '../brick';
import { World } from '../world';
import { B, LevelBuilder } from './builder';

type TeamName = 'red' | 'blue' | 'green' | 'yellow';
const TEAM_NAMES: TeamName[] = ['red', 'blue', 'green', 'yellow'];
const TEAM_COLS = [Col.Red, Col.Blue, Col.Green, Col.Yellow];

/** Maps a rectangle [x, x+sx) x [z, z+sz) from local to world coordinates. */
type Xf = (x: number, z: number, sx: number, sz: number) => [number, number, number, number];

/** Local (u, v) about a pivot, turned q quarter turns (q = 1: +u -> +z, +v -> -x). */
function turn(q: number, px: number, pz: number): Xf {
  return (u, v, su, sv) => {
    switch (((q % 4) + 4) % 4) {
      case 1:
        return [px - (v + sv), pz + u, sv, su];
      case 2:
        return [px - (u + su), pz - (v + sv), su, sv];
      case 3:
        return [px + v, pz - (u + su), sv, su];
      default:
        return [px + u, pz + v, su, sv];
    }
  };
}

const mirrorX: Xf = (x, z, sx, sz) => [-x - sx, z, sx, sz];
const ident: Xf = (x, z, sx, sz) => [x, z, sx, sz];
const then = (a: Xf, b: Xf): Xf => (x, z, sx, sz) => b(...a(x, z, sx, sz));

/** Building in a local frame. */
class Frame {
  constructor(
    readonly L: LevelBuilder,
    readonly f: Xf,
  ) {}

  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, extra: Partial<BrickData> = {}) {
    const [X, Z, SX, SZ] = this.f(x, z, sx, sz);
    this.L.box(X, y, Z, SX, sy, SZ, color, extra);
  }
  /** Decoration: skipped where something already stands. */
  deco(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number) {
    const [X, Z, SX, SZ] = this.f(x, z, sx, sz);
    this.L.tryPut({ x: X, y, z: Z, sx: SX, sy, sz: SZ, color });
  }
  at(x: number, z: number, s: number): [number, number] {
    const [X, Z] = this.f(x, z, s, s);
    return [X, Z];
  }
  spawn(x: number, y: number, z: number, team: TeamName) {
    const [X, Z] = this.at(x, z, 6);
    this.L.spawn(X, y, Z, team);
  }
  flagstand(x: number, y: number, z: number, team: TeamName) {
    const [X, Z] = this.at(x, z, 4);
    this.L.flagstand(X, y, Z, team);
  }
  pickup(x: number, y: number, z: number, item: string, respawn = 15) {
    const [X, Z] = this.at(x, z, 2);
    this.L.pickup(X, y, Z, item, respawn);
  }
  healpad(x: number, y: number, z: number) {
    const [X, Z] = this.at(x, z, 4);
    this.L.healpad(X, y, Z, 40, 15);
  }
  jumppad(x: number, y: number, z: number, force: number) {
    const [X, Z] = this.at(x, z, 4);
    this.L.jumppad(X, y, Z, force);
  }
  pine(x: number, z: number) {
    const [X, Z] = this.at(x, z, 2);
    this.L.pine(X, Y0, Z);
  }
  /** A stepped mound, `levels` bricks high, each level 3 studs in from the one below (walkable). */
  mound(x: number, z: number, w: number, d: number, levels: number, color = Col.DarkGray) {
    for (let k = 0; k < levels; k++) this.box(x + 3 * k, Y0 + k * B, z + 3 * k, w - 6 * k, B, d - 6 * k, k % 2 ? Col.LightGray : color);
  }
  teleporter(x: number, y: number, z: number, role: 'entrance' | 'exit' | 'both', channel: number) {
    const [X, Z] = this.at(x, z, 4);
    this.L.teleporter(X, y, Z, role, channel, true);
  }
  /**
   * A wall one stud thick along local u (axis 'u', from (x, z)) or v, `rows` bricks high, in
   * bricks of `len` studs (running bond), with openings [from, to) x rows [r0, r1]. The top row
   * gets crenels (a gap every four studs) and may have its own colour.
   */
  wall(x: number, y: number, z: number, length: number, axis: 'u' | 'v', rows: number, color: number, openings: [number, number, number, number][] = [], top = color, crenels = true) {
    for (let row = 0; row < rows; row++) {
      const yy = y + row * B;
      const cuts = new Set<number>([0, length]);
      for (let p = row % 2 ? 4 : 8; p < length; p += 8) cuts.add(p);
      const here = openings.filter(([, , r0, r1]) => row >= r0 && row <= r1);
      for (const [a, b] of here) {
        cuts.add(Math.max(0, Math.min(length, a)));
        cuts.add(Math.max(0, Math.min(length, b)));
      }
      const last = row === rows - 1;
      if (last && crenels) for (let p = 2; p < length - 1; p += 4) cuts.add(p), cuts.add(p + 2);
      const pts = [...cuts].sort((a, b) => a - b);
      for (let k = 0; k + 1 < pts.length; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        if (b <= a) continue;
        if (here.some(([o0, o1]) => a >= o0 && b <= o1)) continue;
        // crenel gaps: every other two-stud piece of the top row
        if (last && crenels && a >= 2 && b <= length - 1 && b - a === 2 && ((a - 2) / 2) % 2 === 1) continue;
        if (axis === 'u') this.box(x + a, yy, z, b - a, B, 1, last ? top : color);
        else this.box(x, yy, z + a, 1, B, b - a, last ? top : color);
      }
    }
  }
  /** Stairs of two-plate steps, two studs deep, climbing toward +u (dir 'u+') etc. from y to y + 2 n. */
  stairs(x: number, y: number, z: number, width: number, n: number, dir: 'u+' | 'u-' | 'v+' | 'v-', color: number) {
    for (let i = 1; i <= n; i++) {
      const off = (i - 1) * 2;
      if (dir === 'u+') this.box(x + off, y, z, 2, 2 * i, width, color);
      else if (dir === 'u-') this.box(x - off - 2, y, z, 2, 2 * i, width, color);
      else if (dir === 'v+') this.box(x, y, z + off, width, 2 * i, 2, color);
      else this.box(x, y, z - off - 2, width, 2 * i, 2, color);
    }
  }
}

const Y0 = 1; // floor level (top of the ground plates)

// ======================================================================================== keep

/**
 * A team keep in local coordinates centred on the keep, +v = the back (away from the action).
 * Teleporter channel = team + 1 (its exit is on the hub).
 */
function keep(F: Frame, team: number) {
  const name = TEAM_NAMES[team];
  const tc = TEAM_COLS[team];
  const stone = Col.LightGray;
  const gate: [number, number, number, number] = [16, 24, 0, 4]; // 8 wide, 5 rows (6 studs) high
  // walls: front (v -20) and back (v 19) span the full width, the sides fit between them
  F.wall(-20, Y0, -20, 40, 'u', 6, stone, [gate], tc);
  F.wall(-20, Y0, 19, 40, 'u', 6, stone, [], tc);
  F.wall(-20, Y0, -19, 38, 'v', 6, stone, [[7, 13, 0, 4]], tc);
  F.wall(19, Y0, -19, 38, 'v', 6, stone, [[7, 13, 0, 4]], tc);
  // courtyard floor (plates, team trim)
  F.box(-19, Y0, -19, 38, 1, 38, Col.Tan);
  const y = Y0 + 1;
  // back corner towers, 12 plates high, stairs up along the side walls
  for (const s of [-1, 1]) {
    const tx = s > 0 ? 12 : -19;
    F.box(tx, y, 12, 7, 12, 7, Col.DarkGray);
    F.stairs(s > 0 ? 15 : -19, y, 0, 4, 6, 'v+', Col.DarkGray);
    F.pickup(s > 0 ? 15 : -17, y + 12, 15, 'tool-megaphone-blaster', 20);
  }
  // the flag on a dais (a brick high, team coloured), low cover in front of it
  F.box(-5, y, 4, 10, B, 10, tc);
  F.flagstand(-2, y + B, 7, name);
  F.box(-9, y, 0, 6, 2 * B, 1, stone);
  F.box(3, y, 0, 6, 2 * B, 1, stone);
  // spawns: two at the back beside the dais, two at the front by the side walls
  F.spawn(-12, y, 13, name);
  F.spawn(6, y, 13, name);
  F.spawn(-14, y, -7, name);
  F.spawn(8, y, -7, name);
  F.healpad(-2, y, -8);
  F.teleporter(-2, y, 15, 'entrance', team + 1);
}

/** The hub quarter (built four times turned about the hub centre); `exit` = teleporter channel for this quarter, or 0. */
function hubQuarter(F: Frame, exit: number) {
  // platform 24 x 24, two bricks high; one staircase per side (on the west side of this quarter)
  F.box(-12, Y0, 0, 12, 2 * B, 12, Col.DarkGray);
  F.stairs(-16, Y0, 2, 4, 2, 'u+', Col.LightGray);
  // parapets on the corners of the platform
  F.box(-12, Y0 + 2 * B, 11, 5, B, 1, Col.LightGray);
  F.box(-12, Y0 + 2 * B, 7, 1, B, 4, Col.LightGray);
  // the middle tower, 12 plates high on the platform
  F.box(-4, Y0 + 2 * B, 0, 4, 12, 4, Col.Brown);
  F.jumppad(-10, Y0 + 2 * B, 1, 54);
  if (exit) F.teleporter(-9, Y0 + 2 * B, 6, 'exit', exit);
}

function hubTop(L: LevelBuilder) {
  L.pickup(-1, Y0 + 2 * B + 12, -1, 'tool-rocket-launcher', 30);
}

/** An outpost: a low deck with cover, a blaster and a health pad (local, centred, +v = outward). */
function outpost(F: Frame) {
  F.box(-7, Y0, -4, 14, B, 8, Col.ReddishBrown);
  F.box(-7, Y0 + B, 3, 4, 2 * B, 1, Col.Tan);
  F.box(3, Y0 + B, 3, 4, 2 * B, 1, Col.Tan);
  F.pickup(-1, Y0 + B, 0, 'tool-megaphone-blaster', 20);
  F.healpad(-6, Y0 + B, -3);
}

function crate(F: Frame, x: number, z: number) {
  F.deco(x, Y0, z, 3, 9, 3, Col.Brown);
  F.deco(x, Y0 + 9, z, 3, 1, 3, Col.ReddishBrown);
}

// ======================================================================================== Twin Forts

export function twinForts(seed = 1): World {
  const L = new LevelBuilder(seed);
  // the variation moves the cover about (the same for both teams, so the map stays mirrored)
  const jit = Array.from({ length: 8 }, () => [L.int(-3, 3), L.int(-3, 3)]);
  L.ground(-100, -64, 200, 128, Col.Grass, 40);
  for (const [team, xf] of [
    [0, ident],
    [1, mirrorX],
  ] as const) {
    const F = new Frame(L, xf);
    const name = TEAM_NAMES[team];
    const tc = TEAM_COLS[team];
    const stone = Col.LightGray;
    // walls: back, front (gate in the middle), sides (gates near the front), 7 rows with team crenels
    F.wall(-95, Y0, -27, 54, 'v', 7, stone, [], tc);
    F.wall(-59, Y0, -27, 54, 'v', 7, stone, [[23, 31, 0, 4]], tc);
    F.wall(-94, Y0, -27, 35, 'u', 7, stone, [[16, 22, 0, 4]], tc);
    F.wall(-94, Y0, 26, 35, 'u', 7, stone, [[16, 22, 0, 4]], tc);
    // the rampart behind the front wall (top 6.8 studs up), on posts, stairs up at both ends
    F.box(-63, Y0 + 15, -26, 4, 1, 52, Col.ReddishBrown);
    for (const pz of [-26, -14, -5, 4, 13, 25]) F.box(-63, Y0, pz, 1, 15, 1, Col.Brown);
    F.stairs(-79, Y0, -22, 4, 8, 'u+', Col.DarkGray);
    F.stairs(-79, Y0, 18, 4, 8, 'u+', Col.DarkGray);
    F.pickup(-62, Y0 + 16, -1, 'tool-megaphone-blaster', 20);
    // the flag on a dais behind low cover
    F.box(-88, Y0, -4, 8, B, 8, tc);
    F.flagstand(-86, Y0 + B, -2, name);
    F.box(-77, Y0, -10, 1, 2 * B, 7, stone);
    F.box(-77, Y0, 3, 1, 2 * B, 7, stone);
    F.box(-86, Y0, -11, 10, 2 * B, 1, stone);
    F.box(-86, Y0, 10, 10, 2 * B, 1, stone);
    // spawns along the back wall, a health pad by the flag, a teleporter to the north lane
    for (const sz of [-24, -14, 8, 18]) F.spawn(-93, Y0, sz, name);
    F.healpad(-93, Y0, -2);
    F.teleporter(-74, Y0, -18, 'entrance', team + 1);
    F.teleporter(-34, Y0, -46, 'exit', team + 1);
    // attackers' jump pad outside the front wall, up over it onto the rampart
    F.jumppad(-56, Y0, 12, 64);
    // cover in this half of the field: a mound across the middle lane, two on the side lanes
    F.mound(-36, -6, 12, 12, 2);
    F.mound(-64, -50, 12, 12, 2);
    F.mound(-64, 38, 12, 12, 2);
    [[-44, -40], [-30, -36], [-44, 38], [-30, 34], [-20, -50], [-20, 48]].forEach(([cx, cz], i) => crate(F, cx + jit[i][0], cz + jit[i][1]));
    F.box(-46, Y0, -12, 2, 2 * B, 8, Col.Tan);
    F.box(-46, Y0, 4, 2, 2 * B, 8, Col.Tan);
    F.pickup(-48, Y0, -1, 'tool-sword', 15);
    for (const [px, pz] of [[-80, -58], [-60, -58], [-80, 56], [-60, 56], [-88, -50], [-88, 46]]) F.pine(px, pz);
  }
  // the middle: a platform two bricks high with steps toward each fort, a tower with the rocket launcher
  L.box(-8, Y0, -8, 16, 2 * B, 16, Col.DarkGray);
  for (const s of [-1, 1]) {
    const F = new Frame(L, s > 0 ? ident : mirrorX);
    F.stairs(-12, Y0, -4, 8, 2, 'u+', Col.LightGray);
    F.jumppad(-8, Y0 + 2 * B, -6, 52);
  }
  L.box(-8, Y0 + 2 * B, -8, 16, B, 1, Col.LightGray);
  L.box(-8, Y0 + 2 * B, 7, 16, B, 1, Col.LightGray);
  L.box(-3, Y0 + 2 * B, -3, 6, 12, 6, Col.Brown);
  L.pickup(-1, Y0 + 2 * B + 12, -1, 'tool-rocket-launcher', 30);
  // decks on the side lanes
  for (const z of [-56, 48]) {
    L.box(-6, Y0, z, 12, B, 8, Col.ReddishBrown);
    L.healpad(-2, Y0 + B, z + 2, 30, 20);
  }
  return L.done();
}

// ======================================================================================== Tri-Keep

export function triKeep(seed = 1): World {
  const L = new LevelBuilder(seed);
  const jit = Array.from({ length: 4 }, () => [L.int(-3, 3), L.int(-2, 2)]);
  L.ground(-120, -120, 240, 240, Col.Green, 60);
  // keeps at 120 degree steps, radius 82, each turned so its back faces away from the middle
  const R = 82;
  const keeps = [0, 1, 2].map((t) => {
    const a = (t * 2 * Math.PI) / 3;
    const x = Math.round(R * Math.sin(a));
    const z = Math.round(R * Math.cos(a));
    // +v (the back) along the axis nearest to the outward direction
    const q = Math.abs(x) > Math.abs(z) ? (x > 0 ? 3 : 1) : z > 0 ? 0 : 2;
    return { x, z, q };
  });
  keeps.forEach((k, t) => keep(new Frame(L, turn(k.q, k.x, k.z)), t));
  // the hub
  // teleporter exits on the quarters facing each keep: +z red, -x/-z green, +x/-z blue
  for (let q = 0; q < 4; q++) hubQuarter(new Frame(L, turn(q, 0, 0)), [1, 3, 2, 0][q]);
  hubTop(L);
  // mounds either side of each keep's way to the hub
  keeps.forEach((_, t) => {
    for (const da of [-0.5, 0.5]) {
      const a = (t * 2 * Math.PI) / 3 + da;
      const x = Math.round(52 * Math.sin(a));
      const z = Math.round(52 * Math.cos(a));
      new Frame(L, ident).mound(x - 6, z - 6, 12, 12, 2);
    }
  });
  // paths from each keep's gate to the hub (decoration plates where the ground is free)
  keeps.forEach((k) => {
    const len = Math.hypot(k.x, k.z);
    for (let d = 18; d < len - 32; d += 3) {
      const px = Math.round((k.x / len) * d) - 2;
      const pz = Math.round((k.z / len) * d) - 2;
      L.tryPut({ x: px, y: Y0, z: pz, sx: 4, sy: 1, sz: 4, color: Col.Tan });
    }
  });
  // outposts between the keeps
  [0, 1, 2].forEach((t) => {
    const a = ((t + 0.5) * 2 * Math.PI) / 3;
    const x = Math.round(78 * Math.sin(a));
    const z = Math.round(78 * Math.cos(a));
    const q = Math.abs(x) > Math.abs(z) ? (x > 0 ? 3 : 1) : z > 0 ? 0 : 2;
    outpost(new Frame(L, turn(q, x, z)));
    const F = new Frame(L, turn(q, x, z));
    crate(F, -14 + jit[0][0], -10 + jit[0][1]);
    crate(F, 11 - jit[0][0], -10 + jit[0][1]);
    crate(F, -22 + jit[1][0], 6 + jit[1][1]);
    crate(F, 19 - jit[1][0], 6 + jit[1][1]);
  });
  for (const [px, pz] of [[-110, 100], [110, 100], [0, -112], [-100, -20], [100, -20], [-30, 110], [30, 110]]) L.pine(px, Y0, pz);
  return L.done();
}

// ======================================================================================== Four Corners

export function fourCorners(seed = 1): World {
  const L = new LevelBuilder(seed);
  const jit = Array.from({ length: 6 }, () => [L.int(-3, 3), L.int(-3, 3)]);
  L.ground(-120, -120, 240, 240, Col.Grass, 60);
  for (let q = 0; q < 4; q++) {
    // one quarter, turned q times about the centre: team q's keep in the corner (-80, 80) of the quarter
    const Q = turn(q, 0, 0);
    keep(new Frame(L, then(turn(0, -80, 80), Q)), q);
    hubQuarter(new Frame(L, Q), q + 1);
    // the outpost on the edge between this keep and the next one round
    outpost(new Frame(L, then(turn(0, 0, 92), Q)));
    // cover on the diagonal toward the hub, and along the outpost lane
    const F = new Frame(L, Q);
    F.mound(-57, 43, 14, 14, 3);
    F.mound(-76, 24, 12, 12, 2);
    [[-46, 44], [-34, 30], [-24, 52], [-56, 22], [-20, 78], [-88, 36]].forEach(([cx, cz], i) => crate(F, cx + jit[i][0], cz + jit[i][1]));
    for (const [px, pz] of [[-112, 30], [-30, 112], [-112, 112]]) F.pine(px, pz);
  }
  hubTop(L);
  return L.done();
}
