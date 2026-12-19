/**
 * Level scripts in a running game (docs/research/scripting.md): the VMs (a server VM for Scripts,
 * a client VM for this player's LocalScripts), what they hear from the game each frame, and what
 * their commands do to it.
 *
 * Offline (and on an online host) both VMs run here. Script changes to bricks go through the edit
 * session (off the undo history) and are journalled: stopping play puts back every brick a script
 * touched, before the "keep the changes made while playing?" question looks at the level.
 */
import * as THREE from 'three';
import type { World } from '../world/world';
import type { EditSession, Op } from '../edit/session';
import type { BrickPhysics } from '../physics/physics';
import type { PlayMode } from '../play/controller';
import type { Character } from '../character/character';
import type { NpcSystem, Npc } from '../play/npcs';
import { SCRIPT_NPC_IDS } from '../play/npcs';
import type { Projectiles } from '../play/projectiles';
import type { CharacterSpec } from '../character/spec';
import type { RGB } from '../character/geometry';
import { Brick, BrickData, PLATE_HEIGHT, cloneBrickData } from '../world/brick';
import { hasScripts, type ScriptNode } from '../world/scriptTree';
import { FACES, PRINTS, ACCESSORIES } from '../character/registry';
import { setScriptItems, type HotbarItem, type Slot } from '../play/hotbar';
import { play as sound, loop as soundLoop } from '../audio/sounds';
import { announce } from '../ui/feed';
import { ScriptGui, isGuiClass } from './gui';
import { applyPartProp, brickFromPart, centreOf, movedTo, partRecord } from './parts';

/** A worker running one VM. */
interface VmLink {
  role: 'server' | 'client';
  worker: Worker;
  busy: boolean;
  sentAt: number;
  ready: boolean;
  dead: boolean;
  /** Events waiting for the next step. */
  ev: unknown[][];
  dt: number;
}

export interface OutputLine {
  n: number;
  kind: 'print' | 'warn' | 'error' | 'info';
  text: string;
  source: string;
  /** 'server' / 'client' / 'game'. */
  from: string;
  t: number;
}

/** Online play (netplay/netGame.ts): what the scripts need of the room. */
export interface ScriptNet {
  readonly isHost: boolean;
  readonly myId: string;
  /** The other players (host: with health it keeps; member: as drawn). */
  players(): { id: string; name: string; pos: THREE.Vector3; facing: number; health: number; alive: boolean; spec: CharacterSpec }[];
  /** To the host ('host'), one member (its id) or everyone ('all'). */
  send(to: string, payload: unknown): void;
  hurt(id: string, n: number): void;
  setHealth(id: string, v: number): void;
  kick(id: string): void;
  /** Script traffic arrives: from a member (host) or from the host (null). */
  listen(fn: ((from: string | null, payload: unknown) => void) | null): void;
}

/** A member id as the scripts' UserId (offline the player is 1). */
export function userIdOf(memberId: string): number {
  if (/^\d{1,9}$/.test(memberId)) return Number(memberId) + 2;
  let h = 2166136261;
  for (let i = 0; i < memberId.length; i++) h = Math.imul(h ^ memberId.charCodeAt(i), 16777619);
  return ((h >>> 0) % 900_000_000) + 1000;
}

export interface ScriptHostDeps {
  /** Online play now (null: offline). */
  net(): ScriptNet | null;
  world: World;
  session: EditSession;
  physics: BrickPhysics;
  play: PlayMode;
  player: Character;
  npcs: NpcSystem;
  projectiles: Projectiles;
  camera: THREE.Camera;
  canvas: HTMLCanvasElement;
  /** The brick under a screen point (play mode: grid and moving bodies), with the hit point. */
  pickAt(clientX: number, clientY: number): { id: number; point: THREE.Vector3 } | null;
  /** The aim ray's hit (mouse or the middle of the view), for Mouse.Hit. */
  aim(): { point: THREE.Vector3; id: number; origin: THREE.Vector3 };
  playerName(): string;
  /** Gravity scale and time of day changes for this game only. */
  setGravity(g: number): void;
  setClock(hour: number): void;
  /** Leave play with a message (offline Player:Kick). */
  kicked(msg: string): void;
}

