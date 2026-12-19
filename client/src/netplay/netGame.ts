/**
 * Networked play over the room relay (docs/research/netcode.md): one NetGame per online game,
 * made by main.ts when the title hands over a connected room. The host's browser runs the game
 * (NPCs, physics, health, scores, pickups); members predict their own figure and draw everything
 * else from the host's snapshots. The same object switches roles when the room makes a member the
 * host (the old host left).
 */
import * as THREE from 'three';
import type { RoomConnection } from '../net/room';
import type { RoomSession } from '../menu/onlineAdapter';
import type { RoomView } from '../net/protocol';
import type { GameSettings } from '../net/settings';
import type { World } from '../world/world';
import { World as WorldClass } from '../world/world';
import { BRICK_TYPES, Brick, BrickData, cloneBrickData } from '../world/brick';
import { loadBinary, saveBinary } from '../world/levelFormat';
import type { EditSession, Op } from '../edit/session';
import type { ChunkRenderer } from '../render/chunkRenderer';
import type { SharedUniforms } from '../render/ffMaterial';
import type { Character } from '../character/character';
import type { CharacterSpec } from '../character/spec';
import { defaultSpec } from '../character/spec';
import type { PlayMode } from '../play/controller';
import type { GameRules } from '../play/gameRules';
import { NpcSystem, Npc, PLAYER_BLADE_DAMAGE, parseOutfit } from '../play/npcs';
import type { BrickPhysics } from '../physics/physics';
import type { Projectiles, RGB } from '../play/projectiles';
import type { Specials } from '../play/specials';
import type { CtfEvent, CtfFigure, CtfGame, CtfWire } from '../play/ctf';
import { BLADES } from '../play/melee';
import { Combatant, activeSettings, damageAfterRules } from '../play/teams';
import { DeathCause, KillEvent, RosterEntry, scores } from '../play/scores';
import { TOOL_ORDER } from '../edit/tools';
import { announce, announcePresence } from '../ui/feed';
import { hurtSound } from '../audio/sounds';
import { MSG, Reader, Reassembler, Writer, frames, jsonMessage, readDir, readJson, writeDir } from './wire';
import { ActionSeq, FLAG, FigState, animFields, readFig, styleByte, writeFig } from './figState';
import { toolIndex, toolName } from './tables';
import { RemoteFigure } from './remoteFigure';
import { NetBodies } from './netBodies';
import { FigureMaterialPool } from '../character/character';

/** Snapshots and own-state frames per second. */
const RATE = 20;
/** Remote figures, NPCs and bodies are drawn this far in the past (ms). */
const DELAY = 100;
const REFIRE: Record<string, number> = { bolt: 0.35, rocket: 0.9 };
const SHOT_TOOL: Record<string, string> = { bolt: 'tool-megaphone-blaster', rocket: 'tool-rocket-launcher' };
/** Bricks placed online get ids from a range per player: ID_RANGE x (join peer + 1) + n. */
const ID_RANGE = 100_000_000;

export interface NetGameDeps {
  room: RoomSession;
  world: World;
  session: EditSession;
  chunks: ChunkRenderer;
  scene: THREE.Scene;
  shared: SharedUniforms;
  opaqueMat: THREE.Material;
  alphaMat: THREE.Material;
  player: Character;
  play: PlayMode;
  rules: GameRules;
  npcs: NpcSystem;
  physics: BrickPhysics;
  projectiles: Projectiles;
  specials: Specials;
  /** Team games: auto setup and Capture the Flag (host decides, members draw). */
  ctf: CtfGame;
  camera: THREE.Camera;
  fly: { yaw: number; isLooking: boolean };
  status(msg: string): void;
  damageFlash(n: number): void;
  playerName(): string;
  /** Replace the level with the host's (session.loadFrom and whatever main.ts does after). */
  loadWorld(w: World): void;
  /** The room went away for us (kicked, closed, lost): show the reason and leave. */
  closed(reason: string): void;
}

