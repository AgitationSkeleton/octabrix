/**
 * Tropical Island: a sandy island in open water with a grassy middle and a rocky hill, palm trees
 * round the beach, a thatched hut with a campfire, a stone jetty with a boat moored at the end,
 * rocks out at sea and a treasure chest marked with an X (a cutlass pickup beside it).
 *
 * Layout (studs): 192 x 192 centred on the origin, in 4-stud columns. The sea floor is y 1, the
 * water surface y 5, the beach y 6 (one plate above the water so it is dry to walk on).
 */
import { presetById } from '../presets';
import { Col } from '../palette';
import { World } from '../world';
import { B, LevelBuilder, fbm, mergeCells } from './builder';

const SEA = 5; // water top
const BEACH = 6; // beach top

type CellKind = 'deep' | 'shoal' | 'sand' | 'grass' | 'hill' | 'rock' | 'jetty';

export function tropicalIsland(seed = 1): World {
  const L = new LevelBuilder(seed);
  const n = fbm(seed * 17 + 9, 3);
  const nr = fbm(seed * 5 + 2, 2);
  const CELL = 4;
  const SIZE = 192;
  const NC = SIZE / CELL;
  const X0 = -SIZE / 2;
  L.ground(X0, X0, SIZE, SIZE, Col.Tan, 64);

  // fixed zones (studs, [x0, z0, x1, z1)): flattened for buildings, spawns and the jetty
  const hut = { x: -28, z: -22, w: 12, d: 10 };
  const zones: { r: [number, number, number, number]; kind: CellKind; top: number }[] = [
    { r: [hut.x - 8, hut.z - 8, hut.x + hut.w + 12, hut.z + hut.d + 16], kind: 'grass', top: BEACH + 1 },
    { r: [-8, 24, 8, 36], kind: 'sand', top: BEACH },
    { r: [28, -8, 40, 4], kind: 'sand', top: BEACH },
    { r: [16, 32, 24, 72], kind: 'jetty', top: BEACH },
  ];
  const zoneAt = (x: number, z: number) => zones.find((zn) => x >= zn.r[0] && x < zn.r[2] && z >= zn.r[1] && z < zn.r[3]);

  const radius = (a: number) => 44 + 18 * (nr(Math.cos(a) * 1.3 + 2, Math.sin(a) * 1.3 + 2) - 0.5);
  const cell = (i: number, j: number): { kind: CellKind; top: number } => {
    const x = X0 + i * CELL + CELL / 2;
    const z = X0 + j * CELL + CELL / 2;
    const zn = zoneAt(x, z);
    if (zn) return { kind: zn.kind, top: zn.top };
    const r = Math.hypot(x, z);
    const e = 1 - r / radius(Math.atan2(z, x));
    if (e < -0.14) {
      // rocks out at sea
      const nearJetty = x > 4 && x < 44 && z > 20 && z < 84;
      if (!nearJetty && r > 60 && r < 84 && n(x / 9, z / 9) > 0.74) return { kind: 'rock', top: SEA + 3 + Math.round(n(x / 5, z / 5) * 6) };
      return { kind: 'deep', top: 1 };
    }
    if (e < 0) return { kind: 'shoal', top: 3 };
    if (e < 0.17) return { kind: 'sand', top: BEACH };
    if (e < 0.32) return { kind: 'grass', top: BEACH + 1 };
    const hill = BEACH + 1 + Math.round(((e - 0.32) * 48 * (0.55 + 0.7 * n(x / 18, z / 18))) / B) * B;
    return { kind: e > 0.62 && n(x / 7, z / 7) > 0.5 ? 'rock' : 'hill', top: hill };
  };
  const cells: { kind: CellKind; top: number }[] = [];
  for (let j = 0; j < NC; j++) for (let i = 0; i < NC; i++) cells.push(cell(i, j));
  const at = (i: number, j: number) => cells[j * NC + i];

  // land and sea floor columns (from y 1 up to the cell top)
  const colour: Record<CellKind, number> = { deep: Col.Tan, shoal: Col.Tan, sand: Col.Tan, grass: Col.Grass, hill: Col.Green, rock: Col.LightGray, jetty: Col.LightGray };
  for (const r of mergeCells(NC, NC, (i, j) => (at(i, j).kind === 'deep' ? null : `${at(i, j).kind}|${at(i, j).top}`), 16)) {
    const [kind, ts] = r.key.split('|') as [CellKind, string];
    const top = Number(ts);
    const x = X0 + r.i * CELL;
    const z = X0 + r.j * CELL;
    const sx = r.ni * CELL;
    const sz = r.nj * CELL;
    if (kind === 'grass' || kind === 'hill') {
      // sand under the turf, so cliff sides show a sandy base
      L.box(x, 1, z, sx, BEACH - 1, sz, Col.Tan, { locked: true });
      L.box(x, BEACH, z, sx, top - BEACH, sz, colour[kind], { locked: true });
    } else if (kind === 'rock' && top > SEA) {
      L.box(x, 1, z, sx, top - 1, sz, (r.i + r.j) % 3 ? Col.LightGray : Col.DarkGray, { locked: true });
    } else L.box(x, 1, z, sx, top - 1, sz, colour[kind], { locked: true });
  }
  // the sea: water from each column's top up to the surface
  for (const r of mergeCells(NC, NC, (i, j) => (at(i, j).top < SEA ? at(i, j).top : null), 16)) {
    const x = X0 + r.i * CELL;
    const z = X0 + r.j * CELL;
    L.water(x, r.key, z, r.ni * CELL, SEA - r.key, r.nj * CELL, Col.Sky, 0.55, { undulo: 0.4, swim: 0.6 });
  }

  // ---------------------------------------------------------------- jetty, boat
  for (let z = 32, k = 0; z < 72; z += 4, k++) L.plate(16, BEACH, z, 8, 4, k % 2 ? Col.Brown : Col.ReddishBrown);
  for (const z of [44, 58, 70]) {
    L.put({ x: 16, y: BEACH + 1, z, sx: 1, sy: 9, sz: 1, color: Col.Brown });
    L.put({ x: 23, y: BEACH + 1, z, sx: 1, sy: 9, sz: 1, color: Col.Brown });
  }
  L.put({ x: 23, y: BEACH + 10, z: 70, sx: 1, sy: 2, sz: 1, color: Col.DarkGray });
  L.fire(23, BEACH + 12, 70, 1, 1, 1);
  const boat = presetById('boat').template?.() ?? [];
  L.stamp(boat, 25, SEA, 58);

  // ---------------------------------------------------------------- hut on short stilts, thatched roof
  const hy = BEACH + 1;
  for (const [px, pz] of [[0, 0], [hut.w - 1, 0], [0, hut.d - 1], [hut.w - 1, hut.d - 1]]) L.put({ x: hut.x + px, y: hy, z: hut.z + pz, sx: 1, sy: 2, sz: 1, color: Col.ReddishBrown });
  L.plate(hut.x, hy + 2, hut.z, hut.w, hut.d, Col.Brown);
  // steps up to the door
  L.plate(hut.x + 4, hy, hut.z + hut.d, 4, 2, Col.Brown);
  L.plate(hut.x + 4, hy + 1, hut.z + hut.d, 4, 1, Col.Brown);
  const wy = hy + 3;
  const bamboo = () => (L.chance(0.5) ? Col.Tan : Col.Brown);
  const win = (from: number) => ({ from, to: from + 3, rowFrom: 2, rowTo: 3 });
  L.wall(hut.x, wy, hut.z + hut.d - 1, hut.w, 'x', 5, bamboo, [{ from: 4, to: 8, rowFrom: 0, rowTo: 4 }, win(1)], 3);
  L.wall(hut.x, wy, hut.z, hut.w, 'x', 5, bamboo, [win(5)], 3);
  L.wall(hut.x, wy, hut.z + 1, hut.d - 2, 'z', 5, bamboo, [win(3)], 3);
  L.wall(hut.x + hut.w - 1, wy, hut.z + 1, hut.d - 2, 'z', 5, bamboo, [win(3)], 3);
  // stepped thatch: shrinking layers of yellow and tan
  for (let k = 0; k < 6; k++) {
    const inset = k - 1;
    L.put({ x: hut.x + inset, y: wy + 15 + k * 2, z: hut.z + inset, sx: hut.w - 2 * inset, sy: 2, sz: hut.d - 2 * inset, color: k % 2 ? Col.Tan : Col.Yellow });
  }
  // inside: a hammock-like bed and a table with a lamp
  L.put({ x: hut.x + 1, y: wy, z: hut.z + 1, sx: 4, sy: 2, sz: 6, color: Col.Orange });
  L.put({ x: hut.x + 8, y: wy, z: hut.z + 2, sx: 3, sy: 4, sz: 3, color: Col.ReddishBrown });
  L.put({ x: hut.x + 9, y: wy + 4, z: hut.z + 3, sx: 1, sy: 2, sz: 1, color: Col.Yellow, opacity: 0.7 });

  // campfire with log seats in front of the hut
  const fx = hut.x + 5;
  const fz = hut.z + hut.d + 7;
  for (const [rx, rz] of [[-1, -1], [0, -1], [1, -1], [2, -1], [-1, 2], [0, 2], [1, 2], [2, 2], [-1, 0], [-1, 1], [2, 0], [2, 1]]) L.put({ x: fx + rx, y: hy, z: fz + rz, sx: 1, sy: 2, sz: 1, color: Col.DarkGray });
  L.fire(fx, hy, fz, 2, 2, 2);
  L.put({ x: fx - 5, y: hy, z: fz - 1, sx: 2, sy: 2, sz: 4, color: Col.ReddishBrown });
  L.put({ x: fx + 5, y: hy, z: fz - 1, sx: 2, sy: 2, sz: 4, color: Col.ReddishBrown });
  L.reserve(hut.x - 8, hut.z - 6, hut.x + hut.w + 12, fz + 5);

  // ---------------------------------------------------------------- treasure: a chest, an X, a cutlass
  const cx = 30;
  const cz = -6;
  L.put({ x: cx, y: BEACH, z: cz, sx: 4, sy: B, sz: 3, color: Col.ReddishBrown });
  L.put({ x: cx, y: BEACH + B, z: cz, sx: 4, sy: 1, sz: 3, color: Col.Brown });
  L.put({ x: cx + 1, y: BEACH, z: cz + 3, sx: 2, sy: 2, sz: 1, color: Col.Yellow });
  for (let k = 0; k < 5; k++) {
    L.put({ x: cx + 1 + k, y: BEACH, z: cz + 5 + k, sx: 1, sy: 1, sz: 1, color: Col.Red });
    if (k !== 2) L.put({ x: cx + 5 - k, y: BEACH, z: cz + 5 + k, sx: 1, sy: 1, sz: 1, color: Col.Red });
  }
  L.pickup(cx + 5, BEACH, cz, 'tool-cutlass', 30);
  L.reserve(cx - 2, cz - 2, cx + 10, cz + 12);

  // spawn on the south beach by the jetty
  L.spawn(-3, BEACH, 28);
  L.reserve(-8, 22, 30, 74);

  // ---------------------------------------------------------------- palms round the shore, bushes inland
  let palms = 0;
  for (let tries = 0; tries < 600 && palms < 13; tries++) {
    const a = L.rand(0, Math.PI * 2);
    const r = radius(a) * L.rand(0.7, 0.88);
    const x = Math.round(Math.cos(a) * r);
    const z = Math.round(Math.sin(a) * r);
    if (!L.isFree(x - 4, z - 4, x + 6, z + 6)) continue;
    const top = Math.round(L.w.groundHeight(x, z, x + 1, z + 1, 80) / 0.4);
    if (top < BEACH || top > BEACH + 1) continue;
    // lean outward (toward the sea)
    const lean = Math.abs(x) > Math.abs(z) ? (x > 0 ? 0 : 2) : z > 0 ? 1 : 3;
    L.palm(x, top, z, lean as 0 | 1 | 2 | 3);
    L.reserve(x - 4, z - 4, x + 6, z + 6);
    palms++;
  }
  let bushes = 0;
  for (let tries = 0; tries < 300 && bushes < 9; tries++) {
    const a = L.rand(0, Math.PI * 2);
    const r = radius(a) * L.rand(0.25, 0.65);
    const x = Math.round(Math.cos(a) * r);
    const z = Math.round(Math.sin(a) * r);
    if (!L.isFree(x - 1, z - 1, x + 5, z + 5)) continue;
    const top = Math.round(L.w.groundHeight(x, z, x + 3, z + 3, 80) / 0.4);
    if (top <= BEACH) continue;
    L.bush(x, top, z, L.pick([2, 4]));
    L.reserve(x - 1, z - 1, x + 5, z + 5);
    bushes++;
  }

  return L.done();
}
