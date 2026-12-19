/**
 * Capture the Flag models, our own: a flag (an octagonal pole with a gold knob and a cloth that
 * waves), the collar on top of a flag stand, the slab under a virtual (auto setup) stand, and the
 * marker diamond over carriers and dropped flags.
 *
 * Everything but the marker uses the fixed-function brick material, so it is lit like the bricks.
 * The cloth waves by vertex animation on the CPU: a small grid (8 x 4 quads, both sides) whose
 * positions and flat normals are rewritten each frame, a travelling wave that grows away from the
 * pole. Cheap for the handful of flags a level has, and faceted like the rest of the period look.
 */
import * as THREE from 'three';
import { RGB, frustum, hex, merge, toFF } from '../character/geometry';
import { knob, rod } from '../character/accessories/shapes';

const NX = 8;
const NY = 4;
/** Pole height, cloth size (studs, at scale 1). */
export const POLE_H = 9;
const CLOTH_W = 4.2;
const CLOTH_H = 2.7;
const CLOTH_TOP = POLE_H - 0.35;

const POLE_RGB: RGB = [226, 226, 222];
const KNOB_RGB: RGB = [245, 205, 48];

let poleGeo: THREE.BufferGeometry | null = null;
function poleGeometry(): THREE.BufferGeometry {
  if (poleGeo) return poleGeo;
  const pole = toFF(rod([0, 0, 0], [0, POLE_H, 0], 0.16, 0.14, 8), POLE_RGB);
  const top = toFF(knob([0, POLE_H + 0.18, 0], 0.32), KNOB_RGB);
  const g = merge([pole, top]);
  poleGeo = g;
  return g;
}

/** A flag: pole and waving cloth, base at the origin, cloth toward +X. */
export class FlagModel {
  readonly root = new THREE.Group();
  private cloth: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  /** Per vertex: u (0 at the pole .. 1), v (0 top .. 1 bottom). */
  private uv: Float32Array;
  private phase: number;
  private color = '';

  constructor(
    mat: THREE.Material,
    color: string,
    phase = 0,
  ) {
    this.phase = phase;
    const pole = new THREE.Mesh(poleGeometry(), mat);
    this.root.add(pole);
    // two triangles per quad and side, front side first then back side (reversed winding)
    const verts: [number, number][] = [];
    for (const side of [0, 1])
      for (let i = 0; i < NX; i++)
        for (let j = 0; j < NY; j++) {
          const a: [number, number] = [i / NX, j / NY];
          const b: [number, number] = [(i + 1) / NX, j / NY];
          const c: [number, number] = [(i + 1) / NX, (j + 1) / NY];
          const d: [number, number] = [i / NX, (j + 1) / NY];
          if (side === 0) verts.push(a, d, c, a, c, b);
          else verts.push(a, c, d, a, b, c);
        }
    this.uv = new Float32Array(verts.length * 2);
    verts.forEach(([u, v], k) => {
      this.uv[k * 2] = u;
      this.uv[k * 2 + 1] = v;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts.length * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts.length * 3), 3));
    this.fillPositions(g, 0);
    g.computeVertexNormals();
    this.geo = toFF(g, hex(color));
    this.color = color;
    this.cloth = new THREE.Mesh(this.geo, mat);
    this.cloth.frustumCulled = false;
    this.root.add(this.cloth);
  }

  private fillPositions(g: THREE.BufferGeometry, t: number) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const arr = p.array as Float32Array;
    const n = this.uv.length / 2;
    for (let k = 0; k < n; k++) {
      const u = this.uv[k * 2];
      const v = this.uv[k * 2 + 1];
      const grow = Math.pow(u, 1.15);
      const w = Math.sin(u * 7.2 - t * 5.2 + this.phase) * 0.42 + Math.sin(u * 3.1 + v * 2.3 - t * 3.1 + this.phase * 1.7) * 0.18;
      arr[k * 3] = 0.12 + u * CLOTH_W * (1 - 0.05 * Math.abs(w));
      arr[k * 3 + 1] = CLOTH_TOP - v * CLOTH_H - grow * 0.28 * (0.6 + 0.4 * Math.sin(t * 1.7 + this.phase));
      arr[k * 3 + 2] = w * grow;
    }
    p.needsUpdate = true;
  }

  setColor(color: string) {
    if (color === this.color) return;
    this.color = color;
    const rgb = hex(color);
    const a = this.geo.getAttribute('aColor') as THREE.BufferAttribute;
    const arr = a.array as Uint8Array;
    for (let i = 0; i < a.count; i++) arr.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
    a.needsUpdate = true;
  }

  /** Wave the cloth (t in seconds). */
  update(t: number) {
    if (!this.root.visible) return;
    this.fillPositions(this.geo, t);
    this.geo.computeVertexNormals();
  }

  dispose() {
    this.geo.dispose();
    this.root.removeFromParent();
  }
}

/** The team-coloured collar and socket on top of a flag stand (base at the origin). */
export function standCollar(mat: THREE.Material, color: string, slab: boolean): THREE.Mesh {
  const parts = [
    toFF(frustum(8, 1.55, 1.3, 0.22), hex(color)),
    toFF(frustum(8, 0.42, 0.36, 0.5).translate(0, 0.22, 0), [90, 90, 94]),
  ];
  if (slab) parts.push(toFF(new THREE.BoxGeometry(4, 0.8, 4).translate(0, -0.4, 0), [99, 95, 98]));
  const g = merge(parts);
  return new THREE.Mesh(g, mat);
}

let markerGeo: THREE.BufferGeometry | null = null;
/** A bright diamond drawn over everything (carriers, dropped flags). */
export function markerMesh(color: string): THREE.Mesh {
  markerGeo ??= new THREE.OctahedronGeometry(0.7, 0).scale(1, 1.5, 1);
  const m = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color), depthTest: false, depthWrite: false, transparent: true, opacity: 0.9 }));
  m.renderOrder = 999;
  m.frustumCulled = false;
  return m;
}
