/**
 * Ray picking by walking the brick grid (Amanatides & Woo voxel traversal). Cells are 1 x 0.4 x 1
 * world units; scaling Y by 1/0.4 makes them unit cubes without changing the ray parameter t.
 * A cell wholly inside one brick is hit on entry. A cell bricks cover only in part (the 0.2-stud
 * fine grid, docs/research/fine-grid.md) tests the ray against each of those bricks' exact boxes.
 * If nothing is hit, a downward ray hits the ground plane y = 0.
 */
import * as THREE from 'three';
import { Brick, PLATE_HEIGHT, Surface, faceOfDir, fineSize, localFaceOf, orientDir, orientMat, transpose, mulVec, worldAxisOf } from '../world/brick';
import { World, fineBox } from '../world/world';
import { slopeProfile } from '../render/chunkMesher';

export interface Hit {
  brick: Brick | null;
  /** Grid cell that was hit (for the ground: the cell just below y = 0). */
  cell: [number, number, number];
  /** Grid-axis normal of the face that was entered. */
  normal: [number, number, number];
  /** World-space hit point. */
  point: THREE.Vector3;
  t: number;
  /** Fine units (0.2): the hit face's plane along the normal axis. */
  plane: number;
  /** Fine units: where the hit lies on the face (the cell centre for whole cells, else the point). */
  at: [number, number, number];
  /** Fine units: the snapping lattice origin, the hit brick's minimum corner (0 for the ground). */
  lattice: [number, number, number];
  /** The hit face snaps studs to inlets (studs, inlet or universal), so it steps whole studs up and down too. */
  studFace: boolean;
  /**
   * A slope's top was hit (its studded strip or its sloped face): placement goes on the strip, the
   * part's front edge flush with the strip's front edge (fine units along world axis `axis`; `sign`
   * is the way the slope runs down). See placementOrigin (edit/tools.ts).
   */
  slopeTop?: { axis: number; sign: number; edge: number };
}

const snapping = (s: Surface) => s === Surface.Studs || s === Surface.Inlet || s === Surface.Universal;

function makeHit(brick: Brick, cell: [number, number, number], normal: [number, number, number], point: THREE.Vector3, t: number, at: [number, number, number] | null): Hit {
  const f = fineBox(brick);
  const ax = normal[0] !== 0 ? 0 : normal[1] !== 0 ? 1 : 2;
  const lo = [f.x0, f.y0, f.z0];
  const hi = [f.x1, f.y1, f.z1];
  const plane = normal[ax] > 0 ? hi[ax] : lo[ax];
  const face = faceOfDir(normal[0], normal[1], normal[2]);
  return {
    brick,
    cell,
    normal,
    point,
    t,
    plane,
    at: at ?? [point.x * 5, point.y * 5, point.z * 5],
    lattice: [f.x0, f.y0, f.z0],
    studFace: snapping(brick.surfaces[localFaceOf(brick, face)]),
  };
}

/** Ray against a brick's exact box: entry t and the entered axis/normal, or null. */
function rayBox(o: THREE.Vector3, d: THREE.Vector3, b: Brick): { t: number; axis: number; sign: number; inside: boolean } | null {
  const f = fineBox(b);
  const lo = [f.x0 * 0.2, f.y0 * 0.2, f.z0 * 0.2];
  const hi = [f.x1 * 0.2, f.y1 * 0.2, f.z1 * 0.2];
  const oo = [o.x, o.y, o.z];
  const dd = [d.x, d.y, d.z];
  let tIn = -Infinity;
  let tOut = Infinity;
  let axis = -1;
  let sign = 0;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dd[i]) < 1e-12) {
      if (oo[i] <= lo[i] || oo[i] >= hi[i]) return null;
      continue;
    }
    let t0 = (lo[i] - oo[i]) / dd[i];
    let t1 = (hi[i] - oo[i]) / dd[i];
    let s = -1; // entering through the low face: normal points -axis
    if (t0 > t1) {
      [t0, t1] = [t1, t0];
      s = 1;
    }
    if (t0 > tIn) {
      tIn = t0;
      axis = i;
      sign = s;
    }
    tOut = Math.min(tOut, t1);
  }
  if (tIn > tOut || tOut < 0) return null;
  if (tIn < 0) return { t: 0, axis: 1, sign: 1, inside: true };
  return { t: tIn, axis, sign, inside: false };
}

/**
 * Ray against a slope's real shape (a convex prism: back, bottom, sides, front lip, the sloped face
 * and the flat strip at the top of the back), in the slope's own frame. Entry t and the entered face:
 * 'top' for the strip or the sloped face (local +Y side), else the local face direction; null = miss.
 */
