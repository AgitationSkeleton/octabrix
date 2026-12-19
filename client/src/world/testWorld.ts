/**
 * Static M0 test world: a baseplate, a small house with glass windows, a staircase, a coloured
 * tower, a stepped roof, scattered bricks and a lamp post. Deterministic (seeded).
 */
import { Brick, BRICK_PLATES, defaultSurfaces, Surface } from './brick';
import { Col } from './palette';
import { World } from './world';

type Spec = Partial<Omit<Brick, 'id'>> & Pick<Brick, 'x' | 'y' | 'z' | 'sx' | 'sy' | 'sz' | 'color'>;

function put(w: World, s: Spec) {
  w.add({ type: s.sy === 1 ? 'plate' : 'brick', rot: 0, opacity: 1, surfaces: defaultSurfaces(), locked: false, ...s });
}

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function buildTestWorld(): World {
  const w = new World();
  const B = BRICK_PLATES;

  // 128x128 baseplate in 16x16 plates
  for (let x = -64; x < 64; x += 16) for (let z = -64; z < 64; z += 16) put(w, { x, y: 0, z, sx: 16, sy: 1, sz: 16, color: Col.Grass, locked: true }); // baseplates start locked

  // grey path plates
  for (let z = -28; z < 24; z += 4) put(w, { x: -2, y: 1, z, sx: 4, sy: 1, sz: 4, color: Col.LightGray });

  // house: 16x12 footprint, 5 bricks tall, running bond, glass windows
  const hx = -8;
  const hz = -40;
  const W = 16;
  const D = 12;
  for (let row = 0; row < 5; row++) {
    const y = 1 + row * B;
    const off = row % 2 === 0 ? 0 : 2;
    const wall = (row === 2 || row === 3) ? 'window' : 'solid';
    // front and back walls (along X)
    for (const z of [hz, hz + D - 1]) {
      for (let x = hx - off; x < hx + W; x += 4) {
        const x0 = Math.max(x, hx);
        const x1 = Math.min(x + 4, hx + W);
        if (x1 <= x0) continue;
        const isDoor = z === hz + D - 1 && x0 >= hx + 6 && x1 <= hx + 10 && row < 3;
        if (isDoor) continue;
        const glass = wall === 'window' && (x0 === hx + 2 || x0 === hx + 10 || x0 === hx + 4 || x0 === hx + 12) && x1 - x0 >= 2;
        put(w, { x: x0, y, z, sx: x1 - x0, sy: B, sz: 1, color: glass ? Col.GlassBlue : Col.Red, opacity: glass ? 0.45 : 1 });
      }
    }
    // side walls (along Z)
    for (const x of [hx, hx + W - 1]) {
      for (let z = hz + 1 - off; z < hz + D - 1; z += 4) {
        const z0 = Math.max(z, hz + 1);
        const z1 = Math.min(z + 4, hz + D - 1);
        if (z1 <= z0) continue;
        put(w, { x, y, z: z0, sx: 1, sy: B, sz: z1 - z0, color: Col.Red });
      }
    }
  }
  // stepped roof of dark grey plates and a black ridge
  for (let i = 0; i < 6; i++) {
    put(w, { x: hx - 1 + i, y: 1 + 5 * B + i, z: hz - 1 + i, sx: W + 2 - 2 * i, sy: 1, sz: D + 2 - 2 * i, color: Col.DarkGray });
  }
  put(w, { x: hx + 5, y: 1 + 5 * B + 6, z: hz + 5, sx: 6, sy: B, sz: 2, color: Col.Black });

  // staircase of yellow bricks
  for (let i = 0; i < 10; i++) put(w, { x: 14, y: 1, z: -20 + i * 2, sx: 6, sy: B * (i + 1), sz: 2, color: Col.Yellow });

  // coloured tower of 2x2 bricks
  const tower = [Col.Red, Col.Orange, Col.Yellow, Col.Lime, Col.Green, Col.Teal, Col.Blue, Col.Navy, Col.Purple, Col.Pink];
  for (let i = 0; i < 20; i++) put(w, { x: -30, y: 1 + i * B, z: 0, sx: 2, sy: B, sz: 2, color: tower[i % tower.length] });

  // glass wall
  for (let i = 0; i < 4; i++) put(w, { x: -24, y: 1 + i * B, z: 10, sx: 8, sy: B, sz: 1, color: Col.GlassBlue, opacity: 0.4 });

  // a wall showing the other surface types
  const surfs = [Surface.Smooth, Surface.Weld, Surface.Hinge, Surface.Motor, Surface.Inlet];
  surfs.forEach((s, i) => {
    const sf = defaultSurfaces();
    sf[4] = s; // +Z face
    put(w, { x: 28 + i * 3, y: 1, z: 10, sx: 2, sy: B * 2, sz: 2, color: Col.White, surfaces: sf });
  });

  // slopes in all four turns
  for (let r = 0; r < 4; r++) put(w, { type: 'slope', x: 4 + r * 4, y: 1, z: 20, sx: 2, sy: B, sz: 3, rot: r, color: Col.Blue });
  put(w, { type: 'slope', x: 4, y: 1, z: 14, sx: 4, sy: B * 2, sz: 4, color: Col.Orange });

  // a small car: chassis plate, four wheels, a slope bonnet
  const cx = 22;
  const cz = 13;
  put(w, { x: cx + 1, y: 3, z: cz, sx: 4, sy: 1, sz: 6, color: Col.Red });
  for (const [wx, wz] of [[cx, cz], [cx + 5, cz], [cx, cz + 4], [cx + 5, cz + 4]])
    put(w, { type: 'wheel', x: wx, y: 1, z: wz, sx: 1, sy: 5, sz: 2, color: Col.LightGray });
  put(w, { type: 'slope', x: cx + 1, y: 4, z: cz + 4, sx: 4, sy: B, sz: 2, color: Col.Red });
  put(w, { x: cx + 1, y: 4, z: cz, sx: 4, sy: B, sz: 2, color: Col.Black });

  // balls
  put(w, { type: 'ball', x: -14, y: 1, z: 14, sx: 2, sy: 5, sz: 2, color: Col.Yellow });
  put(w, { type: 'ball', x: -20, y: 1, z: 14, sx: 4, sy: 10, sz: 4, color: Col.Purple });

  // lamp post (lights are placed in main.ts)
  put(w, { x: 6, y: 1, z: -6, sx: 1, sy: B * 4, sz: 1, color: Col.Black });
  put(w, { x: 5, y: 1 + B * 4, z: -7, sx: 3, sy: 1, sz: 3, color: Col.Yellow, opacity: 0.7 });

  // scattered bricks
  // stacked on a height map so scattered bricks never overlap
  const r = rng(8);
  const heights = new Map<string, number>();
  const sizes: [number, number][] = [[2, 4], [2, 2], [1, 4], [2, 3], [1, 2], [4, 4]];
  for (let i = 0; i < 220; i++) {
    const [a, b] = sizes[Math.floor(r() * sizes.length)];
    const rot = r() < 0.5;
    const sx = rot ? b : a;
    const sz = rot ? a : b;
    const x = Math.floor(r() * 100) - 50;
    const z = Math.floor(r() * 34) + 26;
    const sy = r() < 0.3 ? 1 : B;
    const color = Math.floor(r() * 18);
    let y = 1;
    for (let ix = x; ix < x + sx; ix++) for (let iz = z; iz < z + sz; iz++) y = Math.max(y, heights.get(`${ix},${iz}`) ?? 1);
    for (let ix = x; ix < x + sx; ix++) for (let iz = z; iz < z + sz; iz++) heights.set(`${ix},${iz}`, y + sy);
    put(w, { x, y, z, sx, sy, sz, color });
  }
  return w;
}
