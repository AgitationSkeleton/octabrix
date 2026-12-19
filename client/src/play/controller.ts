/**
 * Play mode: a kinematic character controller over the brick grid, a third-person follow camera
 * and the hotbar (held weapon or building tool).
 *
 * Collision treats every occupied grid cell as a solid box (slopes, wheels and balls collide as
 * their cells). The figure is an upright box 1.9 x 5.2 x 1.9 studs. It steps up ledges of one
 * plate, snaps down onto ground up to one plate below while walking, and is pushed out along the
 * axis it moved on. Fixed 1/120 s substeps keep it deterministic for the test hooks.
 *
 * Controls: WASD move (camera-relative), Shift walk, Space jump (hold to keep jumping on landing;
 * with a saber, holding also force-jumps),
 * right mouse held = look around (the editor fly-cam convention), Left / Right arrows turn the
 * camera, wheel (or = / -) = zoom, left click = attack or use the building tool; Tab swaps building
 * tools / weapons, number keys pick (again to put away), R turns the brick in hand, L saber stance.
 *
 * Zooming in past the nearest third-person distance switches to first person (V toggles it): the
 * camera sits at the eyes, the figure faces where it looks, and play/camView.ts hides the figure,
 * draws the held tool as a viewmodel, captures the mouse for direct look and aims at the middle
 * of the view. Seated in a vehicle the vehicle's follow camera is used either way.
 *
 * Double beam saber (JKA staff style, play/saberRules.ts, research 6): the same seven swing
 * directions from the movement keys, chained without limit while attack is held; L toggles the
 * second blade (one blade = single-saber moves in the current stance); F is the alt attack:
 * F + direction kicks, F + click standing still is the kata; C + W + click is the spin attack;
 * jump + W / S / A / D + click are the forward jump attack, back flip attack and butterflies.
 */
import * as THREE from 'three';
import type { Character } from '../character/character';
import { Animator, MoveKeys, NOMINAL_SPEED, STAFF_ARC, STANCES, Stance, applyPose, chooseAttack, defaultCtx, oneBlade, restPose, samplePose, swingQuads, toolClassOf, LOCO_CLIPS, ACTION_CLIPS } from '../character/animation';
import type { World } from '../world/world';
import type { FlyCam } from '../edit/flyCam';
import { isTyping } from '../edit/flyCam';
import { ToolId } from '../edit/tools';
import { BASE, MoveProfile, SABER, SWING_SPEED, holdGravity } from './movement';
import { Hotbar, HotbarSet, Slot, clearGranted, itemsFor } from './hotbar';
import { Ragdoll } from './deathFx';
import type { Combatant } from './teams';
import * as kin from './kinematic';
import { HELD_FIELDS, fieldAction, fieldActions, keyHeld, matchesKey, matchesMouse, usesCode, vehicleCtx } from '../input/actions';
import { TURN_RATE } from '../edit/flyCam';
import { BlockQuadrant, STAFF_JUMP_WINDOW, STAFF_SPECIALS, STAFF_SWING_SPEED, StaffSpecial, StaffSpecialId, blockRule, jkaHeight, parryQuadrant } from './saberRules';

export interface PlayInput extends MoveKeys {
  jump: boolean;
  attack: boolean;
  walk: boolean;
  /** Alt attack (F): staff kicks and, with attack, the kata. */
  alt?: boolean;
  /** Duck modifier (C): with forward + attack, the staff spin attack. */
  duck?: boolean;
  /**
   * Analog movement from a stick (input/): right and forward, -1..1. When non-zero it replaces the
   * direction keys' heading and scales the speed by its length (a small push walks).
   */
  moveX?: number;
  moveY?: number;
}

export interface PlayDeps {
  world: World;
  player: Character;
  camera: THREE.PerspectiveCamera;
  fly: FlyCam;
  canvas: HTMLCanvasElement;
  /** Switch the editor tool (building tools work in play mode too). */
  setBuildTool(id: ToolId): void;
  /** Called after play mode turns on or off (hide or restore the editor chrome). */
  onToggle(active: boolean): void;
  /** Called when an attack starts with the held weapon (fires projectiles, plays sounds). */
  onAttack?(toolId: string | null): void;
  /** False while the held weapon is still reloading (the attack does not start at all). */
  canAttack?(toolId: string | null): boolean;
  /** Called when the hand changes: the building tool now held, or null. */
  onHeldBuildTool?(id: ToolId | null): void;
  /** Called when the figure comes back after a death. */
  onRespawn?(): void;
  /** Called when the player dies (before respawning), with who or what dealt the killing blow. */
  onDeath?(from: Combatant): void;
  /** Called when the player takes damage (after the rules), with the amount. */
  onDamaged?(amount: number): void;
  /** Special bricks (play/specials.ts): water, seats, pads, teleporters, pickups, spawns. */
  specials?: PlayHooks;
  /** Moving brick bodies and vehicles (physics/physics.ts). */
  physics?: PhysicsHooks;
}

/** Hooks for brick physics; the grid controller stays in charge of the figure. */
export interface PhysicsHooks {
  /** True if the figure's box with its feet at (x, y, z) overlaps a moving brick body. */
  blocked(x: number, y: number, z: number): boolean;
  /** After each fixed step's movement: ride and shove moving bodies, sit in vehicle seats. */
  afterMove(pm: PlayMode, dt: number): void;
  /** While driving: places the figure on its seat and reads the keys; true = no walking this step. */
  drive(pm: PlayMode, dt: number): boolean;
  /**
   * A loose box-shaped prop (death pieces): `obj` follows a physics box of half size `half`, starting
   * with the given velocity and spin. Returns an id for removeProp, or null when physics is not running.
   */
  addProp?(obj: THREE.Object3D, half: THREE.Vector3, vel: THREE.Vector3, spin: THREE.Vector3): number | null;
  removeProp?(id: number): void;
  /**
   * The figure (feet at x, y, z) walks into something along `axis` at `speed` (signed): loose bricks
   * and moving bodies are pushed. True if what was in the way gave way (no climbing onto it).
   */
  pushFrom?(x: number, y: number, z: number, axis: 0 | 2, speed: number): boolean;
  /** A figure at feet (x, y, z) moving at (vx, vz) kicks death pieces it walks through. */
  kickProps?(x: number, y: number, z: number, vx: number, vz: number): void;
}

/** Hooks for special bricks; all optional. */
export interface PlayHooks {
  /** Movement multipliers for this step (swimming, sitting); null = none. */
  modifiers?(pm: PlayMode): { speed: number; gravity: number; fall: number } | null;
  /** After each fixed step: touch triggers. */
  afterStep?(pm: PlayMode, dt: number): void;
  /** Where to start and respawn (spawn bricks); null = where the figure stands. */
  spawnPoint?(): { pos: THREE.Vector3; facing: number } | null;
}

