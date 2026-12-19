/**
 * Kinematic figure collision over the brick grid, shared by the player controller and NPCs.
 *
 * Every solid brick is a box (slopes, wheels and balls collide as their boxes), on the 0.2-stud
 * fine grid (docs/research/fine-grid.md). A figure is an upright box 1.9 x 5.2 x 1.9 studs. It steps
 * up ledges of up to one brick (on the ground), snaps down onto ground up to one plate below while
 * walking, and is pushed out along the axis it moved on. Heights are searched in 0.2 steps, which on
 * a level of whole plates gives exactly the plate results. Walk-through bricks (`solid: false`) are
 * ignored.
 */
import type * as THREE from 'three';
import { PLATE_HEIGHT } from '../world/brick';
import type { World } from '../world/world';

/** Half width of the figure's collision box. */
export const FIG_R = 0.95;
/** Height of the figure's collision box. */
export const FIG_H = 5.2;
/** Snap-down height: one plate. */
export const STEP = PLATE_HEIGHT;
const EPS = 1e-4;
/** Height grid: brick tops lie on multiples of 0.2 (fine units). */
const FINE = 0.2;

/** Anything that moves like a figure: feet position, velocity, on-the-ground flag. */
export interface KinBody {
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  grounded: boolean;
  /** Extra blockers besides the grid (moving brick bodies); feet at (x, y, z). */
  extraBlocked?(x: number, y: number, z: number): boolean;
  /**
   * Walking into something at feet (x, y, z) along `axis` at `speed` (studs/s, signed): push it if
   * it gives way (loose bricks, moving bodies; physics pushFrom). True: it gave way, so the figure
   * stays against it (keeping its speed, it follows next step) instead of climbing onto it.
   */
  pushInto?(x: number, y: number, z: number, axis: 0 | 2, speed: number): boolean;
}

/** Highest ledge a figure walks up without jumping: one brick (3 plates). */
export const STEP_UP_PLATES = 3;

/** True if a figure box with its feet at (px, py, pz) overlaps a solid cell. */
export function gridBlockedAt(world: World, px: number, py: number, pz: number): boolean {
  return world.solidBoxHit(px - FIG_R, py, pz - FIG_R, px + FIG_R, py + FIG_H, pz + FIG_R, EPS);
}

/** True if the body's box with its feet at (px, py, pz) overlaps a solid cell or an extra blocker. */
export function blockedAt(world: World, px: number, py: number, pz: number, b?: KinBody): boolean {
  return gridBlockedAt(world, px, py, pz) || (b?.extraBlocked?.(px, py, pz) ?? false);
}

/** Move along X (axis 0) or Z (axis 2) by d, stepping up to one brick or stopping at walls. Returns false if stopped. */
export function moveHorizontal(world: World, b: KinBody, d: number, axis: 0 | 2): boolean {
  if (d === 0) return true;
  const p = b.pos;
  // never move more than half a stud per check, so thin walls are not skipped
  const n = Math.ceil(Math.abs(d) / 0.45);
  const s = d / n;
  for (let k = 0; k < n; k++) {
    const nx = axis === 0 ? p.x + s : p.x;
    const nz = axis === 2 ? p.z + s : p.z;
    if (!blockedAt(world, nx, p.y, nz, b)) {
      p.x = nx;
      p.z = nz;
      continue;
    }
    // loose bricks and moving bodies that give way are pushed, not climbed
    if (b.pushInto?.(nx, p.y, nz, axis, axis === 0 ? b.vel.x : b.vel.z)) return false;
    // walk up a ledge of up to one brick (the lowest step that clears it; on the ground only)
    let stepped = false;
    if (b.grounded) {
      for (let j = 1; j <= STEP_UP_PLATES * 2 && !stepped; j++) {
        const up = j * FINE;
        if (!blockedAt(world, nx, p.y + up, nz, b) && !blockedAt(world, p.x, p.y + up, p.z, b)) {
          p.set(nx, p.y + up, nz);
          snapDown(world, b);
          stepped = true;
        }
      }
    }
    if (stepped) continue;
    // push back against the face of the blocking column
    // the nearest free 0.2 line behind the front that went in (walls lie on the fine grid)
    const c = axis === 0 ? p.x : p.z;
    const m = s > 0 ? Math.floor((c + s + FIG_R - EPS) * 5) : Math.floor((c + s - FIG_R + EPS) * 5) + 1;
    for (let k = 0; k < 4; k++) {
      const line = s > 0 ? (m - k) / 5 : (m + k) / 5;
      const edge = s > 0 ? line - FIG_R - EPS * 2 : line + FIG_R + EPS * 2;
      if (!(s > 0 ? edge > c : edge < c)) break;
      const ex = axis === 0 ? edge : p.x;
      const ez = axis === 2 ? edge : p.z;
      if (!blockedAt(world, ex, p.y, ez, b)) {
        p.x = ex;
        p.z = ez;
        break;
      }
    }
    if (axis === 0) b.vel.x = 0;
    else b.vel.z = 0;
    return false;
  }
  return true;
}

