/**
 * Special bricks in play mode, plus the glue that wires them into the editor and renderer.
 *
 * Touch rule: the figure's box (1.9 x 5.2 x 1.9 studs) touches a brick when it overlaps the brick's
 * box grown by a hair, so standing on a pad counts. Touches are checked after every fixed
 * controller step (deterministic, so the test hooks can drive them with advance()).
 *
 *  Spawn       players start and respawn on a spawn of their team, else a neutral one, else any.
 *  Lava        damage per second while touching, or death at once when set to instant kill.
 *  Water       swimming: slow movement, low gravity, slow sinking; hold jump to swim up.
 *  Jump pad    sets the upward speed to its force.
 *  Health pad  heals once, then is red for its cooldown.
 *  Teleporter  entering an entrance sends you to the next exit on the same channel (both-way pads
 *              count as either); you must step off teleporters before the next jump.
 *  Item pickup gives its item (added to the hotbar, put in hand), then regenerates.
 *  Vehicle seat walking onto it sits you down; jump to get up (step off before sitting again).
 *               Seats in moving (loose) builds are handled by physics/physics.ts, which drives them.
 */
import * as THREE from 'three';
import type { PlayHooks, PlayMode } from './controller';
import type { Character } from '../character/character';
import { E } from '../character/animation';
import { Brick, BrickData, PLATE_HEIGHT, defaultSurfaces, footprint } from '../world/brick';
import { Col } from '../world/palette';
import { loadBinary, saveBinary } from '../world/levelFormat';
import { World } from '../world/world';
import { Team, facingOfDir, prop } from '../world/specials';
import { EditSession } from '../edit/session';
import { ToolManager } from '../edit/tools';
import { SpecialsRenderer } from '../render/specialsRenderer';
import type { SharedUniforms } from '../render/ffMaterial';
import { openConfigPanel } from '../ui/configPanel';
import { accessoryById } from '../character/registry';
import { carrying, clearGranted, grantItem, grantedItems } from './hotbar';
import * as kin from './kinematic';

const R = 0.95;
const H = 5.2;
const TOUCH = 0.06;
/** How far the figure's feet sit below the seat top when seated (legs forward, bottom on the seat). */
const SIT_DROP = 1.55;

export interface SpecialsDeps {
  world: World;
  session: EditSession;
  tools: ToolManager;
  scene: THREE.Scene;
  shared: SharedUniforms;
  opaqueMat: THREE.Material;
  alphaMat: THREE.Material;
  player: Character;
  status(msg: string): void;
}

/** Something a special brick did in play mode, for sounds and effects (play/specialFx.ts). */
export type SpecialEvent =
  | { type: 'teleport'; from: Brick; to: Brick; /** Someone else (an NPC) went: the exit sounds where it is. */ other?: boolean }
  | { type: 'jump' | 'heal' | 'healReady' | 'pickup' | 'pickupReturn' | 'sit' | 'stand' | 'spawn'; brick: Brick };

export class Specials {
  readonly renderer: SpecialsRenderer;
  /** The local player's team (teams arrive with the game settings stream). */
  team: Team = 'neutral';
  private play: PlayMode | null = null;
  private wasActive = false;
  private padCooldown = new Map<number, number>();
  private pickupCooldown = new Map<number, number>();
  private teleportArmed = true;
  private seated: number | null = null;
  private seatBlocked: number | null = null;
  private jumpWas = false;
  private swimming = false;
  private spawnTurn = 0;
  /** Log of what happened (tests and the status bar). */
  readonly events: string[] = [];
  /** True while the figure touched harmful lava (damage or instant kill) at the last controller step. */
  lavaContact = false;
  /** Told about every special-brick event (sounds and effects). */
  onEvent: ((e: SpecialEvent) => void) | null = null;
  /**
   * Online (netplay): a member asks the host for pickups and health pads ('member'); the host
   * hands them out and tells everyone ('host', `took`).
   */
  net: { role: 'host' | 'member'; request(kind: 'pickup' | 'pad', id: number): void; took?(kind: 'pickup' | 'pad', id: number, cooldown: number): void } | null = null;
  /** Member: pickups / pads asked for, and how long until asking again. */
  private asked = new Map<number, number>();

