/**
 * Accessory icons: renders a held tool (laid diagonally like classic backpack/hotbar icons) or a
 * hat (three-quarter view from slightly above the front) on its own, on a transparent background. Uses its own small WebGL renderer and fixed icon lighting, so
 * icons look the same whatever the world's sky is. Used by the hotbar (play mode) and by
 * scripts/export-icons.mjs.
 */
import * as THREE from 'three';
import { createFFMaterial, createSharedUniforms, setLights, SharedUniforms } from '../render/ffMaterial';
import { createSurfaceTexture } from '../render/surfaces';
import { accessoryById } from './registry';

let ctx: { renderer: THREE.WebGLRenderer; opaque: THREE.ShaderMaterial; alpha: THREE.ShaderMaterial; shared: SharedUniforms } | null = null;

function context() {
  if (ctx) return ctx;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  const u = createSharedUniforms(createSurfaceTexture());
  // bright, readable icon lighting: key light from the upper left front, soft fill, glossy plastic
  u.uSkyAmbient.value.setRGB(0.62, 0.62, 0.64);
  u.uGroundAmbient.value.setRGB(0.42, 0.42, 0.44);
  u.uFog.value.set(0, 0, 0, 0);
  u.uSpecEnable.value = 1;
  u.uPower.value = 40;
  u.uMatSpecular.value.setScalar(0.7);
  u.uLocalViewer.value = 1;
  u.uBevel.value = 0;
  setLights(u, [
    { vec: new THREE.Vector3(-0.5, 0.8, 0.6), directional: true, diffuse: new THREE.Color(0.62, 0.62, 0.6), specular: new THREE.Color(1, 1, 1) },
    { vec: new THREE.Vector3(0.6, -0.2, -0.4), directional: true, diffuse: new THREE.Color(0.14, 0.14, 0.17), specular: new THREE.Color(0, 0, 0) },
  ]);
  ctx = { renderer, opaque: createFFMaterial(u), alpha: createFFMaterial(u, { transparent: true }), shared: u };
  return ctx;
}

/**
 * The icon renderer's WebGL context and its lighting uniforms, for other offscreen renders
 * (scoreboard portraits) so the page does not open another context.
 */
export function iconContext(): { renderer: THREE.WebGLRenderer; shared: SharedUniforms } {
  const c = context();
  return { renderer: c.renderer, shared: c.shared };
}

/**
 * Render a tool accessory to a PNG data URL (size x size). Returns null for unknown ids.
 * Long tools are laid diagonally from lower left to upper right; the view is tilted a little so
 * the shape reads in 3D. (Alias of renderAccessoryIcon, kept for the tool export.)
 */
export function renderToolIcon(id: string, size = 128): string | null {
  return renderAccessoryIcon(id, size);
}

const cache = new Map<string, string>();

/** Cached icon for UI use (selectors, hotbar). */
export function accessoryIcon(id: string, size = 64): string | null {
  const key = `${id}@${size}`;
  if (!cache.has(key)) {
    const url = renderAccessoryIcon(id, size);
    if (!url) return null;
    cache.set(key, url);
  }
  return cache.get(key)!;
}

export function renderAccessoryIcon(id: string, size = 128): string | null {
  const acc = accessoryById(id);
  if (!acc) return null;
  const c = context();
  c.renderer.setPixelRatio(1);
  c.renderer.setSize(size, size, false);

  const scene = new THREE.Scene();
  const holder = new THREE.Group();
  const geos = acc.build({ studs3d: true, bevels: true }); // icons always show full detail
  for (const g of geos) {
    const col = g.getAttribute('aColor');
    const transparent = !!col && col.getW(0) < 0.99;
    holder.add(new THREE.Mesh(g, transparent ? c.alpha : c.opaque));
  }

  const roll = new THREE.Group();
  if (acc.slot === 'hat') {
    // hats: turned a little to the viewer's left, seen from slightly above the front
    const turn = new THREE.Group();
    turn.add(holder);
    turn.rotation.y = -0.6;
    roll.add(turn);
    roll.rotation.x = 0.32;
  } else {
    // tools: put the longest axis along X, then roll it 45 degrees onto the diagonal
    const box = new THREE.Box3().setFromObject(holder);
    const s = box.getSize(new THREE.Vector3());
    const inner = new THREE.Group();
    inner.add(holder);
    if (s.z >= s.y && s.z >= s.x) inner.rotation.y = Math.PI / 2; // forward-pointing (ranged): +Z (muzzle) -> +X
    else if (s.y >= s.x) inner.rotation.z = -Math.PI / 2; // upright (melee): length Y -> X
    const tilt = new THREE.Group();
    tilt.add(inner);
    tilt.rotation.set(0.35, -0.45, 0); // show some depth
    roll.add(tilt);
    roll.rotation.z = Math.PI / 4; // diagonal, business end to the upper right
  }
  scene.add(roll);

  // centre and fit an orthographic camera
  roll.updateMatrixWorld(true);
  const fit = new THREE.Box3().setFromObject(roll);
  const centre = fit.getCenter(new THREE.Vector3());
  roll.position.sub(centre);
  const ext = fit.getSize(new THREE.Vector3());
  const half = Math.max(ext.x, ext.y) / 2 / 0.86; // ~7% padding each side
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, -50, 50);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);

  c.renderer.render(scene, cam);
  const url = c.renderer.domElement.toDataURL('image/png');
  for (const g of geos) g.dispose();
  return url;
}