const CHAR_BASE = 2 ** 40;
const NPC_BASE = 2 ** 42;
const charId = (kind: 'p' | 'n', key: number, k: number) => (kind === 'p' ? CHAR_BASE + key * 16 + k : NPC_BASE + (key + 2 ** 30) * 16 + k);
/** Which figure a character instance id is about. */
function figureOf(id: number): { kind: 'p' | 'n'; key: number; part: number } | null {
  if (id >= CHAR_BASE && id < NPC_BASE) return { kind: 'p', key: Math.floor((id - CHAR_BASE) / 16), part: (id - CHAR_BASE) % 16 };
  if (id >= NPC_BASE && id < 2 ** 43) {
    const r = id - NPC_BASE;
    return { kind: 'n', key: Math.floor(r / 16) - 2 ** 30, part: r % 16 };
  }
  return null;
}
/** Root (HumanoidRootPart) centre over the feet. */
const ROOT_UP = 3;
/** A step taking longer than this (ms) stops that VM: a script hangs in something the budget does not count. */
const WATCHDOG_MS = 4000;
/** The first answer (engine load and every script's top level) may take longer, but not forever. */
const INIT_WATCHDOG_MS = 20000;
/** What scripts may have at once: bricks they made, NPCs, GUI elements (per VM), looping sounds. */
const MAX_SCRIPT_BRICKS = 5000;
const MAX_SCRIPT_NPCS = 64;
const MAX_LOOPS = 16;
/** A VM answer bigger than this stops it (a script flooding the game). */
const MAX_REPLY_CHARS = 8_000_000;
/** Members' events: at most this deep and this big (JSON). */
const MAX_EVENT_DEPTH = 24;
const MAX_EVENT_CHARS = 16_384;
/** Coordinates scripts can put things at (studs from the middle). */
const WORLD_LIMIT = 50_000;
const clampN = (v: unknown, lo: number, hi: number, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const depthOf = (v: unknown, d = 0): number => (d > MAX_EVENT_DEPTH ? d : Array.isArray(v) ? Math.max(d, ...v.map((x) => depthOf(x, d + 1))) : v && typeof v === 'object' ? Math.max(d, ...Object.values(v).map((x) => depthOf(x, d + 1))) : d);

const BEHAVIOR: Record<string, Partial<import('../play/npcs').NpcCfg>> = {
  Passive: { patrol: 'stand', target: 'none', align: 'neutral' },
  Wander: { patrol: 'wander', target: 'none', align: 'neutral' },
  Hostile: { patrol: 'wander', target: 'players', align: 'enemy' },
  Follow: { patrol: 'stand', target: 'none', align: 'neutral' },
  Guard: { patrol: 'stand', target: 'players', align: 'enemy', range: 20 },
};

const LOOKS: Record<string, string> = {
  sword: 'tool-sword',
  cutlass: 'tool-cutlass',
  saber: 'tool-beam-saber',
  'beam-saber': 'tool-beam-saber',
  'double-saber': 'tool-double-beam-saber',
  blaster: 'tool-megaphone-blaster',
  rocket: 'tool-rocket-launcher',
  'rocket-launcher': 'tool-rocket-launcher',
  wrench: 'build-configure',
  hammer: 'build-delete',
  paint: 'build-paint',
  brush: 'build-paint',
  build: 'build-place',
};
/** A Tool.Look as an accessory id ('' = empty hands). */
export function lookId(look: string): string | null {
  if (!look) return null;
  if (LOOKS[look]) return LOOKS[look];
  if (ACCESSORIES.some((a) => a.id === look)) return look;
  return null;
}

export class ScriptHost {
  private vms: VmLink[] = [];
  private running = false;
  /** offline, the online host (server scripts + own LocalScripts), or an online member (LocalScripts). */
  private mode: 'offline' | 'host' | 'member' = 'offline';
  private net: ScriptNet | null = null;
  /** This player's UserId. */
  private me = 1;
  /** Other players by UserId: their member id, and whether the scripts think they are alive. */
  private others = new Map<number, { id: string; name: string; alive: boolean }>();
  private gui: ScriptGui | null = null;
  readonly output: OutputLine[] = [];
  private outN = 0;
  /** Told about every Output line. */
  onOutput: ((l: OutputLine) => void) | null = null;
  /** Told when scripts start or stop. */
  onState: ((running: boolean) => void) | null = null;

  /** Bricks scripts changed: their record before the first change (null: a script made it). */
  private journal = new Map<number, Brick | null>();
  private paletteLen = 0;
  /** The player's look when play started (morphs are put back). */
  private savedSpec: CharacterSpec | null = null;
  /** VM part ids -> brick ids (parts scripts made), and back. */
  private vmToBrick = new Map<number, number>();
  private brickToVm = new Map<number, number>();
  /** Our own edits in progress (the session observer does not report them back). */
  private applying = false;
  private touchWatch = new Set<number>();
  private touching = new Set<string>();
  private clicks = new Map<number, { ids: Set<number>; dist: number }>();
  private prompts = new Map<number, { target: number; dist: number }>();
  private scriptBricks = 0;
  private hover: number | null = null;
  private sounds = new Map<number, { props: Record<string, unknown>; parent: number; loop: { stop(fade?: number): void; setPos?(p: THREE.Vector3): void } | null }>();
  private scriptTools: [number, string, string, string, boolean, unknown, number, boolean][] = [];
  private lastDead = 0;
  private lastSeat: number | null = null;
  private lastDrive = '';
  private npcAlive = new Map<number, boolean>();
  private followers = new Map<number, number>();
  private aimT = 0;
  private observer: { added(b: Brick): void; removed(b: Brick): void; begin(): void; end(): void } | null = null;
  private pendingAdd = new Map<number, Brick>();
  private pendingRemove = new Map<number, Brick>();
  private keyDown = (e: KeyboardEvent) => this.key(e, true);
  private keyUp = (e: KeyboardEvent) => this.key(e, false);
  private mouseDown = (e: MouseEvent) => this.click(e);
  private mouseMove = (e: MouseEvent) => this.hoverAt(e);

  constructor(private d: ScriptHostDeps) {}

  get active() {
    return this.running;
  }

  /** Play mode started: run the level's scripts (nothing at all if it has none). */
  start() {
    this.stop();
    const tree = this.d.world.tree;
    if (!hasScripts(tree)) return false;
    const net = this.d.net();
    this.net = net;
    this.mode = !net ? 'offline' : net.isHost ? 'host' : 'member';
    this.me = net ? userIdOf(net.myId) : 1;
    this.others.clear();
    net?.listen((from, p) => this.netMessage(from, p));
    this.running = true;
    this.journal.clear();
    this.scriptBricks = 0;
    this.prompts.clear();
    this.vmToBrick.clear();
    this.brickToVm.clear();
    this.touchWatch.clear();
    this.touching.clear();
    this.clicks.clear();
    this.npcAlive.clear();
    this.followers.clear();
    this.paletteLen = this.d.world.palette.length;
    this.savedSpec = structuredClone(this.d.player.spec);
    this.lastDead = this.d.play.dead;
    this.lastSeat = null;
    this.gui = new ScriptGui({
      partPos: (id) => this.partPos(id),
      camera: this.d.camera,
      canvas: this.d.canvas,
      event: (vm, e) => this.vmEvent(vm, e),
      playerPos: () => this.d.play.pos.clone().setY(this.d.play.pos.y + ROOT_UP),
      prompt: (id) => this.vmEvent('server', ['prompt', id, this.me, false]),
    });
    this.gui.onLimit = (vm) => this.log('warn', 'Scripts made 3000 screen elements: no more are shown (Destroy the old ones).', '', vm);
    const init = (role: 'server' | 'client') => JSON.stringify(this.initState(role));
    for (const role of this.mode === 'member' ? (['client'] as const) : (['server', 'client'] as const)) {
      const worker = new Worker(new URL('./vm.worker.ts', import.meta.url), { type: 'module' });
      const link: VmLink = { role, worker, busy: true, sentAt: performance.now(), ready: false, dead: false, ev: [], dt: 0 };
      worker.onmessage = (m) => this.reply(link, m.data);
      worker.onerror = (e) => this.fatal(link, String(e.message || 'the script engine failed to load'));
      worker.postMessage({ t: 'init', json: init(role) });
      this.vms.push(link);
    }
    // the game's own changes to bricks (players building, blasts) reach the scripts
    this.observer = {
      begin: () => {
        this.pendingAdd.clear();
        this.pendingRemove.clear();
      },
      added: (b) => {
        if (!this.applying) this.pendingAdd.set(b.id, b);
      },
      removed: (b) => {
        if (!this.applying) this.pendingRemove.set(b.id, b);
      },
      end: () => this.flushGameEdits(),
    };
    this.d.session.observers.push(this.observer);
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    this.d.canvas.addEventListener('mousedown', this.mouseDown);
    this.d.canvas.addEventListener('mousemove', this.mouseMove);
    this.d.play.onScriptTool = (id) => this.vmEvent('server', ['equip', this.me, id ? Number(id) : 0]);
    this.d.play.onScriptActivate = (id, down) => {
      this.sendAim();
      this.vmEvent('server', ['act', this.me, Number(id), down]);
    };
    this.d.npcs.scriptReached = (id) => this.vmEvent('server', ['moved', id]);
    this.log('info', 'Scripts started.', '', 'game');
    this.onState?.(true);
    return true;
  }

  /** Play mode ended: stop the VMs and put back every brick a script changed. */
  stop() {
    if (!this.running) return;
    this.running = false;
    for (const v of this.vms) v.worker.terminate();
    this.vms = [];
    if (this.observer) {
      const i = this.d.session.observers.indexOf(this.observer);
      if (i >= 0) this.d.session.observers.splice(i, 1);
      this.observer = null;
    }
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
    this.d.canvas.removeEventListener('mousedown', this.mouseDown);
    this.d.canvas.removeEventListener('mousemove', this.mouseMove);
    this.d.canvas.style.cursor = '';
    this.gui?.dispose();
    this.gui = null;
    for (const s of this.sounds.values()) s.loop?.stop(0.2);
    this.sounds.clear();
    // the player back to normal (looks too)
    if (this.savedSpec && JSON.stringify(this.savedSpec) !== JSON.stringify(this.d.player.spec)) this.d.player.setSpec(this.savedSpec);
    this.savedSpec = null;
    const pm = this.d.play;
    pm.scriptSpeed = 1;
    pm.scriptJump = 1;
    pm.maxHealth = 100;
    if (pm.health > 100) pm.health = 100;
    pm.onScriptTool = null;
    pm.onScriptActivate = null;
    pm.scriptLooks.clear();
    if (pm.slot.startsWith('s:')) pm.selectSlot('none');
    setScriptItems([]);
    this.d.setGravity(NaN);
    this.d.setClock(NaN);
    // scripts' NPCs go
    for (const id of [...this.d.npcs.npcs.keys()]) if (id <= SCRIPT_NPC_IDS) this.d.npcs.removeScripted(id);
    this.d.npcs.scriptGoals.clear();
    this.d.npcs.scriptReached = null;
    // (online the level is shared and goes on: nothing is put back)
    if (this.mode === 'offline') this.revert();
    else this.journal.clear();
    this.net?.listen(null);
    this.net = null;
    this.log('info', 'Scripts stopped.', '', 'game');
    this.onState?.(false);
  }

  /** Put back every brick a script touched (after physics put its bodies back into the grid). */
  revert() {
    if (!this.journal.size) {
      this.d.world.palette.length = Math.min(this.d.world.palette.length, Math.max(this.paletteLen, 1));
      return;
    }
    const ops: Op[] = [];
    for (const [id, orig] of this.journal) {
      const cur = this.d.session.record(id);
      if (cur) ops.push({ k: 'remove', b: { ...cloneBrickData(cur), id } });
      if (orig) ops.push({ k: 'add', b: orig });
    }
    this.journal.clear();
    this.applying = true;
    try {
      this.d.session.applyRemote(ops);
    } finally {
      this.applying = false;
    }
    this.d.world.palette.length = Math.min(this.d.world.palette.length, Math.max(this.paletteLen, 1));
  }

  // ---------------------------------------------------------------- output
  log(kind: OutputLine['kind'], text: string, source: string, from: string) {
    const l: OutputLine = { n: ++this.outN, kind, text, source, from, t: performance.now() };
    this.output.push(l);
    if (this.output.length > 2000) this.output.splice(0, this.output.length - 2000);
    this.onOutput?.(l);
  }

  /** Output lines after number `since`. */
  outputSince(since = 0, limit = 200): OutputLine[] {
    const out = this.output.filter((l) => l.n > since);
    return out.slice(-limit);
  }

  private fatal(link: VmLink, msg: string) {
    if (link.dead) return;
    link.dead = true;
    link.worker.terminate();
    this.log('error', `${link.role === 'server' ? 'Server' : 'Local'} scripts stopped: ${msg}`, '', link.role);
    this.gui?.clearVm(link.role);
  }

  // ---------------------------------------------------------------- testing (tests and the agent link)
  /** Click a brick as the player would (its ClickDetector fires, reach ignored). False: nothing clickable there. */
  simulateClick(brickId: number): boolean {
    const vm = this.vmId(brickId);
    let any = false;
    for (const [det, c] of this.clicks) if (c.ids.has(vm)) {
      this.vmEvent('server', ['click', det, this.me, 1]);
      any = true;
    }
    return any;
  }

  /** The id of the player's script tool with this name (Backpack or held), or null. */
  toolByName(name: string): string | null {
    const t = this.scriptTools.find((x) => x[1] === name);
    return t ? String(t[0]) : null;
  }

  /** Press (or release) the held script tool's button, as a click does. */
  activateHeld(down: boolean) {
    const s = this.d.play.slot;
    if (!s.startsWith('s:')) return;
    this.sendAim();
    this.vmEvent('server', ['act', this.me, Number(s.slice(2)), down]);
  }

  /** The VM id the scripts know a brick by. */
  scriptIdOf(brickId: number): number {
    return this.vmId(brickId);
  }

  /** The brick a script part is (bricks scripts made have their own ids). */
  brickIdOf(vmId: number): number {
    return this.brickId(vmId);
  }

  /** Run Lua in the server VM (a command bar): what it prints comes to the Output. */
  runLua(code: string) {
    this.vmEvent('server', ['run', code]);
  }

  // ---------------------------------------------------------------- the first look
  private initState(role: 'server' | 'client') {
    const w = this.d.world;
    const parts: unknown[] = [];
    for (const b of w.bricks.values()) parts.push(partRecord(b.id, b, w.palette));
    // bricks already in moving bodies (physics lifted them)
    const poses: number[] = [];
    this.d.physics.scriptPoses(poses, true);
    for (let i = 0; i < poses.length; i += 11) {
      const id = poses[i];
      const b = this.d.session.record(id);
      if (!b || w.bricks.has(id)) continue;
      parts.push(partRecord(id, b, w.palette, { p: new THREE.Vector3(poses[i + 1], poses[i + 2], poses[i + 3]), q: new THREE.Quaternion(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 7]) }));
    }
    const pm = this.d.play;
    const spec = this.d.player.spec;
    const players: unknown[] = [[this.me, this.d.playerName(), this.d.playerName(), null, pm.pos.x, pm.pos.y + ROOT_UP, pm.pos.z, pm.facing, pm.health, pm.maxHealth, colorsOf(spec)]];
    for (const o of this.net?.players() ?? []) {
      const uid = userIdOf(o.id);
      this.others.set(uid, { id: o.id, name: o.name, alive: o.alive });
      players.push([uid, o.name, o.name, null, ...(o.alive ? [o.pos.x, o.pos.y + ROOT_UP, o.pos.z, o.facing, o.health, 100, colorsOf(o.spec)] : [])]);
    }
    const npcs: unknown[] = [];
    for (const n of this.d.npcs.npcs.values()) {
      if (!n.alive || n.gone) continue;
      npcs.push([n.brickId, n.label || 'NPC', n.pos.x, n.pos.y + ROOT_UP, n.pos.z, n.facing, n.health, n.cfg.health, colorsOf(n.ch.spec)]);
      this.npcAlive.set(n.brickId, true);
    }
    return {
      role,
      offline: this.mode === 'offline',
      localUser: this.me,
      idBase: role === 'server' ? 2 ** 44 : 2 ** 45,
      maxPlayers: 1 + this.others.size,
      world: { gravity: this.d.world.settings.gravity, clock: 14, sky: this.d.world.settings.sky },
      catalog: catalog(),
      parts,
      tree: treeForVm(this.d.world.tree, w),
      players,
      npcs,
    };
  }

  // ---------------------------------------------------------------- per frame
  /** Each frame in play (not paused): what happened goes to the VMs, and they step. */
  frame(dt: number) {
    if (!this.running) return;
    this.watchFigures();
    this.checkTouches();
    this.aimT += dt;
    if (this.aimT > 0.1) {
      this.aimT = 0;
      this.sendAim();
    }
    const now = performance.now();
    const poses: number[] = [];
    this.d.physics.scriptPoses(poses);
    for (let i = 0; i < poses.length; i += 11) poses[i] = this.brickToVm.get(poses[i]) ?? poses[i];
    const fig = this.figures();
    for (const v of this.vms) {
      if (v.dead) continue;
      v.dt += dt;
      if (v.busy) {
        if (now - v.sentAt > (v.ready ? WATCHDOG_MS : INIT_WATCHDOG_MS)) this.fatal(v, v.ready ? 'a step took too long (a script stuck in a long loop or call).' : 'the scripts took too long to start (a script stuck at its top level).');
        continue;
      }
      // (a slow frame keeps script time with real time, up to a second at once)
      const msg: Record<string, unknown> = { dt: Math.min(v.dt, 1), ev: v.ev, fig };
      if (poses.length) msg.bp = poses;
      if (v.role === 'client') msg.ev = [...v.ev, this.cameraEvent()];
      v.ev = [];
      v.dt = 0;
      v.busy = true;
      v.sentAt = now;
      v.worker.postMessage({ t: 'step', json: JSON.stringify(msg) });
    }
    this.gui?.frame();
    for (const s of this.sounds.values()) if (s.loop?.setPos) {
      const p = this.partPos(s.parent);
      if (p) s.loop.setPos(p);
    }
  }

  private vmEvent(role: 'server' | 'client' | 'both', e: unknown[]) {
    // a member has no server scripts: what is for them goes to the host
    if (this.mode === 'member' && role !== 'client' && FORWARD.has(String(e[0]))) this.net?.send('host', { k: 'ev', e });
    for (const v of this.vms) if ((role === 'both' || v.role === role) && !v.dead) v.ev.push(e);
  }

  /** Script traffic from the room. */
  private netMessage(from: string | null, p: unknown) {
    if (!this.running || !p || typeof p !== 'object') return;
    const m = p as { k?: string; e?: unknown[]; c?: unknown[]; uid?: number; name?: string; values?: [string, number | string][]; list?: unknown; key?: string; v?: unknown; method?: string; args?: unknown[] };
    if (this.mode === 'host' && from) {
      // a member's input for the server scripts: only known kinds, always as that member
      if (m.k !== 'ev' || !Array.isArray(m.e)) return;
      const e = [...m.e];
      const kind = String(e[0]);
      if (!FORWARD.has(kind)) return;
      if (depthOf(e) > MAX_EVENT_DEPTH || JSON.stringify(e).length > MAX_EVENT_CHARS) return;
      const uid = userIdOf(from);
      // clicks and prompts only within reach of the member's own figure
      if ((kind === 'click' || kind === 'prompt') && !this.inReach(from, kind, e[1] as number)) return;
      if (kind === 'answer') e[3] = uid;
      if (kind === 'drive') e[4] = uid;
      if (kind === 'equip' || kind === 'act' || kind === 'mouse' || kind === 'click' || kind === 'prompt' || kind === 'hover' || kind === 'chat') {
        if (kind === 'click' || kind === 'prompt' || kind === 'hover') e[2] = uid;
        else e[1] = uid;
      } else if (kind === 'remote' || kind === 'invoke') e[2] = uid;
      else if (kind === 'seat') {
        e[1] = 'p';
        e[2] = uid;
      }
      this.vmEvent('server', e);
      return;
    }
    if (this.mode !== 'member' || from !== null) return;
    switch (m.k) {
      case 'cmd':
        // (only what shows something: a host cannot make a member's game edit or move anything)
        if (Array.isArray(m.c) && this.isDisplay(m.c)) this.command('server', m.c);
        return;
      case 'stats':
        if (typeof m.uid === 'number' && Array.isArray(m.values)) this.gui?.setStats(m.uid, String(m.name ?? ''), m.values);
        return;
      case 'tools':
        if (Array.isArray(m.list)) this.setTools(m.list as typeof this.scriptTools);
        return;
      case 'hum':
        return this.setFigure({ kind: 'p', key: this.me, part: 1 }, String(m.key), m.v);
      case 'call':
        return this.cmdCall(charId('p', this.me, 1), String(m.method), Array.isArray(m.args) ? m.args : []);
      case 'cev':
        if (Array.isArray(m.e)) this.vmEvent('client', m.e);
        return;
    }
  }

  /** Host: is a member's figure near enough a click detector's or a prompt's part? */
  private inReach(member: string, kind: 'click' | 'prompt', id: number): boolean {
    const me = this.net?.players().find((p) => p.id === member);
    if (!me) return false;
    let ids: number[] = [];
    let dist = 32;
    if (kind === 'click') {
      const c = this.clicks.get(id);
      if (!c) return false;
      ids = [...c.ids];
      dist = c.dist;
    } else {
      const p = this.prompts.get(id);
      if (!p) return false;
      ids = [p.target];
      dist = p.dist;
    }
    const at = me.pos.clone().setY(me.pos.y + ROOT_UP);
    return ids.some((x) => {
      const q = this.partPos(x);
      return !!q && q.distanceTo(at) <= dist + 6;
    });
  }

  /** The member id of another player (null: this player, or not known). */
  private memberOf(uid: number): string | null {
    if (uid === this.me) return null;
    return this.others.get(uid)?.id ?? null;
  }

  private reply(link: VmLink, m: { t: string; json?: string; message?: string; mem?: number }) {
    link.busy = false;
    link.ready = true;
    if (m.t === 'fatal') return this.fatal(link, m.message ?? 'error');
    if (!this.running || link.dead || !m.json) return;
    if (m.json.length > MAX_REPLY_CHARS) return this.fatal(link, 'a script sent too much at once.');
    let r: { cmds: unknown[][]; out: [string, string, string][] };
    try {
      r = JSON.parse(m.json);
    } catch {
      return;
    }
    for (const o of r.out) this.log((o[0] as OutputLine['kind']) ?? 'print', String(o[1]), String(o[2] ?? ''), link.role);
    for (const c of r.cmds) {
      try {
        this.command(link.role, c);
      } catch (e) {
        this.log('error', `game: ${String(c[0])}: ${String((e as Error)?.message ?? e)}`, '', 'game');
      }
    }
  }

  // ---------------------------------------------------------------- figures
  private figures(): number[] {
    const pm = this.d.play;
    const mv = pm.vel;
    const out: number[] = [0, this.me, pm.pos.x, pm.pos.y + ROOT_UP, pm.pos.z, pm.facing, pm.dead > 0 ? 0 : pm.health, pm.maxHealth, Math.sign(mv.x), Math.sign(mv.z)];
    for (const o of this.net?.players() ?? []) {
      const uid = userIdOf(o.id);
      if (!o.alive) continue;
      out.push(0, uid, o.pos.x, o.pos.y + ROOT_UP, o.pos.z, o.facing, o.health, 100, 0, 0);
    }
    for (const n of this.d.npcs.npcs.values()) {
      if (!this.npcAlive.get(n.brickId)) continue;
      out.push(1, n.brickId, n.pos.x, n.pos.y + ROOT_UP, n.pos.z, n.facing, n.alive ? Math.max(0, n.health) : 0, n.cfg.health, Math.sign(n.vel.x), Math.sign(n.vel.z));
    }
    return out;
  }

  /** Deaths and spawns of the player and NPCs, seats and driving. */
  private watchFigures() {
    const pm = this.d.play;
    if (pm.dead > 0 && this.lastDead <= 0) this.vmEvent('both', ['died', 'p', this.me]);
    if (pm.dead <= 0 && this.lastDead > 0) {
      this.vmEvent('both', ['spawn', this.me, pm.pos.x, pm.pos.y + ROOT_UP, pm.pos.z, pm.facing, pm.health, pm.maxHealth, colorsOf(this.d.player.spec)]);
    }
    this.lastDead = pm.dead;
    // the other players online: joining, leaving, dying, coming back
    if (this.net) {
      const seen = new Set<number>();
      for (const o of this.net.players()) {
        const uid = userIdOf(o.id);
        seen.add(uid);
        const k = this.others.get(uid);
        if (!k) {
          this.others.set(uid, { id: o.id, name: o.name, alive: o.alive });
          this.vmEvent('both', ['player+', uid, o.name, o.name]);
          if (o.alive) this.vmEvent('both', ['spawn', uid, o.pos.x, o.pos.y + ROOT_UP, o.pos.z, o.facing, o.health, 100, colorsOf(o.spec)]);
          continue;
        }
        if (k.alive && !o.alive) this.vmEvent('both', ['died', 'p', uid]);
        if (!k.alive && o.alive) this.vmEvent('both', ['spawn', uid, o.pos.x, o.pos.y + ROOT_UP, o.pos.z, o.facing, o.health, 100, colorsOf(o.spec)]);
        k.alive = o.alive;
      }
      for (const uid of [...this.others.keys()]) if (!seen.has(uid)) {
        this.others.delete(uid);
        this.vmEvent('both', ['player-', uid]);
        this.gui?.setStats(uid, '', []);
      }
    }
    for (const n of this.d.npcs.npcs.values()) {
      const was = this.npcAlive.get(n.brickId);
      const alive = n.alive && !n.gone;
      if (was && !alive) this.vmEvent('both', ['died', 'n', n.brickId]);
      if (!was && alive) this.vmEvent('both', ['npc+', n.brickId, n.label || 'NPC', n.pos.x, n.pos.y + ROOT_UP, n.pos.z, n.facing, n.health, n.cfg.health, colorsOf(n.ch.spec)]);
      this.npcAlive.set(n.brickId, alive);
    }
    for (const id of [...this.npcAlive.keys()]) if (!this.d.npcs.npcs.has(id)) {
      this.npcAlive.delete(id);
      this.vmEvent('both', ['npc-', id]);
    }
    // NPCs told to follow: a fresh goal at the nearest player every half second
    for (const [id] of this.followers) {
      const n = this.d.npcs.npcs.get(id);
      if (!n) this.followers.delete(id);
      else if (n.pos.distanceTo(pm.pos) > 4) this.d.npcs.scriptGoals.set(id, pm.pos.clone());
    }
    const seat = this.d.physics.localSeat()?.seat ?? null;
    if (seat !== this.lastSeat) {
      this.lastSeat = seat;
      this.vmEvent('both', ['seat', 'p', this.me, seat !== null ? this.vmId(seat) : 0]);
    }
    if (seat !== null) {
      const i = pm.input;
      const th = (i.forward ? 1 : 0) - (i.back ? 1 : 0);
      const st = (i.right ? 1 : 0) - (i.left ? 1 : 0);
      const k = `${seat}:${th}:${st}`;
      if (k !== this.lastDrive) {
        this.lastDrive = k;
        this.vmEvent('both', ['drive', this.vmId(seat), th, st]);
      }
    }
  }

  private vmId(brickId: number) {
    return this.brickToVm.get(brickId) ?? brickId;
  }
  private brickId(vmId: number) {
    return this.vmToBrick.get(vmId) ?? vmId;
  }

  /** Where a part (or a figure part) is now. */
  partPos(vmId: number): THREE.Vector3 | null {
    const f = figureOf(vmId);
    if (f) {
      if (f.kind === 'p') return this.d.play.pos.clone().setY(this.d.play.pos.y + ROOT_UP);
      const n = this.d.npcs.npcs.get(f.key);
      return n ? n.pos.clone().setY(n.pos.y + ROOT_UP) : null;
    }
    const id = this.brickId(vmId);
    const p = this.d.physics.brickPos(id);
    if (p) return new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]);
    const b = this.d.session.record(id);
    return b ? centreOf(b) : null;
  }

  // ---------------------------------------------------------------- touches
  private readonly tmin = new THREE.Vector3();
  private readonly tmax = new THREE.Vector3();
  private checkTouches() {
    if (!this.touchWatch.size || this.mode === 'member') {
      this.touching.clear();
      return;
    }
    const now = new Set<string>();
    const pm = this.d.play;
    const figs: { id: number; min: THREE.Vector3; max: THREE.Vector3 }[] = [];
    if (pm.dead <= 0) figs.push({ id: charId('p', this.me, 4), min: new THREE.Vector3(pm.pos.x - 1, pm.pos.y, pm.pos.z - 1), max: new THREE.Vector3(pm.pos.x + 1, pm.pos.y + 5.2, pm.pos.z + 1) });
    if (this.mode === 'host')
      for (const o of this.net?.players() ?? []) {
        if (!o.alive) continue;
        figs.push({ id: charId('p', userIdOf(o.id), 4), min: new THREE.Vector3(o.pos.x - 1, o.pos.y, o.pos.z - 1), max: new THREE.Vector3(o.pos.x + 1, o.pos.y + 5.2, o.pos.z + 1) });
      }
    for (const n of this.d.npcs.npcs.values()) {
      if (!n.alive || n.gone) continue;
      figs.push({ id: charId('n', n.brickId, 4), min: new THREE.Vector3(n.pos.x - 1, n.pos.y, n.pos.z - 1), max: new THREE.Vector3(n.pos.x + 1, n.pos.y + 5.2, n.pos.z + 1) });
    }
    for (const vmId of this.touchWatch) {
      const id = this.brickId(vmId);
      if (!this.boxOf(id, this.tmin, this.tmax)) continue;
      const e = 0.06;
      this.tmin.subScalar(e);
      this.tmax.addScalar(e);
      for (const f of figs) {
        if (f.max.x > this.tmin.x && f.min.x < this.tmax.x && f.max.y > this.tmin.y && f.min.y < this.tmax.y && f.max.z > this.tmin.z && f.min.z < this.tmax.z) now.add(`${vmId}:${f.id}`);
      }
      this.d.physics.scriptBodyBricksIn(this.tmin, this.tmax, (other) => {
        if (other !== id) now.add(`${vmId}:${this.vmId(other)}`);
      });
    }
    for (const k of now) if (!this.touching.has(k)) {
      const [a, b] = k.split(':').map(Number);
      this.vmEvent('server', ['touch', a, b, false]);
    }
    for (const k of this.touching) if (!now.has(k)) {
      const [a, b] = k.split(':').map(Number);
      this.vmEvent('server', ['touch', a, b, true]);
    }
    this.touching = now;
  }

  /** A brick's world box (grid or body). */
  private boxOf(id: number, min: THREE.Vector3, max: THREE.Vector3): boolean {
    if (this.d.physics.scriptBrickBox(id, min, max)) return true;
    const b = this.d.world.bricks.get(id);
    if (!b) return false;
    const fb = this.d.world.boxOf(id);
    if (!fb) return false;
    min.set(fb.x0 / 5, (fb.y0 / 2) * PLATE_HEIGHT, fb.z0 / 5);
    max.set(fb.x1 / 5, (fb.y1 / 2) * PLATE_HEIGHT, fb.z1 / 5);
    return true;
  }

  // ---------------------------------------------------------------- input
  private sendAim() {
    const a = this.d.aim();
    const rect = this.d.canvas.getBoundingClientRect();
    this.vmEvent('both', ['mouse', this.me, a.point.x, a.point.y, a.point.z, a.id ? this.vmId(a.id) : 0, a.origin.x, a.origin.y, a.origin.z, rect.width / 2, rect.height / 2]);
  }

  private cameraEvent(): unknown[] {
    const c = this.d.camera as THREE.PerspectiveCamera;
    const rect = this.d.canvas.getBoundingClientRect();
    return ['camera', c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w, c.fov ?? 70, rect.width, rect.height, this.mx, this.my];
  }

  private mx = 0;
  private my = 0;
  private hoverT = 0;
  private hoverAt(e: MouseEvent) {
    const rect = this.d.canvas.getBoundingClientRect();
    this.mx = e.clientX - rect.left;
    this.my = e.clientY - rect.top;
    if (!this.clicks.size) return;
    const now = performance.now();
    if (now - this.hoverT < 60) return;
    this.hoverT = now;
    const det = this.clickTarget(e.clientX, e.clientY);
    if (det !== this.hover) {
      if (this.hover !== null) this.vmEvent('server', ['hover', this.hover, this.me, false]);
      if (det !== null) this.vmEvent('server', ['hover', det, this.me, true]);
      this.hover = det;
      this.d.canvas.style.cursor = det !== null ? 'pointer' : '';
    }
  }

  /** The click detector under a screen point within its reach, or null. */
  private clickTarget(x: number, y: number): number | null {
    const hit = this.d.pickAt(x, y);
    if (!hit) return null;
    const vm = this.vmId(hit.id);
    const me = this.d.play.pos.clone().setY(this.d.play.pos.y + ROOT_UP);
    for (const [det, c] of this.clicks) if (c.ids.has(vm) && hit.point.distanceTo(me) <= c.dist + 2) return det;
    return null;
  }

  private click(e: MouseEvent) {
    if (!this.d.play.active || this.d.play.frozen) return;
    this.vmEvent('client', ['key', e.button === 2 ? 'MouseButton2' : 'MouseButton1', true, false]);
    if (!this.clicks.size) return;
    const det = this.clickTarget(e.clientX, e.clientY);
    if (det !== null) this.vmEvent('server', ['click', det, this.me, e.button === 2 ? 2 : 1]);
  }

  private key(e: KeyboardEvent, down: boolean) {
    if (e.repeat || !this.d.play.active) return;
    if ((e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
    const name = keyName(e.code);
    if (name) this.vmEvent('client', ['key', name, down, false]);
  }

  // ---------------------------------------------------------------- the game's own edits
  private flushGameEdits() {
    if (!this.running) return;
    const w = this.d.world;
    for (const [id, b] of this.pendingRemove) {
      if (this.pendingAdd.has(id)) continue;
      if (this.d.session.record(id)) continue; // (moved into a body: still there)
      void b;
      this.vmEvent('both', ['part-', this.vmId(id)]);
    }
    for (const [id, b] of this.pendingAdd) {
      const rec = partRecord(this.vmId(id), b, w.palette);
      this.vmEvent('both', [this.pendingRemove.has(id) ? 'partchg' : 'part+', rec]);
    }
    this.pendingAdd.clear();
    this.pendingRemove.clear();
  }

  // ---------------------------------------------------------------- commands
  private remember(id: number) {
    if (this.journal.has(id)) return;
    const cur = this.d.session.record(id);
    this.journal.set(id, cur ? { ...cloneBrickData(cur), id } : null);
  }

  private edit(ops: Op[]) {
    if (!ops.length) return;
    this.applying = true;
    try {
      this.d.session.applyScripted(ops);
    } finally {
      this.applying = false;
    }
  }

  private command(role: 'server' | 'client', c: unknown[]) {
    const k = c[0] as string;
    if (role === 'client') return this.clientCommand(c);
    if (this.mode === 'host') {
      // what the server scripts show goes to everyone; what is about another player goes to them
      if (this.isDisplay(c)) this.net?.send('all', { k: 'cmd', c });
      if (this.routeToOther(c)) return;
    }
    switch (k) {
      case 'new':
        return this.cmdNew(c[1] as number, c[2] as string, c[3] as number, c[4] as Record<string, unknown>);
      case 'set':
        return this.cmdSet(c[1] as number, c[2] as string, c[3]);
      case 'del':
        return this.cmdDel(c[1] as number);
      case 'pose':
        return this.cmdPose(c[1] as number, new THREE.Vector3(c[2] as number, c[3] as number, c[4] as number), new THREE.Quaternion(c[5] as number, c[6] as number, c[7] as number, c[8] as number));
      case 'poses': {
        const p = c[1] as number[];
        for (let i = 0; i < p.length; i += 8) this.cmdPose(p[i], new THREE.Vector3(p[i + 1], p[i + 2], p[i + 3]), new THREE.Quaternion(p[i + 4], p[i + 5], p[i + 6], p[i + 7]));
        return;
      }
      case 'vel':
      case 'avel': {
        const v = new THREE.Vector3(c[2] as number, c[3] as number, c[4] as number);
        return this.d.physics.scriptVelocity(this.brickId(c[1] as number), k === 'vel' ? v : null, k === 'avel' ? v : null);
      }
      case 'impulse':
      case 'aimpulse':
        return this.d.physics.scriptImpulse(this.brickId(c[1] as number), new THREE.Vector3(c[2] as number, c[3] as number, c[4] as number), k === 'aimpulse');
      case 'call':
        return this.cmdCall(c[1] as number, c[2] as string, c.slice(3));
      case 'touchwatch':
        if (c[2]) this.touchWatch.add(c[1] as number);
        else this.touchWatch.delete(c[1] as number);
        return;
      case 'clickwatch': {
        const ids = (c[2] as number[]) ?? [];
        if (!ids.length) this.clicks.delete(c[1] as number);
        else this.clicks.set(c[1] as number, { ids: new Set(ids.slice(0, 2000)), dist: clampN(c[3], 0, 1000, 32) });
        return;
      }
      case 'prompt': {
        const target = this.promptTarget(c[2] as number);
        if (!target) this.prompts.delete(c[1] as number);
        else this.prompts.set(c[1] as number, { target, dist: clampN(c[5], 0, 1000, 10) });
        return this.gui?.setPrompt(c[1] as number, target, String(c[3]), String(c[4]), Number(c[5]) || 10, c[6] !== false, String(c[8] ?? 'E'));
      }
      case 'stats':
        if (c[1] === this.me) this.gui?.setStats(this.me, this.d.playerName(), c[2] as [string, number | string][]);
        return;
      case 'tools':
        if (c[1] === this.me) this.setTools(c[2] as typeof this.scriptTools);
        return;
      case 'npc':
        return this.spawnNpc(c);
      case 'fire': {
        const kind = String(c[1]).toLowerCase() === 'rocket' ? 'rocket' : 'bolt';
        const col = Array.isArray(c[9]) ? ((c[9] as number[]).map((x) => Math.round(x * 255)) as RGB) : kind === 'rocket' ? ([255, 140, 40] as RGB) : ([255, 60, 40] as RGB);
        const from = new THREE.Vector3(c[2] as number, c[3] as number, c[4] as number);
        const dir = new THREE.Vector3(c[5] as number, c[6] as number, c[7] as number).normalize();
        const owner = c[8] && figureOf(c[8] as number)?.kind === 'p' ? undefined : WORLD_OWNER;
        this.d.projectiles.fire(kind, from, dir, col, owner);
        return;
      }
      case 'world':
        if (c[1] === 'Gravity') this.d.setGravity(clampN(c[2], 0, 1000, 196.2));
        if (c[1] === 'ClockTime') this.d.setClock(clampN(c[2], 0, 24, 14));
        return;
      case 'respawn':
        if (c[1] === this.me) this.d.play.respawnNow();
        return;
      case 'kick':
        if (c[1] === this.me) this.d.kicked(String(c[2] || 'You were removed from the game.'));
        return;
      case 'remote':
        // server -> clients (this machine's client VM)
        if (c[2] === 'all' || c[3] === this.me) this.vmEvent('client', ['remote', c[1], 0, c[4]]);
        return;
      case 'invoke':
        if (c[2] === 'client' && c[3] === this.me) this.vmEvent('client', ['invoke', c[1], 0, c[4], c[5]]);
        return;
      case 'answer':
        this.vmEvent('client', ['answer', c[1], c[3]]);
        return;
      case 'bubble':
        announce([{ text: String(c[2]).slice(0, 200) }]);
        return;
      default:
        return;
    }
  }

  /** A server command that only shows something (screen, sounds, prompts, clicks): every player draws it. */
  private isDisplay(c: unknown[]): boolean {
    const k = c[0];
    if (k === 'prompt' || k === 'clickwatch' || k === 'bubble' || k === 'world') return true;
    if (k === 'new') {
      const cls = String(c[2]);
      return isGuiClass(cls) || cls === 'Message' || cls === 'Hint' || cls === 'Sound';
    }
    if (k === 'set' || k === 'del' || k === 'call') {
      const id = c[1] as number;
      return !!this.gui?.has(id) || this.sounds.has(id) || !!this.gui?.isText(id);
    }
    return false;
  }

  /** Host: a server command about another player is sent to them. True if it was. */
  private routeToOther(c: unknown[]): boolean {
    const k = c[0];
    const net = this.net;
    if (!net) return false;
    if (k === 'stats') {
      const uid = c[1] as number;
      const name = uid === this.me ? this.d.playerName() : (this.others.get(uid)?.name ?? 'Player');
      this.gui?.setStats(uid, name, c[2] as [string, number | string][]);
      net.send('all', { k: 'stats', uid, name, values: c[2] });
      return true;
    }
    if (k === 'tools' || k === 'respawn' || k === 'kick') {
      const member = this.memberOf(c[1] as number);
      if (!member) return false;
      if (k === 'tools') net.send(member, { k: 'tools', list: c[2] });
      else if (k === 'respawn') net.send(member, { k: 'call', method: 'Respawn', args: [] });
      else net.kick(member);
      return true;
    }
    if (k === 'set' || k === 'call') {
      const f = figureOf(c[1] as number);
      if (!f || f.kind !== 'p' || f.part !== 1) return false;
      const member = this.memberOf(f.key);
      if (!member) return false;
      if (k === 'set') {
        if (c[2] === 'Health') net.setHealth(member, Number(c[3]));
        else net.send(member, { k: 'hum', key: c[2], v: c[3] });
      } else if (c[2] === 'TakeDamage') net.hurt(member, Number(c[3]) || 0);
      else net.send(member, { k: 'call', method: c[2], args: c.slice(3) });
      return true;
    }
    if (k === 'remote' || k === 'invoke') {
      const to = c[2];
      const e = k === 'remote' ? ['remote', c[1], 0, c[4]] : ['invoke', c[1], 0, c[4], c[5]];
      if (to === 'all') {
        net.send('all', { k: 'cev', e });
        return false; // (this player's own LocalScripts too)
      }
      const member = this.memberOf(c[3] as number);
      if (!member) return false;
      net.send(member, { k: 'cev', e });
      return true;
    }
    if (k === 'answer') {
      const member = this.memberOf(c[2] as number);
      if (!member) return false;
      net.send(member, { k: 'cev', e: ['answer', c[1], c[3]] });
      return true;
    }
    return false;
  }

  private clientCommand(c: unknown[]) {
    const k = c[0] as string;
    if (k === 'new') {
      const cls = c[2] as string;
      if (isGuiClass(cls)) return this.gui?.create('client', c[1] as number, cls, c[3] as number, c[4] as Record<string, unknown>);
      if (cls === 'Message' || cls === 'Hint') return this.gui?.showText('client', c[1] as number, cls, String((c[4] as Record<string, unknown>).Text ?? ''));
      if (cls === 'Sound') return this.newSound(c[1] as number, c[3] as number, c[4] as Record<string, unknown>);
      if (!this.warnedLocalParts && (cls === 'Part' || cls === 'WedgePart')) {
        this.warnedLocalParts = true;
        this.log('warn', 'LocalScripts cannot change the world\'s parts (only server Scripts can): the part was left out.', '', 'client');
      }
      return;
    }
    if (k === 'set') {
      if (this.gui?.has(c[1] as number)) return this.gui.set(c[1] as number, c[2] as string, c[3]);
      if (this.sounds.has(c[1] as number)) return this.setSound(c[1] as number, c[2] as string, c[3]);
      if (c[2] === 'Text') this.gui?.setText(c[1] as number, String(c[3]));
      return;
    }
    if (k === 'del') {
      this.gui?.remove(c[1] as number);
      this.gui?.showText('client', c[1] as number, '', null);
      return this.delSound(c[1] as number);
    }
    if (k === 'call' && this.sounds.has(c[1] as number)) return this.callSound(c[1] as number, c[2] as string);
    if (k === 'remote') return this.vmEvent('server', ['remote', c[1], this.me, c[4]]);
    if (k === 'invoke') return this.vmEvent('server', ['invoke', c[1], this.me, c[4], c[5]]);
    if (k === 'answer') return this.vmEvent('server', ['answer', c[1], c[3], this.me]);
    if (k === 'pose' && figureOf(c[1] as number) === null) return; // the camera (Scriptable cameras: later)
  }
  private warnedLocalParts = false;

  private promptTarget(vmId: number): number {
    return vmId || 0;
  }

  private cmdNew(id: number, cls: string, parent: number, a: Record<string, unknown>) {
    if (cls === 'Part' || cls === 'WedgePart' || cls === 'SpawnLocation' || cls === 'Seat' || cls === 'VehicleSeat') {
      if (figureOf(id)) return;
      if (this.d.world.bricks.has(id) || this.d.session.record(id)) return; // (a level brick: the game has it)
      if (this.scriptBricks >= MAX_SCRIPT_BRICKS) {
        if (this.scriptBricks++ === MAX_SCRIPT_BRICKS) this.log('warn', `Scripts made ${MAX_SCRIPT_BRICKS} bricks: no more are made (Destroy the old ones).`, '', 'game');
        return;
      }
      if (Array.isArray(a.CFrame)) a.CFrame = (a.CFrame as number[]).map((v, i) => (i < 3 ? clampN(v, -WORLD_LIMIT, WORLD_LIMIT) : clampN(v, -1, 1, i === 6 ? 1 : 0)));
      const { data, exact } = brickFromPart(cls, a, this.d.world.palette);
      this.scriptBricks++;
      const brickId = this.d.session.allocId();
      this.vmToBrick.set(id, brickId);
      this.brickToVm.set(brickId, id);
      this.journal.set(brickId, null);
      this.edit([{ k: 'add', b: { ...data, id: brickId } }]);
      if (!exact && Array.isArray(a.CFrame)) {
        const cf = a.CFrame as number[];
        this.d.physics.scriptMove(brickId, new THREE.Vector3(cf[0], cf[1], cf[2]), new THREE.Quaternion(cf[3], cf[4], cf[5], cf[6]));
      }
      return;
    }
    if (isGuiClass(cls)) return this.gui?.create('server', id, cls, parent, a);
    if (cls === 'Message' || cls === 'Hint') return this.gui?.showText('server', id, cls, String(a.Text ?? ''));
    if (cls === 'Sound') return this.newSound(id, parent, a);
    if (cls === 'Explosion') {
      if (a.Visible === false) return;
      const p = Array.isArray(a.Position) ? (a.Position as number[]) : [0, 0, 0];
      this.d.projectiles.explode(new THREE.Vector3(p[0], p[1], p[2]), WORLD_OWNER);
      return;
    }
    // Humanoids of figures: nothing to make (the game has the figure)
  }

  private cmdSet(id: number, key: string, v: unknown) {
    const f = figureOf(id);
    if (f) return this.setFigure(f, key, v);
    if (this.gui?.has(id)) return this.gui.set(id, key, v);
    if (this.sounds.has(id)) return this.setSound(id, key, v);
    if (key === 'Text' && this.gui?.setText(id, String(v))) return;
    const brickId = this.brickId(id);
    const cur = this.d.session.record(brickId);
    if (!cur) return;
    const data = cloneBrickData(cur);
    if (!applyPartProp(data, key, v, this.d.world.palette)) return;
    this.remember(brickId);
    const inBody = this.d.session.inBody(brickId);
    this.edit([
      { k: 'remove', b: { ...cloneBrickData(cur), id: brickId } },
      { k: 'add', b: { ...data, id: brickId }, ...(inBody ? { body: true as const } : {}) },
    ]);
    if (key === 'Anchored' && inBody) this.d.physics.scriptAnchor(brickId, v !== false);
  }

  private cmdDel(id: number) {
    if (this.gui?.has(id)) return this.gui.remove(id);
    if (this.sounds.has(id)) return this.delSound(id);
    this.gui?.showText('server', id, '', null);
    const f = figureOf(id);
    if (f) {
      if (f.kind === 'n' && f.key <= SCRIPT_NPC_IDS && f.part === 0) this.d.npcs.removeScripted(f.key);
      return;
    }
    const brickId = this.brickId(id);
    const cur = this.d.session.record(brickId);
    if (!cur) return;
    this.remember(brickId);
    this.edit([{ k: 'remove', b: { ...cloneBrickData(cur), id: brickId } }]);
    this.touchWatch.delete(id);
  }

  private cmdPose(id: number, p: THREE.Vector3, q: THREE.Quaternion) {
    if (figureOf(id)) return;
    p.set(clampN(p.x, -WORLD_LIMIT, WORLD_LIMIT), clampN(p.y, -WORLD_LIMIT, WORLD_LIMIT), clampN(p.z, -WORLD_LIMIT, WORLD_LIMIT));
    if (![q.x, q.y, q.z, q.w].every(Number.isFinite) || q.lengthSq() < 1e-9) q.set(0, 0, 0, 1);
    q.normalize();
    const brickId = this.brickId(id);
    const cur = this.d.session.record(brickId);
    if (!cur) return;
    this.remember(brickId);
    if (this.d.physics.scriptMove(brickId, p, q)) return;
    // no physics (yet): a move on the grid
    const { data } = movedTo(cur, p, q);
    this.edit([
      { k: 'remove', b: { ...cloneBrickData(cur), id: brickId } },
      { k: 'add', b: { ...data, id: brickId } },
    ]);
  }

  // ---------------------------------------------------------------- figures from scripts
  private npcOf(key: number): Npc | null {
    return this.d.npcs.npcs.get(key) ?? null;
  }

  private setFigure(f: { kind: 'p' | 'n'; key: number; part: number }, key: string, v: unknown) {
    if (f.part !== 1) return; // the Humanoid
    const n = clampN(v, 0, 1e5);
    if (f.kind === 'p') {
      if (f.key !== this.me) return;
      const pm = this.d.play;
      if (key === 'WalkSpeed') pm.scriptSpeed = Math.min(200, n) / 16;
      else if (key === 'JumpPower') pm.scriptJump = Math.sqrt(Math.min(500, n) / 50);
      else if (key === 'JumpHeight') pm.scriptJump = Math.sqrt(Math.min(100, n) / 7.2);
      else if (key === 'MaxHealth') {
        pm.maxHealth = Math.max(1, n);
        pm.health = Math.min(pm.health, pm.maxHealth);
      } else if (key === 'Health') {
        if (pm.dead > 0) return;
        if (n <= 0) pm.kill({ kind: 'world' });
        else pm.health = Math.min(pm.maxHealth, n);
      }
      return;
    }
    const npc = this.npcOf(f.key);
    if (!npc) return;
    if (key === 'WalkSpeed') npc.cfg.speed = Math.max(0, n);
    else if (key === 'MaxHealth') npc.cfg.health = Math.max(1, n);
    else if (key === 'Health') {
      if (n <= 0 && npc.alive) this.d.npcs.damageNpc(npc, npc.health + 1, null, 0, { kind: 'world' } as never);
      else npc.health = Math.min(npc.cfg.health, n);
    } else if (key === 'Behavior') {
      Object.assign(npc.cfg, BEHAVIOR[String(v)] ?? {});
      if (String(v) === 'Follow') this.followers.set(f.key, 1);
      else this.followers.delete(f.key);
    }
  }

  private cmdCall(id: number, method: string, args: unknown[]) {
    if (this.sounds.has(id)) return this.callSound(id, method);
    const f = figureOf(id);
    if (!f || f.part !== 1) return;
    const pm = this.d.play;
    const npc = f.kind === 'n' ? this.npcOf(f.key) : null;
    if (f.kind === 'p' && f.key !== this.me) return;
    switch (method) {
      case 'TakeDamage': {
        const n = clampN(args[0], 0, 1e6);
        if (f.kind === 'p') pm.damage(n, { kind: 'world' });
        else if (npc && npc.alive) this.d.npcs.damageNpc(npc, n, null, 0, { kind: 'world' } as never);
        return;
      }
      case 'MoveTo':
        if (npc) this.d.npcs.scriptGoals.set(f.key, new THREE.Vector3(clampN(args[0], -WORLD_LIMIT, WORLD_LIMIT), clampN(args[1], -WORLD_LIMIT, WORLD_LIMIT) - ROOT_UP, clampN(args[2], -WORLD_LIMIT, WORLD_LIMIT)));
        return;
      case 'Teleport': {
        const p = new THREE.Vector3(clampN(args[0], -WORLD_LIMIT, WORLD_LIMIT), clampN(args[1], -WORLD_LIMIT, WORLD_LIMIT) - ROOT_UP, clampN(args[2], -WORLD_LIMIT, WORLD_LIMIT));
        const q = new THREE.Quaternion(Number(args[3]), Number(args[4]), Number(args[5]), Number(args[6]));
        const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
        if (f.kind === 'p') pm.teleport(p.x, p.y, p.z, yaw);
        else if (npc) {
          npc.pos.copy(p);
          npc.vel.set(0, 0, 0);
          npc.facing = yaw;
          npc.ch.root.position.copy(p);
        }
        return;
      }
      case 'Paint': {
        const ch = f.kind === 'p' ? this.d.player : npc?.ch;
        if (!ch) return;
        const part = String(args[0]);
        if (!['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].includes(part)) return;
        const spec: CharacterSpec = { ...ch.spec, colors: { ...ch.spec.colors, [part]: [clampN(args[1], 0, 255), clampN(args[2], 0, 255), clampN(args[3], 0, 255)] } };
        ch.setSpec(spec);
        return;
      }
      case 'ApplyDescription': {
        const ch = f.kind === 'p' ? this.d.player : npc?.ch;
        if (!ch) return;
        ch.setSpec(applyLook(ch.spec, args[0] as Record<string, unknown>));
        return;
      }
      case 'Jump':
        if (f.kind === 'p' && pm.grounded) pm.vel.y = 50 * pm.scriptJump;
        return;
      case 'Respawn':
        if (f.kind === 'p') pm.respawnNow();
        return;
      default:
        return;
    }
  }

  private spawnNpc(c: unknown[]) {
    const key = c[1] as number;
    if ([...this.d.npcs.npcs.keys()].filter((id) => id <= SCRIPT_NPC_IDS).length >= MAX_SCRIPT_NPCS) {
      this.log('warn', `Scripts may have ${MAX_SCRIPT_NPCS} NPCs at once: this one was not made.`, '', 'game');
      return;
    }
    const at = new THREE.Vector3(clampN(c[3], -WORLD_LIMIT, WORLD_LIMIT), clampN(c[4], -WORLD_LIMIT, WORLD_LIMIT) - ROOT_UP, clampN(c[5], -WORLD_LIMIT, WORLD_LIMIT));
    const behavior = String(c[6]);
    const weapon = lookId(String(c[7] || '')) ?? '';
    const teamName = String(c[8] || 'neutral');
    const teams = ['red', 'blue', 'green', 'yellow'];
    const look = c[12] && typeof c[12] === 'object' ? (c[12] as Record<string, unknown>) : null;
    const base = this.d.player.spec;
    const spec = applyLook({ ...structuredClone(base), hat: null, tool: weapon && weapon.startsWith('tool-') ? weapon : null, torsoPrint: null }, look ?? {});
    const cfg = {
      ...(BEHAVIOR[behavior] ?? BEHAVIOR.Wander),
      health: clampN(c[9], 1, 1e5, 100),
      speed: clampN(c[10], 0, 100, 12),
      damage: clampN(c[11], 0, 1000, 10),
      weapon: weapon && weapon.startsWith('tool-') ? weapon : '',
      team: teams.indexOf(teamName),
      type: (weapon ? 'bot' : 'npc') as 'bot' | 'npc',
    };
    const n = this.d.npcs.spawnScripted(key, String(c[2]), at, spec, cfg);
    this.npcAlive.set(n.brickId, true);
    if (behavior === 'Follow') this.followers.set(key, 1);
  }

  // ---------------------------------------------------------------- tools
  private setTools(list: typeof this.scriptTools) {
    this.scriptTools = list;
    const pm = this.d.play;
    pm.scriptLooks.clear();
    const items: HotbarItem[] = [];
    for (const t of list) {
      const id = String(t[0]);
      const look = lookId(String(t[2] ?? ''));
      pm.scriptLooks.set(id, look);
      items.push({ slot: `s:${id}` as Slot, label: t[3] ? `${t[1]}: ${t[3]}` : String(t[1]), iconId: look ?? 'build-move' });
    }
    setScriptItems(items);
    const held = list.find((t) => t[4]);
    if (pm.active) {
      pm.setSet('weapons');
      if (held && pm.slot !== `s:${held[0]}`) pm.selectSlot(`s:${held[0]}` as Slot);
      if (!held && pm.slot.startsWith('s:')) pm.selectSlot('none');
    }
  }

  // ---------------------------------------------------------------- sounds
  private newSound(id: number, parent: number, a: Record<string, unknown>) {
    this.sounds.set(id, { props: { ...a }, parent, loop: null });
    if (a.Playing === true) this.callSound(id, 'Play');
  }
  private setSound(id: number, key: string, v: unknown) {
    const s = this.sounds.get(id);
    if (!s) return;
    s.props[key] = v;
    if (key === 'Playing') this.callSound(id, v ? 'Play' : 'Stop');
    if (key === 'Parent') s.parent = Number(v) || 0;
  }
  private callSound(id: number, method: string) {
    const s = this.sounds.get(id);
    if (!s) return;
    const name = String(s.props.SoundId ?? '').replace(/^.*:\/\//, '');
    if (!name) return;
    const at = this.partPos(s.parent) ?? undefined;
    const volume = Math.max(0, Math.min(2, Number(s.props.Volume ?? 0.5) * 2));
    if (method === 'Play') {
      s.loop?.stop(0.05);
      s.loop = null;
      if (s.props.Looped) {
        if ([...this.sounds.values()].filter((x) => x.loop).length >= MAX_LOOPS) return;
        s.loop = soundLoop(name, { volume, ...(at ? { at } : {}) }) as never;
      }
      else sound(name, { volume, rate: Number(s.props.PlaybackSpeed ?? 1), ...(at ? { at } : {}) });
    } else if (method === 'Stop') {
      s.loop?.stop(0.1);
      s.loop = null;
    }
  }
  private delSound(id: number) {
    const s = this.sounds.get(id);
    if (!s) return;
    s.loop?.stop(0.1);
    this.sounds.delete(id);
  }
}

// ---------------------------------------------------------------- helpers
const WORLD_OWNER = { combatant: () => ({ kind: 'world' as const }) };
/** Inputs a member's game sends to the host's server scripts. */
const FORWARD = new Set(['equip', 'act', 'mouse', 'click', 'prompt', 'hover', 'chat', 'remote', 'invoke', 'answer', 'drive', 'seat']);

/** A figure's colours, and its face, shirt and hat (the scripts' copy of its look). */
function colorsOf(spec: CharacterSpec) {
  return { ...spec.colors, face: spec.face, shirt: spec.torsoPrint ?? 'none', hat: spec.hat ?? 'none' };
}

function catalog() {
  return {
    faces: FACES.map((f) => f.id),
    hats: ACCESSORIES.filter((a) => a.slot === 'hat').map((a) => a.id),
    prints: PRINTS.map((p) => p.id),
    tools: [...Object.keys(LOOKS), ...ACCESSORIES.filter((a) => a.slot === 'tool').map((a) => a.id)],
    emotes: [],
  };
}

/** A HumanoidDescription (as the VM sends it) over a figure's spec. */
function applyLook(spec: CharacterSpec, look: Record<string, unknown>): CharacterSpec {
  const s: CharacterSpec = structuredClone(spec);
  const col = (v: unknown): RGB | null => (Array.isArray(v) && v.length >= 3 ? ([Number(v[0]), Number(v[1]), Number(v[2])] as RGB) : null);
  const parts = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const;
  for (const p of parts) {
    const c = col(look[p]);
    if (c) {
      s.colors[p] = c;
      if (p === 'torso') s.colors.hips = c;
    }
  }
  if (typeof look.face === 'string' && look.face && FACES.some((f) => f.id === look.face)) s.face = look.face;
  // ('' keeps what the figure has, 'none' takes it off)
  if (look.shirt === 'none') s.torsoPrint = null;
  else if (typeof look.shirt === 'string' && look.shirt && PRINTS.some((p) => p.id === look.shirt)) s.torsoPrint = look.shirt;
  if (look.hat === 'none') s.hat = null;
  else if (typeof look.hat === 'string' && look.hat && ACCESSORIES.some((a) => a.id === look.hat && a.slot === 'hat')) s.hat = look.hat;
  const hc = col(look.hatColor);
  if (hc) s.hatColor = hc;
  const wc = col(look.weaponColor);
  if (wc) s.weaponColor = wc;
  return s;
}

/** The level's tree as the VM loads it: ids, parents, part records for parts kept out of the world. */
function treeForVm(tree: readonly ScriptNode[], w: World) {
  return tree.map((n) => {
    const o: Record<string, unknown> = { i: n.id, c: n.cls, n: n.name, p: n.parent };
    if (n.props) o.a = n.props;
    if (n.source !== undefined) o.s = n.source;
    if (n.tags) o.t = n.tags;
    if (n.attrs) o.at = n.attrs;
    if (n.part) o.part = partRecord(n.id, n.part as BrickData, w.palette);
    return o;
  });
}

const KEY_NAMES: Record<string, string> = {
  Space: 'Space', Enter: 'Return', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete',
  ShiftLeft: 'LeftShift', ShiftRight: 'RightShift', ControlLeft: 'LeftControl', ControlRight: 'RightControl', AltLeft: 'LeftAlt', AltRight: 'RightAlt',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};
const DIGITS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return DIGITS[Number(code.slice(5))];
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return KEY_NAMES[code] ?? null;
}