  constructor(private d: SpecialsDeps) {
    this.renderer = new SpecialsRenderer(d.world, d.opaqueMat, d.alphaMat);
    d.scene.add(this.renderer.group);
    d.tools.onConfigure = (b) =>
      openConfigPanel({
        brick: b,
        apply: (fn) => d.session.update(b.id, fn),
        status: d.status,
      });
  }

  /** The anchored seat the local player sits on, or null. */
  get seatedId(): number | null {
    return this.seated;
  }

  /** The controller (created after this). */
  attach(play: PlayMode) {

    this.play = play;
  }

  /** Hooks handed to the controller in PlayDeps.specials. */
  readonly playHooks: PlayHooks = {
    modifiers: (pm) => this.modifiers(pm),
    afterStep: (pm, dt) => this.afterStep(pm, dt),
    spawnPoint: () => this.spawnPoint(),
  };

  // ---------------------------------------------------------------- per frame (render loop)

  frame(dt: number) {
    const u = this.d.shared;
    u.uTime.value = (u.uTime.value + dt) % 3600;
    const active = !!this.play?.active;
    u.uPlayMode.value = active ? 1 : 0;
    this.syncActive(active);
    this.renderer.update(dt, {
      pickupReady: (id) => !active || (this.pickupCooldown.get(id) ?? 0) <= 0,
      padReady: (id) => !active || (this.padCooldown.get(id) ?? 0) <= 0,
    });
    if (active && this.seated !== null && this.play!.dead <= 0) this.poseSitting();
  }

  /** Play mode turned on or off since last seen: fresh pad and pickup state, picked-up items dropped. */
  private syncActive(active: boolean) {
    if (active === this.wasActive) return;
    this.wasActive = active;
    this.resetPlayState();
    if (!active) clearGranted();
  }

  private resetPlayState() {
    this.padCooldown.clear();
    this.pickupCooldown.clear();
    this.teleportArmed = true;
    this.seated = null;
    this.seatBlocked = null;
    this.swimming = false;
    this.lavaContact = false;
    this.events.length = 0;
  }

  // ---------------------------------------------------------------- controller hooks

  /**
   * The team game's spawn setup (play/ctfSetup.ts): spawn bricks given to a team for this game and
   * spawn points that are not bricks. Null outside team games.
   */
  teamSetup: { teams: Map<number, Team>; virtual: { team: Team; pos: THREE.Vector3 }[] } | null = null;

  /** The team of a spawn brick in this game (the team setup's override, else its own). */
  spawnTeamOf(b: Brick): Team {
    return this.teamSetup?.teams.get(b.id) ?? (prop<string>(b, 'team') as Team);
  }

  /**
   * A spawn place for `team`: its spawn bricks and virtual spawns, else neutral spawns, else any.
   * 'next' takes them in turn (players), 'random' picks one (bots). Null when the level has none.
   */
  spawnSpot(team: Team, how: 'next' | 'random' = 'next'): { pos: THREE.Vector3; brick: Brick | null; size: [number, number] } | null {
    const all = [...this.d.world.specials.values()].filter((b) => b.kind === 'spawn').sort((a, b) => a.id - b.id);
    type Spot = { pos: THREE.Vector3; brick: Brick | null; size: [number, number] };
    const ofBrick = (b: Brick): Spot => {
      const [fx, fy, fz] = footprint(b);
      const top = b.solid === false ? b.y : b.y + fy;
      return { pos: new THREE.Vector3(b.x + fx / 2, top * PLATE_HEIGHT, b.z + fz / 2), brick: b, size: [fx, fz] };
    };
    const virt = (this.teamSetup?.virtual ?? []).filter((v) => v.team === team && team !== 'neutral').map((v): Spot => ({ pos: v.pos.clone(), brick: null, size: [2, 2] }));
    const mine: Spot[] = [...all.filter((b) => team !== 'neutral' && this.spawnTeamOf(b) === team).map(ofBrick), ...virt];
    const neutral = all.filter((b) => this.spawnTeamOf(b) === 'neutral').map(ofBrick);
    const pool = mine.length ? mine : neutral.length ? neutral : all.map(ofBrick);
    if (!pool.length) return null;
    return how === 'random' ? pool[Math.floor(Math.random() * pool.length)] : pool[this.spawnTurn++ % pool.length];
  }

