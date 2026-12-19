/**
 * NPCs: zombies, skeletons, bots and friendly NPCs, placed as spawner markers (special bricks of
 * kind 'npc', world/npcSpec.ts) and brought to life in play mode.
 *
 * Edit mode: each spawner shows its figure standing on the marker in its rest pose (holding its
 * weapon), facing its set direction. Play mode: the figures spawn on their markers (which hide) and
 * run a small, cheap AI:
 *
 *  - Perception: every few tenths of a second (staggered), the nearest figure it may attack within
 *    sight range and with a clear line of sight through the brick grid becomes its target. It gives
 *    up when the target dies, gets beyond twice the range, or stays out of sight for a while.
 *  - Who may attack whom: never its own side; "Attacks: players" means the player and
 *    player-aligned figures, "enemies" means enemy figures; nobody targets neutral figures; the
 *    level's No Target setting spares players.
 *  - Chase and attack with what it holds: claws (zombie), melee swings through the shared
 *    animation clips (damage when the swing lands, if the target is still in reach and in front),
 *    or the projectile system for blasters and rocket launchers.
 *  - Otherwise patrol: stand guard, wander within a radius, follow a waypoint route, or walk back
 *    and forth along its facing. Friendly NPCs turn to face a player who comes close and say their
 *    Safe Chat line in a speech bubble.
 *  - Movement uses the player's kinematic collision (play/kinematic.ts): ledges up to one brick are
 *    walked up; a blocked figure turns aside for a moment. Moving brick bodies (physics) block
 *    and carry them.
 *  - They take damage from the player's blades (swept blade segment against the figure's box, once
 *    per swing), bolts, rockets and explosions, fall apart with the player's ragdoll death, and
 *    respawn on their marker after the set delay if respawn is on.
 *
 * Cost: AI and movement step at 60 Hz near the player and 20 Hz beyond 60 studs; figures are
 * re-posed only when in view (every other step beyond 45 studs, never beyond 110); all figures
 * share one material pool (character.ts); thinking
 * (target search, line of sight) runs a few times a second per figure, not every step.
 */
import * as THREE from 'three';
import { Character, FigureMaterialPool } from '../character/character';
import { CharacterSpec, defaultSpec, loadSpec } from '../character/spec';
import { BODY_PARTS } from '../character/catalog';
import { fineBox } from '../world/world';
import { RGB } from '../character/geometry';
import { ACTION_CLIPS, Animator, LOCO_CLIPS, NOMINAL_SPEED, applyPose, chooseAttack, restPose, toolClassOf } from '../character/animation';
import { CLAW_HIT_AT, UNDEAD_LOCO } from './npcAnim';
import type { PlayMode } from './controller';
import type { Projectiles, RGB as ShotRGB } from './projectiles';
import { PropHost, Ragdoll } from './deathFx';
import { Combatant, UNIFORM_BLACK, activeSettings, canDamage, damageAfterRules, sameSide, smallestTeam, teamRGB, teamSpawnName } from './teams';
import { nameplates } from '../render/nameplates';
import { DeathCause, RosterEntry, scores } from './scores';
import * as kin from './kinematic';
import { PathHazards, STEP_UP, WBox, findPath, floorNear, inLava } from './npcPath';
import { BLADES } from './melee';
import { pickGrid } from '../edit/picking';
import type { EditSession } from '../edit/session';
import type { FlyCam } from '../edit/flyCam';
import type { SharedUniforms } from '../render/ffMaterial';
import { Brick, BrickData, PLATE_HEIGHT, footprint } from '../world/brick';
import { BodyPart } from '../character/catalog';
import { convex, merge, toFF } from '../character/geometry';
import { knob, rod } from '../character/accessories/shapes';
import type { Specials } from './specials';
import type { FigureHit, ToolManager } from '../edit/tools';
import { Col } from '../world/palette';
import type { World } from '../world/world';
import { Team, facingOfDir, prop } from '../world/specials';
import { registerPreset } from '../world/presets';
import { Alignment, Faction, NPC_SPECIAL_FLAGS, NPC_TYPE_DEFAULTS, NPC_TYPE_LABEL, NPC_WEAPONS, NpcSpecialWhat, NpcType, Patrol, Targeting, factionOf, isNpcType, npcTeamIndex } from '../world/npcSpec';

import { phraseText } from '../net/safeChat';
import { fromJSON, loadBinary, saveBinary, toJSON } from '../world/levelFormat';
import { hurtSound, play as sound } from '../audio/sounds';
import { installNpcPanel } from '../ui/npcPanel';
import { ActionSeq, FLAG, FigState, SampleBuffer, animFields, driveAnimator, readStyle } from '../netplay/figState';
import { toolIndex, toolName } from '../netplay/tables';

// ------------------------------------------------------------------------------- looks

const ZOMBIE_GREEN: RGB = [104, 150, 70];
const ZOMBIE_BROWN: RGB = [120, 80, 52];
const BONE: RGB = [236, 234, 222];

/** The built-in look of each NPC type (used when the spawner has no outfit of its own). */
export function typeSpec(type: NpcType): CharacterSpec {
  const s = defaultSpec();
  switch (type) {
    case 'zombie':
      s.colors = { head: ZOMBIE_GREEN, leftArm: ZOMBIE_GREEN, rightArm: ZOMBIE_GREEN, torso: ZOMBIE_BROWN, hips: ZOMBIE_BROWN, leftLeg: ZOMBIE_BROWN, rightLeg: ZOMBIE_BROWN };
      s.face = 'skull-fiend';
      break;
    case 'skeleton':
      s.colors = { head: BONE, leftArm: BONE, rightArm: BONE, torso: BONE, hips: BONE, leftLeg: BONE, rightLeg: BONE };
      s.face = 'skull-grin';
      s.variants = { torso: 'skeleton', hips: 'skeleton', leftArm: 'skeleton', rightArm: 'skeleton', leftLeg: 'skeleton', rightLeg: 'skeleton' };
      break;
    case 'npc':
      s.colors = { head: [245, 205, 48], torso: [40, 127, 71], hips: [204, 155, 110], leftArm: [40, 127, 71], rightArm: [40, 127, 71], leftLeg: [204, 155, 110], rightLeg: [204, 155, 110] };
      s.face = 'content';
      break;
    case 'bot':
      break;
  }
  return s;
}

const FILLER_COLORS: RGB[] = [
  [196, 40, 28], [13, 105, 172], [40, 127, 71], [245, 205, 48], [27, 42, 53], [242, 243, 243],
  [218, 133, 65], [107, 50, 124], [99, 95, 98], [160, 95, 53], [4, 175, 236], [161, 165, 162],
];
const FILLER_FACES = ['content', 'dots'];

/** A room-filling bot's look: varied shirt, trousers and arms (the default figure's yellow head). */
function fillerSpec(i: number): CharacterSpec {
  const s = defaultSpec();
  const c = (k: number) => FILLER_COLORS[(i * 7 + k * 5) % FILLER_COLORS.length];
  const shirt = c(0);
  const legs = c(1);
  const arms = i % 3 === 0 ? s.colors.head : shirt;
  s.colors = { ...s.colors, torso: shirt, leftArm: arms, rightArm: arms, hips: legs, leftLeg: legs, rightLeg: legs };
  s.face = FILLER_FACES[i % FILLER_FACES.length];
  return s;
}

/**
 * Parse an outfit (CharacterSpec JSON): a level's NPC, or another player's over the network, so it
 * is rebuilt from the known fields only, with every value checked (colours as 0..255 triples, ids as
 * short plain strings; unknown ids fall back when drawn). Null if empty, oversized or broken.
 */
export function parseOutfit(json: string): CharacterSpec | null {
  if (!json || json.length > 4096) return null;
  try {
    const s = JSON.parse(json) as Record<string, unknown>;
    if (!s || typeof s !== 'object') return null;
    const rgb = (v: unknown): [number, number, number] | null =>
      Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v.map((n) => Math.max(0, Math.min(255, Math.round(n)))) as [number, number, number]) : null;
    const id = (v: unknown): string | null => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(v) ? v : null);
    const d = defaultSpec();
    const colors = s.colors as Record<string, unknown> | undefined;
    if (!colors || typeof colors !== 'object') return null;
    for (const p of BODY_PARTS) {
      const c = rgb(colors[p]);
      if (!c) return null;
      d.colors[p] = c;
    }
    d.face = id(s.face) ?? d.face;
    d.faceInverted = s.faceInverted === true;
    d.torsoPrint = id(s.torsoPrint);
    d.hat = id(s.hat);
    d.tool = id(s.tool);
    d.handedness = s.handedness === 'left' ? 'left' : 'right';
    d.weaponColor = rgb(s.weaponColor);
    d.hatColor = rgb(s.hatColor);
    d.hatSecondary = rgb(s.hatSecondary);
    d.hatSecondaryOpaque = s.hatSecondaryOpaque === true;
    const variants = s.variants as Record<string, unknown> | undefined;
    if (variants && typeof variants === 'object') for (const p of BODY_PARTS) {
      const v = id(variants[p]);
      if (v) d.variants[p] = v;
    }
    return d;
  } catch {
    return null;
  }
}

const WEAPON_IDS = new Set(NPC_WEAPONS.map((w) => w.value).filter(Boolean));

// ------------------------------------------------------------------------------- settings

export interface NpcCfg {
  type: NpcType;
  outfit: string;
  weapon: string;
  health: number;
  align: Alignment;
  /** Team index 0..3, or -1 (only counts when the level has that many teams). */
  team: number;
  target: Targeting;
  range: number;
  patrol: Patrol;
  radius: number;
  route: number;
  dir: number;
  speed: number;
  damage: number;
  respawn: boolean;
  respawnDelay: number;
  line: string;
  faction: Faction;
  /** Passive healing: like players (the level's setting), at its own rate, or never. */
  regen: 'level' | 'on' | 'off';
  regenRate: number;
  /** Which special bricks act on it (Configure checkboxes; world/npcSpec.ts NPC_SPECIAL_FLAGS). */
  fx: Record<NpcSpecialWhat, boolean>;
}

/** Every special brick acts on it (room-filling bots, older levels). */
export function allSpecials(): Record<NpcSpecialWhat, boolean> {
  return Object.fromEntries(NPC_SPECIAL_FLAGS.map((f) => [f.what, true])) as Record<NpcSpecialWhat, boolean>;
}

function readCfg(b: Pick<Brick, 'kind' | 'props'>): NpcCfg {
  const t = prop<string>(b, 'type');
  const type: NpcType = isNpcType(t) ? t : 'zombie';
  const num = (k: string) => Number(prop<number>(b, k)) || 0;
  return {
    type,
    outfit: String(prop<string>(b, 'outfit') ?? ''),
    weapon: String(prop<string>(b, 'weapon') ?? ''),
    health: Math.max(1, num('health')),
    align: prop<string>(b, 'align') as Alignment,
    team: npcTeamIndex(prop<string>(b, 'team')),
    target: prop<string>(b, 'target') as Targeting,
    range: Math.max(1, num('range')),
    patrol: prop<string>(b, 'patrol') as Patrol,
    radius: Math.max(0.5, num('radius')),
    route: num('route'),
    dir: num('dir'),
    speed: Math.max(0.5, num('speed')),
    damage: Math.max(0, num('damage')),
    respawn: prop<boolean>(b, 'respawn') === true,
    respawnDelay: Math.max(0, num('respawnDelay')),
    line: String(prop<string>(b, 'line') ?? ''),
    faction: (prop<string>(b, 'faction') as Faction) ?? 'auto',
    regen: (['level', 'on', 'off'] as const).find((v) => v === prop<string>(b, 'regen')) ?? 'level',
    regenRate: Math.max(0, num('regenRate')),
    fx: Object.fromEntries(NPC_SPECIAL_FLAGS.map((f) => [f.what, prop<boolean>(b, f.key) !== false])) as Record<NpcSpecialWhat, boolean>,
  };
}

function specOf(cfg: NpcCfg): CharacterSpec {
  const s = parseOutfit(cfg.outfit) ?? typeSpec(cfg.type);
  s.tool = WEAPON_IDS.has(cfg.weapon) ? cfg.weapon : null;
  return s;
}

// ------------------------------------------------------------------------------- the figure

const DT = 1 / 60;
const GRAVITY = 196.2;
const MAX_FALL = 120;
const FAR = 60; // beyond this (from the player) the AI steps at 20 Hz
const ANIM_FAR = 110; // beyond this the figure is not re-posed
const POSE_HALF = 45; // beyond this it is re-posed every other step
const CENTRE = 2.6;
const BOX = { r: 1.1, h: 5.3 };
let nextUid = 1;

/**
 * A figure this system does not own that NPCs can fight and that weapons can hit: a network player
 * (netplay/). On the host `hurt` applies the damage; on a member it reports the hit to the host.
 */
export interface ExtFigure {
  /** Score key ('p:<member id>'). */
  readonly key: string;
  /** Feet position. */
  readonly pos: THREE.Vector3;
  alive(): boolean;
  combatant(): Combatant;
  /** Damage `dmg` from `from` (pushed away from `at` at `push` studs/s). Returns the damage taken (or claimed). */
  hurt(dmg: number, from: Combatant, at: THREE.Vector3 | null, push: number, cause: 'blade' | 'bolt' | 'blast' | 'claw', tool?: string | null): number;
}

/** Who fired a shot when it is neither the local player nor an NPC (a network player's shot on the host). */
export interface ShotOwner {
  combatant(): Combatant;
  /** The shooter's figure (its own shots pass through it). */
  ext?: ExtFigure;
}
const isShotOwner = (o: unknown): o is ShotOwner => !!o && typeof o === 'object' && typeof (o as ShotOwner).combatant === 'function';

/** A blade hit a member's game saw on an NPC (puppet mode), for the host to check and apply. */
export interface NpcClaim {
  id: number;
  tool: string;
}

/** A room-filling bot as the host describes it to members. */
export interface FillerInfo {
  id: number;
  label: string;
  spec: CharacterSpec;
  cfg: NpcCfg;
}

type Target = { player: true } | { player: false; npc: Npc; ext?: undefined } | { player: false; npc?: undefined; ext: ExtFigure };
const targetName = (t: Target) => (t.player ? 'player' : t.ext ? t.ext.key : t.npc.brickId);

/** Damage of the player's blades against NPCs, per swing. */
export const PLAYER_BLADE_DAMAGE: Record<string, number> = { 'tool-sword': 35, 'tool-cutlass': 30, 'tool-beam-saber': 50, 'tool-double-beam-saber': 40 };
/** NPC ranged weapons: projectile kind, seconds between shots, preferred distance. */
const RANGED: Record<string, { kind: 'bolt' | 'rocket'; refire: number; keep: number }> = {
  'tool-megaphone-blaster': { kind: 'bolt', refire: 0.9, keep: 22 },
  'tool-rocket-launcher': { kind: 'rocket', refire: 2.6, keep: 26 },
};
/** Bolt damage of NPC shots and the player's against NPCs (rockets do theirs through the explosion). */
export const BOLT_DAMAGE = 12;
export const PLAYER_BOLT_DAMAGE = 25;

