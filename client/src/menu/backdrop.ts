/**
 * Title screen background: the game's procedural sky (render/sky.ts), baked into a small cube map
 * and turned slowly about the vertical, while the time of day drifts morning -> day -> sunset ->
 * night and round again by blending the environment presets (render/environments.ts). The
 * lighting of anything drawn with the shared uniforms follows the same blend.
 *
 * After each full day a cube-map sky (render/cubeSkies.ts; a different one each time from
 * TITLE_SKIES) fades in over the procedural sky, stays a while and fades out again; its light
 * blends in with it. Its faces are only fetched when its turn comes.
 */
import * as THREE from 'three';
import { createSky, SkyStyle } from '../render/sky';
import { ENVIRONMENTS, Environment, sunDirection } from '../render/environments';
import { cubeEnvironment, loadCubeTexture, loadSkyIndex } from '../render/cubeSkies';
import { blendEnvironments } from '../render/timeOfDay';
import { applyLook, LOOKS } from '../render/lookPresets';
import { SharedUniforms } from '../render/ffMaterial';

const CYCLE = ['morning', 'day', 'sunset', 'night'].map((id) => ENVIRONMENTS.find((e) => e.id === id)!);
/** Seconds per step between two presets. */
const STEP_SECONDS = 40;
/** Radians per second the sky turns. */
const SPIN = 0.02;
/** Cube-map skies the title screen shows between days, in turn. */
export const TITLE_SKIES = ['bryce-golden', 'wire-ice', 'bryce-sunset', 'grad-castle', 'bryce-noon', 'wire-police', 'bryce-alien', 'grad-town'];
/** Cube sky timing (seconds): fade in, hold, fade out. */
const CUBE_FADE = 5;
const CUBE_HOLD = 30;

/** A sky-box mesh drawing a loaded cube texture at some opacity (into the backdrop's cube map). */
function cubeSkyMesh() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uCube: { value: null as THREE.CubeTexture | null }, uMix: { value: 0 } },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform samplerCube uCube;
      uniform float uMix;
      varying vec3 vDir;
      void main() {
        // x mirrored, as three.js does for a loaded cube texture used as a background
        gl_FragColor = vec4(textureCube(uCube, vec3(-vDir.x, vDir.yz)).rgb, uMix);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -900;
  mesh.visible = false;
  return { mesh, mat };
}

const lerpColor = (a: THREE.Color, b: THREE.Color, k: number) => a.clone().lerp(b, k);

function blendSky(a: SkyStyle, b: SkyStyle, k: number): SkyStyle {
  const n = (x: number, y: number) => x + (y - x) * k;
  return {
    zenith: lerpColor(a.zenith, b.zenith, k),
    horizon: lerpColor(a.horizon, b.horizon, k),
    haze: lerpColor(a.haze, b.haze, k),
    hazeAmount: n(a.hazeAmount, b.hazeAmount),
    below: lerpColor(a.below, b.below, k),
    discColor: lerpColor(a.discColor, b.discColor, k),
    discSize: n(a.discSize, b.discSize),
    glow: n(a.glow, b.glow),
    stars: n(a.stars, b.stars),
    cloudCover: n(a.cloudCover, b.cloudCover),
    cloudColor: lerpColor(a.cloudColor, b.cloudColor, k),
    cloudShade: lerpColor(a.cloudShade, b.cloudShade, k),
  };
}

/** Azimuths unwrapped so the sun keeps moving the same way round the cycle. */
function unwrappedAzimuth(i: number): number {
  let az = CYCLE[0].azimuth;
  for (let j = 1; j <= i; j++) {
    let next = CYCLE[j % CYCLE.length].azimuth;
    while (next < az) next += 360;
    az = next;
  }
  return az;
}

export function blendEnvironment(t: number): Environment {
  const n = CYCLE.length;
  const tt = ((t % n) + n) % n;
  const i = Math.floor(tt);
  const f = tt - i;
  const k = f * f * (3 - 2 * f); // linger near each preset
  const a = CYCLE[i];
  const b = CYCLE[(i + 1) % n];
  const az0 = unwrappedAzimuth(i);
  const az1 = unwrappedAzimuth(i + 1);
  return {
    id: 'blend',
    name: 'Blend',
    elevation: a.elevation + (b.elevation - a.elevation) * k,
    azimuth: az0 + (az1 - az0) * k,
    sun: lerpColor(a.sun, b.sun, k),
    skyAmbient: lerpColor(a.skyAmbient, b.skyAmbient, k),
    groundAmbient: lerpColor(a.groundAmbient, b.groundAmbient, k),
    shadowColor: lerpColor(a.shadowColor, b.shadowColor, k),
    shadows: false,
    sky: blendSky(a.sky, b.sky, k),
  };
}

