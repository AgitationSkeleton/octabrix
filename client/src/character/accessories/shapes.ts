/**
 * Small shape helpers shared by the hat and tool modules: octagonal head-fitting rings and shells,
 * and rods between two points. Everything is faceted, like the rest of the figure.
 */
import * as THREE from 'three';
import { HEAD_CHAMFER, HEAD_D, HEAD_W } from '../headDims';
import { convex, frustum } from '../geometry';

export type P3 = [number, number, number];

/** Chamfered rectangle (irregular octagon) in XZ: half width a, half depth b, 45° corner cut c. */
export interface Oct {
  a: number;
  b: number;
  c: number;
}

/** The head's horizontal section (between its top and bottom chamfers). */
export const HEAD_OCT: Oct = { a: HEAD_W / 2, b: HEAD_D / 2, c: HEAD_CHAMFER };

/** Offset an octagon outward by d (all eight edges move out by d). */
export function grow(o: Oct, d: number): Oct {
  return { a: o.a + d, b: o.b + d, c: o.c + d * (2 - Math.SQRT2) };
}

/**
 * The eight corners at height y, counter-clockwise from above, starting on the right front.
 * Side i runs from corner i to corner i + 1:
 *   0 front-right cut, 1 front, 2 front-left cut, 3 left, 4 back-left cut, 5 back, 6 back-right cut, 7 right.
 */
export function ring(o: Oct, y: number): P3[] {
  const { a, b, c } = o;
  return [
    [a, y, b - c], [a - c, y, b], [-(a - c), y, b], [-a, y, b - c],
    [-a, y, -(b - c)], [-(a - c), y, -b], [a - c, y, -b], [a, y, -(b - c)],
  ];
}

const lerp3 = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];

/** A point part-way (f in 0..1) along side i of an octagon at height y. */
export function sidePoint(o: Oct, y: number, side: number, f: number): P3 {
  const r = ring(o, y);
  return lerp3(r[side], r[(side + 1) % 8], f);
}

/** Solid convex hull of several octagon rings, plus optional extra points (apex etc.). */
export function rings(list: [Oct, number][], extra: P3[] = []): THREE.BufferGeometry {
  return convex([...list.flatMap(([o, y]) => ring(o, y)), ...extra]);
}

/**
 * One wall slab of an octagonal shell: side `side`, from fraction f0 to f1 along it, between
 * inner octagon o0 at y0 and o1 at y1, with thickness t (outer = inner grown by t).
 */
export function slab(o0: Oct, y0: number, o1: Oct, y1: number, t: number, side: number, f0 = 0, f1 = 1): THREE.BufferGeometry {
  const pts: P3[] = [];
  for (const [o, y] of [[o0, y0], [o1, y1]] as [Oct, number][])
    for (const oo of [o, grow(o, t)]) pts.push(sidePoint(oo, y, side, f0), sidePoint(oo, y, side, f1));
  return convex(pts);
}

/** Several shell sides at once (full width each). */
export function shell(o0: Oct, y0: number, o1: Oct, y1: number, t: number, sides: number[]): THREE.BufferGeometry[] {
  return sides.map((s) => slab(o0, y0, o1, y1, t, s));
}

/** n-sided rod (or taper, if r1 is given) from p to q. */
export function rod(p: P3, q: P3, r: number, r1 = r, sides = 8): THREE.BufferGeometry {
  const a = new THREE.Vector3(...p);
  const b = new THREE.Vector3(...q);
  const dir = b.clone().sub(a);
  const g = frustum(sides, r, r1, dir.length());
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const m = a.add(b).multiplyScalar(0.5);
  g.translate(m.x, m.y, m.z);
  return g;
}

/** Faceted ball (two octagonal frustums back to back) at c with radius r. */
export function knob(c: P3, r: number): THREE.BufferGeometry {
  const pts: P3[] = [];
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    for (const [rr, y] of [[r * 0.6, -r], [r, -r * 0.4], [r, r * 0.4], [r * 0.6, r]])
      pts.push([c[0] + rr * Math.cos(a), c[1] + y, c[2] + rr * Math.sin(a)]);
  }
  return convex(pts);
}
