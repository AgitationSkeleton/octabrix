/**
 * House: a furnished one-storey house with a gabled roof, a front path, flower beds, a driveway
 * with a car, a fenced yard with trees, a pond, a pile of loose bricks to build with, and a
 * playground of brick-built equipment (slide, swings, seesaw, sandbox, climbing frame).
 *
 * Layout (studs): ground -80..80 both ways; the house is x -16..16, z -52..-28 with its door
 * facing +Z; the playground fills the west yard, the driveway and the brick pile the east.
 */
import { presetById } from '../presets';
import { Col } from '../palette';
import { World } from '../world';
import { B, LevelBuilder, S } from './builder';

export function house(seed = 1): World {
  const L = new LevelBuilder(seed);
  L.ground(-80, -80, 160, 160, Col.Grass);

  const wallCol = seed === 1 ? Col.Red : L.pick([Col.Red, Col.Tan, Col.White, Col.Yellow, Col.Sky, Col.Pink]);
  const trim = wallCol === Col.White ? Col.Blue : Col.White;
  const roofCol = seed === 1 ? Col.DarkGray : L.pick([Col.DarkGray, Col.Black, Col.ReddishBrown, Col.Blue]);

  // ---------------------------------------------------------------- the house
  const hx = -16;
  const hz = -52;
  const W = 32;
  const D = 24;
  const top = 1 + 6 * B; // 19: wall tops
  L.reserve(hx - 4, hz - 4, hx + W + 4, hz + D + 6);
  // floor inside the walls (either side of the interior wall)
  const ix = hx + 18;
  L.plate(hx + 1, 1, hz + 1, ix - hx - 1, D - 2, Col.Tan);
  L.plate(ix + 1, 1, hz + 1, hx + W - 2 - ix, D - 2, Col.Tan);
  // walls: running bond, glass windows, a door in the middle of the front
  const win = (from: number) => ({ from, to: from + 6, rowFrom: 2, rowTo: 3, glass: true });
  L.wall(hx, 1, hz + D - 1, W, 'x', 6, wallCol, [win(4), win(22), { from: 14, to: 18, rowFrom: 0, rowTo: 4 }]);
  L.wall(hx, 1, hz, W, 'x', 6, wallCol, [win(4), win(22)]);
  L.wall(hx, 1, hz + 1, D - 2, 'z', 6, wallCol, [win(8)]);
  L.wall(hx + W - 1, 1, hz + 1, D - 2, 'z', 6, wallCol, [win(8)]);
  // door lintel trim and a step
  L.put({ x: hx + 13, y: 1 + 5 * B, z: hz + D, sx: 6, sy: 1, sz: 1, color: trim });
  L.plate(hx + 13, 1, hz + D, 6, 2, Col.LightGray);
  // interior wall between the living room (west) and the bedroom (east), with a doorway
  L.wall(ix, 1, hz + 1, D - 2, 'z', 6, Col.White, [{ from: 14, to: 18, rowFrom: 0, rowTo: 4 }]);
  // ceiling
  L.plate(hx + 1, top, hz + 1, W - 2, D - 2, Col.White);
  // gable roof of slopes (front rows descend toward +Z, back rows toward -Z), ridge and gables
  for (let i = 0; i < 6; i++) {
    L.put({ type: 'slope', x: hx - 1, y: top + i * B, z: hz + D - 1 - 2 * i, sx: W + 2, sy: B, sz: 2, rot: 0, color: roofCol });
    L.put({ type: 'slope', x: hx - 1, y: top + i * B, z: hz - 1 + 2 * i, sx: W + 2, sy: B, sz: 2, rot: 2, color: roofCol });
  }
  L.put({ x: hx - 1, y: top + 5 * B, z: hz + 11, sx: W + 2, sy: B, sz: 2, color: roofCol });
  L.put({ x: hx - 1, y: top + 6 * B, z: hz + 10, sx: W + 2, sy: 1, sz: 4, color: Col.Black });
  for (let k = 0; k < 5; k++)
    for (const gx of [hx, hx + W - 1]) L.put({ x: gx, y: top + k * B, z: hz + 2 * k + 1, sx: 1, sy: B, sz: D - 2 - 4 * k, color: k === 2 ? trim : wallCol });
  // chimney through the back slope, out of the way of the slopes: on the east gable
  L.put({ x: hx + W + 1, y: 1, z: hz + 8, sx: 2, sy: 30, sz: 3, color: Col.DarkGray });
  L.put({ x: hx + W + 1, y: 31, z: hz + 8, sx: 2, sy: 12, sz: 3, color: Col.DarkGray });

  // living room: fireplace, sofa, rug, dining table and chairs, kitchen
  const f = 2; // floor top
  L.plate(hx + 1, f, hz + 8, 3, 6, Col.DarkGray);
  L.put({ x: hx + 1, y: f + 1, z: hz + 8, sx: 3, sy: 6, sz: 1, color: Col.DarkGray });
  L.put({ x: hx + 1, y: f + 1, z: hz + 13, sx: 3, sy: 6, sz: 1, color: Col.DarkGray });
  L.fire(hx + 1, f + 1, hz + 10, 2, 1, 2);
  L.put({ x: hx + 1, y: f + 7, z: hz + 8, sx: 3, sy: 1, sz: 6, color: Col.ReddishBrown });
  L.put({ x: hx + 1, y: f + 8, z: hz + 9, sx: 1, sy: top - (f + 8), sz: 4, color: Col.DarkGray });
  L.plate(hx + 4, f, hz + 4, 3, 10, Col.Red); // rug
  L.put({ x: hx + 8, y: f, z: hz + 6, sx: 3, sy: B, sz: 8, color: Col.Blue }); // sofa
  L.put({ x: hx + 10, y: f + B, z: hz + 7, sx: 1, sy: B, sz: 6, color: Col.Blue });
  L.put({ x: hx + 8, y: f + B, z: hz + 6, sx: 3, sy: 2, sz: 1, color: Col.Navy });
  L.put({ x: hx + 8, y: f + B, z: hz + 13, sx: 3, sy: 2, sz: 1, color: Col.Navy });
  // dining table with four legs and two chairs
  const tx = hx + 6;
  const tz = hz + 17;
  for (const [lx, lz] of [[0, 0], [5, 0], [0, 3], [5, 3]]) L.put({ x: tx + lx, y: f, z: tz + lz, sx: 1, sy: B, sz: 1, color: Col.Brown });
  L.plate(tx, f + B, tz, 6, 4, Col.Brown);
  for (const [cz, bz] of [[tz - 3, tz - 3], [tz + 4, tz + 5]]) {
    L.put({ x: tx + 2, y: f, z: cz, sx: 2, sy: 2, sz: 2, color: Col.ReddishBrown });
    L.put({ x: tx + 2, y: f + 2, z: bz, sx: 2, sy: 4, sz: 1, color: Col.ReddishBrown });
  }
  // kitchen along the back wall
  L.put({ x: hx + 2, y: f, z: hz + 1, sx: 8, sy: 6, sz: 2, color: Col.White });
  L.put({ x: hx + 10, y: f, z: hz + 1, sx: 3, sy: 6, sz: 2, color: Col.Black });
  L.plate(hx + 2, f + 6, hz + 1, 11, 2, Col.LightGray);
  L.put({ x: hx + 15, y: f, z: hz + 1, sx: 3, sy: 15, sz: 3, color: Col.White }); // fridge

  // bedroom: bed, wardrobe, nightstand with a lamp, desk and chair
  const bx = ix + 6;
  L.put({ x: bx, y: f, z: hz + 1, sx: 6, sy: 9, sz: 1, color: Col.Brown }); // headboard
  L.put({ x: bx, y: f, z: hz + 2, sx: 6, sy: 2, sz: 9, color: Col.Brown });
  L.plate(bx, f + 2, hz + 2, 6, 9, Col.White);
  L.plate(bx, f + 3, hz + 2, 6, 2, Col.White);
  L.plate(bx, f + 3, hz + 5, 6, 6, seed === 1 ? Col.Blue : L.pick([Col.Blue, Col.Green, Col.Purple, Col.Orange]));
  L.put({ x: ix + 1, y: f, z: hz + 1, sx: 4, sy: 15, sz: 2, color: Col.ReddishBrown }); // wardrobe
  L.put({ x: bx - 2, y: f, z: hz + 4, sx: 2, sy: B, sz: 2, color: Col.ReddishBrown });
  L.put({ x: bx - 2, y: f + B, z: hz + 4, sx: 1, sy: 2, sz: 1, color: Col.Yellow, opacity: 0.7 });
  L.put({ x: bx - 1, y: f, z: hz + D - 3, sx: 6, sy: 4, sz: 2, color: Col.Brown }); // desk
  L.put({ x: bx + 1, y: f + 4, z: hz + D - 2, sx: 2, sy: B, sz: 1, color: Col.Black }); // computer
  L.put({ x: bx + 1, y: f, z: hz + D - 6, sx: 2, sy: 2, sz: 2, color: Col.DarkGray });
  L.put({ x: bx + 1, y: f, z: hz + D - 7, sx: 2, sy: 6, sz: 1, color: Col.DarkGray });

  // ---------------------------------------------------------------- front garden
  // stepping-slab path from the door to the gate
  for (let z = hz + D + 2, n = 0; z < 62; z += 4, n++) L.plate(-2, 1, z, 4, 3, n % 2 ? Col.LightGray : Col.DarkGray);
  L.reserve(-4, hz + D, 4, 72);
  // flower beds along the front wall
  for (const x0 of [hx + 1, hx + 20]) {
    L.plate(x0, 1, hz + D, 11, 2, Col.Brown);
    for (let k = 0; k < 5; k++) L.put({ x: x0 + 1 + k * 2, y: 2, z: hz + D + (k % 2), sx: 1, sy: 2, sz: 1, color: [Col.Red, Col.Yellow, Col.Pink, Col.White, Col.Purple][(k + (x0 > 0 ? 2 : 0)) % 5] });
  }
  // a bench by the path and a mailbox at the gate
  L.put({ x: 4, y: 1, z: 30, sx: 1, sy: 2, sz: 1, color: Col.DarkGray });
  L.put({ x: 4, y: 1, z: 35, sx: 1, sy: 2, sz: 1, color: Col.DarkGray });
  L.put({ x: 4, y: 3, z: 30, sx: 2, sy: 1, sz: 6, color: Col.Brown });
  L.put({ x: 5, y: 4, z: 30, sx: 1, sy: B, sz: 6, color: Col.Brown });
  L.put({ x: 6, y: 1, z: 61, sx: 1, sy: 9, sz: 1, color: Col.Black });
  L.put({ x: 5, y: 10, z: 60, sx: 3, sy: B, sz: 3, color: Col.Blue });
  L.reserve(2, 28, 9, 64);

  // spawn on the lawn beside the path
  L.spawn(8, 1, 44);
  L.reserve(4, 38, 20, 56);

  // driveway with a car (the Car preset: loose, ready for the vehicles stream)
  L.plate(24, 1, -44, 12, 32, Col.DarkGray);
  L.plate(24, 1, -12, 12, 32, Col.DarkGray);
  L.plate(24, 1, 20, 12, 32, Col.DarkGray);
  L.plate(24, 1, 52, 12, 12, Col.DarkGray);
  const car = presetById('car').template?.() ?? [];
  L.stamp(car, 27, 2, -38);
  L.reserve(22, -46, 38, 72);

  // ---------------------------------------------------------------- fence with gaps for the path and the driveway
  const fence = (x0: number, z0: number, len: number, axis: 'x' | 'z', gaps: [number, number][]) => {
    for (let p = 0; p < len; p += 12) {
      const at = (o: number) => (axis === 'x' ? { x: x0 + o, z: z0 } : { x: x0, z: z0 + o });
      const inGap = (a: number, b: number) => gaps.some(([g0, g1]) => a < g1 && b > g0);
      if (!inGap(p, p + 1)) L.put({ ...at(p), y: 1, sx: 1, sy: 6, sz: 1, color: Col.White });
      const r0 = p + 1;
      const r1 = Math.min(p + 12, len);
      if (r1 > r0 && !inGap(r0, r1)) {
        const a = at(r0);
        if (axis === 'x') L.put({ ...a, y: 3, sx: r1 - r0, sy: 2, sz: 1, color: Col.White });
        else L.put({ ...a, y: 3, sx: 1, sy: 2, sz: r1 - r0, color: Col.White });
      }
    }
  };
  fence(-72, 66, 144, 'x', [[60, 85], [94, 110]]); // front: gate at x -12..13, driveway x 22..38
  fence(-72, -72, 145, 'x', []);
  fence(-72, -71, 137, 'z', []);
  fence(72, -71, 137, 'z', []);

  // ---------------------------------------------------------------- back yard: pond and brick pile
  L.box(-52, 1, -66, 16, B, 1, Col.LightGray);
  L.box(-52, 1, -55, 16, B, 1, Col.LightGray);
  L.box(-52, 1, -65, 1, B, 10, Col.LightGray);
  L.box(-37, 1, -65, 1, B, 10, Col.LightGray);
  L.water(-51, 1, -65, 14, 2, 10, Col.Blue, 0.55, { undulo: 0.2 });
  L.reserve(-54, -68, -34, -53);

  // the brick pile: a pallet and loose stacks of bright bricks to build with
  L.plate(40, 1, -66, 22, 18, Col.Brown);
  const heights = new Map<string, number>();
  const sizes: [number, number][] = [[2, 4], [2, 2], [1, 4], [2, 3], [1, 2], [2, 6], [4, 4]];
  const colours = [Col.Red, Col.Yellow, Col.Blue, Col.Green, Col.White, Col.Orange, Col.Black, Col.Lime];
  for (let i = 0; i < 48; i++) {
    const [a, b] = L.pick(sizes);
    const turn = L.chance(0.5);
    const sx = turn ? b : a;
    const sz = turn ? a : b;
    const x = L.int(41, 60 - sx);
    const z = L.int(-65, -50 - sz);
    const sy = L.chance(0.25) ? 1 : B;
    let y = 2;
    for (let ix2 = x; ix2 < x + sx; ix2++) for (let iz = z; iz < z + sz; iz++) y = Math.max(y, heights.get(`${ix2},${iz}`) ?? 2);
    if (y > 14) continue;
    for (let ix2 = x; ix2 < x + sx; ix2++) for (let iz = z; iz < z + sz; iz++) heights.set(`${ix2},${iz}`, y + sy);
    L.put({ x, y, z, sx, sy, sz, color: L.pick(colours) });
  }
  L.reserve(38, -68, 64, -46);

  // ---------------------------------------------------------------- playground (west yard)
  // slide: stairs up the back (one plate per step), a railed platform on four posts, a slope chute
  const sx0 = -60;
  const sz0 = -10;
  for (let k = 1; k <= 12; k++) L.put({ x: sx0, y: 1, z: sz0 - 13 + k, sx: 4, sy: k, sz: 1, color: Col.Yellow });
  for (const [px, pz] of [[0, 0], [3, 0], [0, 3], [3, 3]]) L.put({ x: sx0 + px, y: 1, z: sz0 + pz, sx: 1, sy: 12, sz: 1, color: Col.Red });
  L.plate(sx0, 13, sz0, 4, 4, Col.Red);
  L.put({ x: sx0, y: 14, z: sz0, sx: 1, sy: B, sz: 4, color: Col.Yellow });
  L.put({ x: sx0 + 3, y: 14, z: sz0, sx: 1, sy: B, sz: 4, color: Col.Yellow });
  for (let i = 0; i < 4; i++) L.put({ type: 'slope', x: sx0 + 1, y: 13 - B * (i + 1), z: sz0 + 4 + 4 * i, sx: 2, sy: B, sz: 4, rot: 0, color: Col.Blue });
  L.put({ x: sx0 + 1, y: 1, z: sz0 + 8, sx: 2, sy: 6, sz: 1, color: Col.Red });
  L.reserve(sx0 - 3, sz0 - 14, sx0 + 7, sz0 + 22);

  // swings: an A-frame with a beam and two seats on walk-through chains
  const wx = -46;
  const wz = -14;
  for (const lx of [0, 13]) for (const lz of [0, 2]) L.put({ x: wx + lx, y: 1, z: wz + lz, sx: 1, sy: 18, sz: 1, color: Col.Blue });
  L.put({ x: wx, y: 19, z: wz, sx: 14, sy: 2, sz: 3, color: Col.Blue });
  for (const sxs of [wx + 3, wx + 8]) {
    L.put({ x: sxs, y: 6, z: wz + 1, sx: 1, sy: 13, sz: 1, color: Col.Black, solid: false });
    L.put({ x: sxs + 2, y: 6, z: wz + 1, sx: 1, sy: 13, sz: 1, color: Col.Black, solid: false });
    L.put({ x: sxs, y: 5, z: wz, sx: 3, sy: 1, sz: 3, color: Col.Red });
  }
  L.reserve(wx - 3, wz - 4, wx + 17, wz + 7);

  // seesaw: a pivot with a hinge on top and a long board with handles
  const ssx = -22;
  const ssz = -12;
  const hinge = [S.Smooth, S.Smooth, S.Hinge, S.Inlet, S.Smooth, S.Smooth] as const;
  L.put({ x: ssx, y: 1, z: ssz, sx: 2, sy: B, sz: 2, color: Col.DarkGray, surfaces: [...hinge] });
  L.put({ x: ssx - 7, y: 4, z: ssz, sx: 16, sy: 1, sz: 2, color: Col.Yellow });
  L.put({ x: ssx - 6, y: 5, z: ssz, sx: 1, sy: B, sz: 2, color: Col.Red });
  L.put({ x: ssx + 7, y: 5, z: ssz, sx: 1, sy: B, sz: 2, color: Col.Red });
  L.reserve(ssx - 9, ssz - 3, ssx + 11, ssz + 5);

  // sandbox: a wooden frame of sand with a bucket, a spade and a sandcastle
  const bx0 = -64;
  const bz0 = 10;
  L.put({ x: bx0, y: 1, z: bz0, sx: 14, sy: B, sz: 1, color: Col.ReddishBrown });
  L.put({ x: bx0, y: 1, z: bz0 + 13, sx: 14, sy: B, sz: 1, color: Col.ReddishBrown });
  L.put({ x: bx0, y: 1, z: bz0 + 1, sx: 1, sy: B, sz: 12, color: Col.ReddishBrown });
  L.put({ x: bx0 + 13, y: 1, z: bz0 + 1, sx: 1, sy: B, sz: 12, color: Col.ReddishBrown });
  L.put({ x: bx0 + 1, y: 1, z: bz0 + 1, sx: 12, sy: 2, sz: 12, color: Col.Tan });
  L.put({ x: bx0 + 3, y: 3, z: bz0 + 3, sx: 2, sy: B, sz: 2, color: Col.Yellow });
  L.put({ x: bx0 + 3, y: 3, z: bz0 + 7, sx: 1, sy: 1, sz: 3, color: Col.Red });
  L.put({ x: bx0 + 7, y: 3, z: bz0 + 7, sx: 4, sy: B, sz: 4, color: Col.Tan });
  L.put({ x: bx0 + 8, y: 6, z: bz0 + 8, sx: 2, sy: B, sz: 2, color: Col.Tan });
  for (const [cx, cz] of [[7, 7], [10, 7], [7, 10], [10, 10]]) L.put({ x: bx0 + cx, y: 6, z: bz0 + cz, sx: 1, sy: 2, sz: 1, color: Col.Tan });
  L.reserve(bx0 - 2, bz0 - 2, bx0 + 16, bz0 + 16);

  // climbing frame: 3 x 3 posts, bars at two levels, a deck on top
  const cx0 = -42;
  const cz0 = 14;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) L.put({ x: cx0 + 5 * i, y: 1, z: cz0 + 5 * j, sx: 1, sy: 15, sz: 1, color: Col.Blue });
  for (const ly of [6, 11])
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 2; j++) {
        L.put({ x: cx0 + 5 * j + 1, y: ly, z: cz0 + 5 * i, sx: 4, sy: 1, sz: 1, color: Col.Yellow });
        L.put({ x: cx0 + 5 * i, y: ly, z: cz0 + 5 * j + 1, sx: 1, sy: 1, sz: 4, color: Col.Yellow });
      }
  L.plate(cx0 + 5, 16, cz0 + 5, 6, 6, Col.Red);
  L.reserve(cx0 - 3, cz0 - 3, cx0 + 14, cz0 + 14);

  // ---------------------------------------------------------------- trees and bushes
  let trees = 0;
  for (let tries = 0; tries < 400 && trees < 14; tries++) {
    const x = L.int(-68, 64);
    const z = L.int(-68, 60);
    if (!L.isFree(x - 5, z - 5, x + 7, z + 7)) continue;
    L.tree(x, 1, z, L.chance(0.3) ? 0.8 : 1);
    L.reserve(x - 5, z - 5, x + 7, z + 7);
    trees++;
  }
  let bushes = 0;
  for (let tries = 0; tries < 300 && bushes < 10; tries++) {
    const x = L.int(-70, 66);
    const z = L.int(-70, 62);
    if (!L.isFree(x - 1, z - 1, x + 5, z + 5)) continue;
    L.bush(x, 1, z, L.pick([2, 4, 4]));
    L.reserve(x - 1, z - 1, x + 5, z + 5);
    bushes++;
  }
  // a row of pines outside the fence
  for (let x = -76; x < 76; x += 12) L.pine(x + L.int(0, 2), 1, -78 + L.int(0, 1));

  return L.done();
}