export class Backdrop {
  /** Where the sun (or moon) disc is in the sky. */
  readonly sunDir = new THREE.Vector3(0.7, 0.6, 0.3).normalize();
  /**
   * Where the light on the bricks comes from: the environment's height and colour, but always from
   * the front right, so the logo's faces stay lit while the sky turns.
   */
  readonly lightDir = new THREE.Vector3();
  lightAzimuth = 62;
  private sky = createSky(this.sunDir);
  private skyScene = new THREE.Scene();
  private target = new THREE.WebGLCubeRenderTarget(256, { generateMipmaps: false });
  private cubeCam: THREE.CubeCamera;
  /** Position in the cycle: 0 morning, 1 day, 2 sunset, 3 night (fractions blend). */
  time = 1;
  /** Multiplies the passage of time (tests). */
  speed = 1;
  spin = 0;
  /** Tilt of the sky toward the viewer (radians), so more of the cloud deck shows. */
  tilt = -0.5;
  private sinceBake = Infinity;
  private bakedTime = NaN;
  private cubeSky = cubeSkyMesh();
  /** Cube sky turn: which one (index into TITLE_SKIES), its loaded faces, seconds into its turn. */
  private cubeTurn = -1;
  private cubeTex: THREE.CubeTexture | null = null;
  private cubeClock = 0;
  /** Procedural days shown since the last cube sky. */
  private lastDay = Math.floor(this.time / 4);
  /** 0..1: how much of the cube sky shows. */
  cubeMix = 0;
  /** The cube sky now showing or loading (tests). */
  cubeId: string | null = null;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private shared: SharedUniforms,
    public look = 0,
  ) {
    this.target.texture.colorSpace = THREE.NoColorSpace;
    this.skyScene.add(this.sky.mesh);
    this.skyScene.add(this.cubeSky.mesh);
    this.cubeCam = new THREE.CubeCamera(0.1, 100, this.target);
  }

  get texture() {
    return this.target.texture;
  }

  /** Advance time, re-light, and re-bake the sky when it has drifted enough. */
  update(dt: number) {
    this.time += (dt * this.speed) / STEP_SECONDS;
    this.spin += dt * SPIN;
    this.sinceBake += dt;
    const fading = this.updateCube(dt);
    if (this.sinceBake >= (fading ? 0.05 : 0.5) || Number.isNaN(this.bakedTime)) this.bake();
  }

  /** Start the next cube sky (loads its faces; the fade starts once they are in). */
  showCubeSky(turn = this.cubeTurn + 1) {
    this.cubeTurn = turn;
    const id = TITLE_SKIES[((turn % TITLE_SKIES.length) + TITLE_SKIES.length) % TITLE_SKIES.length];
    this.cubeId = id;
    this.cubeTex = null;
    this.cubeClock = 0;
    loadSkyIndex()
      .then(() => (cubeEnvironment(id) ? loadCubeTexture(id) : null))
      .then((t) => {
        if (this.cubeId !== id) return;
        if (!t) this.cubeId = null; // not available: skip this turn
        else this.cubeTex = t;
      })
      .catch(() => {
        if (this.cubeId === id) this.cubeId = null;
      });
  }

  /** Cube sky fade in / hold / fade out; true while fading. */
  private updateCube(dt: number): boolean {
    const day = Math.floor(this.time / 4);
    if (!this.cubeId && day > this.lastDay) {
      this.lastDay = day;
      this.showCubeSky();
    }
    if (!this.cubeId || !this.cubeTex) {
      this.cubeMix = 0;
      return false;
    }
    this.cubeClock += dt * Math.max(1, this.speed / 50);
    const t = this.cubeClock;
    const mix = t < CUBE_FADE ? t / CUBE_FADE : t < CUBE_FADE + CUBE_HOLD ? 1 : 1 - (t - CUBE_FADE - CUBE_HOLD) / CUBE_FADE;
    this.cubeMix = Math.max(0, Math.min(1, mix));
    if (t >= CUBE_HOLD + 2 * CUBE_FADE) {
      this.cubeId = null;
      this.cubeTex = null;
      this.cubeMix = 0;
      this.lastDay = day;
    }
    return this.cubeMix > 0 && this.cubeMix < 1;
  }

  bake() {
    let env = blendEnvironment(this.time);
    const cube = this.cubeId && this.cubeTex && this.cubeMix > 0 ? cubeEnvironment(this.cubeId) : null;
    if (cube) env = { ...blendEnvironments(env, cube, this.cubeMix), shadows: false };
    this.cubeSky.mesh.visible = !!cube;
    this.cubeSky.mat.uniforms.uCube.value = this.cubeTex;
    this.cubeSky.mat.uniforms.uMix.value = this.cubeMix;
    applyLook(this.shared, LOOKS[this.look] ?? LOOKS[0], { ...env, azimuth: this.lightAzimuth }, { sunDir: this.lightDir, points: [] });
    sunDirection(env, this.sunDir);
    this.shared.uFog.value.w = 0; // no fog in the sky
    this.sky.setStyle(env.sky);
    this.cubeCam.update(this.renderer, this.skyScene);
    this.sinceBake = 0;
    this.bakedTime = this.time;
  }

  /** Use the sky as this scene's background, turned by the current spin. */
  applyTo(scene: THREE.Scene) {
    // a cube sky in full: its own faces (sharper than the small baked map)
    scene.background = this.cubeMix >= 1 && this.cubeTex ? this.cubeTex : this.target.texture;
    scene.backgroundRotation.set(this.tilt, this.spin, 0);
  }

  dispose() {
    this.target.dispose();
    this.sky.mesh.geometry.dispose();
    (this.sky.mesh.material as THREE.Material).dispose();
    this.cubeSky.mesh.geometry.dispose();
    this.cubeSky.mat.dispose();
  }
}
