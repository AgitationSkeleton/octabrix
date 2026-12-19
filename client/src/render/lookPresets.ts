/**
 * Look presets: how things are rendered (docs/research/rendering-bricks-editor.md §2.4).
 * The light itself (sun, ambient, sky, shadow colour) comes from the environment (environments.ts).
 *
 * "Classic'08" is tuned from docs/research/period-renderer-notes.md: tight bright plastic specular
 * tinted by the sun, real view vector, hemisphere ambient, no fog, hard modulative shadows,
 * texture-only studs. "Torque'05" is flatter: flat ambient, no specular, side gradient, exp2 fog.
 */
import * as THREE from 'three';
import { FFLight, FogMode, SharedUniforms, setLights } from './ffMaterial';
import { Environment, sunDirection } from './environments';

export interface LookPreset {
  name: string;
  /** Flatten the environment's hemisphere ambient to its average. */
  flatAmbient: boolean;
  /** Weak cool fill light opposite the sun (the period's second light). */
  fill: boolean;
  specular: boolean;
  power: number;
  matSpecular: number;
  /** Specular colour of the sun: white, or the sun's own colour (2009-10 shader path). */
  sunTintedSpecular: boolean;
  localViewer: boolean;
  fog: { mode: FogMode; start: number; end: number; density: number };
  sideGradient: boolean;
  shadows: boolean;
  /** Soft bevels on brick edges (the late-2007 bevels; seams between bricks read naturally). */
  bevels: boolean;
  /** Real 3D studs near the camera by default (2008 had texture studs only). */
  studs3d: boolean;
}

export const LOOKS: LookPreset[] = [
  {
    name: "Classic'08",
    flatAmbient: false,
    fill: true,
    specular: true,
    power: 50,
    matSpecular: 0.8,
    sunTintedSpecular: true,
    localViewer: true,
    fog: { mode: FogMode.None, start: 120, end: 420, density: 0 },
    sideGradient: false,
    shadows: true,
    bevels: true,
    studs3d: true,
  },
  {
    name: "Torque'05",
    flatAmbient: true,
    fill: false,
    specular: false,
    power: 16,
    matSpecular: 0,
    sunTintedSpecular: false,
    localViewer: false,
    fog: { mode: FogMode.Exp2, start: 0, end: 0, density: 0.0062 },
    sideGradient: true,
    shadows: false,
    bevels: false,
    studs3d: true,
  },
];

export interface SceneLights {
  /** Shared vector: the sky and shadows read it too. */
  sunDir: THREE.Vector3;
  points: FFLight[];
}

export function applyLook(u: SharedUniforms, look: LookPreset, env: Environment, scene: SceneLights) {
  sunDirection(env, scene.sunDir);
  if (look.flatAmbient) {
    const avg = env.skyAmbient.clone().add(env.groundAmbient).multiplyScalar(0.5);
    u.uSkyAmbient.value.copy(avg);
    u.uGroundAmbient.value.copy(avg);
  } else {
    u.uSkyAmbient.value.copy(env.skyAmbient);
    u.uGroundAmbient.value.copy(env.groundAmbient);
  }
  u.uGlobalAmbient.value.setRGB(0, 0, 0);
  u.uSpecEnable.value = look.specular ? 1 : 0;
  u.uPower.value = look.power;
  u.uMatSpecular.value.setScalar(look.matSpecular);
  u.uLocalViewer.value = look.localViewer ? 1 : 0;
  u.uFog.value.set(look.fog.start, look.fog.end, look.fog.density, look.fog.mode);
  u.uSideGradient.value = look.sideGradient ? 1 : 0;
  u.uFogColor.value.copy(env.sky.horizon);
  u.uShadowColor.value.copy(env.shadowColor);

  const lights: FFLight[] = [
    {
      vec: scene.sunDir,
      directional: true,
      diffuse: env.sun,
      specular: look.sunTintedSpecular ? env.sun.clone() : new THREE.Color(1, 1, 1),
    },
  ];
  if (look.fill) {
    // fill light from the opposite side, slightly below the horizon, faint and cool
    const f = scene.sunDir.clone().multiplyScalar(-1);
    f.y = -0.2;
    const fill = env.skyAmbient.clone().multiplyScalar(0.16);
    lights.push({ vec: f, directional: true, diffuse: fill, specular: new THREE.Color(0, 0, 0) });
  }
  lights.push(...scene.points);
  setLights(u, lights);
}