export function raySlope(o: THREE.Vector3, d: THREE.Vector3, b: Brick): { t: number; local: [number, number, number]; top: boolean; inside: boolean } | null {
  const { h, flat, lip } = slopeProfile(b);
  const fs = fineSize(b);
  // world box centre and the local centre; local = M^T (world - c) + lc (local y in world units)
  const c = [b.x + (fs[0] * 0.2) / 2, b.y * PLATE_HEIGHT + (fs[1] * 0.2) / 2, b.z + (fs[2] * 0.2) / 2];
  const lc = [b.sx / 2, h / 2, b.sz / 2];
  const mt = transpose(orientMat(b));
  const lo = mulVec(mt, o.x - c[0], o.y - c[1], o.z - c[2]);
  const ld = mulVec(mt, d.x, d.y, d.z);
  const O = [lo[0] + lc[0], lo[1] + lc[1], lo[2] + lc[2]];
  // half-spaces n . p <= k
  const dz = b.sz - flat;
  const dy = h - lip;
  const planes: [number, number, number, number, boolean][] = [
    [-1, 0, 0, 0, false],
    [1, 0, 0, b.sx, false],
    [0, -1, 0, 0, false],
    [0, 1, 0, h, true],
    [0, 0, -1, 0, false],
    [0, 0, 1, b.sz, false],
  ];
  if (dz > 1e-6) {
    // the sloped face through (z = flat, y = h) and (z = sz, y = lip): normal (0, dz, dy)
    const n = Math.hypot(dz, dy);
    planes.push([0, dz / n, dy / n, (dz * h + dy * flat) / n, true]);
  }
  let tIn = -Infinity;
  let tOut = Infinity;
  let enter: [number, number, number, number, boolean] | null = null;
  for (const pl of planes) {
    const dn = pl[0] * ld[0] + pl[1] * ld[1] + pl[2] * ld[2];
    const on = pl[0] * O[0] + pl[1] * O[1] + pl[2] * O[2] - pl[3];
    if (Math.abs(dn) < 1e-12) {
      if (on > 0) return null;
      continue;
    }
    const t = -on / dn;
    if (dn < 0) {
      if (t > tIn) {
        tIn = t;
        enter = pl;
      }
    } else tOut = Math.min(tOut, t);
  }
  if (tIn > tOut || tOut < 0) return null;
  if (tIn < 0 || !enter) return { t: 0, local: [0, 1, 0], top: true, inside: true };
  const top = enter[4];
  const local: [number, number, number] = top ? [0, 1, 0] : [Math.round(enter[0]), Math.round(enter[1]), Math.round(enter[2])];
  return { t: tIn, local, top, inside: false };
}

/** A hit on a slope (raySlope): the grid normal of the face, and the strip rule for its top. */
function slopeHit(b: Brick, cell: [number, number, number], ray: THREE.Ray, r: NonNullable<ReturnType<typeof raySlope>>): Hit {
  const point = r.inside ? ray.origin.clone() : ray.at(r.t, new THREE.Vector3());
  const wn = orientDir(b, r.local[0], r.local[1], r.local[2]);
  const normal: [number, number, number] = [Math.round(wn[0]), Math.round(wn[1]), Math.round(wn[2])];
  const h = makeHit(b, cell, normal, point, r.t, null);
  if (!r.top) return h;
  // the top: on the strip, flush with its front edge (the way the slope runs down: local +Z)
  const f = fineBox(b);
  const axis = worldAxisOf(b, 2);
  const down = orientDir(b, 0, 0, 1)[axis] > 0 ? 1 : -1;
  const { flat } = slopeProfile(b);
  const lo = [f.x0, f.y0, f.z0][axis];
  const hi = [f.x1, f.y1, f.z1][axis];
  const strip = Math.round(flat * 5); // fine units: 0.2 on every axis
  if (flat > 0) {
    h.slopeTop = { axis, sign: down, edge: down > 0 ? lo + strip : hi - strip };
    return h;
  }
  // no strip (a slope one stud deep): behind it, standing at its foot
  const back: [number, number, number] = [0, 0, 0];
  back[axis] = -down;
  const bh = makeHit(b, cell, back, point, r.t, null);
  const up = normal.findIndex((v) => v !== 0);
  if (up >= 0 && up !== axis) bh.at[up] = (normal[up] > 0 ? [f.x0, f.y0, f.z0][up] : [f.x1, f.y1, f.z1][up] - 1) + 0.5;
  return bh;
}