export class Npc implements kin.KinBody {
  readonly uid = nextUid++;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  grounded = false;
  facing = 0;
  health = 100;
  /** Seconds since death (dead while `alive` is false). */
  deadT = 0;
  alive = true;
  /** Dead for good this play session (respawn off). */
  gone = false;
  ragdoll: Ragdoll | null = null;
  readonly anim: Animator;
  readonly home = new THREE.Vector3();
  homeFacing = 0;
  cfg!: NpcCfg;
  key = '';
  specKey = '';
  // ---- AI state
  target: Target | null = null;
  state: 'idle' | 'patrol' | 'chase' | 'attack' | 'return' = 'idle';
  thinkT = 0;
  lostT = 0;
  canSee = false;
  goal: THREE.Vector3 | null = null;
  waitT = 0;
  routeIdx = 0;
  backSign = 1;
  stuckT = 0;
  /** Pushing a loose brick or body that gives way (seconds left): not stuck meanwhile. */
  pushingT = 0;
  detourT = 0;
  detourSign = 1;
  cooldown = 0;
  swing: { t: number; hitAt: number; reach: number; done: boolean; target: Target } | null = null;
  acc = 0;
  /** Speech bubble state: shown until, and whether the player has walked away since. */
  sayUntil = 0;
  sayArmed = true;
  bubble: HTMLDivElement | null = null;
  /** Removes the nameplate. */
  unplate: (() => void) | null = null;
  /** Shown on the nameplate. */
  label = '';
  /** Moving brick bodies (physics) block it too (set by NpcSystem). */
  extraBlocked?: (x: number, y: number, z: number) => boolean;
  pushInto?: (x: number, y: number, z: number, axis: 0 | 2, speed: number) => boolean;
  /** Counters (tests). */
  stats = { hitsDealt: 0, hitsTaken: 0, deaths: 0, respawns: 0, shots: 0, turns: 0, jumps: 0, pads: 0, teleports: 0, heals: 0, pickups: 0 };
  /** Action numbering for the wire (netplay). */
  readonly seqTrack = new ActionSeq();
  /** Puppet mode: the action sequence last played from the snapshots. */
  readonly puppetSeq = { seq: -1 };
  /** Path finding: waypoints to the current goal (feet positions), the goal they lead to, when found. */
  path: THREE.Vector3[] | null = null;
  pathGoal = new THREE.Vector3(Infinity, 0, 0);
  pathT = -10;
  pathIdx = 0;
  /** Wants a path (queued for the per-step budget). */
  pathWanted = false;
  /** Where the wanted path should lead. */
  readonly pathDest = new THREE.Vector3();
  /** Until then the figure follows paths even when it could head straight (it got stuck). */
  pathUntil = 0;
  /** Jumps on the path (true where a point is reached with a jump). */
  pathJumps: boolean[] = [];
  /** Whether the straight way to directDest was walkable when last looked at (directT). */
  directOk = true;
  directT = -10;
  readonly directDest = new THREE.Vector3(Infinity, 0, 0);
  /** How each path point is reached (walking, a teleporter, a jump pad's throw). */
  pathVia: ('walk' | 'tele' | 'pad')[] = [];
  // ---- special bricks (npcSpecials)
  /** Off a teleporter since the last teleport (must step off before the next). */
  teleArmed = true;
  /** In water: the water's swim speed factor; 0 = not swimming. */
  swim = 0;
  /** Top of the water it touches (-Infinity: none), for climbing out onto a bank. */
  waterTop = -Infinity;
  /** Climbing out of water onto a ledge (kinematic ledgeAhead). */
  climb: { dx: number; dz: number; top: number; t: number } | null = null;
  /** Height of where it heads this step (swims up toward it). */
  destY = -Infinity;
  /** Thrown by a jump pad on its path: steers hard for the landing until it is down. */
  padFlight = false;


  constructor(
    readonly brickId: number,
    readonly ch: Character,
  ) {
    this.anim = new Animator(ch);
  }

  get undead() {
    return this.cfg.type === 'zombie' || this.cfg.type === 'skeleton';
  }
  get tool() {
    return this.ch.heldTool;
  }
}

export interface NpcDeps {
  world: World;
  session: EditSession;
  scene: THREE.Scene;
  shared: SharedUniforms;
  player: Character;
  play: PlayMode;
  projectiles: Projectiles;
  fly: FlyCam;
  camera: THREE.Camera;
  status(msg: string): void;
  /** Brick physics: moving bodies block and carry NPCs; death pieces become physics props. */
  physics?: {
    playHooks: PropHost & {
      blocked(x: number, y: number, z: number): boolean;
      pushFrom?(x: number, y: number, z: number, axis: 0 | 2, speed: number): boolean;
      kickProps?(x: number, y: number, z: number, vx: number, vz: number): void;
    };
    groundVelocity(x: number, y: number, z: number): THREE.Vector3 | null;
  };
  /** The local player for the damage rules (team). */
  playerCombatant?(): Combatant;
  /** A spawn place for a team (play/specials.ts spawnSpot: team spawns, the team setup's virtual spawns). */
  spawnFor?(team: Team): { pos: THREE.Vector3; size: [number, number] } | null;
  /** Special bricks in play (lava, water, pads, teleporters, pickups act on NPCs too). */
  specials?: Specials;
  /** The building tools: NPC figures and waypoint flags are picked, painted and previewed by them. */
  tools?: ToolManager;
}

/** Death scream pitch (playback rate range) per character: the undead scream lower. */
const SCREAM_RATE: Record<NpcType, [number, number]> = { zombie: [0.6, 0.72], skeleton: [0.72, 0.85], bot: [0.85, 1.2], npc: [0.85, 1.2] };
/** Body part meshes in Character.partMeshes order. */
const PART_ORDER: BodyPart[] = ['torso', 'hips', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
/** Waypoint flag colours, by route number. */
const ROUTE_COLORS: [number, number, number][] = [[218, 133, 65], [196, 40, 28], [13, 105, 172], [40, 127, 71], [245, 205, 48], [107, 50, 124], [18, 238, 212], [242, 243, 242]];
/** Waypoint flag: pole height, pennant length (studs). */
const WP_POLE = 4.6;
const WP_FLAG = 2;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _ray = new THREE.Ray();
const _frustum = new THREE.Frustum();
const _m4 = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 4.5);

/** Ray (origin o, unit dir d) against an axis-aligned box; entry distance or null. */
function rayBox(o: THREE.Vector3, d: THREE.Vector3, min: THREE.Vector3, max: THREE.Vector3, len: number): number | null {
  let t0 = 0;
  let t1 = len;
  for (const a of ['x', 'y', 'z'] as const) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < min[a] || o[a] > max[a]) return null;
      continue;
    }
    let ta = (min[a] - o[a]) / d[a];
    let tb = (max[a] - o[a]) / d[a];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  return t0;
}

/** Level scripts' NPCs have ids from here down (room-filling bots use -1, -2...). */
export const SCRIPT_NPC_IDS = -1_000_000;

export class NpcSystem {
  readonly npcs = new Map<number, Npc>();
  readonly pool: FigureMaterialPool;
  private seenVersion = -1;
  private wasActive = false;
  private clock = 0;
  private stepCount = 0;
  /** Live appearance previews while the outfit editor is open: brick id -> spec. */
  private previews = new Map<number, CharacterSpec>();
  /** Player blade contact: action seen last pose, and NPCs already hit by this swing. */
  private bladeAction: string | null = null;
  private bladeT = 0;
  private bladeHit = new Set<number>();
  private bladePrev: [THREE.Vector3, THREE.Vector3][] = [];
  private routes = new Map<number, Brick[]>();
  private routesVersion = -1;
  private bubbleLayer: HTMLDivElement;
  private dressedFor: unknown = null;
  /** Log of combat events (tests). */
  readonly events: string[] = [];
  /**
   * 'live': the AI runs here (offline, or the host of an online game). 'puppet': a member of an
   * online game; the figures follow the host's snapshots (puppetPush) and blade hits on them are
   * reported with `claim` instead of applied.
   */
  mode: 'live' | 'puppet' = 'live';
  /** Network players NPCs fight and weapons hit (netplay sets it). */
  extFigures: () => ExtFigure[] = () => [];
  /** Puppet mode: report a blade hit on an NPC to the host. */
  claim: ((c: NpcClaim) => void) | null = null;
  /** Puppet mode: the time (host ms) the snapshots are drawn at. */
  puppetTime: () => number = () => 0;
  private puppetBuf = new Map<number, SampleBuffer>();
  /** Team sizes of the people playing (room-filling bots join the smallest team); default: the local player only. */
  teamCountsFn: (() => number[]) | null = null;
  /** People playing (room-filling bots fill up to the quota); default 1. */
  playerCountFn: (() => number) | null = null;
  private bladeHitExt = new Set<string>();
  /**
   * A game objective for an NPC (Capture the Flag, play/ctf.ts): where to go, and whether it beats
   * fighting (urgent: a flag carrier heading home, a bot returning its flag). Null = its own AI.
   */
  objective: ((n: Npc) => { pos: THREE.Vector3; urgent: boolean; fight?: number } | null) | null = null;
  /** Level scripts' Humanoid:MoveTo goals by NPC id (cleared when reached: scriptReached). */
  readonly scriptGoals = new Map<number, THREE.Vector3>();
  /** Told when an NPC reaches its script goal. */
  scriptReached: ((id: number) => void) | null = null;

  /**
   * A level script's NPC (ids from SCRIPT_NPC_IDS down). Its config starts as a wandering NPC and
   * `cfg` changes it; `spec` is its look.
   */
  spawnScripted(id: number, label: string, at: THREE.Vector3, spec: CharacterSpec, cfg: Partial<NpcCfg>): Npc {
    const old = this.npcs.get(id);
    if (old) {
      this.disposeNpc(old);
      this.npcs.delete(id);
    }
    const n = this.makeNpc(id, spec);
    n.cfg = { type: 'npc', outfit: '', weapon: '', health: 100, align: 'neutral', team: -1, target: 'none', range: 40, patrol: 'wander', radius: 12, route: 0, dir: 0, speed: 12, damage: 10, respawn: false, respawnDelay: 5, line: '', faction: 'auto', regen: 'off', regenRate: 1, fx: allSpecials(), ...cfg };
    n.label = label;
    n.key = 'script';
    n.home.copy(at);
    n.pos.copy(at);
    this.npcs.set(id, n);
    if (this.active) this.spawn(n, false);
    n.pos.copy(at);
    n.ch.root.position.copy(at);
    return n;
  }

  /** Remove a level script's NPC. */
  removeScripted(id: number) {
    const n = this.npcs.get(id);
    if (!n) return;
    this.disposeNpc(n);
    this.npcs.delete(id);
    this.scriptGoals.delete(id);
  }


  constructor(private d: NpcDeps) {
    this.pool = new FigureMaterialPool(d.shared);
    livePlayerSpec = () => structuredClone(d.player.spec);
    d.projectiles.figureHit = (from, dir, len, owner) => this.shotHit(from, dir, len, owner);
    d.projectiles.explosionHooks.push((at, r, dmg, push, owner) => this.explosion(at, r, dmg, push, owner));
    d.play.posedHooks.push(() => this.playerBlades());
    // the player cannot walk through NPCs either
    d.play.figureBlocker = (x, y, z) => this.blocksPlayer(x, y, z);

    scores.addSource(() => this.roster());
    // follow play mode the moment it turns on or off (not a frame later), so a level reloaded and
    // played within one tick still gets fresh figures
    const setActive = d.play.setActive.bind(d.play);
    d.play.setActive = (on: boolean) => {
      setActive(on);
      this.syncState();
    };
    this.bubbleLayer = document.createElement('div');
    this.bubbleLayer.className = 'npc-bubbles';
    document.body.append(this.bubbleLayer);
    installNpcPanel({
      preview: (id, spec) => this.setPreview(id, spec),
      frame: (id) => this.frameFigure(id),
      restoreCam: () => this.restoreCam(),
      currentSpec: (id, outfit, type, weapon) => {
        const b = d.world.bricks.get(id);
        const cfg = b ? readCfg(b) : null;
        const t = isNpcType(type) ? type : cfg?.type ?? 'zombie';
        const s = parseOutfit(outfit) ?? typeSpec(t);
        s.tool = WEAPON_IDS.has(weapon) ? weapon : null;
        return s;
      },
      typeSpec: (t) => typeSpec(isNpcType(t) ? t : 'zombie'),
      playerSpec: () => structuredClone(d.player.spec),
    });
    // the building tools reach NPCs through their figures and waypoints through their flags
    if (d.tools) {
      d.tools.figurePick = (ray) => this.pickFigure(ray);
      d.tools.figurePaint = (h, color, pickUp) => this.paintFigure(h, color, pickUp);
      d.tools.ghostDecor = { show: (b, o, v) => this.ghostShow(b, o, v), hide: () => this.ghostHide() };
    }
  }

  get active() {
    return this.d.play.active;
  }

  // =============================================================================== per frame

  frame(dt: number) {
    const active = this.active;
    this.syncState();
    // level / host settings changed (teams, team colours): re-dress the figures
    const st = activeSettings();
    if (st !== this.dressedFor) {
      this.dressedFor = st;
      for (const n of this.npcs.values()) if (n.alive && !n.ragdoll) this.dress(n);
    }
    if (this.previews.size) this.checkPreviews();
    if (active && !this.d.play.frozen) {
      if (this.mode === 'puppet') this.puppetStep(dt);
      else this.step(dt);
    }
    if (active) this.updateBubbles();
  }

  /** Follow play mode on / off and the spawners in the level. */
  private syncState() {
    const active = this.active;
    if (active !== this.wasActive) {
      this.wasActive = active;
      if (active) this.startPlay();
      else this.stopPlay();
    }
    this.sync();
  }

  /** Lockstep advance for tests: the player and the NPCs in 1/60 s steps. */
  advance(sec: number) {
    this.syncState();
    const n = Math.max(1, Math.round(sec / DT));
    for (let k = 0; k < n; k++) {
      this.d.play.advance(DT);
      this.step(DT);
    }
    this.updateBubbles();
  }

  /** Spawners in the world -> figures (added, changed or removed). */
  private sync() {
    const w = this.d.world;
    if (w.specialsVersion === this.seenVersion) return;
    this.seenVersion = w.specialsVersion;
    const live = new Set<number>();
    for (const b of w.specials.values()) {
      if (b.kind !== 'npc') continue;
      live.add(b.id);
      const key = `${b.x},${b.y},${b.z},${b.sx},${b.sz},${b.rot}|${JSON.stringify(b.props ?? {})}`;
      let n = this.npcs.get(b.id);
      if (n && n.key === key) continue;
      const cfg = readCfg(b);
      const spec = this.previews.get(b.id) ?? specOf(cfg);
      if (!n) {
        n = this.makeNpc(b.id, spec);
        this.npcs.set(b.id, n);
      }
      n.key = key;
      n.cfg = cfg;
      n.label = NPC_TYPE_LABEL[cfg.type];
      const sk = JSON.stringify(spec);
      if (sk !== n.specKey) {
        n.specKey = sk;
        n.ch.setSpec(spec);
      }
      const [fx, , fz] = footprint(b);
      n.home.set(b.x + fx / 2, b.y * PLATE_HEIGHT, b.z + fz / 2);
      n.homeFacing = facingOfDir(cfg.dir);
      // edit mode: stand on the marker; play mode: a new or changed spawner starts afresh
      if (!this.active) this.placeAtHome(n);
      else this.spawn(n, false);
    }
    for (const [id, n] of this.npcs)
      if (id > 0 && !live.has(id)) {
        this.disposeNpc(n);
        this.npcs.delete(id);
      }
    this.syncWaypoints();
  }

  // =============================================================================== waypoint flags

  /** Waypoint brick id -> its flag (edit mode; in play only with the debug view on). */
  private wpMarkers = new Map<number, { mesh: THREE.Mesh; key: string }>();
  /** View menu: show the waypoint flags while playing (debug). */
  showWaypointsInPlay = false;

  private syncWaypoints() {
    const w = this.d.world;
    const live = new Set<number>();
    for (const b of w.specials.values()) {
      if (b.kind !== 'waypoint') continue;
      live.add(b.id);
      const route = Number(prop<number>(b, 'route')) || 0;
      const key = `${b.x},${b.y},${b.z},${b.sx},${b.sz},${route}`;
      let m = this.wpMarkers.get(b.id);
      if (m && m.key === key) continue;
      if (!m) {
        const mesh = new THREE.Mesh(waypointGeometry(route, 1), this.pool.body);
        mesh.userData.waypoint = b.id;
        this.d.scene.add(mesh);
        this.wpMarkers.set(b.id, (m = { mesh, key }));
      } else m.mesh.geometry = waypointGeometry(route, 1);
      m.key = key;
      const [fx, , fz] = footprint(b);
      m.mesh.position.set(b.x + fx / 2, b.y * PLATE_HEIGHT, b.z + fz / 2);
    }
    for (const [id, m] of this.wpMarkers)
      if (!live.has(id)) {
        m.mesh.removeFromParent();
        this.wpMarkers.delete(id);
      }
    this.showWaypoints();
  }

  /** Flags show in edit mode, and in play only with the debug view on. */
  private showWaypoints() {
    const on = !this.active || this.showWaypointsInPlay;
    for (const m of this.wpMarkers.values()) m.mesh.visible = on;
  }

  // =============================================================================== the building tools on NPCs

  private raycaster = new THREE.Raycaster();