const DT = 1 / 120;
/** Third-person zoom range (studs from the head); zooming in past the near end goes first person. */
export const ZOOM_NEAR = 3;
export const ZOOM_FAR = 40;
/** Shoulder view: camera distance behind, studs to the hand's side and up from the head's centre. */
const SHOULDER_DIST = 6;
const SHOULDER_SIDE = 1.7;
const SHOULDER_UP = 0.4;
/** Least camera distance while dead after dying in first person. */
const DEATH_CAM_DIST = 12;
/** First-person eye: above the feet, and a little ahead of the head's centre. */
export const EYE_HEIGHT = 4.6;
const EYE_FORWARD = 0.25;
/** Seconds the pieces lie scattered before the player respawns. */
const DEATH_TIME = 3;
/** Seconds of spawn protection (no damage; the body parts glow). */
const PROTECT_TIME = 3;

const noInput = (): PlayInput => ({ forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false, alt: false, duck: false, moveX: 0, moveY: 0 });

export class PlayMode {
  active = false;
  /** Test hooks: when frozen, only advance() moves the simulation and the camera is left alone. */
  frozen = false;
  input: PlayInput = noInput();
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  grounded = false;
  facing = 0;
  stance: Stance = 'medium';
  camDist = 16;
  /** First person chosen (zoomed all the way in, or the view key). See viewFirstPerson. */
  firstPerson = false;
  /** Called when first person is switched on or off. */
  readonly viewHooks: ((fp: boolean) => void)[] = [];
  /** Over-the-shoulder view chosen (a tap of its key, Shift by default). See viewShoulder. */
  shoulder = false;
  /** The last input used is a gamepad (input/index.ts sets it): aim from the middle of the view. */
  padAim = false;
  /** The shoulder key went down and nothing else has been pressed since (it toggles on release). */
  private shoulderTap = false;
  /** Zoom steps gathered at either end of the zoom range (a pinch arrives in many small steps). */
  private zoomAcc = 1;
  readonly animator: Animator;
  slot: Slot = 'none';
  health = 100;
  /** Full health (level scripts may change it: Humanoid.MaxHealth). */
  maxHealth = 100;
  /** Level scripts' walk speed and jump multipliers (Humanoid.WalkSpeed / 16, JumpPower / 50). */
  scriptSpeed = 1;
  scriptJump = 1;
  /** A level script's tool in hand (slot `s:<id>`): told when it changes and when the attack input goes down / up. */
  onScriptTool: ((id: string | null) => void) | null = null;
  onScriptActivate: ((id: string, down: boolean) => void) | null = null;
  /** The held look of each script tool (Tool.Look), by tool id. */
  readonly scriptLooks = new Map<string, string | null>();
  /** Seconds left lying in pieces (0 = alive). */
  dead = 0;
  /** Seconds of spawn protection left. */
  protect = 0;
  private ragdoll: Ragdoll | null = null;
  private glowClock = 0;
  /** Which hotbar set is showing (Tab swaps it). */
  set: HotbarSet = 'build';
  /** Lit blades of the double saber (L toggles the second one). */
  blades: 1 | 2 = 2;
  /** Seconds of stagger left (a sword hit a brick, play/melee.ts): no steering, no attacks. */
  stun = 0;
  /** Called after the figure is posed each frame / advance (melee contact, footsteps, sounds). */
  readonly posedHooks: ((dt: number) => void)[] = [];
  /** Called as play mode turns on, before the spawn point is chosen (game settings: teams). */
  readonly activateHooks: (() => void)[] = [];
  // ---- game settings (play/gameRules.ts sets these) ----
  /** Gravity multiplier (level / host gravity over the standard 196.2). */
  gravityScale = 1;
  /** Saber acrobatics: the force-jump profile with sabers; off = the plain jump. */
  acrobatics = true;
  /** Seconds of spawn protection after (re)spawning; 0 = off. */
  protectTime = PROTECT_TIME;
  /** Damage rule (damage mode, teams): returns the damage to take; null = take it all. */
  damageRule: ((amount: number, from: Combatant) => number) | null = null;
  /** While true the keys and mouse do nothing (team picker open). */
  inputLocked = false;
  /**
   * Online member (netplay): damage goes to the host instead (return true to take it away from
   * here; the host's health and deaths come back in its messages).
   */
  damageHook: ((amount: number, from: Combatant) => boolean) | null = null;

  private prev = noInput();
  private spawn = new THREE.Vector3();
  private jumpY0 = 0;
  private jumping = false;
  private airTime = 0;
  private holdMin = 0;
  private flipping = false;
  private landT = 0;
  private combo = 0;
  private lastAttackT = -10;
  private clock = 0;
  private acc = 0;
  private hotbar: Hotbar;
  /** Camera heading used for movement (follows the mouse-look; set directly when frozen). */
  private camYaw = 0;
  private saved: { pos: THREE.Vector3; yaw: number; pitch: number } | null = null;
  /** A blade toggle asked for mid-swing waits for the swing to end (JKA queues it, research 6.4). */
  private bladeTogglePending = false;
  /** Staff: an attack click during a swing is kept and played when the swing may chain. */
  private queuedAttack = false;
  /** The running staff special, if any. */
  private special: { id: StaffSpecialId; def: StaffSpecial; action: string; t: number; side: number; launched: boolean } | null = null;