  private spawnPoint(): { pos: THREE.Vector3; facing: number } | null {
    const s = this.spawnSpot(this.team, 'next');
    if (!s) return null;
    if (s.brick) this.onEvent?.({ type: 'spawn', brick: s.brick });
    return { pos: s.pos, facing: 0 };
  }

  private modifiers(pm: PlayMode) {
    if (this.seated !== null) return { speed: 0, gravity: 0, fall: 0 };
    if (this.swimming) {
      const w = this.touching(pm).find((b) => b.kind === 'water');
      return { speed: w ? Number(prop<number>(w, 'swim')) : 0.55, gravity: 0.22, fall: 0.12 };
    }
    return null;
  }

  /** Special bricks the figure touches right now (cell scan around the figure; no duplicates). */
  touching(pm: PlayMode): Brick[] {
    return this.touchingAt(pm.pos);
  }

  /** Special bricks a figure with its feet at `p` touches (any figure: the player, NPCs). */
  touchingAt(p: THREE.Vector3): Brick[] {
    const w = this.d.world;
    const x0 = Math.floor(p.x - R - TOUCH);
    const x1 = Math.floor(p.x + R + TOUCH);
    const z0 = Math.floor(p.z - R - TOUCH);
    const z1 = Math.floor(p.z + R + TOUCH);
    const y0 = Math.floor((p.y - TOUCH) / PLATE_HEIGHT);
    const y1 = Math.floor((p.y + H + TOUCH) / PLATE_HEIGHT);
    const out: Brick[] = [];
    // every brick in those cells (fine boxes: bricks off the whole-stud grid too), once each
    w.queryBox({ x0: x0 * 5, y0: y0 * 2, z0: z0 * 5, x1: (x1 + 1) * 5, y1: (y1 + 1) * 2, z1: (z1 + 1) * 5 }, (b) => {
      if (b.kind) out.push(b);
    });
    return out;
  }

