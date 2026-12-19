/**
 * Brick data model.
 *
 * Grid: X and Z in studs, Y in plates (1 plate = 0.4 world units, 1 brick = 3 plates).
 * 1 world unit = 1 stud = 8 mm. A brick record stores its minimum corner on that grid.
 *
 * Fine grid (docs/research/fine-grid.md): positions and sizes may be fractional, in steps of 0.2
 * stud on every axis (x, z, sx, sz multiples of 0.2; y, sy multiples of 0.5 plate). One "fine
 * unit" is 0.2 world units: 5 per stud, 2 per plate. cloneBrickData keeps the values canonical.
 *
 * Sizes are LOCAL (sx along the brick's own X, sz along its own Z). `rot` turns the brick about Y in
 * 90-degree steps and `tilt` (0..5) tips it first, which gives all 24 axis-aligned orientations:
 * orientation = Ry(rot) * T(tilt). Box-shaped bricks (brick, plate) are always kept at rot 0 and
 * tilt 0 with their sizes swapped (and surfaces moved) instead, so they never need a rotation. Use
 * footprint() for the world-space extent.
 */

import { cloneProps, type SpecialKind, type SpecialProps } from './specials';

export const PLATE_HEIGHT = 0.4;
export const BRICK_PLATES = 3;
/** Studs each way at most (a baseplate can be one plate up to this size). */
export const MAX_FOOTPRINT = 512;
export const MAX_PLATES = 96;

export type BrickType = 'brick' | 'plate' | 'slope' | 'wheel' | 'ball';
export const BRICK_TYPES: BrickType[] = ['brick', 'plate', 'slope', 'wheel', 'ball'];

/** Surface ids double as layer indices in the surface texture array. */
export enum Surface {
  Smooth = 0,
  Studs = 1,
  Inlet = 2,
  Weld = 3,
  Hinge = 4,
  Motor = 5,
  /** Internal: the gritty texture on slope faces. Not paintable. */
  Grit = 6,
  /** A hollow stud: stud and inlet in one (figure hands). */
  Universal = 7,
}
export const SURFACE_LAYERS = 8;

/** Face order used everywhere: +X, -X, +Y (top), -Y (bottom), +Z, -Z. */
export enum Face {
  PX = 0,
  NX = 1,
  PY = 2,
  NY = 3,
  PZ = 4,
  NZ = 5,
}

export type Surfaces = [Surface, Surface, Surface, Surface, Surface, Surface];

export interface Brick {
  id: number;
  type: BrickType;
  /** Minimum corner: studs, plates, studs. */
  x: number;
  y: number;
  z: number;
  /** Local size: studs, plates, studs. */
  sx: number;
  sy: number;
  sz: number;
  /** Quarter turns about +Y (0..3). Always 0 for brick and plate. */
  rot: number;
  /**
   * Tip applied before `rot` (0..5, undefined = 0 = upright): local +Y goes to +Y, -X, -Y, +X, +Z, -Z.
   * Always absent for brick and plate (their sizes and surfaces are turned instead).
   */
  tilt?: number;
  /** Index into the level palette. */
  color: number;
  /** 0..1; 1 is opaque. */
  opacity: number;
  /** Per-face surface, in Face order (world faces for boxes, local faces otherwise). */
  surfaces: Surfaces;
  /** Players cannot select or change a locked brick in play mode; the author still can in edit mode. */
  locked: boolean;
  /**
   * Gravity anchor. Undefined or true: anchored, held in place. False: loose, so physics may move it
   * (it falls unless welded or stud-joined to something that holds it).
   */
  anchored?: boolean;
  /** Special behaviour (world/specials.ts); undefined = a plain brick. */
  kind?: SpecialKind;
  /** The special's settings (only with `kind`). */
  props?: SpecialProps;
  /** Collision. Undefined or true: solid. False: players and shots pass through. */
  solid?: boolean;
  /**
   * Motor speed per face in rad/s (face order as `surfaces`), used where that face is a Motor.
   * Positive turns the part attached to the face counter-clockwise as seen looking at the face.
   * Undefined = DEFAULT_MOTOR_SPEED on every face (levels from before motor speeds).
   */
  motor?: number[];
}

export type BrickData = Omit<Brick, 'id'>;

