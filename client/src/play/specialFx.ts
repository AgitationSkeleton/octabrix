/**
 * Sounds and effects of the special bricks in play mode.
 *
 *  - One-shots for what the bricks do, told by play/specials.ts (onEvent) and, for seats of moving
 *    builds, physics/physics.ts (onSeat): teleporter whoosh at both ends, jump pad boing, health pad
 *    chime and its ready click, item taken and back again, sitting down and getting up, spawning on
 *    a spawn brick.
 *  - A sizzle loop while the figure touches lava (Specials.lavaContact, set every controller step).
 *  - Ambient loops near water and lava. Touching bricks of one liquid form a body (clustered over a
 *    coarse cell grid, rebuilt only when the level's special bricks change). Four times a second
 *    the nearest bodies within AMBIENT_RANGE get a loop each, at most AMBIENT_MAX per liquid, placed
 *    at the body's nearest point and faded out with distance. Nothing plays beyond the range.
 *  - Teleport effect: a short additive flash (glow sprite + octagonal light column) and a burst of
 *    small additive octahedra at the entrance and the exit, each switchable per teleporter (props
 *    `flash`, `particles`). Fixed pools, nothing allocated per teleport.
 *
 * Everything stops and clears on leaving play mode (frame() sees it; main.ts also calls clearAll()).
 */
import * as THREE from 'three';
import type { PlayMode } from './controller';
import type { SpecialEvent, Specials } from './specials';
import type { World } from '../world/world';
import { Brick, PLATE_HEIGHT, footprint } from '../world/brick';
import { prop } from '../world/specials';
import { LoopHandle, loop, play } from '../audio/sounds';

/** Ambient loops are silent beyond this many studs from the figure. */
export const AMBIENT_RANGE = 40;
/** At most this many ambient loops per liquid. */
export const AMBIENT_MAX = 2;
/** Seconds between ambient updates. */
const AMBIENT_PERIOD = 0.25;
/** Cell size (studs) of the clustering grid: bricks of one liquid sharing a cell form one body. */
const CELL = 4;

type Liquid = 'water' | 'lava';
const LIQUIDS: Liquid[] = ['water', 'lava'];

interface Body {
  key: string;
  kind: Liquid;
  /** Brick boxes in world units: minX, minY, minZ, maxX, maxY, maxZ per brick. */
  boxes: Float32Array;
  min: THREE.Vector3;
  max: THREE.Vector3;
}

interface AmbientSlot {
  kind: Liquid;
  handle: LoopHandle;
  pos: THREE.Vector3;
  dist: number;
  vol: number;
}

/** Top centre of a brick, in world units. */
function topOf(b: Brick, out = new THREE.Vector3()): THREE.Vector3 {
  const [fx, fy, fz] = footprint(b);
  const top = b.solid === false && b.kind === 'teleporter' ? b.y : b.y + fy;
  return out.set(b.x + fx / 2, top * PLATE_HEIGHT, b.z + fz / 2);
}

function boxOf(b: Brick): [number, number, number, number, number, number] {
  const [fx, fy, fz] = footprint(b);
  return [b.x, b.y * PLATE_HEIGHT, b.z, b.x + fx, (b.y + fy) * PLATE_HEIGHT, b.z + fz];
}

/** Distance from p to a box, and the nearest point in `out`. */
function boxDist(p: THREE.Vector3, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, out?: THREE.Vector3): number {
  const x = Math.max(x0, Math.min(x1, p.x));
  const y = Math.max(y0, Math.min(y1, p.y));
  const z = Math.max(z0, Math.min(z1, p.z));
  out?.set(x, y, z);
  return Math.hypot(p.x - x, p.y - y, p.z - z);
}

/** Loop volume over distance: full at the body, nothing at AMBIENT_RANGE. */
export function ambientFade(d: number): number {
  const k = Math.max(0, 1 - d / AMBIENT_RANGE);
  return k * Math.sqrt(k);
}

// ------------------------------------------------------------------ teleport effect