type Json = Record<string, unknown>;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export class NetGame {
  readonly conn: RoomConnection;
  /** A remote player said a Safe Chat phrase (main.ts shows the bubble). */
  onChat: ((id: string, fig: RemoteFigure, phrase: string) => void) | null = null;

  /** Say a Safe Chat phrase to the room (the server checks it is one). */
  say(phrase: string) {
    this.conn.say(phrase);
  }
  readonly myId: string;
  /** When the own figure last told the host it pushed something (rate limit). */
  private lastPushT = 0;
  readonly bodies: NetBodies;
  readonly remotes = new Map<string, RemoteFigure>();
  private specs = new Map<string, CharacterSpec>();
  private pool: FigureMaterialPool;
  private host: boolean;
  private hostId: string | null;
  /** Member: the host's world has arrived (WORLD), so ids and state match the host's. */
  worldReady: boolean;
  private reasm = new Map<number, Reassembler>();
  private chain: Promise<void> = Promise.resolve();
  private offset: number | null = null;
  private seqOut = 0;
  private mySeq = new ActionSeq();
  private sendAcc = 0;
  private scoreVersion = -1;
  private scoreAcc = 0;
  private botAcc = 0;
  private timeAcc = 0;
  private hurtAcc = 0;
  private hurtPending = 0;
  private fillerSig = '';
  private hostKilling = false;
  private settingsKey = '';
  private lastTeam: number | null | undefined = undefined;
  private bodyEvents: { add: [number, number[]][]; del: number[]; restore: number[] } = { add: [], del: [], restore: [] };
  private sentBodies = new Map<number, { p: THREE.Vector3; q: THREE.Quaternion; still: boolean }>();
  private editSeq = 0;
  private pendingEdits = new Map<number, Op[]>();
  private idBase: number;
  private idNext: number;
  private loadingEl: HTMLDivElement | null = null;
  private offs: (() => void)[] = [];
  private gone = false;
  /** Bytes and frames in and out (tests, the bandwidth notes), since the start. */
  readonly stats = { bytesIn: 0, bytesOut: 0, framesIn: 0, framesOut: 0, snapsIn: 0, snapBytes: 0, since: performance.now() };

  constructor(private d: NetGameDeps) {
    this.conn = d.room.connection!;
    this.myId = this.conn.you!;
    this.host = this.conn.isHost;
    this.hostId = this.conn.room?.host ?? null;
    this.worldReady = this.host;
    this.pool = new FigureMaterialPool(d.shared);
    this.bodies = new NetBodies({
      world: d.world,
      chunks: d.chunks,
      scene: d.scene,
      opaqueMat: d.opaqueMat,
      alphaMat: d.alphaMat,
      player: d.player,
      send: (m) => this.toHost(m),
      driveInput: (pm, mode) => d.physics.driveInput(pm, mode),
    });
    this.bodies.renderTime = () => this.renderTime();
    d.session.bodies.push(this.bodies.store);
    // ids for bricks placed here: this player's own range
    const me = this.conn.room?.members.find((m) => m.id === this.myId);
    this.idBase = ID_RANGE * ((me?.peer ?? 0) + 1);
    let top = 0;
    for (const id of d.world.bricks.keys()) if (id >= this.idBase && id < this.idBase + ID_RANGE) top = Math.max(top, id - this.idBase);
    this.idNext = top + 1;
    d.session.allocId = () => this.idBase + this.idNext++;
    d.session.onOps = (ops) => this.localOps(ops);
    d.session.observers.push({ reset: () => this.worldReplaced() });

    d.rules.online = {
      id: this.myId,
      settings: () => (this.conn.room?.settings as GameSettings) ?? d.rules.settings,
      team: () => this.conn.room?.members.find((m) => m.id === this.myId)?.team ?? null,
      counts: () => this.teamCounts(),
      pickTeam: (t) => this.conn.pickTeam(t),
    };
    d.rules.onHostSettings = (p) => {
      if (this.host) this.conn.updateSettings({ source: p.source, settings: p.settings });
    };
    d.rules.onLevelSettings = (s) => {
      if (this.host) this.conn.updateSettings({ level: { name: this.conn.room?.level?.name ?? 'Level', settings: s } });
    };
    d.npcs.extFigures = () => this.liveRemotes();
    d.npcs.claim = (c) => this.toHost({ t: 'hit', k: 'n', id: c.id, tool: c.tool, seq: this.mySeq.seq });
    d.npcs.puppetTime = () => this.renderTime();
    d.npcs.teamCountsFn = () => this.teamCounts();
    d.npcs.playerCountFn = () => this.playingCount();
    d.npcs.localTargetable = () => d.play.active;
    d.projectiles.onFire = (kind, from, dir, color, owner) => this.onFire(kind, from, dir, color, owner);
    scores.listeners.push((e) => this.onKill(e));
    scores.addSource(() => this.roster());

    this.offs.push(
      this.conn.on('frame', ({ peer, bytes }) => this.onFrame(peer, bytes)),
      this.conn.on('room', (v) => this.onRoom(v)),
      this.conn.on('joined', ({ member, name }) => announcePresence(name, this.colorOf(member), true)),
      // Safe Chat: another player's phrase (our own is shown when we pick it)
      this.conn.on('say', ({ from, phrase }) => {
        if (from === this.myId) return;
        const rf = this.remotes.get(from);
        if (rf) this.onChat?.(from, rf, phrase);
      }),
      this.conn.on('left', ({ member, name }) => {
        announcePresence(name, this.colorOf(member), false);
        this.dropRemote(member);
      }),
      d.room.onClosed((reason) => this.end(reason)),
    );
    this.applyRole(true);
    if (this.conn.room) this.onRoom(this.conn.room);
    if (!this.host) {
      this.showLoading(true);
      this.toHost({ t: 'hello', spec: d.player.spec });
    }
  }

  get isHost() {
    return this.host;
  }

  // ======================================================================== roles

  /** Set every system up for the role we have now (host: live simulation; member: puppets). */
  private applyRole(first = false) {
    const d = this.d;
    const host = this.host;
    d.npcs.setMode(host ? 'live' : 'puppet');
    d.projectiles.visualOnly = !host;
    d.physics.remote = host
      ? null
      : {
          blocked: (x, y, z) => this.bodies.blocked(x, y, z),
          afterMove: (pm, dt) => this.bodies.afterMove(pm, dt),
          drive: (pm, dt) => this.bodies.drive(pm, dt),
          seatedMode: () => this.bodies.seatedMode(),
          groundVelocity: (x, y, z) => this.bodies.groundVelocity(x, y, z),
          // walking into loose bricks / bodies and blade hits on bricks: the host's physics applies them
          push: (x, y, z, axis, speed) => {
            const now = performance.now();
            if (now - this.lastPushT < 33) return;
            this.lastPushT = now;
            this.toHost({ t: 'push', p: [+x.toFixed(2), +y.toFixed(2), +z.toFixed(2)], a: axis, v: +speed.toFixed(1) });
          },
          hit: (id, p, dir, imp) => this.toHost({ t: 'bhit', id, p: p.toArray().map((v) => +v.toFixed(2)), d: dir.toArray().map((v) => +v.toFixed(3)), j: +imp.toFixed(1) }),
        };
    d.physics.net = host
      ? {
          created: (id, ids) => this.bodyEvents.add.push([id, ids]),
          destroyed: (id) => {
            this.bodyEvents.del.push(id);
            this.sentBodies.delete(id);
          },
          restored: (ids) => this.bodyEvents.restore.push(...ids),
          unseated: (who) => {
            const rf = this.remotes.get(who.slice(2));
            if (rf) this.toPeer(rf.peer, { t: 'unseated' });
          },
        }
      : null;
    d.specials.net = host
      ? { role: 'host', request: () => {}, took: (kind, id, cooldown) => this.broadcast({ t: 'taken', kind, id, s: cooldown }) }
      : { role: 'member', request: (kind, id) => this.toHost({ t: kind, id }) };
    d.play.damageHook = host ? null : (amount, from) => this.memberHurt(amount, from);
    d.ctf.role = host ? 'host' : 'member';
    d.ctf.onState = host ? (w) => this.broadcast({ t: 'ctfs', s: w }) : null;
    d.ctf.onEvent = host ? (e) => this.broadcast({ t: 'ctfe', e }) : null;
    for (const rf of this.remotes.values()) rf.hurtFn = this.hurtFnFor(rf);
    if (!first && host) {
      // a member became the host: moving bricks back into the grid, then our own simulation
      this.bodies.resetAll();
      if (d.play.active) void d.physics.setActive(true);
      for (const rf of this.remotes.values()) {
        rf.hp = 100;
        rf.hostAlive = true;
      }
      this.fillerSig = '';
      this.broadcastState();
    }
  }

  private hurtFnFor(rf: RemoteFigure): RemoteFigure['hurtFn'] {
    if (this.host) return (dmg, from, at, push, cause) => this.hostHurt(rf, dmg, from, at, push, cause === 'blast' ? 'explosion' : 'weapon');
    // member: report blade hits to the host (it checks reach and the swing); the rest is the host's
    return (dmg, _from, _at, _push, cause, tool) => {
      if (cause !== 'blade' || !tool) return 0;
      this.toHost({ t: 'hit', k: 'p', id: rf.id, tool, seq: this.mySeq.seq });
      return dmg;
    };
  }

  // ======================================================================== the room

  private onRoom(v: RoomView) {
    const nowHost = v.host === this.myId;
    const hostChanged = v.host !== this.hostId;
    this.hostId = v.host;
    // figures for the other members
    const seen = new Set<string>();
    for (const m of v.members) {
      if (m.id === this.myId) continue;
      seen.add(m.id);
      let rf = this.remotes.get(m.id);
      if (!rf) {
        rf = new RemoteFigure(m.id, this.specs.get(m.id) ?? defaultSpec(), {
          scene: this.d.scene,
          shared: this.d.shared,
          world: this.d.world,
          pool: this.pool,
          seatPose: (body, seat) => this.seatPose(body, seat),
          options: () => this.d.player.options,
          // the host's death pieces are real physics props (members draw a simple fall)
          props: () => (this.host ? this.d.physics.playHooks : undefined),
        });
        rf.hurtFn = this.hurtFnFor(rf);
        this.remotes.set(m.id, rf);
      }
      rf.name = m.name;
      rf.peer = m.peer;
      rf.team = m.team;
    }
    for (const id of [...this.remotes.keys()]) if (!seen.has(id)) this.dropRemote(id);
    if (hostChanged) {
      // a new host: its clock and its simulation start afresh
      this.offset = null;
      for (const rf of this.remotes.values()) rf.buf.clear();
      if (nowHost !== this.host) {
        this.host = nowHost;
        this.applyRole();
        this.d.status(nowHost ? 'You are the host now: the game goes on here.' : 'The host changed.');
      } else if (!nowHost) {
        this.bodies.resetAll();
        this.toHost({ t: 'hello', spec: this.d.player.spec, have: true });
        this.d.status('The host left; the game goes on with the new host.');
      }
    }
    // the room's settings and our team
    const key = JSON.stringify(v.settings);
    const team = v.members.find((m) => m.id === this.myId)?.team ?? null;
    if (key !== this.settingsKey || team !== this.lastTeam) {
      this.settingsKey = key;
      this.lastTeam = team;
      this.d.rules.apply();
    }
  }

  private dropRemote(id: string) {
    const rf = this.remotes.get(id);
    if (!rf) return;
    rf.dispose();
    this.remotes.delete(id);
    if (this.host) this.d.physics.netUnseat(`p:${id}`);
  }

  private teamCounts(): number[] {
    const c = [0, 0, 0, 0];
    for (const m of this.conn.room?.members ?? []) if (m.team !== null && m.team !== undefined && m.team < 4) c[m.team]++;
    return c;
  }

  private playingCount(): number {
    return Math.max(1, (this.conn.room?.members ?? []).filter((m) => m.connected).length);
  }


  private memberOfPeer(peer: number): string | null {
    return this.conn.room?.members.find((m) => m.peer === peer)?.id ?? null;
  }

  private colorOf(id: string): readonly number[] {
    return (this.remotes.get(id)?.ch.weaponColor() ?? null) || [255, 60, 40];
  }

  /** Network figures NPCs may fight and weapons may hit: alive and playing. */
  private liveRemotes(): RemoteFigure[] {
    return [...this.remotes.values()].filter((r) => r.alive());
  }

  // ======================================================================== sending

  private count(bytes: Uint8Array) {
    this.stats.bytesOut += bytes.length + 1;
    this.stats.framesOut++;
  }

  private toHost(m: Json | Uint8Array) {
    if (this.host) return;
    const bytes = m instanceof Uint8Array ? m : jsonMessage(m);
    for (const f of frames(bytes)) if (this.conn.sendToHost(f)) this.count(f);
  }

  private toPeer(peer: number, m: Json | Uint8Array) {
    if (!this.host || peer <= 0) return;
    const bytes = m instanceof Uint8Array ? m : jsonMessage(m);
    for (const f of frames(bytes)) if (this.conn.sendTo(peer, f)) this.count(f);
  }

  private broadcast(m: Json | Uint8Array, except?: number) {
    if (!this.host) return;
    const bytes = m instanceof Uint8Array ? m : jsonMessage(m);
    if (except === undefined) {
      for (const f of frames(bytes)) if (this.conn.broadcast(f)) this.count(f);
      return;
    }
    for (const m2 of this.conn.room?.members ?? []) if (m2.peer !== except && m2.id !== this.myId && m2.connected) this.toPeer(m2.peer, bytes);
  }

  // ======================================================================== receiving

  private onFrame(peer: number, raw: Uint8Array) {
    this.stats.bytesIn += raw.length + 1;
    this.stats.framesIn++;
    if (!raw.length || raw[0] === 0x4c) return; // the menu's level hand-over (net/liveAdapter.ts)
    let bytes: Uint8Array | null = raw;
    if (raw[0] === MSG.FRAG) {
      let r = this.reasm.get(peer);
      if (!r) this.reasm.set(peer, (r = new Reassembler()));
      bytes = r.add(raw);
      if (!bytes) return;
    } else bytes = raw.slice();
    const msg = bytes;
    if (this.host) {
      const id = this.memberOfPeer(peer);
      const rf = id ? this.remotes.get(id) : undefined;
      if (rf && peer > 0) this.fromMember(rf, msg);
    } else if (peer === 0) {
      // in order: a WORLD being loaded holds back what comes after it
      this.chain = this.chain.then(() => this.fromHost(msg)).catch((e) => console.error(e));
    }
  }

  // ---- host side ------------------------------------------------------------------------

  private fromMember(rf: RemoteFigure, b: Uint8Array) {
    const now = performance.now();
    switch (b[0]) {
      case MSG.STATE: {
        const r = new Reader(b);
        r.u8();
        const s = readFig(r);
        // the owner moves its own figure; a big jump while alive is only allowed by teleporters and spawning
        rf.buf.push(now, s);
        // back from the dead (its own respawn) once the host's death has run its course
        if (s.flags & FLAG.ALIVE && !rf.hostAlive && now - rf.diedAt > 2000) {
          rf.hostAlive = true;
          rf.hp = 100;
        }
        break;
      }
      case MSG.FIRE:
        this.memberFired(rf, b);
        break;
      case MSG.JSON: {
        const m = readJson(b);
        if (m) this.memberJson(rf, m);
        break;
      }
    }
  }

  private memberJson(rf: RemoteFigure, m: Json) {
    const d = this.d;
    switch (m.t) {
      case 'scr':
        this.onScript?.(rf.id, m.p);
        break;
      case 'hello': {
        const spec = parseOutfit(JSON.stringify(m.spec ?? ''));
        if (spec) this.setSpec(rf.id, spec);
        void this.welcome(rf, m.have === true);
        break;
      }
      case 'outfit': {
        const spec = parseOutfit(JSON.stringify(m.spec ?? ''));
        if (!spec) return;
        this.setSpec(rf.id, spec);
        this.broadcast({ t: 'outfit', m: rf.id, spec }, rf.peer);
        break;
      }
      case 'hit':
        this.memberHit(rf, m);
        break;
      case 'hurt':
        this.hostHurt(rf, Math.min(1e9, Math.max(0, num(m.n))), { kind: 'world', id: m.cause === 'lava' ? 'lava' : 'world' }, null, 0, m.cause === 'lava' ? 'lava' : 'world');
        break;
      case 'died':
        if (rf.hostAlive) this.hostDeath(rf, { kind: 'world', id: m.cause === 'fall' ? 'fall' : 'world' }, m.cause === 'fall' ? 'fall' : 'world');
        break;
      case 'pickup':
      case 'pad': {
        const kind = m.t;
        if (!rf.hostAlive) return;
        const ok = d.specials.hostClaim(kind, num(m.id, -1), rf.pos.lengthSq() ? rf.pos : this.latestPos(rf));
        if (!ok) return;
        if (kind === 'pad') rf.hp = Math.min(100, rf.hp + ok.heal);
        if (kind === 'pickup') this.toPeer(rf.peer, { t: 'got', id: num(m.id), s: ok.cooldown });
        this.broadcast({ t: 'taken', kind, id: num(m.id), s: ok.cooldown }, kind === 'pickup' ? rf.peer : undefined);
        break;
      }
      case 'edit':
        this.memberEdit(rf, num(m.seq), m.ops);
        break;
      case 'sit': {
        const seat = num(m.seat, -1);
        const ok = rf.hostAlive && d.physics.netSit(`p:${rf.id}`, seat);
        this.toPeer(rf.peer, { t: 'seated', seat: ok ? seat : null });
        break;
      }
      case 'unseat':
        d.physics.netUnseat(`p:${rf.id}`);
        break;
      case 'push': {
        // a member walked into something: pushed from where its figure is (checked against what we know)
        const p = Array.isArray(m.p) ? (m.p as unknown[]).map((v) => num(v)) : [];
        if (!rf.hostAlive || p.length !== 3 || new THREE.Vector3(p[0], p[1], p[2]).distanceTo(this.latestPos(rf)) > 6) break;
        d.physics.pushFrom(p[0], p[1], p[2], m.a === 2 ? 2 : 0, Math.max(-40, Math.min(40, num(m.v))));
        break;
      }
      case 'bhit': {
        // a member's blade hit a brick: the impulse, from near its figure, capped
        const p = Array.isArray(m.p) ? (m.p as unknown[]).map((v) => num(v)) : [];
        const dir = Array.isArray(m.d) ? (m.d as unknown[]).map((v) => num(v)) : [];
        if (!rf.hostAlive || p.length !== 3 || dir.length !== 3) break;
        const at = new THREE.Vector3(p[0], p[1], p[2]);
        if (at.distanceTo(this.latestPos(rf)) > 14) break;
        const dv = new THREE.Vector3(dir[0], dir[1], dir[2]);
        if (dv.lengthSq() < 1e-6) break;
        d.physics.hitBrick(num(m.id, -1), at, dv.normalize(), Math.max(0, Math.min(60, num(m.j))));
        break;
      }
      case 'drive': {
        const c = (v: unknown) => Math.max(-1, Math.min(1, num(v)));
        {
          const ax = num(m.ax, NaN), ay = num(m.ay, NaN), az = num(m.az, NaN);
          const aim = [ax, ay, az].every(Number.isFinite) && Math.hypot(ax, ay, az) > 0.1 ? { x: ax, y: ay, z: az } : null;
          d.physics.remoteDrive.set(`p:${rf.id}`, { throttle: c(m.th), steer: c(m.st), pitch: c(m.pi), aim });
        }
        break;
      }
    }
  }

  private latestPos(rf: RemoteFigure): THREE.Vector3 {
    const s = rf.buf.latest;
    return s ? new THREE.Vector3(s.x, s.y, s.z) : rf.pos;
  }

  /** A member is ready: the world (unless it has it) and everything else. */
  private async welcome(rf: RemoteFigure, have: boolean) {
    if (!have) await this.sendWorld(rf.peer);
    this.toPeer(rf.peer, this.stateMessage());
    this.broadcast({ t: 'outfit', m: rf.id, spec: rf.spec }, rf.peer);
  }

  /** The current world with its brick ids, including bricks that are moving bodies right now. */
  private async sendWorld(peer: number | 'all') {
    const w = this.d.world;
    const tmp = new WorldClass();
    tmp.palette = w.palette;
    tmp.settings = structuredClone(w.settings);
    tmp.npcSettings = { ...w.npcSettings };
    const ids: number[] = [];
    for (const b of w.bricks.values()) {
      tmp.insert({ ...cloneBrickData(b), id: b.id });
      ids.push(b.id);
    }
    for (const b of this.d.physics.liftedBricks()) {
      if (tmp.bricks.has(b.id)) continue;
      tmp.insert({ ...cloneBrickData(b), id: b.id });
      ids.push(b.id);
    }
    const bytes = await saveBinary(tmp);
    const wr = new Writer().u8(MSG.WORLD).u32(ids.length);
    for (const id of ids) wr.u32(id);
    wr.bytes(bytes);
    const msg = wr.done();
    if (peer === 'all') this.broadcast(msg);
    else this.toPeer(peer, msg);
  }

  private stateMessage(): Json {
    const outfits: Record<string, CharacterSpec> = { [this.myId]: this.d.player.spec };
    for (const [id, rf] of this.remotes) outfits[id] = rf.spec;
    return {
      t: 'game',
      outfits,
      fillers: this.d.npcs.fillerInfo(),
      cool: this.d.specials.cooldowns(),
      scores: scores.table(),
      bodies: this.d.physics.netBodies().map((b) => [b.id, b.ids]),
      lifted: this.d.physics.netLooseLifted(),
      hour: this.d.rules.hour,
      ctf: this.d.ctf.wire(),
    };
  }

  private broadcastState() {
    this.broadcast(this.stateMessage());
  }

  /** The host's level was replaced (File > Open / New): everyone gets the new one. */
  private worldReplaced() {
    if (!this.host || this.gone) return;
    setTimeout(() => void this.sendWorld('all').then(() => this.broadcastState()), 0);
  }

  private memberFired(rf: RemoteFigure, b: Uint8Array) {
    const r = new Reader(b);
    r.u8();
    const kind = r.u8() === 1 ? 'rocket' : 'bolt';
    r.u8();
    r.i32();
    const from = new THREE.Vector3(r.f32(), r.f32(), r.f32());
    const [dx, dy, dz] = readDir(r);
    const color: RGB = [r.u8(), r.u8(), r.u8()];
    const s = rf.buf.latest;
    const now = performance.now();
    if (!s || !(s.flags & FLAG.ALIVE) || !rf.hostAlive || toolName(s.tool) !== SHOT_TOOL[kind]) return;
    if (now - (rf.lastFire.get(kind) ?? -1e9) < REFIRE[kind] * 700) return;
    if (!Number.isFinite(from.x + from.y + from.z) || from.distanceTo(new THREE.Vector3(s.x, s.y + 3, s.z)) > 9) return;
    rf.lastFire.set(kind, now);
    // the real shot (it hurts); onFire relays it to the others
    this.d.projectiles.fire(kind, from, new THREE.Vector3(dx, dy, dz), color, rf);
  }

  private memberHit(rf: RemoteFigure, m: Json) {
    const tool = String(m.tool ?? '');
    const s = rf.buf.latest;
    if (!BLADES[tool] || !s || !(s.flags & FLAG.ALIVE) || !rf.hostAlive || toolName(s.tool) !== tool) return;
    const seq = num(m.seq) & 255;
    const key = `${m.k}:${m.id}`;
    if (rf.hitSeq.get(key) === seq) return; // one hit per target per swing
    const from = new THREE.Vector3(s.x, s.y, s.z);
    const dmg = PLAYER_BLADE_DAMAGE[tool] ?? 30;
    const REACH = 12; // blade reach, both figures' size and a little lag
    if (m.k === 'n') {
      const n = this.d.npcs.npcs.get(num(m.id, 0));
      if (!n || !n.alive || n.pos.distanceTo(from) > REACH) return;
      rf.hitSeq.set(key, seq);
      this.d.npcs.damageNpc(n, dmg, from, 16, rf.combatant(), undefined, rf);
      return;
    }
    const id = String(m.id);
    if (id === this.myId) {
      const pm = this.d.play;
      if (!pm.active || pm.dead > 0 || pm.pos.distanceTo(from) > REACH) return;
      rf.hitSeq.set(key, seq);
      const before = pm.health;
      pm.damage(dmg, rf.combatant());
      if (pm.health < before) this.knock(pm, from, 16);
      return;
    }
    const target = this.remotes.get(id);
    if (!target || target === rf || !target.alive() || target.pos.distanceTo(from) > REACH) return;
    rf.hitSeq.set(key, seq);
    this.hostHurt(target, dmg, rf.combatant(), from, 16, 'weapon');
  }

  private knock(pm: PlayMode, from: THREE.Vector3, push: number) {
    const away = new THREE.Vector3(pm.pos.x - from.x, 0, pm.pos.z - from.z);
    if (away.lengthSq() < 1e-4) return;
    away.normalize();
    pm.vel.x += away.x * push;
    pm.vel.z += away.z * push;
    if (pm.grounded) {
      pm.vel.y = 10;
      pm.grounded = false;
    }
  }

  // ======================================================================== level scripts (script/host.ts)

  /** Script traffic: from a member (its id) on the host, from the host (null) on a member. */
  onScript: ((from: string | null, payload: unknown) => void) | null = null;

  /** Send script traffic: a member to the host ('host'); the host to one member (its id) or 'all'. */
  scriptSend(to: string, payload: unknown) {
    const m = { t: 'scr', p: payload } as Json;
    if (!this.host) {
      if (to === 'host') this.toHost(m);
      return;
    }
    if (to === 'all') this.broadcast(m);
    else {
      const rf = this.remotes.get(to);
      if (rf) this.toPeer(rf.peer, m);
    }
  }

  /** Host: the other players as the scripts see them. */
  scriptPlayers(): { id: string; name: string; pos: THREE.Vector3; facing: number; health: number; alive: boolean; spec: CharacterSpec }[] {
    return [...this.remotes.values()].map((rf) => ({ id: rf.id, name: rf.name || 'Player', pos: rf.pos, facing: rf.facing, health: Math.max(0, rf.hp), alive: rf.hostAlive && rf.shownAlive, spec: rf.spec }));
  }

  /** Host: a script hurt a network player. */
  scriptHurt(id: string, n: number) {
    const rf = this.remotes.get(id);
    if (rf) this.hostHurt(rf, n, { kind: 'world' }, null, 0, 'world' as DeathCause);
  }

  /** Host: a script set a network player's health (0 kills). */
  scriptSetHealth(id: string, v: number) {
    const rf = this.remotes.get(id);
    if (!rf || !rf.hostAlive) return;
    if (v <= 0) this.hostHurt(rf, rf.hp + 1, { kind: 'world' }, null, 0, 'world' as DeathCause);
    else rf.hp = Math.min(1000, v);
  }

  /** Host: a script removed a player from the game. */
  scriptKick(id: string) {
    if (this.host && id !== this.myId) this.conn.kick(id, 0);
  }

  /** Host: damage a network player (its health is kept here); tells it, and everyone when it dies. */
  private hostHurt(rf: RemoteFigure, dmg: number, from: Combatant, at: THREE.Vector3 | null, push: number, cause: DeathCause): number {
    const s = rf.buf.latest;
    if (!rf.hostAlive || !s || !(s.flags & FLAG.ALIVE) || s.flags & FLAG.HIDDEN || s.flags & FLAG.GLOW) return 0;
    const n = damageAfterRules(dmg, from, rf.combatant());
    if (n <= 0) return 0;
    rf.hp -= n;
    const k = [0, 0, 0];
    if (at && push > 0) {
      const away = new THREE.Vector3(s.x - at.x, 0, s.z - at.z);
      if (away.lengthSq() > 1e-4) away.normalize().multiplyScalar(push);
      k[0] = +away.x.toFixed(2);
      k[1] = push > 0 ? 10 : 0;
      k[2] = +away.z.toFixed(2);
    }
    this.toPeer(rf.peer, { t: 'dmg', n: +n.toFixed(1), k });
    if (rf.hp <= 0) this.hostDeath(rf, from, cause);
    return n;
  }

  private hostDeath(rf: RemoteFigure, from: Combatant, cause: DeathCause) {
    rf.hp = 0;
    rf.hostAlive = false;
    rf.diedAt = performance.now();
    this.d.physics.netUnseat(`p:${rf.id}`);
    scores.kill(rf.combatant(), from, cause); // onKill tells everyone
    this.toPeer(rf.peer, { t: 'die', by: this.keyOf(from), cause });
  }

  private keyOf(c: Combatant | null | undefined): string | null {
    if (!c || c.kind === 'world') return null;
    if (c.kind === 'npc') return `npc:${c.id}`;
    return c.id === undefined || c.id === null || c.id === 'local' ? `p:${this.myId}` : `p:${c.id}`;
  }

  private combatantOfKey(k: unknown): Combatant {
    if (typeof k !== 'string') return { kind: 'world' };
    if (k.startsWith('npc:')) {
      const n = this.d.npcs.npcs.get(Number(k.slice(4)));
      return n ? this.d.npcs.combatant(n) : { kind: 'npc', id: Number(k.slice(4)) };
    }
    if (k.startsWith('p:')) {
      const id = k.slice(2);
      return this.remotes.get(id)?.combatant() ?? { kind: 'player', id };
    }
    return { kind: 'world', id: k };
  }

  /** Member edits: checked, applied here and passed on, or refused. */
  private memberEdit(rf: RemoteFigure, seq: number, raw: unknown) {
    const ops = decodeOps(raw);
    const refuse = () => this.toPeer(rf.peer, { t: 'editno', seq });
    if (!ops || !this.buildAllowed()) return refuse();
    const removed = new Set<number>();
    const lo = ID_RANGE * (rf.peer + 1);
    for (const op of ops) {
      // (a brick of a moving body counts too: its record, checked in its body's frame)
      const cur = this.d.session.record(op.b.id);
      if (op.k === 'remove') {
        if (cur?.locked) return refuse();
        removed.add(op.b.id);
        continue;
      }
      if (cur || removed.has(op.b.id)) {
        // a change to an existing brick: members have no Lock or Configure tool
        const old = cur ?? ops.find((o) => o.k === 'remove' && o.b.id === op.b.id)?.b;
        // (the Painter may change an NPC's outfit colours: an NPC spawner's outfit is not a setting)
        const settings = (b: BrickData) => JSON.stringify(b.kind === 'npc' && b.props ? { ...b.props, outfit: '' } : b.props ?? null);
        if (old && (old.locked !== op.b.locked || old.anchored !== op.b.anchored || old.kind !== op.b.kind || settings(old) !== settings(op.b) || old.solid !== op.b.solid)) {
          // (taking a brick back to how it was is fine: an undo of a host-made change is still refused)
          return refuse();
        }
      } else if (!(op.b.id >= lo && op.b.id < lo + ID_RANGE) && !this.d.session.world.bricks.has(op.b.id)) {
        // new bricks must come from the member's own id range (an undo may put back a brick it deleted)
        if (op.b.id >= ID_RANGE) return refuse();
      }
      if (op.b.locked && !cur) return refuse();
      if (!this.d.session.fits(op.b, this.d.session.inBody(op.b.id) ? op.b.id : null, new Set([...removed, op.b.id]))) return refuse();
    }
    this.d.session.applyRemote(ops);
    this.toPeer(rf.peer, { t: 'editok', seq });
    this.broadcast({ t: 'edit', ops: encodeOps(ops), from: rf.id }, rf.peer);
  }

  /** Building tools allowed by the room's settings (the host may always build). */
  buildAllowed(): boolean {
    const a = activeSettings().allowedItems;
    return a === null || TOOL_ORDER.some((t) => a.includes(t.id));
  }

  /** May the local player use the editor / building tools now? */
  canEdit(): boolean {
    return this.host || this.buildAllowed();
  }

  // ---- member side ----------------------------------------------------------------------

  private async fromHost(b: Uint8Array) {
    switch (b[0]) {
      case MSG.WORLD:
        await this.loadWorld(b);
        break;
      case MSG.SNAP:
        this.snapshot(b);
        break;
      case MSG.FIRE:
        this.hostFired(b);
        break;
      case MSG.JSON: {
        const m = readJson(b);
        if (m) this.hostJson(m);
        break;
      }
    }
  }

  private async loadWorld(b: Uint8Array) {
    const r = new Reader(b);
    r.u8();
    const n = r.u32();
    const ids: number[] = [];
    for (let i = 0; i < n; i++) ids.push(r.u32());
    const w0 = await loadBinary(r.rest().slice());
    const w = new WorldClass();
    w.palette = w0.palette;
    w.settings = w0.settings;
    w.npcSettings = w0.npcSettings;
    let i = 0;
    for (const br of w0.bricks.values()) w.insert({ ...br, id: ids[i++] ?? br.id });
    this.bodies.resetAll();
    this.d.loadWorld(w);
    let top = 0;
    for (const id of w.bricks.keys()) if (id >= this.idBase && id < this.idBase + ID_RANGE) top = Math.max(top, id - this.idBase);
    this.idNext = Math.max(this.idNext, top + 1);
    this.worldReady = true;
    this.showLoading(false);
  }

  private snapshot(b: Uint8Array) {
    const r = new Reader(b);
    r.u8();
    r.u16();
    const hostMs = r.u32();
    this.stats.snapsIn++;
    this.stats.snapBytes += b.length + 1;
    const sample = hostMs - performance.now();
    if (this.offset === null || sample > this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.02;
    const np = r.u8();
    for (let i = 0; i < np; i++) {
      const peer = r.u8();
      const s = readFig(r);
      const id = this.memberOfPeer(peer);
      if (!id) continue;
      if (id === this.myId) this.mine(s);
      else this.remotes.get(id)?.buf.push(hostMs, s);
    }
    const nn = r.u16();
    for (let i = 0; i < nn; i++) {
      const id = r.i32();
      this.d.npcs.puppetPush(id, hostMs, readFig(r));
    }
    const nb = r.u16();
    for (let i = 0; i < nb; i++) {
      const id = r.u16();
      const p = new THREE.Vector3(r.pos(), r.pos(), r.pos());
      const q = new THREE.Quaternion(r.i16() / 32767, r.i16() / 32767, r.i16() / 32767, r.i16() / 32767).normalize();
      this.bodies.pose(id, hostMs, p, q);
    }
  }

  /** Our own record from the host: its word on our health. */
  private mine(s: FigState) {
    const pm = this.d.play;
    if (pm.active && pm.dead <= 0 && s.flags & FLAG.ALIVE) pm.health = s.health;
  }

  private hostFired(b: Uint8Array) {
    const r = new Reader(b);
    r.u8();
    const kind = r.u8() === 1 ? 'rocket' : 'bolt';
    const ownerType = r.u8();
    const ownerId = r.i32();
    const from = new THREE.Vector3(r.f32(), r.f32(), r.f32());
    const [dx, dy, dz] = readDir(r);
    const color: RGB = [r.u8(), r.u8(), r.u8()];
    let owner: unknown = null;
    if (ownerType === 2) owner = this.d.npcs.npcs.get(ownerId) ?? null;
    else {
      const id = this.memberOfPeer(ownerId);
      if (id === this.myId) return;
      owner = (id && this.remotes.get(id)) || null;
    }
    this.d.projectiles.fire(kind, from, new THREE.Vector3(dx, dy, dz), color, owner ?? { combatant: () => ({ kind: 'player' }) });
  }

  private hostJson(m: Json) {
    const d = this.d;
    switch (m.t) {
      case 'scr':
        this.onScript?.(null, m.p);
        break;
      case 'game': {
        const outfits = (m.outfits ?? {}) as Record<string, unknown>;
        for (const [id, spec] of Object.entries(outfits)) {
          const s = parseOutfit(JSON.stringify(spec));
          if (s && id !== this.myId) this.setSpec(id, s);
        }
        d.npcs.puppetFillers((m.fillers as never[]) ?? []);
        d.specials.loadCooldowns((m.cool ?? {}) as never);
        scores.load((m.scores ?? {}) as Record<string, number[]>);
        for (const [id, ids] of (m.bodies as [number, number[]][]) ?? []) this.bodies.add(id, ids);
        this.bodies.liftLoose((m.lifted as number[]) ?? []);
        if (typeof m.hour === 'number') d.rules.hour = m.hour;
        if (m.ctf && typeof m.ctf === 'object') d.ctf.applyWire(m.ctf as CtfWire);
        break;
      }
      case 'ctfs':
        if (m.s && typeof m.s === 'object') d.ctf.applyWire(m.s as CtfWire);
        break;
      case 'ctfe':
        if (m.e && typeof m.e === 'object') d.ctf.applyEvent(m.e as CtfEvent);
        break;
      case 'outfit': {
        const s = parseOutfit(JSON.stringify(m.spec ?? ''));
        if (s && typeof m.m === 'string' && m.m !== this.myId) this.setSpec(m.m, s);
        break;
      }
      case 'dmg': {
        const n = num(m.n);
        const k = Array.isArray(m.k) ? (m.k as number[]) : [0, 0, 0];
        const pm = d.play;
        if (!pm.active || pm.dead > 0) return;
        pm.health = Math.max(0, pm.health - n);
        d.damageFlash(n);
        pm.vel.x += num(k[0]);
        pm.vel.z += num(k[2]);
        if (num(k[1]) > 0 && pm.grounded) {
          pm.vel.y = num(k[1]);
          pm.grounded = false;
        }
        hurtSound('local', pm.pos);
        break;
      }
      case 'die':
        this.hostKilling = true;
        try {
          d.play.kill(this.combatantOfKey(m.by));
        } finally {
          this.hostKilling = false;
        }
        break;
      case 'kill':
        scores.note({ victim: String(m.v), killer: (m.k as string) ?? null, cause: (m.cause as DeathCause) ?? 'weapon', suicide: !!m.s, teamkill: !!m.tk });
        break;
      case 'scores':
        scores.load((m.lines ?? {}) as Record<string, number[]>);
        break;
      case 'got':
        d.specials.grantPickup(num(m.id), num(m.s, 1));
        break;
      case 'taken':
        d.specials.markTaken(m.kind === 'pad' ? 'pad' : 'pickup', num(m.id), num(m.s, 1));
        break;
      case 'edit': {
        const ops = decodeOps(m.ops);
        if (ops) d.session.applyRemote(ops);
        break;
      }
      case 'editok':
        this.pendingEdits.delete(num(m.seq));
        break;
      case 'editno': {
        const ops = this.pendingEdits.get(num(m.seq));
        this.pendingEdits.delete(num(m.seq));
        if (ops) {
          d.session.revert(ops);
          d.status('The host did not allow that change.');
        }
        break;
      }
      case 'bodies': {
        for (const id of (m.del as number[]) ?? []) this.bodies.del(id);
        for (const [id, ids] of (m.add as [number, number[]][]) ?? []) this.bodies.add(id, ids);
        this.bodies.restore((m.restore as number[]) ?? []);
        break;
      }
      case 'npc':
        d.npcs.puppetFillers((m.fillers as never[]) ?? []);
        break;
      case 'seated':
        this.bodies.seated(typeof m.seat === 'number' ? m.seat : null, d.play);
        break;
      case 'unseated':
        this.bodies.seated(null, d.play);
        break;
      case 'time':
        if (typeof m.hour === 'number') d.rules.hour = m.hour;
        break;
      case 'reset':
        this.bodies.resetAll();
        break;
    }
  }

  /** Member: local damage (lava) is the host's to apply; nothing else hurts us here. */
  private memberHurt(amount: number, from: Combatant): boolean {
    if (from.kind === 'world') {
      this.hurtPending += amount;
      if (amount >= 1e8) this.flushHurt(String(from.id ?? 'world'));
    }
    return true;
  }

  private flushHurt(cause = 'lava') {
    if (this.hurtPending <= 0) return;
    this.toHost({ t: 'hurt', n: Math.min(1e9, +this.hurtPending.toFixed(2)), cause });
    this.hurtPending = 0;
  }

  // ======================================================================== shots, kills, edits

  private onFire(kind: 'bolt' | 'rocket', from: THREE.Vector3, dir: THREE.Vector3, color: RGB, owner: unknown) {
    const w = new Writer().u8(MSG.FIRE).u8(kind === 'rocket' ? 1 : 0);
    if (!this.host) {
      if (owner !== undefined) return; // only our own shots go to the host
      w.u8(0).i32(0);
    } else if (owner === undefined) w.u8(1).i32(0);
    else if (owner instanceof Npc) w.u8(2).i32(owner.brickId);
    else if (owner instanceof RemoteFigure) w.u8(1).i32(owner.peer);
    else return;
    w.f32(from.x).f32(from.y).f32(from.z);
    writeDir(w, dir.x, dir.y, dir.z);
    w.u8(color[0]).u8(color[1]).u8(color[2]);
    const msg = w.done();
    if (!this.host) this.toHost(msg);
    else this.broadcast(msg, owner instanceof RemoteFigure ? owner.peer : undefined);
  }

  private onKill(e: KillEvent) {
    if (this.host) this.broadcast({ t: 'kill', v: e.victim, k: e.killer, cause: e.cause, s: e.suicide, tk: e.teamkill });
    // the feed line, on every screen
    const name = (k: string | null) => this.nameOfKey(k);
    const col = (k: string | null) => {
      const c = k?.startsWith('p:') ? (k.slice(2) === this.myId ? this.d.player.weaponColor() : this.remotes.get(k.slice(2))?.ch.weaponColor()) : k?.startsWith('npc:') ? this.d.npcs.npcs.get(Number(k.slice(4)))?.ch.weaponColor() : null;
      const rgb = c ?? [255, 255, 255];
      return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    };
    if (e.suicide || !e.killer) announce([{ text: name(e.victim), color: col(e.victim) }, { text: e.cause === 'lava' ? ' fell in lava' : e.cause === 'fall' ? ' fell out of the world' : ' died' }]);
    else announce([{ text: name(e.killer), color: col(e.killer) }, { text: ' killed ' }, { text: name(e.victim), color: col(e.victim) }]);
  }

  nameOfKey(k: string | null): string {
    if (!k) return '?';
    if (k.startsWith('p:')) {
      const id = k.slice(2);
      if (id === this.myId) return this.d.playerName();
      return this.conn.room?.members.find((m) => m.id === id)?.name ?? 'Someone';
    }
    if (k.startsWith('npc:')) {
      const r = scores.roster(true).find((x) => x.key === k);
      return r?.name ?? 'NPC';
    }
    return k;
  }

  /** The local player died (main.ts onDeath): a member tells the host unless the host decided it. */
  localDied(from: Combatant) {
    if (this.host || this.hostKilling) return;
    this.flushHurt();
    if (from.kind === 'world') this.toHost({ t: 'died', cause: from.id ?? 'world' });
  }

  private localOps(ops: Op[]) {
    if (!ops.length) return;
    if (this.host) this.broadcast({ t: 'edit', ops: encodeOps(ops), from: this.myId });
    else {
      const seq = ++this.editSeq;
      this.pendingEdits.set(seq, ops.map((o) => ({ k: o.k, b: { ...o.b } })));
      if (this.pendingEdits.size > 200) this.pendingEdits.delete(this.pendingEdits.keys().next().value!);
      this.toHost({ t: 'edit', seq, ops: encodeOps(ops) });
    }
  }

  /** The local outfit changed (Character Setup). */
  outfitChanged(spec: CharacterSpec) {
    if (this.host) this.broadcast({ t: 'outfit', m: this.myId, spec });
    else this.toHost({ t: 'outfit', spec });
  }

  private setSpec(id: string, spec: CharacterSpec) {
    this.specs.set(id, spec);
    this.remotes.get(id)?.setSpec(spec);
  }

  /** The host left play mode: members put moving bricks back and the NPCs stand still. */
  simStopped() {
    if (!this.host) return;
    this.bodyEvents = { add: [], del: [], restore: [] };
    this.sentBodies.clear();
    this.broadcast({ t: 'reset' });
  }

  private seatPose(body: number, seat: number) {
    if (this.host) return this.d.physics.seatPose(seat);
    return this.bodies.seatPose(body, seat);
  }

  // ======================================================================== per frame

  /** The time remote things are drawn at: host ms (members) or local ms (host), DELAY in the past. */
  renderTime(): number {
    const now = performance.now();
    if (this.host) return now - DELAY;
    return now + (this.offset ?? 0) - DELAY;
  }

  frame(dt: number) {
    if (this.gone) return;
    const d = this.d;
    this.sendAcc += dt;
    if (this.sendAcc >= 1 / RATE) {
      this.sendAcc = Math.min(this.sendAcc - 1 / RATE, 1 / RATE);
      if (this.host) this.sendSnapshot();
      else if (this.worldReady) this.sendState();
    }
    if (this.host) {
      this.scoreAcc += dt;
      if (this.scoreAcc >= 0.25 && scores.version !== this.scoreVersion) {
        this.scoreAcc = 0;
        this.scoreVersion = scores.version;
        this.broadcast({ t: 'scores', lines: scores.table() });
      }
      this.botAcc += dt;
      if (this.botAcc >= 1) {
        this.botAcc = 0;
        this.keepBots();
      }
      this.timeAcc += dt;
      if (this.timeAcc >= 10) {
        this.timeAcc = 0;
        this.broadcast({ t: 'time', hour: d.rules.hour });
      }
      // health comes back slowly for network players too (as for the local player)
      for (const rf of this.remotes.values()) if (rf.hostAlive && rf.hp > 0 && rf.hp < 100) rf.hp = Math.min(100, rf.hp + activeSettings().healthRegen * dt);
    } else {
      this.hurtAcc += dt;
      if (this.hurtAcc >= 0.1) {
        this.hurtAcc = 0;
        this.flushHurt();
      }
      this.bodies.frame();
      this.bodies.poseSeated(d.play, d.fly, dt);
    }
    const t = this.renderTime();
    const cam = d.camera.position;
    for (const rf of this.remotes.values()) {
      const before = rf.health;
      rf.update(t, dt, rf.pos.distanceToSquared(cam) < 160 * 160);
      if (this.host) rf.health = rf.hp;
      // another player got hurt: the same hurt sound as ours, where they stand
      if (rf.health < before - 0.5 && rf.health > 0) hurtSound(rf.key, rf.pos);
    }
  }

  private localState(): FigState {
    const d = this.d;
    const pm = d.play;
    const a = animFields(pm.animator, this.mySeq);
    const onBody = this.host ? d.physics.localSeat() : this.bodies.seatId !== null ? { body: -1, seat: this.bodies.seatId } : null;
    let flags = 0;
    if (pm.active && pm.dead <= 0) flags |= FLAG.ALIVE;
    if (!pm.active) flags |= FLAG.HIDDEN;
    if (pm.protect > 0) flags |= FLAG.GLOW;
    if (d.specials.seatedId !== null) flags |= FLAG.SEATED;
    let body = 0;
    if (onBody) {
      flags |= FLAG.ON_BODY;
      body = onBody.body >= 0 ? onBody.body : 0;
    }
    const p = pm.active ? pm.pos : d.player.root.position;
    return {
      flags,
      x: p.x,
      y: p.y,
      z: p.z,
      facing: pm.facing,
      ...a,
      tool: toolIndex(d.player.heldTool),
      style: styleByte(pm.stance, pm.blades, pm.animator.ctx.dir, d.player.spec.handedness === 'left'),
      health: pm.health,
      body,
      seat: onBody?.seat ?? 0,
    };
  }

  private sendState() {
    const w = new Writer().u8(MSG.STATE);
    writeFig(w, this.localState());
    this.toHost(w.done());
  }

  private sendSnapshot() {
    const d = this.d;
    // body changes first: a snapshot may already move a body they announce
    const ev = this.bodyEvents;
    if (ev.add.length || ev.del.length || ev.restore.length) {
      this.broadcast({ t: 'bodies', add: ev.add, del: ev.del, restore: ev.restore });
      this.bodyEvents = { add: [], del: [], restore: [] };
    }
    const fillers = d.npcs.fillerInfo();
    const sig = fillers.map((f) => f.id).join(',');
    if (sig !== this.fillerSig) {
      this.fillerSig = sig;
      this.broadcast({ t: 'npc', fillers });
    }
    const w = new Writer().u8(MSG.SNAP).u16(this.seqOut++).u32(Math.floor(performance.now()));
    const players: [number, FigState][] = [[0, this.localState()]];
    for (const rf of this.remotes.values()) {
      const s = rf.buf.latest;
      if (!s || rf.peer <= 0) continue;
      const out = { ...s, health: Math.max(0, rf.hp) };
      if (!rf.hostAlive) out.flags &= ~FLAG.ALIVE;
      players.push([rf.peer, out]);
    }
    w.u8(players.length);
    for (const [peer, s] of players) {
      w.u8(peer);
      writeFig(w, s);
    }
    const npcs = d.npcs.netRecords();
    w.u16(npcs.length);
    for (const n of npcs) {
      w.i32(n.id);
      writeFig(w, n.s);
    }
    const moving: { id: number; p: THREE.Vector3; q: THREE.Quaternion }[] = [];
    for (const b of d.physics.netBodies()) {
      const last = this.sentBodies.get(b.id);
      const moved = !last || last.p.distanceToSquared(b.p) > 1e-4 || Math.abs(last.q.dot(b.q)) < 0.999995 || (last.still !== b.still && b.still);
      if (!moved) continue;
      this.sentBodies.set(b.id, { p: b.p.clone(), q: b.q.clone(), still: b.still });
      moving.push(b);
      if (moving.length >= 400) break;
    }
    w.u16(moving.length);
    for (const b of moving) {
      w.u16(b.id).pos(b.p.x).pos(b.p.y).pos(b.p.z);
      w.i16(b.q.x * 32767).i16(b.q.y * 32767).i16(b.q.z * 32767).i16(b.q.w * 32767);
    }
    this.broadcast(w.done());
  }

  /** Host: room-filling bots up to the quota, counting the people here. */
  private keepBots() {
    const d = this.d;
    if (!d.play.active || d.npcs.mode !== 'live') return;
    const s = activeSettings();
    const want = s.bots.enabled ? Math.max(0, Math.min(32, s.bots.quota - this.playingCount())) : 0;
    if (d.npcs.fillerCount() !== want) d.npcs.fillTo(want);
  }

  // ======================================================================== scoreboard, menus

  private roster(): RosterEntry[] {
    if (!this.d.play.active) return [];
    const out: RosterEntry[] = [];
    for (const rf of this.remotes.values()) {
      const m = this.conn.room?.members.find((x) => x.id === rf.id);
      if (!m) continue;
      out.push({
        key: rf.key,
        name: rf.name,
        kind: 'player',
        team: activeSettings().teams > 0 ? rf.team : null,
        color: rf.ch.weaponColor(),
        look: { spec: rf.spec, override: rf.ch.override },
        ping: m.rtt || null,
        country: m.country ? m.country.toLowerCase() : null,
        dead: !rf.shownAlive,
      });
    }
    return out;
  }

  /** Network players for the team games (take, carry and capture flags; carried flags drawn on them). */
  ctfFigures(): CtfFigure[] {
    const teams = activeSettings().teams;
    return [...this.remotes.values()].map((rf) => ({
      key: rf.key,
      name: rf.name,
      team: teams > 0 ? rf.team : null,
      pos: rf.pos,
      alive: this.host ? rf.alive() : rf.shown && rf.shownAlive,
      body: rf.ch.body,
    }));
  }

  /** Our round trip to the server (the scoreboard's ping for us). */
  myPing(): number | null {
    return this.conn.rtt || null;
  }

  /** Everyone in the room (the Esc menu's player list). */
  players(): { id: string; name: string; team: number | null; ping: number | null; host: boolean; you: boolean }[] {
    return (this.conn.room?.members ?? []).map((m) => ({ id: m.id, name: m.name, team: activeSettings().teams > 0 ? m.team : null, ping: m.id === this.myId ? this.myPing() : m.rtt || null, host: m.host, you: m.id === this.myId }));
  }

  /** Host: remove a member, kept out for `minutes` (0 = not kept out, -1 = for the room's lifetime). */
  kick(id: string, minutes: number) {
    if (this.host && id !== this.myId) this.conn.kick(id, minutes);
  }

  /** Leave the room for good (Quit to Menu). */
  leave() {
    this.gone = true;
    this.d.room.leave();
  }

  private end(reason: string) {
    if (this.gone) return;
    this.gone = true;
    this.showLoading(false);
    this.d.closed(reason);
  }

  private showLoading(on: boolean) {
    if (!on) {
      this.loadingEl?.remove();
      this.loadingEl = null;
      return;
    }
    if (this.loadingEl) return;
    const el = document.createElement('div');
    el.id = 'net-loading';
    el.className = 'dialog';
    el.innerHTML = '<div class="dialog-title">Joining</div><div class="dialog-body">Loading the level from the host...</div>';
    el.style.cssText = 'position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);z-index:60;min-width:260px;text-align:center';
    document.body.append(el);
    this.loadingEl = el;
  }

  hooks() {
    return {
      net: this,
      netState: () => ({
        host: this.host,
        you: this.myId,
        ready: this.worldReady,
        remotes: [...this.remotes.values()].map((r) => ({
          id: r.id,
          name: r.name,
          pos: r.pos.toArray().map((v) => +v.toFixed(2)),
          shown: r.shown,
          alive: r.shownAlive,
          health: +r.health.toFixed(1),
          hp: +r.hp.toFixed(1),
          tool: r.ch.heldTool,
          torso: r.ch.partColor('torso'),
          colors: r.spec.colors,
          face: r.spec.face,
          loco: r.anim.locoName,
          action: r.anim.actionName,
        })),
        bodies: this.bodies.describe(),
        stats: { ...this.stats, seconds: (performance.now() - this.stats.since) / 1000 },
      }),
      netBrickPos: (id: number) => this.bodies.brickPos(id),
      netResetStats: () => {
        Object.assign(this.stats, { bytesIn: 0, bytesOut: 0, framesIn: 0, framesOut: 0, snapsIn: 0, snapBytes: 0, since: performance.now() });

      },
    };
  }
}

// ---- edit operations as JSON ---------------------------------------------------------------

function encodeOps(ops: Op[]): unknown[] {
  return ops.map((o) => ({ k: o.k === 'add' ? 'a' : 'r', b: { ...cloneBrickData(o.b), id: o.b.id }, ...(o.body ? { m: 1 } : {}) }));
}

/** Operations from the wire, checked: known brick types, whole positive ids, finite numbers. */
function decodeOps(raw: unknown): Op[] | null {
  if (!Array.isArray(raw) || raw.length > 2000) return null;
  const out: Op[] = [];
  for (const o of raw as { k?: unknown; b?: Record<string, unknown>; m?: unknown }[]) {
    const b = o?.b;
    if (!b || (o.k !== 'a' && o.k !== 'r')) return null;
    const id = Number(b.id);
    if (!Number.isInteger(id) || id <= 0 || !BRICK_TYPES.includes(b.type as never)) return null;
    for (const k of ['x', 'y', 'z', 'sx', 'sy', 'sz']) if (!Number.isFinite(Number(b[k]))) return null;
    if (!(Number(b.sx) > 0 && Number(b.sy) > 0 && Number(b.sz) > 0) || Number(b.sx) > 512 || Number(b.sz) > 512 || Number(b.sy) > 2048) return null;
    let brick: Brick;
    try {
      brick = { ...cloneBrickData(b as never), id };
    } catch {
      return null;
    }
    out.push({ k: o.k === 'a' ? 'add' : 'remove', b: brick, ...(o.m === 1 ? { body: true } : {}) });
  }
  return out;
}
