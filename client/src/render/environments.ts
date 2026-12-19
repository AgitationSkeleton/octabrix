/**
 * Environments: time of day + sky + the lighting that goes with it. Looks (lookPresets.ts) say
 * HOW things are rendered; environments say WHAT light there is.
 *
 * "Day" is the period default (14:00, sun about 40 degrees up; docs/research/period-renderer-notes.md).
 * Brightness is calibrated against period screenshots (docs/research/lighting-comparison.md): lit
 * faces clip slightly above the paint colour, and changing the sky barely tints the light.
 * The others are our own presets for testing the lighting under different skies.
 */
import * as THREE from 'three';
import { SkyStyle } from './sky';

export interface Environment {
  id: string;
  name: string;
  /** Sun (or moon) elevation and azimuth in degrees. Azimuth 0 = +X, 90 = +Z. */
  elevation: number;
  azimuth: number;
  sun: THREE.Color;
  skyAmbient: THREE.Color;
  groundAmbient: THREE.Color;
  shadowColor: THREE.Color;
  shadows: boolean;
  sky: SkyStyle;
  /** Cube-map sky id (render/cubeSkies.ts): its faces are the background, `sky` is only the fallback. */
  cube?: string;
}

const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
const c255 = (r: number, g: number, b: number) => new THREE.Color(r / 255, g / 255, b / 255);

export const ENVIRONMENTS: Environment[] = [
  {
    id: 'day',
    name: 'Day (2:00 PM)',
    elevation: 40,
    azimuth: 23,
    sun: c(0.78, 0.78, 0.76),
    skyAmbient: c(0.6, 0.6, 0.62),
    groundAmbient: c(0.46, 0.46, 0.45),
    shadowColor: c255(179, 179, 184),
    shadows: true,
    sky: {
      zenith: c(0.5, 0.58, 0.84),
      horizon: c(0.86, 0.88, 0.95),
      haze: c(0.96, 0.84, 0.86),
      hazeAmount: 0.45,
      below: c(0.72, 0.76, 0.86),
      discColor: c(1.0, 0.98, 0.9),
      discSize: 1.4,
      glow: 0.6,
      stars: 0,
      cloudCover: 0.5,
      cloudColor: c(0.98, 0.92, 0.95),
      cloudShade: c(0.68, 0.66, 0.8),
    },
  },
  {
    id: 'morning',
    name: 'Morning (8:00 AM)',
    elevation: 18,
    azimuth: -60,
    sun: c(0.8, 0.76, 0.66),
    skyAmbient: c(0.56, 0.57, 0.62),
    groundAmbient: c(0.42, 0.42, 0.42),
    shadowColor: c255(170, 172, 186),
    shadows: true,
    sky: {
      zenith: c(0.45, 0.6, 0.86),
      horizon: c(0.86, 0.86, 0.88),
      haze: c(1.0, 0.86, 0.66),
      hazeAmount: 0.8,
      below: c(0.7, 0.74, 0.82),
      discColor: c(1.0, 0.94, 0.8),
      discSize: 1.5,
      glow: 1.4,
      stars: 0,
      cloudCover: 0.35,
      cloudColor: c(1.0, 0.94, 0.86),
      cloudShade: c(0.7, 0.68, 0.76),
    },
  },
  {
    id: 'sunset',
    name: 'Sunset (6:30 PM)',
    elevation: 6,
    azimuth: 160,
    sun: c(0.82, 0.66, 0.5),
    skyAmbient: c(0.54, 0.5, 0.54),
    groundAmbient: c(0.4, 0.37, 0.36),
    shadowColor: c255(165, 150, 165),
    shadows: true,
    sky: {
      zenith: c(0.36, 0.2, 0.3),
      horizon: c(0.98, 0.6, 0.28),
      haze: c(1.0, 0.72, 0.3),
      hazeAmount: 1.0,
      below: c(0.9, 0.7, 0.35),
      discColor: c(1.0, 0.8, 0.5),
      discSize: 2.0,
      glow: 2.2,
      stars: 0,
      cloudCover: 0.6,
      cloudColor: c(1.0, 0.55, 0.25),
      cloudShade: c(0.55, 0.16, 0.12),
    },
  },
  {
    id: 'night',
    name: 'Night',
    elevation: 50,
    azimuth: 210,
    sun: c(0.26, 0.29, 0.4),
    skyAmbient: c(0.26, 0.28, 0.36),
    groundAmbient: c(0.16, 0.16, 0.2),
    shadowColor: c255(140, 140, 170),
    shadows: true,
    sky: {
      zenith: c(0.02, 0.03, 0.09),
      horizon: c(0.1, 0.12, 0.22),
      haze: c(0.1, 0.12, 0.22),
      hazeAmount: 0,
      below: c(0.05, 0.06, 0.1),
      discColor: c(0.86, 0.88, 0.92),
      discSize: 2.2,
      glow: 0.4,
      stars: 1,
      cloudCover: 0,
      cloudColor: c(1, 1, 1),
      cloudShade: c(0.7, 0.7, 0.75),
    },
  },
  {
    id: 'overcast',
    name: 'Overcast',
    elevation: 60,
    azimuth: 30,
    sun: c(0.25, 0.25, 0.26),
    skyAmbient: c(0.74, 0.74, 0.76),
    groundAmbient: c(0.56, 0.56, 0.56),
    shadowColor: c255(200, 200, 204),
    shadows: false,
    sky: {
      zenith: c(0.6, 0.62, 0.66),
      horizon: c(0.8, 0.8, 0.82),
      haze: c(0.8, 0.8, 0.82),
      hazeAmount: 0,
      below: c(0.62, 0.62, 0.64),
      discColor: c(0.85, 0.85, 0.86),
      discSize: 3.0,
      glow: 0,
      stars: 0,
      cloudCover: 0.95,
      cloudColor: c(0.86, 0.86, 0.88),
      cloudShade: c(0.56, 0.57, 0.6),
    },
  },
  {
    id: 'space',
    name: 'Space',
    elevation: 35,
    azimuth: 40,
    sun: c(0.95, 0.94, 0.9),
    skyAmbient: c(0.42, 0.42, 0.44),
    groundAmbient: c(0.3, 0.3, 0.32),
    shadowColor: c255(90, 90, 100),
    shadows: true,
    sky: {
      zenith: c(0, 0, 0.01),
      horizon: c(0.02, 0.02, 0.05),
      haze: c(0.02, 0.02, 0.05),
      hazeAmount: 0,
      below: c(0, 0, 0),
      discColor: c(1, 1, 0.97),
      discSize: 1.2,
      glow: 1.6,
      stars: 1,
      cloudCover: 0,
      cloudColor: c(1, 1, 1),
      cloudShade: c(0.7, 0.7, 0.75),
    },
  },
];

export function sunDirection(env: Environment, out = new THREE.Vector3()): THREE.Vector3 {
  const el = THREE.MathUtils.degToRad(env.elevation);
  const az = THREE.MathUtils.degToRad(env.azimuth);
  return out.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
}