const FLASH_POOL = 6;
const FLASH_LIFE = 0.35;
const PARTICLE_POOL = 160;
const BURST = 22;
const PARTICLE_COLORS: [number, number, number][] = [
  [0.45, 0.9, 1],
  [1, 1, 1],
  [0.7, 0.6, 1],
];

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(190,240,255,0.85)');
  grad.addColorStop(0.6, 'rgba(80,160,255,0.3)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Flash {
  sprite: THREE.Sprite;
  column: THREE.Mesh;
  age: number;
  width: number;
}

export class TeleportFx {
  readonly group = new THREE.Group();
  private flashes: Flash[] = [];
  private nextFlash = 0;
  private mesh: THREE.InstancedMesh;
  private pPos = new Float32Array(PARTICLE_POOL * 3);
  private pVel = new Float32Array(PARTICLE_POOL * 3);
  private pAge = new Float32Array(PARTICLE_POOL).fill(1e9);
  private pLife = new Float32Array(PARTICLE_POOL).fill(1);
  private pSize = new Float32Array(PARTICLE_POOL);
  private pCol = new Float32Array(PARTICLE_POOL * 3);
  private nextParticle = 0;
  private liveParticles = 0;
  /** Totals since the page loaded (tests). */
  readonly emitted = { flashes: 0, particles: 0, bursts: 0 };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private v = new THREE.Vector3();
  private col = new THREE.Color();
  private yAxis = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'teleportFx';
    const tex = glowTexture();
    const colGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0);
    for (let i = 0; i < FLASH_POOL; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xbfefff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      const column = new THREE.Mesh(
        colGeo,
        new THREE.MeshBasicMaterial({ color: 0x6fd0ff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      );
      sprite.visible = column.visible = false;
      sprite.frustumCulled = column.frustumCulled = false;
      this.group.add(sprite, column);
      this.flashes.push({ sprite, column, age: 1e9, width: 4 });
    }
    this.mesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.3, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
      PARTICLE_POOL,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < PARTICLE_POOL; i++) {
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.col.setRGB(0, 0, 0));
    }
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }

  /** Flash and / or particles on a pad `width` studs across, `at` its top centre. */
  burst(at: THREE.Vector3, width: number, flash: boolean, particles: boolean) {
    if (!flash && !particles) return;
    this.emitted.bursts++;
    if (flash) {
      const f = this.flashes[this.nextFlash];
      this.nextFlash = (this.nextFlash + 1) % FLASH_POOL;
      f.age = 0;
      f.width = Math.max(1, Math.min(12, width));
      f.sprite.position.set(at.x, at.y + 2.6, at.z);
      f.column.position.copy(at);
      f.sprite.visible = f.column.visible = true;
      this.emitted.flashes++;
      this.updateFlash(f);
    }
    if (particles) {
      const r = Math.max(0.6, Math.min(6, width / 2)) * 0.8;
      for (let n = 0; n < BURST; n++) {
        const i = this.nextParticle;
        this.nextParticle = (this.nextParticle + 1) % PARTICLE_POOL;
        if (this.pAge[i] >= this.pLife[i]) this.liveParticles++;
        const a = Math.random() * Math.PI * 2;
        const rr = r * Math.sqrt(Math.random());
        const cx = Math.cos(a);
        const sz = Math.sin(a);
        this.pPos.set([at.x + cx * rr, at.y + 0.2 + Math.random() * 1.5, at.z + sz * rr], i * 3);
        // up, a little outward, and swirling round the pad
        const up = 9 + Math.random() * 14;
        const out = 2 + Math.random() * 4;
        const swirl = 6 + Math.random() * 5;
        this.pVel.set([cx * out - sz * swirl, up, sz * out + cx * swirl], i * 3);
        this.pAge[i] = 0;
        this.pLife[i] = 0.45 + Math.random() * 0.45;
        this.pSize[i] = 0.7 + Math.random() * 0.8;
        this.pCol.set(PARTICLE_COLORS[n % PARTICLE_COLORS.length], i * 3);
        this.emitted.particles++;
      }
      this.mesh.visible = true;
    }
  }

  private updateFlash(f: Flash) {
    const u = f.age / FLASH_LIFE;
    if (u >= 1) {
      f.sprite.visible = f.column.visible = false;
      return;
    }
    const fade = (1 - u) * (1 - u);
    const s = f.width * 1.3 + 5 * u;
    f.sprite.scale.set(s, s, 1);
    (f.sprite.material as THREE.SpriteMaterial).opacity = fade;
    const rad = f.width * 0.45 * (1 - 0.6 * u);
    f.column.scale.set(rad, 7 * (0.6 + 0.4 * u), rad);
    (f.column.material as THREE.MeshBasicMaterial).opacity = 0.75 * fade;
  }

  update(dt: number) {
    for (const f of this.flashes) {
      if (f.age >= FLASH_LIFE) continue;
      f.age += dt;
      this.updateFlash(f);
    }
    if (this.liveParticles === 0) return;
    let live = 0;
    const damp = Math.exp(-2.2 * dt);
    for (let i = 0; i < PARTICLE_POOL; i++) {
      if (this.pAge[i] >= this.pLife[i]) continue;
      this.pAge[i] += dt;
      const k = i * 3;
      if (this.pAge[i] >= this.pLife[i]) {
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        continue;
      }
      live++;
      this.pVel[k] *= damp;
      this.pVel[k + 1] *= damp;
      this.pVel[k + 2] *= damp;
      this.pPos[k] += this.pVel[k] * dt;
      this.pPos[k + 1] += this.pVel[k + 1] * dt;
      this.pPos[k + 2] += this.pVel[k + 2] * dt;
      const u = this.pAge[i] / this.pLife[i];
      const sc = this.pSize[i] * (1 - 0.7 * u);
      this.q.setFromAxisAngle(this.yAxis, this.pAge[i] * 9 + i);
      this.m.compose(this.v.set(this.pPos[k], this.pPos[k + 1], this.pPos[k + 2]), this.q, this.s.set(sc, sc * 1.4, sc));
      this.mesh.setMatrixAt(i, this.m);
      const fade = 1 - u * u; // additive: fading to black is fading out
      this.mesh.setColorAt(i, this.col.setRGB(this.pCol[k] * fade, this.pCol[k + 1] * fade, this.pCol[k + 2] * fade));
    }
    this.liveParticles = live;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (live === 0) this.mesh.visible = false;
  }

  clear() {
    for (const f of this.flashes) {
      f.age = 1e9;
      f.sprite.visible = f.column.visible = false;
    }
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < PARTICLE_POOL; i++) {
      this.pAge[i] = 1e9;
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.liveParticles = 0;
    this.mesh.visible = false;
  }

  state() {
    return {
      liveFlashes: this.flashes.filter((f) => f.age < FLASH_LIFE).length,
      liveParticles: this.liveParticles,
      visible: this.group.children.filter((c) => c.visible).length,
      emitted: { ...this.emitted },
    };
  }
}