  /**
   * The NPC figure (edit mode: standing on its spawner; play mode: alive where it is) or waypoint
   * flag nearest along the ray, as its spawner / waypoint brick, with the body part hit.
   */
  pickFigure(ray: THREE.Ray): FigureHit | null {
    let best: FigureHit | null = null;
    const rc = this.raycaster;
    rc.ray.copy(ray);
    rc.near = 0;
    rc.far = 400;
    const min = new THREE.Vector3();
    const max = new THREE.Vector3();
    const w = this.d.world;
    for (const n of this.npcs.values()) {
      if (n.brickId < 0 || !n.ch.root.visible) continue;
      if (this.active && (!n.alive || n.gone)) continue;
      const b = w.bricks.get(n.brickId);
      if (!b) continue;
      // a box round the figure (arms out, held weapon) first, then the meshes themselves
      min.set(n.pos.x - 3, n.pos.y - 0.1, n.pos.z - 3);
      max.set(n.pos.x + 3, n.pos.y + BOX.h + 1.5, n.pos.z + 3);
      const t0 = rayBox(ray.origin, ray.direction, min, max, 400);
      if (t0 === null || (best && t0 > best.t)) continue;
      n.ch.root.updateMatrixWorld(true);
      const h = rc.intersectObject(n.ch.body, true).find((x) => (x.object as THREE.Mesh).isMesh && !x.object.userData.glow && !x.object.userData.prepass);
      if (!h || (best && h.distance >= best.t)) continue;
      let part: BodyPart | null = null;
      for (let o: THREE.Object3D | null = h.object; o && !part; o = o.parent) {
        const i = n.ch.partMeshes.indexOf(o as THREE.Mesh);
        if (i >= 0) part = PART_ORDER[i];
      }
      best = { brick: b, t: h.distance, point: h.point.clone(), part, box: { x: n.pos.x - BOX.r, y: n.pos.y / PLATE_HEIGHT, z: n.pos.z - BOX.r, sx: 2 * BOX.r, sy: BOX.h / PLATE_HEIGHT, sz: 2 * BOX.r } };
    }
    for (const [id, m] of this.wpMarkers) {
      if (!m.mesh.visible) continue;
      const p = m.mesh.position;
      min.set(p.x - 0.35, p.y, p.z - 0.35);
      max.set(p.x + WP_FLAG + 0.2, p.y + WP_POLE + 0.5, p.z + 0.35);
      const t = rayBox(ray.origin, ray.direction, min, max, 400);
      if (t === null || (best && t >= best.t)) continue;
      const b = w.bricks.get(id);
      if (!b) continue;
      best = { brick: b, t, point: ray.at(t, new THREE.Vector3()), part: null, box: { x: min.x, y: min.y / PLATE_HEIGHT, z: min.z, sx: max.x - min.x, sy: (max.y - min.y) / PLATE_HEIGHT, sz: max.z - min.z } };
    }
    return best;
  }

  /**
   * Painter on a figure: the part under the cursor takes the colour (stored in the spawner's
   * outfit, so it saves, undoes and goes online as one edit); Shift picks the part's colour up.
   */
  paintFigure(h: FigureHit, color: number, pickUp: boolean): string {
    const b = h.brick;
    if (b.kind !== 'npc') return 'Waypoints have no colour to paint: paint the plate under it.';
    if (!h.part) return 'Click a body part to paint it.';
    const cfg = readCfg(b);
    const spec = parseOutfit(cfg.outfit) ?? typeSpec(cfg.type);
    const pal = this.d.world.palette;
    if (pickUp) {
      const c = spec.colors[h.part as BodyPart];
      let bi = 0;
      let bd = Infinity;
      pal.forEach((e, i) => {
        const dd = (e.rgb[0] - c[0]) ** 2 + (e.rgb[1] - c[1]) ** 2 + (e.rgb[2] - c[2]) ** 2;
        if (dd < bd) {
          bd = dd;
          bi = i;
        }
      });
      this.d.tools?.pickColor(bi);
      return 'Picked up the colour.';
    }
    const rgb = pal[color]?.rgb;
    if (!rgb) return '';
    spec.colors = { ...spec.colors, [h.part]: [rgb[0], rgb[1], rgb[2]] };
    spec.tool = null; // the weapon is its own setting
    const json = JSON.stringify(spec);
    const ok = this.d.session.update(b.id, (d) => {
      d.props = { ...(d.props ?? {}), outfit: json };
    });
    return ok ? '' : 'Could not paint that figure.';
  }

  // ---- Placer / Mover previews: a see-through figure on each NPC spawner, a flag on each waypoint

  private ghostFigs: { ch: Character; anim: Animator; key: string }[] = [];
  private ghostWps: THREE.Mesh[] = [];
  private ghostWpMat: THREE.ShaderMaterial | null = null;

  private ghostShow(bricks: BrickData[], origin: [number, number, number], valid: boolean) {
    let fi = 0;
    let wi = 0;
    for (const b of bricks) {
      const [fx, , fz] = footprint(b);
      const at = new THREE.Vector3(origin[0] + b.x + fx / 2, (origin[1] + b.y) * PLATE_HEIGHT, origin[2] + b.z + fz / 2);
      if (b.kind === 'npc') {
        const cfg = readCfg(b);
        const spec = specOf(cfg);
        const key = JSON.stringify(spec) + cfg.type;
        let g = this.ghostFigs[fi];
        if (!g) {
          const ch = new Character(this.d.shared, spec);
          ch.setOptions(this.d.player.options);
          this.d.scene.add(ch.root);
          g = { ch, anim: new Animator(ch), key: '' };
          this.ghostFigs.push(g);
        }
        if (g.key !== key) {
          g.key = key;
          g.ch.setSpec(spec);
          restFigure(g.ch, g.anim, cfg.type);
        }
        const red: RGB = [235, 40, 30];
        g.ch.setColorOverride(valid ? null : Object.fromEntries(BODY_PARTS.map((p) => [p, red])));
        if (!valid) restFigure(g.ch, g.anim, cfg.type);
        g.ch.setFade(0.55);
        g.ch.root.position.copy(at);
        g.ch.root.rotation.y = facingOfDir(cfg.dir);
        g.ch.root.visible = true;
        fi++;
      } else if (b.kind === 'waypoint') {
        this.ghostWpMat ??= this.pool.alpha;
        let m = this.ghostWps[wi];
        if (!m) {
          m = new THREE.Mesh(waypointGeometry(0, 0.5), this.ghostWpMat);
          m.renderOrder = 4001;
          this.d.scene.add(m);
          this.ghostWps.push(m);
        }
        const route = Number(prop<number>(b, 'route')) || 0;
        m.geometry = waypointGeometry(valid ? route : -1, 0.5);
        m.position.copy(at);
        m.visible = true;
        wi++;
      }
    }
    for (let i = fi; i < this.ghostFigs.length; i++) this.ghostFigs[i].ch.root.visible = false;
    for (let i = wi; i < this.ghostWps.length; i++) this.ghostWps[i].visible = false;
  }

  private ghostHide() {
    for (const g of this.ghostFigs) g.ch.root.visible = false;
    for (const m of this.ghostWps) m.visible = false;
  }

  /** Test hook: what the previews show. */
  ghostInfo() {
    return {
      figures: this.ghostFigs.filter((g) => g.ch.root.visible).map((g) => ({ pos: g.ch.root.position.toArray().map((v) => +v.toFixed(2)), fade: g.ch.fade, face: g.ch.spec.face, red: !!g.ch.override })),
      waypoints: this.ghostWps.filter((m) => m.visible).map((m) => m.position.toArray().map((v) => +v.toFixed(2))),
    };
  }

  /** A new figure (a spawner's, or a room-filling bot's with a negative id). */
  private makeNpc(id: number, spec: CharacterSpec): Npc {
    const ch = new Character(this.d.shared, spec, this.pool);
    ch.setOptions(this.d.player.options);
    this.d.scene.add(ch.root);
    const n = new Npc(id, ch);
    const ph = this.d.physics;
    // moving brick bodies, other figures and the players block it (it cannot walk through them)
    n.extraBlocked = (x, y, z) => (ph ? ph.playHooks.blocked(x, y, z) : false) || this.figureBlocked(n, x, y, z);
    // walking into loose bricks and moving bodies pushes them, as the player does
    n.pushInto = (x, y, z, axis, speed) => {
      const gave = ph?.playHooks.pushFrom?.(x, y, z, axis, speed) ?? false;
      if (gave) n.pushingT = 0.4;
      return gave;
    };
    n.specKey = JSON.stringify(spec);
    n.unplate = nameplates.add({
      object: ch.root,
      name: () => n.label,
      kind: 'npc',
      health: () => Math.max(0, n.health) / Math.max(1, n.cfg.health),
      visible: () => this.active && n.alive && !n.gone && ch.root.visible,
      color: () => {
        const t = this.teamOf(n);
        return t === null ? null : activeSettings().teamColors[t] ?? null;
      },
    });
    return n;
  }

  private disposeNpc(n: Npc) {
    n.ragdoll?.dispose();
    n.bubble?.remove();
    n.unplate?.();
    n.ch.dispose();
  }

  /** Team uniform and weapon colour when the level has the NPC's team; its own look otherwise. */
  private dress(n: Npc) {
    const t = this.teamOf(n);
    if (t === null) {
      n.ch.setColorOverride(null);
      return;
    }
    const c = teamRGB(t);
    const k = UNIFORM_BLACK;
    n.ch.setColorOverride({ torso: c, hips: k, leftArm: k, rightArm: k, leftLeg: k, rightLeg: k, weapon: c });
  }

  /** Edit-mode pose: standing on the marker, rest pose (holding its weapon). */
  private placeAtHome(n: Npc) {
    n.pos.copy(n.home);
    n.vel.set(0, 0, 0);
    n.facing = n.homeFacing;
    n.ch.root.position.copy(n.home);
    n.ch.root.rotation.y = n.facing;
    n.ch.root.visible = true;
    n.ch.setGlow(0);
    n.ch.setHeldTool(undefined); // a weapon picked up in play is dropped
    this.dress(n);
    restFigure(n.ch, n.anim, n.cfg?.type ?? 'zombie');
  }

  private startPlay() {
    this.sync();
    this.showWaypoints();
    this.events.length = 0;
    if (this.mode === 'live') this.addFillerBots();
    for (const n of this.npcs.values()) this.spawn(n, false);
  }

  private stopPlay() {
    this.removeFillerBots();
    this.showWaypoints();
    for (const n of this.npcs.values()) {
      n.ragdoll?.dispose();
      n.ragdoll = null;
      n.alive = true;
      n.gone = false;
      n.bubble?.remove();
      n.bubble = null;
      n.anim.stopAction();
      this.placeAtHome(n);
    }
  }

  private spawn(n: Npc, again: boolean) {
    n.ragdoll?.dispose();
    n.ragdoll = null;
    n.alive = true;
    n.gone = false;
    n.deadT = 0;
    n.health = n.cfg.health;
    if (n.brickId < 0) this.placeFiller(n);
    n.pos.copy(n.home);
    n.pos.y += 0.01;
    n.vel.set(0, 0, 0);
    n.grounded = false;
    n.facing = n.homeFacing;
    n.target = null;
    n.state = 'idle';
    n.goal = null;
    n.waitT = 0.5 + ((n.uid * 0.37) % 1.5);
    n.thinkT = (n.uid * 0.071) % 0.3; // stagger thinking across figures
    n.routeIdx = 0;
    n.backSign = 1;
    n.cooldown = 0.5;
    n.swing = null;
    n.stuckT = 0;
    n.detourT = 0;
    n.sayArmed = true;
    n.sayUntil = 0;
    n.teleArmed = true;
    n.swim = 0;
    n.waterTop = -Infinity;
    n.climb = null;
    n.padFlight = false;
    n.path = null;
    n.ch.setHeldTool(undefined); // back with its own weapon
    n.anim.stopAction();
    n.anim.setLoco(n.undead ? UNDEAD_LOCO.idle : 'idle', 1, 0);
    this.dress(n);
    n.ch.root.visible = true;
    n.ch.root.position.copy(n.pos);
    n.ch.root.rotation.y = n.facing;
    if (again) {
      n.stats.respawns++;
      sound('player/respawn', { at: n.pos, volume: 0.6 });
      this.log(`respawn ${n.brickId}`);
    }
  }

  // =============================================================================== room-filling bots

  /**
   * The host's bots setting (Host Settings: "Fill the room with bots", quota = players in all):
   * bots that are not in the level, added while playing. With teams they join the smallest team
   * and fight the other teams; without teams they fight the players. They start and respawn on
   * spawn points of their team, like players.
   */
  private addFillerBots() {
    const s = activeSettings();
    if (!s.bots.enabled) return;
    // the people playing count toward the quota (offline: the local player)
    this.fillTo(Math.max(0, Math.min(32, s.bots.quota - (this.playerCountFn?.() ?? 1))));
  }

  /** Every NPC back to its start, alive (a new Capture the Flag round). */
  respawnAll() {
    if (!this.active || this.mode !== 'live') return;
    for (const n of this.npcs.values()) this.spawn(n, false);
  }

  /** Room-filling bots now. */
  fillerCount(): number {
    let k = 0;
    for (const id of this.npcs.keys()) if (id < 0 && id > SCRIPT_NPC_IDS) k++;
    return k;
  }

  /**
   * Add or remove room-filling bots until there are `want` (the newest go first). New bots join the
   * smallest team (players and bots counted) and start on a spawn point. Returns the bots added.
   */
  fillTo(want: number): Npc[] {
    const s = activeSettings();
    const added: Npc[] = [];
    const ids = [...this.npcs.keys()].filter((id) => id < 0 && id > SCRIPT_NPC_IDS).sort((a, b) => b - a); // -1, -2, ...
    for (let k = ids.length - 1; k >= want; k--) {
      const n = this.npcs.get(ids[k])!;
      this.disposeNpc(n);
      this.npcs.delete(ids[k]);
    }
    if (ids.length >= want) return added;
    const counts = [0, 0, 0, 0];
    const people = this.teamCountsFn?.();
    if (people) people.forEach((c, i) => (counts[i] += c));
    else {
      const mine = this.playerCombatant().team;
      if (mine !== null && mine !== undefined) counts[mine]++;
    }
    for (const n of this.npcs.values()) {
      const t = this.teamOf(n);
      if (t !== null && n.cfg.align === 'player') counts[t]++;
    }
    const allowed = s.allowedItems;
    const weapons = NPC_WEAPONS.map((w) => w.value).filter((v) => v && (allowed === null || allowed.includes(v)));
    for (let i = 0; this.fillerCount() < want && i < 64; i++) {
      const id = -(i + 1);
      if (this.npcs.has(id)) continue;
      const team = s.teams > 0 ? smallestTeam(counts, s.teams) : -1;
      if (team >= 0) counts[team]++;
      const weapon = weapons.length ? weapons[(i * 5 + 1) % weapons.length] : '';
      const spec = fillerSpec(i);
      spec.tool = weapon || null;
      const n = this.makeNpc(id, spec);
      // without teams the bots are a free-for-all: they fight the players and each other
      n.cfg = { type: 'bot', outfit: '', weapon, health: 100, align: team >= 0 ? 'player' : 'enemy', team, target: 'players', range: 70, patrol: 'wander', radius: 24, route: 0, dir: 0, speed: 14, damage: 20, respawn: true, respawnDelay: 3, line: '', faction: team >= 0 ? 'auto' : 'ffa', regen: 'level', regenRate: 1, fx: allSpecials() };
      n.label = `Bot ${i + 1}`;
      n.key = 'filler';
      this.npcs.set(id, n);
      added.push(n);
      if (this.active) this.spawn(n, false);
    }
    return added;
  }


  private removeFillerBots() {
    for (const [id, n] of this.npcs)
      if (id < 0 && id > SCRIPT_NPC_IDS) {
        this.disposeNpc(n);
        this.npcs.delete(id);
      }
  }

  /** A room-filling bot's start: a spawn point of its team (else neutral, else any), else near the player. */
  private placeFiller(n: Npc) {
    const name = teamSpawnName(this.teamOf(n));
    const spot = this.d.spawnFor?.(name) ?? null;
    if (spot) {
      const [fx, fz] = spot.size;
      n.home.set(spot.pos.x + (Math.random() - 0.5) * Math.max(0, fx - 2), spot.pos.y, spot.pos.z + (Math.random() - 0.5) * Math.max(0, fz - 2));
    } else {
      const a = (-n.brickId * 2.4) % (Math.PI * 2);
      const p = this.d.play.pos;
      n.home.set(p.x + Math.cos(a) * 8, p.y + 0.5, p.z + Math.sin(a) * 8);
    }
    n.homeFacing = Math.random() * Math.PI * 2;
  }

