/**
 * The title logo: "OCTABRIX" in a blocky five-row font, every pixel a real brick (one stud wide,
 * one brick tall, two studs deep), all in one random colour. Horizontal runs of pixels become
 * 1x2..1x4 bricks, so rows read as brickwork.
 *
 * The bricks live in a World so rockets (play/projectiles.ts) hit them and blast them off.
 * Missing bricks come back one by one, each falling into its place from above. If the whole logo
 * is gone, it rebuilds a few seconds later in a new colour, rows dropping in bottom row first
 * (the same as on load).
 */
import * as THREE from 'three';
import { Brick, PLATE_HEIGHT, defaultSurfaces } from '../world/brick';
import { World } from '../world/world';
import { Col } from '../world/palette';
import { meshBricks } from '../render/chunkMesher';
import { createStudGeometry } from '../render/studs3d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadOptions } from './options';
import { play as sound } from '../audio/sounds';

/** Glyphs, top row first. '#' is a brick. */
const FONT: Record<string, string[]> = {
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'],
  C: ['.###', '#...', '#...', '#...', '.###'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..'],
  A: ['.##.', '#..#', '####', '#..#', '#..#'],
  B: ['###.', '#..#', '###.', '#..#', '###.'],
  R: ['###.', '#..#', '###.', '#.#.', '#..#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  X: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
};
export const LOGO_TEXT = 'OCTABRIX';
const ROWS = 5;
const GAP = 1;
const DEPTH = 2;
/** Bottom of the logo, in plates (high in the sky, well clear of the ground plane picking uses). */
export const LOGO_BASE_PLATE = 200;

/** Bright colours the logo may take. */
export const LOGO_COLORS = [Col.Red, Col.Orange, Col.Yellow, Col.Lime, Col.Green, Col.Teal, Col.Sky, Col.Blue, Col.Navy, Col.Purple, Col.Pink, Col.White];

/** Split a run of n pixels into brick lengths (max 4), alternating the joint between rows. */
function splitRun(n: number, flip: boolean): number[] {
  if (n <= 4) return [n];
  const parts: number[] = [];
  let left = n;
  while (left > 4) {
    const take = left - 4 >= 2 ? (flip ? 2 : 3) : left - 2;
    parts.push(take);
    left -= take;
  }
  parts.push(left);
  return flip ? parts.reverse() : parts;
}

/** The logo's bricks (colour 0 until coloured). Row 0 is the bottom. */
export function layoutLogo(): { bricks: Omit<Brick, 'color'>[]; width: number } {
  const glyphs = [...LOGO_TEXT].map((c) => FONT[c]);
  const width = glyphs.reduce((s, g) => s + g[0].length, 0) + GAP * (glyphs.length - 1);
  const x0 = -Math.floor(width / 2);
  const out: Omit<Brick, 'color'>[] = [];
  let gx = x0;
  let id = 1;
  glyphs.forEach((g, li) => {
    for (let r = 0; r < ROWS; r++) {
      const line = g[ROWS - 1 - r];
      let c = 0;
      while (c < line.length) {
        if (line[c] !== '#') {
          c++;
          continue;
        }
        let e = c;
        while (e < line.length && line[e] === '#') e++;
        let x = gx + c;
        for (const len of splitRun(e - c, (r + li) % 2 === 1)) {
          out.push({ id: id++, type: 'brick', x, y: LOGO_BASE_PLATE + r * 3, z: 0, sx: len, sy: 3, sz: DEPTH, rot: 0, opacity: 1, surfaces: defaultSurfaces(), locked: false });
          x += len;
        }
        c = e;
      }
    }
    gx += g[0].length + GAP;
  });
  return { bricks: out, width };
}

interface Falling {
  b: Brick;
  mesh: THREE.Mesh;
  /** Seconds until it starts to fall. */
  wait: number;
  t: number;
  dur: number;
  height: number;
  /** Plays the landing click (one per row on assembly, every brick on regeneration). */
  click: boolean;
}

export type LogoState = 'assembling' | 'ready' | 'destroyed';

export class Logo {
  readonly world = new World();
  readonly group = new THREE.Group();
  readonly layout = layoutLogo();
  /** Width in studs and height in world units. */
  readonly width = this.layout.width;
  readonly height = ROWS * 3 * PLATE_HEIGHT;
  readonly center = new THREE.Vector3(0, LOGO_BASE_PLATE * PLATE_HEIGHT + (ROWS * 3 * PLATE_HEIGHT) / 2, DEPTH / 2);
  color: number;
  state: LogoState = 'assembling';
  /** How many times the logo has rebuilt after being destroyed. */
  rebuilds = 0;
  /** Seconds before a blasted brick starts falling back: min + random * spread. */
  regenDelay = { min: 5, spread: 6 };
  /** Seconds between total destruction and the rebuild. */
  rebuildDelay = 3;
  private placed = new Map<number, THREE.Mesh>();
  private pending: { b: Brick; t: number }[] = [];
  private falling: Falling[] = [];
  private rebuildIn = 0;
  private geoCache = new Map<string, THREE.BufferGeometry>();

  constructor(private material: THREE.Material) {
    this.color = LOGO_COLORS[Math.floor(Math.random() * LOGO_COLORS.length)];
    this.assemble();
  }

  get total() {
    return this.layout.bricks.length;
  }

  get present() {
    return this.world.bricks.size;
  }

  private geometry(b: Brick): THREE.BufferGeometry {
    const key = `${b.sx}:${b.color}:${studs3dOn() ? 3 : 2}`;
    let g = this.geoCache.get(key);
    if (g) return g;
    const m = meshBricks(this.world, [{ ...b, x: 0, y: 0, z: 0 }], false);
    const a = m.opaque!;
    g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.nrm, 3));
    g.setAttribute('aTangent', new THREE.BufferAttribute(a.tan, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(a.col, 4, true));
    g.setAttribute('aSurface', new THREE.BufferAttribute(a.surf, 1));
    g.setAttribute('aFaceUV', new THREE.BufferAttribute(a.fuv, 4));
    g.setIndex(new THREE.BufferAttribute(a.idx, 1));
    if (studs3dOn()) g = withStuds(g, b);
    g.computeBoundingSphere();
    this.geoCache.set(key, g);
    return g;
  }

  private brick(i: number): Brick {
    const l = this.layout.bricks[i];
    return { ...l, surfaces: [...l.surfaces] as Brick['surfaces'], color: this.color };
  }

  private drop(b: Brick, wait: number, height: number, click: boolean) {
    const mesh = new THREE.Mesh(this.geometry(b), this.material);
    mesh.position.set(b.x, b.y * PLATE_HEIGHT + height, b.z);
    mesh.visible = wait <= 0;
    this.group.add(mesh);
    this.falling.push({ b, mesh, wait, t: 0, dur: Math.sqrt(height / 40), height, click });
  }

  /** Rows fall into place from above, bottom row first. */
  private assemble() {
    this.state = 'assembling';
    const rowOf = (b: { y: number }) => (b.y - LOGO_BASE_PLATE) / 3;
    const seenRow = new Set<number>();
    this.layout.bricks.forEach((_, i) => {
      const b = this.brick(i);
      const r = rowOf(b);
      const first = !seenRow.has(r);
      seenRow.add(r);
      this.drop(b, 0.3 + r * 0.42 + Math.random() * 0.12, 9, first);
    });
  }

  /** Called with the bricks a rocket blast removed. */
  blasted(removed: Brick[]) {
    for (const b of removed) {
      const gone = this.world.remove(b.id);
      const m = this.placed.get(b.id);
      if (m) {
        this.group.remove(m);
        this.placed.delete(b.id);
      }
      if (gone) this.pending.push({ b: { ...gone }, t: this.regenDelay.min + Math.random() * this.regenDelay.spread });
    }
    if (this.state === 'ready' && this.world.bricks.size === 0) {
      // the whole logo is gone: forget what was coming back and rebuild later in a new colour
      this.state = 'destroyed';
      this.pending = [];
      for (const f of this.falling) this.group.remove(f.mesh);
      this.falling = [];
      this.rebuildIn = this.rebuildDelay;
    }
  }

  update(dt: number) {
    if (this.state === 'destroyed') {
      this.rebuildIn -= dt;
      if (this.rebuildIn <= 0) {
        const others = LOGO_COLORS.filter((c) => c !== this.color);
        this.color = others[Math.floor(Math.random() * others.length)];
        this.rebuilds++;
        this.assemble();
      }
      return;
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.t -= dt;
      if (p.t <= 0) {
        this.pending.splice(i, 1);
        this.drop({ ...p.b, color: this.color }, 0, 14, true);
      }
    }
    let landedRow = false;
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i];
      if (f.wait > 0) {
        f.wait -= dt;
        if (f.wait > 0) continue;
        f.mesh.visible = true;
      }
      f.t += dt;
      const k = Math.min(1, f.t / f.dur);
      f.mesh.position.y = f.b.y * PLATE_HEIGHT + f.height * (1 - k * k);
      if (k < 1) continue;
      this.falling.splice(i, 1);
      if (!this.world.fits({ x: f.b.x, y: f.b.y, z: f.b.z, fx: f.b.sx, fy: f.b.sy, fz: f.b.sz })) {
        this.group.remove(f.mesh); // already there (should not happen)
        continue;
      }
      this.world.insert(f.b);
      this.placed.set(f.b.id, f.mesh);
      if (f.click) landedRow = true;
    }
    if (landedRow) sound(['physics/brick_click_1', 'physics/brick_click_2', 'physics/brick_click_3'], 0.35);
    if (this.state === 'assembling' && this.falling.length === 0) this.state = 'ready';
  }

  /** Where brick `i` of the layout is (its centre). */
  brickCenter(b: Pick<Brick, 'x' | 'y' | 'z' | 'sx' | 'sy' | 'sz'>, out = new THREE.Vector3()) {
    return out.set(b.x + b.sx / 2, (b.y + b.sy / 2) * PLATE_HEIGHT, b.z + b.sz / 2);
  }

  /** The 3D studs option changed: rebuild every brick's mesh with or without real studs. */
  refreshStuds() {
    const old = [...this.geoCache.values()];
    this.geoCache.clear();
    for (const [id, m] of this.placed) {
      const b = this.world.bricks.get(id);
      if (b) m.geometry = this.geometry({ ...b, color: this.color });
    }
    for (const f of this.falling) f.mesh.geometry = this.geometry(f.b);
    for (const g of old) g.dispose();
  }

  dispose() {
    for (const g of this.geoCache.values()) g.dispose();
    this.group.clear();
  }
}

