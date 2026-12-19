/**
 * Geometry helpers for characters and accessories. Everything is faceted (flat normals) to match
 * the chamfered, octagonal Octabrikkian concept art. Units are studs.
 *
 * Shapes are made as convex hulls of their corner points (three's ConvexGeometry), then given the
 * vertex attributes the fixed-function brick shader expects (toFF).
 */
import * as THREE from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type RGB = [number, number, number];

/** Special surface ids understood by the shader for character parts. */
export const SURF_PLAIN = 0;
/** Fullbright: drawn at paint colour, ignoring lighting (beam blades, lamps). */
export const SURF_FULLBRIGHT = 15;

function hull(points: THREE.Vector3[]): THREE.BufferGeometry {
  const g = new ConvexGeometry(points);
  const flat = g.index ? g.toNonIndexed() : g;
  flat.computeVertexNormals();
  return flat;
}

/** Box w x h x d centred on the origin with every edge chamfered by c. */
export function chamferedBox(w: number, h: number, d: number, c: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const x = w / 2;
  const y = h / 2;
  const z = d / 2;
  c = Math.min(c, x * 0.99, y * 0.99, z * 0.99);
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        pts.push(new THREE.Vector3(sx * x, sy * (y - c), sz * (z - c)));
        pts.push(new THREE.Vector3(sx * (x - c), sy * y, sz * (z - c)));
        pts.push(new THREE.Vector3(sx * (x - c), sy * (y - c), sz * z));
      }
  return hull(pts);
}

/**
 * Box with separate chamfers: `cv` on the four vertical edges, `ct` on the top edges, `cb` on the
 * bottom edges. Useful for torsos and legs that should stand flat.
 */
export function chamferedBox3(w: number, h: number, d: number, cv: number, ct: number, cb: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const x = w / 2;
  const y = h / 2;
  const z = d / 2;
  for (const sy of [-1, 1]) {
    const ch = sy > 0 ? ct : cb;
    const yy = sy * y;
    const yin = sy * (y - ch);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        // ring at the chamfer line: vertical-edge chamfer only
        pts.push(new THREE.Vector3(sx * x, yin, sz * (z - cv)), new THREE.Vector3(sx * (x - cv), yin, sz * z));
        // top/bottom face corner, pulled in by both chamfers
        pts.push(new THREE.Vector3(sx * (x - ch), yy, sz * (z - Math.max(cv, ch))), new THREE.Vector3(sx * (x - Math.max(cv, ch)), yy, sz * (z - ch)));
      }
  }
  return hull(pts);
}

/** Regular n-gon prism along Y, centred, with circumradius r. Flats face the axes when phase = π/n. */
export function prism(sides: number, r: number, h: number, phase = Math.PI / sides): THREE.BufferGeometry {
  return frustum(sides, r, r, h, phase);
}

/** n-gon frustum along Y: bottom radius r0 at -h/2, top radius r1 at +h/2. */
export function frustum(sides: number, r0: number, r1: number, h: number, phase = Math.PI / sides): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let k = 0; k < sides; k++) {
    const a = phase + (k * Math.PI * 2) / sides;
    pts.push(new THREE.Vector3(r0 * Math.cos(a), -h / 2, r0 * Math.sin(a)));
    if (r1 > 1e-4) pts.push(new THREE.Vector3(r1 * Math.cos(a), h / 2, r1 * Math.sin(a)));
  }
  if (r1 <= 1e-4) pts.push(new THREE.Vector3(0, h / 2, 0));
  return hull(pts);
}

/**
 * Faceted dome (upper part of a sphere-ish shape) along +Y: `sides` around, `rings` up. Base at
 * y = 0 with radius r, top at y = height. Optional squash in Z for oval domes.
 */
export function dome(sides: number, rings: number, r: number, height: number, zScale = 1): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = (i / rings) * (Math.PI / 2);
    const rr = r * Math.cos(t);
    const y = height * Math.sin(t);
    if (i === rings) {
      pts.push(new THREE.Vector3(0, y, 0));
      break;
    }
    for (let k = 0; k < sides; k++) {
      const a = Math.PI / sides + (k * Math.PI * 2) / sides;
      pts.push(new THREE.Vector3(rr * Math.cos(a), y, rr * Math.sin(a) * zScale));
    }
  }
  return hull(pts);
}

