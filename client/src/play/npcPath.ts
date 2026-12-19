/**
 * Path finding for NPCs over the brick world: A* on walkable cells.
 *
 * A node is a standing place: the middle of a one-stud column (x + 0.5, z + 0.5) and a floor height
 * on the 0.2-stud grid where the figure's box (1.9 x 5.2 x 1.9) is free and something solid is right
 * under its feet. From a node the figure can go to the eight neighbouring columns: walking up a step
 * of at most one brick (what the kinematic controller steps up by itself), jumping up to JUMP_UP
 * studs (needs head room above the start), or dropping down at most MAX_DROP. Diagonal moves need
 * both side columns walkable too (no cutting corners).
 *
 * Floors are found lazily as the search reaches columns (nothing is precomputed, so edits need no
 * upkeep), and each search has a node budget. When the budget runs out the path to the node closest
 * to the goal is returned: enough to get round a wall even if the whole way is not known yet.
 */
import * as THREE from 'three';
import type { World } from '../world/world';
import { CLIMB_OUT, gridBlockedAt } from './kinematic';

/** Highest step walked up without jumping: one brick. */
export const STEP_UP = 1.2;
/** Highest ledge jumped onto (the plain jump reaches about 6.4 studs; this leaves room for the box). */
export const JUMP_UP = 4.4;
/** Deepest drop taken on purpose. */
export const MAX_DROP = 12;
const FINE = 0.2;

export interface PathOpts {
  /** Nodes expanded at most (the budget). */
  maxNodes?: number;
  /** Close enough to the goal (studs, horizontally). */
  near?: number;
  /** Special bricks that change the way (lava to keep out of, teleporters and jump pads to use). */
  hazards?: PathHazards | null;
}

