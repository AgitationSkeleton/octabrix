/**
 * Canyon: a winding desert canyon with a river, terraced walls (12-plate steps, all jumpable) and
 * two rope bridges, between a red base on the west rim and a blue base on the east rim. Each base
 * has team spawns, a bunker with a health pad, two watchtowers reached by jump pads, sandbag
 * walls, crates and a flag. Weapons come from pickups; everyone starts with a sword.
 *
 * Layout (studs): x -112..112, z -96..96. The canyon floor is y 1, the rims y 37.
 */
import { Col } from '../palette';
import type { Team } from '../specials';
import { World } from '../world';
import { B, LevelBuilder, fbm, mergeCells, skinBottoms } from './builder';

const H = 36; // rim height above the floor (plates)
const G = 1 + H; // rim top
const STRATA = [Col.Orange, Col.ReddishBrown, Col.Tan, Col.Orange, Col.Brown, Col.Tan, Col.ReddishBrown, Col.Orange];

export function canyon(seed = 1): World {
  const L = new LevelBuilder(seed);
  const n = fbm(seed * 11 + 1, 3);
  const X0 = -112;
  const Z0 = -96;
  const CELL = 8;
  const NX = 224 / CELL;
  const NZ = 192 / CELL;
  L.ground(X0, Z0, 224, 192, Col.Tan, 64);

  // the canyon's centre line meanders; walls step down in three 12-plate terraces
  const phase = (seed % 97) * 0.37;
  const mid = (z: number) => Math.round(12 * Math.sin(z / 38 + phase) * (0.6 + 0.4 * n(3.1, z / 50)));
  const heightAt = (i: number, j: number) => {
    const cx = X0 + i * CELL + CELL / 2;
    const cz = Z0 + j * CELL + CELL / 2;
    const d = Math.abs(cx - mid(cz));
    const w0 = 12 + 6 * n(cz / 30, 1.7);
    const w1 = w0 + 22 + 6 * n(cz / 25, 5.3);
    let h = d <= w0 ? 0 : d >= w1 ? H : Math.min(H, Math.ceil(((d - w0) / (w1 - w0)) * 3) * 12);
    // a few higher mesas near the map edges, away from the bases
    if (h === H && Math.abs(cx) > 96 && Math.abs(cz) > 48 && n(cx / 20, cz / 20) > 0.55) h = H + 12;
    return h;
  };
  // no step between neighbouring columns is more than 12 plates, so every wall can be jumped up
  const hs: number[] = [];
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) hs.push(heightAt(i, j));
  for (let changed = true; changed; ) {
    changed = false;
    for (let j = 0; j < NZ; j++)
      for (let i = 0; i < NX; i++) {
        let lim = hs[j * NX + i];
        if (i > 0) lim = Math.min(lim, hs[j * NX + i - 1] + 12);
        if (i < NX - 1) lim = Math.min(lim, hs[j * NX + i + 1] + 12);
        if (j > 0) lim = Math.min(lim, hs[(j - 1) * NX + i] + 12);
        if (j < NZ - 1) lim = Math.min(lim, hs[(j + 1) * NX + i] + 12);
        if (lim < hs[j * NX + i]) {
          hs[j * NX + i] = lim;
          changed = true;
        }
      }
  }
  // hollow inside: each column reaches down to its lowest neighbour (strata bands stay aligned)
  const bottoms = skinBottoms(hs, NX, NZ, 6).map((b) => Math.floor(b / 6) * 6);
  const rects = mergeCells(NX, NZ, (i, j) => (hs[j * NX + i] ? `${hs[j * NX + i]}|${bottoms[j * NX + i]}` : null), 8);
  for (const r of rects) {
    const [h, b0] = r.key.split('|').map(Number);
    const x = X0 + r.i * CELL;
    const z = Z0 + r.j * CELL;
    const sx = r.ni * CELL;
    const sz = r.nj * CELL;
    // horizontal strata: one brick per 6-plate band
    for (let y = b0; y < h; y += 6) L.box(x, 1 + y, z, sx, Math.min(6, h - y), sz, STRATA[(y / 6) % STRATA.length], { locked: true });
  }
  const floorAt = (x: number, z: number) => !L.w.brickAt(x, 1, z);

  // the river: shallow water along the centre line, in 8-stud reaches
  for (let z = Z0; z < Z0 + 192; z += CELL) {
    const m = mid(z + CELL / 2);
    L.water(m - 4, 1, z, 8, 2, CELL, Col.Blue, 0.55, { undulo: 0.3, swim: 0.6 });
  }

  // hoodoos (rock pillars) on the canyon floor for cover
  let hoodoos = 0;
  for (let tries = 0; tries < 200 && hoodoos < 7; tries++) {
    const z = L.int(-88, 84);
    const side = L.chance(0.5) ? 1 : -1;
    const x = mid(z) + side * L.int(8, 13);
    if (!floorAt(x, z) || !floorAt(x + 3, z + 3) || !floorAt(x - 1, z - 1) || !floorAt(x + 4, z + 4)) continue;
    if (!L.isFree(x - 3, z - 3, x + 7, z + 7)) continue;
    const h = L.pick([12, 18, 24]);
    L.box(x, 1, z, 4, h, 4, Col.ReddishBrown);
    L.put({ x: x - 1, y: 1 + h, z: z - 1, sx: 6, sy: B, sz: 6, color: Col.Orange });
    L.reserve(x - 3, z - 3, x + 7, z + 7);
    hoodoos++;
  }

  // a contested rocket launcher on a rock in the middle, health pads either side of it
  const m0 = mid(0);
  const clear = (x: number, z: number, sx: number, sz: number) => L.w.fits({ x, y: 1, z, fx: sx, fy: 8, fz: sz });
  if (clear(m0 + 5, -3, 4, 6)) {
    L.box(m0 + 5, 1, -3, 4, 6, 6, Col.Brown);
    L.pickup(m0 + 6, 7, -1, 'tool-rocket-launcher', 30);
  } else L.pickup(m0 + 6, 1, -1, 'tool-rocket-launcher', 30);
  for (const hz of [-14, 10]) if (clear(m0 - 9, hz, 4, 4)) L.healpad(m0 - 9, 1, hz, 30, 20);

  // rope bridges from rim to rim: planks only where there is air, posts on the rims
  for (const bz of [-44, 52]) {
    for (let x = -64; x < 64; x += 2) {
      if (L.w.brickAt(x, G - 1, bz) || L.w.brickAt(x + 1, G - 1, bz)) continue;
      L.tryPut({ x, y: G - 1, z: bz, sx: 2, sy: 1, sz: 4, color: (x / 2) % 2 ? Col.Brown : Col.ReddishBrown });
    }
    for (let x = -64; x < 64; x += 6) {
      if (!L.w.brickAt(x, G - 1, bz)) continue;
      // only right at the rim edges
      if (L.w.brickAt(x + 6, G - 1, bz) && L.w.brickAt(x - 6, G - 1, bz)) continue;
      L.tryPut({ x, y: G, z: bz - 1, sx: 1, sy: 9, sz: 1, color: Col.Brown });
      L.tryPut({ x, y: G, z: bz + 4, sx: 1, sy: 9, sz: 1, color: Col.Brown });
    }
  }

  // ---------------------------------------------------------------- the two bases
  const base = (team: Team, x0: number, s: number, teamCol: number) => {
    // s: +1 when the canyon is toward +X from this base
    const X = (dx: number, w = 1) => (s > 0 ? x0 + dx : x0 - dx - w + 1);
    L.reserve(X(-28, 1), -32, X(26, 1), 32);
    // concrete pad
    L.plate(X(-26, 48), G, -30, 48, 60, Col.LightGray);
    const y = G + 1;
    // bunker: 16 x 12, walls 2 thick, slit windows toward the canyon, door at the back
    const bx = X(-4, 16);
    const bw = 16;
    const bd = 12;
    const bz = -6;
    const rows = 5;
    const front = s > 0 ? bx + bw - 2 : bx; // canyon side
    const back = s > 0 ? bx : bx + bw - 2;
    L.wall(bx, y, bz, bw, 'x', rows, Col.DarkGray, [], 4, 2);
    L.wall(bx, y, bz + bd - 2, bw, 'x', rows, Col.DarkGray, [], 4, 2);
    L.wall(front, y, bz + 2, bd - 4, 'z', rows, Col.DarkGray, [{ from: 1, to: 3, rowFrom: 2, rowTo: 2 }, { from: 5, to: 7, rowFrom: 2, rowTo: 2 }], 4, 2);
    L.wall(back, y, bz + 2, bd - 4, 'z', rows, Col.DarkGray, [{ from: 2, to: 6, rowFrom: 0, rowTo: 4 }], 4, 2);
    L.box(bx - 1, y + rows * B, bz - 1, bw + 2, B, bd + 2, Col.LightGray);
    L.put({ x: bx - 1, y: y + rows * B + B, z: bz - 1, sx: bw + 2, sy: 1, sz: 1, color: teamCol });
    L.put({ x: bx - 1, y: y + rows * B + B, z: bz + bd, sx: bw + 2, sy: 1, sz: 1, color: teamCol });
    // the roof is a fighting position: sandbags along the canyon edge
    L.put({ x: s > 0 ? bx + bw - 1 : bx, y: y + rows * B + B, z: bz, sx: 1, sy: B, sz: bd, color: Col.Tan });
    L.healpad(bx + 6, y, bz + 4, 50, 15);
    L.pickup(s > 0 ? bx + 3 : bx + bw - 5, y, bz + 3, 'tool-rocket-launcher', 25);
    L.put({ x: s > 0 ? bx + 3 : bx + bw - 6, y, z: bz + 6, sx: 3, sy: 6, sz: 3, color: Col.Brown });

    // sandbag walls on the rim, with gaps to run through
    const wx = X(20);
    for (const [z0, len] of [[-30, 22], [-4, 8], [16, 14]] as const) {
      L.put({ x: wx, y, z: z0, sx: 2, sy: B, sz: len, color: Col.Tan });
      L.put({ x: wx, y: y + B, z: z0 + 1, sx: 2, sy: 2, sz: len - 2, color: Col.Tan });
    }

    // two watchtowers: posts, a railed platform, a team-coloured roof, a jump pad up
    for (const tz of [-24, 18]) {
      const tx = Math.min(X(10, 6), X(10));
      for (const [px, pz] of [[0, 0], [5, 0], [0, 5], [5, 5]]) L.put({ x: tx + px, y, z: tz + pz, sx: 1, sy: 30, sz: 1, color: Col.Brown });
      const py = y + 30;
      L.plate(tx - 1, py, tz - 1, 8, 8, Col.ReddishBrown);
      // rails on three sides; the side facing the base stays open for landing
      const openX = s > 0 ? tx - 1 : tx + 6;
      L.put({ x: tx - 1, y: py + 1, z: tz - 1, sx: 8, sy: B, sz: 1, color: Col.Brown });
      L.put({ x: tx - 1, y: py + 1, z: tz + 6, sx: 8, sy: B, sz: 1, color: Col.Brown });
      L.put({ x: openX === tx - 1 ? tx + 6 : tx - 1, y: py + 1, z: tz, sx: 1, sy: B, sz: 6, color: Col.Brown });
      // roof posts and roof: 16 plates (6.4 studs) of headroom over the platform, a figure is 5.2
      for (const [px, pz] of [[-1, -1], [6, -1], [-1, 6], [6, 6]]) L.put({ x: tx + px, y: py + 1 + B, z: tz + pz, sx: 1, sy: 13, sz: 1, color: Col.Brown });
      L.plate(tx - 2, py + 17, tz - 2, 10, 10, teamCol);
      L.plate(tx, py + 18, tz, 6, 6, teamCol);
      L.pickup(tx + 2, py + 1, tz + 2, 'tool-megaphone-blaster', 20);
      // jump pad on the base side, two studs out from the platform. Launch speed 74 tops out about
      // 14 studs up (v^2 / 2g), just over the platform top (12 studs) and well under the roof
      L.jumppad(s > 0 ? tx - 7 : tx + 9, y, tz + 1, 74);
    }

    // flag behind the bunker
    const fx = X(-14);
    L.put({ x: fx, y, z: 0, sx: 1, sy: 39, sz: 1, color: Col.White });
    L.put({ x: s > 0 ? fx - 6 : fx + 1, y: y + 27, z: 0, sx: 6, sy: 12, sz: 1, color: teamCol });

    // spawns behind the bunker, swords by them
    for (const sz of [-22, -9, 9]) L.spawn(Math.min(X(-22, 6), X(-22)), y, sz, team);
    L.pickup(Math.min(X(-12, 2), X(-12)), y, -16, 'tool-sword', 10);
    L.pickup(Math.min(X(-12, 2), X(-12)), y, 16, 'tool-sword', 10);

    // crates and barrels for cover
    for (const [cx, cz] of [[4, -18], [6, 12], [-6, 22], [14, -6]]) {
      const x = Math.min(X(cx, 3), X(cx));
      L.tryPut({ x, y, z: cz, sx: 3, sy: 9, sz: 3, color: Col.Brown });
      L.tryPut({ x, y: y + 9, z: cz, sx: 3, sy: 1, sz: 3, color: Col.ReddishBrown });
    }
    for (const [cx, cz] of [[-2, 20], [-1, 22], [16, 6]]) L.tryPut({ x: Math.min(X(cx, 2), X(cx)), y, z: cz, sx: 2, sy: 6, sz: 2, color: teamCol });
  };
  base('red', -84, 1, Col.Red);
  base('blue', 84, -1, Col.Blue);

  return L.done();
}