/** `solidOnly`: pass through walk-through bricks (shots); the editor picks everything. */
export function pickGrid(world: World, ray: THREE.Ray, maxDist = 400, ignore?: Set<number>, solidOnly = false): Hit | null {
  const o = [ray.origin.x, ray.origin.y / PLATE_HEIGHT, ray.origin.z];
  const d = [ray.direction.x, ray.direction.y / PLATE_HEIGHT, ray.direction.z];
  const cell = [Math.floor(o[0]), Math.floor(o[1]), Math.floor(o[2])];
  const step = [0, 0, 0];
  const tMax = [Infinity, Infinity, Infinity];
  const tDelta = [Infinity, Infinity, Infinity];
  for (let i = 0; i < 3; i++) {
    if (d[i] > 0) {
      step[i] = 1;
      tMax[i] = (cell[i] + 1 - o[i]) / d[i];
      tDelta[i] = 1 / d[i];
    } else if (d[i] < 0) {
      step[i] = -1;
      tMax[i] = (cell[i] - o[i]) / d[i];
      tDelta[i] = -1 / d[i];
    }
  }
  let t = 0;
  let axis = -1;
  // stop at the ground plane even if the walk continues below it
  const tGround = d[1] < 0 ? -o[1] / d[1] : Infinity;
  const limit = Math.min(maxDist, tGround);
  const centreOf = (c: number[]): [number, number, number] => [c[0] * 5 + 2.5, c[1] * 2 + 1, c[2] * 5 + 2.5];
  // slopes are hit by their real shape: each tested once (a miss lets the ray through their box)
  const slopes = new Map<number, ReturnType<typeof raySlope>>();
  const slopeTest = (b: Brick) => {
    if (!slopes.has(b.id)) slopes.set(b.id, raySlope(ray.origin, ray.direction, b));
    return slopes.get(b.id)!;
  };
  for (let guard = 0; guard < 4000 && t <= limit; guard++) {
    if (world.isPartialCell(cell[0], cell[1], cell[2])) {
      // bricks covering this cell in part: the nearest exact box the ray enters inside this cell
      const tExit = Math.min(tMax[0], tMax[1], tMax[2]);
      const k = 5 * cell[0];
      const cands = world.bricksIn({ x0: k, y0: cell[1] * 2, z0: cell[2] * 5, x1: k + 5, y1: cell[1] * 2 + 2, z1: cell[2] * 5 + 5 });
      let best: { b: Brick; t: number; axis: number; sign: number; inside: boolean } | null = null;
      let bestSlope: { b: Brick; r: NonNullable<ReturnType<typeof raySlope>> } | null = null;
      for (const b of cands) {
        if (ignore?.has(b.id) || (solidOnly && b.solid === false)) continue;
        if (b.type === 'slope') {
          const rs = slopeTest(b);
          if (!rs || rs.t > tExit + 1e-9 || rs.t < t - 1e-6) continue;
          if (!best || rs.t < best.t) {
            best = { b, t: rs.t, axis: 1, sign: 1, inside: rs.inside };
            bestSlope = { b, r: rs };
          }
          continue;
        }
        const r = rayBox(ray.origin, ray.direction, b);
        if (!r || r.t > tExit + 1e-9 || r.t < t - 1e-6) continue;
        if (!best || r.t < best.t) {
          best = { b, ...r };
          bestSlope = null;
        }
      }
      if (best && best.t <= limit) {
        const c: [number, number, number] = [cell[0], cell[1], cell[2]];
        if (bestSlope) return slopeHit(bestSlope.b, c, ray, bestSlope.r);
        if (best.inside) return makeHit(best.b, c, [0, 1, 0], ray.origin.clone(), 0, null);
        const normal: [number, number, number] = [0, 0, 0];
        normal[best.axis] = best.sign;
        return makeHit(best.b, c, normal, ray.at(best.t, new THREE.Vector3()), best.t, null);
      }
    } else {
      let b = solidOnly ? world.solidAt(cell[0], cell[1], cell[2]) : world.brickAt(cell[0], cell[1], cell[2]);
      if (b && b.type === 'slope' && !ignore?.has(b.id)) {
        // a slope: its real shape (the ray may pass through the empty part of its box)
        const rs = slopeTest(b);
        if (rs && rs.t <= limit) return slopeHit(b, [cell[0], cell[1], cell[2]], ray, rs);
        b = undefined;
      }
      if (b && !ignore?.has(b.id) && axis >= 0) {
        const normal: [number, number, number] = [0, 0, 0];
        normal[axis] = -step[axis];
        return makeHit(b, [cell[0], cell[1], cell[2]], normal, ray.at(t, new THREE.Vector3()), t, centreOf(cell));
      }
      if (b && !ignore?.has(b.id) && axis < 0) {
        // camera starts inside a brick: report it with an upward normal
        return makeHit(b, [cell[0], cell[1], cell[2]], [0, 1, 0], ray.origin.clone(), 0, centreOf(cell));
      }
    }
    axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
    t = tMax[axis];
    cell[axis] += step[axis];
    tMax[axis] += tDelta[axis];
  }
  if (tGround <= maxDist) {
    const p = ray.at(tGround, new THREE.Vector3());
    const c: [number, number, number] = [Math.floor(p.x), -1, Math.floor(p.z)];
    return { brick: null, cell: c, normal: [0, 1, 0], point: p, t: tGround, plane: 0, at: [c[0] * 5 + 2.5, -1, c[2] * 5 + 2.5], lattice: [0, 0, 0], studFace: true };
  }
  return null;
}