  private afterStep(pm: PlayMode, dt: number) {
    this.syncActive(true);
    for (const [id, t] of this.asked) {
      if (t - dt <= 0) this.asked.delete(id);
      else this.asked.set(id, t - dt);
    }
    for (const m of [this.padCooldown, this.pickupCooldown])
      for (const [id, t] of m) {
        if (t - dt <= 0) {
          m.delete(id);
          const b = this.d.world.bricks.get(id);
          if (b) this.onEvent?.({ type: m === this.padCooldown ? 'healReady' : 'pickupReturn', brick: b });
        } else m.set(id, t - dt);
      }
    this.lavaContact = false;
    if (pm.dead > 0) {
      this.climb = null;
      return;
    }
    const touch = this.touching(pm);
    const jumpPressed = pm.input.jump && !this.jumpWas;
    this.jumpWas = pm.input.jump;

    // ---- seat
    if (this.seated !== null) {
      const s = this.d.world.bricks.get(this.seated);
      if (!s || s.kind !== 'seat') this.seated = null;
      else if (jumpPressed) {
        this.seated = null;
        this.seatBlocked = s.id;
        const [, fy] = footprint(s);
        pm.pos.y = (s.y + fy) * PLATE_HEIGHT + 0.01;
        pm.vel.y = 50;
        pm.grounded = false;
        this.log(`stand ${s.id}`);
        this.onEvent?.({ type: 'stand', brick: s });
      } else {
        this.placeOnSeat(pm, s);
        return;
      }
    }
    if (this.seatBlocked !== null && !touch.some((b) => b.id === this.seatBlocked)) this.seatBlocked = null;

    let inWater = false;
    let waterTop = -Infinity;
    let onTeleporter = false;
    for (const b of touch) {
      switch (b.kind) {
        case 'lava': {
          // instant kill: one overwhelming hit, so the damage rules (spawn protection, PvP-off /
          // invincible modes) still decide; the death is the normal one (ragdoll, respawn)
          const dmg = prop<boolean>(b, 'instakill') === true ? 1e9 : Number(prop<number>(b, 'damage')) * dt;
          // only harmful lava sizzles on touch (0 damage and no instant kill: harmless, silent)
          if (dmg > 0) this.lavaContact = true;
          if (dmg > 0 && pm.protect <= 0) pm.damage(dmg, { kind: 'world', id: 'lava' });
          break;
        }
        case 'water': {
          // swimming once the chest is under the water's top
          const [, fy] = footprint(b);
          const top = (b.y + fy) * PLATE_HEIGHT;
          waterTop = Math.max(waterTop, top);
          if (pm.pos.y + 2.2 < top) inWater = true;
          break;
        }
        case 'jumppad':
          if (this.onTop(pm, b) && pm.vel.y <= 1) {
            pm.vel.y = Number(prop<number>(b, 'force'));
            pm.grounded = false;
            this.log(`jump ${b.id}`);
            this.onEvent?.({ type: 'jump', brick: b });
          }
          break;
        case 'healpad':
          if ((this.padCooldown.get(b.id) ?? 0) <= 0) {
            if (this.net?.role === 'member') {
              if (!this.asked.has(b.id) && pm.health < 100) {
                this.asked.set(b.id, 0.6);
                this.net.request('pad', b.id);
              }
              break;
            }
            pm.health = Math.min(100, pm.health + Number(prop<number>(b, 'heal')));
            const cd = Math.max(0.05, Number(prop<number>(b, 'cooldown')));
            this.padCooldown.set(b.id, cd);
            this.log(`heal ${b.id}`);
            this.onEvent?.({ type: 'heal', brick: b });
            this.net?.took?.('pad', b.id, cd);
          }
          break;
        case 'pickup':
          if ((this.pickupCooldown.get(b.id) ?? 0) <= 0) {
            if (this.net?.role === 'member') {
              const item = String(prop<string>(b, 'item'));
              if (!this.asked.has(b.id) && accessoryById(item) && !carrying(item)) {
                this.asked.set(b.id, 0.6);
                this.net.request('pickup', b.id);
              }
              break;
            }
            if (this.pickUp(pm, b)) this.net?.took?.('pickup', b.id, this.pickupCooldown.get(b.id) ?? 0);
          }
          break;
        case 'teleporter':
          onTeleporter = true;
          if (this.teleportArmed && prop<string>(b, 'role') !== 'exit') {
            const dest = this.destination(b);
            if (dest) {
              this.onEvent?.({ type: 'teleport', from: b, to: dest });
              this.teleportTo(pm, dest);
              this.teleportArmed = false;
              this.log(`teleport ${b.id}->${dest.id}`);
              return;
            }
          }
          break;
        case 'seat':
          if (this.seatBlocked !== b.id && this.onTop(pm, b) && pm.vel.y <= 0.5) {
            this.seated = b.id;
            this.log(`sit ${b.id}`);
            this.onEvent?.({ type: 'sit', brick: b });
            this.placeOnSeat(pm, b);
            return;
          }
          break;
      }
    }
    if (!onTeleporter) this.teleportArmed = true;
    this.swimming = inWater;
    if (this.climbOut(pm, waterTop, dt)) return;
    if (inWater && pm.input.jump) pm.vel.y = Math.max(pm.vel.y, 16); // swim up
  }

  /** Climbing out of water: the ledge being climbed onto and how long the climb may still take. */
  private climb: { dx: number; dz: number; top: number; t: number } | null = null;