/** An axis-aligned box in world units (studs; y up). */
export interface WBox {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

/**
 * The special bricks path finding knows about, for one figure (its Configure switches decide which
 * are in): lava is never walked into (a path may still lead out of it), a teleporter entrance sends
 * the figure to its exit, a jump pad throws it up onto a ledge within reach.
 */
export interface PathHazards {
  lava: WBox[];
  teleports: { box: WBox; to: THREE.Vector3 }[];
  pads: { box: WBox; force: number }[];
  /** Gravity the figure falls with (jump pad heights). */
  gravity: number;
  /** Water the figure swims in: from inside it, a bank up to CLIMB_OUT above its top can be climbed onto. */
  water?: WBox[];
}

/** Top of the water a figure with its feet at (x, y, z) is in (feet under the top), or -Infinity. */
export function waterTopAt(h: PathHazards | null | undefined, x: number, y: number, z: number): number {
  let top = -Infinity;
  if (!h?.water) return top;
  for (const b of h.water) if (y < b.y1 && touches(b, x, y, z)) top = Math.max(top, b.y1);
  return top;
}

const FIG_R = 0.95;
const FIG_H = 5.2;
const TOUCH = 0.06;

/** A figure with its feet at (x, y, z) touches box b (the touch rule of play/specials.ts). */
function touches(b: WBox, x: number, y: number, z: number): boolean {
  return x + FIG_R + TOUCH > b.x0 && x - FIG_R - TOUCH < b.x1 && z + FIG_R + TOUCH > b.z0 && z - FIG_R - TOUCH < b.z1 && y + FIG_H + TOUCH > b.y0 && y - TOUCH < b.y1;
}

/** A figure with its feet at (x, y, z) would touch lava. */
export function inLava(h: PathHazards | null | undefined, x: number, y: number, z: number): boolean {
  if (!h) return false;
  for (const b of h.lava) if (touches(b, x, y, z)) return true;
  return false;
}

/** How a path point is reached: walking (or a jump), a teleporter, or a jump pad's throw. */
export type Via = 'walk' | 'tele' | 'pad';

export interface PathResult {
  /** Feet positions from (not including) the start to the goal (or the closest place reached). */
  points: THREE.Vector3[];
  /** Which points are reached with a jump. */
  jumps: boolean[];
  /** How each point is reached (a teleporter or jump pad: the point before it is on the pad). */
  via: Via[];
  /** The goal itself was reached (false: the budget ran out, the path goes as close as it got). */
  complete: boolean;
  expanded: number;
}

interface Node {
  x: number;
  z: number;
  y: number;
  g: number;
  f: number;
  parent: Node | null;
  jump: boolean;
  via: Via;
  closed: boolean;
  heap: number;
}

const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** Standing at (cx, y, cz): the figure's box is free there and the ground is right under the feet. */
function standable(w: World, cx: number, y: number, cz: number): boolean {
  return !gridBlockedAt(w, cx, y, cz) && gridBlockedAt(w, cx, y - 0.05, cz);
}

/**
 * The floor of the column at (cx, cz) reachable from height `from`: the same height, a step or a
 * jump up, or a drop down. Null when there is none (a wall too high, or a hole too deep).
 */
export function floorNear(w: World, cx: number, cz: number, from: number, up = JUMP_UP): number | null {
  const y0 = Math.round(from / FINE) * FINE;
  if (!gridBlockedAt(w, cx, y0, cz)) {
    if (gridBlockedAt(w, cx, y0 - 0.05, cz)) return y0;
    // free here but nothing under the feet: drop to the first ground below (plate steps, then fine)
    for (let y = y0 - 0.4; y >= y0 - MAX_DROP - 0.01; y -= 0.4) {
      if (!gridBlockedAt(w, cx, y - 0.05, cz)) continue;
      for (let k = 0; k <= 2; k++) {
        const yy = y + k * FINE;
        if (yy <= y0 && standable(w, cx, yy, cz)) return Math.round(yy / FINE) * FINE;
      }
      return gridBlockedAt(w, cx, y, cz) ? null : Math.round(y / FINE) * FINE;
    }
    return null;
  }
  // blocked here: the lowest free height above with ground under it, within reach
  for (let y = y0 + FINE; y <= y0 + up + 1e-6; y += FINE) {
    if (gridBlockedAt(w, cx, y, cz)) continue;
    return gridBlockedAt(w, cx, y - 0.05, cz) ? Math.round(y / FINE) * FINE : null;
  }
  return null;
}

class Heap {
  private a: Node[] = [];
  get size() {
    return this.a.length;
  }
  push(n: Node) {
    n.heap = this.a.length;
    this.a.push(n);
    this.up(n.heap);
  }
  pop(): Node {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      last.heap = 0;
      this.down(0);
    }
    top.heap = -1;
    return top;
  }
  update(n: Node) {
    this.up(n.heap);
  }
  private up(i: number) {
    const a = this.a;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      a[p].heap = p;
      a[i].heap = i;
      i = p;
    }
  }
  private down(i: number) {
    const a = this.a;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < a.length && a[l].f < a[m].f) m = l;
      if (r < a.length && a[r].f < a[m].f) m = r;
      if (m === i) break;
      [a[m], a[i]] = [a[i], a[m]];
      a[m].heap = m;
      a[i].heap = i;
      i = m;
    }
  }
}