/** Motor speed (rad/s) of a Motor face with no speed set, and the Surface tool's range. */
export const DEFAULT_MOTOR_SPEED = 4;
export const MAX_MOTOR_SPEED = 10;

/** Speed of a brick's motor face (face as stored: world face for boxes, local otherwise). */
export function motorSpeed(b: Pick<Brick, 'motor'>, face: Face): number {
  const v = b.motor?.[face];
  return typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_MOTOR_SPEED;
}

/** A clean per-face motor speed list (6 finite numbers within range), or undefined. */
export function cleanMotor(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length !== 6) return undefined;
  return v.map((x) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(-MAX_MOTOR_SPEED, Math.min(MAX_MOTOR_SPEED, x)) : DEFAULT_MOTOR_SPEED));
}

export function defaultSurfaces(): Surfaces {
  return [Surface.Smooth, Surface.Smooth, Surface.Studs, Surface.Inlet, Surface.Smooth, Surface.Smooth];
}

export function isOpaque(b: BrickData): boolean {
  return b.opacity >= 0.999;
}

export function isBox(t: BrickType): boolean {
  return t === 'brick' || t === 'plate';
}

// ---------------------------------------------------------------- fine grid

/** Fine units per stud (x, z) and per plate (y): one fine unit is 0.2 world units on every axis. */
export const FINE_PER_STUD = 5;
export const FINE_PER_PLATE = 2;
/** World units per fine unit. */
export const FINE = 0.2;
/** Fine units per grid unit, by axis (x studs, y plates, z studs). */
export const FINE_AXIS = [FINE_PER_STUD, FINE_PER_PLATE, FINE_PER_STUD] as const;

/** Snap studs to the 0.2 grid (canonical double). */
export const q5 = (v: number) => Math.round(v * 5) / 5;
/** Snap plates to the half-plate grid. */
export const q2 = (v: number) => Math.round(v * 2) / 2;
/** Grid units (studs / plates) on `axis` to fine units, and back. */
export const toFine = (v: number, axis: number) => Math.round(v * FINE_AXIS[axis]);
export const fromFine = (f: number, axis: number) => (axis === 1 ? f / 2 : f / 5);

// ---------------------------------------------------------------- orientation

/** A 3x3 integer rotation, row-major: world = M * local. */
export type Mat3 = readonly number[];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const RY = (r: number): Mat3 => {
  switch (r & 3) {
    case 1:
      return [0, 0, -1, 0, 1, 0, 1, 0, 0]; // (x, y, z) -> (-z, y, x), as rotateDir
    case 2:
      return [-1, 0, 0, 0, 1, 0, 0, 0, -1];
    case 3:
      return [0, 0, 1, 0, 1, 0, -1, 0, 0];
    default:
      return IDENTITY;
  }
};
/** The six tips (local +Y to +Y, -X, -Y, +X, +Z, -Z). */
const TILTS: Mat3[] = [
  IDENTITY,
  [0, -1, 0, 1, 0, 0, 0, 0, 1], // Rz(+90): (x, y, z) -> (-y, x, z)
  [-1, 0, 0, 0, -1, 0, 0, 0, 1], // Rz(180)
  [0, 1, 0, -1, 0, 0, 0, 0, 1], // Rz(-90): (x, y, z) -> (y, -x, z)
  [1, 0, 0, 0, 0, -1, 0, 1, 0], // Rx(+90): (x, y, z) -> (x, -z, y)
  [1, 0, 0, 0, 0, 1, 0, -1, 0], // Rx(-90): (x, y, z) -> (x, z, -y)
];

