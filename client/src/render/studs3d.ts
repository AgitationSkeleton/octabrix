/**
 * Real octagonal stud geometry, drawn within a radius of the camera; beyond it studs are the surface
 * texture, which is what 2000s brick games did everywhere. Inside the radius there are three
 * levels of detail by distance (STUD_LODS): the full chamfered stud, a plain octagonal prism, and
 * at the far end an octagon cap on four sides.
 *
 * Stud: regular octagon, 4.8 mm across flats (0.6 studs), 1.7 mm tall (0.2125), with a small
 * chamfer on the top edge so the octagon reads at a glance. Flats face the axes and diagonals.
 * Studs stand on any face: each list entry names its face, and the instance is turned onto it.
 */
import * as THREE from 'three';
import { STUD_STRIDE } from './chunkMesher';

/** Rotation taking the stud's +Y up axis onto each face (Face order: +X, -X, +Y, -Y, +Z, -Z). */
const FACE_ROT: THREE.Matrix4[] = [
  new THREE.Matrix4().makeRotationZ(-Math.PI / 2),
  new THREE.Matrix4().makeRotationZ(Math.PI / 2),
  new THREE.Matrix4(),
  new THREE.Matrix4().makeRotationX(Math.PI),
  new THREE.Matrix4().makeRotationX(Math.PI / 2),
  new THREE.Matrix4().makeRotationX(-Math.PI / 2),
];

const APOTHEM = 0.3;
const HEIGHT = 0.2125;
const CHAMFER = 0.035;

/** Level-of-detail bands as fractions of the 3D stud radius: detail 0 up to [0], 1 up to [1], then 2. */
export const STUD_LODS = [0.27, 0.6] as const;

/** Options > Graphics > 3D stud distance: how far 3D studs reach, and their detail bands. */
export type StudDistance = 'near' | 'normal' | 'far' | 'unlimited';
export interface StudReach {
  /** Studs within this many studs of the camera are 3D (Infinity: everywhere). */
  radius: number;
  /** Detail bands as fractions of the radius (see STUD_LODS). */
  lods: readonly [number, number];
}
export const STUD_DISTANCES: Record<StudDistance, StudReach & { label: string }> = {
  near: { radius: 60, lods: STUD_LODS, label: 'Near' },
  normal: { radius: 120, lods: STUD_LODS, label: 'Normal' },
  far: { radius: 240, lods: STUD_LODS, label: 'Far' },
  // no cull and full detail everywhere: every exposed stud is a chamfered 3D stud (can be slow)
  unlimited: { radius: Infinity, lods: [Infinity, Infinity], label: 'Unlimited (may be slow)' },
};
export const STUD_DISTANCE_ORDER: StudDistance[] = ['near', 'normal', 'far', 'unlimited'];

/** The radius the shader hands stud textures over at (a finite stand-in for Unlimited). */
export function shaderStudRadius(r: StudReach): number {
  return Number.isFinite(r.radius) ? r.radius : 1e7;
}

const _fm = new THREE.Matrix4();
const _fc = new THREE.Color();

/**
 * Put the studs of list `s` (STUD_STRIDE floats each, positions less `off`) near `cam` into the
 * three LOD meshes from counts `n` on, growing a mesh when it is full (`grow`).
 */
function fillStuds(lods: THREE.InstancedMesh[], s: Float32Array, cam: THREE.Vector3, reach: StudReach, n: number[], grow: (d: number) => void, off?: THREE.Vector3) {
  // select by radius + 1 so every texel the shader hands over to 3D studs has a stud drawn
  const r = reach.radius + 1;
  const r2 = r * r;
  const b0 = (reach.radius * reach.lods[0]) ** 2;
  const b1 = (reach.radius * reach.lods[1]) ** 2;
  const ox = off?.x ?? 0;
  const oy = off?.y ?? 0;
  const oz = off?.z ?? 0;
  for (let i = 0; i < s.length; i += STUD_STRIDE) {
    const x = s[i] - ox;
    const y = s[i + 1] - oy;
    const z = s[i + 2] - oz;
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = z - cam.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r2) continue;
    const d = d2 < b0 ? 0 : d2 < b1 ? 1 : 2;
    if (n[d] >= lods[d].instanceMatrix.count) grow(d);
    const lod = lods[d];
    if (n[d] >= lod.instanceMatrix.count) continue;
    const f = s[i + 6];
    if (f === 2) _fm.makeTranslation(x, y, z);
    else _fm.copy(FACE_ROT[f] ?? FACE_ROT[2]).setPosition(x, y, z);
    lod.setMatrixAt(n[d], _fm);
    lod.setColorAt(n[d], _fc.setRGB(s[i + 3], s[i + 4], s[i + 5]));
    n[d]++;
  }
}