  /**
   * Holding jump at the water's surface next to a bank or brick at most one brick above the water
   * (kinematic CLIMB_OUT): a hop up and onto it, as the figure cannot step up while swimming. True
   * while climbing (no swimming up meanwhile).
   */
  private climbOut(pm: PlayMode, waterTop: number, dt: number): boolean {
    const c = this.climb;
    if (c) {
      c.t -= dt;
      // over the edge: carry on onto it (the keys may be let go)
      if (pm.pos.y >= c.top - 0.05) {
        const along = pm.vel.x * c.dx + pm.vel.z * c.dz;
        if (along < 7) {
          pm.vel.x += c.dx * (7 - along);
          pm.vel.z += c.dz * (7 - along);
        }
      }
      if (c.t <= 0 || (pm.grounded && pm.pos.y >= c.top - 0.05)) this.climb = null;
      return true;
    }
    // in the water (feet under its top) with the chest near the surface, jump held
    if (!pm.input.jump || !(waterTop > pm.pos.y) || pm.pos.y + 2.2 < waterTop - 1.6) return false;
    const dirs: [number, number][] = [];
    const hs = Math.hypot(pm.vel.x, pm.vel.z);
    if (hs > 0.8) dirs.push([pm.vel.x / hs, pm.vel.z / hs]);
    dirs.push([Math.sin(pm.facing), Math.cos(pm.facing)], [1, 0], [-1, 0], [0, 1], [0, -1]);
    for (const [dx, dz] of dirs) {
      const top = kin.ledgeAhead(this.d.world, pm, dx, dz, waterTop + kin.CLIMB_OUT);
      if (top === null) continue;
      // jump just high enough to clear the edge with the normal gravity (out of the water it applies)
      const h = top - pm.pos.y + 0.6;
      pm.vel.y = Math.max(pm.vel.y, Math.sqrt(2 * 196.2 * pm.gravityScale * h));
      pm.grounded = false;
      this.climb = { dx, dz, top, t: 0.9 };
      this.log(`climb out ${top.toFixed(1)}`);
      return true;
    }
    return false;
  }

  private log(e: string) {
    this.events.push(e);
    if (this.events.length > 50) this.events.shift();
  }

  /** Feet on (or a hair above) the brick's top, within its footprint. */
  private onTop(pm: PlayMode, b: Brick) {
    return this.onTopAt(pm.pos, b);
  }

  /** Feet at `p` on (or a hair above) the brick's top, within its footprint. */
  onTopAt(p: THREE.Vector3, b: Brick) {
    const [fx, fy, fz] = footprint(b);
    const top = (b.y + fy) * PLATE_HEIGHT;
    return p.y >= top - 0.35 && p.y <= top + TOUCH + 0.02 && p.x + R > b.x && p.x - R < b.x + fx && p.z + R > b.z && p.z - R < b.z + fz;
  }

  /** Where an entrance sends you: the next exit on its channel (null: none). */
  destination(from: Brick): Brick | null {
    const ch = Number(prop<number>(from, 'channel'));
    const exits = [...this.d.world.specials.values()]
      .filter((b) => b.kind === 'teleporter' && b.id !== from.id && Number(prop<number>(b, 'channel')) === ch && prop<string>(b, 'role') !== 'entrance')
      .sort((a, b) => a.id - b.id);
    if (!exits.length) return null;
    // the next exit after this entrance's id, wrapping round: several exits are visited in turn
    return exits.find((b) => b.id > from.id) ?? exits[0];
  }

  /** Where a figure stands after arriving on teleporter `b` (feet; on top of it, or in it if walk-through). */
  arrivalSpot(b: Brick): THREE.Vector3 {
    const [fx, fy, fz] = footprint(b);
    const top = b.solid === false ? b.y : b.y + fy;
    return new THREE.Vector3(b.x + fx / 2, top * PLATE_HEIGHT + 0.01, b.z + fz / 2);
  }

