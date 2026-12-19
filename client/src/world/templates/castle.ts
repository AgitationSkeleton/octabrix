/**
 * Castle: a square curtain wall with four corner towers, a gatehouse with a lowered drawbridge
 * over a water moat, a keep with a great hall and a roof you can climb to, a courtyard with a
 * well, market stalls and training dummies, and a ring of mountains with one pass to the south.
 *
 * Layout (studs): the map is 256 x 256 centred on the origin. The land is raised one 6-plate layer
 * (top at y 7) except for the moat ring between 50 and 62 studs out, where water fills the gap.
 * Walls run 40 studs out; the gate faces +Z.
 */
import { Col } from '../palette';
import { World } from '../world';
import { B, LevelBuilder, S, fbm, mergeCells, skinBottoms } from './builder';

const G = 1; // ground top

export function castle(seed = 1): World {
  const L = new LevelBuilder(seed);
  const banner = seed === 1 ? Col.Red : L.pick([Col.Red, Col.Blue, Col.Green, Col.Purple, Col.Navy]);
  const stone = () => (L.chance(0.14) ? Col.DarkGray : Col.LightGray);

  // ---------------------------------------------------------------- ground, land, moat
  // grass everywhere except the moat ring (50..62 studs out), which is dug six plates down
  const land = (x: number, z: number, sx: number, sz: number) => L.box(x, 0, z, sx, 1, sz, Col.Grass, { locked: true });
  land(-50, -50, 100, 100);
  land(-128, -128, 256, 66);
  land(-128, 62, 256, 66);
  land(-128, -62, 66, 124);
  land(62, -62, 66, 124);
  const moat = (x: number, z: number, sx: number, sz: number) => {
    L.box(x, -6, z, sx, 1, sz, Col.DarkGray, { locked: true });
    L.water(x, -5, z, sx, 5, sz, Col.Blue, 0.5, { undulo: 0.25 });
  };
  moat(-62, -62, 124, 12);
  moat(-62, 50, 124, 12);
  moat(-62, -50, 12, 100);
  moat(50, -50, 12, 100);
  // stone banks under the grass edges, so the moat has sides
  const bank = (x: number, z: number, sx: number, sz: number) => L.box(x, -6, z, sx, 6, sz, Col.DarkGray, { locked: true });
  bank(-63, -63, 126, 1);
  bank(-63, 62, 126, 1);
  bank(-63, -62, 1, 124);
  bank(62, -62, 1, 124);
  bank(-50, -50, 100, 1);
  bank(-50, 49, 100, 1);
  bank(-50, -49, 1, 98);
  bank(49, -49, 1, 98);

  // ---------------------------------------------------------------- mountains (8-stud columns)
  const n = fbm(seed * 7 + 3, 3);
  const n2 = fbm(seed * 13 + 5, 2);
  const CELL = 8;
  const NC = 256 / CELL;
  const heightAt = (i: number, j: number) => {
    const cx = -128 + i * CELL + CELL / 2;
    const cz = -128 + j * CELL + CELL / 2;
    if (Math.max(Math.abs(cx), Math.abs(cz)) < 68) return 0; // keep off the moat and the castle
    if (Math.abs(cx) < 20 && cz > 40) return 0; // the road and the outer spawn
    const r = Math.hypot(cx, cz) + (n2(cx / 40, cz / 40) - 0.5) * 26;
    let m = Math.min(1, Math.max(0, (r - 84) / 34));
    m = m * m * (3 - 2 * m);
    if (cz > 0) m *= Math.min(1, Math.max(0, (Math.abs(cx) - 10) / 22)); // the pass to the south
    const h = m * (12 + 60 * n(cx / 36, cz / 36));
    return Math.round(h / B) * B;
  };
  const kind = (h: number) => (h <= 0 ? null : h <= 12 ? 'hill' : h >= 45 ? 'snow' : 'rock');
  const hs: number[] = [];
  for (let j = 0; j < NC; j++) for (let i = 0; i < NC; i++) hs.push(heightAt(i, j));
  const bottoms = skinBottoms(hs, NC, NC, B);
  const cells = mergeCells(NC, NC, (i, j) => {
    const h = hs[j * NC + i];
    const k = kind(h);
    if (!k) return null;
    // two rock tones in big patches
    const tone = k === 'rock' ? (n2(i / 3, j / 3) > 0.5 ? 'a' : 'b') : '';
    return `${h}|${k}${tone}|${bottoms[j * NC + i]}`;
  }, 8);
  for (const c of cells) {
    const [hstr, k, bstr] = c.key.split('|');
    const h = Number(hstr);
    const b0 = Number(bstr);
    const x = -128 + c.i * CELL;
    const z = -128 + c.j * CELL;
    const sx = c.ni * CELL;
    const sz = c.nj * CELL;
    if (k === 'hill') L.box(x, G + b0, z, sx, h - b0, sz, Col.Green, { locked: true });
    else if (k === 'snow') {
      if (h - B > b0) L.box(x, G + b0, z, sx, h - B - b0, sz, Col.DarkGray, { locked: true });
      L.box(x, G + h - B, z, sx, B, sz, Col.White, { locked: true });
    } else L.box(x, G + b0, z, sx, h - b0, sz, k === 'rocka' ? Col.DarkGray : Col.LightGray, { locked: true });
  }

  // ---------------------------------------------------------------- road and drawbridge
  for (let z = 62, k = 0; z < 128; z += 4, k++) L.plate(-4, G, z, 8, 4, k % 2 ? Col.LightGray : Col.DarkGray, { locked: true });
  for (let z = 40, k = 0; z < 50; z += 2, k++) L.plate(-4, G, z, 8, 2, k % 2 ? Col.LightGray : Col.DarkGray);
  for (let z = 50, k = 0; z < 62; z += 2, k++) L.put({ x: -4, y: G - 1, z, sx: 8, sy: 1, sz: 2, color: k % 2 ? Col.Brown : Col.ReddishBrown });
  // chain rails along the bridge and stone bollards on the far bank
  L.put({ x: -5, y: G - 1, z: 50, sx: 1, sy: 2, sz: 12, color: Col.Black });
  L.put({ x: 4, y: G - 1, z: 50, sx: 1, sy: 2, sz: 12, color: Col.Black });
  L.put({ x: -7, y: G, z: 62, sx: 2, sy: 6, sz: 2, color: Col.DarkGray });
  L.put({ x: 5, y: G, z: 62, sx: 2, sy: 6, sz: 2, color: Col.DarkGray });

  // ---------------------------------------------------------------- curtain walls
  const WALL_ROWS = 6;
  const wallTop = G + WALL_ROWS * B; // 25
  L.wall(-34, G, -40, 68, 'x', WALL_ROWS, stone, [], 8, 4);
  L.wall(-34, G, 36, 68, 'x', WALL_ROWS, stone, [{ from: 24, to: 44, rowFrom: 0, rowTo: WALL_ROWS - 1 }], 8, 4);
  L.wall(-40, G, -34, 68, 'z', WALL_ROWS, stone, [], 8, 4);
  L.wall(36, G, -34, 68, 'z', WALL_ROWS, stone, [], 8, 4);
  // merlons along the outer edges
  for (let p = 0; p < 68; p += 4) {
    L.put({ x: -34 + p, y: wallTop, z: -40, sx: 2, sy: B, sz: 1, color: Col.LightGray });
    if (p < 24 || p >= 44) L.put({ x: -34 + p, y: wallTop, z: 39, sx: 2, sy: B, sz: 1, color: Col.LightGray });
    L.put({ x: -40, y: wallTop, z: -34 + p, sx: 1, sy: B, sz: 2, color: Col.LightGray });
    L.put({ x: 39, y: wallTop, z: -34 + p, sx: 1, sy: B, sz: 2, color: Col.LightGray });
  }

  // corner towers: corner-cut 12 x 12 shafts, a darker band, a crenellated top
  const TOWER_TOP = G + 30;
  for (const [tx, tz] of [[-46, -46], [34, -46], [-46, 34], [34, 34]]) {
    for (let k = 0; k < 5; k++) {
      const y = G + k * 6;
      const c = k === 3 ? Col.DarkGray : Col.LightGray;
      L.put({ x: tx, y, z: tz + 2, sx: 12, sy: 6, sz: 8, color: c });
      L.put({ x: tx + 2, y, z: tz, sx: 8, sy: 6, sz: 2, color: c });
      L.put({ x: tx + 2, y, z: tz + 10, sx: 8, sy: 6, sz: 2, color: c });
    }
    L.put({ x: tx, y: TOWER_TOP, z: tz + 2, sx: 12, sy: 1, sz: 8, color: Col.DarkGray });
    L.put({ x: tx + 2, y: TOWER_TOP, z: tz, sx: 8, sy: 1, sz: 2, color: Col.DarkGray });
    L.put({ x: tx + 2, y: TOWER_TOP, z: tz + 10, sx: 8, sy: 1, sz: 2, color: Col.DarkGray });
    for (let p = 0; p < 8; p += 3) {
      L.put({ x: tx + 2 + p, y: TOWER_TOP + 1, z: tz, sx: 2, sy: B, sz: 1, color: Col.LightGray });
      L.put({ x: tx + 2 + p, y: TOWER_TOP + 1, z: tz + 11, sx: 2, sy: B, sz: 1, color: Col.LightGray });
      L.put({ x: tx, y: TOWER_TOP + 1, z: tz + 2 + p, sx: 1, sy: B, sz: 2, color: Col.LightGray });
      L.put({ x: tx + 11, y: TOWER_TOP + 1, z: tz + 2 + p, sx: 1, sy: B, sz: 2, color: Col.LightGray });
    }
    // banner hanging on the outward faces
    L.put({ x: tx + 5, y: G + 12, z: tz < 0 ? tz - 1 : tz + 12, sx: 2, sy: 12, sz: 1, color: banner });
  }
  // jump pads on the wall walk up to each tower top
  for (const [px, pz] of [[-34, -39], [30, -39], [-34, 35], [30, 35]]) L.jumppad(px, wallTop, pz, 80);

  // gatehouse: two flanking towers, a deep lintel over the gate and a raised portcullis
  const GH_TOP = G + 27;
  for (const gx of [-10, 4]) {
    for (let k = 0; k < 3; k++) L.put({ x: gx, y: G + k * 9, z: 34, sx: 6, sy: 9, sz: 10, color: k === 1 ? Col.DarkGray : Col.LightGray });
    for (let p = 0; p < 6; p += 3) L.put({ x: gx + p, y: GH_TOP, z: 43, sx: 2, sy: B, sz: 1, color: Col.LightGray });
  }
  L.put({ x: -4, y: G + 15, z: 36, sx: 8, sy: 12, sz: 6, color: Col.LightGray });
  L.put({ x: -4, y: G + 15, z: 42, sx: 8, sy: 12, sz: 1, color: Col.DarkGray });
  L.put({ type: 'wheel', x: -11, y: G + 18, z: 41, sx: 1, sy: 10, sz: 4, color: Col.Black });
  L.put({ type: 'wheel', x: 10, y: G + 18, z: 41, sx: 1, sy: 10, sz: 4, color: Col.Black });
  // wall walk across the gatehouse top
  L.plate(-10, GH_TOP, 34, 20, 9, Col.DarkGray);

  // stairs up to the wall walk inside the west and east walls (one plate per step)
  for (let k = 1; k <= WALL_ROWS * B; k++) {
    L.put({ x: -36, y: G, z: 12 - k, sx: 3, sy: k, sz: 1, color: Col.DarkGray });
    L.put({ x: 33, y: G, z: 12 - k, sx: 3, sy: k, sz: 1, color: Col.DarkGray });
  }

  // ---------------------------------------------------------------- keep
  const kx = -14;
  const kz = -32;
  const KW = 28;
  const KD = 21;
  const KROWS = 8;
  const kTop = G + KROWS * B; // 31
  L.plate(kx + 2, G, kz + 2, KW - 4, KD - 4, Col.Tan);
  const slit = (from: number) => ({ from, to: from + 2, rowFrom: 3, rowTo: 5 });
  L.wall(kx, G, kz + KD - 2, KW, 'x', KROWS, stone, [{ from: 12, to: 16, rowFrom: 0, rowTo: 4 }, slit(4), slit(22)], 6, 2);
  L.wall(kx, G, kz, KW, 'x', KROWS, stone, [slit(5), slit(13), slit(21)], 6, 2);
  L.wall(kx, G, kz + 2, KD - 4, 'z', KROWS, stone, [slit(7)], 6, 2);
  L.wall(kx + KW - 2, G, kz + 2, KD - 4, 'z', KROWS, stone, [slit(7)], 6, 2);
  // stairs to the roof along the north wall, under an open stairwell
  const f = G + 1;
  for (let k = 1; k <= kTop - f; k++) L.put({ x: kx + 1 + k, y: f, z: kz + 2, sx: 1, sy: k, sz: 2, color: Col.DarkGray });
  // roof with the stairwell slot left open, merlons, a flag
  L.plate(kx, kTop, kz, KW, 2, Col.DarkGray);
  L.plate(kx, kTop, kz + 6, KW, KD - 6, Col.DarkGray);
  L.plate(kx, kTop, kz + 2, 2, 4, Col.DarkGray);
  L.plate(kx + KW - 2, kTop, kz + 2, 2, 4, Col.DarkGray);
  for (let p = 0; p < KW - 1; p += 3) {
    L.put({ x: kx + p, y: kTop + 1, z: kz, sx: 2, sy: B, sz: 1, color: Col.LightGray });
    L.put({ x: kx + p, y: kTop + 1, z: kz + KD - 1, sx: 2, sy: B, sz: 1, color: Col.LightGray });
  }
  for (let p = 3; p < KD - 2; p += 3) {
    L.put({ x: kx, y: kTop + 1, z: kz + p, sx: 1, sy: B, sz: 2, color: Col.LightGray });
    L.put({ x: kx + KW - 1, y: kTop + 1, z: kz + p, sx: 1, sy: B, sz: 2, color: Col.LightGray });
  }
  L.put({ x: kx + 20, y: kTop + 1, z: kz + 12, sx: 1, sy: 36, sz: 1, color: Col.Black });
  L.put({ x: kx + 21, y: kTop + 25, z: kz + 12, sx: 7, sy: 10, sz: 1, color: banner });
  // great hall: a dais and throne, a long table with benches, wall torches and banners
  L.put({ x: kx + 2, y: f, z: kz + 6, sx: 5, sy: 2, sz: 10, color: Col.Red });
  L.put({ x: kx + 2, y: f + 2, z: kz + 9, sx: 2, sy: B, sz: 4, color: Col.Yellow });
  L.put({ x: kx + 2, y: f + 5, z: kz + 9, sx: 1, sy: 9, sz: 4, color: Col.Yellow });
  L.put({ x: kx + 10, y: f, z: kz + 9, sx: 12, sy: 4, sz: 3, color: Col.Brown });
  L.put({ x: kx + 10, y: f, z: kz + 7, sx: 12, sy: 2, sz: 1, color: Col.ReddishBrown });
  L.put({ x: kx + 10, y: f, z: kz + 13, sx: 12, sy: 2, sz: 1, color: Col.ReddishBrown });
  for (const tx of [kx + 6, kx + 21]) {
    L.put({ x: tx, y: f + 9, z: kz + KD - 3, sx: 1, sy: 1, sz: 1, color: Col.DarkGray });
    L.fire(tx, f + 10, kz + KD - 3, 1, 2, 1);
  }
  L.put({ x: kx + 2, y: f + 6, z: kz + 16, sx: 1, sy: 12, sz: 2, color: banner });
  L.put({ x: kx + KW - 3, y: f + 6, z: kz + 8, sx: 1, sy: 12, sz: 2, color: banner });

  // ---------------------------------------------------------------- courtyard
  // well: a stone ring around water, two posts and a little roof
  L.put({ x: -3, y: G, z: 4, sx: 6, sy: 6, sz: 1, color: Col.LightGray });
  L.put({ x: -3, y: G, z: 9, sx: 6, sy: 6, sz: 1, color: Col.LightGray });
  L.put({ x: -3, y: G, z: 5, sx: 1, sy: 6, sz: 4, color: Col.LightGray });
  L.put({ x: 2, y: G, z: 5, sx: 1, sy: 6, sz: 4, color: Col.LightGray });
  L.water(-2, G, 5, 4, 5, 4, Col.Blue, 0.5);
  L.put({ x: -3, y: G + 6, z: 6, sx: 1, sy: 12, sz: 2, color: Col.Brown });
  L.put({ x: 2, y: G + 6, z: 6, sx: 1, sy: 12, sz: 2, color: Col.Brown });
  L.put({ type: 'slope', x: -4, y: G + 18, z: 3, sx: 8, sy: B, sz: 4, rot: 2, color: Col.ReddishBrown });
  L.put({ type: 'slope', x: -4, y: G + 18, z: 7, sx: 8, sy: B, sz: 4, rot: 0, color: Col.ReddishBrown });

  // market stalls with striped awnings
  for (const [mx, mz, c] of [[-30, -4, Col.Red], [18, -4, Col.Blue]] as const) {
    L.put({ x: mx, y: G, z: mz, sx: 8, sy: 4, sz: 3, color: Col.Brown });
    for (const [px, pz] of [[0, 4], [7, 4], [0, -2], [7, -2]]) L.put({ x: mx + px, y: G, z: mz + pz, sx: 1, sy: 15, sz: 1, color: Col.Brown });
    for (let k = 0; k < 4; k++) L.put({ x: mx + k * 2, y: G + 15, z: mz - 2, sx: 2, sy: 1, sz: 7, color: k % 2 ? Col.White : c });
    L.put({ x: mx + 1, y: G + 4, z: mz, sx: 2, sy: 2, sz: 2, color: Col.Orange });
    L.put({ type: 'ball', x: mx + 4, y: G + 4, z: mz + 1, sx: 2, sy: 5, sz: 2, color: Col.Red });
  }

  // training dummies on the east side of the yard
  for (let k = 0; k < 3; k++) {
    const dx = 24;
    const dz = 14 + k * 6;
    L.put({ x: dx, y: G, z: dz, sx: 1, sy: 9, sz: 1, color: Col.Brown });
    L.put({ x: dx - 1, y: G + 9, z: dz - 1, sx: 3, sy: 6, sz: 3, color: Col.Tan });
    L.put({ x: dx - 2, y: G + 11, z: dz, sx: 1, sy: 1, sz: 1, color: Col.Brown });
    L.put({ x: dx + 2, y: G + 11, z: dz, sx: 1, sy: 1, sz: 1, color: Col.Brown });
    L.put({ x: dx, y: G + 15, z: dz, sx: 1, sy: B, sz: 1, color: Col.Tan });
  }
  // haystacks and barrels
  L.put({ x: -32, y: G, z: 24, sx: 4, sy: 6, sz: 6, color: Col.Yellow });
  L.put({ x: -28, y: G, z: 26, sx: 4, sy: B, sz: 4, color: Col.Yellow });
  for (const [bx, bz] of [[28, -28], [30, -28], [28, -26]]) L.put({ x: bx, y: G, z: bz, sx: 2, sy: 6, sz: 2, color: Col.ReddishBrown, surfaces: [S.Smooth, S.Smooth, S.Smooth, S.Inlet, S.Smooth, S.Smooth] });

  // gear: swords by the keep door, a health pad in the yard
  L.pickup(-6, G, -8, 'tool-sword', 10);
  L.pickup(4, G, -8, 'tool-sword', 10);
  L.healpad(-2, G, 20);

  // spawns: two in the courtyard, one on the road outside
  L.spawn(-24, G, 14);
  L.spawn(10, G, 14);
  L.spawn(8, G, 72);

  // ---------------------------------------------------------------- pines on the outer land
  L.reserve(-10, 40, 10, 128);
  let pines = 0;
  for (let tries = 0; tries < 500 && pines < 24; tries++) {
    const a = L.rand(0, Math.PI * 2);
    const r = L.rand(70, 100);
    const x = Math.round(Math.cos(a) * r);
    const z = Math.round(Math.sin(a) * r);
    if (Math.abs(x) < 64 && Math.abs(z) < 64) continue;
    if (!L.isFree(x - 5, z - 5, x + 7, z + 7)) continue;
    if (!L.w.fits({ x: x - 4, y: G, z: z - 4, fx: 10, fy: 21, fz: 10 })) continue;
    L.pine(x, G, z);
    L.reserve(x - 5, z - 5, x + 7, z + 7);
    pines++;
  }

  return L.done();
}
