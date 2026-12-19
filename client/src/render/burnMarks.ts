/**
 * Beam-saber burn marks, after the JK2 / JKA approach (docs/research/combat-jk2-q3.md, section 7):
 * each frame the blade touches a surface, a short strip is laid from the last contact point to the
 * new one. A strip starts as a bright orange glowing streak, cools to a dark scorch over a second or
 * two, stays a while and fades out.
 *
 * Unlike the Quake-family engines (which project the quad onto the world's brush polygons), the
 * strips here sit on the hit brick's face: the segment is projected onto that face plane, clipped
 * to the face rectangle and lifted a hair off it. Marks remember their brick, so removing or moving
 * a brick clears them (clearBrick).
 *
 * Cost: one mesh, one draw call, a fixed pool of MAX_QUADS quads reused oldest-first (JK2 also
 * recycles its oldest mark polys when its pool of 256 is full). Updating the pool rewrites only the
 * one quad that changed.
 */
import * as THREE from 'three';

/** Liquids (water, lava) take no weapon marks of any kind. */
export const isLiquid = (b: Pick<Brick, 'kind'>) => b.kind === 'water' || b.kind === 'lava';
import { Brick, PLATE_HEIGHT, footprint } from '../world/brick';

export const MAX_QUADS = 320;
/** Seconds a mark lasts in all (it fades out over the last FADE seconds). */
export const MARK_LIFE = 16;
const FADE = 2.5;
/** Half the strip width in studs. */
const HALF_WIDTH = 0.09;
/** Lift off the face so the strip does not z-fight with it. */
const LIFT = 0.012;

const vert = /* glsl */ `
attribute float aBirth;
varying vec2 vUv;
varying float vBirth;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vBirth = aBirth;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const frag = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vBirth;
varying vec3 vWorld;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  float age = uTime - vBirth;
  if (age < 0.0 || age > ${MARK_LIFE.toFixed(1)}) discard;
  float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float ends = smoothstep(0.0, 0.18, min(vUv.x, 1.0 - vUv.x));
  float core = smoothstep(0.0, 0.85, across) * ends;
  if (core <= 0.0) discard;
  float grit = 0.65 + 0.35 * hash(floor(vWorld * 22.0));
  // glow: white-orange for a moment, then orange cooling to nothing over ~1.5 s (JK2: the glow
  // pass lives 1.5 s, full for 0.5 s, then fades to black)
  float glow = age < 0.25 ? 1.0 : exp(-(age - 0.25) * 2.4);
  float life = 1.0 - smoothstep(${(MARK_LIFE - FADE).toFixed(1)}, ${MARK_LIFE.toFixed(1)}, age);
  vec3 hot = mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.85, 0.55), smoothstep(0.55, 1.0, across) * glow);
  vec3 glowCol = hot * glow * (1.7 * sqrt(core)) * grit;
  // scorch: the dark burn underneath, growing in as the glow cools
  float scorch = 0.78 * core * grit * life * (1.0 - 0.55 * glow);
  // premultiplied: rgb is added, alpha darkens what is behind (blend ONE, ONE_MINUS_SRC_ALPHA)
  gl_FragColor = vec4(glowCol + vec3(0.06, 0.035, 0.02) * scorch, scorch);
}`;

export class BurnMarks {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(MAX_QUADS * 4 * 3);
  private uv = new Float32Array(MAX_QUADS * 4 * 2);
  private birth = new Float32Array(MAX_QUADS * 4).fill(-1e6);
  /** Brick id per quad (-1 = free). */
  private owner = new Int32Array(MAX_QUADS).fill(-1);
  private next = 0;
  private live = 0;
  private time = 0;
  private geo = new THREE.BufferGeometry();
  private uniforms = { uTime: { value: 0 } };

  constructor() {
    const idx = new Uint16Array(MAX_QUADS * 6);
    for (let q = 0; q < MAX_QUADS; q++) idx.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aBirth', new THREE.BufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide, // strips are laid on faces of every orientation
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'burnMarks';
    this.mesh.visible = false;
  }

  /** Marks currently showing. */
  get count() {
    return this.live;
  }