  private teleportTo(pm: PlayMode, b: Brick) {
    pm.pos.copy(this.arrivalSpot(b));
    pm.vel.set(0, Math.min(pm.vel.y, 0), 0);
    this.d.player.root.position.copy(pm.pos);
  }

  private pickUp(pm: PlayMode, b: Brick): boolean {
    const id = String(prop<string>(b, 'item'));
    if (!accessoryById(id)) return false;
    // already carrying it (picked up, or part of the level's spawn items): leave the pickup be
    if (carrying(id)) return false;
    grantItem(id);
    pm.setSet('weapons');
    if (pm.slot !== `w:${id}`) pm.selectSlot(`w:${id}`);
    this.pickupCooldown.set(b.id, Math.max(0.05, Number(prop<number>(b, 'respawn'))));
    this.log(`pickup ${b.id} ${id}`);
    this.onEvent?.({ type: 'pickup', brick: b });
    this.d.status(`Picked up: ${accessoryById(id)!.name}`);
    return true;
  }

  // ---------------------------------------------------------------- NPCs (play/npcs.ts)

  /**
   * An NPC steps on health pad `b`: when it is ready, it goes on its cooldown (shared with the
   * players; online the host tells everyone) and the heal amount is returned, else 0.
   */
  npcHeal(b: Brick): number {
    if (!this.play?.active || (this.padCooldown.get(b.id) ?? 0) > 0) return 0;
    const cd = Math.max(0.05, Number(prop<number>(b, 'cooldown')));
    this.padCooldown.set(b.id, cd);
    this.log(`npc heal ${b.id}`);
    this.onEvent?.({ type: 'heal', brick: b });
    this.net?.took?.('pad', b.id, cd);
    return Number(prop<number>(b, 'heal'));
  }

  /** Whether pickup `b` is there to take (not regenerating). */
  pickupReady(b: Brick): boolean {
    return !!this.play?.active && (this.pickupCooldown.get(b.id) ?? 0) <= 0;
  }

  /** An NPC takes pickup `b` (call when pickupReady): it starts regenerating; returns the item. */
  npcTakePickup(b: Brick): string {
    const cd = Math.max(0.05, Number(prop<number>(b, 'respawn')));
    this.pickupCooldown.set(b.id, cd);
    this.log(`npc pickup ${b.id}`);
    this.onEvent?.({ type: 'pickup', brick: b });
    this.net?.took?.('pickup', b.id, cd);
    return String(prop<string>(b, 'item'));
  }

  /** An NPC used a jump pad or a teleporter: the same sounds and effects as for players. */
  npcEvent(e: SpecialEvent) {
    this.onEvent?.(e);
  }

  // ---------------------------------------------------------------- online (netplay)

  /** Member: the host gave us this pickup. */
  grantPickup(id: number, cooldown: number) {
    const b = this.d.world.bricks.get(id);
    if (!b || !this.play?.active) return;
    this.pickUp(this.play, b);
    this.pickupCooldown.set(id, cooldown);
  }

  /** Someone else took a pickup or used a health pad: it shows as taken / recharging here. */
  markTaken(kind: 'pickup' | 'pad', id: number, cooldown: number) {
    const b = this.d.world.bricks.get(id);
    if (!b) return;
    (kind === 'pickup' ? this.pickupCooldown : this.padCooldown).set(id, cooldown);
    this.onEvent?.({ type: kind === 'pickup' ? 'pickup' : 'heal', brick: b });
  }