/** Convex hull of arbitrary points (for one-off faceted shapes). */
export function convex(points: [number, number, number][]): THREE.BufferGeometry {
  return hull(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
}

/**
 * Extrude a 2D outline (x, y pairs, in the XY plane) along Z by `depth`, centred on z = 0.
 * Non-convex outlines are fine (blades, hat brims). Flat-shaded.
 */
export function extrude(outline: [number, number][], depth: number, bevel = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 1,
  });
  g.translate(0, 0, -depth / 2);
  const flat = g.toNonIndexed();
  flat.deleteAttribute('uv');
  flat.computeVertexNormals();
  return flat;
}

export interface DecalProjection {
  /** Bounds of the projected rectangle in the part's local XY plane. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Faces whose normal has z above this get the decal (front faces). */
  minNz: number;
}

/**
 * Give a geometry the attributes the fixed-function shader expects: paint colour (+ alpha),
 * surface id, no bevel data, and optionally a front-projected decal.
 */
export function toFF(g: THREE.BufferGeometry, rgb: RGB, opts: { alpha?: number; surface?: number; decal?: DecalProjection } = {}): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  if (geo.getAttribute('uv')) geo.deleteAttribute('uv');
  const n = geo.getAttribute('position').count;
  const col = new Uint8Array(n * 4);
  const surf = new Float32Array(n).fill(opts.surface ?? SURF_PLAIN);
  const fuv = new Float32Array(n * 4);
  const tan = new Float32Array(n * 3);
  const dec = new Float32Array(n * 3);
  const a = Math.round((opts.alpha ?? 1) * 255);
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  for (let i = 0; i < n; i++) {
    col.set([rgb[0], rgb[1], rgb[2], a], i * 4);
    const d = opts.decal;
    if (d && nrm.getZ(i) > d.minNz) {
      dec[i * 3] = (pos.getX(i) - d.x0) / (d.x1 - d.x0);
      dec[i * 3 + 1] = (pos.getY(i) - d.y0) / (d.y1 - d.y0);
      dec[i * 3 + 2] = 1;
    }
  }
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 4, true));
  geo.setAttribute('aSurface', new THREE.BufferAttribute(surf, 1));
  geo.setAttribute('aFaceUV', new THREE.BufferAttribute(fuv, 4));
  geo.setAttribute('aTangent', new THREE.BufferAttribute(tan, 3));
  geo.setAttribute('aDecal', new THREE.BufferAttribute(dec, 3));
  return geo;
}

/** Merge several toFF'd geometries into one. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const m = mergeGeometries(parts, false);
  if (!m) throw new Error('merge: incompatible geometries');
  return m;
}

/** Hex string helper for palettes in accessory code: '#c4281c' -> [196, 40, 28]. */
export function hex(h: string): RGB {
  const v = parseInt(h.replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export interface SurfaceRule {
  /** Which flat faces get the surface, by their (unit) normal. */
  test: (nx: number, ny: number, nz: number) => boolean;
  surface: number;
  /** Texture coordinates in stud units (one texture cell per stud). */
  u: (x: number, y: number, z: number) => number;
  v: (x: number, y: number, z: number) => number;
}

/**
 * Give some faces of a toFF'd, non-indexed, flat-shaded geometry a brick surface texture
 * (studs, inlets, weld...). The first matching rule wins per triangle.
 */
export function surfaceFaces(g: THREE.BufferGeometry, rules: SurfaceRule[]): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const surf = g.getAttribute('aSurface');
  const fuv = g.getAttribute('aFaceUV');
  for (let i = 0; i < pos.count; i += 3) {
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);
    const r = rules.find((q) => q.test(nx, ny, nz));
    if (!r) continue;
    for (let k = i; k < i + 3; k++) {
      surf.setX(k, r.surface);
      fuv.setXYZW(k, r.u(pos.getX(k), pos.getY(k), pos.getZ(k)), r.v(pos.getX(k), pos.getY(k), pos.getZ(k)), 0, 0);
    }
  }
  surf.needsUpdate = true;
  fuv.needsUpdate = true;
  return g;
}