// ------------------------------------------------------------------ sounds and the frame loop

export interface SpecialFxDeps {
  scene: THREE.Scene;
  world: World;
  specials: Specials;
  play: PlayMode;
  /** Seats of moving builds (physics/physics.ts). */
  physics?: { onSeat: ((sat: boolean, seatId: number) => void) | null };
}

export class SpecialFx {
  readonly teleport = new TeleportFx();
  private wasActive = false;
  private burn: LoopHandle | null = null;
  private bodies: Body[] = [];
  private bodiesVersion = -1;
  private slots = new Map<string, AmbientSlot>();
  private ambientT = 0;
  private tmp = new THREE.Vector3();
  private ear = new THREE.Vector3();

  constructor(private d: SpecialFxDeps) {
    d.scene.add(this.teleport.group);
    d.specials.onEvent = (e) => this.onEvent(e);
    if (d.physics) d.physics.onSeat = (sat) => this.seatSound(sat);
  }

  private seatSound(sat: boolean) {
    if (this.d.play.active) play(sat ? 'special/sit' : 'special/stand', { at: this.d.play.pos });
  }

  private onEvent(e: SpecialEvent) {
    const pm = this.d.play;
    if (!pm.active) return;
    const at = (b: Brick) => topOf(b, new THREE.Vector3());
    switch (e.type) {
      case 'teleport': {
        const a = at(e.from);
        const b = at(e.to);
        play('special/teleport', { at: a });
        // the exit: the player is already there, but the ears (the camera) only follow next frame,
        // so this end plays at the listener rather than fading by the old distance
        if (e.other) play('special/teleport', { at: b });
        else play('special/teleport');
        const w = (x: Brick) => Math.max(footprint(x)[0], footprint(x)[2]);
        this.teleport.burst(a, w(e.from), prop<boolean>(e.from, 'flash') !== false, prop<boolean>(e.from, 'particles') !== false);
        this.teleport.burst(b, w(e.to), prop<boolean>(e.to, 'flash') !== false, prop<boolean>(e.to, 'particles') !== false);
        break;
      }
      case 'jump':
        play('special/jumppad', { at: at(e.brick) });
        break;
      case 'heal':
        play('special/heal', { at: at(e.brick) });
        break;
      case 'healReady':
        play('special/heal_ready', { at: at(e.brick) });
        break;
      case 'pickup':
        play('special/pickup', { at: at(e.brick) });
        break;
      case 'pickupReturn': {
        const p = at(e.brick);
        play('special/pickup_return', { at: p.setY(p.y + 1) });
        break;
      }
      case 'sit':
      case 'stand':
        this.seatSound(e.type === 'sit');
        break;
      case 'spawn':
        // your own spawn: played at the ears (the camera jumps to the spawn this frame)
        play('special/spawn');
        break;
    }
  }

