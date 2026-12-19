/**
 * Drag handles for the axis modes of the Stretcher and the Mover.
 *
 *  balls   six blue balls, one centred on each face of the selected brick (Axis Stretch)
 *  arrows  six modelled arrows (shaft + cone), red X, green Y, blue Z, pointing out of each face
 *          (Axis Pull)
 *
 * Both draw on top of everything (no depth test), so they show through walls, and keep a constant
 * size on screen: every frame they are scaled by their distance from the camera. The shading is
 * baked into vertex colours from a fixed light, like the period's gouraud-lit gizmos.
 */
import * as THREE from 'three';
import { BrickData, PLATE_HEIGHT, footprint } from '../world/brick';

export type GizmoKind = 'balls' | 'arrows';

export interface Handle {
  axis: number;
  sign: 1 | -1;
}

/** Handle order: +X, -X, +Y, -Y, +Z, -Z. */
export const HANDLES: Handle[] = [
  { axis: 0, sign: 1 },
  { axis: 0, sign: -1 },
  { axis: 1, sign: 1 },
  { axis: 1, sign: -1 },
  { axis: 2, sign: 1 },
  { axis: 2, sign: -1 },
];

/** Screen size unit: 1% of the view height, in world units at distance 1 for this field of view. */
const unitAt = (dist: number, fovDeg: number) => dist * 2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * 0.01;

// sizes in screen units (percent of the view height)
const BALL_R = 1.3;
const ARROW_GAP = 0.8;
const SHAFT_LEN = 5.2;
const SHAFT_R = 0.38;
const CONE_LEN = 2.6;
const CONE_R = 1.05;

const BALL_COLOR = new THREE.Color(0x2a6cff);
const AXIS_COLORS = [new THREE.Color(0xe02020), new THREE.Color(0x20b020), new THREE.Color(0x2050f0)];
const LIGHT = new THREE.Vector3(0.45, 0.8, 0.4).normalize();
const HALF = new THREE.Vector3(0.45, 0.8, 0.4).add(new THREE.Vector3(0.2, 0.3, 1)).normalize();

