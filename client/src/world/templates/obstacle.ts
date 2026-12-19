/**
 * Obstacle Course: three lanes of challenges linked by teleporter gates, nothing moving.
 *
 *  Lane A (z -42..-27, runs +X): start pad and spawn, stepping stones over lava, narrow beams
 *    with a gap, a rest stop with a health pad, a climbing stair of 12-plate blocks, a leap of
 *    faith into a deep pool, gate 1.
 *  Lane B (z -8..7, runs -X): jump-pad hops across lava, a jump pad up a sheer wall, a glass
 *    bridge where one panel per row is fake (fainter and walk-through), gate 2.
 *  Lane C (z 22..41, runs +X): rising pillars, a high tightrope, floating blocks, a jump pad up
 *    the finish tower: checkered top, trophy, and gate 3 back to the start.
 *
 * Lava kills quickly (200 per second) and respawns you at the start; there is one spawn. Every
 * standing surface is at least two plates above lava so its edges do not burn.
 */
import { Col } from '../palette';
import { World } from '../world';
import { B, LevelBuilder } from './builder';

const LAVA = { damage: 200, undulo: 0.5, glow: 1 };

export function obstacleCourse(seed = 1): World {
  const L = new LevelBuilder(seed);
  L.ground(-128, -64, 256, 128, Col.Grass, 64);
  const col = (k: number) => [Col.Lime, Col.Sky, Col.Orange, Col.Pink, Col.Yellow][k % 5];
  const block = (x: number, z: number, sx: number, sz: number, top: number, color: number) => L.box(x, 1, z, sx, top - 1, sz, color);

  // ================================================================ lane A
  // start pad with the spawn, a checkered start line and an arch
  block(-120, -42, 16, 16, 4, Col.LightGray);
  L.spawn(-118, 4, -38);
  for (let k = 0; k < 4; k++) L.plate(-108, 4, -42 + k * 4, 2, 4, k % 2 ? Col.White : Col.Black);
  L.put({ x: -106, y: 4, z: -42, sx: 1, sy: 24, sz: 1, color: Col.Red });
  L.put({ x: -106, y: 4, z: -27, sx: 1, sy: 24, sz: 1, color: Col.Red });
  L.put({ x: -106, y: 28, z: -42, sx: 1, sy: B, sz: 16, color: Col.White });
  L.teleporter(-112, 4, -32, 'exit', 3); // gate 3 brings finishers back here

  // stage 1: stepping stones (8 stones, gaps of 2-4 studs, heights within 3 plates)
  {
    const gaps = Array.from({ length: 9 }, () => 2);
    for (let e = 0; e < 2; e++) gaps[L.int(0, 8)]++;
    let x = -104 + gaps[0];
    let z = -36;
    let top = 4;
    for (let k = 0; k < 8; k++) {
      top = Math.max(4, Math.min(10, top + L.int(-2, 3)));
      block(x, z, 3, 3, top, k % 2 ? Col.DarkGray : Col.LightGray);
      x += 3 + gaps[k + 1];
      z = Math.max(-41, Math.min(-31, z + L.int(-3, 3)));
    }
    L.lavaPool(-104, 1, -42, 44, 1, 16, LAVA);
  }
  // rest platform
  block(-60, -42, 8, 16, 4, col(0));

  // stage 2: narrow beams with corners and a gap
  {
    const zA = -35 + L.int(-2, 1);
    const zB = zA + 4;
    const zC = zA - 3;
    block(-52, zA, 12, 1, 4, Col.White); // -52..-41
    block(-41, zA + 1, 1, zB - zA - 1, 4, Col.White); // corner up to zB
    block(-41, zB, 12, 1, 4, Col.White); // -41..-30
    block(-30, zC, 1, zB - zC, 4, Col.White); // corner down to zC
    block(-29, zC, 6, 1, 4, Col.White); // -29..-24
    block(-21, zC, 7, 1, 4, Col.White); // gap of 2, then -21..-15
    L.lavaPool(-52, 1, -42, 38, 1, 16, LAVA);
  }
  // rest platform with a health pad
  block(-14, -42, 8, 16, 4, col(1));
  L.healpad(-12, 4, -36, 100, 5);

  // stage 3: a stair of 12-plate blocks, a high deck, a leap of faith into a pool
  for (let k = 0; k < 4; k++) block(-6 + k * 4, -40, 4, 12, 13 + k * 12, col(k + 2));
  block(10, -42, 12, 16, 49, Col.White);
  L.box(22, 1, -42, 24, 10, 1, Col.LightGray);
  L.box(22, 1, -27, 24, 10, 1, Col.LightGray);
  L.box(45, 1, -41, 1, 10, 14, Col.LightGray);
  L.water(22, 1, -41, 23, 9, 14, Col.Blue, 0.5, { undulo: 0.3 });
  block(46, -42, 12, 16, 11, col(3));
  L.teleporter(52, 11, -36, 'entrance', 1);

  // ================================================================ lane B (runs toward -X)
  block(44, -8, 16, 16, 4, col(1));
  L.teleporter(52, 4, -2, 'exit', 1);
  // stage 4: jump-pad hops over lava
  L.jumppad(44, 4, -2, 70);
  for (const px of [32, 20, 8]) {
    block(px, -2, 4, 4, 4, Col.DarkGray);
    L.jumppad(px, 4, -2, 70);
  }
  block(-8, -8, 8, 16, 4, col(2));
  L.lavaPool(0, 1, -8, 44, 1, 16, LAVA);
  // stage 5: a jump pad beside a sheer 39-plate wall
  L.jumppad(-7, 4, -2, 105);
  for (let k = 0; k < 3; k++) L.box(-24, 1 + k * 13, -8, 16, 13, 16, k % 2 ? Col.Red : Col.White);
  // stage 6: the glass bridge: two lanes of panels, one fake per row
  for (let k = 0; k < 7; k++) {
    const x = -29 - 5 * k;
    const real = L.int(0, 1);
    for (const lane of [0, 1]) {
      const z = lane ? 0 : -6;
      const ok = lane === real;
      L.put({ x, y: 39, z, sx: 4, sy: 1, sz: 4, color: Col.GlassBlue, opacity: ok ? 0.55 : 0.32, ...(ok ? {} : { solid: false }) });
    }
  }
  L.lavaPool(-60, 1, -8, 36, 1, 16, LAVA);
  for (let k = 0; k < 3; k++) L.box(-76, 1 + k * 13, -8, 16, 13, 16, k % 2 ? Col.Red : Col.White);
  L.healpad(-66, 40, 2, 100, 5);
  L.teleporter(-72, 40, -6, 'entrance', 2);

  // ================================================================ lane C
  block(-120, 22, 16, 20, 4, col(4));
  L.teleporter(-117, 4, 30, 'exit', 2);
  // stage 7: rising pillars (+6 plates, 3-stud gaps)
  let pz = 30;
  for (let k = 0; k < 7; k++) {
    pz = Math.max(24, Math.min(36, pz + (k ? L.int(-4, 4) : 0)));
    block(-101 + 6 * k, pz, 3, 3, 7 + 6 * k, col(k));
  }
  // stage 8: a tightrope at the top, to a tall platform
  L.put({ x: -62, y: 42, z: pz + 1, sx: 18, sy: 1, sz: 1, color: Col.Tan });
  block(-44, 24, 8, 16, 43, Col.LightGray);
  // stage 9: floating blocks
  for (let k = 0; k < 6; k++) {
    const top = 43 + [0, 2, 1, 3, 1, 0][k];
    const z = 28 + ((k * 5 + seed) % 3) * 3;
    L.put({ x: -32 + 6 * k, y: top - B, z, sx: 2, sy: B, sz: 2, color: col(k + 1) });
  }
  block(4, 24, 12, 16, 43, Col.LightGray);
  L.lavaPool(-104, 1, 22, 108, 1, 20, LAVA);
  // stage 10: the finish tower and a jump pad to get up it
  L.jumppad(12, 43, 30, 115);
  for (let k = 0; k < 7; k++) L.box(18, 1 + k * 12, 24, 16, Math.min(12, 82 - k * 12), 16, k % 2 ? Col.Red : Col.White);
  const ft = 83;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) L.plate(18 + i * 4, ft, 24 + j * 4, 4, 4, (i + j) % 2 ? Col.Black : Col.White);
  // trophy
  L.put({ x: 24, y: ft + 1, z: 30, sx: 4, sy: B, sz: 4, color: Col.DarkGray });
  L.put({ x: 25, y: ft + 4, z: 31, sx: 2, sy: B, sz: 2, color: Col.Yellow });
  L.put({ x: 24, y: ft + 7, z: 30, sx: 4, sy: 6, sz: 4, color: Col.Yellow });
  L.put({ x: 23, y: ft + 9, z: 31, sx: 1, sy: B, sz: 2, color: Col.Yellow });
  L.put({ x: 28, y: ft + 9, z: 31, sx: 1, sy: B, sz: 2, color: Col.Yellow });
  // checkered flags on the corners
  for (const [fx, fz] of [[18, 24], [33, 24], [18, 39], [33, 39]]) {
    L.put({ x: fx, y: ft + 1, z: fz, sx: 1, sy: 18, sz: 1, color: Col.Black });
    const dz = fz < 30 ? 1 : -1;
    L.put({ x: fx, y: ft + 13, z: fz + dz, sx: 1, sy: B, sz: 1, color: Col.White });
    L.put({ x: fx, y: ft + 13, z: fz + 2 * dz, sx: 1, sy: B, sz: 1, color: Col.Black });
    L.put({ x: fx, y: ft + 16, z: fz + dz, sx: 1, sy: B, sz: 1, color: Col.Black });
    L.put({ x: fx, y: ft + 16, z: fz + 2 * dz, sx: 1, sy: B, sz: 1, color: Col.White });
  }
  L.teleporter(19, ft + 1, 34, 'entrance', 3);

  // ================================================================ scenery round the edges
  for (let x = -124; x < 124; x += 16) {
    L.pine(x + L.int(0, 4), 1, 54 + L.int(0, 4));
    L.pine(x + L.int(0, 4), 1, -62 + L.int(0, 4));
  }

  return L.done();
}