  /** Per render frame. */
  frame(dt: number) {
    const pm = this.d.play;
    if (!pm.active) {
      if (this.wasActive) this.clearAll();
      this.wasActive = false;
      return;
    }
    if (!this.wasActive) this.ambientT = 0; // first ambient update right away
    this.wasActive = true;
    this.teleport.update(dt);
    // lava contact sizzle
    const burning = this.d.specials.lavaContact && pm.dead <= 0;
    if (burning && !this.burn) this.burn = loop('special/lava_burn', { at: this.tmp.copy(pm.pos).setY(pm.pos.y + 1) });
    else if (!burning && this.burn) {
      this.burn.stop(0.15);
      this.burn = null;
    }
    this.burn?.setPos(this.tmp.copy(pm.pos).setY(pm.pos.y + 1));
    // ambient water / lava, throttled
    this.ambientT -= dt;
    if (this.ambientT <= 0) {
      this.ambientT = AMBIENT_PERIOD;
      this.updateAmbient();
    }
  }

  /** Group the level's water and lava bricks into bodies (only when its special bricks changed). */
  private rebuildBodies() {
    const w = this.d.world;
    this.bodiesVersion = w.specialsVersion;
    const items = [...w.specials.values()].filter((b): b is Brick & { kind: Liquid } => b.kind === 'water' || b.kind === 'lava');
    const parent = items.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    const cells = new Map<string, number>();
    items.forEach((b, i) => {
      const [x0, y0, z0, x1, y1, z1] = boxOf(b);
      const cx0 = Math.floor((x0 - 1) / CELL), cx1 = Math.floor((x1 + 1) / CELL);
      const cy0 = Math.floor((y0 - 1) / CELL), cy1 = Math.floor((y1 + 1) / CELL);
      const cz0 = Math.floor((z0 - 1) / CELL), cz1 = Math.floor((z1 + 1) / CELL);
      const huge = (cx1 - cx0 + 1) * (cy1 - cy0 + 1) * (cz1 - cz0 + 1) > 65536;
      for (let cx = cx0; cx <= cx1; cx++)
        for (let cy = cy0; cy <= cy1; cy++)
          for (let cz = cz0; cz <= cz1; cz++) {
            // a giant brick registers only its outer cells (enough to meet its neighbours)
            if (huge && cx !== cx0 && cx !== cx1 && cz !== cz0 && cz !== cz1) continue;
            const key = `${b.kind}${cx},${cy},${cz}`;
            const j = cells.get(key);
            if (j === undefined) cells.set(key, i);
            else parent[find(i)] = find(j);
          }
    });
    const groups = new Map<number, number[]>();
    items.forEach((_, i) => {
      const r = find(i);
      let g = groups.get(r);
      if (!g) groups.set(r, (g = []));
      g.push(i);
    });
    this.bodies = [...groups.values()].map((g) => {
      const boxes = new Float32Array(g.length * 6);
      const min = new THREE.Vector3(Infinity, Infinity, Infinity);
      const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      let firstId = Infinity;
      g.forEach((i, n) => {
        const bx = boxOf(items[i]);
        boxes.set(bx, n * 6);
        min.min(this.tmp.set(bx[0], bx[1], bx[2]));
        max.max(this.tmp.set(bx[3], bx[4], bx[5]));
        firstId = Math.min(firstId, items[i].id);
      });
      const kind = items[g[0]].kind;
      return { key: `${kind}:${firstId}`, kind, boxes, min, max };
    });
  }

