/**
 * Sword Platforms: floating rock islands over a lava sea. A big central island, four islands
 * around it joined by plank bridges, four small corner islands reached by tightropes, and two
 * sky perches above the lowest corners (jump pads). Spawns on the four bridge islands; swords and
 * sabres only from pickups (the level allows no starting items).
 */
import { Col } from '../palette';
import { World } from '../world';
import { B, LevelBuilder } from './builder';

interface Isle {
  x: number;
  z: number;
  r: number;
  top: number;
}

export function swordPlatforms(seed = 1): World {
  const L = new LevelBuilder(seed);
  const grass = seed === 1 ? Col.Grass : L.pick([Col.Grass, Col.Green, Col.Tan, Col.LightGray]);
  const accent = seed === 1 ? Col.Purple : L.pick([Col.Purple, Col.Blue, Col.Red, Col.Navy]);

  // lava sea far below
  L.lava(-72, 0, -72, 144, 1, 144, { damage: 1000, undulo: 0.6, glow: 1 }, { locked: true }); // the floor: locked like a baseplate

  /** A floating island: a corner-cut slab whose top is at `top`, tapering rock layers below. */
  const island = (s: Isle) => {
    const { x, z, r, top } = s;
    let rr = r;
    let y = top;
    const layers = [
      { sy: B, c: grass },
      { sy: B, c: Col.Brown },
      { sy: 6, c: Col.DarkGray },
      { sy: 6, c: Col.ReddishBrown },
      { sy: 9, c: Col.DarkGray },
    ];
    for (const [k, ly] of layers.entries()) {
      if (rr < 1) break;
      y -= ly.sy;
      const c = Math.max(0, Math.round(rr / 3));
      if (c > 0 && rr * 2 - 2 * c > 0) {
        L.put({ x: x - rr, y, z: z - rr + c, sx: rr * 2, sy: ly.sy, sz: rr * 2 - 2 * c, color: ly.c });
        L.put({ x: x - rr + c, y, z: z - rr, sx: rr * 2 - 2 * c, sy: ly.sy, sz: c, color: ly.c });
        L.put({ x: x - rr + c, y, z: z + rr - c, sx: rr * 2 - 2 * c, sy: ly.sy, sz: c, color: ly.c });
      } else L.put({ x: x - rr, y, z: z - rr, sx: rr * 2, sy: ly.sy, sz: rr * 2, color: ly.c });
      rr = k === 0 ? rr - 1 : Math.floor(rr * 0.65);
    }
  };

  const center: Isle = { x: 0, z: 0, r: 14, top: 60 };
  const card: Isle[] = [
    { x: 44, z: 0, r: 9, top: 54 },
    { x: -44, z: 0, r: 9, top: 63 },
    { x: 0, z: 44, r: 9, top: 57 },
    { x: 0, z: -44, r: 9, top: 57 },
  ];
  const diag: Isle[] = [
    { x: 34, z: 34, r: 6, top: 66 },
    { x: 34, z: -34, r: 6, top: 48 },
    { x: -34, z: 34, r: 6, top: 69 },
    { x: -34, z: -34, r: 6, top: 51 },
  ];
  for (const s of [center, ...card, ...diag]) island(s);

  /** Distance from a point along an axis until the island top layer (y top-1) ends. */
  const edge = (x: number, z: number, dx: number, dz: number, top: number) => {
    let k = 0;
    while (L.w.brickAt(x + dx * k, top - 1, z + dz * k) && k < 64) k++;
    return k;
  };
  const lerpTop = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);

  // plank bridges between the centre and each side island (one plank per stud, stepped heights)
  for (const s of card) {
    const dx = Math.sign(s.x);
    const dz = Math.sign(s.z);
    const k0 = edge(0, 0, dx, dz, center.top); // first empty cell from the centre
    let k1 = k0; // first cell of the side island along the axis
    while (!L.w.brickAt(dx * k1, s.top - 1, dz * k1) && k1 < 80) k1++;
    const len = k1 - k0;
    for (let i = 0; i < len; i++) {
      const p = (dx || dz) * (k0 + i);
      const t = lerpTop(center.top, s.top, (i + 0.5) / len);
      const col = i % 2 ? Col.Brown : Col.ReddishBrown;
      if (dx) L.put({ x: p, y: t - 1, z: -2, sx: 1, sy: 1, sz: 4, color: col });
      else L.put({ x: -2, y: t - 1, z: p, sx: 4, sy: 1, sz: 1, color: col });
      if (i % 5 === 2) {
        for (const side of [-3, 2]) {
          if (dx) L.put({ x: p, y: t - 1, z: side, sx: 1, sy: 6, sz: 1, color: Col.Brown });
          else L.put({ x: side, y: t - 1, z: p, sx: 1, sy: 6, sz: 1, color: Col.Brown });
        }
      }
    }
  }

  /** A one-stud tightrope of `len` cells from (x, z) along (dx, dz), rising from top a to b; equal-height runs merge. */
  const rope = (x: number, z: number, dx: number, dz: number, len: number, a: number, b: number) => {
    let i = 0;
    while (i < len) {
      const t = lerpTop(a, b, (i + 0.5) / len);
      let j = i + 1;
      while (j < len && lerpTop(a, b, (j + 0.5) / len) === t) j++;
      const p0 = Math.min(i * (dx + dz), (j - 1) * (dx + dz));
      if (dx) L.put({ x: x + p0, y: t - 1, z, sx: j - i, sy: 1, sz: 1, color: Col.Tan });
      else L.put({ x, y: t - 1, z: z + p0, sx: 1, sy: 1, sz: j - i, color: Col.Tan });
      i = j;
    }
  };

  // tightropes (one stud wide) from each side island to its two neighbouring corner islands
  for (const d of diag) {
    for (const s of card) {
      if (Math.sign(s.x) && Math.sign(s.x) !== Math.sign(d.x)) continue;
      if (Math.sign(s.z) && Math.sign(s.z) !== Math.sign(d.z)) continue;
      if (s.x !== 0) {
        // side island east/west: rope runs along z at x between both islands' x ranges
        const rx = Math.round((Math.max(s.x - s.r, d.x - d.r) + Math.min(s.x + s.r, d.x + d.r)) / 2) + (s.x > 0 ? -1 : 0);
        const dz = Math.sign(d.z);
        const z0 = s.z + dz * edge(rx, s.z, 0, dz, s.top);
        const z1 = d.z - dz * edge(rx, d.z, 0, -dz, d.top);
        rope(rx, z0, 0, dz, Math.abs(z1 - z0) + 1, s.top, d.top);
      } else {
        const rz = Math.round((Math.max(s.z - s.r, d.z - d.r) + Math.min(s.z + s.r, d.z + d.r)) / 2) + (s.z > 0 ? -1 : 0);
        const dx = Math.sign(d.x);
        const x0 = s.x + dx * edge(s.x, rz, dx, 0, s.top);
        const x1 = d.x - dx * edge(d.x, rz, -dx, 0, d.top);
        rope(x0, rz, dx, 0, Math.abs(x1 - x0) + 1, s.top, d.top);
      }
    }
  }

  // centre: a raised dais with a health pad, four lamp posts, swords
  const ct = center.top;
  L.put({ x: -5, y: ct, z: -5, sx: 10, sy: 1, sz: 10, color: accent });
  L.put({ x: -4, y: ct + 1, z: -4, sx: 8, sy: 1, sz: 8, color: Col.White });
  L.healpad(-2, ct + 2, -2, 40, 15);
  for (const [lx, lz] of [[-9, -9], [8, -9], [-9, 8], [8, 8]]) {
    L.put({ x: lx, y: ct, z: lz, sx: 1, sy: 12, sz: 1, color: Col.Black });
    L.put({ x: lx, y: ct + 12, z: lz, sx: 1, sy: 2, sz: 1, color: Col.DarkGray });
    L.fire(lx, ct + 14, lz, 1, 2, 1);
  }
  L.pickup(-8, ct, -1, 'tool-sword', 10);
  L.pickup(6, ct, -1, 'tool-sword', 10);

  // side islands: a spawn, a sword, a banner post
  for (const s of card) {
    L.spawn(s.x - 3, s.top, s.z - 3);
    const px = s.x !== 0 ? s.x - Math.sign(s.x) * 6 : s.x + 4;
    const pz = s.z !== 0 ? s.z - Math.sign(s.z) * 6 : s.z + 4;
    L.pickup(px - 1, s.top, pz - 1, 'tool-sword', 12);
    const bx = s.x !== 0 ? s.x + Math.sign(s.x) * 6 : s.x - 6;
    const bz = s.z !== 0 ? s.z + Math.sign(s.z) * 6 : s.z - 6;
    L.put({ x: bx, y: s.top, z: bz, sx: 1, sy: 18, sz: 1, color: Col.Black });
    L.put({ x: bx + 1, y: s.top + 12, z: bz, sx: 4, sy: 6, sz: 1, color: accent });
  }

  // corner islands: a better blade each
  const blades = ['tool-beam-saber', 'tool-cutlass', 'tool-double-beam-saber', 'tool-sword'];
  diag.forEach((d, i) => L.pickup(d.x - 1, d.top, d.z - 1, blades[i], 20));

  // sky perches above the two lowest corners, reached by a jump pad beside the pickup
  for (const d of [diag[1], diag[3]]) {
    const jx = d.x + (d.x > 0 ? -5 : 1);
    L.jumppad(jx, d.top, d.z - 2, 95);
    const perch: Isle = { x: d.x + (d.x > 0 ? -12 : 12), z: d.z, r: 4, top: d.top + 30 };
    island(perch);
    L.healpad(perch.x - 2, perch.top, perch.z - 2, 25, 20);
  }

  return L.done();
}
