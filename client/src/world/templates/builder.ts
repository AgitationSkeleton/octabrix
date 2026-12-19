/**
 * Shared helpers for the procedural level templates: a seeded random source, value noise, a brick
 * builder that never overlaps bricks (the World requires that), special-brick shortcuts and a
 * greedy rectangle merge for height maps (fewer, bigger bricks).
 *
 * Grid units as everywhere: X and Z in studs, Y in plates (3 plates = 1 brick). The ground plate
 * sits at y 0, so the walkable ground is y 1.
 */
import { BRICK_PLATES, BrickData, MAX_FOOTPRINT, MAX_PLATES, Surface, Surfaces, defaultSurfaces } from '../brick';
import { Col } from '../palette';
import { defaultProps, type SpecialKind, type SpecialProps, type Team } from '../specials';
import { World, brickBox } from '../world';

export const B = BRICK_PLATES;

/** Small fast seeded generator (mulberry32). Same seed, same sequence. */
export function rng(seed: number): () => number {
  let a = (seed >>> 0) + 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D value noise in 0..1 on an integer lattice. */
export function valueNoise(seed: number): (x: number, z: number) => number {
  const hash = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x, z) => {
    const i = Math.floor(x);
    const j = Math.floor(z);
    const fx = s(x - i);
    const fz = s(z - j);
    const a = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * fx;
    const b = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * fx;
    return a + (b - a) * fz;
  };
}

/** Fractal noise (octaves of value noise), 0..1. */
export function fbm(seed: number, octaves = 3): (x: number, z: number) => number {
  const layers = Array.from({ length: octaves }, (_, k) => valueNoise(seed * 31 + k * 7919));
  return (x, z) => {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let f = 1;
    for (const n of layers) {
      sum += n(x * f, z * f) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  };
}

export const S = Surface;
export const allSmooth = (): Surfaces => [S.Smooth, S.Smooth, S.Smooth, S.Smooth, S.Smooth, S.Smooth];
export const flatTop = (): Surfaces => [S.Smooth, S.Smooth, S.Smooth, S.Inlet, S.Smooth, S.Smooth];

export type Spec = Partial<BrickData> & Pick<BrickData, 'x' | 'y' | 'z' | 'sx' | 'sy' | 'sz' | 'color'>;

/** A rectangle of grid cells from mergeCells. */
export interface CellRect<K> {
  i: number;
  j: number;
  ni: number;
  nj: number;
  key: K;
}

/**
 * Greedy merge of an nx by nz grid into rectangles of equal key (null = skip), at most maxI by maxJ
 * cells each. Deterministic: scans rows, grows along i then j.
 */
export function mergeCells<K extends string | number>(nx: number, nz: number, key: (i: number, j: number) => K | null, maxI: number, maxJ = maxI): CellRect<K>[] {
  const keys: (K | null)[] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) keys.push(key(i, j));
  const used = new Uint8Array(nx * nz);
  const out: CellRect<K>[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const k = keys[j * nx + i];
      if (k === null || used[j * nx + i]) continue;
      let ni = 1;
      while (i + ni < nx && ni < maxI && !used[j * nx + i + ni] && keys[j * nx + i + ni] === k) ni++;
      let nj = 1;
      grow: while (j + nj < nz && nj < maxJ) {
        for (let d = 0; d < ni; d++) if (used[(j + nj) * nx + i + d] || keys[(j + nj) * nx + i + d] !== k) break grow;
        nj++;
      }
      for (let b = 0; b < nj; b++) for (let a = 0; a < ni; a++) used[(j + b) * nx + i + a] = 1;
      out.push({ i, j, ni, nj, key: k });
    }
  return out;
}

/**
 * Height-map columns only need to reach down as far as their lowest neighbour: below that they
 * are hidden by the neighbours. Bottoms (same units as `hs`, per cell) for a hollow-inside terrain
 * that looks solid from inside the map (the outward faces of the map's border are not filled in).
 * The world stores one entry per occupied grid cell, so this keeps big terrains cheap.
 */
