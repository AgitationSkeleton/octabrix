/**
 * Time of day for the game settings: an environment (sky + light) for a sky choice and an hour.
 *
 * The four clear skies are times of day themselves (morning 8:00, day 14:00, sunset 18:30, night),
 * so for them the hour decides: between the presets the colours, light and sun position blend
 * (as on the title screen). A static hour that belongs to another clear sky than the one chosen
 * (settings written without a matching hour) shows the chosen preset as it is. Overcast darkens
 * toward night; space keeps its look while its sun swings round when time cycles. Cube-map skies
 * (cubeSkies.ts) are pictures, so they keep their light at every hour.
 */
import * as THREE from 'three';
import { ENVIRONMENTS, Environment } from './environments';
import { SkyStyle } from './sky';
import { cubeEnvironment } from './cubeSkies';

export type ClearSky = 'morning' | 'day' | 'sunset' | 'night';
export const CLEAR_SKIES: readonly string[] = ['morning', 'day', 'sunset', 'night'];
/** The hour each clear sky stands for. */
export const PRESET_HOURS: Record<ClearSky, number> = { morning: 8, day: 14, sunset: 18.5, night: 0 };

const env = (id: string) => ENVIRONMENTS.find((e) => e.id === id)!;
/** Keyframes over the day: [hour, preset]. Night holds from 21:30 to 4:30. */
const KEYS: [number, ClearSky][] = [
  [0, 'night'],
  [4.5, 'night'],
  [8, 'morning'],
  [14, 'day'],
  [18.5, 'sunset'],
  [21.5, 'night'],
  [24, 'night'],
];

const lerpC = (a: THREE.Color, b: THREE.Color, k: number) => a.clone().lerp(b, k);
const lerpN = (a: number, b: number, k: number) => a + (b - a) * k;

function blendSky(a: SkyStyle, b: SkyStyle, k: number): SkyStyle {
  return {
    zenith: lerpC(a.zenith, b.zenith, k),
    horizon: lerpC(a.horizon, b.horizon, k),
    haze: lerpC(a.haze, b.haze, k),
    hazeAmount: lerpN(a.hazeAmount, b.hazeAmount, k),
    below: lerpC(a.below, b.below, k),
    discColor: lerpC(a.discColor, b.discColor, k),
    discSize: lerpN(a.discSize, b.discSize, k),
    glow: lerpN(a.glow, b.glow, k),
    stars: lerpN(a.stars, b.stars, k),
    cloudCover: lerpN(a.cloudCover, b.cloudCover, k),
    cloudColor: lerpC(a.cloudColor, b.cloudColor, k),
    cloudShade: lerpC(a.cloudShade, b.cloudShade, k),
  };
}

/** Blend two environments; the azimuth always moves forward (the sun goes one way round). */
export function blendEnvironments(a: Environment, b: Environment, k: number): Environment {
  if (k <= 0) return a;
  if (k >= 1) return b;
  let az1 = b.azimuth;
  while (az1 < a.azimuth) az1 += 360;
  return {
    id: k < 0.5 ? a.id : b.id,
    name: 'Blend',
    elevation: lerpN(a.elevation, b.elevation, k),
    azimuth: lerpN(a.azimuth, az1, k),
    sun: lerpC(a.sun, b.sun, k),
    skyAmbient: lerpC(a.skyAmbient, b.skyAmbient, k),
    groundAmbient: lerpC(a.groundAmbient, b.groundAmbient, k),
    shadowColor: lerpC(a.shadowColor, b.shadowColor, k),
    shadows: a.shadows && b.shadows,
    sky: blendSky(a.sky, b.sky, k),
  };
}

const wrap = (h: number) => ((h % 24) + 24) % 24;

/** Which keyframes an hour falls between, and how far (smoothed, so it lingers near each preset). */
function segment(hour: number): { a: ClearSky; b: ClearSky; k: number } {
  const h = wrap(hour);
  for (let i = 0; i < KEYS.length - 1; i++) {
    const [h0, a] = KEYS[i];
    const [h1, b] = KEYS[i + 1];
    if (h >= h0 && h <= h1) {
      const f = (h - h0) / (h1 - h0);
      return { a, b, k: f * f * (3 - 2 * f) };
    }
  }
  return { a: 'night', b: 'night', k: 0 };
}

/** The clear sky an hour is closest to. */
export function nearestClearSky(hour: number): ClearSky {
  const s = segment(hour);
  return s.k < 0.5 ? s.a : s.b;
}

/** The clear-sky environment at an hour. */
export function clearSkyAt(hour: number): Environment {
  const s = segment(hour);
  return blendEnvironments(env(s.a), env(s.b), s.k);
}

/** 0 by day .. 1 at night (how much of the night preset is in the clear sky at that hour). */
export function nightFactor(hour: number): number {
  const s = segment(hour);
  return (s.a === 'night' ? 1 - s.k : 0) + (s.b === 'night' ? s.k : 0);
}

let overcastNight: Environment | null = null;
function darkOvercast(): Environment {
  if (overcastNight) return overcastNight;
  const o = env('overcast');
  const dim = (c: THREE.Color, k: number) => c.clone().multiplyScalar(k);
  overcastNight = {
    ...o,
    id: 'overcast',
    sun: dim(o.sun, 0.4),
    skyAmbient: dim(o.skyAmbient, 0.4),
    groundAmbient: dim(o.groundAmbient, 0.4),
    sky: { ...o.sky, zenith: dim(o.sky.zenith, 0.2), horizon: dim(o.sky.horizon, 0.25), haze: dim(o.sky.haze, 0.25), below: dim(o.sky.below, 0.2), discColor: dim(o.sky.discColor, 0.3), cloudColor: dim(o.sky.cloudColor, 0.22), cloudShade: dim(o.sky.cloudShade, 0.2) },
  };
  return overcastNight;
}

/**
 * The environment for a sky choice at `hour`. `startHour` is where a cycling day began (space
 * turns its sun by the time passed since); `cycling` false = a static time of day.
 */
export function environmentFor(sky: string, hour: number, cycling = false, startHour = hour): Environment {
  // a cube-map sky is a fixed picture: its light stays put whatever the hour or cycling
  const cube = cubeEnvironment(sky);
  if (cube) return cube;
  if (CLEAR_SKIES.includes(sky)) {
    if (!cycling && nearestClearSky(hour) !== sky) return env(sky);
    return clearSkyAt(hour);
  }
  if (sky === 'overcast') return blendEnvironments(env('overcast'), darkOvercast(), nightFactor(hour));
  const base = env(ENVIRONMENTS.some((e) => e.id === sky) ? sky : 'day');
  if (!cycling) return base;
  return { ...base, azimuth: base.azimuth + (hour - startHour) * 15 };
}

/** "2:00 PM" style label for an hour. */
export function hourLabel(hour: number): string {
  const h = wrap(hour);
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}
