/**
 * Ranged weapon projectiles and explosions.
 *
 *  - Blaster bolt: two identical glowing sprites crossed lengthwise in a long plus shape, in the
 *    owner's weapon colour; flies straight and fast, sparks on impact.
 *  - Rocket: a 1x4 brick in the weapon colour, trailing smoke; explodes on contact with any surface.
 *  - Explosion: an expanding faceted fireball; nearby bricks are blasted off as debris and come
 *    back a few seconds later (bricks are not deleted); the player takes splash damage and knockback.
 *    Loose (unanchored) bricks, such as vehicles, are blasted from the whole radius and even when
 *    big; anchored ones only from the core. Walk-through bricks (water, teleporters) and
 *    indestructible ones (spawns unless set destructible) are never blasted; shots fly through
 *    walk-through bricks.
 *
 * Speeds follow the JK2 numbers scaled to the figure (about 0.083 studs per JK2 unit): blaster
 * 2300 u/s -> ~190 studs/s, rocket 900 u/s -> ~75 studs/s, splash radius 160 u -> ~13 studs
 * (we use a tighter 7-stud blast for brick-scale play).
 */
import { activeSettings } from './teams';
import * as THREE from 'three';
import { pickGrid } from '../edit/picking';
import { Brick, PLATE_HEIGHT, footprint, defaultSurfaces } from '../world/brick';
import { World, brickBox } from '../world/world';
import { isDestructible } from '../world/specials';
import { meshBricks } from '../render/chunkMesher';
import { LoopHandle, loop, play as sound } from '../audio/sounds';

export type RGB = [number, number, number];

const BOLT_SPEED = 190;
const ROCKET_SPEED = 75;
const BLAST_RADIUS = 7;
const BLAST_DAMAGE = 70;
const BLAST_PUSH = 120;

interface Shot {
  kind: 'bolt' | 'rocket';
  obj: THREE.Object3D;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  life: number;
  color: RGB;
  smokeT: number;
  /** Rocket flight sound. */
  hiss?: LoopHandle;
  /** Who fired it (undefined = the local player); figure hits skip the shooter. */
  owner?: unknown;
}

/**
 * Figure hit test for a shot (NPCs, play/npcs.ts): the first figure along `dir` from `from` within
 * `len` that the shot can hit, or null. `hit` applies the damage.
 */
export type FigureHitTest = (from: THREE.Vector3, dir: THREE.Vector3, len: number, owner: unknown) => { t: number; hit(kind: 'bolt' | 'rocket'): void } | null;
/** Splash from an explosion (besides the player's, which goes to the constructor callback). */
export type ExplosionHook = (at: THREE.Vector3, radius: number, damage: number, push: number, owner: unknown) => void;

interface Fx {
  obj: THREE.Object3D;
  t: number;
  life: number;
  update(f: Fx, k: number, dt: number): void;
}

interface Debris {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  t: number;
  /** Half height, roughly (how far the centre stays above what it lands on). */
  r: number;
  bounces: number;
}

function boltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const g = c.getContext('2d')!;
  // white-hot core fading to transparent edges; colour comes from the material tint
  const gr = g.createLinearGradient(0, 0, 32, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  gr.addColorStop(0.5, 'rgba(255,255,255,1)');
  gr.addColorStop(0.65, 'rgba(255,255,255,0.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.roundRect(0, 4, 32, 120, 16);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Push of a blaster bolt on the brick it hits (mass x studs/s; a 2 x 4 brick is about 1). */
export const BOLT_IMPULSE = 22;

export class Projectiles {
  readonly group = new THREE.Group();
  private shots: Shot[] = [];
  private fx: Fx[] = [];
  private debris: Debris[] = [];
  private boltGeo: THREE.BufferGeometry;
  private boltTex = boltTexture();
  private smokeGeo = new THREE.OctahedronGeometry(0.35, 0);
  private fireGeo = new THREE.OctahedronGeometry(1, 1);
  /** Bricks blasted off and waiting to come back: brick + time left. */
  private blasted: { b: Brick; t: number }[] = [];
  /**
   * Brick physics (physics/physics.ts) takes explosions while play runs: return true when handled,
   * and the fake debris below is skipped. Splash damage and knockback still go to onExplosion.
   */
  blastHandler: ((at: THREE.Vector3, radius: number) => boolean) | null = null;
  /** Moving brick bodies along a shot's path (they are not in the grid). */
  extraHit: ((ray: THREE.Ray, maxDist: number) => { point: THREE.Vector3; t: number; brickId?: number } | null) | null = null;
  /** A bolt hit a brick (grid or moving body): push it (physics hitBrick). Not on online members' visual shots. */
  brickHit: ((id: number, point: THREE.Vector3, dir: THREE.Vector3, impulse: number) => void) | null = null;
  /** Figures shots can hit (NPCs); checked before bricks along each step. */
  figureHit: FigureHitTest | null = null;
  /** Called for every explosion with its splash (NPCs). */
  readonly explosionHooks: ExplosionHook[] = [];
  /**
   * Online member (netplay): shots and explosions are only drawn; the host's own shots do the
   * damage and its brick physics the blasting.
   */
  visualOnly = false;
  /** Told about every shot fired here (the host relays them to the members). */
  onFire: ((kind: 'bolt' | 'rocket', from: THREE.Vector3, dir: THREE.Vector3, color: RGB, owner: unknown) => void) | null = null;

  constructor(
    private world: World,
    private brickMaterial: THREE.Material,
    private onBlastBricks: (removed: Brick[], restored: Brick[]) => void,
    /** Splash on the player; `owner` = who fired (undefined = the local player). */
    private onExplosion: (at: THREE.Vector3, radius: number, damage: number, push: number, owner?: unknown) => void,
  ) {
    // the plus-shaped bolt: two crossed quads along +Z
    const a = new THREE.PlaneGeometry(0.5, 3.0);
    a.rotateX(-Math.PI / 2);
    const b = a.clone();
    b.rotateZ(Math.PI / 2);
    const merged = new THREE.BufferGeometry();
    const pa = a.getAttribute('position').array as Float32Array;
    const pb = b.getAttribute('position').array as Float32Array;
    const ua = a.getAttribute('uv').array as Float32Array;
    merged.setAttribute('position', new THREE.Float32BufferAttribute([...pa, ...pb], 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute([...ua, ...ua], 2));
    const ia = [...(a.index!.array as Uint16Array)];
    merged.setIndex([...ia, ...ia.map((i) => i + 4)]);
    this.boltGeo = merged;
  }

  /** True while blasted bricks are out of the world (the level shouldn't be saved meanwhile). */
  /** Remove every shot, explosion and piece of debris, and forget blasted bricks (leaving play: the level is restored separately). */
  clearAll() {
    for (const s of this.shots) {
      s.hiss?.stop();
      this.group.remove(s.obj);
      if (s.kind === 'bolt') ((s.obj as THREE.Mesh).material as THREE.Material).dispose();
      else (s.obj as THREE.Mesh).geometry.dispose();
    }
    for (const f of this.fx) {
      this.group.remove(f.obj);
      ((f.obj as THREE.Mesh).material as THREE.Material).dispose?.();
    }
    for (const d of this.debris) {
      this.group.remove(d.mesh);
      d.mesh.geometry.dispose();
    }
    this.shots = [];
    this.fx = [];
    this.debris = [];
    this.blasted = [];
  }

  /** Put every blasted brick back now (leaving play mode: the edited level is never lost). */
  restoreAll() {
    const back = this.blasted.filter((x) => this.world.fits(brickBox(x.b))).map((x) => x.b);
    this.blasted = [];
    if (back.length) this.onBlastBricks([], back);
  }

  get busy() {
    return this.blasted.length > 0;
  }

  /** Bricks blasted off and not back yet (saving a snapshot puts them back). */
  blastedBricks(): Brick[] {
    return this.blasted.map((x) => x.b);
  }

  fire(kind: 'bolt' | 'rocket', from: THREE.Vector3, dir: THREE.Vector3, color: RGB, owner?: unknown) {
    const d = dir.clone().normalize();
    this.onFire?.(kind, from, d, color, owner);
    let obj: THREE.Object3D;
    if (kind === 'bolt') {
      const mat = new THREE.MeshBasicMaterial({
        map: this.boltTex,
        color: new THREE.Color(color[0] / 255, color[1] / 255, color[2] / 255),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      obj = new THREE.Mesh(this.boltGeo, mat);
      sound('weapon/blaster_fire', { at: from });
    } else {
      obj = this.rocketMesh(color);
      sound('weapon/rocket_fire', { at: from });
    }
    obj.position.copy(from);
    obj.lookAt(from.clone().add(d));
    this.group.add(obj);
    this.shots.push({ kind, obj, pos: from.clone(), dir: d, life: kind === 'bolt' ? 2 : 6, color, smokeT: 0, owner, hiss: kind === 'rocket' ? loop('weapon/rocket_flight', { at: from }) : undefined });
  }

  /** A 1x4 brick (one brick tall), centred on its own origin, long axis along +Z. */
  private rocketMesh(color: RGB): THREE.Mesh {
    const w = new World();
    w.palette = [{ name: 'Weapon', rgb: color }];
    const m = meshBricks(w, [{ id: 1, type: 'brick', x: 0, y: 0, z: 0, sx: 1, sy: 3, sz: 4, rot: 0, color: 0, opacity: 1, surfaces: defaultSurfaces(), locked: false }], false);
    const a = m.opaque!;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.nrm, 3));
    g.setAttribute('aTangent', new THREE.BufferAttribute(a.tan, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(a.col, 4, true));
    g.setAttribute('aSurface', new THREE.BufferAttribute(a.surf, 1));
    g.setAttribute('aFaceUV', new THREE.BufferAttribute(a.fuv, 4));
    g.setIndex(new THREE.BufferAttribute(a.idx, 1));
    g.translate(-0.5, -0.6, -2);
    return new THREE.Mesh(g, this.brickMaterial);
  }

  update(dt: number) {
    // ---- shots
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      const step = (s.kind === 'bolt' ? BOLT_SPEED : ROCKET_SPEED) * dt;
      const ray = new THREE.Ray(s.pos.clone(), s.dir);
      let hit = pickGrid(this.world, ray, step + 0.3, undefined, true);
      const ex = this.extraHit?.(ray, step + 0.3);
      let hitId = hit?.brick?.id ?? -1;
      if (ex && (!hit || ex.t < hit.t)) {
        hit = { brick: null, cell: [0, 0, 0], normal: [0, 1, 0], point: ex.point, t: ex.t, plane: 0, at: [0, 0, 0], lattice: [0, 0, 0], studFace: false };
        hitId = ex.brickId ?? -1;
      }
      s.life -= dt;
      const fig = this.figureHit?.(s.pos, s.dir, hit ? hit.t : step + 0.3, s.owner) ?? null;
      if (fig) {
        const at = s.pos.clone().addScaledVector(s.dir, fig.t);
        s.hiss?.stop();
        if (s.kind === 'bolt') {
          this.spark(at, s.color);
          fig.hit('bolt');
        } else this.explode(at, s.owner);
        this.group.remove(s.obj);
        if (s.kind === 'bolt') ((s.obj as THREE.Mesh).material as THREE.Material).dispose();
        else (s.obj as THREE.Mesh).geometry.dispose();
        this.shots.splice(i, 1);
        continue;
      }
      if (hit || s.life <= 0) {
        const at = hit ? hit.point.clone() : s.pos.clone();
        s.hiss?.stop();
        if (s.kind === 'bolt') {
          if (hit) this.spark(at, s.color);
          if (hit?.brick) sound('brick/hit', { at, volume: 0.6 });
          if (hitId >= 0 && !this.visualOnly) this.brickHit?.(hitId, at, s.dir, BOLT_IMPULSE);
        } else this.explode(at, s.owner);
        this.group.remove(s.obj);
        if (s.kind === 'bolt') ((s.obj as THREE.Mesh).material as THREE.Material).dispose();
        else (s.obj as THREE.Mesh).geometry.dispose();
        this.shots.splice(i, 1);
        continue;
      }
      s.pos.addScaledVector(s.dir, step);
      s.obj.position.copy(s.pos);
      s.hiss?.setPos(s.pos);
      if (s.kind === 'rocket') {
        s.obj.rotateZ(dt * 6); // slow spin
        s.smokeT -= dt;
        if (s.smokeT <= 0) {
          s.smokeT = 0.03;
          this.smoke(s.pos.clone().addScaledVector(s.dir, -2.2));
        }
      }
    }

    // ---- effects
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      f.update(f, k, dt);
      if (f.t >= f.life) {
        this.group.remove(f.obj);
        ((f.obj as THREE.Mesh).material as THREE.Material).dispose?.();
        this.fx.splice(i, 1);
      }
    }

    // ---- flying debris (blasted bricks), then their return
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.t += dt;
      d.vel.y -= 196.2 * 0.35 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      // land on whatever is below: clack and bounce (a few times, losing energy)
      if (d.vel.y < 0) {
        const p = d.mesh.position;
        const floor = this.world.groundHeight(Math.floor(p.x), Math.floor(p.z), Math.floor(p.x), Math.floor(p.z), Math.floor((p.y + d.r) / PLATE_HEIGHT)) + d.r;
        if (p.y < floor) {
          p.y = floor;
          if (d.bounces < 3 && d.vel.y < -6) sound('brick/debris_land', { at: p, volume: Math.min(1, -d.vel.y / 40) });
          d.bounces++;
          d.vel.y *= -0.35;
          d.vel.x *= 0.6;
          d.vel.z *= 0.6;
          d.spin.multiplyScalar(0.6);
        }
      }
      if (d.t > 3) {
        this.group.remove(d.mesh);
        d.mesh.geometry.dispose();
        this.debris.splice(i, 1);
      }
    }
    const back: Brick[] = [];
    for (let i = this.blasted.length - 1; i >= 0; i--) {
      this.blasted[i].t -= dt;
      if (this.blasted[i].t <= 0 && this.world.fits(brickBox(this.blasted[i].b))) {
        back.push(this.blasted[i].b);
        this.blasted.splice(i, 1);
      }
    }
    if (back.length) this.onBlastBricks([], back);
  }

  private spark(at: THREE.Vector3, color: RGB) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color[0] / 255, color[1] / 255, color[2] / 255), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const m = new THREE.Mesh(this.fireGeo, mat);
    m.position.copy(at);
    this.group.add(m);
    this.fx.push({ obj: m, t: 0, life: 0.18, update: (f, k) => { f.obj.scale.setScalar(0.2 + 0.5 * k); mat.opacity = 1 - k; } });
    sound('weapon/bolt_hit', { at });
  }

  private smoke(at: THREE.Vector3) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xbdbdbd, transparent: true, opacity: 0.6, depthWrite: false });
    const m = new THREE.Mesh(this.smokeGeo, mat);
    m.position.copy(at);
    this.group.add(m);
    this.fx.push({ obj: m, t: 0, life: 0.7, update: (f, k) => { f.obj.scale.setScalar(0.6 + 1.6 * k); mat.opacity = 0.55 * (1 - k); f.obj.position.y += 0.02; } });
  }

  /**
   * The look and sound of an explosion, scaled to a brick of `size` studs, with no blast: nothing
   * is pushed, damaged or knocked loose (the Deleter's puff).
   */
  poof(at: THREE.Vector3, size: number) {
    sound('weapon/explosion', { at, volume: 0.55 });
    const s = THREE.MathUtils.clamp(size, 1, 8);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, depthWrite: false });
    const m = new THREE.Mesh(this.fireGeo, mat);
    m.position.copy(at);
    this.group.add(m);
    this.fx.push({ obj: m, t: 0, life: 0.35, update: (f, k) => { f.obj.scale.setScalar(0.4 * s + 0.9 * s * Math.sqrt(k)); mat.opacity = 1 - k; mat.color.setRGB(1, 0.85 - 0.5 * k, 0.3 - 0.3 * k); } });
    const n = Math.min(6, 2 + Math.round(s));
    for (let i = 0; i < n; i++) this.smoke(at.clone().add(new THREE.Vector3((Math.random() - 0.5) * s, Math.random() * s * 0.6, (Math.random() - 0.5) * s)));
  }

  explode(at: THREE.Vector3, owner?: unknown) {
    sound('weapon/explosion', { at });
    // fireball: orange core, yellow flash, then grey smoke
    const mat = new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, depthWrite: false });
    const m = new THREE.Mesh(this.fireGeo, mat);
    m.position.copy(at);
    this.group.add(m);
    this.fx.push({ obj: m, t: 0, life: 0.45, update: (f, k) => { f.obj.scale.setScalar(1 + (BLAST_RADIUS * 0.6) * Math.sqrt(k)); mat.opacity = 1 - k; mat.color.setRGB(1, 0.85 - 0.5 * k, 0.3 - 0.3 * k); } });
    for (let i = 0; i < 6; i++) this.smoke(at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3)));
    if (this.visualOnly) return; // the host blasts the bricks and deals the splash
    if (this.blastHandler?.(at, BLAST_RADIUS)) {

      this.onExplosion(at, BLAST_RADIUS, BLAST_DAMAGE, BLAST_PUSH, owner);
      for (const h of this.explosionHooks) h(at, BLAST_RADIUS, BLAST_DAMAGE, BLAST_PUSH, owner);
      return;
    }

    // blast loose bricks off as debris; they come back after a while
    const removed: Brick[] = [];
    const R = BLAST_RADIUS * 0.45;
    for (const b of [...this.world.bricks.values()]) {
      if (b.locked || !isDestructible(b)) continue;
      const loose = b.anchored === false;
      const [fx, fy, fz] = footprint(b);
      if (fx * fz >= 64 && !loose) continue; // anchored baseplates and big slabs stay put
      const c = new THREE.Vector3(b.x + fx / 2, (b.y + fy / 2) * PLATE_HEIGHT, b.z + fz / 2);
      const d = c.distanceTo(at);
      if (d > (loose ? BLAST_RADIUS : R) + Math.max(fx, fz) / 2) continue;
      removed.push(b);
      const mesh = this.rocketLikeMesh(b);
      mesh.position.copy(c);
      const away = c.clone().sub(at).normalize();
      if (!Number.isFinite(away.x)) away.set(0, 1, 0);
      this.group.add(mesh);
      this.debris.push({
        mesh,
        vel: away.multiplyScalar(30 + Math.random() * 25).add(new THREE.Vector3(0, 25 + Math.random() * 20, 0)),
        spin: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
        t: 0,
        r: Math.max(0.2, Math.min(fx, fy * PLATE_HEIGHT, fz) / 2),
        bounces: 0,
      });
    }
    if (removed.length) {
      sound('brick/clatter', { at });
      // level/host setting: seconds until they come back (0 = never while playing; restoreAll on leaving play)
      const regen = activeSettings().brickRegen;
      for (const b of removed) this.blasted.push({ b: { ...b, surfaces: [...b.surfaces] as Brick['surfaces'] }, t: regen > 0 ? regen + Math.random() * 3 : Infinity });
      this.onBlastBricks(removed, []);
    }
    this.onExplosion(at, BLAST_RADIUS, BLAST_DAMAGE, BLAST_PUSH, owner);
    for (const h of this.explosionHooks) h(at, BLAST_RADIUS, BLAST_DAMAGE, BLAST_PUSH, owner);
  }

  /** A loose mesh of one brick, centred on its middle (for debris). */
  private rocketLikeMesh(b: Brick): THREE.Mesh {
    const w = new World();
    w.palette = this.world.palette;
    const m = meshBricks(w, [{ ...b, x: 0, y: 0, z: 0 }], false);
    const a = m.opaque ?? m.alpha!;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.nrm, 3));
    g.setAttribute('aTangent', new THREE.BufferAttribute(a.tan, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(a.col, 4, true));
    g.setAttribute('aSurface', new THREE.BufferAttribute(a.surf, 1));
    g.setAttribute('aFaceUV', new THREE.BufferAttribute(a.fuv, 4));
    g.setIndex(new THREE.BufferAttribute(a.idx, 1));
    const [fx, fy, fz] = footprint(b);
    g.translate(-fx / 2, (-fy * PLATE_HEIGHT) / 2, -fz / 2);
    return new THREE.Mesh(g, this.brickMaterial);
  }
}
