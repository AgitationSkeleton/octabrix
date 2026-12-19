/**
 * Pooled impact particles for melee hits on bricks: hot sparks (additive points) and brick chips
 * (small opaque squares in the brick's colour). One Points object per kind, fixed pools, simulated on
 * the CPU; nothing is allocated per hit.
 */
import * as THREE from 'three';

const GRAVITY = 196.2 * 0.5;

const vert = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aAlpha <= 0.0 ? 0.0 : max(1.0, aSize * uScale / max(0.1, -mv.z));
  vColor = aColor;
  vAlpha = aAlpha;
}`;

const sparkFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  float k = (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(vColor * k * vAlpha * 1.6, 1.0);
}`;

const chipFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.0) discard;
  gl_FragColor = vec4(vColor, 1.0);
}`;

class Pool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private age: Float32Array;
  private size0: Float32Array;
  private next = 0;
  live = 0;
  readonly uniforms = { uScale: { value: 500 } };

  constructor(
    private n: number,
    additive: boolean,
    private drag: number,
  ) {
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.age = new Float32Array(n).fill(1e9);
    this.size0 = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: additive ? sparkFrag : chipFrag,
      transparent: additive,
      depthWrite: !additive,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  emit(at: THREE.Vector3, vel: THREE.Vector3, rgb: [number, number, number], size: number, life: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    if (this.age[i] >= this.life[i]) this.live++;
    this.pos.set([at.x, at.y, at.z], i * 3);
    this.vel.set([vel.x, vel.y, vel.z], i * 3);
    this.col.set(rgb, i * 3);
    this.size0[i] = size;
    this.size[i] = size;
    this.alpha[i] = 1;
    this.life[i] = life;
    this.age[i] = 0;
    this.points.visible = true;
  }

  update(dt: number) {
    if (this.live === 0) return;
    let live = 0;
    const damp = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) continue;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.alpha[i] = 0;
        continue;
      }
      live++;
      const k = i * 3;
      this.vel[k + 1] -= GRAVITY * dt;
      this.vel[k] *= damp;
      this.vel[k + 1] *= damp;
      this.vel[k + 2] *= damp;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      const u = this.age[i] / this.life[i];
      this.alpha[i] = 1 - u * u;
      this.size[i] = this.size0[i] * (1 - 0.5 * u);
    }
    this.live = live;
    const g = this.points.geometry;
    for (const a of ['position', 'aSize', 'aAlpha', 'aColor']) g.getAttribute(a).needsUpdate = true;
    if (live === 0) this.points.visible = false;
  }
}

const _v = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();

export class ImpactFx {
  readonly group = new THREE.Group();
  private sparks = new Pool(192, true, 3);
  private chips = new Pool(96, false, 1);
  /** Hits drawn so far (tests). */
  emitted = { sparks: 0, chips: 0, glows: 0 };

  constructor(private viewHeight: () => number = () => window.innerHeight) {
    this.group.add(this.sparks.points, this.chips.points);
    this.group.name = 'impactFx';
  }

  /** A burst on a surface with grid normal n. kind: 'sword' (white-yellow sparks + chips) or 'saber' (orange sparks + glow). */
  burst(kind: 'sword' | 'saber', at: THREE.Vector3, n: [number, number, number], brickRgb: [number, number, number] | null, strength = 1) {
    const nrm = _v.set(n[0], n[1], n[2]);
    // two tangents for spraying sideways
    _t1.set(n[1], n[2], n[0]).cross(nrm).normalize();
    _t2.crossVectors(nrm, _t1);
    const spray = (speed: number, spread: number) =>
      new THREE.Vector3()
        .copy(nrm)
        .multiplyScalar(speed * (0.4 + Math.random() * 0.6))
        .addScaledVector(_t1, (Math.random() * 2 - 1) * speed * spread)
        .addScaledVector(_t2, (Math.random() * 2 - 1) * speed * spread);
    const p = at.clone().addScaledVector(nrm, 0.04);
    if (kind === 'sword') {
      const count = Math.round(7 * strength);
      for (let i = 0; i < count; i++) this.sparks.emit(p, spray(22, 0.9), [1, 0.92, 0.6], 0.2, 0.25 + Math.random() * 0.15);
      if (brickRgb) {
        const rgb: [number, number, number] = [brickRgb[0] / 255, brickRgb[1] / 255, brickRgb[2] / 255];
        const nc = Math.round(5 * strength);
        for (let i = 0; i < nc; i++) this.chips.emit(p, spray(16, 0.8).add(new THREE.Vector3(0, 6, 0)), rgb, 0.2, 0.5 + Math.random() * 0.3);
        this.emitted.chips += nc;
      }
      this.emitted.sparks += count;
    } else {
      const count = Math.round(5 * strength);
      for (let i = 0; i < count; i++) this.sparks.emit(p, spray(16, 1.1), [1, 0.55 + Math.random() * 0.25, 0.15], 0.16, 0.25 + Math.random() * 0.2);
      // the glow where the blade bites: one big soft point that fades fast
      this.sparks.emit(p, new THREE.Vector3(), [1, 0.5, 0.12], 0.8 * Math.max(0.6, strength), 0.12);
      this.emitted.sparks += count;
      this.emitted.glows++;
    }
  }

  update(dt: number) {
    const s = this.viewHeight() / (2 * Math.tan(THREE.MathUtils.degToRad(35)));
    this.sparks.uniforms.uScale.value = s;
    this.chips.uniforms.uScale.value = s;
    this.sparks.update(dt);
    this.chips.update(dt);
  }

  get live() {
    return this.sparks.live + this.chips.live;
  }
}