/** The 3D studs option (Options / View menu); on unless switched off. */
function studs3dOn(): boolean {
  return loadOptions().graphics.studs3d ?? true;
}

/** Add real octagonal studs on top of a logo brick's mesh (one row per stud, in the brick's colour). */
function withStuds(brick: THREE.BufferGeometry, b: Brick): THREE.BufferGeometry {
  const base = brick.toNonIndexed();
  const col = base.getAttribute('aColor');
  const rgba = [col.getX(0), col.getY(0), col.getZ(0), col.getW(0)];
  const parts = [base];
  for (let x = 0; x < b.sx; x++)
    for (let z = 0; z < b.sz; z++) {
      const s = createStudGeometry().toNonIndexed();
      s.translate(x + 0.5, b.sy * PLATE_HEIGHT, z + 0.5);
      const n = s.getAttribute('position').count;
      const c = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) c.set(rgba, i * 4);
      s.setAttribute('aColor', new THREE.BufferAttribute(c, 4));
      s.setAttribute('aTangent', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      s.setAttribute('aSurface', new THREE.BufferAttribute(new Float32Array(n), 1));
      s.setAttribute('aFaceUV', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
      parts.push(s);
    }
  // the brick's colours are normalized bytes; match them as floats so the parts merge
  const bc = base.getAttribute('aColor');
  const f = new Float32Array(bc.count * 4);
  for (let i = 0; i < bc.count; i++) f.set([bc.getX(i), bc.getY(i), bc.getZ(i), bc.getW(i)], i * 4);
  base.setAttribute('aColor', new THREE.BufferAttribute(f, 4));
  for (const p of parts) for (const k of Object.keys(p.attributes)) if (!(k in base.attributes)) p.deleteAttribute(k);
  return mergeGeometries(parts, false) ?? brick;
}
