import { Brick, BrickData, PLATE_HEIGHT, cloneBrickData, fineSize, footprint, isOpaque } from './brick';
import type { ScriptNode } from './scriptTree';
import { PaletteEntry, DEFAULT_PALETTE } from './palette';
import { GameSettings, validateSettings } from '../net/settings';

export const CHUNK = 16; // studs

/** Pack a grid cell (studs, plates, studs) into one safe integer key. */
export function cellKey(x: number, y: number, z: number): number {
  return ((x + 2048) * 4096 + (y + 2048)) * 4096 + (z + 2048);
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export interface Box {
  x: number;
  y: number;
  z: number;
  fx: number;
  fy: number;
  fz: number;
}

export function brickBox(b: Pick<Brick, 'x' | 'y' | 'z' | 'sx' | 'sy' | 'sz' | 'rot' | 'tilt'>): Box {
  const [fx, fy, fz] = footprint(b);
  return { x: b.x, y: b.y, z: b.z, fx, fy, fz };
}

/** A box in fine units (0.2 world units on every axis), half-open: [x0, x1) x [y0, y1) x [z0, z1). */
export interface FineBox {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

/** A grid box (studs, plates, studs; may be fractional) in fine units. */
export function fineOf(box: Box): FineBox {
  const x0 = Math.round(box.x * 5);
  const y0 = Math.round(box.y * 2);
  const z0 = Math.round(box.z * 5);
  return { x0, y0, z0, x1: x0 + Math.round(box.fx * 5), y1: y0 + Math.round(box.fy * 2), z1: z0 + Math.round(box.fz * 5) };
}

/** A brick's exact box in fine units. */
export function fineBox(b: Pick<Brick, 'x' | 'y' | 'z' | 'sx' | 'sy' | 'sz' | 'rot' | 'tilt'>): FineBox {
  const [fx, fy, fz] = fineSize(b);
  const x0 = Math.round(b.x * 5);
  const y0 = Math.round(b.y * 2);
  const z0 = Math.round(b.z * 5);
  return { x0, y0, z0, x1: x0 + fx, y1: y0 + fy, z1: z0 + fz };
}

/** True if two fine boxes share volume (touching faces do not count). */
export function fineOverlap(a: FineBox, b: FineBox): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1 && a.z0 < b.z1 && b.z0 < a.z1;
}

/** World-unit bounds [x0, y0, z0, x1, y1, z1] of a fine box. */
export function fineToWorld(f: FineBox): [number, number, number, number, number, number] {
  return [f.x0 * 0.2, f.y0 * 0.2, f.z0 * 0.2, f.x1 * 0.2, f.y1 * 0.2, f.z1 * 0.2];
}

/** Which hotbar items (building tool ids and weapon accessory ids) play mode allows; null = all. */
export interface ItemRules {
  allowed: string[] | null;
}

export function isAllowed(rules: ItemRules, id: string): boolean {
  return rules.allowed === null || rules.allowed.includes(id);
}

/** Level-wide NPC settings, saved with the level (EXT1 "NPCS"). */
export interface NpcLevelSettings {
  noTarget: boolean;
}

/**
 * The brick world. Bricks never overlap. Occupancy (docs/research/fine-grid.md) keeps the coarse
 * cells (1 stud x 1 plate x 1 stud): a cell fully inside one brick maps to it in `cells`; a cell a
 * brick covers only in part lists that brick (and any others there) in `partial`, and the exact
 * extents come from each brick's fine box. Levels on whole studs and plates have no partial cells.
 * The same class runs on the main thread (editing, picking) and in the mesh worker (meshing),
 * kept in step by applying the same insert/remove calls in the same order.
 */
export class World {
  bricks = new Map<number, Brick>();
  /** The level's own game settings (net/settings.ts; saved in the level, a room host can override them). */
  settings: GameSettings = validateSettings(null);
  /** The level's item rules: a view of settings.allowedItems. */
  get rules(): ItemRules {
    return { allowed: this.settings.allowedItems ? [...this.settings.allowedItems] : null };
  }
  set rules(r: ItemRules) {
    this.settings.allowedItems = r.allowed ? [...r.allowed] : null;
  }
  /** The level's scripts and other instances (world/scriptTree.ts); [] for a level without. */
  tree: ScriptNode[] = [];
  /** Level-wide NPC settings (Edit menu): noTarget = no NPC targets players. */
  npcSettings: NpcLevelSettings = { noTarget: false };
  palette: PaletteEntry[] = DEFAULT_PALETTE.map((p) => ({ name: p.name, rgb: [...p.rgb] as [number, number, number] }));
  /** Bricks with a special kind, by id (small: pads, spawns, lava...). */
  readonly specials = new Map<number, Brick>();
  /** Bumped whenever a special brick is added or removed (renderers re-sync on change). */
  specialsVersion = 0;
  private cells = new Map<number, number>();
  /** Coarse cells covered in part, with every brick that reaches into them. */
  private partial = new Map<number, number[]>();
  /** Each brick's exact box (fine units). */
  private fboxes = new Map<number, FineBox>();
  private chunkBricks = new Map<string, Set<number>>();
  /**
   * Per one-stud column (x, z): the lowest and highest coarse cell any brick has reached into, packed
   * ((lo + 2048) * 4096 + hi + 2048). Only grows (until clear()), so it is always a safe bound: figure
   * collision skips the air above the floor without a lookup per cell (solidBoxHit).
   */
  private cols = new Map<number, number>();
  nextId = 1;

  /** Add a brick with a fresh id. Caller checks fits() first. */
  add(data: BrickData): Brick {
    const b: Brick = { ...cloneBrickData(data), id: this.nextId++ };
    this.insert(b);
    return b;
  }

  /** Add a brick that already has an id (undo, worker mirror, loading). */
  insert(b: Brick) {
    this.bricks.set(b.id, b);
    if (b.id >= this.nextId) this.nextId = b.id + 1;
    const fb = fineBox(b);
    this.fboxes.set(b.id, fb);
    const cy0 = Math.floor(fb.y0 / 2);
    const cy1 = Math.floor((fb.y1 - 1) / 2);
    for (let x = Math.floor(fb.x0 / 5); x <= Math.floor((fb.x1 - 1) / 5); x++)
      for (let z = Math.floor(fb.z0 / 5); z <= Math.floor((fb.z1 - 1) / 5); z++) {
        const ck = (x + 2048) * 4096 + (z + 2048);
        const c = this.cols.get(ck);
        if (c === undefined) this.cols.set(ck, (cy0 + 2048) * 4096 + cy1 + 2048);
        else {
          const lo = Math.floor(c / 4096) - 2048;
          const hi = (c % 4096) - 2048;
          if (cy0 < lo || cy1 > hi) this.cols.set(ck, (Math.min(lo, cy0) + 2048) * 4096 + Math.max(hi, cy1) + 2048);
        }
      }
    this.forCells(fb, (k, full) => {
      if (full) this.cells.set(k, b.id);
      else {
        const l = this.partial.get(k);
        if (l) l.push(b.id);
        else this.partial.set(k, [b.id]);
      }
    });
    const ck = this.chunkKeyOf(b);
    let set = this.chunkBricks.get(ck);
    if (!set) this.chunkBricks.set(ck, (set = new Set()));
    set.add(b.id);
    if (b.kind) {
      this.specials.set(b.id, b);
      this.specialsVersion++;
    }
  }

  remove(id: number): Brick | undefined {
    const b = this.bricks.get(id);
    if (!b) return undefined;
    this.bricks.delete(id);
    const fb = this.fboxes.get(id) ?? fineBox(b);
    this.fboxes.delete(id);
    this.forCells(fb, (k, full) => {
      if (full) {
        if (this.cells.get(k) === id) this.cells.delete(k);
        return;
      }
      const l = this.partial.get(k);
      if (!l) return;
      const i = l.indexOf(id);
      if (i >= 0) l.splice(i, 1);
      if (l.length === 0) this.partial.delete(k);
    });
    this.chunkBricks.get(this.chunkKeyOf(b))?.delete(id);
    if (this.specials.delete(id)) this.specialsVersion++;
    return b;
  }

  clear() {
    this.bricks.clear();
    this.cells.clear();
    this.partial.clear();
    this.fboxes.clear();
    this.chunkBricks.clear();
    this.cols.clear();
    this.specials.clear();
    this.specialsVersion++;
    this.nextId = 1;
  }

  /** The exact fine box of a brick in the world. */
  boxOf(id: number): FineBox | undefined {
    return this.fboxes.get(id);
  }

  /**
   * The brick in a coarse cell (studs, plates, studs): the cell's owner, or for a cell covered in
   * part, the brick holding the cell's centre.
   */
  brickAt(x: number, y: number, z: number): Brick | undefined {
    const k = cellKey(x, y, z);
    const id = this.cells.get(k);
    if (id !== undefined) return this.bricks.get(id);
    const l = this.partial.get(k);
    if (!l) return undefined;
    const cx = x * 5 + 2.5;
    const cy = y * 2 + 1;
    const cz = z * 5 + 2.5;
    for (const pid of l) {
      const f = this.fboxes.get(pid)!;
      if (f.x0 <= cx && cx < f.x1 && f.y0 <= cy && cy < f.y1 && f.z0 <= cz && cz < f.z1) return this.bricks.get(pid);
    }
    return undefined;
  }

  /** The brick containing a world point (exact on the fine grid). */
  brickAtPoint(wx: number, wy: number, wz: number): Brick | undefined {
    const cx = Math.floor(wx);
    const cy = Math.floor(wy / PLATE_HEIGHT);
    const cz = Math.floor(wz);
    const k = cellKey(cx, cy, cz);
    const id = this.cells.get(k);
    if (id !== undefined) return this.bricks.get(id);
    const l = this.partial.get(k);
    if (!l) return undefined;
    const fx = wx * 5;
    const fy = wy * 5;
    const fz = wz * 5;
    for (const pid of l) {
      const f = this.fboxes.get(pid)!;
      if (f.x0 <= fx && fx < f.x1 && f.y0 <= fy && fy < f.y1 && f.z0 <= fz && fz < f.z1) return this.bricks.get(pid);
    }
    return undefined;
  }

  /** The brick in a cell if it collides (non-solid bricks are walked and shot through). */
  solidAt(x: number, y: number, z: number): Brick | undefined {
    const b = this.brickAt(x, y, z);
    return b && b.solid !== false ? b : undefined;
  }

  /** True if the coarse cell is covered in part by some brick (no single owner). */
  isPartialCell(x: number, y: number, z: number): boolean {
    return this.partial.has(cellKey(x, y, z));
  }

  /**
   * Each brick sharing volume with a fine box, once. `fn` returning true stops the walk (and
   * queryBox returns true).
   */
  queryBox(q: FineBox, fn: (b: Brick, f: FineBox) => boolean | void): boolean {
    if (q.x1 <= q.x0 || q.y1 <= q.y0 || q.z1 <= q.z0) return false;
    const seen = new Set<number>();
    const cx0 = Math.floor(q.x0 / 5);
    const cx1 = Math.floor((q.x1 - 1) / 5);
    const cy0 = Math.floor(q.y0 / 2);
    const cy1 = Math.floor((q.y1 - 1) / 2);
    const cz0 = Math.floor(q.z0 / 5);
    const cz1 = Math.floor((q.z1 - 1) / 5);
    for (let x = cx0; x <= cx1; x++)
      for (let y = cy0; y <= cy1; y++)
        for (let z = cz0; z <= cz1; z++) {
          const k = cellKey(x, y, z);
          const id = this.cells.get(k);
          if (id !== undefined) {
            if (seen.has(id)) continue;
            seen.add(id);
            if (fn(this.bricks.get(id)!, this.fboxes.get(id)!)) return true;
            continue;
          }
          const l = this.partial.get(k);
          if (!l) continue;
          for (const pid of l) {
            if (seen.has(pid)) continue;
            const f = this.fboxes.get(pid)!;
            if (!fineOverlap(f, q)) continue;
            seen.add(pid);
            if (fn(this.bricks.get(pid)!, f)) return true;
          }
        }
    return false;
  }

  /** Bricks sharing volume with a fine box. */
  bricksIn(q: FineBox): Brick[] {
    const out: Brick[] = [];
    this.queryBox(q, (b) => {
      out.push(b);
    });
    return out;
  }

  /**
   * Bricks touching brick `b` face to face with some area (not just an edge), with the contact
   * rectangle (fine units) and the face of `b` it is on.
   */
  faceNeighbours(b: Brick, accept?: (nb: Brick) => boolean): { nb: Brick; face: number; lo: [number, number, number]; hi: [number, number, number] }[] {
    const f = this.fboxes.get(b.id) ?? fineBox(b);
    const out: { nb: Brick; face: number; lo: [number, number, number]; hi: [number, number, number] }[] = [];
    for (let face = 0; face < 6; face++) {
      const ax = face >> 1;
      const pos = (face & 1) === 0;
      const slab: FineBox = { ...f };
      if (ax === 0) [slab.x0, slab.x1] = pos ? [f.x1, f.x1 + 1] : [f.x0 - 1, f.x0];
      else if (ax === 1) [slab.y0, slab.y1] = pos ? [f.y1, f.y1 + 1] : [f.y0 - 1, f.y0];
      else [slab.z0, slab.z1] = pos ? [f.z1, f.z1 + 1] : [f.z0 - 1, f.z0];
      this.queryBox(slab, (nb, g) => {
        if (nb.id === b.id || (accept && !accept(nb))) return;
        out.push({
          nb,
          face,
          lo: [Math.max(slab.x0, g.x0), Math.max(slab.y0, g.y0), Math.max(slab.z0, g.z0)],
          hi: [Math.min(slab.x1, g.x1), Math.min(slab.y1, g.y1), Math.min(slab.z1, g.z1)],
        });
      });
    }
    return out;
  }

  /**
   * True if a figure-style box in world units overlaps a solid brick. Coarse cells are found as the
   * kinematic code always did (eps-shrunk); bricks covering a cell in part are tested exactly.
   */
  solidBoxHit(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, eps = 1e-4): boolean {
    const cx0 = Math.floor(x0 + eps);
    const cx1 = Math.floor(x1 - eps);
    const cz0 = Math.floor(z0 + eps);
    const cz1 = Math.floor(z1 - eps);
    const cy0 = Math.floor(y0 / PLATE_HEIGHT + eps);
    const cy1 = Math.floor(y1 / PLATE_HEIGHT - eps);
    const hasPartial = this.partial.size > 0;
    for (let x = cx0; x <= cx1; x++)
      for (let z = cz0; z <= cz1; z++) {
        // only the cells of the column bricks have ever reached (air above the floor costs nothing)
        const c = this.cols.get((x + 2048) * 4096 + (z + 2048));
        if (c === undefined) continue;
        const ya = Math.max(cy0, Math.floor(c / 4096) - 2048);
        const yb = Math.min(cy1, (c % 4096) - 2048);
        for (let y = ya; y <= yb; y++) {
          const k = cellKey(x, y, z);
          const id = this.cells.get(k);
          if (id !== undefined) {
            if (this.bricks.get(id)!.solid !== false) return true;
            continue;
          }
          if (!hasPartial) continue;
          const l = this.partial.get(k);
          if (!l) continue;
          for (const pid of l) {
            const b = this.bricks.get(pid)!;
            if (b.solid === false) continue;
            const f = this.fboxes.get(pid)!;
            if (f.x0 * 0.2 < x1 - eps && x0 + eps < f.x1 * 0.2 && f.y0 * 0.2 < y1 - eps && y0 + eps < f.y1 * 0.2 && f.z0 * 0.2 < z1 - eps && z0 + eps < f.z1 * 0.2) return true;
          }
        }
      }
    return false;
  }

  /**
   * True if every part of a fine box is filled by bricks that `pred` accepts (face culling). A part
   * of a cell held in part counts only if one accepted brick covers it whole (conservative).
   */
  covered(q: FineBox, pred: (b: Brick) => boolean): boolean {
    const cx0 = Math.floor(q.x0 / 5);
    const cx1 = Math.floor((q.x1 - 1) / 5);
    const cy0 = Math.floor(q.y0 / 2);
    const cy1 = Math.floor((q.y1 - 1) / 2);
    const cz0 = Math.floor(q.z0 / 5);
    const cz1 = Math.floor((q.z1 - 1) / 5);
    for (let x = cx0; x <= cx1; x++)
      for (let y = cy0; y <= cy1; y++)
        for (let z = cz0; z <= cz1; z++) {
          const k = cellKey(x, y, z);
          const id = this.cells.get(k);
          if (id !== undefined) {
            if (!pred(this.bricks.get(id)!)) return false;
            continue;
          }
          const l = this.partial.get(k);
          if (!l) return false;
          // the part of the query inside this cell
          const rx0 = Math.max(q.x0, x * 5);
          const rx1 = Math.min(q.x1, x * 5 + 5);
          const ry0 = Math.max(q.y0, y * 2);
          const ry1 = Math.min(q.y1, y * 2 + 2);
          const rz0 = Math.max(q.z0, z * 5);
          const rz1 = Math.min(q.z1, z * 5 + 5);
          let ok = false;
          for (const pid of l) {
            const f = this.fboxes.get(pid)!;
            if (f.x0 <= rx0 && f.x1 >= rx1 && f.y0 <= ry0 && f.y1 >= ry1 && f.z0 <= rz0 && f.z1 >= rz1 && pred(this.bricks.get(pid)!)) {
              ok = true;
              break;
            }
          }
          if (!ok) return false;
        }
    return true;
  }

  /**
   * Height (world units) of the highest solid brick top under the given footprint (whole studs,
   * inclusive), searching down from `fromPlate`. Returns 0 if there is nothing below.
   */
  groundHeight(x0: number, z0: number, x1: number, z1: number, fromPlate = 400): number {
    for (let y = fromPlate; y >= -64; y--) {
      let best = -Infinity;
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const k = cellKey(x, y, z);
          const id = this.cells.get(k);
          if (id !== undefined) {
            if (this.bricks.get(id)!.solid !== false) return (y + 1) * PLATE_HEIGHT;
            continue;
          }
          const l = this.partial.get(k);
          if (!l) continue;
          for (const pid of l) {
            const f = this.fboxes.get(pid)!;
            if (this.bricks.get(pid)!.solid === false) continue;
            if (f.x1 <= x * 5 || f.x0 >= x * 5 + 5 || f.z1 <= z * 5 || f.z0 >= z * 5 + 5) continue;
            best = Math.max(best, Math.min(f.y1, y * 2 + 2) * 0.2);
          }
        }
      if (best > -Infinity) return best;
    }
    return 0;
  }

  /** True if the coarse cell is wholly inside one opaque brick. */
  isOpaqueCell(x: number, y: number, z: number): boolean {
    const id = this.cells.get(cellKey(x, y, z));
    const b = id === undefined ? undefined : this.bricks.get(id);
    return !!b && isOpaque(b);
  }

  /** True if the box is free, optionally ignoring some brick ids. */
  fits(box: Box, ignore?: Set<number>): boolean {
    // fast path: a box on whole studs and plates in a level with no partly covered cells (as before)
    if (this.partial.size === 0 && Number.isInteger(box.x) && Number.isInteger(box.y) && Number.isInteger(box.z) && Number.isInteger(box.fx) && Number.isInteger(box.fy) && Number.isInteger(box.fz)) {
      for (let x = box.x; x < box.x + box.fx; x++)
        for (let y = box.y; y < box.y + box.fy; y++)
          for (let z = box.z; z < box.z + box.fz; z++) {
            const id = this.cells.get(cellKey(x, y, z));
            if (id !== undefined && !ignore?.has(id)) return false;
          }
      return true;
    }
    return this.fitsFine(fineOf(box), ignore);
  }

  /** True if the fine box is free, optionally ignoring some brick ids. */
  fitsFine(q: FineBox, ignore?: Set<number>): boolean {
    if (q.x1 <= q.x0 || q.y1 <= q.y0 || q.z1 <= q.z0) return true;
    const cx0 = Math.floor(q.x0 / 5);
    const cx1 = Math.floor((q.x1 - 1) / 5);
    const cy0 = Math.floor(q.y0 / 2);
    const cy1 = Math.floor((q.y1 - 1) / 2);
    const cz0 = Math.floor(q.z0 / 5);
    const cz1 = Math.floor((q.z1 - 1) / 5);
    for (let x = cx0; x <= cx1; x++)
      for (let y = cy0; y <= cy1; y++)
        for (let z = cz0; z <= cz1; z++) {
          const k = cellKey(x, y, z);
          const id = this.cells.get(k);
          if (id !== undefined) {
            if (!ignore?.has(id)) return false;
            continue;
          }
          const l = this.partial.size ? this.partial.get(k) : undefined;
          if (!l) continue;
          for (const pid of l) if (!ignore?.has(pid) && fineOverlap(this.fboxes.get(pid)!, q)) return false;
        }
    return true;
  }

  /** Occupancy figures (tests, the fine-grid note): bricks, full cells, partial cells and entries. */
  stats() {
    let entries = 0;
    for (const l of this.partial.values()) entries += l.length;
    return { bricks: this.bricks.size, cells: this.cells.size, partialCells: this.partial.size, partialEntries: entries };
  }

  chunkKeyOf(b: Pick<Brick, 'x' | 'z'>): string {
    return chunkKey(Math.floor(b.x / CHUNK), Math.floor(b.z / CHUNK));
  }

  bricksInChunk(key: string): Brick[] {
    const ids = this.chunkBricks.get(key);
    if (!ids) return [];
    const out: Brick[] = [];
    for (const id of ids) {
      const b = this.bricks.get(id);
      if (b) out.push(b);
    }
    return out;
  }

  chunkKeys(): string[] {
    return [...this.chunkBricks.keys()];
  }

  /**
   * Chunks whose meshes may change when this box is filled or emptied: the box's own chunk plus the
   * chunks of every brick touching it (their faces and studs may become hidden or exposed).
   */
  affectedChunks(box: Box, ownerChunk: string, out: Set<string>) {
    out.add(ownerChunk);
    const f = fineOf(box);
    const grown: FineBox = { x0: f.x0 - 5, y0: f.y0 - 2, z0: f.z0 - 5, x1: f.x1 + 5, y1: f.y1 + 2, z1: f.z1 + 5 };
    this.queryBox(grown, (nb) => {
      out.add(this.chunkKeyOf(nb));
    });
  }

  /** Each coarse cell a fine box reaches into, and whether the box covers it whole. */
  private forCells(f: FineBox, fn: (k: number, full: boolean) => void) {
    const cx0 = Math.floor(f.x0 / 5);
    const cx1 = Math.floor((f.x1 - 1) / 5);
    const cy0 = Math.floor(f.y0 / 2);
    const cy1 = Math.floor((f.y1 - 1) / 2);
    const cz0 = Math.floor(f.z0 / 5);
    const cz1 = Math.floor((f.z1 - 1) / 5);
    for (let x = cx0; x <= cx1; x++) {
      const fullX = f.x0 <= x * 5 && f.x1 >= x * 5 + 5;
      for (let y = cy0; y <= cy1; y++) {
        const fullY = f.y0 <= y * 2 && f.y1 >= y * 2 + 2;
        for (let z = cz0; z <= cz1; z++) {
          const fullZ = f.z0 <= z * 5 && f.z1 >= z * 5 + 5;
          fn(cellKey(x, y, z), fullX && fullY && fullZ);
        }
      }
    }
  }
}