  // =============================================================================== simulation

  // ---- figures against figures: a coarse grid of where the NPCs stand, rebuilt each step

  private grid = new Map<number, Npc[]>();
  private static cell(x: number, z: number) {
    return (Math.floor(x / 4) + 4096) * 8192 + (Math.floor(z / 4) + 4096);
  }
  private rebuildGrid() {
    this.grid.clear();
    for (const n of this.npcs.values()) {
      if (!n.alive || n.gone) continue;
      const k = NpcSystem.cell(n.pos.x, n.pos.z);
      const l = this.grid.get(k);
      if (l) l.push(n);
      else this.grid.set(k, [n]);
    }
  }

  /** Two figure boxes (feet a and b) overlap (a hair smaller than the boxes, so touching is fine). */
  private static overlap(ax: number, ay: number, az: number, b: THREE.Vector3): boolean {
    const R = 2 * kin.FIG_R - 0.1;
    return Math.abs(ax - b.x) < R && Math.abs(az - b.z) < R && ay < b.y + kin.FIG_H - 0.05 && ay + kin.FIG_H - 0.05 > b.y;
  }

  /**
   * NPC `n` moving its feet to (x, y, z) would walk into another figure (an NPC, the player, a
   * network player). A figure it already overlaps does not block it (they come apart by steering).
   */
  private figureBlocked(n: Npc, x: number, y: number, z: number): boolean {
    if (!this.active) return false;
    const p = n.pos;
    const cx = Math.floor(x / 4);
    const cz = Math.floor(z / 4);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const l = this.grid.get((cx + i + 4096) * 8192 + (cz + j + 4096));
        if (!l) continue;
        for (const m of l) if (m !== n && m.alive && !m.gone && NpcSystem.overlap(x, y, z, m.pos) && !NpcSystem.overlap(p.x, p.y, p.z, m.pos)) return true;
      }
    const pm = this.d.play;
    if (pm.dead <= 0 && this.localTargetable() && NpcSystem.overlap(x, y, z, pm.pos) && !NpcSystem.overlap(p.x, p.y, p.z, pm.pos)) return true;
    for (const f of this.extFigures()) if (f.alive() && NpcSystem.overlap(x, y, z, f.pos) && !NpcSystem.overlap(p.x, p.y, p.z, f.pos)) return true;
    return false;
  }

  /** The player moving its feet to (x, y, z) would walk into an NPC (one it already overlaps does not count). */
  private blocksPlayer(x: number, y: number, z: number): boolean {
    if (!this.active || !this.npcs.size) return false;
    const p = this.d.play.pos;
    for (const m of this.npcs.values()) {
      if (!m.alive || m.gone || !m.ch.root.visible) continue;
      if (Math.abs(m.pos.x - x) > 3 || Math.abs(m.pos.z - z) > 3) continue;
      if (NpcSystem.overlap(x, y, z, m.pos) && !NpcSystem.overlap(p.x, p.y, p.z, m.pos)) return true;
    }
    return false;
  }

  // ---- path finding (play/npcPath.ts), a few searches per step at most

  private pathTurn = 0;
  /** Searches made so far (tests, the cost check). */
  pathStats = { searches: 0, nodes: 0 };

  private runPaths() {
    const list = [...this.npcs.values()];
    if (!list.length) return;
    let budget = 2;
    for (let k = 0; k < list.length && budget > 0; k++) {
      const n = list[(this.pathTurn + k) % list.length];
      if (!n.pathWanted || !n.alive || n.gone) continue;
      n.pathWanted = false;
      budget--;
      const r = findPath(this.d.world, n.pos, n.pathDest, { maxNodes: 900, hazards: this.hazardsFor(n) });
      this.pathStats.searches++;
      this.pathStats.nodes += r?.expanded ?? 0;
      n.pathT = this.clock;
      n.pathGoal.copy(n.pathDest);
      n.path = r && r.points.length ? r.points : null;
      n.pathJumps = r?.jumps ?? [];
      n.pathVia = r?.via ?? [];
      n.pathIdx = 0;
    }
    this.pathTurn = (this.pathTurn + 1) % list.length;
  }

  // ---- special bricks for path finding: lava to keep out of, teleporters and jump pads to use

  private hazardCache: { version: number; all: { lava: WBox[]; teleports: PathHazards['teleports']; pads: PathHazards['pads']; water: WBox[] } } | null = null;
  private hazardSets = new Map<string, PathHazards>();

  /** The special bricks path finding should know about for `n` (its Configure switches). */
  hazardsFor(n: Npc): PathHazards | null {
    const w = this.d.world;
    if (!this.hazardCache || this.hazardCache.version !== w.specialsVersion) {
      const box = (b: Brick): WBox => {
        const f = fineBox(b);
        return { x0: f.x0 * 0.2, y0: f.y0 * 0.2, z0: f.z0 * 0.2, x1: f.x1 * 0.2, y1: f.y1 * 0.2, z1: f.z1 * 0.2 };
      };
      const all = { lava: [] as WBox[], teleports: [] as PathHazards['teleports'], pads: [] as PathHazards['pads'], water: [] as WBox[] };
      for (const b of w.specials.values()) {
        if (b.kind === 'lava') {
          // a margin round lava: paths keep clear of it even where the figure cuts a corner
          const l = box(b);
          all.lava.push({ ...l, x0: l.x0 - 0.7, z0: l.z0 - 0.7, x1: l.x1 + 0.7, z1: l.z1 + 0.7 });
        }
        else if (b.kind === 'water') all.water.push(box(b));
        else if (b.kind === 'jumppad') all.pads.push({ box: box(b), force: Number(prop<number>(b, 'force')) || 0 });
        else if (b.kind === 'teleporter' && prop<string>(b, 'role') !== 'exit' && this.d.specials) {
          const to = this.d.specials.destination(b);
          if (to) all.teleports.push({ box: box(b), to: this.d.specials.arrivalSpot(to) });
        }
      }
      this.hazardCache = { version: w.specialsVersion, all };
      this.hazardSets.clear();
    }
    const fx = n.cfg.fx;
    const k = `${fx.lava ? 1 : 0}${fx.teleporter ? 1 : 0}${fx.jumppad ? 1 : 0}${fx.water ? 1 : 0}`;
    let h = this.hazardSets.get(k);
    if (!h) {
      const a = this.hazardCache.all;
      h = { lava: fx.lava ? a.lava : [], teleports: fx.teleporter ? a.teleports : [], pads: fx.jumppad ? a.pads : [], gravity: GRAVITY, water: fx.water ? a.water : [] };
      this.hazardSets.set(k, h);
    }
    return h.lava.length || h.teleports.length || h.pads.length || h.water!.length ? h : null;
  }

  /**
   * Steer toward `dest`: straight at it when it is in sight and about level (cheap, the usual case),
   * else along a path found around walls and up steps (jumping where the path says), asked for
   * again when the destination moved on or the path is old.
   */
  private steer(n: Npc, dest: THREE.Vector3, wish: THREE.Vector3, sees: boolean) {
    n.destY = dest.y;
    const dx = dest.x - n.pos.x;
    const dz = dest.z - n.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const dy = Math.abs(dest.y - n.pos.y);
    let direct = sees && dy < STEP_UP + 0.1 && this.clock >= n.pathUntil;
    if (direct) {
      // only straight at it if the way there is walkable (no gap to fall into, no step too high)
      if (this.clock - n.directT > 0.5 || n.directDest.distanceToSquared(dest) > 4) {
        n.directOk = this.walkableLine(n.pos, dest, n.cfg.fx.lava ? this.hazardsFor(n) : null);
        n.directT = this.clock;
        n.directDest.copy(dest);
      }
      direct = n.directOk;
    }
    if (direct) {
      n.path = null;
      wish.set(dx / dist, 0, dz / dist);
      return;
    }
    const stale = !n.path || n.pathIdx >= n.path.length || n.pathGoal.distanceToSquared(dest) > 9 || this.clock - n.pathT > 3;
    if (stale && this.clock - n.pathT > 0.5) {
      n.pathWanted = true;
      n.pathDest.copy(dest);
    }
    if (n.path) {
      let p: THREE.Vector3 | undefined = n.path[n.pathIdx];
      while (p && Math.hypot(p.x - n.pos.x, p.z - n.pos.z) < 0.6 && n.pos.y >= p.y - 0.3) p = n.path[++n.pathIdx];
      if (p) {
        n.destY = p.y;
        const ex = p.x - n.pos.x;
        const ez = p.z - n.pos.z;
        const l = Math.hypot(ex, ez) || 1;
        wish.set(ex / l, 0, ez / l);
        // a ledge higher than a step (the path says jump): jump when close to it
        if (n.grounded && n.pathJumps[n.pathIdx] && p.y - n.pos.y > STEP_UP + 0.05 && l < 2.6) {

          n.vel.y = 50.5;
          n.grounded = false;
          n.stats.jumps++;
        }
        return;
      }
    }
    wish.set(dx / dist, 0, dz / dist);
  }

  /** Walking straight from a to b keeps the feet on floors no more than a step apart (one-stud samples). */
  private walkableLine(a: THREE.Vector3, b: THREE.Vector3, hz: PathHazards | null = null): boolean {
    const w = this.d.world;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-3) return true;
    // the first 24 studs (it is looked at again every half second as the figure goes)
    const span = Math.min(len, 24);
    const n = Math.ceil(span);
    let y = a.y;
    for (let i = 1; i <= n; i++) {
      const f = ((i / n) * span) / len;
      const fl = floorNear(w, a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f, y, STEP_UP);
      if (fl === null || fl < y - STEP_UP - 0.01) return false;
      // lava on the way (a figure already in it may walk out)
      if (hz && inLava(hz, a.x + (b.x - a.x) * f, fl, a.z + (b.z - a.z) * f) && !inLava(hz, a.x, a.y, a.z)) return false;
      y = fl;
    }
    return span < len || Math.abs(y - b.y) < STEP_UP + 0.1;

  }

  private step(dt: number) {
    this.clock += dt;
    this.stepCount++;
    this.rebuildGrid();

    this.runPaths();
    const pp = this.d.play.pos;

    const cam = this.d.camera;
    cam.updateMatrixWorld();
    _frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const n of this.npcs.values()) {
      if (n.gone) continue;
      if (!n.alive) {
        this.tickDead(n, dt);
        continue;
      }
      // far figures think and move at a lower rate
      const far = Math.hypot(n.pos.x - pp.x, n.pos.z - pp.z) > FAR;
      n.acc += dt;
      const h = far ? 3 * DT : DT;
      while (n.acc >= h - 1e-9) {
        n.acc -= h;
        this.stepNpc(n, h);
        if (!n.alive) break;
      }
      // pose only figures in view; beyond POSE_HALF every other step
      if (!n.alive) continue;
      const dist = Math.hypot(n.pos.x - pp.x, n.pos.z - pp.z);
      if (dist >= ANIM_FAR || (dist > POSE_HALF && (this.stepCount + n.uid) % 2 === 1)) continue;
      _sphere.center.set(n.pos.x, n.pos.y + CENTRE, n.pos.z);
      if (_frustum.intersectsSphere(_sphere)) n.anim.apply();
    }
  }

  private tickDead(n: Npc, dt: number) {
    n.deadT += dt;
    n.ragdoll?.update(dt);
    if (n.ragdoll && n.deadT > 4) {
      n.ragdoll.dispose();
      n.ragdoll = null;
    }
    if (n.cfg.respawn) {
      if (n.deadT >= Math.max(1.5, n.cfg.respawnDelay)) this.spawn(n, true);
    } else if (n.deadT > 4) n.gone = true;
  }

  private stepNpc(n: Npc, dt: number) {
    const c = n.cfg;
    n.destY = -Infinity;
    n.cooldown = Math.max(0, n.cooldown - dt);
    n.thinkT -= dt;
    if (n.thinkT <= 0) {
      n.thinkT = 0.3;
      this.think(n);
    }

    // ---- what to do: wish direction (unit, horizontal) and speed factor
    const wish = _w.set(0, 0, 0);
    let speedK = 0;
    let faceAt: THREE.Vector3 | null = null;
    const tp = n.target ? this.targetPos(n.target) : null;
    const tool = n.tool;
    const ranged = tool ? RANGED[tool] : undefined;
    // a game objective (CTF) wins over a fight farther than its fight range (default 24), and over
    // any fight when urgent
    const goal = this.scriptGoals.get(n.brickId);
    const obj = goal ? { pos: goal, urgent: true } : (this.objective?.(n) ?? null);
    const fight = !!(n.target && tp) && !(obj && (obj.urgent || Math.hypot(tp!.x - n.pos.x, tp!.z - n.pos.z) > (obj.fight ?? 24)));
    if (obj && !fight) {
      n.state = 'patrol';
      const dx = obj.pos.x - n.pos.x;
      const dz = obj.pos.z - n.pos.z;
      if (Math.hypot(dx, dz) > 0.9 || Math.abs(obj.pos.y - n.pos.y) > 3) {
        this.steer(n, obj.pos, wish, true);
        speedK = 1;
      } else if (goal) {
        this.scriptGoals.delete(n.brickId);
        this.scriptReached?.(n.brickId);
      }
    } else if (n.target && tp) {
      const dx = tp.x - n.pos.x;
      const dz = tp.z - n.pos.z;
      const dist = Math.hypot(dx, dz);
      faceAt = tp;
      if (ranged) {
        if (dist > ranged.keep || !n.canSee) {
          this.steer(n, tp, wish, n.canSee);
          speedK = 1;
          n.state = 'chase';
        } else n.state = 'attack';
        if (n.canSee && dist < ranged.keep * 1.6 && n.cooldown <= 0 && this.facingTo(n, tp) > 0.9) this.fire(n, ranged.kind, ranged.refire);
      } else {
        const reach = this.reachOf(n);
        if (dist > reach * 0.8 || Math.abs(tp.y - n.pos.y) > 3) {
          this.steer(n, tp, wish, n.canSee);
          speedK = 1;
          n.state = 'chase';
        } else n.state = 'attack';
        if (dist <= reach && Math.abs(tp.y - n.pos.y) < 4 && n.cooldown <= 0 && !n.swing && this.facingTo(n, tp) > 0.6) this.startSwing(n);
      }
    } else {
      n.state = 'patrol';
      const goal = this.patrolGoal(n, dt);
      if (goal) {
        const dx = goal.x - n.pos.x;
        const dz = goal.z - n.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.8) {
          this.steer(n, goal, wish, true);
          speedK = c.type === 'npc' ? 0.7 : 0.55;
        }
      }
      // friendly figures turn to a player standing close by
      if (c.type === 'npc' && this.active && this.d.play.dead <= 0 && speedK === 0) {
        const pp = this.d.play.pos;
        if (Math.hypot(pp.x - n.pos.x, pp.z - n.pos.z) < 12) faceAt = pp;
      }
    }

    // ---- swing in progress: the blow lands part-way through
    if (n.swing) {
      const s = n.swing;
      s.t += dt;
      if (!s.done && s.t >= s.hitAt) {
        s.done = true;
        const p = this.targetPos(s.target);
        if (p && this.targetAlive(s.target)) {
          const dist = Math.hypot(p.x - n.pos.x, p.z - n.pos.z);
          if (dist <= s.reach + 0.6 && Math.abs(p.y - n.pos.y) < 4 && this.facingTo(n, p) > 0.3) this.hitTarget(n, s.target, c.damage);
        }
      }
      if (!n.anim.actionName) n.swing = null;
      if (n.cfg.type === 'zombie') speedK *= 0.3; // claws are planted
    }

    // ---- obstacle handling: blocked while trying to move -> jump a one-brick step or turn aside
    if (n.detourT > 0) {
      n.detourT -= dt;
      const s = n.detourSign;
      wish.set(-wish.z * s, 0, wish.x * s);
    }
    // keep a little apart from other figures
    if (speedK > 0) this.separate(n, wish);

    // swimming: slower, as for the player (the water's swim speed); thrown by a jump pad toward a
    // landing on its path: full air control and at least a run, to make the ledge
    if (n.grounded && n.vel.y <= 0) n.padFlight = false;
    const speed = n.padFlight ? Math.max(c.speed, 10) : c.speed * speedK * (n.swim > 0 ? n.swim : 1);
    const accel = n.grounded || n.swim > 0 || n.padFlight ? 120 : 30;
    const dvx = wish.x * speed - n.vel.x;
    const dvz = wish.z * speed - n.vel.z;
    const dl = Math.hypot(dvx, dvz);
    const maxDv = accel * dt;
    if (dl <= maxDv) {
      n.vel.x += dvx;
      n.vel.z += dvz;
    } else {
      n.vel.x += (dvx / dl) * maxDv;
      n.vel.z += (dvz / dl) * maxDv;
    }

    // facing: toward the target / the player, else along the movement
    let yaw = n.facing;
    if (faceAt) yaw = Math.atan2(faceAt.x - n.pos.x, faceAt.z - n.pos.z);
    else if (Math.hypot(n.vel.x, n.vel.z) > 0.5) yaw = Math.atan2(n.vel.x, n.vel.z);
    else if (n.state === 'patrol' && c.patrol === 'stand' && !n.goal) yaw = n.homeFacing;
    let diff = yaw - n.facing;
    diff -= 2 * Math.PI * Math.round(diff / (2 * Math.PI));
    n.facing += diff * Math.min(1, dt * (n.undead ? 6 : 12));

    // climbing out of water onto a bank up to a brick above it, as the player does (hold jump there)
    const climbing = this.climbOut(n, wish, speedK, dt);
    // swimming: up toward where it heads (a higher bank, a path point) or when stuck at a wall
    if (!climbing && n.swim > 0 && (n.destY > n.pos.y + 1 || (n.stuckT > 0.1 && speedK > 0))) n.vel.y = Math.max(n.vel.y, 16);
    // gravity (in water little of it, and slow sinking)
    const vy0 = n.vel.y;
    if (!n.grounded) n.vel.y = Math.max(n.vel.y - GRAVITY * (n.swim > 0 ? 0.22 : 1) * dt, -MAX_FALL * (n.swim > 0 ? 0.12 : 1));

    // move and collide (the player's kinematics)
    const w = this.d.world;
    const x0 = n.pos.x;
    const z0 = n.pos.z;
    const wasGrounded = n.grounded;
    const want = Math.hypot(n.vel.x, n.vel.z) * dt;
    kin.moveHorizontal(w, n, n.vel.x * dt, 0);
    kin.moveHorizontal(w, n, n.vel.z * dt, 2);
    this.d.physics?.playHooks.kickProps?.(n.pos.x, n.pos.y, n.pos.z, n.vel.x, n.vel.z);
    kin.moveVertical(w, n, ((vy0 + n.vel.y) / 2) * dt);
    if (wasGrounded && !n.grounded && n.vel.y <= 0) kin.snapDown(w, n);
    const moved = Math.hypot(n.pos.x - x0, n.pos.z - z0);
    // ride a moving brick body it stands on (physics), unless set not to
    const ph = this.d.physics;
    if (ph && n.grounded && c.fx.move) {
      const gv = ph.groundVelocity(n.pos.x, n.pos.y, n.pos.z);
      if (gv) {
        const nx = n.pos.x + gv.x * dt;
        const ny = n.pos.y + gv.y * dt;
        const nz = n.pos.z + gv.z * dt;
        if (!kin.blockedAt(w, nx, ny + 0.02, nz, n)) n.pos.set(nx, ny, nz);
        else if (!kin.blockedAt(w, nx, n.pos.y + 0.02, nz, n)) {
          n.pos.x = nx;
          n.pos.z = nz;
        }
      }
    }
    // blocked while trying to move (a wall taller than one brick): turn aside for a moment (not while
    // pushing something along that gives way)
    if (n.pushingT > 0) n.pushingT -= dt;
    if (speedK > 0 && want > 1e-4 && moved < want * 0.3 && n.pushingT <= 0) {
      n.stuckT += dt;
      if (n.stuckT > 0.25 && n.grounded) {
        n.stuckT = 0;
        n.stats.turns++;
        if (n.path && n.pathIdx < n.path.length) {
          // on a path and still stuck (another figure in the way): a short sidestep, then a new path
          n.detourT = 0.4;
          n.detourSign = -n.detourSign;
          n.pathWanted = true;
        } else if (this.clock >= n.pathUntil) {
          // a wall in the way: go round it on a path for a while
          n.pathUntil = this.clock + 4;
          n.pathT = -10;
        } else {
          n.detourT = 0.9;
          n.detourSign = -n.detourSign;
          if (n.state === 'patrol') n.goal = null; // pick another wander point
        }
      }
    } else n.stuckT = Math.max(0, n.stuckT - dt);

    if (n.pos.y < -60) {
      this.kill(n, new THREE.Vector3(), false, { kind: 'world', id: 'fall' }, 'fall');
      return;
    }
    // special bricks (lava, water, pads, teleporters, pickups), as for players
    this.npcSpecials(n, dt);
    if (!n.alive) return;
    // passive healing: like players (the level's setting), its own rate, or none
    const regen = c.regen === 'off' ? 0 : c.regen === 'on' ? c.regenRate : activeSettings().healthRegen;
    if (regen > 0 && n.health < c.health) n.health = Math.min(c.health, n.health + regen * dt);
    n.ch.root.position.copy(n.pos);
    n.ch.root.rotation.y = n.facing;

    // locomotion clip
    const hs = Math.hypot(n.vel.x, n.vel.z);
    const A = n.anim;
    A.ctx.toolId = n.tool;
    A.ctx.tool = toolClassOf(n.tool);
    A.ctx.left = n.ch.spec.handedness === 'left';
    if (!n.grounded) A.setLoco(n.vel.y > 0 ? 'jump' : 'fall', 1, 0.1);
    else if (hs < 0.8) A.setLoco(n.undead ? UNDEAD_LOCO.idle : 'idle', 1, 0.2);
    else if (n.undead) A.setLoco(UNDEAD_LOCO.walk, hs / NOMINAL_SPEED.shamble, 0.15);
    else if (hs < 11) A.setLoco('walk', hs / NOMINAL_SPEED.walk, 0.15);
    else A.setLoco('run', hs / NOMINAL_SPEED.run, 0.15);
    A.update(dt);
  }

  /**
   * Special bricks act on an NPC as on the player (play/specials.ts), each only if its Configure
   * switch is on: lava hurts (or kills at once), water makes it swim, health pads heal it (and go on
   * their cooldown for everyone), jump pads throw it up, teleporter entrances send it to the exit,
   * and a bot walking over a weapon pickup takes the weapon. Offline and on the host only.
   */
  private npcSpecials(n: Npc, dt: number) {
    const sp = this.d.specials;
    if (!sp) return;
    const fx = n.cfg.fx;
    let swim = 0;
    let waterTop = -Infinity;
    let onTele = false;
    for (const b of this.touchingSpecials(n.pos, sp)) {
      switch (b.kind) {
        case 'lava': {
          if (!fx.lava) break;
          const dmg = prop<boolean>(b, 'instakill') === true ? 1e9 : Number(prop<number>(b, 'damage')) * dt;
          if (dmg > 0) this.damageNpc(n, dmg, null, 0, { kind: 'world', id: 'lava' }, undefined, undefined, 'lava');
          if (!n.alive) return;
          break;
        }
        case 'water': {
          if (!fx.water) break;
          const [, fy] = footprint(b);
          const top = (b.y + fy) * PLATE_HEIGHT;
          waterTop = Math.max(waterTop, top);
          if (n.pos.y + 2.2 < top) swim = Math.max(0.1, Number(prop<number>(b, 'swim')) || 0.55);
          break;
        }
        case 'jumppad':
          if (!fx.jumppad || n.vel.y > 1 || !sp.onTopAt(n.pos, b)) break;
          n.vel.y = Number(prop<number>(b, 'force'));
          n.grounded = false;
          n.stats.pads++;
          sp.npcEvent({ type: 'jump', brick: b });
          this.log(`pad ${n.brickId} ${b.id}`);
          // on a path over this pad: head for the landing at once (steering in the air)
          if (n.path) {
            const k = n.pathVia.indexOf('pad', n.pathIdx);
            if (k >= 0 && k <= n.pathIdx + 2) {
              n.pathIdx = k;
              n.padFlight = true;
            }
          }
          break;
        case 'healpad':
          if (!fx.healpad || n.health >= n.cfg.health) break;
          {
            const heal = sp.npcHeal(b);
            if (heal > 0) {
              n.health = Math.min(n.cfg.health, n.health + heal);
              n.stats.heals++;
              this.log(`heal ${n.brickId} ${b.id}`);
            }
          }
          break;
        case 'pickup': {
          // bots take weapons they can fight with (others leave pickups for the players)
          if (!fx.pickup || n.cfg.type !== 'bot' || !sp.pickupReady(b)) break;
          const item = String(prop<string>(b, 'item'));
          if (!WEAPON_IDS.has(item) || item === n.tool) break;
          sp.npcTakePickup(b);
          n.ch.setHeldTool(item);
          n.stats.pickups++;
          this.log(`pickup ${n.brickId} ${item}`);
          break;
        }
        case 'teleporter': {
          if (!fx.teleporter) break;
          onTele = true;
          if (!n.teleArmed || prop<string>(b, 'role') === 'exit') break;
          const dest = sp.destination(b);
          if (!dest) break;
          sp.npcEvent({ type: 'teleport', from: b, to: dest, other: true });
          n.pos.copy(sp.arrivalSpot(dest));
          n.vel.set(0, Math.min(n.vel.y, 0), 0);
          n.teleArmed = false;
          n.stats.teleports++;
          this.log(`teleport ${n.brickId} ${b.id}->${dest.id}`);
          // a path from here on (the old one led across the map)
          n.path = null;
          n.pathT = -10;
          n.directT = -10;
          return;
        }
      }
    }
    if (!onTele) n.teleArmed = true;
    n.swim = swim;
    n.waterTop = waterTop;
  }

  /** Special bricks that act on figures, with their boxes (rebuilt when the specials change). */
  private actSpecials: { version: number; list: { b: Brick; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }[] } | null = null;
  private static readonly ACTING = new Set(['lava', 'water', 'jumppad', 'healpad', 'pickup', 'teleporter']);

  /**
   * Special bricks a figure at `p` touches. Few such bricks in the level (the usual case): their
   * boxes are tested directly, so a crowd on a level without them costs nothing; else a grid query.
   */
  private touchingSpecials(p: THREE.Vector3, sp: Specials): Brick[] {
    const w = this.d.world;
    if (!this.actSpecials || this.actSpecials.version !== w.specialsVersion) {
      const list = [];
      for (const b of w.specials.values()) {
        if (!b.kind || !NpcSystem.ACTING.has(b.kind)) continue;
        const f = fineBox(b);
        list.push({ b, x0: f.x0 * 0.2, y0: f.y0 * 0.2, z0: f.z0 * 0.2, x1: f.x1 * 0.2, y1: f.y1 * 0.2, z1: f.z1 * 0.2 });
      }
      this.actSpecials = { version: w.specialsVersion, list };
    }
    const list = this.actSpecials.list;
    if (!list.length) return [];
    if (list.length > 64) return sp.touchingAt(p);
    const out: Brick[] = [];
    const R = kin.FIG_R + 0.06;
    for (const e of list) if (p.x + R > e.x0 && p.x - R < e.x1 && p.z + R > e.z0 && p.z - R < e.z1 && p.y + kin.FIG_H + 0.06 > e.y0 && p.y - 0.06 < e.y1) out.push(e.b);
    return out;
  }

  /** Target search and line-of-sight upkeep (a few times a second). */
  private think(n: Npc) {
    const c = n.cfg;
    if (n.target) {
      const p = this.targetPos(n.target);
      const alive = this.targetAlive(n.target) && this.mayAttack(n, n.target);
      const dist = p ? n.pos.distanceTo(p) : Infinity;
      n.canSee = !!p && alive && this.lineOfSight(n, p);
      n.lostT = n.canSee ? 0 : n.lostT + 0.3;
      if (!alive || dist > c.range * 2 || n.lostT > 4) {
        n.target = null;
        n.goal = null;
        n.waitT = 1;
      }
    }
    if (n.target || c.target === 'none') return;
    let best: Target | null = null;
    let bestD = c.range;
    const consider = (t: Target) => {
      if (!this.targetAlive(t) || !this.mayAttack(n, t)) return;
      const p = this.targetPos(t)!;
      const dist = n.pos.distanceTo(p);
      if (dist >= bestD || !this.lineOfSight(n, p)) return;
      best = t;
      bestD = dist;
    };
    consider({ player: true });
    for (const x of this.extFigures()) consider({ player: false, ext: x });
    for (const m of this.npcs.values()) if (m !== n) consider({ player: false, npc: m });
    if (best) {
      n.target = best;
      n.canSee = true;
      n.lostT = 0;
      this.log(`target ${n.brickId} -> ${targetName(best)}`);
    }
  }

  /** The team an NPC plays for: its team setting, when the level has that many teams. */
  teamOf(n: Npc): number | null {
    const t = n.cfg.team;
    return t >= 0 && t < activeSettings().teams ? t : null;
  }

  /** An NPC for the damage rules (play/teams.ts). */
  combatant(n: Npc): Combatant {
    return { kind: 'npc', id: n.brickId, team: this.teamOf(n), alignment: n.cfg.align === 'enemy' ? 'hostile' : n.cfg.align, faction: factionOf(n.cfg.faction, n.cfg.type) };
  }

  private playerCombatant(): Combatant {
    return this.d.playerCombatant?.() ?? { kind: 'player', team: null };
  }

  private combatantOf(t: Target): Combatant {
    return t.player ? this.playerCombatant() : t.ext ? t.ext.combatant() : this.combatant(t.npc);
  }

  /** Who fired a shot, for the damage rules: an NPC, a network player, or the local player (own blasts). */
  ownerCombatant(owner: unknown): Combatant {
    if (owner instanceof Npc) return this.combatant(owner);
    if (isShotOwner(owner)) return owner.combatant();
    return { ...this.playerCombatant(), self: true };
  }

  /**
   * Whether two sides fight: never neutral figures, never two hostile ones; hostile against the
   * players' side; within the players' side only across teams (play/teams.ts sameSide).
   */
  private opposed(a: Combatant, b: Combatant): boolean {
    const side = (c: Combatant) => (c.kind === 'player' ? 'player' : c.alignment ?? 'hostile');
    const x = side(a);
    const y = side(b);
    if (x === 'neutral' || y === 'neutral') return false;
    // hostile against hostile: only across factions (or a lone wolf)
    if (x === 'hostile' && y === 'hostile') return a.faction !== b.faction || a.faction === 'ffa' || b.faction === 'ffa';
    if (x !== y) return true;
    return !sameSide(a, b);
  }

  /** Whether NPC `n` may go after target `t` (its targeting setting, sides and teams, No Target). */
  mayAttack(n: Npc, t: Target): boolean {
    const c = n.cfg;
    if (c.target === 'none') return false;
    if (!t.player && t.npc === n) return false;
    if ((t.player || t.ext) && (this.d.world.npcSettings.noTarget || c.target === 'enemies')) return false;
    return this.opposed(this.combatant(n), this.combatantOf(t));
  }

  private targetAlive(t: Target): boolean {
    if (t.player) return this.active && this.d.play.dead <= 0 && this.localTargetable();
    if (t.ext) return t.ext.alive() && this.extFigures().includes(t.ext);
    return t.npc.alive && !t.npc.gone && this.npcs.get(t.npc.brickId) === t.npc;
  }

  /** The local player can be targeted (online: only while it plays; its figure is hidden in the editor). */
  localTargetable: () => boolean = () => true;

  private targetPos(t: Target): THREE.Vector3 | null {
    return t.player ? this.d.play.pos : t.ext ? t.ext.pos : t.npc.pos;
  }

  private lineOfSight(n: Npc, p: THREE.Vector3): boolean {
    const from = _v.set(n.pos.x, n.pos.y + 4.4, n.pos.z);
    const to = new THREE.Vector3(p.x, p.y + 4.0, p.z);
    const dir = to.sub(from);
    const len = dir.length();
    if (len < 1e-3) return true;
    _ray.set(from, dir.divideScalar(len));
    const hit = pickGrid(this.d.world, _ray, len, undefined, true);
    return !hit || !hit.brick || hit.t >= len - 0.5;
  }

  /** Flat dot of the facing with the direction to p. */
  private facingTo(n: Npc, p: THREE.Vector3): number {
    const dx = p.x - n.pos.x;
    const dz = p.z - n.pos.z;
    const l = Math.hypot(dx, dz);
    if (l < 1e-4) return 1;
    return (Math.sin(n.facing) * dx + Math.cos(n.facing) * dz) / l;
  }

  private reachOf(n: Npc): number {
    const t = toolClassOf(n.tool);
    if (t === 'none') return 3.4;
    if (t === 'saber' || t === 'dsaber') return 5;
    return 4.6;
  }

  private patrolGoal(n: Npc, dt: number): THREE.Vector3 | null {
    const c = n.cfg;
    if (n.waitT > 0) {
      n.waitT -= dt;
      return null;
    }
    const reached = (g: THREE.Vector3) => Math.hypot(g.x - n.pos.x, g.z - n.pos.z) < 1;
    switch (c.patrol) {
      case 'stand':
        if (Math.hypot(n.home.x - n.pos.x, n.home.z - n.pos.z) > 1.5) return (n.goal = n.home);
        n.goal = null;
        return null;
      case 'wander': {
        if (!n.goal || reached(n.goal)) {
          if (n.goal) {
            n.goal = null;
            n.waitT = 1 + Math.random() * 2.5;
            return null;
          }
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * c.radius;
          n.goal = new THREE.Vector3(n.home.x + Math.cos(a) * r, n.home.y, n.home.z + Math.sin(a) * r);
        }
        return n.goal;
      }
      case 'backforth': {
        const f = n.homeFacing;
        const far = new THREE.Vector3(n.home.x + Math.sin(f) * c.radius, n.home.y, n.home.z + Math.cos(f) * c.radius);
        const g = n.backSign > 0 ? far : n.home;
        if (reached(g)) {
          n.backSign = -n.backSign;
          n.waitT = 0.6;
          return null;
        }
        return (n.goal = g);
      }
      case 'route': {
        const pts = this.route(c.route);
        if (!pts.length) {
          n.goal = null;
          return null;
        }
        const b = pts[n.routeIdx % pts.length];
        const [fx, , fz] = footprint(b);
        const g = new THREE.Vector3(b.x + fx / 2, b.y * PLATE_HEIGHT, b.z + fz / 2);
        if (reached(g)) {
          n.routeIdx = (n.routeIdx + 1) % pts.length;
          n.waitT = Math.max(0, Number(prop<number>(b, 'wait')) || 0);
          return null;
        }
        return (n.goal = g);
      }
    }
    return null;
  }

  /** Waypoints of a route, in id order (cached per specials change). */
  private route(r: number): Brick[] {
    const w = this.d.world;
    if (this.routesVersion !== w.specialsVersion) {
      this.routesVersion = w.specialsVersion;
      this.routes.clear();
      for (const b of [...w.specials.values()].sort((a, b) => a.id - b.id)) {
        if (b.kind !== 'waypoint') continue;
        const k = Number(prop<number>(b, 'route')) || 0;
        let l = this.routes.get(k);
        if (!l) this.routes.set(k, (l = []));
        l.push(b);
      }
    }
    return this.routes.get(r) ?? [];
  }

  private separate(n: Npc, wish: THREE.Vector3) {
    const away = (p: THREE.Vector3) => {
      const dx = n.pos.x - p.x;
      const dz = n.pos.z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 3.6 || d2 < 1e-6 || Math.abs(p.y - n.pos.y) > kin.FIG_H) return;
      const d = Math.sqrt(d2);
      wish.x += (dx / d) * (1.9 - d) * 0.8;
      wish.z += (dz / d) * (1.9 - d) * 0.8;
    };
    const cx = Math.floor(n.pos.x / 4);
    const cz = Math.floor(n.pos.z / 4);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) for (const m of this.grid.get((cx + i + 4096) * 8192 + (cz + j + 4096)) ?? []) if (m !== n && m.alive && !m.gone) away(m.pos);
    // players too (the local one and network players)
    if (this.d.play.dead <= 0 && this.localTargetable()) away(this.d.play.pos);
    for (const f of this.extFigures()) if (f.alive()) away(f.pos);

    const l = Math.hypot(wish.x, wish.z);
    if (l > 1) wish.multiplyScalar(1 / l);
  }

  // =============================================================================== attacks

  private startSwing(n: Npc) {
    const c = n.anim.ctx;
    c.toolId = n.tool;
    c.tool = toolClassOf(n.tool);
    let name: string | null;
    if (c.tool === 'none') name = 'claw';
    else name = chooseAttack(c.tool, { forward: false, back: false, left: false, right: false }, false, n.stats.hitsDealt + n.uid, 2);
    if (!name || !ACTION_CLIPS[name]) return;
    n.anim.action(name);
    const dur = ACTION_CLIPS[name].duration(c);
    const hitAt = name === 'claw' ? CLAW_HIT_AT : dur * 0.45;
    n.swing = { t: 0, hitAt, reach: this.reachOf(n), done: false, target: n.target! };
    n.cooldown = dur + (n.undead ? 0.45 : 0.25);
    if (c.tool === 'saber' || c.tool === 'dsaber') sound('weapon/saber_swing', { at: n.pos });
    else if (c.tool !== 'none') sound('weapon/sword_swing', { at: n.pos });
  }

  private fire(n: Npc, kind: 'bolt' | 'rocket', refire: number) {
    const tp = this.targetPos(n.target!)!;
    const f = n.facing;
    const fwd = new THREE.Vector3(Math.sin(f), 0, Math.cos(f));
    const side = new THREE.Vector3(fwd.z, 0, -fwd.x).multiplyScalar(n.ch.spec.handedness === 'left' ? 1 : -1);
    const muzzle = n.pos.clone().add(new THREE.Vector3(0, 4.1, 0)).addScaledVector(fwd, 2.6).addScaledVector(side, 1.5);
    const aim = new THREE.Vector3(tp.x, tp.y + CENTRE, tp.z);
    if (kind === 'rocket') aim.y = tp.y + 0.6; // at the feet: the splash does the work
    // a little spread so not every shot lands
    aim.x += (Math.random() - 0.5) * 1.6;
    aim.z += (Math.random() - 0.5) * 1.6;
    const dir = aim.sub(muzzle);
    this.d.projectiles.fire(kind, muzzle, dir, (n.ch.weaponColor() ?? [255, 60, 40]) as ShotRGB, n);
    n.anim.action('recoil');
    n.cooldown = refire;
    n.stats.shots++;
  }

  /** A blow from `n` lands on target `t`. */
  private hitTarget(n: Npc, t: Target, dmg: number) {
    const from = n.pos;
    n.stats.hitsDealt++;
    if (t.player) {
      const pm = this.d.play;
      const before = pm.health;
      pm.damage(dmg, this.combatant(n)); // the player's rules: friendly fire, damage mode, spawn protection
      if (pm.health < before) {
        const away = new THREE.Vector3(pm.pos.x - from.x, 0, pm.pos.z - from.z);
        if (away.lengthSq() < 1e-4) away.set(Math.sin(n.facing), 0, Math.cos(n.facing));
        away.normalize();
        pm.vel.x += away.x * 14;
        pm.vel.z += away.z * 14;
        if (pm.grounded) {
          pm.vel.y = 10;
          pm.grounded = false;
        }
        // (the hurt sound: the player's own onDamaged, main.ts)
      }
      this.log(`hit player ${n.brickId} ${dmg}`);
    } else if (t.ext) {
      t.ext.hurt(dmg, this.combatant(n), from, 14, 'claw');
      this.log(`hit ${t.ext.key} ${n.brickId} ${dmg}`);
    } else {
      this.damageNpc(t.npc, dmg, from, 14, this.combatant(n), n);
      this.log(`hit npc ${n.brickId}->${t.npc.brickId} ${dmg}`);
    }
    if (n.tool) sound('melee/sword_brick', { at: n.pos, volume: 0.5 });
  }

  /**
   * Damage an NPC from `attacker` (at `from`, or an explosion), after the damage rules (friendly
   * fire, damage mode); knockback `push` studs/s. Returns the damage taken.
   */
  damageNpc(n: Npc, dmg: number, from: THREE.Vector3 | null, push: number, attacker: Combatant, by?: Npc, byExt?: ExtFigure, cause?: DeathCause): number {
    if (!n.alive || n.gone || dmg <= 0 || !this.active) return 0;
    dmg = damageAfterRules(dmg, attacker, this.combatant(n));
    if (dmg <= 0) return 0;
    n.health -= dmg;
    n.stats.hitsTaken++;
    const away = from ? new THREE.Vector3(n.pos.x - from.x, 0, n.pos.z - from.z) : new THREE.Vector3();
    if (away.lengthSq() > 1e-4) away.normalize();
    n.vel.x += away.x * push;
    n.vel.z += away.z * push;
    if (n.grounded && push > 0) {
      n.vel.y = 8;
      n.grounded = false;
    }
    // hit by someone it may fight: turn on the attacker if it has nothing better to do
    if (!n.target && !attacker.self) {
      const t: Target | null = byExt ? { player: false, ext: byExt } : attacker.kind === 'player' ? { player: true } : by && by !== n ? { player: false, npc: by } : null;
      if (t && this.mayAttack(n, t)) n.target = t;
    }

    if (n.health <= 0) this.kill(n, away.multiplyScalar(push * 0.6), true, attacker, cause ?? (from ? 'weapon' : 'explosion'));
    else hurtSound(`npc:${n.brickId}`, n.pos); // the player's hurt sound (the Character Setup flinch)
    return dmg;
  }

  /**
   * In the water near its surface, heading for something higher (a bank, a path point up) or stuck at
   * a wall: a hop onto a ledge up to a brick above the water in the way it goes (kinematic ledgeAhead).
   * True while climbing.
   */
  private climbOut(n: Npc, wish: THREE.Vector3, speedK: number, dt: number): boolean {
    const c = n.climb;
    if (c) {
      c.t -= dt;
      if (n.pos.y >= c.top - 0.05) {
        const along = n.vel.x * c.dx + n.vel.z * c.dz;
        if (along < 7) {
          n.vel.x += c.dx * (7 - along);
          n.vel.z += c.dz * (7 - along);
        }
      }
      if (c.t <= 0 || (n.grounded && n.pos.y >= c.top - 0.05)) n.climb = null;
      return true;
    }
    if (!(n.waterTop > n.pos.y) || n.pos.y + 2.2 < n.waterTop - 1.6 || speedK <= 0) return false;
    if (!(n.destY > n.pos.y + 0.5 || n.stuckT > 0.1)) return false;
    const hs = Math.hypot(wish.x, wish.z);
    const dx = hs > 0.1 ? wish.x / hs : Math.sin(n.facing);
    const dz = hs > 0.1 ? wish.z / hs : Math.cos(n.facing);
    const top = kin.ledgeAhead(this.d.world, n, dx, dz, n.waterTop + kin.CLIMB_OUT);
    if (top === null) return false;
    n.vel.y = Math.max(n.vel.y, Math.sqrt(2 * GRAVITY * (top - n.pos.y + 0.6)));
    n.grounded = false;
    n.climb = { dx, dz, top, t: 0.9 };
    this.log(`climb out ${n.brickId}`);
    return true;
  }

  /** `n` dies; `killer` dealt the blow (a 'world' combatant = lava, falling): counted on the scoreboard. */
  private kill(n: Npc, push: THREE.Vector3, ragdoll: boolean, killer: Combatant | null, cause: DeathCause) {
    scores.kill(this.combatant(n), killer, cause);
    n.alive = false;
    n.health = 0;
    n.deadT = 0;
    n.swing = null;
    n.target = null;
    n.stats.deaths++;
    n.anim.stopAction();
    n.bubble?.remove();
    n.bubble = null;
    if (ragdoll) {
      n.ch.root.updateMatrixWorld(true);
      n.ragdoll = new Ragdoll(this.d.scene, this.d.world, n.ch, push.add(n.vel.clone().multiplyScalar(0.5)), this.d.physics?.playHooks);
      sound('player/death', { at: n.pos });
      this.scream(n);
    }
    n.ch.root.visible = false;
    this.log(`die ${n.brickId}`);
  }

  /** The death scream: the player's, lower for zombies and skeletons, a different pitch each time. */
  private scream(n: Npc) {
    const undead = n.cfg.type === 'zombie' || n.cfg.type === 'skeleton';
    sound(undead ? 'npc/scream' : 'player/scream', { at: n.pos, rate: SCREAM_RATE[n.cfg.type] });
  }

  // ---- the player's weapons against NPCs ------------------------------------------------

  /** Swept blade segments of the player's held melee weapon against NPC boxes (after posing). */
  private playerBlades() {
    const pm = this.d.play;
    const pl = this.d.player;
    const tool = pl.heldTool;
    // (a level script's tool only looks like a blade: its script deals the damage)
    const def = tool && !pm.slot.startsWith('s:') ? BLADES[tool] : undefined;
    const action = pm.animator.actionName;
    const attacking = !!def && !!action && action !== 'stagger' && action !== 'use' && action !== 'recoil' && pm.dead <= 0;
    if (!attacking) {
      this.bladeAction = null;
      this.bladePrev = [];
      return;
    }
    if (action !== this.bladeAction || pm.animator.actionTime < this.bladeT) {
      this.bladeHit.clear();
      this.bladeHitExt.clear();
      this.bladePrev = [];
    }
    this.bladeAction = action;
    this.bladeT = pm.animator.actionTime;
    pl.hand.updateWorldMatrix(true, false);
    const lit = tool === 'tool-double-beam-saber' ? pm.animator.ctx.blades : def!.segs.length;
    const dmg = PLAYER_BLADE_DAMAGE[tool!] ?? 30;
    for (let i = 0; i < lit; i++) {
      const [s0, s1] = def!.segs[i];
      const a1 = new THREE.Vector3(...s0).applyMatrix4(pl.hand.matrixWorld);
      const b1 = new THREE.Vector3(...s1).applyMatrix4(pl.hand.matrixWorld);
      const prev = this.bladePrev[i] ?? [a1, b1];
      this.bladePrev[i] = [a1, b1];
      for (const n of this.npcs.values()) {
        if (!n.alive || n.gone || this.bladeHit.has(n.brickId)) continue;
        if (Math.abs(n.pos.x - pm.pos.x) > 9 || Math.abs(n.pos.z - pm.pos.z) > 9) continue;
        const min = new THREE.Vector3(n.pos.x - BOX.r, n.pos.y, n.pos.z - BOX.r);
        const max = new THREE.Vector3(n.pos.x + BOX.r, n.pos.y + BOX.h, n.pos.z + BOX.r);
        let hit = false;
        for (let k = 0; k <= 3 && !hit; k++) {
          const f = k / 3;
          const a = prev[0].clone().lerp(a1, f);
          const b = prev[1].clone().lerp(b1, f);
          const d = b.sub(a);
          const len = d.length();
          if (len < 1e-3) continue;
          hit = rayBox(a, d.divideScalar(len), min, max, len) !== null;
        }
        if (!hit) continue;
        this.bladeHit.add(n.brickId);
        if (this.mode === 'puppet') {
          // a member's game: the host checks the hit and applies it
          if (!canDamage(this.playerCombatant(), this.combatant(n))) continue;
          this.claim?.({ id: n.brickId, tool: tool! });
        } else if (!this.damageNpc(n, dmg, pm.pos, 16, this.playerCombatant())) continue; // a friend (friendly fire off)
        sound(def!.kind === 'saber' ? 'melee/saber_brick' : 'melee/sword_brick', { at: n.pos, volume: 0.7 });
        this.log(`player blade ${n.brickId} ${dmg}`);
      }
      // network players (host: applied; member: reported to the host)
      for (const x of this.extFigures()) {
        if (!x.alive() || this.bladeHitExt.has(x.key)) continue;
        if (Math.abs(x.pos.x - pm.pos.x) > 9 || Math.abs(x.pos.z - pm.pos.z) > 9) continue;
        if (!canDamage(this.playerCombatant(), x.combatant())) continue;
        const min = new THREE.Vector3(x.pos.x - BOX.r, x.pos.y, x.pos.z - BOX.r);
        const max = new THREE.Vector3(x.pos.x + BOX.r, x.pos.y + BOX.h, x.pos.z + BOX.r);
        let hit = false;
        for (let k = 0; k <= 3 && !hit; k++) {
          const f = k / 3;
          const a = prev[0].clone().lerp(a1, f);
          const b = prev[1].clone().lerp(b1, f);
          const d = b.sub(a);
          const len = d.length();
          if (len < 1e-3) continue;
          hit = rayBox(a, d.divideScalar(len), min, max, len) !== null;
        }
        if (!hit) continue;
        this.bladeHitExt.add(x.key);
        if (!x.hurt(dmg, this.playerCombatant(), pm.pos, 16, 'blade', tool)) continue;
        sound(def!.kind === 'saber' ? 'melee/saber_brick' : 'melee/sword_brick', { at: x.pos, volume: 0.7 });
        this.log(`player blade ${x.key} ${dmg}`);
      }
    }
  }

  /**
   * Projectile against figures: NPCs, and the player for NPC shots. Shots pass through the shooter
   * and anyone the damage rules protect from it (friends with friendly fire off).
   */
  private shotHit(from: THREE.Vector3, dir: THREE.Vector3, len: number, owner: unknown) {
    if (!this.active) return null;
    const shooter = owner instanceof Npc ? owner : null;
    const so = !shooter && isShotOwner(owner) ? owner : null;
    const by = shooter ? this.combatant(shooter) : so ? so.combatant() : this.playerCombatant();
    // a member's game draws shots only: the host's shots do the damage
    const puppet = this.mode === 'puppet';
    const bolt = shooter ? BOLT_DAMAGE : PLAYER_BOLT_DAMAGE;
    let best: { t: number; hit(kind: 'bolt' | 'rocket'): void } | null = null;
    const min = new THREE.Vector3();
    const max = new THREE.Vector3();
    const test = (p: THREE.Vector3, onHit: (kind: 'bolt' | 'rocket') => void) => {
      min.set(p.x - BOX.r, p.y, p.z - BOX.r);
      max.set(p.x + BOX.r, p.y + BOX.h, p.z + BOX.r);
      const t = rayBox(from, dir, min, max, len);
      if (t !== null && (!best || t < best.t)) best = { t, hit: onHit };
    };
    for (const n of this.npcs.values()) {
      if (!n.alive || n.gone || n === shooter || !canDamage(by, this.combatant(n))) continue;
      test(n.pos, (kind) => {
        if (kind === 'bolt' && !puppet) this.damageNpc(n, bolt, from, 6, by, shooter ?? undefined, so?.ext);
      });
    }
    for (const x of this.extFigures()) {
      if (!x.alive() || x === so?.ext || !canDamage(by, x.combatant())) continue;
      test(x.pos, (kind) => {
        if (kind === 'bolt' && !puppet) x.hurt(bolt, by, from, 6, 'bolt');
      });
    }
    const pm = this.d.play;
    if ((shooter || so) && pm.dead <= 0 && this.localTargetable() && canDamage(by, this.playerCombatant()))
      test(pm.pos, (kind) => {
        if (kind === 'bolt' && !puppet) {
          pm.damage(bolt, by);
          this.log(`shot player ${shooter ? shooter.brickId : so!.ext?.key ?? '?'}`);
        }
      });
    return best;
  }

  private explosion(at: THREE.Vector3, radius: number, damage: number, push: number, owner: unknown) {
    if (!this.active || this.mode === 'puppet') return;
    const shooter = owner instanceof Npc ? owner : null;
    const so = !shooter && isShotOwner(owner) ? owner : null;
    const by = shooter ? this.combatant(shooter) : so ? so.combatant() : this.playerCombatant();
    for (const x of this.extFigures()) {
      if (!x.alive()) continue;
      const dist = new THREE.Vector3(x.pos.x, x.pos.y + CENTRE, x.pos.z).distanceTo(at);
      if (dist > radius) continue;
      const k = 1 - dist / radius;
      const own = x === so?.ext;
      x.hurt(damage * k * (own ? 0.5 : 1), own ? { ...by, self: true } : by, at, push * k, 'blast');
    }
    for (const n of this.npcs.values()) {
      if (!n.alive || n.gone) continue;
      const c = new THREE.Vector3(n.pos.x, n.pos.y + CENTRE, n.pos.z);
      const dist = c.distanceTo(at);
      if (dist > radius) continue;
      const k = 1 - dist / radius;
      // own blast: half damage and always allowed (as for the player)
      const own = n === shooter;
      if (this.damageNpc(n, damage * k * (own ? 0.5 : 1), at, push * k * 0.5, own ? { ...by, self: true } : by, shooter ?? undefined, so?.ext) > 0) this.log(`blast ${n.brickId}`);
    }
  }

  // =============================================================================== online (netplay)

  /** Host: every NPC's state for the snapshot. */
  netRecords(): { id: number; s: FigState }[] {
    const out: { id: number; s: FigState }[] = [];
    if (!this.active) return out;
    for (const n of this.npcs.values()) {
      const a = animFields(n.anim, n.seqTrack);
      const st = readStyle(0);
      out.push({
        id: n.brickId,
        s: {
          flags: (n.alive ? FLAG.ALIVE : 0) | (n.gone ? FLAG.GONE : 0),
          x: n.pos.x,
          y: n.pos.y,
          z: n.pos.z,
          facing: n.facing,
          ...a,
          tool: toolIndex(n.tool),
          style: (n.anim.ctx.left ? 16 : 0) | (st.blades === 1 ? 4 : 0),
          health: (Math.max(0, n.health) / Math.max(1, n.cfg.health)) * 255,
        },
      });
    }
    return out;
  }

  /** Host: the room-filling bots, for members to make their puppets. */
  fillerInfo(): FillerInfo[] {
    const out: FillerInfo[] = [];
    for (const [id, n] of this.npcs) if (id < 0) out.push({ id, label: n.label, spec: structuredClone(n.ch.spec), cfg: { ...n.cfg } });
    return out;
  }

  /** Member: a host NPC's state at host time t (ms). */
  puppetPush(id: number, t: number, s: FigState) {
    let b = this.puppetBuf.get(id);
    if (!b) this.puppetBuf.set(id, (b = new SampleBuffer()));
    b.push(t, s);
  }

  /** Member: the host's room-filling bots now (puppets made or removed to match). */
  puppetFillers(list: FillerInfo[]) {
    const want = new Set(list.map((f) => f.id));
    for (const [id, n] of [...this.npcs])
      if (id < 0 && !want.has(id)) {
        this.disposeNpc(n);
        this.npcs.delete(id);
        this.puppetBuf.delete(id);
      }
    for (const f of list) {
      if (this.npcs.has(f.id) || f.id >= 0) continue;
      const n = this.makeNpc(f.id, f.spec);
      n.cfg = { ...f.cfg };
      n.label = f.label;
      n.key = 'filler';
      this.npcs.set(f.id, n);
      if (this.active) this.spawn(n, false);
    }
  }

  /** Member: figures follow the host's snapshots (drawn at puppetTime), animations from the records. */
  private puppetStep(dt: number) {
    this.clock += dt;
    this.stepCount++;
    const t = this.puppetTime();
    const pp = this.d.play.pos;
    const cam = this.d.camera;
    cam.updateMatrixWorld();
    _frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const [id, n] of this.npcs) {
      const smp = this.puppetBuf.get(id)?.at(t);
      if (!smp) {
        if (!n.alive) this.tickPuppetDead(n, dt);
        continue;
      }
      const v = smp.v;
      const alive = !!(v.flags & FLAG.ALIVE);
      n.gone = !!(v.flags & FLAG.GONE);
      const hpBefore = n.health;
      n.health = (v.health / 255) * n.cfg.health;
      // hurt on the host: the same hurt sound here
      if (alive && n.alive && n.health < hpBefore - 0.5) hurtSound(`npc:${n.brickId}`, n.pos);
      // a weapon picked up on the host
      const held = toolName(v.tool);
      if (alive && held !== n.tool) n.ch.setHeldTool(held === n.ch.spec.tool ? undefined : held);
      if (alive && !n.alive) this.spawn(n, true);
      else if (!alive && n.alive) this.puppetDie(n);
      if (!n.alive) {
        this.tickPuppetDead(n, dt);
        continue;
      }
      n.pos.set(smp.x, smp.y, smp.z);
      n.facing = smp.facing;
      n.ch.root.position.copy(n.pos);
      n.ch.root.rotation.y = n.facing;
      const A = n.anim;
      A.ctx.toolId = n.tool;
      A.ctx.tool = toolClassOf(n.tool);
      A.ctx.left = n.ch.spec.handedness === 'left';
      const before = A.actionName;
      driveAnimator(A, v, n.puppetSeq);
      if (A.actionName && A.actionName !== before) this.puppetActionSound(n, A.actionName);
      A.update(dt);
      const dist = Math.hypot(n.pos.x - pp.x, n.pos.z - pp.z);
      if (dist >= ANIM_FAR || (dist > POSE_HALF && (this.stepCount + n.uid) % 2 === 1)) continue;
      _sphere.center.set(n.pos.x, n.pos.y + CENTRE, n.pos.z);
      if (_frustum.intersectsSphere(_sphere)) A.apply();
    }
  }

  private puppetActionSound(n: Npc, action: string) {
    const c = toolClassOf(n.tool);
    if (action === 'recoil') return;
    if (c === 'saber' || c === 'dsaber') sound('weapon/saber_swing', { at: n.pos });
    else if (c !== 'none' && c !== 'ranged') sound('weapon/sword_swing', { at: n.pos });
  }

  private puppetDie(n: Npc) {
    n.alive = false;
    n.deadT = 0;
    n.stats.deaths++;
    n.anim.stopAction();
    n.bubble?.remove();
    n.bubble = null;
    n.ch.root.updateMatrixWorld(true);
    n.ragdoll = new Ragdoll(this.d.scene, this.d.world, n.ch, n.vel.clone().multiplyScalar(0.5), undefined);
    n.ch.root.visible = false;
    sound('player/death', { at: n.pos });
    this.scream(n);
    this.log(`die ${n.brickId}`);
  }

  private tickPuppetDead(n: Npc, dt: number) {
    n.deadT += dt;
    n.ragdoll?.update(dt);
    if (n.ragdoll && n.deadT > 4) {
      n.ragdoll.dispose();
      n.ragdoll = null;
    }
  }

  /**
   * Switch between running the AI here ('live') and following the host ('puppet'). Becoming the
   * host mid-game (the old host left): every figure carries on from where its puppet stood, with
   * its health, and starts thinking afresh.
   */
  setMode(mode: 'live' | 'puppet') {
    if (mode === this.mode) return;
    this.mode = mode;
    this.puppetBuf.clear();
    for (const n of this.npcs.values()) {
      n.target = null;
      n.swing = null;
      n.goal = null;
      n.state = 'idle';
      n.vel.set(0, 0, 0);
      n.grounded = false;
      n.puppetSeq.seq = -1;
      n.path = null;
    }
  }

  // =============================================================================== speech bubbles


  private updateBubbles() {
    const pm = this.d.play;
    const cam = this.d.camera as THREE.PerspectiveCamera;
    const canvas = document.getElementById('view') as HTMLCanvasElement | null;
    const r = canvas?.getBoundingClientRect();
    for (const n of this.npcs.values()) {
      const text = n.cfg.line ? phraseText(n.cfg.line) : null;
      if (!text || !n.alive || n.gone) {
        if (n.bubble) n.bubble.style.display = 'none';
        continue;
      }
      const dist = Math.hypot(pm.pos.x - n.pos.x, pm.pos.z - n.pos.z);
      if (dist > 18) n.sayArmed = true;
      if (dist < 12 && n.sayArmed && pm.dead <= 0) {
        n.sayArmed = false;
        n.sayUntil = this.clock + 5;
        this.log(`say ${n.brickId} ${n.cfg.line}`);
      }
      const show = this.clock < n.sayUntil;
      if (!show) {
        if (n.bubble) n.bubble.style.display = 'none';
        continue;
      }
      if (!n.bubble) {
        n.bubble = document.createElement('div');
        n.bubble.className = 'npc-bubble';
        this.bubbleLayer.append(n.bubble);
      }
      n.bubble.textContent = text;
      const p = new THREE.Vector3(n.pos.x, n.pos.y + 6.6, n.pos.z).project(cam);
      if (p.z > 1 || !r) {
        n.bubble.style.display = 'none';
        continue;
      }
      n.bubble.style.display = '';
      n.bubble.style.left = `${r.left + ((p.x + 1) / 2) * r.width}px`;
      n.bubble.style.top = `${r.top + ((1 - p.y) / 2) * r.height}px`;
    }
  }

  // =============================================================================== appearance editor

  private setPreview(id: number, spec: CharacterSpec | null) {
    const n = this.npcs.get(id);
    if (spec) this.previews.set(id, structuredClone(spec));
    else this.previews.delete(id);
    if (!n) return;
    const s = spec ?? specOf(n.cfg);
    n.specKey = JSON.stringify(s);
    n.ch.setSpec(s);
    if (!this.active) this.placeAtHome(n);
  }

  /** Drop previews whose Configure panel has closed (cancelled or applied). */
  private checkPreviews() {
    for (const id of [...this.previews.keys()]) {
      if (document.querySelector(`.config-dialog[data-brick="${id}"]`)) continue;
      this.setPreview(id, null);
    }
  }

  private savedCam: { pos: THREE.Vector3; yaw: number; pitch: number } | null = null;

  private frameFigure(id: number) {
    const n = this.npcs.get(id);
    if (!n) return;
    const fly = this.d.fly;
    if (!this.savedCam) this.savedCam = { pos: this.d.camera.position.clone(), yaw: fly.yaw, pitch: fly.pitch };
    const f = n.homeFacing;
    const fwd = new THREE.Vector3(Math.sin(f), 0, Math.cos(f));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    // in front of the figure, a little to its side so the panel on the right does not cover it
    const pos = n.home.clone().addScaledVector(fwd, 9).addScaledVector(right, -2.5).add(new THREE.Vector3(0, 3.6, 0));
    const look = n.home.clone().add(new THREE.Vector3(0, 2.6, 0)).sub(pos);
    fly.setPose(pos, Math.atan2(-look.x, -look.z), Math.atan2(look.y, Math.hypot(look.x, look.z)));
    document.body.classList.add('editing-character');
  }

  private restoreCam() {
    document.body.classList.remove('editing-character');
    if (this.savedCam) this.d.fly.setPose(this.savedCam.pos, this.savedCam.yaw, this.savedCam.pitch);
    this.savedCam = null;
  }

  // =============================================================================== menus, hooks

  /** Items for the editor's Edit menu (level-wide NPC settings). */
  menuItems() {
    return [
      { sep: true, label: '' },
      { label: 'No Target (NPCs ignore players)', action: 'npc:notarget' as const, check: () => this.d.world.npcSettings.noTarget },
    ];
  }

  onMenu(a: string) {
    if (a === 'npc:notarget') this.setNoTarget(!this.d.world.npcSettings.noTarget);
    if (a === 'npc:waypoints') {
      this.showWaypointsInPlay = !this.showWaypointsInPlay;
      this.showWaypoints();
      this.d.status(this.showWaypointsInPlay ? 'NPC waypoint flags show in play mode too.' : 'NPC waypoint flags show in the editor only.');
    }
  }

  setNoTarget(on: boolean) {
    this.d.world.npcSettings = { ...this.d.world.npcSettings, noTarget: on };
    if (on) for (const n of this.npcs.values()) if (n.target?.player || n.target?.ext) n.target = null;
    this.d.session.touch();
    this.d.status(on ? 'No Target on: NPCs ignore players.' : 'No Target off: NPCs may attack players.');
  }

  /** Scoreboard rows: every figure in play (dead ones too); repeated names get a number. */
  roster(): RosterEntry[] {
    if (!this.active) return [];
    const list = [...this.npcs.values()];
    const total = new Map<string, number>();
    for (const n of list) total.set(n.label, (total.get(n.label) ?? 0) + 1);
    const seen = new Map<string, number>();
    // numbered level figures skip the room-filling bots' names ("Bot 1", "Bot 2"...)
    const taken = new Set(list.filter((n) => n.brickId < 0).map((n) => n.label));
    return list.map((n) => {
      let k = (seen.get(n.label) ?? 0) + 1;
      while (n.brickId >= 0 && taken.has(`${n.label} ${k}`)) k++;
      seen.set(n.label, k);
      return {
        key: `npc:${n.brickId}`,
        name: (total.get(n.label) ?? 1) > 1 && n.brickId >= 0 ? `${n.label} ${k}` : n.label,
        kind: 'npc',
        bot: n.cfg.type === 'bot',
        team: this.teamOf(n),
        color: n.ch.weaponColor(),
        look: { spec: n.ch.spec, override: n.ch.override },
        ping: null,
        country: null, // NPCs and bots have no country
        dead: !n.alive || n.gone,
        unlisted: !this.listedOnScoreboard(n),
      };
    });
  }

  /**
   * Who the scoreboard (and the Players menu) lists besides the people: bots that play the game like
   * a player. That is every room-filling bot (Host Settings: "Fill the room with bots"; they stand in
   * for missing players), and a Bot placed in the level when it plays for a team of a team game (its
   * team is in play and it is not neutral: team deathmatch and Capture the Flag bots). Zombies,
   * skeletons, NPCs and team-less level bots are part of the level, not players: not listed (their
   * kills still count, and kill lines still name them).
   */
  listedOnScoreboard(n: Npc): boolean {
    if (n.brickId < 0) return true;
    return n.cfg.type === 'bot' && this.teamOf(n) !== null && n.cfg.align !== 'neutral';
  }

  /** Status bar suffix in play mode: how many enemies and allies are up. */
  hint(): string {
    if (!this.active || !this.npcs.size) return '';
    const me = this.playerCombatant();
    let foes = 0;
    let friends = 0;
    for (const n of this.npcs.values()) {
      if (!n.alive || n.gone) continue;
      const c = this.combatant(n);
      if (this.opposed(c, me)) foes++;
      else if (c.alignment === 'player') friends++;
    }
    const parts: string[] = [];
    if (foes) parts.push(`${foes} ${foes === 1 ? 'enemy' : 'enemies'}`);
    if (friends) parts.push(`${friends} ${friends === 1 ? 'ally' : 'allies'}`);
    if (!parts.length) return foes === 0 && [...this.npcs.values()].some((n) => this.opposed(this.combatant(n), me)) ? ' - all enemies down' : '';
    return ` - ${parts.join(', ')}${this.d.world.npcSettings.noTarget ? ' (No Target)' : ''}`;
  }

  private log(e: string) {
    this.events.push(e);
    if (this.events.length > 200) this.events.shift();
  }

  describe(n: Npc) {
    return {
      id: n.brickId,
      type: n.cfg.type,
      align: n.cfg.align,
      pos: n.pos.toArray().map((v) => +v.toFixed(3)),
      facing: +n.facing.toFixed(3),
      health: +n.health.toFixed(2),
      alive: n.alive,
      gone: n.gone,
      visible: n.ch.root.visible,
      state: n.state,
      target: n.target ? targetName(n.target) : null,

      tool: n.tool,
      face: n.ch.spec.face,
      colors: n.ch.spec.colors,
      torsoShown: n.ch.partColor('torso'),
      weaponColor: n.ch.weaponColor(),
      team: this.teamOf(n),
      label: n.label,
      variants: n.ch.spec.variants,
      loco: n.anim.locoName,
      action: n.anim.actionName,
      stats: { ...n.stats },
      swim: n.swim,
      listed: this.listedOnScoreboard(n),
      bubble: n.bubble && n.bubble.style.display !== 'none' ? n.bubble.textContent : null,
    };
  }

  hooks() {
    return {
      npcs: this,
      npcList: () => {
        this.syncState();
        return [...this.npcs.values()].map((n) => this.describe(n));
      },
      npcState: (id: number) => {
        this.syncState();
        const n = this.npcs.get(id);
        return n ? this.describe(n) : null;
      },
      /** Advance the player and every NPC together (play mode, frozen) in 1/60 s steps. */
      npcAdvance: (sec: number) => {
        this.advance(sec);
        return [...this.npcs.values()].map((n) => this.describe(n));
      },
      setNoTarget: (on: boolean) => this.setNoTarget(on),
      npcEvents: () => [...this.events],
      /** Deal damage to an NPC as if from the player (tests). */
      npcDamage: (id: number, dmg: number) => {
        const n = this.npcs.get(id);
        return n ? this.damageNpc(n, dmg, this.d.play.pos, 10, this.playerCombatant()) : 0;
      },
      /** Put an NPC somewhere (play mode). */
      npcTeleport: (id: number, x: number, y: number, z: number, facing?: number) => {
        const n = this.npcs.get(id);
        if (!n) return;
        n.pos.set(x, y, z);
        n.vel.set(0, 0, 0);
        if (facing !== undefined) n.facing = facing;
        n.ch.root.position.copy(n.pos);
      },
      /** Save (binary and JSON), load back, and compare every NPC spawner / waypoint and the NPC level settings exactly. */
      npcRoundTrip: async () => {
        const key = (w: World) =>
          JSON.stringify({
            s: w.npcSettings,
            b: [...w.specials.values()]
              .filter((b) => b.kind === 'npc' || b.kind === 'waypoint')
              .map((b) => JSON.stringify([b.x, b.y, b.z, b.sx, b.sy, b.sz, b.kind, b.solid, Math.round(b.opacity * 255), b.props]))
              .sort(),
          });
        const w0 = this.d.world;
        const bin = await saveBinary(w0);
        const a = await loadBinary(bin);
        const j = fromJSON(toJSON(w0));
        return { bytes: bin.length, spawners: [...w0.specials.values()].filter((b) => b.kind === 'npc').length, binaryOk: key(a) === key(w0), jsonOk: key(j) === key(w0), noTarget: a.npcSettings.noTarget };
      },
      npcPool: () => ({ decals: this.pool.decalCount, figures: this.npcs.size }),
      /** A path from feet position a to b (tests): points, jump flags, whether it got there. */
      npcFindPath: (a: number[], b: number[], maxNodes?: number) => {
        const r = findPath(this.d.world, new THREE.Vector3(a[0], a[1], a[2]), new THREE.Vector3(b[0], b[1], b[2]), { maxNodes });
        return r && { points: r.points.map((p) => p.toArray().map((v) => +v.toFixed(2))), jumps: r.jumps, complete: r.complete, expanded: r.expanded };
      },

      typeSpec: (t: string) => typeSpec(isNpcType(t) ? t : 'zombie'),
      /** Placer / Mover previews of NPC figures and waypoint flags. */
      npcGhosts: () => this.ghostInfo(),
      /** Waypoint flags: brick id, position, shown. */
      npcWaypointFlags: () => [...this.wpMarkers].map(([id, m]) => ({ id, pos: m.mesh.position.toArray().map((v) => +v.toFixed(2)), visible: m.mesh.visible })),
      /** What the tools pick along the ray from (x, y, z) toward (dx, dy, dz) besides bricks. */
      npcPick: (o: number[], d: number[]) => {
        const h = this.pickFigure(new THREE.Ray(new THREE.Vector3(o[0], o[1], o[2]), new THREE.Vector3(d[0], d[1], d[2]).normalize()));
        return h && { id: h.brick.id, kind: h.brick.kind, part: h.part, t: +h.t.toFixed(2) };
      },
      /** An NPC's settings as the game reads them (regen, special brick switches). */
      npcCfg: (id: number) => {
        this.syncState();
        const n = this.npcs.get(id);
        return n ? structuredClone(n.cfg) : null;
      },
      /** Set an NPC's health now (tests of healing). */
      npcSetHealth: (id: number, hp: number) => {
        const n = this.npcs.get(id);
        if (n) n.health = hp;
      },
      /** The path finding's special bricks for an NPC (counts), and a path with them. */
      npcHazardPath: (id: number, b: number[], maxNodes = 900) => {
        const n = this.npcs.get(id);
        if (!n) return null;
        const hz = this.hazardsFor(n);
        const r = findPath(this.d.world, n.pos, new THREE.Vector3(b[0], b[1], b[2]), { maxNodes, hazards: hz });
        return { lava: hz?.lava.length ?? 0, teleports: hz?.teleports.length ?? 0, pads: hz?.pads.length ?? 0, water: hz?.water?.length ?? 0, path: r && { points: r.points.map((p) => p.toArray().map((v) => +v.toFixed(2))), via: r.via, complete: r.complete } };
      },
    };
  }
}