  constructor(private d: PlayDeps) {
    this.animator = new Animator(d.player);
    this.hotbar = new Hotbar((s) => this.selectSlot(s));
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => (this.input = noInput()));
    d.canvas.addEventListener('mousedown', (e) => {
      this.shoulderTap = false; // Shift + click is not a tap of the shoulder key
      if (!this.active || !matchesMouse('play.attack', e.button) || this.inputLocked) return;
      if (this.buildTool) this.useGesture();
      else this.input.attack = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (usesCode('play.attack', `Mouse${e.button}`)) this.input.attack = keyHeld('play.attack') && !this.buildTool;
    });
    d.canvas.addEventListener('wheel', (e) => {
      if (this.active && !this.inputLocked && e.deltaY) this.zoomBy(e.deltaY > 0 ? 1.12 : 0.89);
    });
  }

  /** Seated in a vehicle (driver or passenger): the vehicle's follow camera is in charge. */
  get seated(): boolean {
    return !!this.vehicleMode?.();
  }

  /** Piloting a ship (a plane you drive): it flies at the crosshair, so every view works there. */
  get shipPilot(): boolean {
    return this.active && this.vehicleMode?.() === 'plane';
  }

  /** The camera is at the eyes right now: first person chosen, alive and on foot. */
  get viewFirstPerson(): boolean {
    return this.active && this.firstPerson && !this.ragdoll && (!this.seated || this.shipPilot);
  }

  /** The camera is over the figure's shoulder right now (its hand's side): chosen, alive, on foot. */
  get viewShoulder(): boolean {
    return this.active && this.shoulder && !this.firstPerson && !this.ragdoll && (!this.seated || this.shipPilot);
  }

  /**
   * Weapons and building tools aim at the middle of the view (a crosshair there), not the mouse
   * cursor: first person, the shoulder view, and whenever a gamepad is the input in use.
   */
  get centreAim(): boolean {
    return this.viewFirstPerson || this.viewShoulder || this.shipPilot || (this.active && this.padAim && !this.ragdoll);
  }

  /** The shoulder view on or off (on: first person ends). */
  toggleShoulder() {
    if (this.seated && !this.shipPilot) return;
    this.shoulder = !this.shoulder;
    if (this.shoulder && this.firstPerson) this.setFirstPerson(false);
  }

  /**
   * Zoom by a factor (< 1 = in). In third person past the near end it switches to first person;
   * in first person zooming out goes back to the nearest third-person distance. Seated, only the
   * follow distance changes.
   */
  zoomBy(f: number) {
    if (!Number.isFinite(f) || f <= 0) return;
    if (this.seated && !this.shipPilot) {
      this.camDist = THREE.MathUtils.clamp(this.camDist * f, ZOOM_NEAR, ZOOM_FAR);
      return;
    }
    if (this.firstPerson) {
      if (f <= 1) return void (this.zoomAcc = 1);
      this.zoomAcc *= f;
      if (this.zoomAcc >= 1.1) this.setFirstPerson(false);
      return;
    }
    if (f < 1 && this.camDist <= ZOOM_NEAR + 1e-3) {
      this.zoomAcc *= f;
      if (this.zoomAcc <= 0.9) this.setFirstPerson(true);
      return;
    }
    this.zoomAcc = 1;
    this.camDist = THREE.MathUtils.clamp(this.camDist * f, ZOOM_NEAR, ZOOM_FAR);
  }

  /** Switch first person on or off (off: back at the nearest third-person distance). */
  setFirstPerson(on: boolean) {
    this.zoomAcc = 1;
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    if (on) this.shoulder = false;
    if (!on) this.camDist = Math.max(this.camDist, ZOOM_NEAR);
    for (const h of this.viewHooks) h(on);
  }

  /** The view key: first person, or back to third person. */
  toggleView() {
    if (this.seated && !this.shipPilot) return;
    if (this.firstPerson) {
      this.setFirstPerson(false);
      this.camDist = Math.max(this.camDist, 8);
    } else this.setFirstPerson(true);
  }

  /** Put the figure at (x, y, z) feet, facing `facing`, and stop it. */
  teleport(x: number, y: number, z: number, facing = this.facing) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.facing = facing;
    this.d.player.root.position.copy(this.pos);
    this.d.player.root.rotation.y = facing;
  }

  /** The building tool in hand, if the hotbar is on one. */
  get buildTool(): ToolId | null {
    return this.slot !== 'none' && !this.slot.startsWith('w:') && !this.slot.startsWith('s:') ? (this.slot as ToolId) : null;
  }

  get profile(): MoveProfile {
    const c = toolClassOf(this.d.player.heldTool);
    return this.acrobatics && (c === 'saber' || c === 'dsaber') ? SABER : BASE;
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    const { player, fly, camera } = this.d;
    this.active = on;
    if (on) {
      for (const h of this.activateHooks) h();
      this.saved = { pos: camera.position.clone(), yaw: fly.yaw, pitch: fly.pitch };
      this.pos.copy(player.root.position);
      this.facing = player.root.rotation.y;
      const sp = this.d.specials?.spawnPoint?.();
      if (sp) {
        this.pos.copy(sp.pos);
        this.facing = sp.facing;
        player.root.position.copy(sp.pos);
      }
      this.spawn.copy(this.pos);
      this.vel.set(0, 0, 0);
      fly.yaw = this.facing + Math.PI;
      this.camYaw = fly.yaw;
      fly.pitch = -0.3;
      this.input = noInput();
      this.prev = noInput();
      this.grounded = false;
      this.slot = 'none';
      this.health = this.maxHealth;
      this.selectSlot('none');
      this.animator.setLoco('idle', 1, 0);
      this.setSet(this.set);
      this.hotbar.show(this.set);
      this.dead = 0;
      this.stun = 0;
      this.protect = this.protectTime;
    } else {
      this.setFirstPerson(false);
      this.endDeath();
      this.protect = 0;
      player.setGlow(0);
      this.hotbar.hide();
      this.animator.stopAction();
      player.setHeldTool(undefined);
      applyPose(player, restPose(player.spec));
      if (this.saved) fly.setPose(this.saved.pos, this.saved.yaw, this.saved.pitch);
    }
    this.d.onToggle(on);
  }

  /** Pick a slot; picking the slot already in hand puts it away. */
  selectSlot(s: Slot) {
    if (s !== 'none' && s === this.slot) s = 'none';
    this.slot = s;
    const p = this.d.player;
    p.setHeldTool(s === 'none' ? null : s.startsWith('w:') ? s.slice(2) : s.startsWith('s:') ? (this.scriptLooks.get(s.slice(2)) ?? null) : `build-${s}`);
    if (s !== 'none' && !s.startsWith('w:') && !s.startsWith('s:')) this.d.setBuildTool(s as ToolId);
    this.onScriptTool?.(s.startsWith('s:') ? s.slice(2) : null);
    this.d.onHeldBuildTool?.(this.buildTool);
    this.blades = 2;
    this.bladeTogglePending = false;
    this.special = null;
    this.queuedAttack = false;
    this.animator.stopAction();
    this.hotbar.select(s);
  }

  /** Swap the hotbar between building tools and weapons (puts away what is in hand). */
  setSet(set: HotbarSet) {
    // skip a set with nothing allowed in it
    if (itemsFor(set).length === 0 && itemsFor(set === 'build' ? 'weapons' : 'build').length > 0) set = set === 'build' ? 'weapons' : 'build';
    const changed = set !== this.set;
    this.set = set;
    if (this.active) {
      // keep what's in hand unless the set changed or it is no longer allowed
      const stillThere = itemsFor(set).some((it) => it.slot === this.slot);
      if (changed || !stillThere) this.selectSlot('none');
      this.hotbar.show(set);
      this.hotbar.select(this.slot);
    }
  }

  /** Splash damage and knockback from an explosion at `at` (own blasts hurt half, as in JK2). */
  applyExplosion(at: THREE.Vector3, radius: number, damage: number, push: number, from: Combatant = { kind: 'player', self: true }) {
    if (!this.active) return;
    const centre = this.pos.clone().add(new THREE.Vector3(0, 2.6, 0));
    const d = centre.distanceTo(at);
    if (d > radius) return;
    const k = 1 - d / radius;
    const away = centre.sub(at).normalize();
    if (!Number.isFinite(away.x)) away.set(0, 1, 0);
    away.y = Math.max(away.y, 0.35);
    this.vel.addScaledVector(away.normalize(), push * k);
    this.grounded = false;
    this.damage(damage * k * (from.self ? 0.5 : 1), from);
  }

  /** Take damage `from` someone or something (the level by default: lava and the like). */
  damage(amount: number, from: Combatant = { kind: 'world' }) {
    if (!this.active || amount <= 0 || this.dead > 0 || this.protect > 0) return;
    if (this.damageHook?.(amount, from)) return;
    if (this.damageRule) amount = this.damageRule(amount, from);
    if (amount <= 0) return;
    this.health -= amount;
    this.d.onDamaged?.(amount);
    if (this.health <= 0) this.die(from);
  }

  /**
   * Reset Character: the figure falls apart and respawns. Counts as a death by the level (nobody's
   * kill), even during spawn protection; online members die here and tell the host, as instant-kill
   * lava does (netplay/netGame.ts localDied).
   */
  resetSelf() {
    if (!this.active || this.dead > 0) return;
    this.die({ kind: 'world', id: 'reset' });
  }

  /** Die now (online: the host decided), as if the last hit came from `from`. */
  kill(from: Combatant) {
    if (!this.active || this.dead > 0) return;
    this.die(from);
  }

  /** Fall apart: the pieces tumble for DEATH_TIME, the player can't act, the camera follows the head. */
  private die(from: Combatant) {

    const { player } = this.d;
    this.health = 0;
    this.dead = DEATH_TIME;
    this.input = noInput();
    this.animator.stopAction();
    this.ragdoll = new Ragdoll(player.root.parent ?? player.root, this.d.world, player, this.vel.clone().multiplyScalar(0.5), this.d.physics);
    player.root.visible = false;
    // dying drops what was picked up: you come back with the level's / host's spawn items only
    clearGranted();
    this.selectSlot('none');
    this.setSet(this.set);
    this.d.onDeath?.(from);
  }

  /**
   * Fell out of the bottom of the world: a death without a killer (it counts on the scoreboard)
   * and straight back to a spawn point. With no damage (invincible mode) or spawn protection, just
   * back to the spawn point.
   */
  private fellOut() {
    const from: Combatant = { kind: 'world', id: 'fall' };
    const dies = this.protect <= 0 && (this.damageRule ? this.damageRule(1e9, from) > 0 : true);
    if (dies) {
      this.health = 0;
      clearGranted();
      this.selectSlot('none');
      this.setSet(this.set);
      this.d.onDeath?.(from);
      this.respawn();
      return;
    }
    this.pos.copy(this.spawn);
    this.vel.set(0, 0, 0);
  }

  private endDeath() {
    this.ragdoll?.dispose();
    this.ragdoll = null;
    this.dead = 0;
    this.d.player.root.visible = true;
  }

  private respawn() {
    this.endDeath();
    this.health = this.maxHealth;
    this.pos.copy(this.d.specials?.spawnPoint?.()?.pos ?? this.spawn);
    this.vel.set(0, 0, 0);
    this.grounded = false;
    this.protect = this.protectTime;
    this.d.onRespawn?.();
  }

  /** Back to life (if dead) on a fresh spawn point with full health (a new round). */
  respawnNow() {
    if (!this.active) return;
    if (this.dead > 0) this.endDeath();
    this.health = this.maxHealth;
    this.placeAtSpawn();
  }

  /** Move to a (fresh) spawn point without dying, e.g. after picking a team. */
  placeAtSpawn() {
    if (!this.active) return;
    const sp = this.d.specials?.spawnPoint?.();
    if (sp) {
      this.pos.copy(sp.pos);
      this.facing = sp.facing;
      this.spawn.copy(sp.pos);
    }
    this.vel.set(0, 0, 0);
    this.grounded = false;
    this.protect = this.protectTime;
    this.d.player.root.position.copy(this.pos);
    this.d.player.root.rotation.y = this.facing;
  }

  /** Death and spawn-protection timers. True while dead (the figure does not step). */
  private tickLife(dt: number): boolean {
    if (this.dead > 0) {
      this.ragdoll?.update(dt);
      this.dead -= dt;
      if (this.dead <= 0) this.respawn();
      else return true;
    }
    if (this.protect > 0) {
      this.protect = Math.max(0, this.protect - dt);
      this.glowClock += dt;
      // rainbow: the hue sweeps round the colour wheel about once a second; fades over the last half second
      this.d.player.setGlow(this.protect > 0 ? 0.8 * Math.min(1, this.protect * 2) : 0, this.glowClock * 0.9);
    }
    return false;
  }

  /** The short "apply tool" gesture (building tools). */
  useGesture() {
    this.syncCtx();
    this.animator.action('use');
  }

  /** A beam saber (single or double) is in hand. */
  get saberInHand(): boolean {
    const c = toolClassOf(this.d.player.heldTool);
    return c === 'saber' || c === 'dsaber';
  }

  /** The style key (L): the double saber toggles its second blade (JKA); the single saber cycles stances. */
  styleKey() {
    if (toolClassOf(this.d.player.heldTool) === 'dsaber') this.bladeTogglePending = !this.bladeTogglePending;
    else this.stance = STANCES[(STANCES.indexOf(this.stance) + 1) % 3];
  }

  /** The vehicle the player drives ('car', 'boat', 'plane', 'passenger'; null on foot): physics sets it. */
  vehicleMode: (() => string | null) | null = null;

  /** The keys through the bindings (input/actions.ts): held fields follow the vehicle bindings when driving. */
  private key(e: KeyboardEvent, down: boolean) {
    if (!this.active || (down && (isTyping(e) || this.inputLocked || e.ctrlKey || e.metaKey))) return;
    // the shoulder view toggles on a tap of its key (Shift): released with nothing pressed in
    // between, so Shift + R / T / click keep their own meanings
    if (usesCode('play.shoulder', e.code)) {
      if (down && !e.repeat) this.shoulderTap = true;
      else if (!down && this.shoulderTap) {
        this.shoulderTap = false;
        this.toggleShoulder();
      }
    } else if (down) this.shoulderTap = false;
    const i = this.input;
    const mode = this.vehicleMode?.() ?? null;
    for (const f of HELD_FIELDS) {
      if (!fieldActions(f).some((id) => usesCode(id, e.code))) continue;
      const id = fieldAction(f, mode);
      if (f === 'attack') {
        // a key bound to attack: with a building tool in hand it uses the tool once (main.ts aims it)
        if (id && down && !e.repeat && this.buildTool && matchesKey(id, e)) this.useGesture();
        i.attack = !!id && keyHeld(id) && !this.buildTool;
        continue;
      }
      i[f] = !!id && keyHeld(id);
    }
    if (usesCode('play.jump', e.code)) e.preventDefault();
    if (usesCode('play.turnLeft', e.code) || usesCode('play.turnRight', e.code)) e.preventDefault();
    if (!down) return;
    // zoom keys repeat while held, like wheel notches
    if (matchesKey('play.zoomIn', e)) this.zoomBy(0.89);
    else if (matchesKey('play.zoomOut', e)) this.zoomBy(1.12);
    if (e.repeat) return;
    if (matchesKey('play.view', e)) this.toggleView();
    // with a saber in hand the tool-option key (R) is a second stance / blade key
    if (matchesKey('play.stance', e) || (matchesKey('play.turn', e) && this.saberInHand)) this.styleKey();
    for (let n = 1; n <= 10; n++)
      if (matchesKey(`play.slot${n}`, e)) {
        const item = itemsFor(this.set)[n - 1];
        if (item) this.selectSlot(item.slot);
        break;
      }
  }

  /** Per-frame update from the render loop. */
  update(dt: number) {
    if (!this.active || this.frozen) return;
    this.turnKeys(dt);
    this.camYaw = this.d.fly.yaw;
    if (this.tickLife(dt)) {
      this.updateCamera();
      return;
    }
    this.acc += dt;
    while (this.acc >= DT) {
      this.step(DT);
      this.acc -= DT;
    }
    this.animator.apply();
    for (const h of this.posedHooks) h(dt);
    this.updateCamera();
  }

  /**
   * The turn keys (Left / Right arrows by default) swing the camera round, in both views. Not while
   * driving: the vehicle keys steer then (the arrows by default) and the camera follows the vehicle.
   */
  private turnKeys(dt: number) {
    if (this.inputLocked || vehicleCtx(this.vehicleMode?.())) return;
    const t = (keyHeld('play.turnLeft') ? 1 : 0) - (keyHeld('play.turnRight') ? 1 : 0);
    if (t) this.d.fly.yaw += t * TURN_RATE * dt;
  }

  /** Deterministic advance for tests: fixed substeps, then pose the figure. */
  advance(dt: number) {
    const n = Math.max(1, Math.round(dt / DT));
    for (let k = 0; k < n; k++) if (!this.tickLife(DT)) this.step(DT);
    this.animator.apply();
    for (const h of this.posedHooks) h(n * DT);
    if (!this.frozen) this.updateCamera();
    return this.state();
  }

  state() {
    return {
      pos: this.pos.toArray(),
      vel: this.vel.toArray(),
      grounded: this.grounded,
      facing: this.facing,
      loco: this.animator.locoName,
      locoT: this.animator.locoTime,
      action: this.animator.actionName,
      actionT: this.animator.actionTime,
      profile: this.profile.id,
      stance: this.stance,
      rise: this.pos.y - this.jumpY0,
      slot: this.slot,
      blades: this.blades,
      special: this.special?.id ?? null,
      stun: this.stun,
      firstPerson: this.viewFirstPerson,
      camDist: this.camDist,
      yaw: this.d.fly.yaw,
      pitch: this.d.fly.pitch,
      frozen: this.frozen,
    };
  }


  private syncCtx() {
    const p = this.d.player;
    const c = this.animator.ctx;
    c.toolId = p.heldTool;
    c.tool = toolClassOf(c.toolId);
    c.stance = this.stance;
    c.left = p.spec.handedness === 'left';
    // a pending blade toggle happens once no swing is running
    if (this.bladeTogglePending && c.tool === 'dsaber' && !this.animator.actionName) {
      this.bladeTogglePending = false;
      this.blades = this.blades === 2 ? 1 : 2;
    }
    if (c.tool !== 'dsaber') this.bladeTogglePending = false;
    c.blades = c.tool === 'dsaber' ? this.blades : 2;
    p.setSecondBlade(c.blades === 2);
  }

  /** The double saber with both blades lit: the staff style and its specials apply. */
  private get staff() {
    return this.animator.ctx.tool === 'dsaber' && this.animator.ctx.blades === 2;
  }

  /**
   * Automatic block test (JK2 / JKA rules, research 1.5 and 6.5) for a hit coming from world point
   * `at`: null if it is not blocked, else the parry quadrant. There is no damage system yet; this is
   * the rule the hit code will call. Blocks only with a saber in hand, not mid-attack, not holding
   * attack, and within the cone in front (flat dot with the facing above the threshold).
   */
  wouldBlock(at: THREE.Vector3, projectile: boolean): BlockQuadrant | null {
    const ctx = this.animator.ctx;
    if (ctx.tool !== 'saber' && ctx.tool !== 'dsaber') return null;
    if (this.input.attack || this.special) return null;
    const a = this.animator.actionName;
    if (a && (a.startsWith('saber-') || a.startsWith('dsaber-'))) return null;
    const style = ctx.tool === 'dsaber' && ctx.blades === 2 ? 'staff' : ctx.stance;
    const rule = blockRule(style, ctx.tool === 'dsaber' ? ctx.blades : 1);
    const fwd = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
    const to = new THREE.Vector3(at.x - this.pos.x, 0, at.z - this.pos.z);
    if (to.lengthSq() < 1e-8) return null;
    to.normalize();
    if (to.dot(fwd) <= (projectile ? rule.dotVsProjectile : rule.dotVsSaber)) return null;
    // the figure's right is -X of its own frame
    const rightDir = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const eye = this.pos.y + 4.6;
    return parryQuadrant(to.dot(rightDir), at.y - eye);
  }

  /** Camera-relative keys -> keys in the authoring frame (swapped for right-handers, see toFigure). */
  private swingKeys(): MoveKeys {
    const i = this.input;
    const left = !this.animator.ctx.left;
    return { forward: i.forward, back: i.back, left: left ? i.right : i.left, right: left ? i.left : i.right };
  }

  /** Start an attack with the held weapon if the input asks for one. Seated: no staff specials. */
  private attacks(seated: boolean) {
    const i = this.input;
    const ctx = this.animator.ctx;
    const attackPressed = i.attack && !this.prev.attack;
    if (this.slot.startsWith('s:') && i.attack !== this.prev.attack && this.stun <= 0) this.onScriptActivate?.(this.slot.slice(2), i.attack);
    if (this.stun > 0) {
      /* staggered: no attacks */
    } else if (this.staff && !seated && !this.buildTool && !this.special) this.staffAttack(attackPressed);
    else if (!this.buildTool && ctx.tool !== 'none' && ctx.tool !== 'build' && !this.special) {
      const canStart = this.animator.actionChainable;
      const chain = i.attack && (ctx.tool === 'saber' || ctx.tool === 'dsaber' || ctx.tool === 'ranged') && canStart;
      const ready = this.d.canAttack?.(ctx.toolId ?? null) ?? true;
      if (ready && ((attackPressed && canStart) || (chain && !attackPressed))) {
        if (this.clock - this.lastAttackT > 0.9) this.combo = 0;
        const name = chooseAttack(ctx.tool, seated ? { forward: false, back: false, left: false, right: false } : this.swingKeys(), !seated && !this.grounded, this.combo, ctx.blades);
        if (name) {
          this.animator.action(name);
          this.combo++;
          this.lastAttackT = this.clock;
          this.d.onAttack?.(ctx.toolId ?? null);
        }
      }
    }
  }

  step(dt: number) {
    this.clock += dt;
    this.syncCtx();
    const { player } = this.d;
    const i = this.input;
    if (this.d.physics?.drive(this, dt)) {
      // seated in a vehicle: no walking, but weapons still swing and fire (building tools work by click)
      this.animator.setLoco('idle', 1, 0.15);
      // (piloting a ship, Attack flies it: no swings or shots)
      if (!this.shipPilot) this.attacks(true);
      this.animator.update(dt);
      this.prev = { ...i };
      return;
    }
    const prof = this.profile;
    const ctx = this.animator.ctx;
    const saberish = ctx.tool === 'saber' || ctx.tool === 'dsaber';
    if (this.special && this.animator.actionName !== this.special.action) this.special = null;
    const sp = this.special;
    if (sp) sp.t += dt;

    // ---- wanted horizontal velocity (camera-relative)
    const yaw = this.camYaw;
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const wish = new THREE.Vector3();
    // a stick gives a heading and a strength; the keys give one of eight headings at full speed
    const analog = Math.min(1, Math.hypot(i.moveX ?? 0, i.moveY ?? 0));
    if (analog > 0) wish.addScaledVector(fwd, i.moveY ?? 0).addScaledVector(right, i.moveX ?? 0);
    else {
      if (i.forward) wish.add(fwd);
      if (i.back) wish.sub(fwd);
      if (i.right) wish.add(right);
      if (i.left) wish.sub(right);
    }
    const moving = wish.lengthSq() > 0;
    const mod = this.d.specials?.modifiers?.(this) ?? null;
    let speed = (i.walk ? prof.walkSpeed : prof.runSpeed) * (mod?.speed ?? 1) * this.scriptSpeed;
    const act = this.animator.actionName;
    if ((ctx.tool === 'saber' || oneBlade(ctx)) && act?.startsWith('saber-')) {
      const m = SWING_SPEED[ctx.stance];
      speed *= i.back && !i.forward ? m.back : m.attack;
    } else if (this.staff && act?.startsWith('dsaber-')) {
      speed *= i.back && !i.forward ? STAFF_SWING_SPEED.back : STAFF_SWING_SPEED.attack;
    }
    if (moving) wish.normalize().multiplyScalar(speed * (analog > 0 ? analog : 1));
    if (sp) {
      // staff specials ignore the movement keys: they push along their own direction (research 6.3)
      const f = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
      const r = new THREE.Vector3(-f.z, 0, f.x);
      wish.set(0, 0, 0);
      if (sp.t >= sp.def.pushFrom && sp.t <= sp.def.pushUntil) wish.addScaledVector(f, sp.def.forward).addScaledVector(r, sp.def.side * sp.side);
      if (sp.def.launchAt !== null && !sp.launched && sp.t >= sp.def.launchAt) {
        sp.launched = true;
        this.vel.y = sp.def.up;
        this.grounded = false;
        this.jumping = false;
        this.jumpY0 = this.pos.y;
        this.airTime = 0;
      }
    }
    // staggered: the knockback carries the figure, the keys do nothing and grip is low
    if (this.stun > 0) {
      this.stun = Math.max(0, this.stun - dt);
      wish.set(0, 0, 0);
    }
    const accel = this.stun > 0 ? 35 : this.grounded ? prof.groundAccel : prof.airAccel;
    const dvx = wish.x - this.vel.x;
    const dvz = wish.z - this.vel.z;
    const dl = Math.hypot(dvx, dvz);
    const maxDv = accel * dt;
    if (dl <= maxDv) {
      this.vel.x = wish.x;
      this.vel.z = wish.z;
    } else {
      this.vel.x += (dvx / dl) * maxDv;
      this.vel.z += (dvz / dl) * maxDv;
    }

    // ---- facing: sabers face where the camera looks (JK2 style strafing), others face the move
    // With a saber the figure faces the camera's forward, except while the camera is being swung
    // round with the right mouse button and the figure is standing still (then it holds its facing
    // and turns back to the camera's forward as soon as it moves or attacks).
    let targetYaw = this.facing;
    const lookingAround = this.d.fly.isLooking && !moving && !i.attack && !this.animator.actionName;
    if (sp?.def.lockFacing) targetYaw = this.facing;
    else if (this.firstPerson) targetYaw = Math.atan2(fwd.x, fwd.z); // first person: face where you look
    else if (saberish && !lookingAround) targetYaw = Math.atan2(fwd.x, fwd.z);
    else if (!saberish && moving) targetYaw = Math.atan2(wish.x, wish.z);
    let diff = targetYaw - this.facing;
    diff -= 2 * Math.PI * Math.round(diff / (2 * Math.PI));
    this.facing += diff * Math.min(1, dt * 16);

    // ---- jump
    // holding jump keeps jumping: every time the figure is on something it can jump from
    const jumpPressed = i.jump && this.grounded && !sp;
    if (jumpPressed) {
      this.vel.y = prof.jumpVelocity * this.scriptJump;
      this.grounded = false;
      this.jumping = true;
      this.jumpY0 = this.pos.y;
      this.airTime = 0;
      this.holdMin = 0;
      this.flipping = false;
      if (prof.force && moving) {
        // acrobatics, picked by the jump direction relative to the camera
        let clip = 'frontflip';
        if (i.back && !i.forward) clip = 'backflip';
        else if ((i.left || i.right) && !i.forward) {
          clip = 'cartwheel';
          ctx.dir = (i.right ? 1 : -1) * (ctx.left ? 1 : -1);
        }
        this.holdMin = prof.force.flipMinHold;
        this.flipping = true;
        this.animator.setLoco(clip, 1, 0.06);
      } else this.animator.setLoco('jump', 1, 0.08);
    }

    // ---- gravity
    let g = prof.gravity * (mod?.gravity ?? 1) * this.gravityScale;
    const vy0 = this.vel.y;
    if (!this.grounded) {
      this.airTime += dt;
      if (prof.force) {
        if (this.vel.y > 0) {
          const held = this.jumping && (i.jump || this.airTime < this.holdMin) && this.pos.y - this.jumpY0 < prof.force.maxHeight;
          if (held) g = holdGravity(prof) * this.gravityScale;
          else this.jumping = false; // once released, the float is over for this jump
        } else g *= i.jump && !sp ? prof.force.fallScaleHeld : prof.force.fallScale;
      }
      this.vel.y = Math.max(this.vel.y - g * dt, -prof.maxFallSpeed * (mod?.fall ?? 1));
    }

    // ---- attacks
    this.attacks(false);

    // ---- move and collide
    const wasGrounded = this.grounded;
    this.moveHorizontal(this.vel.x * dt, 0);
    this.moveHorizontal(this.vel.z * dt, 2);
    this.moveVertical(((vy0 + this.vel.y) / 2) * dt); // trapezoid: exact apex for constant gravity
    if (wasGrounded && this.grounded === false && this.vel.y <= 0 && !jumpPressed) this.snapDown();
    this.d.physics?.afterMove(this, dt);
    if (this.pos.y < -60) this.fellOut();
    player.root.position.copy(this.pos);
    player.root.rotation.y = this.facing;

    // ---- locomotion animation
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const A = this.animator;
    if (this.special) {
      // the specials move every limb themselves, over a still base
      this.flipping = false;
      A.setLoco('neutral', 1, 0.08);
    } else if (!this.grounded) {
      const loco = A.locoName;
      const flipDone = this.flipping && A.locoTime >= LOCO_CLIPS[loco].duration;
      if (this.flipping && !flipDone) {
        /* keep turning */
      } else if (this.vel.y > 0 && loco === 'jump') {
        /* rising */
      } else if (this.vel.y <= 0 || flipDone) {
        this.flipping = false;
        A.setLoco('fall', 1, 0.15);
      }
    } else {
      if (!wasGrounded) {
        this.flipping = false;
        this.landT = 0.2;
        if (hs < 4) A.setLoco('land', 1, 0.06);
      }
      this.landT -= dt;
      if (A.locoName === 'land' && this.landT > 0 && hs < 4) {
        /* landing */
      } else if (hs < 1) A.setLoco('idle', 1, 0.15);
      else {
        // run the cycle backwards when backing up (strafing figures face the camera)
        const dir = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
        const backwards = this.vel.x * dir.x + this.vel.z * dir.z < -0.3 * hs ? -1 : 1;
        if (hs < 11) A.setLoco('walk', (backwards * hs) / NOMINAL_SPEED.walk);
        else A.setLoco('run', (backwards * hs) / NOMINAL_SPEED.run);
      }
    }
    A.update(dt);
    this.d.specials?.afterStep?.(this, dt);
    this.prev = { ...i };
  }

  // ---- staff (double saber, both blades) ----------------------------------------------------

  /**
   * Staff attacks, JKA style (research 6.2, 6.3): specials first, else a directional swing. Swings
   * chain for as long as attack is held (the staff has no kata limit); a click during a swing is
   * kept for when it may chain. A chained swing that starts where the last one ended skips its
   * wind-up; one from another quadrant fades across over its start phase (JKA's transition).
   */
  private staffAttack(attackPressed: boolean) {
    const i = this.input;
    const A = this.animator;
    const canStart = A.actionChainable;
    const sp = this.pickStaffSpecial(attackPressed, canStart);
    if (sp) {
      this.startSpecial(sp.id, sp.side, sp.kick);
      return;
    }
    if (attackPressed && !canStart) this.queuedAttack = true;
    if (!canStart || !(i.attack || this.queuedAttack)) return;
    this.queuedAttack = false;
    const name = chooseAttack('dsaber', this.swingKeys(), !this.grounded, this.combo, 2)!;
    const prev = A.actionName;
    const pq = prev?.startsWith('dsaber-') ? swingQuads(prev) : null;
    const q = swingQuads(name);
    if (pq && q && pq.to === q.from) A.action(name, { at: STAFF_ARC.start, fade: 0.05 });
    else if (pq) A.action(name, { fade: STAFF_ARC.start });
    else A.action(name);
    this.combo++;
    this.lastAttackT = this.clock;
    this.d.onAttack?.(this.animator.ctx.toolId ?? null);
  }

  /** Which staff special the input asks for, if any (trigger rules from JKA, research 6.3). */
  private pickStaffSpecial(attackPressed: boolean, canStart: boolean): { id: StaffSpecialId; side: number; kick?: string } | null {
    const i = this.input;
    const altPressed = !!i.alt && !this.prev.alt;
    const ready = !this.animator.actionName;
    const strafe = i.left !== i.right;
    const still = !i.forward && !i.back && !i.left && !i.right;
    const rise = this.pos.y - this.jumpY0;
    // kata: attack and alt attack together, standing still on the ground, from ready
    if (((attackPressed && i.alt) || (altPressed && i.attack)) && still && this.grounded && !i.jump && ready) return { id: 'kata', side: 0 };
    // kicks: alt attack + a direction (sideways wins), from ready or a swing's return, not ducked;
    // in the air only well above the take-off point (JKA: more than 64 u up)
    if (altPressed && !i.attack && !i.duck && !still && (ready || canStart) && (this.grounded || rise > jkaHeight(64))) {
      const k = this.swingKeys();
      const kick = k.right && !k.left ? 'R' : k.left && !k.right ? 'L' : i.forward ? 'F' : 'B';
      return { id: 'kick', side: 0, kick };
    }
    if (!attackPressed) return null;
    // butterfly: strafe + attack with jump held, rising, still low
    if (strafe && i.jump && !this.grounded && this.vel.y > STAFF_JUMP_WINDOW.butterflyMinUp && rise < STAFF_JUMP_WINDOW.butterflyMaxRise) return { id: 'butterfly', side: i.right ? 1 : -1 };
    // forward / back jump attacks: jump held, on the ground or just off it and not falling, from ready
    const nearGround = this.grounded || (rise <= STAFF_JUMP_WINDOW.fbMaxRise && this.vel.y >= 0);
    if (!strafe && i.jump && nearGround && ready) {
      if (i.forward && !i.back) return { id: 'jumpatk', side: 0 };
      if (i.back && !i.forward) return { id: 'backflip', side: 0 };
    }
    // spin attack: duck + forward + attack on the ground, from ready
    if (i.duck && i.forward && !i.back && this.grounded && ready) return { id: 'spinatk', side: 0 };
    return null;
  }

  private startSpecial(id: StaffSpecialId, side: number, kick?: string) {
    const def = STAFF_SPECIALS[id];
    const ctx = this.animator.ctx;
    const action = id === 'kick' ? `${def.action}-${kick}` : def.action;
    // butterfly spin direction follows the strafe (authoring frame, like the cartwheel)
    if (id === 'butterfly') ctx.dir = side * (ctx.left ? 1 : -1);
    this.special = { id, def, action, t: 0, side, launched: false };
    this.queuedAttack = false;
    this.flipping = false;
    this.jumping = false;
    if (id === 'butterfly' || id === 'jumpatk' || id === 'backflip') {
      // replace whatever jump started this frame: the special sets its own launch
      this.vel.x = 0;
      this.vel.z = 0;
      if (def.launchAt !== null && def.launchAt > 0 && this.vel.y > 0) this.vel.y = 0;
    }
    this.animator.action(action);
    this.animator.setLoco('neutral', 1, 0.06);
    this.lastAttackT = this.clock;
    this.d.onAttack?.(ctx.toolId ?? null);
  }

  // ---- collision (shared with NPCs: play/kinematic.ts) ------------------------------------

  /** Other figures (NPCs) block the figure: true if a figure box with its feet at (x, y, z) would walk into one. */
  figureBlocker: ((x: number, y: number, z: number) => boolean) | null = null;

  /** Moving brick bodies and NPCs block the figure too (KinBody hook). */
  extraBlocked(px: number, py: number, pz: number): boolean {
    return (this.d.physics?.blocked(px, py, pz) ?? false) || (this.figureBlocker?.(px, py, pz) ?? false);
  }


  /** Walking into loose bricks or moving bodies pushes them (KinBody hook). */
  pushInto(x: number, y: number, z: number, axis: 0 | 2, speed: number): boolean {
    return this.d.physics?.pushFrom?.(x, y, z, axis, speed) ?? false;
  }

  private moveHorizontal(d: number, axis: 0 | 2) {
    kin.moveHorizontal(this.d.world, this, d, axis);
  }

  private moveVertical(d: number) {
    if (kin.moveVertical(this.d.world, this, d)) this.jumping = false;
  }

  /** Walking off a one-plate ledge keeps the feet on the ground. */
  private snapDown() {
    kin.snapDown(this.d.world, this);
  }

  // ---- camera ---------------------------------------------------------------------------

  updateCamera() {
    const { camera, fly } = this.d;
    const fp = this.viewFirstPerson;
    // the shoulder view aims, so it may look up nearly as far as first person
    // (a ship's pilot steers by the view, so it may look nearly straight up or down too)
    fly.pitch = fp ? THREE.MathUtils.clamp(fly.pitch, -1.5, 1.5) : THREE.MathUtils.clamp(fly.pitch, -1.3, this.viewShoulder || this.shipPilot ? 1.3 : 0.6);
    const yaw = fly.yaw;
    const pitch = fly.pitch;
    if (fp) {
      // at the eyes, a touch ahead of the head's centre (the head itself is hidden)
      camera.position.set(this.pos.x - Math.sin(yaw) * EYE_FORWARD, this.pos.y + EYE_HEIGHT, this.pos.z - Math.cos(yaw) * EYE_FORWARD);
      camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      camera.updateMatrixWorld();
      return;
    }
    // while dead the camera follows the head as it tumbles
    const target = this.ragdoll ? this.ragdoll.headPosition() : new THREE.Vector3(this.pos.x, this.pos.y + 4.4, this.pos.z);
    const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    let want = this.camDist;
    // dying in first person: a real third-person view of the pieces, not one at the first-person zoom
    if (this.ragdoll && this.firstPerson) want = Math.max(want, DEATH_CAM_DIST);
    if (this.viewShoulder) {
      // over the shoulder of the figure's hand (right-handed: the right one), close behind
      const side = this.d.player.spec.handedness === 'left' ? -1 : 1;
      target.x += Math.cos(yaw) * SHOULDER_SIDE * side;
      target.z -= Math.sin(yaw) * SHOULDER_SIDE * side;
      target.y += SHOULDER_UP;
      want = SHOULDER_DIST;
    }
    // pull in when a brick is between the figure and the camera
    let dist = want;
    const w = this.d.world;
    for (let s = 1.5; s < want; s += 0.25) {
      const q = target.clone().addScaledVector(dir, -s);
      if (w.brickAtPoint(q.x, q.y, q.z)) {
        dist = Math.max(1.5, s - 0.5);
        break;
      }
    }
    camera.position.copy(target).addScaledVector(dir, -dist);
    camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    camera.updateMatrixWorld();
  }

  // ---- test hooks -------------------------------------------------------------------------

  hooks() {
    return {
      /** Turn play mode on or off. */
      play: (on = true) => this.setActive(on),
      /** Deal damage to the player (tests: death and spawn protection). */
      damage: (n: number, from?: Combatant) => this.damage(n, from),
      life: () => ({ health: this.health, dead: this.dead, protect: this.protect }),
      /** Set any of forward/back/left/right/jump/attack/walk. */
      setInput: (p: Partial<PlayInput>) => Object.assign(this.input, p),
      /** Freeze real-time stepping (use advance / stepFrames); the camera is left to setCam. */
      freeze: (on = true) => {
        this.frozen = on;
      },
      advance: (dt: number) => this.advance(dt),
      stepFrames: (n: number) => this.advance(n / 60),
      playState: () => this.state(),
      selectSlot: (s: Slot) => this.selectSlot(s),
      setStance: (s: Stance) => {
        this.stance = s;
      },
      /** Double saber blades (1 or 2), set at once (no queue). */
      setBlades: (n: 1 | 2) => {
        this.blades = n;
        this.bladeTogglePending = false;
      },
      /** Auto-block test against a hit from world point (x, y, z): the parry quadrant or null. */
      blockTest: (x: number, y: number, z: number, projectile = false) => this.wouldBlock(new THREE.Vector3(x, y, z), projectile),
      setPlayCam: (yaw: number, pitch: number, dist?: number) => {
        this.camYaw = yaw;
        this.d.fly.yaw = yaw;
        this.d.fly.pitch = pitch;
        if (dist) this.camDist = dist;
      },
      /** Teleport the player (play mode) and stop. */
      teleport: (x: number, y: number, z: number, facing = 0) => this.teleport(x, y, z, facing),
      /**
       * Pose the player figure for a still: locomotion clip (or action clip over idle) at time t.
       * opts.tool: tool id to hold (null = empty), opts.stance, opts.loco / opts.locoT when an
       * action is given, opts.dir (cartwheel), opts.at = [x, y, z, facing].
       */
      poseAt: (
        clip: string,
        t: number,
        opts: { tool?: string | null; stance?: Stance; loco?: string; locoT?: number; dir?: number; blades?: 1 | 2; at?: [number, number, number, number] } = {},
      ) => {
        const p = this.d.player;
        if (opts.tool !== undefined) p.setHeldTool(opts.tool);
        p.setSecondBlade((opts.blades ?? 2) === 2);
        const c = { ...defaultCtx(), toolId: p.heldTool, tool: toolClassOf(p.heldTool), stance: opts.stance ?? 'medium', dir: opts.dir ?? 1, left: p.spec.handedness === 'left', blades: opts.blades ?? 2 };
        const pose = LOCO_CLIPS[clip] ? samplePose(c, clip, t) : samplePose(c, opts.loco ?? 'idle', opts.locoT ?? 0, clip, t);
        applyPose(p, pose);
        if (opts.at) {
          p.root.position.set(opts.at[0], opts.at[1], opts.at[2]);
          p.root.rotation.y = opts.at[3];
        }
        p.root.updateMatrixWorld(true);
        return LOCO_CLIPS[clip] ? LOCO_CLIPS[clip].duration : ACTION_CLIPS[clip].duration(c);
      },
      clipNames: () => ({ loco: Object.keys(LOCO_CLIPS), actions: Object.keys(ACTION_CLIPS) }),
      /** Zoom as the wheel does (< 1 = in) and the view switch (tests). */
      zoomBy: (f: number) => this.zoomBy(f),
      setFirstPerson: (on: boolean) => this.setFirstPerson(on),
      /** Lay the camera out now (frozen tests call this after setPlayCam). */
      updateCamera: () => this.updateCamera(),
    };
  }
}