export function skinBottoms(hs: number[], nx: number, nz: number, margin = 3): number[] {
  const out: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const h = hs[j * nx + i];
      let m = h;
      if (i > 0) m = Math.min(m, hs[j * nx + i - 1]);
      if (i < nx - 1) m = Math.min(m, hs[j * nx + i + 1]);
      if (j > 0) m = Math.min(m, hs[(j - 1) * nx + i]);
      if (j < nz - 1) m = Math.min(m, hs[(j + 1) * nx + i]);
      out.push(Math.max(0, Math.min(h - margin, m - margin)));
    }
  return out;
}

/** Stats of the last finished build (tests check that strict puts were never refused). */
export const lastBuildStats = { rejected: 0, bricks: 0, rejects: [] as string[] };

export class LevelBuilder {
  readonly w = new World();
  readonly r: () => number;
  /** Bricks refused because they would overlap an existing brick (a template bug if > 0 for strict puts). */
  rejected = 0;
  /** The first few refused specs (debugging). */
  readonly rejects: Spec[] = [];
  /** Footprints kept free of decoration (trees, scatter): [x0, z0, x1, z1) in studs. */
  readonly keepOut: [number, number, number, number][] = [];

  constructor(readonly seed: number) {
    this.r = rng(seed);
  }

  rand(a = 0, b = 1) {
    return a + (b - a) * this.r();
  }
  int(a: number, b: number) {
    return Math.floor(this.rand(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.r() * xs.length)];
  }
  chance(p: number) {
    return this.r() < p;
  }

