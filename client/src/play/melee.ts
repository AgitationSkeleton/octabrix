/**
 * Melee blades against bricks.
 *
 * After the figure is posed each frame, every blade of the held weapon is taken as a segment in
 * world space (hilt end to tip). The swept area between last frame's segment and this frame's is
 * sampled with a few interpolated segments, and each one is walked through the brick grid with the
 * same voxel traversal the editor's picking uses (edit/picking.ts), from the hilt toward the tip.
 * This is the JK2 / JKA scheme (docs/research/combat-jk2-q3.md, section 7): trace base to tip; on
 * contact, connect the previous contact point to this one.
 *
 *  - Beam sabers burn: on contact, a strip is laid from the last contact point to this one on the
 *    same brick face (render/burnMarks.ts), with orange sparks, a glow and a sizzle. Contact is
 *    tested whenever a saber is lit, not only mid-swing (a blade resting against a wall burns too).
 *  - Swords (sword, cutlass) glance off: the first brick a swinging blade hits throws sparks and
 *    brick chips, the swing is cut short, and the figure stumbles back (knockback + a short stagger
 *    pose, during which it can't steer or attack). JKA's sabers with the bounceOnWalls flag do the
 *    same thing: a wall hit in an attack turns the swing into a broken parry.
 *
 * Effects are pooled (meleeFx.ts) and marks capped (burnMarks.ts), so a long fight costs nothing new.
 */
import * as THREE from 'three';
import type { Character } from '../character/character';
import { ACTION_CLIPS, AnimCtx, E, aim, blend, ease, holdPose } from '../character/animation';
import { pickGrid } from '../edit/picking';
import type { World } from '../world/world';
import type { Brick } from '../world/brick';
import { BurnMarks } from '../render/burnMarks';
import { play } from '../audio/sounds';
import { ImpactFx } from './meleeFx';
import type { PlayMode } from './controller';

type Seg = [[number, number, number], [number, number, number]];
interface BladeDef {
  kind: 'saber' | 'sword';
  /** Blade segments in grip (hand) space: hilt end, tip. */
  segs: Seg[];
}

/*
 * Grip-space blade lines, read off the tool models (character/accessories/tools.ts): blades run
 * along +Y and every held melee tool is pushed 0.40 forward of the fist (`outside`). The double saber
 * is turned a quarter about Z, so its blades run along -X (first) and +X (second).
 */
const Z = 0.4;
export const BLADES: Record<string, BladeDef> = {
  'tool-beam-saber': { kind: 'saber', segs: [[[0, 0.44, Z], [0, 2.75, Z]]] },
  'tool-double-beam-saber': {
    kind: 'saber',
    segs: [
      [[-0.64, 0, Z], [-2.6, 0, Z]],
      [[0.64, 0, Z], [2.6, 0, Z]],
    ],
  },
  'tool-sword': { kind: 'sword', segs: [[[0, 0.5, Z], [0, 2.86, Z]]] },
  // the cutlass curves back toward the holder a little
  'tool-cutlass': { kind: 'sword', segs: [[[0, 0.4, Z], [0, 2.85, Z - 0.5]]] },
};

/** Sword swings that can glance off a brick. */
const SWORD_ATTACKS = new Set(['slash', 'overhead', 'lunge']);

// ---- the stagger pose (registered as an action clip so the animator plays it like any other) ----
const STAGGER_TIME = 0.4;
ACTION_CLIPS.stagger = {
  duration: () => STAGGER_TIME,
  sample(t: number, c: AnimCtx) {
    const u = t / STAGGER_TIME;
    // snaps in, then eases back to the hold
    const k = u < 0.18 ? ease.out(u / 0.18) : 1 - ease.inOut((u - 0.18) / 0.82);
    const hold = holdPose(c);
    // tool arm thrown up and out by the rebound, blade tipped back
    const thrown = aim(new THREE.Vector3(0.45, 0.55, 0.35).normalize(), new THREE.Vector3(0.25, 0.85, -0.45).normalize());
    return {
      abs: blend(hold, { rightShoulder: thrown.arm, hand: thrown.hand }, k),
      add: {
        rot: new THREE.Vector3(-0.24 * k, 0.15 * k, 0),
        neck: E(-0.28 * k),
        leftShoulder: E(-0.6 * k, 0, -0.45 * k),
        pos: new THREE.Vector3(0, 0, -0.12 * k),
      },
    };
  },
};