  /**
   * Host: a member at `feet` asks for a pickup / pad. Granted when it is ready and the member is
   * touching it (with some slack for lag): returns the cooldown and, for pads, the heal amount.
   */
  hostClaim(kind: 'pickup' | 'pad', id: number, feet: THREE.Vector3): { cooldown: number; heal: number; item: string } | null {
    const b = this.d.world.bricks.get(id);
    if (!b || b.kind !== (kind === 'pickup' ? 'pickup' : 'healpad')) return null;
    const map = kind === 'pickup' ? this.pickupCooldown : this.padCooldown;
    if ((map.get(id) ?? 0) > 0) return null;
    const [fx, fy, fz] = footprint(b);
    const dx = Math.max(b.x - feet.x, 0, feet.x - (b.x + fx));
    const dz = Math.max(b.z - feet.z, 0, feet.z - (b.z + fz));
    const dy = Math.max(b.y * PLATE_HEIGHT - (feet.y + H), 0, feet.y - (b.y + fy) * PLATE_HEIGHT);
    if (Math.hypot(dx, dy, dz) > 6) return null;
    const cooldown = Math.max(0.05, Number(prop<number>(b, kind === 'pickup' ? 'respawn' : 'cooldown')));
    map.set(id, cooldown);
    this.onEvent?.({ type: kind === 'pickup' ? 'pickup' : 'heal', brick: b });
    return { cooldown, heal: kind === 'pad' ? Number(prop<number>(b, 'heal')) : 0, item: String(prop<string>(b, 'item') ?? '') };
  }

  /** Cooldowns now (a late joiner's state). */
  cooldowns(): { pickups: [number, number][]; pads: [number, number][] } {
    return { pickups: [...this.pickupCooldown], pads: [...this.padCooldown] };
  }

  loadCooldowns(c: { pickups?: [number, number][]; pads?: [number, number][] }) {
    for (const [id, t] of c.pickups ?? []) this.pickupCooldown.set(id, t);
    for (const [id, t] of c.pads ?? []) this.padCooldown.set(id, t);
  }


  private placeOnSeat(pm: PlayMode, s: Brick) {
    const [fx, fy, fz] = footprint(s);
    pm.pos.set(s.x + fx / 2, (s.y + fy) * PLATE_HEIGHT - SIT_DROP, s.z + fz / 2);
    pm.vel.set(0, 0, 0);
    pm.grounded = true;
    pm.facing = facingOfDir(Number(prop<number>(s, 'dir')));
    this.d.player.root.position.copy(pm.pos);
    this.d.player.root.rotation.y = pm.facing;
  }

  /** Seated: thighs forward over whatever the animator set (arms keep their idle or tool hold). */
  private poseSitting() {
    const j = this.d.player.joints;
    j.leftHip.quaternion.copy(E(-1.5, 0, -0.05));
    j.rightHip.quaternion.copy(E(-1.5, 0, 0.05));
  }

  // ---------------------------------------------------------------- test hooks

  hooks() {
    return {
      specials: this,
      /** State of the play-mode effects. */
      specialState: () => ({
        seated: this.seated,
        swimming: this.swimming,
        events: [...this.events],
        pads: Object.fromEntries(this.padCooldown),
        pickups: Object.fromEntries(this.pickupCooldown),
        granted: grantedItems(),
        decos: this.renderer.describe(),
      }),
      /** End spawn protection now (tests of damage). */
      clearProtect: () => {
        if (this.play) this.play.protect = 0;
      },
      setHealth: (h: number) => {
        if (this.play) this.play.health = h;
      },
      /** Place one brick through the session (undoable), returning it. */
      placeBrick: (d: BrickData) => this.d.session.place([d])?.[0] ?? null,
      /** Replace the level with an empty 128 x 128 grass baseplate (locked plates at y 0). */
      resetLevel: () => {
        const w = new World();
        for (let x = -64; x < 64; x += 32)
          for (let z = -64; z < 64; z += 32) w.add({ type: 'plate', x, y: 0, z, sx: 32, sy: 1, sz: 32, rot: 0, color: Col.Grass, opacity: 1, surfaces: defaultSurfaces(), locked: true });
        this.d.session.loadFrom(w);
      },
      /** Save the level to .octb, load it back and make that the level (a real reload). */
      reloadBinary: async () => {
        const bin = await saveBinary(this.d.world);
        const w = await loadBinary(bin);
        this.d.session.loadFrom(w);
        return { bytes: bin.length, bricks: w.bricks.size, specials: w.specials.size };
      },
    };
  }
}

export function initSpecials(d: SpecialsDeps): Specials {
  return new Specials(d);
}