  update(dt: number) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    // retire expired quads now and then (cheap scan of a small pool)
    if (this.live > 0 && Math.floor(this.time * 2) !== Math.floor((this.time - dt) * 2)) {
      for (let q = 0; q < MAX_QUADS; q++) if (this.owner[q] >= 0 && this.time - this.birth[q * 4] > MARK_LIFE) this.free(q);
      this.flush();
    }
    this.mesh.visible = this.live > 0;
  }

  /**
   * Lay a strip on the face of `b` whose grid normal is `normal`, from p0 to p1 (world points near
   * that face). Returns false if nothing was left after clipping to the face.
   */
  add(b: Brick, normal: [number, number, number], p0: THREE.Vector3, p1: THREE.Vector3, halfWidth = HALF_WIDTH): boolean {
    if (b.type !== 'brick' && b.type !== 'plate') return false; // only flat box faces take marks
    if (isLiquid(b)) return false; // water and lava never scorch
    const axis = normal[0] !== 0 ? 0 : normal[1] !== 0 ? 1 : 2;
    const sign = normal[axis];
    const [fx, fy, fz] = footprint(b);
    const lo = [b.x, b.y * PLATE_HEIGHT, b.z];
    const hi = [b.x + fx, (b.y + fy) * PLATE_HEIGHT, b.z + fz];
    const plane = (sign > 0 ? hi[axis] : lo[axis]) + sign * LIFT;
    const ua = axis === 0 ? 1 : 0; // the two in-face axes
    const va = axis === 2 ? 1 : 2;
    const a = [p0.x, p0.y, p0.z];
    const c = [p1.x, p1.y, p1.z];
    // clip the segment to the face rectangle (Liang-Barsky in the face's 2D frame)
    let t0 = 0;
    let t1 = 1;
    for (const k of [ua, va]) {
      const d = c[k] - a[k];
      for (const [p, q] of [
        [-d, a[k] - lo[k]],
        [d, hi[k] - a[k]],
      ]) {
        if (p === 0) {
          if (q < 0) return false;
        } else {
          const r = q / p;
          if (p < 0) t0 = Math.max(t0, r);
          else t1 = Math.min(t1, r);
        }
      }
    }
    if (t0 > t1) return false;
    const s = [0, 0, 0];
    const e = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      s[k] = a[k] + (c[k] - a[k]) * t0;
      e[k] = a[k] + (c[k] - a[k]) * t1;
    }
    s[axis] = e[axis] = plane;
    let du = e[ua] - s[ua];
    let dv = e[va] - s[va];
    let len = Math.hypot(du, dv);
    if (len < 1e-4) {
      du = 1;
      dv = 0;
      len = 0;
    } else {
      du /= len;
      dv /= len;
    }
    // corners: start - along*hw -/+ side*hw, end + along*hw -/+ side*hw (JK2 stretches the quad
    // by its radius along the travel direction too); clamped to the face so nothing overhangs
    const hw = halfWidth;
    const corner = (base: number[], along: number, side: number, out: number[]) => {
      out[axis] = plane;
      out[ua] = Math.min(hi[ua], Math.max(lo[ua], base[ua] + du * along - dv * side));
      out[va] = Math.min(hi[va], Math.max(lo[va], base[va] + dv * along + du * side));
    };
    const q = this.next;
    this.next = (this.next + 1) % MAX_QUADS;
    if (this.owner[q] < 0) this.live++;
    this.owner[q] = b.id;
    const tmp = [0, 0, 0];
    const corners: [number[], number, number][] = [
      [s, -hw, -hw],
      [e, hw, -hw],
      [e, hw, hw],
      [s, -hw, hw],
    ];
    corners.forEach(([base, al, sd], i) => {
      corner(base, al, sd, tmp);
      this.pos.set(tmp, (q * 4 + i) * 3);
      this.uv.set([al < 0 ? 0 : 1, sd < 0 ? 0 : 1], (q * 4 + i) * 2);
      this.birth[q * 4 + i] = this.time;
    });
    this.flush(q);
    this.mesh.visible = true;
    return true;
  }

  /** Remove every mark on brick `id` (the brick was removed, moved or changed). */
  clearBrick(id: number) {
    if (this.live === 0) return;
    let any = false;
    for (let q = 0; q < MAX_QUADS; q++)
      if (this.owner[q] === id) {
        this.free(q);
        any = true;
      }
    if (any) this.flush();
  }

  clearAll() {
    if (this.live === 0) return;
    for (let q = 0; q < MAX_QUADS; q++) if (this.owner[q] >= 0) this.free(q);
    this.flush();
  }

  /** Brick ids that carry marks (tests). */
  owners(): number[] {
    return [...new Set([...this.owner].filter((x) => x >= 0))];
  }

  private free(q: number) {
    this.owner[q] = -1;
    this.live--;
    this.pos.fill(0, q * 12, q * 12 + 12);
    this.birth.fill(-1e6, q * 4, q * 4 + 4);
  }

  /** Upload changes: one quad, or everything. */
  private flush(q?: number) {
    const attrs: [string, number][] = [
      ['position', 12],
      ['uv', 8],
      ['aBirth', 4],
    ];
    for (const [name, per] of attrs) {
      const at = this.geo.getAttribute(name) as THREE.BufferAttribute;
      at.clearUpdateRanges();
      if (q !== undefined) at.addUpdateRange(q * per, per);
      at.needsUpdate = true;
    }
  }
}