// ------------------------------------------------------------------------------- shared helpers

/** The edit-mode stance: the undead with their arms out (as they walk in play), others at rest. */
function restFigure(ch: Character, anim: Animator, type: NpcType) {
  if (type === 'zombie' || type === 'skeleton') {
    anim.stopAction();
    anim.setLoco(UNDEAD_LOCO.idle, 1, 0);
    anim.ctx.toolId = ch.heldTool;
    anim.ctx.tool = toolClassOf(ch.heldTool);
    anim.update(0);
    anim.apply();
  } else applyPose(ch, restPose(ch.spec, ch.heldTool));
}

const wpGeos = new Map<string, THREE.BufferGeometry>();
/**
 * A waypoint's flag (editor only): a grey pole with a gold knob on a small foot and a pennant in its
 * route's colour (route -1: red, a blocked placement). Base at the origin, pennant toward +X.
 */
function waypointGeometry(route: number, alpha: number): THREE.BufferGeometry {
  const key = `${route}|${alpha}`;
  let g = wpGeos.get(key);
  if (g) return g;
  const c: [number, number, number] = route < 0 ? [235, 40, 30] : ROUTE_COLORS[route % ROUTE_COLORS.length];
  const o = { alpha };
  const y = WP_POLE - 0.15;
  g = merge([
    toFF(rod([0, 0, 0], [0, 0.25, 0], 0.55, 0.5, 8), [99, 95, 98], o),
    toFF(rod([0, 0.25, 0], [0, WP_POLE, 0], 0.12, 0.1, 8), [226, 226, 222], o),
    toFF(knob([0, WP_POLE + 0.12, 0], 0.22), [245, 205, 48], o),
    toFF(convex([
      [0.08, y, -0.06], [0.08, y - 1.4, -0.06], [0.08 + WP_FLAG, y - 0.7, -0.06],
      [0.08, y, 0.06], [0.08, y - 1.4, 0.06], [0.08 + WP_FLAG, y - 0.7, 0.06],
    ]), c, o),
  ]);
  wpGeos.set(key, g);
  return g;
}