/** Move vertically by d. Returns true when the figure landed or is resting on something. */
export function moveVertical(world: World, b: KinBody, d: number): boolean {
  const p = b.pos;
  const n = Math.max(1, Math.ceil(Math.abs(d) / 0.3));
  const s = d / n;
  b.grounded = false;
  for (let k = 0; k < n; k++) {
    const ny = p.y + s;
    if (!blockedAt(world, p.x, ny, p.z, b)) {
      p.y = ny;
      continue;
    }
    if (s <= 0) {
      if (!gridBlockedAt(world, p.x, ny, p.z)) {
        // on a moving brick body: settle just above it
        let lo = ny;
        let hi = p.y;
        for (let j = 0; j < 8; j++) {
          const m = (lo + hi) / 2;
          if (blockedAt(world, p.x, m, p.z, b)) lo = m;
          else hi = m;
        }
        p.y = hi;
      } else {
        // land on the lowest free 0.2 line above the feet (the top of what is under them)
        const from = p.y;
        let landed = false;
        for (let k = Math.floor(ny / FINE + EPS) + 1; k * FINE <= from + EPS; k++) {
          if (!blockedAt(world, p.x, k * FINE, p.z, b)) {
            p.y = k * FINE;
            landed = true;
            break;
          }
        }
        if (!landed) p.y = from; // safety: stay where we were
      }
      b.vel.y = 0;
      b.grounded = true;
      return true;
    }
    // head against a ceiling: the highest free 0.2 line below it
    for (let k = Math.floor((ny + FIG_H) / FINE - EPS); ; k--) {
      const top = k * FINE - FIG_H - EPS;
      if (!(top > p.y - 1e-3)) break;
      if (!blockedAt(world, p.x, top, p.z, b)) {
        p.y = top;
        break;
      }
    }
    b.vel.y = 0;
    return false;
  }
  // resting exactly on something
  if (s <= 0 && blockedAt(world, p.x, p.y - 0.01, p.z, b)) {
    b.grounded = true;
    b.vel.y = Math.max(b.vel.y, 0);
    return true;
  }
  return false;
}

/** Walking off a one-plate ledge keeps the feet on the ground. */
export function snapDown(world: World, b: KinBody) {
  const p = b.pos;
  if (blockedAt(world, p.x, p.y - 0.01, p.z, b)) {
    b.grounded = true;
    return;
  }
  if (!blockedAt(world, p.x, p.y - STEP - 0.01, p.z, b)) return;
  const y = Math.floor((p.y - STEP) / FINE + EPS);
  for (let yy = y + 2; yy >= y; yy--) {
    const top = yy * FINE;
    if (top <= p.y + EPS && !blockedAt(world, p.x, top, p.z, b) && blockedAt(world, p.x, top - 0.01, p.z, b)) {
      p.y = top;
      b.grounded = true;
      b.vel.y = 0;
      return;
    }
  }
}

/** A swimmer climbs out onto a ledge up to this high above the water's surface (one brick). */
export const CLIMB_OUT = 1.2;

/**
 * Swimming at the surface: a ledge in front of the figure (direction dx, dz, unit) it can climb out
 * onto, with its top no higher than `maxTop` (the water's surface plus CLIMB_OUT), something solid
 * under it, room to stand on it and head room to rise to it where the figure is. Returns the ledge's
 * top (feet height there) or null.
 */
export function ledgeAhead(world: World, b: KinBody, dx: number, dz: number, maxTop: number): number | null {
  const p = b.pos;
  const fx = p.x + dx * (FIG_R + 0.5);
  const fz = p.z + dz * (FIG_R + 0.5);
  const lo = Math.ceil((p.y + 0.2) / FINE - EPS);
  const hi = Math.floor((maxTop + EPS) / FINE);
  for (let k = lo; k <= hi; k++) {
    const y = k * FINE;
    if (blockedAt(world, fx, y, fz, b)) continue;
    // free here: a ledge only with something under it (else open water), and room to rise to it
    if (!blockedAt(world, fx, y - 0.05, fz, b) || blockedAt(world, p.x, y, p.z, b)) return null;
    return y;
  }
  return null;
}