/** Moving brick bodies and brick impulses (physics), for blades. */
export interface MeleeBricks {
  /** The nearest brick of a moving body along a ray within len: distance, world point and its record. */
  ray(ray: THREE.Ray, len: number): { t: number; point: THREE.Vector3; brick: Brick } | null;
  /** A blade hit brick `id` (grid or body) at `point` going `dir`: push it (physics hitBrick). */
  hit(id: number, point: THREE.Vector3, dir: THREE.Vector3, impulse: number): void;
}

export interface MeleeDeps {
  world: World;
  player: Character;
  play: PlayMode;
  marks: BurnMarks;
  fx: ImpactFx;
  bricks?: MeleeBricks | null;
}

/** Impulse of a sword glancing off a brick, and of a saber biting in (mass x studs/s; a 2 x 4 brick is about 1). */
export const SWORD_IMPULSE = 30;
const SABER_IMPULSE = { base: 6, perSpeed: 0.3, max: 30, every: 0.12 };

/** Knockback speed (studs/s) and stagger time of a sword glancing off a brick. */
export const STUMBLE = { speed: 13, up: 6, time: 0.35 };

interface Contact {
  brick: number;
  normal: [number, number, number];
  p: THREE.Vector3;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _c = new THREE.Vector3();
const _ray = new THREE.Ray();

export class Melee {
  /** Last frame's blade segments in world space (per blade index). */
  private prev: ([THREE.Vector3, THREE.Vector3] | null)[] = [];
  private contact: (Contact | null)[] = [];
  private sparkT: number[] = [];
  /** When each blade last pushed a brick (saber contact pushes in pulses). */
  private pushT: number[] = [];
  private prevTool: string | null = null;
  private clock = 0;
  /** Counters for tests and the debug overlay. */
  stats = { saberContacts: 0, marks: 0, swordHits: 0, stumbles: 0 };

  constructor(private d: MeleeDeps) {}

  reset() {
    this.prev = [];
    this.contact = [];
  }

  update(dt: number) {
    const { play: pm, player } = this.d;
    this.clock += dt;
    const tool = player.heldTool;
    const def = tool ? BLADES[tool] : undefined;
    if (!pm.active || pm.dead > 0 || !def || tool !== this.prevTool) {
      this.prevTool = tool;
      this.reset();
      if (!def || !pm.active) return;
    }
    const action = pm.animator.actionName;
    const swordSwing = def.kind === 'sword' && !!action && SWORD_ATTACKS.has(action);
    player.hand.updateWorldMatrix(true, false);
    const lit = def.kind === 'saber' && tool === 'tool-double-beam-saber' ? pm.animator.ctx.blades : def.segs.length;
    for (let i = 0; i < def.segs.length; i++) {
      const [s0, s1] = def.segs[i];
      const a1 = new THREE.Vector3(...s0).applyMatrix4(player.hand.matrixWorld);
      const b1 = new THREE.Vector3(...s1).applyMatrix4(player.hand.matrixWorld);
      const prev = this.prev[i];
      this.prev[i] = [a1, b1];
      if (i >= lit) {
        this.contact[i] = null;
        continue;
      }
      if (def.kind === 'sword' && !swordSwing) continue;
      const a0 = prev ? prev[0] : a1;
      const b0 = prev ? prev[1] : b1;
      const travel = Math.max(a0.distanceTo(a1), b0.distanceTo(b1));
      const steps = Math.min(8, Math.max(1, Math.ceil(travel / 0.25)));
      const speed = dt > 0 ? travel / dt : 0;
      for (let k = 1; k <= steps; k++) {
        const f = k / steps;
        _a.lerpVectors(a0, a1, f);
        _b.lerpVectors(b0, b1, f);
        _d.subVectors(_b, _a);
        const len = _d.length();
        if (len < 1e-3) continue;
        _ray.set(_a, _d.divideScalar(len));
        // walk-through bricks (water, teleporters) do not stop a blade
        const hit = pickGrid(this.d.world, _ray, len, undefined, true);
        // only bricks count (not the ground plane), and not a hilt already buried in one
        const ok = hit && hit.brick && hit.t > 0 ? hit : null;
        // where the blade is going: it pushes what it hits that way
        const motion = new THREE.Vector3().subVectors(b1, b0).add(_c.subVectors(a1, a0)).setY(0);
        if (motion.lengthSq() < 1e-6) motion.set(Math.sin(pm.facing), 0, Math.cos(pm.facing));
        motion.normalize();
        // a brick of a moving body nearer than the grid
        const body = this.d.bricks?.ray(_ray, ok ? ok.t : len) ?? null;
        if (body && body.t > 0) {
          const n = _ray.direction.clone().negate();
          const normal: [number, number, number] = [Math.round(n.x), Math.round(n.y), Math.round(n.z)];
          if (def.kind === 'sword') {
            this.swordHit(body.brick, normal, body.point);
            this.d.bricks?.hit(body.brick.id, body.point, motion, SWORD_IMPULSE);
            return;
          }
          this.saberBody(i, body.brick, normal, body.point, motion, speed);
          continue;
        }
        if (def.kind === 'sword') {
          if (ok) {
            this.swordHit(ok.brick!, ok.normal, ok.point);
            this.d.bricks?.hit(ok.brick!.id, ok.point, motion, SWORD_IMPULSE);
            return; // the swing is over
          }
        } else {
          this.saberStep(i, ok ? { brick: ok.brick!, normal: ok.normal, p: ok.point } : null, speed);
          if (ok) this.saberPush(i, ok.brick!.id, ok.point, motion, speed);
        }
      }
    }
  }