// ------------------------------------------------------------------------------- presets

/** The player's figure as it is now (set by NpcSystem): new bots start dressed like it. */
let livePlayerSpec: (() => CharacterSpec) | null = null;

/** Panel icon: a little figure in the type's colours on a marker plate. */
function npcIcon(head: string, body: string, legs: string, arms: string, extra?: (g: CanvasRenderingContext2D) => void): () => string {
  let url: string | null = null;
  return () => {
    if (url) return url;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 36;
    const g = cv.getContext('2d')!;
    g.fillStyle = 'rgba(120,120,130,0.55)';
    g.beginPath();
    g.ellipse(18, 32, 13, 3.5, 0, 0, Math.PI * 2);
    g.fill();
    const box = (x: number, y: number, w: number, h: number, c: string) => {
      g.fillStyle = c;
      g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 1;
      g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    };
    box(14, 3, 8, 7, head);
    box(11, 11, 14, 10, body);
    box(6, 11, 5, 9, arms);
    box(25, 11, 5, 9, arms);
    box(12, 21, 5, 10, legs);
    box(19, 21, 5, 10, legs);
    extra?.(g);
    url = cv.toDataURL();
    return url;
  };
}

const rgbCss = (c: RGB) => `rgb(${c.join(',')})`;
const S0 = () => [0, 0, 0, 0, 0, 0] as Brick['surfaces'];

