/**
 * Picking bricks of moving bodies (play-mode physics on the host, netplay's drawn bodies on a
 * member), so the building tools reach every brick of a driving car like any brick in the grid.
 *
 * A body keeps its bricks' records at the grid places they had when the body formed (its "grid
 * frame"), drawn through one transform: world = pose * translate(-ref). A pick turns the mouse ray
 * into that frame and walks the body's own little grid (edit/picking.ts), so the hit has the exact
 * face, normal and snapping data of a grid hit, in the body's frame. The tools then do all their
 * maths in that frame (stretch drags, handles, fits) and draw outlines and previews through the
 * frame's matrix.
 */
import * as THREE from 'three';
import type { World } from '../world/world';
import { Hit, pickGrid } from '../edit/picking';

export interface BodyPicker {
  /** The nearest brick of a moving body under the ray (within maxDist): the hit in that body's grid frame. */
  pick(ray: THREE.Ray, maxDist: number): { hit: Hit; world: World } | null;
  /** Grid frame to world, as drawn now, for the body holding brick `id` (null: the brick is in no body). */
  frameOf(id: number): THREE.Matrix4 | null;
  /** The body's bricks at their grid places (the Copier's connected group), or null. */
  worldOf(id: number): World | null;
}

/** A body as the picker sees it: its drawn group (pose), reference point, bounding radius and bricks. */
export interface PickBody {
  group: THREE.Object3D;
  ref: THREE.Vector3;
  radius: number;
  world(): World;
}

const ONE = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _p = new THREE.Vector3();

/** Grid frame to world for a body drawn by `group` with reference point `ref`. */
export function frameMatrix(group: THREE.Object3D, ref: THREE.Vector3, out = new THREE.Matrix4()): THREE.Matrix4 {
  return out.compose(group.position, group.quaternion, ONE).multiply(_m.makeTranslation(-ref.x, -ref.y, -ref.z));
}

/** The nearest brick hit among `bodies` (bounding spheres first, then each body's own grid walk). */
export function pickBodies(bodies: Iterable<PickBody>, ray: THREE.Ray, maxDist: number): { hit: Hit; world: World } | null {
  let best: { hit: Hit; world: World } | null = null;
  let bestT = maxDist;
  const inv = new THREE.Matrix4();
  for (const b of bodies) {
    _sphere.set(b.group.position, b.radius + 0.5);
    if (!ray.intersectSphere(_sphere, _p)) continue;
    const tIn = Math.max(0, _p.distanceTo(ray.origin) - 0.01);
    if (tIn > bestT) continue;
    const tOut = Math.min(bestT, tIn + 2 * _sphere.radius + 0.1);
    // start the walk where the ray enters the sphere: the body's grid is small, the camera far
    inv.copy(frameMatrix(b.group, b.ref)).invert();
    const start = ray.at(tIn, new THREE.Vector3());
    const local = new THREE.Ray(start, ray.direction.clone()).applyMatrix4(inv);
    const w = b.world();
    const h = pickGrid(w, local, tOut - tIn);
    if (!h?.brick) continue;
    const t = tIn + h.t;
    if (t >= bestT) continue;
    bestT = t;
    h.t = t;
    best = { hit: h, world: w };
  }
  return best;
}