  /** Mark an area so decoration (trees, scatter) leaves it alone. */
  reserve(x0: number, z0: number, x1: number, z1: number) {
    this.keepOut.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]);
  }
  isFree(x0: number, z0: number, x1: number, z1: number) {
    return !this.keepOut.some(([a, b, c, d]) => x0 < c && x1 > a && z0 < d && z1 > b);
  }

  private data(s: Spec): BrickData {
    const type = s.type ?? (s.sy === 1 ? 'plate' : 'brick');
    return {
      rot: 0,
      opacity: 1,
      locked: false,
      ...s,
      type,
      surfaces: s.surfaces ? ([...s.surfaces] as Surfaces) : defaultSurfaces(),
    };
  }

  /** Add one brick if its cells are free; counts a rejection otherwise. */
  put(s: Spec): BrickData | null {
    const d = this.data(s);
    if (d.sx < 1 || d.sy < 1 || d.sz < 1) return null;
    if (!this.w.fits(brickBox(d))) {
      this.rejected++;
      if (this.rejects.length < 20) this.rejects.push(s);
      return null;
    }
    this.w.add(d);
    return d;
  }

  /** Add one brick if its cells are free, silently skipping otherwise (decoration). */
  tryPut(s: Spec): boolean {
    const d = this.data(s);
    if (d.sx < 1 || d.sy < 1 || d.sz < 1 || !this.w.fits(brickBox(d))) return false;
    this.w.add(d);
    return true;
  }

  /** A box of any size, cut into bricks the format allows (64 x 96 x 64). Box shapes only. */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, extra: Partial<BrickData> = {}, strict = true) {
    for (let px = 0; px < sx; px += MAX_FOOTPRINT)
      for (let pz = 0; pz < sz; pz += MAX_FOOTPRINT)
        for (let py = 0; py < sy; py += MAX_PLATES) {
          const s: Spec = { ...extra, x: x + px, y: y + py, z: z + pz, sx: Math.min(MAX_FOOTPRINT, sx - px), sy: Math.min(MAX_PLATES, sy - py), sz: Math.min(MAX_FOOTPRINT, sz - pz), color };
          if (strict) this.put(s);
          else this.tryPut(s);
        }
  }

  plate(x: number, y: number, z: number, sx: number, sz: number, color: number, extra: Partial<BrickData> = {}) {
    this.box(x, y, z, sx, 1, sz, color, extra);
  }

  /** Locked ground plates in square tiles covering [x0, x0+sx) x [z0, z0+sz) at y 0. */
  ground(x0: number, z0: number, sx: number, sz: number, color: number, tile = 32) {
    for (let x = x0; x < x0 + sx; x += tile)
      for (let z = z0; z < z0 + sz; z += tile)
        this.put({ x, y: 0, z, sx: Math.min(tile, x0 + sx - x), sy: 1, sz: Math.min(tile, z0 + sz - z), color, locked: true });
  }

  // ---------------------------------------------------------------- special bricks

  private special(kind: SpecialKind, props: SpecialProps, s: Spec) {
    return this.put({ ...s, kind, props: { ...defaultProps(kind), ...props } });
  }

  /** 6 x 6 spawn point, one brick tall; its top is at y + 3. */
  spawn(x: number, y: number, z: number, team: Team = 'neutral') {
    return this.special('spawn', { team }, { x, y, z, sx: 6, sy: B, sz: 6, color: Col.LightGray, surfaces: [S.Weld, S.Weld, S.Smooth, S.Weld, S.Weld, S.Weld] });
  }

  /** 4 x 4 flag stand, two plates tall (Capture the Flag); its top is at y + 2. */
  flagstand(x: number, y: number, z: number, team: 'red' | 'blue' | 'green' | 'yellow', flagColor = 'team') {
    return this.special('flagstand', { team, flagColor }, { x, y, z, sx: 4, sy: 2, sz: 4, color: Col.DarkGray, surfaces: allSmooth() });
  }

  lava(x: number, y: number, z: number, sx: number, sy: number, sz: number, props: SpecialProps = {}, extra: Partial<BrickData> = {}) {
    for (let px = 0; px < sx; px += MAX_FOOTPRINT)
      for (let pz = 0; pz < sz; pz += MAX_FOOTPRINT)
        this.special('lava', props, { ...extra, x: x + px, y, z: z + pz, sx: Math.min(MAX_FOOTPRINT, sx - px), sy, sz: Math.min(MAX_FOOTPRINT, sz - pz), color: Col.Orange, surfaces: allSmooth() });
  }

  /** Fill the free cells of an area with lava (around whatever already stands in it), merged into few bricks. */
  lavaPool(x0: number, y: number, z0: number, sx: number, sy: number, sz: number, props: SpecialProps = {}) {
    const rects = mergeCells(sx, sz, (i, j) => (this.w.fits({ x: x0 + i, y, z: z0 + j, fx: 1, fy: sy, fz: 1 }) ? 1 : null), MAX_FOOTPRINT);
    for (const r of rects) this.lava(x0 + r.i, y, z0 + r.j, r.ni, sy, r.nj, props);
  }

  /** Harmless glowing "fire" (lava with no damage) for torches, fireplaces and campfires. */
  fire(x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    this.lava(x, y, z, sx, sy, sz, { damage: 0, undulo: 0.3, glow: 1 });
  }

  water(x: number, y: number, z: number, sx: number, sy: number, sz: number, color = Col.Blue, opacity = 0.5, props: SpecialProps = {}) {
    for (let px = 0; px < sx; px += MAX_FOOTPRINT)
      for (let pz = 0; pz < sz; pz += MAX_FOOTPRINT)
        this.special('water', props, { x: x + px, y, z: z + pz, sx: Math.min(MAX_FOOTPRINT, sx - px), sy, sz: Math.min(MAX_FOOTPRINT, sz - pz), color, opacity, solid: false, surfaces: allSmooth() });
  }

  /** 2 x 2 item pickup plate (sits on the floor at y). */
  pickup(x: number, y: number, z: number, item: string, respawn = 15) {
    return this.special('pickup', { item, respawn }, { x, y, z, sx: 2, sy: 1, sz: 2, color: Col.LightGray, surfaces: flatTop() });
  }

  /** 4 x 4 walk-through teleporter plate; put it on a floor (y = floor top). */
  teleporter(x: number, y: number, z: number, role: 'entrance' | 'exit' | 'both', channel: number, show = true) {
    return this.special('teleporter', { role, channel, show }, { x, y, z, sx: 4, sy: 1, sz: 4, color: Col.Navy, opacity: 0.6, solid: false, surfaces: flatTop() });
  }

  jumppad(x: number, y: number, z: number, force = 110) {
    return this.special('jumppad', { force }, { x, y, z, sx: 4, sy: 1, sz: 4, color: Col.Yellow, surfaces: flatTop() });
  }

  healpad(x: number, y: number, z: number, heal = 50, cooldown = 10) {
    return this.special('healpad', { heal, cooldown }, { x, y, z, sx: 4, sy: 1, sz: 4, color: Col.White, surfaces: flatTop() });
  }

  /** Place a group of bricks (minimum corner at the origin, e.g. a vehicle preset) at an offset. */
  stamp(bricks: BrickData[], dx: number, dy: number, dz: number) {
    for (const b of bricks) this.put({ ...b, x: b.x + dx, y: b.y + dy, z: b.z + dz, props: b.props ? { ...b.props } : undefined });
  }

  // ---------------------------------------------------------------- common pieces

  /**
   * A straight wall one stud thick in running bond (bricks of `len` studs, every other course
   * shifted by half), with openings. `axis` x: runs from (x, z) along +X; z: along +Z.
   * Openings are [from, to) along the wall and [rowFrom, rowTo] courses; `glass` fills it with a
   * pane instead of leaving a gap.
   */
  wall(
    x: number,
    y: number,
    z: number,
    length: number,
    axis: 'x' | 'z',
    rows: number,
    color: number | (() => number),
    openings: { from: number; to: number; rowFrom: number; rowTo: number; glass?: boolean }[] = [],
    len = 4,
    thick = 1,
  ) {
    const col = typeof color === 'function' ? color : () => color;
    for (let row = 0; row < rows; row++) {
      const yy = y + row * B;
      const cuts = new Set<number>([0, length]);
      for (let p = row % 2 === 0 ? len : len / 2; p < length; p += len) cuts.add(Math.round(p));
      const here = openings.filter((o) => row >= o.rowFrom && row <= o.rowTo);
      for (const o of here) {
        cuts.add(Math.max(0, Math.min(length, o.from)));
        cuts.add(Math.max(0, Math.min(length, o.to)));
      }
      const pts = [...cuts].sort((a, b) => a - b);
      const glassDone = new Set<object>();
      for (let k = 0; k + 1 < pts.length; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        if (b <= a) continue;
        const o = here.find((op) => a >= op.from && b <= op.to);
        if (o) {
          if (!o.glass || glassDone.has(o)) continue;
          glassDone.add(o);
          const ga = Math.max(0, o.from);
          const gb = Math.min(length, o.to);
          if (axis === 'x') this.put({ x: x + ga, y: yy, z, sx: gb - ga, sy: B, sz: thick, color: Col.GlassBlue, opacity: 0.45 });
          else this.put({ x, y: yy, z: z + ga, sx: thick, sy: B, sz: gb - ga, color: Col.GlassBlue, opacity: 0.45 });
          continue;
        }
        if (axis === 'x') this.put({ x: x + a, y: yy, z, sx: b - a, sy: B, sz: thick, color: col() });
        else this.put({ x, y: yy, z: z + a, sx: thick, sy: B, sz: b - a, color: col() });
      }
    }
  }

  /** A broadleaf tree: trunk and three layers of foliage, about 8 bricks. Base at y. */
  tree(x: number, y: number, z: number, scale = 1) {
    const trunkH = Math.round((9 + this.int(0, 6)) * scale);
    const leaf = this.pick([Col.Green, Col.Green, Col.Grass, Col.Lime]);
    const leaf2 = leaf === Col.Green ? Col.Grass : Col.Green;
    this.tryPut({ x, y, z, sx: 2, sy: trunkH, sz: 2, color: this.pick([Col.Brown, Col.ReddishBrown]) });
    const t = y + trunkH;
    const big = scale >= 1 ? 4 : 3;
    // canopy centred on the trunk (x+1, z+1): a wide layer, a cross-shaped layer, a smaller cap
    const c = big - 1;
    this.tryPut({ x: x - c, y: t, z: z - c, sx: big * 2, sy: B, sz: big * 2, color: leaf });
    this.tryPut({ x: x - c - 1, y: t + B, z: z - c + 1, sx: big * 2 + 2, sy: B, sz: big * 2 - 2, color: leaf });
    this.tryPut({ x: x - c + 1, y: t + B, z: z - c - 1, sx: big * 2 - 2, sy: B, sz: 2, color: leaf2 });
    this.tryPut({ x: x - c + 1, y: t + B, z: z + c + 1, sx: big * 2 - 2, sy: B, sz: 2, color: leaf2 });
    this.tryPut({ x: x - c + 1, y: t + 2 * B, z: z - c + 1, sx: big * 2 - 2, sy: B, sz: big * 2 - 2, color: leaf });
    this.tryPut({ x: x, y: t + 3 * B, z: z, sx: 2, sy: 2, sz: 2, color: leaf2 });
  }

  /** A conifer: trunk and a stepped cone of shrinking layers. */
  pine(x: number, y: number, z: number) {
    this.tryPut({ x, y, z, sx: 2, sy: 6, sz: 2, color: Col.ReddishBrown });
    let yy = y + 6;
    for (const r of [5, 4, 3, 2, 1]) {
      this.tryPut({ x: x + 1 - r, y: yy, z: z + 1 - r, sx: r * 2, sy: B, sz: r * 2, color: Col.Green });
      yy += B;
    }
  }

  /** A round bush (ball brick). */
  bush(x: number, y: number, z: number, d = 4) {
    this.tryPut({ type: 'ball', x, y, z, sx: d, sy: d * 2.5, sz: d, color: this.pick([Col.Green, Col.Grass]) });
  }

  /**
   * A palm tree: a leaning trunk of 2x2 bricks stepping one stud every two courses, fronds of long
   * plates in eight directions drooping at the tips, and coconuts.
   */
  palm(x: number, y: number, z: number, lean: 0 | 1 | 2 | 3) {
    const [dx, dz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][lean];
    let cx = x;
    let cz = z;
    let yy = y;
    const n = 6 + this.int(0, 3);
    for (let i = 0; i < n; i++) {
      this.tryPut({ x: cx, y: yy, z: cz, sx: 2, sy: B, sz: 2, color: i % 2 ? Col.Brown : Col.ReddishBrown });
      yy += B;
      if (i % 2 === 1 && i < n - 1) {
        cx += dx;
        cz += dz;
      }
    }
    // crown
    this.tryPut({ x: cx - 1, y: yy, z: cz - 1, sx: 4, sy: 1, sz: 4, color: Col.Green });
    const leaf = Col.Green;
    const tip = Col.Lime;
    // straight fronds
    this.tryPut({ x: cx + 3, y: yy, z: cz, sx: 4, sy: 1, sz: 2, color: leaf });
    this.tryPut({ x: cx - 5, y: yy, z: cz, sx: 4, sy: 1, sz: 2, color: leaf });
    this.tryPut({ x: cx, y: yy, z: cz + 3, sx: 2, sy: 1, sz: 4, color: leaf });
    this.tryPut({ x: cx, y: yy, z: cz - 5, sx: 2, sy: 1, sz: 4, color: leaf });
    this.tryPut({ x: cx + 7, y: yy - 1, z: cz, sx: 3, sy: 1, sz: 2, color: tip });
    this.tryPut({ x: cx - 8, y: yy - 1, z: cz, sx: 3, sy: 1, sz: 2, color: tip });
    this.tryPut({ x: cx, y: yy - 1, z: cz + 7, sx: 2, sy: 1, sz: 3, color: tip });
    this.tryPut({ x: cx, y: yy - 1, z: cz - 8, sx: 2, sy: 1, sz: 3, color: tip });
    // diagonal fronds as staggered squares
    for (const [ex, ez] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ox = ex > 0 ? cx + 3 : cx - 3;
      const oz = ez > 0 ? cz + 3 : cz - 3;
      this.tryPut({ x: ox, y: yy, z: oz, sx: 2, sy: 1, sz: 2, color: leaf });
      this.tryPut({ x: ox + ex * 2, y: yy - 1, z: oz + ez * 2, sx: 2, sy: 1, sz: 2, color: tip });
    }
    // coconuts under the crown
    this.tryPut({ type: 'ball', x: cx - 1, y: yy - 5, z: cz + 2, sx: 2, sy: 5, sz: 2, color: Col.Brown });
    this.tryPut({ type: 'ball', x: cx + 2, y: yy - 5, z: cz - 1, sx: 2, sy: 5, sz: 2, color: Col.ReddishBrown });
  }

  done(): World {
    lastBuildStats.rejected = this.rejected;
    lastBuildStats.rejects = this.rejects.map((s) => `${s.type ?? ''}${s.kind ?? ''} ${s.x},${s.y},${s.z} ${s.sx}x${s.sy}x${s.sz}`);
    lastBuildStats.bricks = this.w.bricks.size;
    return this.w;
  }
}