  private saberStep(i: number, hit: { brick: Brick; normal: [number, number, number]; p: THREE.Vector3 } | null, speed: number) {
    const last = this.contact[i];
    if (!hit) {
      // no contact: the next contact starts a new streak (JK2 clears haveOldPos)
      this.contact[i] = null;
      return;
    }
    const { marks, fx } = this.d;
    const fresh = !last || last.brick !== hit.brick.id || last.normal.join() !== hit.normal.join();
    this.stats.saberContacts++;
    if (!fresh && last && last.p.distanceTo(hit.p) > 0.03 && last.p.distanceTo(hit.p) < 2) {
      if (marks.add(hit.brick, hit.normal, last.p, hit.p)) this.stats.marks++;
      this.contact[i] = { brick: hit.brick.id, normal: hit.normal, p: hit.p.clone() };
    } else if (fresh) this.contact[i] = { brick: hit.brick.id, normal: hit.normal, p: hit.p.clone() };
    // sparks and glow, at most ~25 bursts a second per blade
    if (this.clock - (this.sparkT[i] ?? -1) > 0.04) {
      this.sparkT[i] = this.clock;
      fx.burst('saber', hit.p, hit.normal, null, Math.min(1.4, 0.5 + speed / 40));
    }
    // sizzle while burning (the cue spaces itself out, like JK2's 100 ms wall-hit debounce); a fast
    // blade biting into a new face also clangs
    play('melee/saber_burn', { at: hit.p });
    if (fresh && speed > 12) play('melee/saber_brick', { at: hit.p });
  }

  /** A lit saber against a brick: a push now and then while in contact (loose bricks give way). */
  private saberPush(i: number, id: number, at: THREE.Vector3, dir: THREE.Vector3, speed: number) {
    if (!this.d.bricks || this.clock - (this.pushT[i] ?? -1) < SABER_IMPULSE.every) return;
    this.pushT[i] = this.clock;
    this.d.bricks.hit(id, at, dir, Math.min(SABER_IMPULSE.max, SABER_IMPULSE.base + speed * SABER_IMPULSE.perSpeed));
  }

  /** A lit saber against a brick of a moving body: sparks, sizzle and pushes (no marks on moving bricks). */
  private saberBody(i: number, b: Brick, normal: [number, number, number], at: THREE.Vector3, dir: THREE.Vector3, speed: number) {
    this.contact[i] = null;
    this.stats.saberContacts++;
    if (this.clock - (this.sparkT[i] ?? -1) > 0.04) {
      this.sparkT[i] = this.clock;
      this.d.fx.burst('saber', at, normal, null, Math.min(1.4, 0.5 + speed / 40));
    }
    play('melee/saber_burn', { at });
    this.saberPush(i, b.id, at, dir, speed);
  }

