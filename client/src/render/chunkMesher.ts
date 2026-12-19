/**
 * Builds merged meshes per 16x16-stud chunk: one opaque and one transparent mesh, plus the list of
 * exposed studs (for the near-camera 3D stud pass). Pure: no three.js, so it runs in a Web Worker
 * and returns transferable typed arrays.
 *
 * Boxes (brick, plate):
 *  - faces split into tiles of at most 4 studs x 3 plates, so per-vertex (Gouraud) lighting from
 *    point lights stays acceptable on big faces and partly covered faces cull per tile;
 *  - a tile is dropped when every grid cell directly outside it is filled by an opaque brick
 *    (a coverage test, as 2000s brick games did).
 * Slopes, wheels and balls are built in brick-local space and turned by their orientation (rot and
 * tilt); they are not culled. Bricks may sit on the 0.2-stud fine grid: tiles run from the brick's
 * own corner and coverage is tested on fine boxes (World.covered).
 *
 * Special bricks (world/specials.ts) carry a per-vertex effect attribute (`fx`: code, parameter,
 * glow, top flag) that the shader turns into lava, water, teleporter, jump pad and spawn looks.
 * Lava and water are tiled per stud so their tops can heave (vertices with the top flag move);
 * faces between touching bricks of the same liquid are dropped, and liquids never hide other
 * bricks' faces (their surface dips below the brick top). Seats get a backrest.
 */
import { Brick, Face, PLATE_HEIGHT, Surface, footprint, isBox, isOpaque, localFaceOf, localToWorld, orientDir, worldFaceOf } from '../world/brick';
import { FineBox, World, fineBox } from '../world/world';
import { fxOf, prop } from '../world/specials';

type V3 = [number, number, number];

export interface MeshArrays {
  pos: Float32Array;
  nrm: Float32Array;
  /** World direction of the face's u axis (for soft bevels); zero where there is none. */
  tan: Float32Array;
  col: Uint8Array;
  surf: Float32Array;
  fuv: Float32Array;
  idx: Uint32Array;
  /** Special-brick effect per vertex (code, parameter, glow, top flag); only if the mesh has specials. */
  fx?: Float32Array;
}

export interface ChunkMesh {
  opaque: MeshArrays | null;
  alpha: MeshArrays | null;
  /** STUD_STRIDE floats per exposed stud: x, y, z (stud base centre, world units), r, g, b (0..1), face (Face the stud points along). */
  studs: Float32Array;
  /** Hinge / motor stubs merged into the meshes, JOINT_STRIDE floats each (see jointStubs). */
  joints: Float32Array;
}

class GeoBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  tan: number[] = [];
  col: number[] = [];
  surf: number[] = [];
  fuv: number[] = [];
  idx: number[] = [];
  fx: number[] = [];
  /** Effect of the brick being emitted (null = none); vertices before the first effect get zeros. */
  curFx: [number, number, number] | null = null;
  private hasFx = false;

  vert(p: V3, n: V3, rgba: number[], surface: number, uv: [number, number], size: [number, number], t: V3 = [0, 0, 0], top = 0): number {
    if (this.curFx && !this.hasFx) {
      this.hasFx = true;
      for (let i = 0; i < this.pos.length / 3; i++) this.fx.push(0, 0, 0, 0);
    }
    if (this.hasFx) {
      const f = this.curFx;
      if (f) this.fx.push(f[0], f[1], f[2], top);
      else this.fx.push(0, 0, 0, 0);
    }
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.tan.push(t[0], t[1], t[2]);
    this.col.push(rgba[0], rgba[1], rgba[2], rgba[3]);
    this.surf.push(surface);
    this.fuv.push(uv[0], uv[1], size[0], size[1]);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  build(): MeshArrays | null {
    if (this.idx.length === 0) return null;
    return {
      pos: new Float32Array(this.pos),
      nrm: new Float32Array(this.nrm),
      tan: new Float32Array(this.tan),
      col: new Uint8Array(this.col),
      surf: new Float32Array(this.surf),
      fuv: new Float32Array(this.fuv),
      idx: new Uint32Array(this.idx),
      ...(this.hasFx ? { fx: new Float32Array(this.fx) } : {}),
    };
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (o: V3, d: V3, s: number): V3 => [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** UV basis for a planar face: texture coords in stud units, plus face size for edge darkening. */
interface UVBasis {
  o: V3;
  u: V3;
  v: V3;
  size: [number, number];
}

/** Emits polygons given in brick-local space, transformed to world space by the brick's rotation. */
class LocalEmitter {
  constructor(
    private g: GeoBuilder,
    private b: Brick,
    private rgba: number[],
  ) {}

  /** Convex polygon; winding is fixed up to face the given normal. */
  poly(pts: V3[], n: V3, surface: number, uv: UVBasis | null, rgba = this.rgba) {
    const p = pts.filter((q, i) => {
      const r = pts[(i + pts.length - 1) % pts.length];
      return Math.abs(q[0] - r[0]) + Math.abs(q[1] - r[1]) + Math.abs(q[2] - r[2]) > 1e-6;
    });
    if (p.length < 3) return;
    // Newell normal decides the winding
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const c = p[(i + 1) % p.length];
      nx += (a[1] - c[1]) * (a[2] + c[2]);
      ny += (a[2] - c[2]) * (a[0] + c[0]);
      nz += (a[0] - c[0]) * (a[1] + c[1]);
    }
    if (nx * n[0] + ny * n[1] + nz * n[2] < 0) p.reverse();
    const wn = orientDir(this.b, n[0], n[1], n[2]);
    const wt: V3 = uv ? orientDir(this.b, uv.u[0], uv.u[1], uv.u[2]) : [0, 0, 0];
    const ids = p.map((q) => {
      const w = localToWorld(this.b, q[0], q[1], q[2]);
      let t: [number, number] = [0, 0];
      let size: [number, number] = [0, 0];
      if (uv) {
        const d = sub(q, uv.o);
        t = [dot(d, uv.u), dot(d, uv.v)];
        size = uv.size;
      }
      return this.g.vert(w, wn, rgba, surface, t, size, wt);
    });
    for (let i = 1; i < ids.length - 1; i++) this.g.tri(ids[0], ids[i], ids[i + 1]);
  }

  /** Triangle with its own per-vertex normals (smooth shading). Points are local; winding as given. */
  smoothTri(pts: V3[], normals: V3[], surface: number) {
    const ids = pts.map((q, i) => {
      const w = localToWorld(this.b, q[0], q[1], q[2]);
      const n = normals[i];
      const wn = orientDir(this.b, n[0], n[1], n[2]);
      return this.g.vert(w, wn, this.rgba, surface, [0, 0], [0, 0]);
    });
    this.g.tri(ids[0], ids[1], ids[2]);
  }

  /** Axis-aligned local rectangle with its own UV basis. */
  rect(o: V3, u: V3, uLen: number, v: V3, vLen: number, n: V3, surface: number, rgba = this.rgba) {
    const pts = [o, at(o, u, uLen), at(at(o, u, uLen), v, vLen), at(o, v, vLen)];
    this.poly(pts, n, surface, { o, u, v, size: [uLen, vLen] }, rgba);
  }
}

// ---------------------------------------------------------------- boxes

interface FaceDef {
  face: Face;
  origin: V3;
  u: V3;
  uLen: number;
  v: V3;
  vLen: number;
  n: V3;
}

const TILE_H = 4; // studs
const TILE_V = 3; // plates
const isVertical = (d: V3) => Math.abs(d[1]) > 0.5;

function boxFaces(b: Brick): FaceDef[] {
  const [fx, fy, fz] = footprint(b);
  const x0 = b.x;
  const x1 = b.x + fx;
  const y0 = b.y * PLATE_HEIGHT;
  const y1 = (b.y + fy) * PLATE_HEIGHT;
  const z0 = b.z;
  const z1 = b.z + fz;
  const h = y1 - y0;
  // u x v = n everywhere, so quads wind counter-clockwise seen from outside.
  return [
    { face: Face.PX, origin: [x1, y0, z1], u: [0, 0, -1], uLen: fz, v: [0, 1, 0], vLen: h, n: [1, 0, 0] },
    { face: Face.NX, origin: [x0, y0, z0], u: [0, 0, 1], uLen: fz, v: [0, 1, 0], vLen: h, n: [-1, 0, 0] },
    { face: Face.PY, origin: [x0, y1, z0], u: [0, 0, 1], uLen: fz, v: [1, 0, 0], vLen: fx, n: [0, 1, 0] },
    { face: Face.NY, origin: [x0, y0, z0], u: [1, 0, 0], uLen: fx, v: [0, 0, 1], vLen: fz, n: [0, -1, 0] },
    { face: Face.PZ, origin: [x0, y0, z1], u: [1, 0, 0], uLen: fx, v: [0, 1, 0], vLen: h, n: [0, 0, 1] },
    { face: Face.NZ, origin: [x1, y0, z0], u: [-1, 0, 0], uLen: fx, v: [0, 1, 0], vLen: h, n: [0, 0, -1] },
  ];
}

/** Lava and water: tops heave, faces between touching bricks of the same liquid are dropped. */
const isLiquid = (b: Brick | undefined) => !!b && (b.kind === 'lava' || b.kind === 'water');

/**
 * Does the neighbour `nb` hide the face of `b` that touches it? Only a box covers the whole face
 * next to it: a wheel or ball touches it at a line or a point, and a slope's sloped side leaves part
 * of it open, so faces against those stay drawn.
 */
function hides(nb: Brick | undefined, b: Brick): boolean {
  if (!nb) return false;
  if (isLiquid(nb)) return isLiquid(b) && nb.kind === b.kind;
  return isOpaque(nb) && isBox(nb.type);
}
/** An opaque box: what hides a stud under it. */
const hidesStud = (nb: Brick) => isOpaque(nb) && isBox(nb.type);

/** The fine box one unit thick just outside a face, over the face rectangle [u0, u1] x [v0, v1] (world units from the face origin). */
function outsideSlab(f: FaceDef, u0: number, u1: number, v0: number, v1: number): FineBox {
  const a = at(at(f.origin, f.u, u0), f.v, v0);
  const c = at(at(f.origin, f.u, u1), f.v, v1);
  const lo = [Math.round(Math.min(a[0], c[0]) * 5), Math.round(Math.min(a[1], c[1]) * 5), Math.round(Math.min(a[2], c[2]) * 5)];
  const hi = [Math.round(Math.max(a[0], c[0]) * 5), Math.round(Math.max(a[1], c[1]) * 5), Math.round(Math.max(a[2], c[2]) * 5)];
  const ax = f.n[0] !== 0 ? 0 : f.n[1] !== 0 ? 1 : 2;
  const s = f.n[ax] > 0 ? 1 : -1;
  if (s > 0) hi[ax] = lo[ax] + 1;
  else lo[ax] = hi[ax] - 1;
  return { x0: lo[0], y0: lo[1], z0: lo[2], x1: hi[0], y1: hi[1], z1: hi[2] };
}

function emitBox(world: World, b: Brick, out: GeoBuilder, rgba: number[]) {
  const liquid = isLiquid(b);
  const topY = (b.y + footprint(b)[1]) * PLATE_HEIGHT;
  const hidesB = (nb: Brick) => hides(nb, b);
  for (const f of boxFaces(b)) {
    // steps in fine units (0.2): a stud across, a plate up
    const stepU = isVertical(f.u) ? 2 : 5;
    const stepV = isVertical(f.v) ? 2 : 5;
    // liquids are tiled per stud across so the heaving top has vertices to move
    const tileU = stepU * (isVertical(f.u) ? TILE_V : liquid ? 1 : TILE_H);
    const tileV = stepV * (isVertical(f.v) ? TILE_V : liquid ? 1 : TILE_H);
    const lenU = Math.round(f.uLen * 5);
    const lenV = Math.round(f.vLen * 5);

    for (let tu = 0; tu < lenU; tu += tileU) {
      for (let tv = 0; tv < lenV; tv += tileV) {
        const eu = Math.min(tu + tileU, lenU);
        const ev = Math.min(tv + tileV, lenV);
        const u0 = tu / 5;
        const u1 = eu / 5;
        const v0 = tv / 5;
        const v1 = ev / 5;
        if (world.covered(outsideSlab(f, u0, u1, v0, v1), hidesB)) continue;

        // top flag: liquid vertices on the brick's top edge move with the surface, unless the same
        // liquid continues above this tile
        let topOk = liquid;
        if (liquid && f.face !== Face.PY) {
          const c = at(at(f.origin, f.u, (u0 + u1) / 2), f.v, f.vLen);
          const above = world.brickAtPoint(c[0] - f.n[0] * 0.1, topY + 0.1, c[2] - f.n[2] * 0.1);
          if (isLiquid(above) && above!.kind === b.kind) topOk = false;
        }
        const tf = (p: V3) => (topOk && Math.abs(p[1] - topY) < 1e-4 ? 1 : 0);
        const size: [number, number] = [f.uLen, f.vLen];
        const s = b.surfaces[f.face];
        const p0 = at(at(f.origin, f.u, u0), f.v, v0);
        const p1 = at(at(f.origin, f.u, u1), f.v, v0);
        const p2 = at(at(f.origin, f.u, u1), f.v, v1);
        const p3 = at(at(f.origin, f.u, u0), f.v, v1);
        const i0 = out.vert(p0, f.n, rgba, s, [u0, v0], size, f.u, tf(p0));
        const i1 = out.vert(p1, f.n, rgba, s, [u1, v0], size, f.u, tf(p1));
        const i2 = out.vert(p2, f.n, rgba, s, [u1, v1], size, f.u, tf(p2));
        const i3 = out.vert(p3, f.n, rgba, s, [u0, v1], size, f.u, tf(p3));
        out.tri(i0, i1, i2);
        out.tri(i0, i2, i3);
      }
    }
  }
}

/** A free-standing box (all six faces, no culling), in world units. Used for seat backrests. */
function emitCuboid(out: GeoBuilder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rgba: number[]) {
  const fx = x1 - x0;
  const fy = y1 - y0;
  const fz = z1 - z0;
  const faces: { o: V3; u: V3; uLen: number; v: V3; vLen: number; n: V3 }[] = [
    { o: [x1, y0, z1], u: [0, 0, -1], uLen: fz, v: [0, 1, 0], vLen: fy, n: [1, 0, 0] },
    { o: [x0, y0, z0], u: [0, 0, 1], uLen: fz, v: [0, 1, 0], vLen: fy, n: [-1, 0, 0] },
    { o: [x0, y1, z0], u: [0, 0, 1], uLen: fz, v: [1, 0, 0], vLen: fx, n: [0, 1, 0] },
    { o: [x0, y0, z0], u: [1, 0, 0], uLen: fx, v: [0, 0, 1], vLen: fz, n: [0, -1, 0] },
    { o: [x0, y0, z1], u: [1, 0, 0], uLen: fx, v: [0, 1, 0], vLen: fy, n: [0, 0, 1] },
    { o: [x1, y0, z0], u: [-1, 0, 0], uLen: fx, v: [0, 1, 0], vLen: fy, n: [0, 0, -1] },
  ];
  for (const f of faces) {
    const size: [number, number] = [f.uLen, f.vLen];
    const i0 = out.vert(f.o, f.n, rgba, Surface.Smooth, [0, 0], size, f.u);
    const i1 = out.vert(at(f.o, f.u, f.uLen), f.n, rgba, Surface.Smooth, [f.uLen, 0], size, f.u);
    const i2 = out.vert(at(at(f.o, f.u, f.uLen), f.v, f.vLen), f.n, rgba, Surface.Smooth, [f.uLen, f.vLen], size, f.u);
    const i3 = out.vert(at(f.o, f.v, f.vLen), f.n, rgba, Surface.Smooth, [0, f.vLen], size, f.u);
    out.tri(i0, i1, i2);
    out.tri(i0, i2, i3);
  }
}

/** Seat backrest along the back edge (the seat faces `dir`: 0 +Z, 1 +X, 2 -Z, 3 -X). */
function emitSeatBack(b: Brick, out: GeoBuilder, rgba: number[]) {
  const [fx, fy, fz] = footprint(b);
  const y0 = (b.y + fy) * PLATE_HEIGHT;
  const y1 = y0 + 1.6;
  const t = 0.45;
  const x0 = b.x;
  const x1 = b.x + fx;
  const z0 = b.z;
  const z1 = b.z + fz;
  switch (Number(prop<number>(b, 'dir')) & 3) {
    case 1:
      return emitCuboid(out, x0, y0, z0, x0 + t, y1, z1, rgba);
    case 2:
      return emitCuboid(out, x0, y0, z1 - t, x1, y1, z1, rgba);
    case 3:
      return emitCuboid(out, x1 - t, y0, z0, x1, y1, z1, rgba);
    default:
      return emitCuboid(out, x0, y0, z0, x1, y1, z0 + t, rgba);
  }
}

// ---------------------------------------------------------------- slope

/** Slope geometry numbers in local units: full height h, front lip height, flat studded strip depth. */
export function slopeProfile(b: Pick<Brick, 'sy' | 'sz'>) {
  const h = b.sy * PLATE_HEIGHT;
  const flat = b.sz > 1 ? 1 : 0;
  const lip = Math.min(0.2, h * 0.3);
  return { h, flat, lip };
}

function emitSlope(b: Brick, e: LocalEmitter) {
  const { sx, sz } = b;
  const { h, flat, lip } = slopeProfile(b);
  const s = b.surfaces;
  // back (high side), bottom, front lip
  e.rect([sx, 0, 0], [-1, 0, 0], sx, [0, 1, 0], h, [0, 0, -1], s[Face.NZ]);
  e.rect([0, 0, 0], [1, 0, 0], sx, [0, 0, 1], sz, [0, -1, 0], s[Face.NY]);
  if (lip > 0) e.rect([0, 0, sz], [1, 0, 0], sx, [0, 1, 0], lip, [0, 0, 1], s[Face.PZ]);
  // studded flat strip along the back
  if (flat > 0) e.rect([0, h, 0], [0, 0, 1], flat, [1, 0, 0], sx, [0, 1, 0], s[Face.PY]);
  // the slope itself
  const dz = sz - flat;
  const dy = h - lip;
  const len = Math.hypot(dz, dy);
  const n = norm([0, dz, dy]);
  e.poly(
    [
      [0, h, flat],
      [sx, h, flat],
      [sx, lip, sz],
      [0, lip, sz],
    ],
    n,
    Surface.Grit,
    { o: [0, h, flat], u: [1, 0, 0], v: [0, -dy / len, dz / len], size: [sx, len] },
  );
  // side profiles
  for (const x of [0, sx]) {
    e.poly(
      [
        [x, 0, 0],
        [x, 0, sz],
        [x, lip, sz],
        [x, h, flat],
        [x, h, 0],
      ],
      [x === 0 ? -1 : 1, 0, 0],
      x === 0 ? s[Face.NX] : s[Face.PX],
      null,
    );
  }
}

// ---------------------------------------------------------------- wheel

const TYRE_SIDES = 16;
const TYRE_RGBA = [44, 44, 48, 255];

function emitWheel(b: Brick, e: LocalEmitter, rgba: number[]) {
  const D = b.sz;
  const W = b.sx;
  const c: V3 = [0, D / 2, D / 2];
  const R = D / 2;
  const hubR = R * 0.55;
  const inset = Math.min(0.12, W * 0.1);
  const ring = (r: number, x: number, k: number, sides: number, phase: number): V3 => {
    const a = phase + (k * Math.PI * 2) / sides;
    return [x, c[1] + r * Math.sin(a), c[2] + r * Math.cos(a)];
  };
  const tyreRgba = [TYRE_RGBA[0], TYRE_RGBA[1], TYRE_RGBA[2], rgba[3]];
  const phase = Math.PI / TYRE_SIDES;
  // tread, flat-shaded
  for (let k = 0; k < TYRE_SIDES; k++) {
    const mid = phase + ((k + 0.5) * Math.PI * 2) / TYRE_SIDES;
    const n: V3 = [0, Math.sin(mid), Math.cos(mid)];
    e.poly([ring(R, inset, k, TYRE_SIDES, phase), ring(R, W - inset, k, TYRE_SIDES, phase), ring(R, W - inset, k + 1, TYRE_SIDES, phase), ring(R, inset, k + 1, TYRE_SIDES, phase)], n, Surface.Smooth, null, tyreRgba);
  }
  for (const side of [0, 1]) {
    const xs = side === 0 ? inset : W - inset; // tyre wall
    const xh = side === 0 ? 0 : W; // hub face
    const n: V3 = [side === 0 ? -1 : 1, 0, 0];
    // tyre sidewall: annulus between hub and tread, as quads
    for (let k = 0; k < TYRE_SIDES; k++) {
      e.poly([ring(R, xs, k, TYRE_SIDES, phase), ring(R, xs, k + 1, TYRE_SIDES, phase), ring(hubR, xs, k + 1, TYRE_SIDES, phase), ring(hubR, xs, k, TYRE_SIDES, phase)], n, Surface.Smooth, null, tyreRgba);
    }
    // octagonal hub: rim faces + flat face with an axle socket ring
    const hp = Math.PI / 8;
    for (let k = 0; k < 8; k++) {
      const mid = hp + ((k + 0.5) * Math.PI * 2) / 8;
      e.poly([ring(hubR, xs, k, 8, hp), ring(hubR, xh, k, 8, hp), ring(hubR, xh, k + 1, 8, hp), ring(hubR, xs, k + 1, 8, hp)], [0, Math.sin(mid), Math.cos(mid)], Surface.Smooth, null);
    }
    const hub: V3[] = [];
    for (let k = 0; k < 8; k++) hub.push(ring(hubR, xh, k, 8, hp));
    e.poly(hub, n, Surface.Hinge, { o: [xh, c[1] - 0.5, c[2] - 0.5], u: [0, 0, 1], v: [0, 1, 0], size: [0, 0] });
  }
}

// ---------------------------------------------------------------- ball

let ballUnit: { pos: V3[]; tris: number[] } | null = null;

/**
 * Octahedron subdivided four times and pushed onto the unit sphere (512 triangles). Drawn with
 * per-vertex normals, so Gouraud lighting makes it read as a smooth ball, like period balls did.
 */
function unitBall() {
  if (ballUnit) return ballUnit;
  let tris: V3[][] = [];
  const P: V3[] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  const F = [
    [0, 2, 4],
    [4, 2, 1],
    [1, 2, 5],
    [5, 2, 0],
    [4, 3, 0],
    [1, 3, 4],
    [5, 3, 1],
    [0, 3, 5],
  ];
  for (const f of F) tris.push([P[f[0]], P[f[1]], P[f[2]]]);
  for (let level = 0; level < 4; level++) {
    const next: V3[][] = [];
    for (const [a, b, c] of tris) {
      const ab = norm(at(a, sub(b, a), 0.5));
      const bc = norm(at(b, sub(c, b), 0.5));
      const ca = norm(at(c, sub(a, c), 0.5));
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }
  const pos: V3[] = [];
  for (const t of tris) pos.push(...t);
  ballUnit = { pos, tris: pos.map((_, i) => i) };
  return ballUnit;
}

function emitBall(b: Brick, e: LocalEmitter) {
  const R = b.sx / 2;
  const c: V3 = [R, R, R];
  const u = unitBall();
  for (let i = 0; i < u.pos.length; i += 3) {
    const tri = [u.pos[i], u.pos[i + 1], u.pos[i + 2]];
    // octahedron faces wind counter-clockwise from outside; keep it, normal = direction from centre
    e.smoothTri(
      tri.map((p) => at(c, p, R)),
      tri,
      Surface.Smooth,
    );
  }
}

// ---------------------------------------------------------------- studs

/** Floats per stud in ChunkMesh.studs: x, y, z, r, g, b, face. */
export const STUD_STRIDE = 7;

const FACE_N: V3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** True if an opaque brick fills the 1 x 1 stud cell (one fine unit thick) in front of a stud at p on face f. */
function studHidden(world: World, p: V3, f: Face): boolean {
  const n = FACE_N[f];
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    if (n[a] !== 0) {
      const c = Math.round(p[a] * 5);
      lo[a] = n[a] > 0 ? c : c - 1;
      hi[a] = lo[a] + 1;
    } else {
      lo[a] = Math.round((p[a] - 0.5) * 5);
      hi[a] = lo[a] + 5;
    }
  }
  return world.covered({ x0: lo[0], y0: lo[1], z0: lo[2], x1: hi[0], y1: hi[1], z1: hi[2] }, hidesStud);
}

/**
 * Studs for the near-camera 3D pass: one per whole stud cell of every studded face, on any face
 * (tipped bricks carry them on their sides, upside-down ones underneath), skipping studs an opaque
 * brick sits on.
 */
function pushStuds(world: World, b: Brick, out: number[], rgb: number[]) {
  if (!isOpaque(b) || !b.surfaces.includes(Surface.Studs)) return;
  const r = rgb[0] / 255;
  const g = rgb[1] / 255;
  const bl = rgb[2] / 255;
  if (isBox(b.type)) {
    for (const f of boxFaces(b)) {
      if (b.surfaces[f.face] !== Surface.Studs) continue;
      const nu = Math.floor(f.uLen + 1e-6);
      const nv = Math.floor(f.vLen + 1e-6);
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const p = at(at(f.origin, f.u, i + 0.5), f.v, j + 0.5);
          if (studHidden(world, p, f.face)) continue;
          out.push(p[0], p[1], p[2], r, g, bl, f.face);
        }
    }
  } else if (b.type === 'slope' && b.surfaces[Face.PY] === Surface.Studs) {
    const { h, flat } = slopeProfile(b);
    const wf = worldFaceOf(b, Face.PY);
    for (let i = 0; i < b.sx; i++)
      for (let k = 0; k < flat; k++) {
        const w = localToWorld(b, i + 0.5, h, k + 0.5);
        if (studHidden(world, w, wf)) continue;
        out.push(w[0], w[1], w[2], r, g, bl, wf);
      }
  }
}

// ---------------------------------------------------------------- hinge and motor stubs

/** Floats per entry in ChunkMesh.joints: x, y, z (face centre), nx, ny, nz (outward), kind (0 hinge, 1 motor). */
export const JOINT_STRIDE = 7;

export interface JointStub {
  /** Centre of the face (world units), where the joint pivots. */
  p: V3;
  /** Outward face normal: the stub sticks out along it, and the joint turns about it. */
  n: V3;
  kind: 'hinge' | 'motor';
  /** Size factor (1 on faces big enough for the full stub). */
  scale: number;
}

const isJoint = (s: Surface | undefined) => s === Surface.Hinge || s === Surface.Motor;
const kindOf = (s: Surface): 'hinge' | 'motor' => (s === Surface.Motor ? 'motor' : 'hinge');
const isRound = (b: Brick | undefined) => !!b && (b.type === 'wheel' || b.type === 'ball');
const OPP = [Face.NX, Face.PX, Face.NY, Face.PY, Face.NZ, Face.PZ];

/** The surface a neighbour shows on a world face (local faces for non-boxes). */
function surfaceOn(b: Brick, world: Face): Surface {
  return b.surfaces[localFaceOf(b, world)];
}

/**
 * The hinge / motor stubs a brick shows: exactly one per hinge or motor face, at the face's centre
 * (where physics/connect.ts puts the joint). Wheels draw theirs as an axle end: a wheel joined at one
 * hub shows the stub on its outer hub, and a box face that a wheel or ball touches leaves the stub to
 * the round brick (the axle is the joint there). Balls show none.
 */
export function jointStubs(world: World, b: Brick): JointStub[] {
  const out: JointStub[] = [];
  const [fx, fy, fz] = footprint(b);
  const x0 = b.x;
  const y0 = b.y * PLATE_HEIGHT;
  const z0 = b.z;
  const x1 = b.x + fx;
  const y1 = (b.y + fy) * PLATE_HEIGHT;
  const z1 = b.z + fz;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  const centreOf = (f: Face): V3 => [f === Face.PX ? x1 : f === Face.NX ? x0 : cx, f === Face.PY ? y1 : f === Face.NY ? y0 : cy, f === Face.PZ ? z1 : f === Face.NZ ? z0 : cz];
  const dims = (f: Face) => (f === Face.PX || f === Face.NX ? [fz, y1 - y0] : f === Face.PY || f === Face.NY ? [fx, fz] : [fx, y1 - y0]);
  const N = (f: Face): V3 => [f === Face.PX ? 1 : f === Face.NX ? -1 : 0, f === Face.PY ? 1 : f === Face.NY ? -1 : 0, f === Face.PZ ? 1 : f === Face.NZ ? -1 : 0];
  const scaleFor = (w: number, h: number) => Math.max(0.3, Math.min(1, Math.min(w, h) / 0.9));
  if (b.type === 'ball') return out;
  if (b.type === 'wheel') {
    // hub faces are the local +-X faces, centred on the axle
    const hubR = (b.sz / 2) * 0.55;
    const side = (local: Face) => {
      const wf = worldFaceOf(b, local);
      const p = centreOf(wf);
      const n = N(wf);
      const nb = world.brickAtPoint(p[0] + n[0] * 0.1, p[1] + n[1] * 0.1, p[2] + n[2] * 0.1);
      const own = b.surfaces[local];
      const theirs = nb && nb.id !== b.id ? surfaceOn(nb, OPP[wf]) : Surface.Smooth;
      const joined = !!nb && nb.id !== b.id && (isJoint(own) || isJoint(theirs));
      return { p, n, own, nb: nb && nb.id !== b.id ? nb : undefined, joined, kind: isJoint(own) ? kindOf(own) : kindOf(theirs) };
    };
    const s = [side(Face.PX), side(Face.NX)];
    const scale = Math.max(0.3, Math.min(1, (hubR * 2) / 0.9));
    for (let i = 0; i < 2; i++) {
      const me = s[i];
      const other = s[1 - i];
      if (isJoint(me.own) && !me.nb) out.push({ p: me.p, n: me.n, kind: kindOf(me.own), scale });
      else if (other.joined && !me.nb && !me.joined) out.push({ p: me.p, n: me.n, kind: other.kind, scale });
    }
    return out;
  }
  for (let f = 0 as Face; f < 6; f++) {
    const s = b.surfaces[f];
    if (!isJoint(s)) continue;
    if (b.type === 'slope' && f === Face.PZ) continue; // the sloped side never joins
    const wf = worldFaceOf(b, f);
    const n = N(wf);
    // a wheel or ball against this face carries the stub on its axle instead
    const fb = fineBox(b);
    const ax = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
    const lo = [fb.x0, fb.y0, fb.z0];
    const hi = [fb.x1, fb.y1, fb.z1];
    if (n[ax] > 0) [lo[ax], hi[ax]] = [hi[ax], hi[ax] + 1];
    else [lo[ax], hi[ax]] = [lo[ax] - 1, lo[ax]];
    const roundThere = world.queryBox({ x0: lo[0], y0: lo[1], z0: lo[2], x1: hi[0], y1: hi[1], z1: hi[2] }, (nb) => nb.id !== b.id && isRound(nb));
    if (roundThere) continue;
    const [w, h] = dims(wf);
    out.push({ p: centreOf(wf), n, kind: kindOf(s), scale: scaleFor(w, h) });
  }
  return out;
}

const HINGE_COLLAR: number[] = [72, 72, 78];
const HINGE_PIN: number[] = [196, 196, 202];
const MOTOR_HOUSING: number[] = [38, 38, 42];
const MOTOR_SHAFT: number[] = [236, 190, 34];

/**
 * One stub, period style. Hinge: a dark collar and a light grey octagonal pin. Motor: a square
 * black housing and a short yellow octagonal shaft. Flat-shaded, in world units.
 */
function emitStub(out: GeoBuilder, st: JointStub, alpha: number) {
  const n = st.n;
  // a basis on the face: u, v perpendicular to n
  const u: V3 = Math.abs(n[1]) > 0.5 ? [1, 0, 0] : [0, 1, 0];
  const v: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const k = st.scale;
  const rgba = (c: number[]) => [c[0], c[1], c[2], alpha];
  if (st.kind === 'hinge') {
    prism(out, st.p, n, u, v, 0.3 * k, 0, 0.07 * k, 8, Math.PI / 8, rgba(HINGE_COLLAR));
    prism(out, st.p, n, u, v, 0.17 * k, 0.07 * k, 0.42 * k, 8, Math.PI / 8, rgba(HINGE_PIN));
  } else {
    prism(out, st.p, n, u, v, 0.38 * Math.SQRT2 * k, 0, 0.2 * k, 4, Math.PI / 4, rgba(MOTOR_HOUSING));
    prism(out, st.p, n, u, v, 0.14 * k, 0.2 * k, 0.46 * k, 8, Math.PI / 8, rgba(MOTOR_SHAFT));
  }
}

/** A capped prism along n from height h0 to h1 above c: `sides` corners at radius r. Flat-shaded. */
function prism(out: GeoBuilder, c: V3, n: V3, u: V3, v: V3, r: number, h0: number, h1: number, sides: number, phase: number, rgba: number[]) {
  const corner = (k: number, h: number): V3 => {
    const a = phase + (k * Math.PI * 2) / sides;
    const cu = Math.cos(a) * r;
    const cv = Math.sin(a) * r;
    return [c[0] + u[0] * cu + v[0] * cv + n[0] * h, c[1] + u[1] * cu + v[1] * cv + n[1] * h, c[2] + u[2] * cu + v[2] * cv + n[2] * h];
  };
  const face = (pts: V3[], fn: V3) => {
    // wind counter-clockwise seen from outside (along fn)
    const e1 = sub(pts[1], pts[0]);
    const e2 = sub(pts[2], pts[0]);
    const cr: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (dot(cr, fn) < 0) pts = pts.slice().reverse();
    const ids = pts.map((p) => out.vert(p, fn, rgba, Surface.Smooth, [0, 0], [0, 0]));
    for (let i = 1; i < ids.length - 1; i++) out.tri(ids[0], ids[i], ids[i + 1]);
  };
  for (let k = 0; k < sides; k++) {
    const mid = phase + ((k + 0.5) * Math.PI * 2) / sides;
    const sn = norm([u[0] * Math.cos(mid) + v[0] * Math.sin(mid), u[1] * Math.cos(mid) + v[1] * Math.sin(mid), u[2] * Math.cos(mid) + v[2] * Math.sin(mid)]);
    face([corner(k, h0), corner(k + 1, h0), corner(k + 1, h1), corner(k, h1)], sn);
  }
  const cap: V3[] = [];
  for (let k = 0; k < sides; k++) cap.push(corner(k, h1));
  face(cap, n);
}

// ---------------------------------------------------------------- entry points

export function meshBricks(world: World, bricks: Iterable<Brick>, withStuds = true): ChunkMesh {
  const opaque = new GeoBuilder();
  const alpha = new GeoBuilder();
  const studs: number[] = [];
  const joints: number[] = [];
  for (const b of bricks) {
    if (b.opacity <= 0.001) continue; // invisible bricks keep collision but are not drawn
    const rgb = world.palette[b.color]?.rgb ?? [255, 0, 255];
    const rgba = [rgb[0], rgb[1], rgb[2], Math.round(b.opacity * 255)];
    const out = isOpaque(b) ? opaque : alpha;
    out.curFx = b.kind ? fxOf(b) : null;
    if (isBox(b.type)) emitBox(world, b, out, rgba);
    else {
      const e = new LocalEmitter(out, b, rgba);
      if (b.type === 'slope') emitSlope(b, e);
      else if (b.type === 'wheel') emitWheel(b, e, rgba);
      else emitBall(b, e);
    }
    out.curFx = null;
    if (b.kind === 'seat') emitSeatBack(b, out, rgba);
    if (b.surfaces.some(isJoint) || b.type === 'wheel')
      for (const st of jointStubs(world, b)) {
        emitStub(out, st, rgba[3]);
        joints.push(st.p[0], st.p[1], st.p[2], st.n[0], st.n[1], st.n[2], st.kind === 'motor' ? 1 : 0);
      }
    if (withStuds) pushStuds(world, b, studs, rgb);
  }
  return { opaque: opaque.build(), alpha: alpha.build(), studs: new Float32Array(studs), joints: new Float32Array(joints) };
}

export function meshChunk(world: World, key: string): ChunkMesh {
  return meshBricks(world, world.bricksInChunk(key));
}