export function mulMat(a: Mat3, b: Mat3): Mat3 {
  const o = new Array<number>(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
}
export function transpose(a: Mat3): Mat3 {
  return [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
}
export function mulVec(m: Mat3, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}
const sameMat = (a: Mat3, b: Mat3) => a.every((v, i) => v === b[i]);

/** The 24 orientations, index rot + 4 * tilt. */
export const ORIENTS: Mat3[] = [];
for (let t = 0; t < 6; t++) for (let r = 0; r < 4; r++) ORIENTS.push(mulMat(RY(r), TILTS[t]));

/** World = M * local for a brick's rot and tilt. */
export function orientMat(b: Pick<Brick, 'rot'> & { tilt?: number }): Mat3 {
  return ORIENTS[((b.rot ?? 0) & 3) + 4 * (b.tilt ?? 0)] ?? IDENTITY;
}

/** rot and tilt of a rotation matrix (one of the 24). */
export function orientOf(m: Mat3): { rot: number; tilt: number } {
  const i = ORIENTS.findIndex((o) => sameMat(o, m));
  return i < 0 ? { rot: 0, tilt: 0 } : { rot: i & 3, tilt: i >> 2 };
}

/** Quarter turn about a world axis (0 x, 1 y, 2 z), counter-clockwise looking down the axis for dir 1. */
export function axisTurn(axis: number, dir: 1 | -1 | 2): Mat3 {
  const q = dir === 2 ? 2 : dir === 1 ? 1 : 3;
  let m: Mat3 = IDENTITY;
  const one: Mat3 = axis === 0 ? [1, 0, 0, 0, 0, -1, 0, 1, 0] : axis === 1 ? [0, 0, 1, 0, 1, 0, -1, 0, 0] : [0, -1, 0, 1, 0, 0, 0, 0, 1];
  for (let i = 0; i < q; i++) m = mulMat(one, m);
  return m;
}

/** Rotate a local direction by the brick's full orientation. */
export function orientDir(b: Pick<Brick, 'rot'> & { tilt?: number }, dx: number, dy: number, dz: number): [number, number, number] {
  if (!b.tilt) return rotateDir(b.rot, dx, dy, dz);
  return mulVec(orientMat(b), dx, dy, dz);
}

/** Unit direction of each face (Face order). */
export const FACE_DIR: [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
/** The face whose direction is (dx, dy, dz) (rounded). */
export function faceOfDir(dx: number, dy: number, dz: number): Face {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const az = Math.abs(dz);
  if (ax >= ay && ax >= az) return dx > 0 ? Face.PX : Face.NX;
  if (ay >= az) return dy > 0 ? Face.PY : Face.NY;
  return dz > 0 ? Face.PZ : Face.NZ;
}
/** World face a brick's local face points along (boxes: the same face). */
export function worldFaceOf(b: Pick<Brick, 'type' | 'rot'> & { tilt?: number }, local: Face): Face {
  if (isBox(b.type)) return local;
  const d = FACE_DIR[local];
  const w = orientDir(b, d[0], d[1], d[2]);
  return faceOfDir(w[0], w[1], w[2]);
}
/** Local face of a brick that points along a world face (boxes: the same face). */
export function localFaceOf(b: Pick<Brick, 'type' | 'rot'> & { tilt?: number }, world: Face): Face {
  if (isBox(b.type)) return world;
  const d = FACE_DIR[world];
  const l = mulVec(transpose(orientMat(b)), d[0], d[1], d[2]);
  return faceOfDir(l[0], l[1], l[2]);
}

/** World-space size in grid units: [x studs, y plates, z studs]. */
export function footprint(b: Pick<Brick, 'sx' | 'sy' | 'sz' | 'rot'> & { tilt?: number }): [number, number, number] {
  if (!b.tilt) return b.rot % 2 === 1 ? [b.sz, b.sy, b.sx] : [b.sx, b.sy, b.sz];
  const f = fineSize(b);
  return [f[0] / 5, f[1] / 2, f[2] / 5];
}

/** World-space size in fine units (integers). */
export function fineSize(b: Pick<Brick, 'sx' | 'sy' | 'sz' | 'rot'> & { tilt?: number }): [number, number, number] {
  const l = [Math.round(b.sx * 5), Math.round(b.sy * 2), Math.round(b.sz * 5)];
  if (!b.tilt) return b.rot % 2 === 1 ? [l[2], l[1], l[0]] : [l[0], l[1], l[2]];
  const m = orientMat(b);
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) out[i] = Math.abs(m[i * 3]) * l[0] + Math.abs(m[i * 3 + 1]) * l[1] + Math.abs(m[i * 3 + 2]) * l[2];
  return out;
}

/** World axis a brick's local axis (0 x, 1 y, 2 z) lies along. */
export function worldAxisOf(b: Pick<Brick, 'rot'> & { tilt?: number }, local: number): number {
  const d = [0, 0, 0];
  d[local] = 1;
  const w = orientDir(b, d[0], d[1], d[2]);
  return Math.abs(w[0]) > 0.5 ? 0 : Math.abs(w[1]) > 0.5 ? 1 : 2;
}

/** Map a point in brick-local units (studs, world units up, studs) to world units. */
export function localToWorld(b: Brick, lx: number, ly: number, lz: number): [number, number, number] {
  if (b.tilt) {
    // turn about the box centre: local centre -> world centre
    const [fx, fy, fz] = fineSize(b);
    const r = mulVec(orientMat(b), lx - b.sx / 2, ly - (b.sy * PLATE_HEIGHT) / 2, lz - b.sz / 2);
    return [b.x + (fx * FINE) / 2 + r[0], b.y * PLATE_HEIGHT + (fy * FINE) / 2 + r[1], b.z + (fz * FINE) / 2 + r[2]];
  }
  const y = b.y * PLATE_HEIGHT + ly;
  switch (b.rot & 3) {
    case 1:
      return [b.x + (b.sz - lz), y, b.z + lx];
    case 2:
      return [b.x + (b.sx - lx), y, b.z + (b.sz - lz)];
    case 3:
      return [b.x + lz, y, b.z + (b.sx - lx)];
    default:
      return [b.x + lx, y, b.z + lz];
  }
}

/** Rotate a local direction the same way as localToWorld. */
export function rotateDir(rot: number, dx: number, dy: number, dz: number): [number, number, number] {
  switch (rot & 3) {
    case 1:
      return [-dz, dy, dx];
    case 2:
      return [-dx, dy, -dz];
    case 3:
      return [dz, dy, -dx];
    default:
      return [dx, dy, dz];
  }
}

/** Surfaces of a box turned a quarter turn the same way (+X goes to +Z). */
export function rotateSurfacesQuarter<T extends unknown[]>(s: T): T {
  const r = [...s] as T;
  r[Face.PZ] = s[Face.PX];
  r[Face.NX] = s[Face.PZ];
  r[Face.NZ] = s[Face.NX];
  r[Face.PX] = s[Face.NZ];
  return r;
}

/**
 * Snap a size to what the type allows. Wheels and balls are round: even diameter, matching height.
 * `fine`: boxes may take 0.2-stud / half-plate sizes (sideways parts), others stay whole.
 */
export function constrainSize(type: BrickType, sx: number, sy: number, sz: number, fine = false): [number, number, number] {
  const c = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  if (fine && isBox(type)) {
    const f5 = (v: number) => Math.max(0.2, Math.min(MAX_FOOTPRINT, q5(v)));
    if (type === 'plate') return [f5(sx), 1, f5(sz)];
    return [f5(sx), Math.max(0.5, Math.min(MAX_PLATES, q2(sy))), f5(sz)];
  }
  switch (type) {
    case 'plate':
      return [c(sx, 1, MAX_FOOTPRINT), 1, c(sz, 1, MAX_FOOTPRINT)];
    case 'wheel': {
      const d = Math.max(2, Math.min(16, Math.round(sz / 2) * 2));
      return [c(sx, 1, 8), d * 2.5, d];
    }
    case 'ball': {
      const d = Math.max(2, Math.min(16, Math.round(sx / 2) * 2));
      return [d, d * 2.5, d];
    }
    case 'slope':
      return [c(sx, 1, MAX_FOOTPRINT), c(sy, 1, MAX_PLATES), c(sz, 1, MAX_FOOTPRINT)];
    default:
      return [c(sx, 1, MAX_FOOTPRINT), c(sy, 1, MAX_PLATES), c(sz, 1, MAX_FOOTPRINT)];
  }
}

/** Copy of a brick record, with its position and size snapped to the fine grid (canonical values). */
export function cloneBrickData(b: BrickData): BrickData {
  return {
    type: b.type,
    x: q5(b.x),
    y: q2(b.y),
    z: q5(b.z),
    sx: q5(b.sx),
    sy: q2(b.sy),
    sz: q5(b.sz),
    rot: b.rot,
    ...(b.tilt ? { tilt: b.tilt } : {}),
    color: b.color,
    opacity: b.opacity,
    surfaces: [...b.surfaces] as Surfaces,
    locked: b.locked,
    ...(b.anchored === false ? { anchored: false } : {}),
    ...(b.kind ? { kind: b.kind, props: cloneProps(b.props) } : {}),
    ...(b.solid === false ? { solid: false } : {}),
    ...(b.motor ? { motor: [...b.motor] } : {}),
  };
}

export function stripId(b: Brick): BrickData {
  return cloneBrickData(b);
}