  private swordHit(b: Brick, normal: [number, number, number], at: THREE.Vector3) {
    const { play: pm, fx, world } = this.d;
    this.stats.swordHits++;
    this.stats.stumbles++;
    const rgb = world.palette[b.color]?.rgb ?? [160, 160, 160];
    fx.burst('sword', at, normal, rgb as [number, number, number], 1.2);
    play('melee/sword_brick', { at });
    play('brick/hit', { at, volume: 0.7 });
    play('player/stumble', { at: pm.pos, volume: 0.6 });
    // knockback away from the contact point (or straight back), then stagger
    const away = new THREE.Vector3(pm.pos.x - at.x, 0, pm.pos.z - at.z);
    if (away.lengthSq() < 1e-4) away.set(-Math.sin(pm.facing), 0, -Math.cos(pm.facing));
    away.normalize();
    pm.vel.x = away.x * STUMBLE.speed;
    pm.vel.z = away.z * STUMBLE.speed;
    if (pm.grounded) {
      pm.vel.y = STUMBLE.up;
      pm.grounded = false;
    }
    pm.stun = STUMBLE.time;
    pm.animator.stopAction();
    pm.animator.action('stagger', { fade: 0.03 });
    this.reset();
  }
}

// ---------------------------------------------------------------------------------------------

export interface CombatFxDeps {
  scene: THREE.Scene;
  world: World;
  player: Character;
  play: PlayMode;
  /** The chunk renderer: its removed() / reset() tell us when marked bricks go away. */
  chunks: { removed(b: Brick): void; reset(): void };
  /** Drawing-buffer height in pixels (particle sizes). */
  viewHeight?: () => number;
  /** Moving bodies and brick impulses (physics). */
  bricks?: MeleeBricks;
}

/**
 * Set up burn marks, impact effects and blade contact; returns test hooks. Call once at start.
 * Sounds are wired separately (audio/gameSounds.ts).
 */
export function installCombatFx(d: CombatFxDeps) {
  const marks = new BurnMarks();
  const fx = new ImpactFx(d.viewHeight);
  d.scene.add(marks.mesh, fx.group);
  const melee = new Melee({ world: d.world, player: d.player, play: d.play, marks, fx, bricks: d.bricks });
  // marks go with their brick: removed, moved (lift = remove), changed (update = remove + add)
  const removed = d.chunks.removed.bind(d.chunks);
  d.chunks.removed = (b: Brick) => {
    marks.clearBrick(b.id);
    removed(b);
  };
  const reset = d.chunks.reset.bind(d.chunks);
  d.chunks.reset = () => {
    marks.clearAll();
    reset();
  };
  d.play.posedHooks.push((dt) => {
    melee.update(dt);
    marks.update(dt);
    fx.update(dt);
  });
  // effects keep fading when play mode is frozen or the player is dead (no posed calls then)
  let last = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!d.play.active || d.play.dead > 0) {
      marks.update(dt);
      fx.update(dt);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return {
    marks,
    fx,
    melee,
    /** World-space blade segments of the held weapon right now (tests). */
    blades(): number[][][] {
      const def = d.player.heldTool ? BLADES[d.player.heldTool] : undefined;
      if (!def) return [];
      d.player.hand.updateWorldMatrix(true, false);
      return def.segs.map((s) => s.map((p) => new THREE.Vector3(...p).applyMatrix4(d.player.hand.matrixWorld).toArray()));
    },
    /** Lay a test burn streak on brick `id` (review renders). */
    testMark(id: number, normal: [number, number, number], from: number[], to: number[]) {
      const b = d.world.bricks.get(id);
      return b ? marks.add(b, normal, new THREE.Vector3(...from), new THREE.Vector3(...to)) : false;
    },
    /** Advance only the marks / effects clocks (review renders of the cooling). */
    ageFx(dt: number) {
      marks.update(dt);
      fx.update(dt);
    },
  };
}
