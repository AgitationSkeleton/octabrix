/**
 * Cube-map skies: Bryce-style, wireframe and gradient skies rendered in Blender by tools/skygen
 * (docs/research/skies.md), served from public/skies/<id>/{px,nx,py,ny,pz,nz}.jpg with their
 * metadata in public/skies/index.json.
 *
 * The index is small and read once at start-up (loadSkyIndex); the six faces of a sky are only
 * fetched when that sky is chosen (loadCubeTexture). Each sky becomes an Environment whose light
 * (sun direction and colour, hemisphere ambient, shadow colour) comes from its metadata, and whose
 * procedural SkyStyle is a plain gradient from the measured zenith and horizon colours: it shows
 * while the faces load, and its horizon colour is the fog colour.
 *
 * The ids a level may use are listed in net/settings.ts (CUBE_SKIES), shared with the server.
 */
import * as THREE from 'three';
import { Environment } from './environments';

export type SkyFamily = 'bryce' | 'wire' | 'gradient';

export interface CubeSkyInfo {
  id: string;
  name: string;
  family: SkyFamily;
  size: number;
  sun: { elevation: number; azimuth: number };
  sunColor: string;
  skyAmbient: string;
  groundAmbient: string;
  shadowColor: string;
  shadows: boolean;
  night: boolean;
  /** Measured colour just above the horizon (fog colour). */
  horizon: string;
  zenith: string;
}

export const FAMILY_LABELS: Record<SkyFamily, string> = {
  bryce: 'Bryce-style skies',
  wire: 'Wireframe skies',
  gradient: 'Gradient skies',
};

/** Face file names in CubeTextureLoader order (+X, -X, +Y, -Y, +Z, -Z). */
export const FACE_FILES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

const base = () => `${import.meta.env.BASE_URL ?? '/'}skies/`;

let index: CubeSkyInfo[] = [];
let indexPromise: Promise<CubeSkyInfo[]> | null = null;
const envCache = new Map<string, Environment>();
const texCache = new Map<string, Promise<THREE.CubeTexture>>();

/** Read public/skies/index.json once (an empty list if it is missing). */
export function loadSkyIndex(): Promise<CubeSkyInfo[]> {
  indexPromise ??= fetch(`${base()}index.json`)
    .then((r) => (r.ok ? r.json() : { skies: [] }))
    .then((j: { skies?: CubeSkyInfo[] }) => (index = Array.isArray(j.skies) ? j.skies : []))
    .catch(() => (index = []));
  return indexPromise;
}

/** The cube skies known so far (empty until loadSkyIndex has finished). */
export function cubeSkies(): readonly CubeSkyInfo[] {
  return index;
}

export function cubeSkyInfo(id: string): CubeSkyInfo | undefined {
  return index.find((s) => s.id === id);
}

const hex = (h: string) => new THREE.Color().setStyle(h, THREE.NoColorSpace);

/** The environment (light + fallback sky) for a cube sky, or null if the id is unknown. */
export function cubeEnvironment(id: string): Environment | null {
  const hit = envCache.get(id);
  if (hit) return hit;
  const s = cubeSkyInfo(id);
  if (!s) return null;
  const zenith = hex(s.zenith);
  const horizon = hex(s.horizon);
  const env: Environment = {
    id: s.id,
    name: s.name,
    elevation: s.sun.elevation,
    azimuth: s.sun.azimuth,
    sun: hex(s.sunColor),
    skyAmbient: hex(s.skyAmbient),
    groundAmbient: hex(s.groundAmbient),
    shadowColor: hex(s.shadowColor),
    shadows: s.shadows,
    cube: s.id,
    sky: {
      zenith,
      horizon,
      haze: horizon.clone(),
      hazeAmount: 0,
      below: horizon.clone().multiplyScalar(0.8),
      discColor: new THREE.Color(0, 0, 0),
      discSize: 0.01,
      glow: 0,
      stars: 0,
      cloudCover: 0,
      cloudColor: new THREE.Color(1, 1, 1),
      cloudShade: new THREE.Color(1, 1, 1),
    },
  };
  envCache.set(id, env);
  return env;
}

/** All cube-sky environments, in index order. */
export function cubeEnvironments(): Environment[] {
  return index.map((s) => cubeEnvironment(s.id)!);
}

/**
 * The six faces of a sky as a cube texture (fetched once, then cached). The bytes go straight
 * through (NoColorSpace), like the baked procedural sky: the renderer works in gamma space.
 */
export function loadCubeTexture(id: string): Promise<THREE.CubeTexture> {
  let p = texCache.get(id);
  if (!p) {
    p = new THREE.CubeTextureLoader()
      .setPath(`${base()}${id}/`)
      .loadAsync(FACE_FILES.map((f) => `${f}.jpg`))
      .then((t) => {
        t.colorSpace = THREE.NoColorSpace;
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
        return t;
      });
    p.catch(() => texCache.delete(id)); // a failed load may be retried later
    texCache.set(id, p);
  }
  return p;
}