/** Bake period shading into vertex colours: ambient + diffuse + a small specular glint. */
function shade(g: THREE.BufferGeometry, base: THREE.Color): THREE.BufferGeometry {
  const n = g.getAttribute('normal');
  const col = new Float32Array(n.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n.count; i++) {
    v.fromBufferAttribute(n, i);
    const d = Math.max(0, v.dot(LIGHT));
    const s = Math.pow(Math.max(0, v.dot(HALF)), 18) * 0.55;
    const k = 0.38 + 0.62 * d;
    col[i * 3] = Math.min(1, base.r * k + s);
    col[i * 3 + 1] = Math.min(1, base.g * k + s);
    col[i * 3 + 2] = Math.min(1, base.b * k + s);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Unit-sized geometry for handle `h` (rotation baked in, so the light stays fixed in the world). */
function handleGeometry(kind: GizmoKind, h: Handle): THREE.BufferGeometry {
  if (kind === 'balls') return shade(new THREE.SphereGeometry(BALL_R, 16, 12), BALL_COLOR);
  // arrow along +Y from the origin, then turned onto the handle's direction
  const shaft = new THREE.CylinderGeometry(SHAFT_R, SHAFT_R, SHAFT_LEN, 10).translate(0, ARROW_GAP + SHAFT_LEN / 2, 0);
  const cone = new THREE.ConeGeometry(CONE_R, CONE_LEN, 14).translate(0, ARROW_GAP + SHAFT_LEN + CONE_LEN / 2, 0);
  const merged = mergeSimple([shaft.toNonIndexed(), cone.toNonIndexed()]);
  const dir = new THREE.Vector3();
  dir.setComponent(h.axis, h.sign);
  merged.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  return shade(merged, AXIS_COLORS[h.axis]);
}

/** Concatenate non-indexed geometries (position + normal). */
function mergeSimple(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const total = parts.reduce((a, p) => a + p.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.getAttribute('position').array as Float32Array, o * 3);
    nrm.set(p.getAttribute('normal').array as Float32Array, o * 3);
    o += p.getAttribute('position').count;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}

export class HandleGizmo {
  readonly group = new THREE.Group();
  kind: GizmoKind | null = null;
  private meshes: Record<GizmoKind, THREE.Mesh[]> = { balls: [], arrows: [] };
  /** World-space box of the selected brick: min and max corners. */
  private min = new THREE.Vector3();
  private max = new THREE.Vector3();
  private hovered = -1;
  private active = -1;
  private fov = 70;
  private camPos = new THREE.Vector3(0, 10, 0);

  constructor(scene: THREE.Scene) {
    this.group.visible = false;
    this.group.renderOrder = 6000;
    for (const kind of ['balls', 'arrows'] as GizmoKind[]) {
      for (const h of HANDLES) {
        const mat = new THREE.MeshBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true, fog: false });
        const m = new THREE.Mesh(handleGeometry(kind, h), mat);
        m.renderOrder = 6000;
        m.frustumCulled = false;
        m.visible = false;
        m.userData = { axis: h.axis, sign: h.sign, base: (kind === 'balls' ? BALL_COLOR : AXIS_COLORS[h.axis]).getHexString() };
        this.meshes[kind].push(m);
        this.group.add(m);
      }
    }
    scene.add(this.group);
  }

  get visible() {
    return this.group.visible;
  }

  /** Show handles of `kind` around brick `b` (grid data). */
  show(kind: GizmoKind, b: BrickData) {
    if (this.kind !== kind) {
      this.kind = kind;
      for (const k of ['balls', 'arrows'] as GizmoKind[]) for (const m of this.meshes[k]) m.visible = k === kind;
    }
    this.setBox(b);
    this.group.visible = true;
  }

  /** Move the handles to a (preview) brick without changing kind. */
  setBox(b: BrickData) {
    const [fx, fy, fz] = footprint(b);
    this.min.set(b.x, b.y * PLATE_HEIGHT, b.z);
    this.max.set(b.x + fx, (b.y + fy) * PLATE_HEIGHT, b.z + fz);
    this.layout();
  }

  /** Draw the handles in a moving body's grid frame (null: the world). Positions stay in that frame. */
  setFrame(frame: THREE.Matrix4 | null) {
    if (!frame) {
      this.group.matrixAutoUpdate = true;
      return;
    }
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(frame);
    this.group.matrixWorldNeedsUpdate = true;
  }

  hide() {
    this.group.visible = false;
    this.active = -1;
    this.setHover(-1);
  }

  /** Centre of the face handle `i` sits on (world). */
  anchor(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    const h = HANDLES[i];
    out.addVectors(this.min, this.max).multiplyScalar(0.5);
    out.setComponent(h.axis, h.sign > 0 ? this.max.getComponent(h.axis) : this.min.getComponent(h.axis));
    return out;
  }

  /** World units per screen unit at handle `i` for a camera at `camPos`. */
  private unit(i: number, camPos: THREE.Vector3): number {
    return unitAt(Math.max(0.5, this.anchor(i, tmp).distanceTo(camPos)), this.fov);
  }

  /** Per frame: follow the camera so the handles keep their size on screen. */
  update(camPos: THREE.Vector3, fovDeg: number) {
    this.camPos.copy(camPos);
    this.fov = fovDeg;
    this.layout();
  }

  private layout() {
    if (!this.kind) return;
    this.meshes[this.kind].forEach((m, i) => {
      this.anchor(i, m.position);
      m.scale.setScalar(this.unit(i, this.camPos));
      const k = i === this.active ? 1.75 : i === this.hovered ? 1.45 : 1;
      (m.material as THREE.MeshBasicMaterial).color.setRGB(k, k, i === this.active || i === this.hovered ? 0.55 : 1);
    });
  }

  setHover(i: number) {
    if (i === this.hovered) return;
    this.hovered = i;
    this.layout();
  }

  setActive(i: number) {
    this.active = i;
    this.layout();
  }

  /**
   * The handle under the ray, or -1. The ray's origin is the camera, so the handle sizes are
   * worked out for it (no need to wait for the next frame after the camera moved).
   */
  pick(ray: THREE.Ray): number {
    if (!this.group.visible || !this.kind) return -1;
    let best = -1;
    let bestT = Infinity;
    const a = new THREE.Vector3();
    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const onRay = new THREE.Vector3();
    for (let i = 0; i < HANDLES.length; i++) {
      const h = HANDLES[i];
      const u = this.unit(i, ray.origin);
      this.anchor(i, a);
      let d2: number;
      let r: number;
      if (this.kind === 'balls') {
        r = BALL_R * u * 1.3;
        d2 = ray.distanceSqToPoint(a);
        ray.closestPointToPoint(a, onRay);
      } else {
        r = CONE_R * u * 1.25;
        p0.copy(a);
        p0.setComponent(h.axis, a.getComponent(h.axis) + h.sign * ARROW_GAP * u);
        p1.copy(a);
        p1.setComponent(h.axis, a.getComponent(h.axis) + h.sign * (ARROW_GAP + SHAFT_LEN + CONE_LEN) * u);
        d2 = ray.distanceSqToSegment(p0, p1, onRay);
      }
      if (d2 > r * r) continue;
      const t = onRay.distanceTo(ray.origin);
      if (t < bestT) {
        bestT = t;
        best = i;
      }
    }
    return best;
  }

  /** Test hook: what is shown, how it is drawn and its scale per distance (constant screen size). */
  info() {
    const ms = this.kind ? this.meshes[this.kind] : [];
    return {
      kind: this.kind,
      visible: this.group.visible,
      count: ms.filter((m) => m.visible).length,
      depthTest: ms.every((m) => (m.material as THREE.Material).depthTest === false),
      renderOrder: ms[0]?.renderOrder ?? 0,
      colors: ms.map((m) => m.userData.base as string),
      /** scale / distance to the camera: the same for every handle when the size is constant on screen */
      scalePerDist: ms.map((m) => m.scale.x / Math.max(0.5, m.position.distanceTo(this.camPos))),
      positions: ms.map((m) => m.position.toArray()),
    };
  }
}

const tmp = new THREE.Vector3();