/** A* from the feet position `start` toward `goal` (feet positions, studs). */
export function findPath(w: World, start: THREE.Vector3, goal: THREE.Vector3, opts: PathOpts = {}): PathResult | null {
  const maxNodes = opts.maxNodes ?? 700;
  const near = opts.near ?? 1.6;
  const sx = Math.floor(start.x);
  const sz = Math.floor(start.z);
  const sy = floorNear(w, sx + 0.5, sz + 0.5, start.y, STEP_UP) ?? Math.round(start.y / FINE) * FINE;
  const gx = goal.x;
  const gz = goal.z;
  const h = (x: number, z: number, y: number) => Math.hypot(x + 0.5 - gx, z + 0.5 - gz) + Math.abs(y - goal.y) * 0.5;
  const nodes = new Map<string, Node>();
  const key = (x: number, z: number, y: number) => `${x},${z},${Math.round(y / FINE)}`;
  const open = new Heap();
  const s: Node = { x: sx, z: sz, y: sy, g: 0, f: h(sx, sz, sy), parent: null, jump: false, via: 'walk', closed: false, heap: -1 };
  const hz = opts.hazards ?? null;
  const lavaCache = new Map<string, boolean>();
  const lavaOf = (x: number, z: number, y: number) => {
    if (!hz || !hz.lava.length) return false;
    const k = key(x, z, y);
    let v = lavaCache.get(k);
    if (v === undefined) lavaCache.set(k, (v = inLava(hz, x + 0.5, y, z + 0.5)));
    return v;
  };
  const padLandings = new Map<number, { x: number; z: number; y: number }[]>();
  nodes.set(key(sx, sz, sy), s);
  open.push(s);
  // floors of columns, per height they were asked from (the search revisits columns a lot)
  const floorCache = new Map<string, number | null>();
  const floorOf = (x: number, z: number, from: number, up = JUMP_UP) => {
    const k = `${x},${z},${Math.round(from / FINE)},${Math.round(up / FINE)}`;
    if (floorCache.has(k)) return floorCache.get(k)!;
    const f = floorNear(w, x + 0.5, z + 0.5, from, up);
    floorCache.set(k, f);
    return f;
  };
  let best = s;
  let bestH = s.f;
  let expanded = 0;
  let done: Node | null = null;
  while (open.size && expanded < maxNodes) {
    const n = open.pop();
    n.closed = true;
    expanded++;
    const hn = h(n.x, n.z, n.y);
    if (hn < bestH) {
      bestH = hn;
      best = n;
    }
    if (Math.hypot(n.x + 0.5 - gx, n.z + 0.5 - gz) <= near && Math.abs(n.y - goal.y) < 2) {
      done = n;
      break;
    }
    const visit = (x: number, z: number, y: number, cost: number, jump: boolean, via: Via) => {
      const k = key(x, z, y);
      let m = nodes.get(k);
      const g = n.g + cost;
      if (m) {
        if (m.closed || g >= m.g) return;
        m.g = g;
        m.f = g + h(x, z, y);
        m.parent = n;
        m.jump = jump;
        m.via = via;
        if (m.heap >= 0) open.update(m);
        return;
      }
      m = { x, z, y, g, f: g + h(x, z, y), parent: n, jump, via, closed: false, heap: -1 };
      nodes.set(k, m);
      open.push(m);
    };
    if (hz && n !== s) {
      // standing on a teleporter entrance sends the figure on (unless it just arrived there)
      const cx = n.x + 0.5;
      const cz = n.z + 0.5;
      if (n.via !== 'tele') {
        const t = hz.teleports.find((t) => touches(t.box, cx, n.y, cz));
        if (t) {
          const tx = Math.floor(t.to.x);
          const tz = Math.floor(t.to.z);
          const ty = floorNear(w, tx + 0.5, tz + 0.5, t.to.y, STEP_UP) ?? Math.round(t.to.y / FINE) * FINE;
          visit(tx, tz, ty, 2, false, 'tele');
          continue;
        }
      }
      // on a jump pad: thrown straight up, steering onto a ledge in reach on the way down
      const pi = hz.pads.findIndex((p) => n.y >= p.box.y1 - 0.35 && n.y <= p.box.y1 + TOUCH + 0.02 && cx + FIG_R > p.box.x0 && cx - FIG_R < p.box.x1 && cz + FIG_R > p.box.z0 && cz - FIG_R < p.box.z1);
      if (pi >= 0) {
        let list = padLandings.get(pi * 100000 + n.x * 317 + n.z);
        if (!list) padLandings.set(pi * 100000 + n.x * 317 + n.z, (list = landingsFrom(w, n.x, n.z, n.y, hz.pads[pi].force, hz.gravity)));
        for (const l of list) visit(l.x, l.z, l.y, 3 + Math.hypot(l.x - n.x, l.z - n.z) * 0.5, false, 'pad');
        continue;
      }
    }
    const nLava = lavaOf(n.x, n.z, n.y);
    // swimming: climbing out onto a bank up to a brick above the water's surface is a move too
    const wTop = hz?.water?.length ? waterTopAt(hz, n.x + 0.5, n.y, n.z + 0.5) : -Infinity;
    const up = wTop > n.y ? Math.max(JUMP_UP, wTop + CLIMB_OUT + 0.05 - n.y) : JUMP_UP;
    for (const [dx, dz] of DIRS) {
      const x = n.x + dx;
      const z = n.z + dz;
      const y = floorOf(x, z, n.y, up);
      if (y === null) continue;
      // never into lava; out of it (pushed in, or spawned there) is fine
      if (!nLava && lavaOf(x, z, y)) continue;
      const rise = y - n.y;
      if (rise < -MAX_DROP || rise > up) continue;
      const jump = rise > STEP_UP + 1e-6;
      // a jump needs head room above the start; a diagonal needs both sides open
      if (jump && gridBlockedAt(w, n.x + 0.5, y, n.z + 0.5)) continue;
      if (dx && dz) {
        const a = floorOf(n.x + dx, n.z, n.y);
        const b = floorOf(n.x, n.z + dz, n.y);
        if (a === null || b === null || Math.abs(a - n.y) > STEP_UP || Math.abs(b - n.y) > STEP_UP) continue;
      }
      const cost = (dx && dz ? Math.SQRT2 : 1) + (jump ? 2.5 : 0) + Math.max(0, rise) * 0.3 + Math.max(0, -rise) * 0.1 + (nLava ? 4 : 0);
      visit(x, z, y, cost, jump, 'walk');
    }
  }
  const end = done ?? best;
  if (end === s) return { points: [], jumps: [], via: [], complete: !!done, expanded };
  const chain: Node[] = [];
  for (let c: Node | null = end; c && c !== s; c = c.parent) chain.push(c);
  chain.reverse();
  // drop points in a straight line on the same height (the figure walks between them anyway)
  const points: THREE.Vector3[] = [];
  const jumps: boolean[] = [];
  const via: Via[] = [];
  for (let i = 0; i < chain.length; i++) {
    const c = chain[i];
    const prev = i > 0 ? chain[i - 1] : s;
    const next = chain[i + 1];
    const plain = (k: Node) => !k.jump && k.via === 'walk';
    if (next && plain(c) && plain(next) && Math.abs(c.y - prev.y) < 1e-6 && Math.abs(next.y - c.y) < 1e-6 && next.x - c.x === c.x - prev.x && next.z - c.z === c.z - prev.z) continue;
    points.push(new THREE.Vector3(c.x + 0.5, c.y, c.z + 0.5));
    jumps.push(c.jump);
    via.push(c.via);
  }
  return { points, jumps, via, complete: !!done, expanded };
}