/** Replace the greyed-out Characters placeholders with the real presets, plus a waypoint. */
export function registerNpcPresets() {
  const base = { group: 'Characters' as const, type: 'plate' as const, kind: 'npc' as const, size: [4, 1, 4] as [number, number, number], opacity: 0.6, surfaces: S0 };
  registerPreset({
    ...base,
    id: 'npc-zombie',
    label: 'Zombie',
    hint: 'Shambles after players with its arms out and claws. Settings in Configure.',
    color: Col.Green,
    props: () => ({ ...NPC_TYPE_DEFAULTS.zombie }),
    icon: npcIcon(rgbCss(ZOMBIE_GREEN), rgbCss(ZOMBIE_BROWN), rgbCss(ZOMBIE_BROWN), rgbCss(ZOMBIE_GREEN), (g) => {
      g.fillStyle = '#141414';
      g.fillRect(15, 5, 2, 2);
      g.fillRect(19, 5, 2, 2);
    }),
  });
  registerPreset({
    ...base,
    id: 'npc-skeleton',
    label: 'Skeleton',
    hint: 'A skeleton with a cutlass; behaves like a zombie. Settings in Configure.',
    color: Col.White,
    props: () => ({ ...NPC_TYPE_DEFAULTS.skeleton }),
    icon: npcIcon(rgbCss(BONE), rgbCss(BONE), rgbCss(BONE), rgbCss(BONE), (g) => {
      g.fillStyle = '#141414';
      g.fillRect(15, 5, 2, 2);
      g.fillRect(19, 5, 2, 2);
      g.fillRect(13, 13, 10, 1);
      g.fillRect(13, 16, 10, 1);
      g.fillStyle = '#c8ccd2';
      g.fillRect(30, 2, 2, 12);
    }),
  });
  registerPreset({
    ...base,
    id: 'npc-bot',
    label: 'Bot',
    hint: 'A fighter with any look and weapon (starts as your own figure). Settings in Configure.',
    color: Col.Blue,
    props: () => {
      const me = livePlayerSpec?.() ?? loadSpec();
      return { ...NPC_TYPE_DEFAULTS.bot, outfit: JSON.stringify({ ...me, tool: null }), weapon: me.tool && WEAPON_IDS.has(me.tool) ? me.tool : 'tool-sword' };
    },
    icon: npcIcon('rgb(245,205,48)', 'rgb(13,105,172)', 'rgb(13,105,172)', 'rgb(196,40,28)', (g) => {
      g.fillStyle = '#dfe6ee';
      g.fillRect(30, 1, 2, 12);
    }),
  });
  registerPreset({
    ...base,
    id: 'npc-npc',
    label: 'NPC',
    hint: 'A friendly figure that strolls about and greets players. Settings in Configure.',
    color: Col.Yellow,
    props: () => ({ ...NPC_TYPE_DEFAULTS.npc }),
    icon: npcIcon('rgb(245,205,48)', 'rgb(40,127,71)', 'rgb(204,155,110)', 'rgb(40,127,71)', (g) => {
      g.fillStyle = '#fff';
      g.strokeStyle = '#000';
      g.fillRect(24, 1, 11, 7);
      g.strokeRect(24.5, 1.5, 10, 6);
    }),
  });
  registerPreset({
    group: 'Characters',
    id: 'npc-waypoint',
    label: 'NPC Waypoint',
    hint: 'NPCs set to "Follow waypoints" walk the waypoints of their route number in order.',
    type: 'plate',
    kind: 'waypoint',
    size: [2, 1, 2],
    color: Col.Orange,
    opacity: 0.6,
    surfaces: S0,
    icon: (() => {
      let url: string | null = null;
      return () => {
        if (url) return url;
        const cv = document.createElement('canvas');
        cv.width = cv.height = 36;
        const g = cv.getContext('2d')!;
        g.fillStyle = 'rgba(218,133,65,0.8)';
        g.beginPath();
        g.ellipse(18, 30, 12, 4, 0, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#333';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(18, 30);
        g.lineTo(18, 5);
        g.stroke();
        g.fillStyle = '#c42818';
        g.beginPath();
        g.moveTo(18, 5);
        g.lineTo(30, 10);
        g.lineTo(18, 15);
        g.fill();
        url = cv.toDataURL();
        return url;
      };
    })(),
  });
}

// the panel is built from PRESETS when the editor starts, so the entries go in at load time
registerNpcPresets();
// keep LOCO_CLIPS referenced so the clip registration in npcAnim.ts is never tree-shaken
void LOCO_CLIPS.shamble;

export function initNpcs(d: NpcDeps): NpcSystem {
  return new NpcSystem(d);
}