/** One stud geometry per level of detail, shared by every stud mesh (never disposed). */
const SHARED_GEOS: THREE.BufferGeometry[] = [];

function makeLod(detail: number, material: THREE.Material, cap: number, layers: THREE.Layers | null): THREE.InstancedMesh {
  const geo = (SHARED_GEOS[detail] ??= createStudGeometry(detail as 0 | 1 | 2));
  const lod = new THREE.InstancedMesh(geo, material, Math.max(1, cap));
  lod.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lod.setColorAt(0, _fc.setRGB(1, 1, 1));
  lod.count = 0;
  lod.frustumCulled = false;
  if (layers) lod.layers.mask = layers.mask;
  return lod;
}

/**
 * Stud geometry at a level of detail: 0 full (chamfered top, 40 triangles), 1 plain octagonal prism
 * (22), 2 octagon cap on a four-sided body (14), for studs a few pixels across.
 */
export function createStudGeometry(detail: 0 | 1 | 2 = 0): THREE.BufferGeometry {
  if (detail !== 0) return lowStud(detail);
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const R = APOTHEM / Math.cos(Math.PI / 8); // circumradius
  const Rt = (APOTHEM - CHAMFER) / Math.cos(Math.PI / 8);
  const yMid = HEIGHT - CHAMFER;
  const corner = (r: number, k: number, y: number): [number, number, number] => {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    return [r * Math.cos(a), y, r * Math.sin(a)];
  };
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
    const base = pos.length / 3;
    for (const p of [a, b, c, d]) {
      pos.push(p[0], p[1], p[2]);
      nrm.push(n[0], n[1], n[2]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let k = 0; k < 8; k++) {
    const mid = (Math.PI / 4) * (k + 1); // flat k lies between corners k and k+1
    const nx = Math.cos(mid);
    const nz = Math.sin(mid);
    // vertical side, flat-shaded
    quad(corner(R, k + 1, 0), corner(R, k, 0), corner(R, k, yMid), corner(R, k + 1, yMid), [nx, 0, nz]);
    // chamfer, 45 degrees
    const s = Math.SQRT1_2;
    quad(corner(R, k + 1, yMid), corner(R, k, yMid), corner(Rt, k, HEIGHT), corner(Rt, k + 1, HEIGHT), [nx * s, s, nz * s]);
  }
  // top cap: triangle fan
  const c0 = pos.length / 3;
  pos.push(0, HEIGHT, 0);
  nrm.push(0, 1, 0);
  for (let k = 0; k < 8; k++) {
    const p = corner(Rt, k, HEIGHT);
    pos.push(p[0], p[1], p[2]);
    nrm.push(0, 1, 0);
  }
  for (let k = 0; k < 8; k++) idx.push(c0, c0 + 1 + ((k + 1) % 8), c0 + 1 + k);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** Plain prism (detail 1) or cap on a square body (detail 2): no chamfer, flat-shaded. */
function lowStud(detail: 1 | 2): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const R = APOTHEM / Math.cos(Math.PI / 8);
  const corner = (k: number, y: number): number[] => {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    return [R * Math.cos(a), y, R * Math.sin(a)];
  };
  const tri = (a: number[], b: number[], c: number[]) => {
    const n = new THREE.Vector3().crossVectors(new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      nrm.push(n.x, n.y, n.z);
    }
  };
  const step = detail === 1 ? 1 : 2; // detail 2 joins every other corner: four sides
  for (let k = 0; k < 8; k += step) {
    const k2 = k + step;
    tri(corner(k2, 0), corner(k, 0), corner(k, HEIGHT));
    tri(corner(k2, 0), corner(k, HEIGHT), corner(k2, HEIGHT));
  }
  for (let k = 1; k < 7; k++) tri(corner(0, HEIGHT), corner(k + 1, HEIGHT), corner(k, HEIGHT)); // octagon cap
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
}

/** Keeps three InstancedMeshes (one per level of detail) filled with the studs within reach of the camera. */
export class NearStuds {
  /** Add this to the scene; its children are the LOD meshes. */
  readonly mesh = new THREE.Group();
  private lods: THREE.InstancedMesh[] = [];
  private lastPos = new THREE.Vector3(1e9, 0, 0);
  private lastVersion = -1;
  private reach: StudReach;

  constructor(
    private material: THREE.Material,
    radius: number,
    capacity = 24000,
  ) {
    this.reach = { radius, lods: STUD_LODS };
    // the nearer bands cover less ground, so they need fewer slots (any band grows when it fills up)
    const caps = [Math.ceil(capacity * 0.2), Math.ceil(capacity * 0.5), capacity];
    for (let d = 0; d < 3; d++) {
      const lod = makeLod(d, material, caps[d], null);
      this.lods.push(lod);
      this.mesh.add(lod);
    }
  }

  get radius() {
    return this.reach.radius;
  }

  /** How far 3D studs reach and their detail bands (Options > 3D stud distance); refills at the next update. */
  setReach(r: StudReach) {
    this.reach = { radius: r.radius, lods: r.lods };
    this.lastVersion = -1;
  }

  /** Enable a render layer (e.g. the shadow layer) on every LOD mesh. */
  enableLayer(layer: number) {
    for (const l of this.lods) l.layers.enable(layer);
  }

  /** Slots in each LOD mesh (tests). */
  capacities(): number[] {
    return this.lods.map((l) => l.instanceMatrix.count);
  }

  /** A full band gets twice the slots (Unlimited puts every stud of a big level into one band). */
  private grow(d: number) {
    const old = this.lods[d];
    const cap = old.instanceMatrix.count * 2;
    if (cap > 4_000_000) return;
    const lod = makeLod(d, this.material, cap, old.layers);
    const m = new THREE.Matrix4();
    for (let i = 0; i < old.count; i++) {
      old.getMatrixAt(i, m);
      lod.setMatrixAt(i, m);
      old.getColorAt(i, _fc);
      lod.setColorAt(i, _fc);
    }
    this.mesh.remove(old);
    old.dispose();
    this.mesh.add(lod);
    // keep the children in detail order (0, 1, 2), as before
    const kids = this.mesh.children;
    kids.splice(kids.indexOf(lod), 1);
    kids.splice(d, 0, lod);
    this.lods[d] = lod;
  }

  /** Refill when the camera moved a stud or the stud lists changed. */
  update(cam: THREE.Vector3, lists: () => Iterable<Float32Array>, version: number) {
    if (version === this.lastVersion && cam.distanceToSquared(this.lastPos) < 1) return;
    this.lastVersion = version;
    this.lastPos.copy(cam);
    const n = [0, 0, 0];
    for (const s of lists())
      fillStuds(this.lods, s, cam, this.reach, n, (d) => {
        this.lods[d].count = n[d];
        this.grow(d);
      });
    this.lods.forEach((lod, d) => {
      lod.count = n[d];
      lod.instanceMatrix.needsUpdate = true;
      if (lod.instanceColor) lod.instanceColor.needsUpdate = true;
    });
  }
}

/**
 * The 3D studs of one moving brick body: three small LOD meshes inside the body's group (so they ride
 * with it at no cost per frame), refilled by the camera's position in the body's frame when it moved
 * a little (studs nearer or farther change detail, out of reach they are the texture again).
 */
export class BodyStuds {
  readonly group = new THREE.Group();
  private lods: THREE.InstancedMesh[] = [];
  private last = new THREE.Vector3(1e9, 0, 0);
  private lastReach: StudReach | null = null;

  /** `studs`: the body's stud list in grid coordinates; `ref`: the body group's origin in those coordinates. */
  constructor(
    material: THREE.Material,
    private studs: Float32Array,
    private ref: THREE.Vector3,
    shadowLayer?: number,
  ) {
    const count = Math.max(1, studs.length / STUD_STRIDE);
    for (let d = 0; d < 3; d++) {
      const lod = makeLod(d, material, count, null);
      if (shadowLayer !== undefined) lod.layers.enable(shadowLayer);
      this.lods.push(lod);
      this.group.add(lod);
    }
  }

  get count() {
    return this.studs.length / STUD_STRIDE;
  }

  /** Studs drawn now per level of detail (tests). */
  drawn(): number[] {
    return this.lods.map((l) => l.count);
  }

  /** `camLocal`: the camera in the body group's frame. */
  update(camLocal: THREE.Vector3, reach: StudReach) {
    if (reach === this.lastReach && camLocal.distanceToSquared(this.last) < 0.25) return;
    this.lastReach = reach;
    this.last.copy(camLocal);
    const n = [0, 0, 0];
    fillStuds(this.lods, this.studs, camLocal, reach, n, () => {}, this.ref);
    this.lods.forEach((lod, d) => {
      lod.count = n[d];
      lod.visible = n[d] > 0; // no draw call for an empty band
      lod.instanceMatrix.needsUpdate = true;
      if (lod.instanceColor) lod.instanceColor.needsUpdate = true;
    });
  }

  dispose() {
    for (const l of this.lods) l.dispose(); // (the geometry is shared)
  }
}