/**
 * Where a jump pad at column (px, pz), top `top`, throws a figure: floors of columns within 5 studs
 * that are higher than a plain jump reaches and lower than the throw (with room to steer over the
 * edge), with a free shaft above the pad and a free way across at the landing height.
 */
function landingsFrom(w: World, px: number, pz: number, top: number, force: number, gravity: number): { x: number; z: number; y: number }[] {
  const rise = (force * force) / (2 * Math.max(1, gravity));
  const highest = top + rise * 0.8 - FIG_H * 0.2;
  const out: { x: number; z: number; y: number }[] = [];
  if (highest <= top + JUMP_UP) return out;
  const R = 5;
  const shaftFree = (y: number) => {
    for (let yy = top + 0.4; yy <= y + 0.5; yy += 1) if (gridBlockedAt(w, px + 0.5, yy, pz + 0.5)) return false;
    return true;
  };
  const shaftCache = new Map<number, boolean>();
  for (let dx = -R; dx <= R; dx++)
    for (let dz = -R; dz <= R; dz++) {
      const d = Math.hypot(dx, dz);
      if (d < 1 || d > R) continue;
      const x = px + dx;
      const z = pz + dz;
      // the highest floor below the throw's reach, searching down in steps of the drop limit
      let y: number | null = null;
      for (let from = highest; from > top + JUMP_UP && y === null; from -= MAX_DROP) {
        const f = floorNear(w, x + 0.5, z + 0.5, from, 0);
        if (f !== null && f > top + JUMP_UP) y = f;
        else if (f !== null) break;
      }
      if (y === null) continue;
      const ky = Math.round(y / FINE);
      let ok = shaftCache.get(ky);
      if (ok === undefined) shaftCache.set(ky, (ok = shaftFree(y)));
      if (!ok) continue;
      // across from the pad to the landing, a little above it
      let clear = true;
      const n = Math.ceil(d / 0.7);
      for (let i = 1; i < n && clear; i++) clear = !gridBlockedAt(w, px + 0.5 + (dx * i) / n, y + 0.3, pz + 0.5 + (dz * i) / n);
      if (clear) out.push({ x, z, y });
    }
  return out;
}
