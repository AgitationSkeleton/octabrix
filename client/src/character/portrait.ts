/**
 * Head-and-shoulders portraits of figures for the scoreboard: the figure (with its team uniform
 * colours, hat and face, empty hands) rendered once offscreen through the icon renderer's WebGL
 * context and kept as a PNG data URL per look, so a row costs nothing per frame.
 */
import * as THREE from 'three';
import { Character, ColorOverride } from './character';
import { CharacterSpec } from './spec';
import { HEAD_TOP, TORSO_TOP } from './body';
import { iconContext } from './iconRenderer';

const cache = new Map<string, string>();
/** Renders made (tests: a look seen twice is rendered once). */
export const portraitStats = { renders: 0, hits: 0 };

/** The cache key of a look: everything that shows in a portrait (not the tool in hand). */
export function portraitKey(spec: CharacterSpec, override: ColorOverride | null, size: number): string {
  const s = { ...spec, tool: null, weaponColor: null };
  return JSON.stringify([s, override ?? null, size]);
}

/** A cached portrait (size x size pixels) of this look; rendered on first use. */
export function portrait(spec: CharacterSpec, override: ColorOverride | null, size = 48): string {
  const key = portraitKey(spec, override, size);
  const hit = cache.get(key);
  if (hit) {
    portraitStats.hits++;
    return hit;
  }
  const url = renderPortrait(spec, override, size);
  cache.set(key, url);
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return url;
}

export function portraitCacheSize() {
  return cache.size;
}

function renderPortrait(spec: CharacterSpec, override: ColorOverride | null, size: number): string {
  const { renderer, shared } = iconContext();
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  const ch = new Character(shared, { ...structuredClone(spec), tool: null }, undefined);
  ch.setOptions({ studs3d: true, bevels: true });
  if (override) ch.setColorOverride({ ...override, weapon: undefined });
  // a little three-quarter turn, seen from just above
  ch.root.rotation.y = -0.38;
  const tilt = new THREE.Group();
  tilt.rotation.x = 0.12;
  tilt.add(ch.root);
  const scene = new THREE.Scene();
  scene.add(tilt);
  tilt.updateMatrixWorld(true);
  // frame the head (and hat, up to a limit) down to the shoulders
  const head = new THREE.Box3().setFromObject(ch.joints.neck);
  const top = Math.min(head.isEmpty() ? HEAD_TOP : head.max.y, HEAD_TOP + 1.6);
  const bottom = TORSO_TOP - 1.0;
  const half = Math.max((top - bottom) / 2, 1.45) * 1.04;
  const cy = (top + bottom) / 2;
  const cam = new THREE.OrthographicCamera(-half, half, cy + half, cy - half, -50, 50);
  cam.position.set(0, 0, 10);
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL('image/png');
  portraitStats.renders++;
  ch.dispose();
  return url;
}
