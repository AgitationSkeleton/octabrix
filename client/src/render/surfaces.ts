/**
 * Procedural surface textures, one 64x64 cell per stud, stacked in a texture array indexed by
 * Surface id. All original: generated here, no image assets.
 *
 * Octagons use the "flats" metric max(|x|, |y|, (|x|+|y|)/√2), which gives a regular octagon whose
 * flat faces point along the axes and both diagonals (docs/research/rendering-bricks-editor.md §3.2).
 */
import * as THREE from 'three';
import { Surface, SURFACE_LAYERS } from '../world/brick';

const SIZE = 64;
const SS = 4; // supersamples per axis
const BASE = 0.9;
/** Stored scale: flat areas end up at 128, the shader multiplies by 2 (D3DTOP_MODULATE2X). */
const STORE = 0.5 / BASE;
const S2 = Math.SQRT1_2;

/** Octagon apothem metric. */
function octDist(x: number, y: number) {
  return Math.max(Math.abs(x), Math.abs(y), (Math.abs(x) + Math.abs(y)) * S2);
}

/** Outward unit normal of the octagon flat that (x, y) lies against. */
function octNormal(x: number, y: number): [number, number] {
  const a = Math.atan2(y, x);
  const k = Math.round(a / (Math.PI / 4));
  const na = k * (Math.PI / 4);
  return [Math.cos(na), Math.sin(na)];
}

// Light comes from the upper left of the texture (towards -u, -v).
const LX = -S2;
const LY = -S2;

const STUD_R = 0.3; // apothem: 4.8 mm across flats on an 8 mm cell
const CHAMFER = 0.045;

type Shader = (x: number, y: number) => [number, number, number];

const grey = (g: number): [number, number, number] => [g, g, g];


const studs: Shader = (x, y) => {
  const d = octDist(x, y);
  const [nx, ny] = octNormal(x, y);
  const lit = nx * LX + ny * LY; // +1 facing the light, -1 facing away
  if (d < STUD_R - CHAMFER) {
    // stud top, with a small embossed octagon mark (our own logo stand-in)
    let g = BASE + 0.09;
    if (d > 0.11 && d < 0.145) g += 0.07 * lit;
    else if (d >= 0.145 && d < 0.165) g -= 0.05 * lit;
    return grey(g);
  }
  if (d < STUD_R) return grey(BASE + 0.06 + 0.22 * lit); // baked chamfer light
  // soft dark halo all round, deeper on the side away from the light
  const HALO = 0.08;
  if (d < STUD_R + HALO) {
    const t = 1 - (d - STUD_R) / HALO;
    return grey(BASE - t * (0.03 + 0.13 * Math.max(-lit, 0)));
  }
  return grey(BASE);
};

const inlet: Shader = (x, y) => {
  const d = octDist(x, y);
  const [nx, ny] = octNormal(x, y);
  const lit = nx * LX + ny * LY;
  if (d < 0.08) return grey(BASE - 0.1 + 0.08 * lit); // little centre boss
  if (d < STUD_R - CHAMFER) return grey(BASE - 0.2);
  if (d < STUD_R) return grey(BASE - 0.06 - 0.22 * lit); // inner wall: shading reversed
  return grey(BASE - 0.02);
};

const weld: Shader = (x, y) => {
  const t = (((x + y) * 3) % 1 + 1) % 1;
  const stitch = t < 0.18 && Math.abs(((x - y) * 3) % 1) > 0.3 ? 0.72 : 1;
  return grey(BASE * stitch);
};

function hingeBase(x: number, y: number, ringTint: [number, number, number] | null): [number, number, number] {
  const d = octDist(x, y);
  if (d < 0.14) {
    const [nx, ny] = octNormal(x, y);
    return grey(BASE + 0.04 + (d > 0.1 ? 0.14 * (nx * LX + ny * LY) : 0));
  }
  if (d < 0.3) {
    if (ringTint) return [ringTint[0] * BASE, ringTint[1] * BASE, ringTint[2] * BASE];
    return grey(BASE - 0.08);
  }
  if (d < 0.34) return grey(BASE - 0.22);
  return grey(BASE);
}

const hinge: Shader = (x, y) => hingeBase(x, y, null);
const motor: Shader = (x, y) => hingeBase(x, y, [1.0, 0.86, 0.25]);
const smooth: Shader = () => grey(BASE);

/** Slope faces: fine speckled grit (deterministic hash noise), slightly darker than smooth. */
const grit: Shader = (x, y) => {
  const h = Math.sin((Math.floor((x + 0.5) * 48) * 12.9898 + Math.floor((y + 0.5) * 48) * 78.233)) * 43758.5453;
  const n = h - Math.floor(h);
  return grey(BASE - 0.06 + (n - 0.5) * 0.12);
};

/** Hollow stud: the stud boss with a recessed socket in its middle (stud and inlet in one). */
const universal: Shader = (x, y) => {
  const d = octDist(x, y);
  const [nx, ny] = octNormal(x, y);
  const lit = nx * LX + ny * LY;
  if (d < 0.14) return grey(BASE - 0.2);
  if (d < 0.18) return grey(BASE - 0.06 - 0.2 * lit);
  return studs(x, y);
};

const SHADERS: Record<Surface, Shader> = {
  [Surface.Smooth]: smooth,
  [Surface.Studs]: studs,
  [Surface.Inlet]: inlet,
  [Surface.Weld]: weld,
  [Surface.Hinge]: hinge,
  [Surface.Motor]: motor,
  [Surface.Grit]: grit,
  [Surface.Universal]: universal,
};

export function createSurfaceTexture(): THREE.DataArrayTexture {
  const data = new Uint8Array(SIZE * SIZE * 4 * SURFACE_LAYERS);
  for (let layer = 0; layer < SURFACE_LAYERS; layer++) {
    const shade = SHADERS[layer as Surface];
    for (let py = 0; py < SIZE; py++) {
      for (let px = 0; px < SIZE; px++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            const x = (px + (sx + 0.5) / SS) / SIZE - 0.5;
            const y = (py + (sy + 0.5) / SS) / SIZE - 0.5;
            const c = shade(x, y);
            r += c[0];
            g += c[1];
            b += c[2];
          }
        }
        const n = SS * SS;
        const o = ((layer * SIZE + py) * SIZE + px) * 4;
        data[o] = Math.min(255, Math.round((r / n) * STORE * 255));
        data[o + 1] = Math.min(255, Math.round((g / n) * STORE * 255));
        data[o + 2] = Math.min(255, Math.round((b / n) * STORE * 255));
        data[o + 3] = 255;
      }
    }
  }
  const tex = new THREE.DataArrayTexture(data, SIZE, SIZE, SURFACE_LAYERS);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