  private updateAmbient() {
    const pm = this.d.play;
    if (this.d.world.specialsVersion !== this.bodiesVersion) this.rebuildBodies();
    const ear = this.ear.copy(pm.pos).setY(pm.pos.y + 2.6);
    const want = new Map<string, { kind: Liquid; pos: THREE.Vector3; dist: number }>();
    for (const kind of LIQUIDS) {
      const near: { key: string; pos: THREE.Vector3; dist: number }[] = [];
      for (const b of this.bodies) {
        if (b.kind !== kind) continue;
        // keep a playing loop a little past the range so it does not flutter on the edge
        const range = AMBIENT_RANGE + (this.slots.has(b.key) ? 2 : 0);
        if (boxDist(ear, b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z) > range) continue;
        let best = Infinity;
        const pos = new THREE.Vector3();
        const bx = b.boxes;
        for (let k = 0; k < bx.length; k += 6) {
          const dd = boxDist(ear, bx[k], bx[k + 1], bx[k + 2], bx[k + 3], bx[k + 4], bx[k + 5], this.tmp);
          if (dd < best) {
            best = dd;
            pos.copy(this.tmp);
          }
        }
        if (best <= range) near.push({ key: b.key, pos, dist: best });
      }
      near.sort((a, b) => a.dist - b.dist);
      for (const n of near.slice(0, AMBIENT_MAX)) want.set(n.key, { kind, pos: n.pos, dist: n.dist });
    }
    for (const [key, s] of this.slots)
      if (!want.has(key)) {
        s.handle.stop(0.4);
        this.slots.delete(key);
      }
    for (const [key, w] of want) {
      const vol = ambientFade(Math.min(w.dist, AMBIENT_RANGE));
      let s = this.slots.get(key);
      if (!s) {
        s = { kind: w.kind, handle: loop(`ambient/${w.kind}`, { at: w.pos, volume: vol }), pos: w.pos.clone(), dist: w.dist, vol };
        this.slots.set(key, s);
      } else {
        s.pos.copy(w.pos);
        s.dist = w.dist;
        s.vol = vol;
        s.handle.setPos(w.pos);
        s.handle.setVolume(vol);
      }
    }
  }

  /** Stop every loop and clear the teleport effects (leaving play). */
  clearAll() {
    this.burn?.stop();
    this.burn = null;
    for (const s of this.slots.values()) s.handle.stop(0.2);
    this.slots.clear();
    this.teleport.clear();
  }

  hooks() {
    return {
      specialFx: this,
      specialFxState: () => ({
        lavaBurn: this.burn !== null,
        ambient: [...this.slots.entries()].map(([key, s]) => ({ key, kind: s.kind, pos: s.pos.toArray(), dist: s.dist, vol: s.vol })),
        bodies: this.bodies.map((b) => ({ key: b.key, kind: b.kind, bricks: b.boxes.length / 6 })),
        teleport: this.teleport.state(),
      }),
      /** Run the ambient update now (tests; it normally runs four times a second). */
      specialFxTick: () => {
        if (this.d.play.active) this.updateAmbient();
      },
    };
  }
}
