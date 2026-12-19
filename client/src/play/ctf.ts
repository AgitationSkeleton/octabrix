/**
 * Team games in play mode: the automatic team setup (play/ctfSetup.ts) for team deathmatch and
 * Capture the Flag, and the Capture the Flag game itself.
 *
 * Rules (settings: net/settings.ts `ctf`):
 *  - each team in play has one flag, at its flag stand (the team's first stand brick, or the stand
 *    the auto setup placed). Stands of teams not in play, and extra stands, are inert;
 *  - touch an enemy flag (at its stand, or where it was dropped) to take it; you carry one flag at
 *    a time, on your back, with a marker over your head;
 *  - bring it to your own stand to capture it. With "Own flag must be home" (default on) that only
 *    counts while your own flag is at its stand;
 *  - a carrier who dies drops the flag where it fell (a flag dropped over the void or into lava goes
 *    home at once). A dropped flag goes home after the return time, or at once when a player of its
 *    team touches it (a return, +1 score);
 *  - a capture scores 3 and counts for the team; the capture limit (or the most captures when the
 *    time limit runs out; a tie is a draw) wins the round. A banner shows the winner for a few
 *    seconds, then a new round starts: flags home, scores cleared, everyone back on a spawn.
 *
 * Who decides: offline this machine ('local'); online the host ('host'), which sends its state and
 * events (netplay/netGame.ts) to the members ('member'), who only draw them.
 *
 * Flag stands are always drawn in edit mode (stand + flag). In play mode with CTF off they are inert
 * decorations: the stand and its collar stay, the flag is not shown.
 */
import * as THREE from 'three';
import type { World } from '../world/world';
import type { PlayMode } from './controller';
import type { Specials } from './specials';
import type { EditSession } from '../edit/session';
import { PLATE_HEIGHT, cloneBrickData } from '../world/brick';
import { FLAG_TEAMS, prop } from '../world/specials';
import { brickBox } from '../world/world';
import { ctfActive } from '../net/settings';
import { TEAM_NAMES, activeSettings, teamSpawnName } from './teams';
import { TeamSetup, computeSetup, setupBricks, standTop } from './ctfSetup';
import { scores } from './scores';
import { FlagModel, markerMesh, standCollar } from '../render/flagModel';
import { HIPS_TOP } from '../character/body';
import { announce } from '../ui/feed';
import { play as sound } from '../audio/sounds';

export type FlagStatus = 'home' | 'carried' | 'dropped';
const STATUS: FlagStatus[] = ['home', 'carried', 'dropped'];

export interface Flag {
  team: number;
  status: FlagStatus;
  /** Score key of the carrier ('local', 'npc:<id>', 'p:<member>'). */
  carrier: string | null;
  /** Where it is: the stand, the carrier's feet, or where it lies. */
  pos: THREE.Vector3;
  /** Dropped: seconds until it goes home. */
  timer: number;
}

/** Someone who can take, carry and capture flags. */
export interface CtfFigure {
  key: string;
  name: string;
  team: number | null;
  /** Feet. */
  pos: THREE.Vector3;
  alive: boolean;
  /** The figure's body group (a carried flag hangs on its back). */
  body: THREE.Object3D | null;
  local?: boolean;
  /** NPCs: brick id, and whether it plays for its team's objectives (bots). */
  npc?: { id: number; bot: boolean };
}

export type CtfEventKind = 'take' | 'drop' | 'return' | 'capture' | 'win' | 'round';
export interface CtfEvent {
  k: CtfEventKind;
  /** The flag's team; for 'win' the winning team (-1 = draw). */
  team: number;
  /** Who did it (name), or null (a flag going home by itself). */
  who: string | null;
  /** That figure's team. */
  wt: number | null;
}

/** The state as sent to members. */
export interface CtfWire {
  /** Round number. */
  r: number;
  /** Flags: [team, status index, carrier, x, y, z, timer]. */
  f: [number, number, string | null, number, number, number, number][];
  /** Round over: [winner, seconds left]. */
  e: [number, number] | null;
  /** Seconds of the time limit left, or null. */
  tl: number | null;
  s: TeamSetup | null;
  on: boolean;
}

export interface CtfDeps {
  world: World;
  scene: THREE.Scene;
  mat: THREE.Material;
  play: PlayMode;
  specials: Specials;
  /** Everyone playing now (the local player, NPCs and bots, network players). */
  figures(): CtfFigure[];
  /** A new round: the local player back on a spawn; NPCs back to their starts. */
  restartLocal(): void;
  restartNpcs(): void;
  status(msg: string): void;
  firstPerson(): boolean;
}

/** Seconds the winner banner stays before the next round. */
export const INTERMISSION = 6;
const TOUCH_R = 2.7;
const OBJ_EVERY = 0.25;

const round2 = (v: number) => Math.round(v * 100) / 100;
let padGeometry: THREE.BufferGeometry | null = null;
/** A flat octagon, 4 studs across (virtual spawn pads). */
const padGeo = () => (padGeometry ??= new THREE.CircleGeometry(2.2, 8, Math.PI / 8).rotateX(-Math.PI / 2));

export class CtfGame {
  role: 'local' | 'host' | 'member' = 'local';
  setup: TeamSetup | null = null;
  flags: Flag[] = [];
  round = 0;
  ended: { winner: number; left: number } | null = null;
  timeLeft: number | null = null;
  /** Capture the Flag is being played (CTF on, two or more flags placed). */
  running = false;
  /** Host: send the state / an event to the members. */
  onState: ((w: CtfWire) => void) | null = null;
  onEvent: ((e: CtfEvent) => void) | null = null;
  /** What happened, newest last (tests). */
  readonly events: CtfEvent[] = [];
  /** Member: the host's latest state. */
  private lastWire: CtfWire | null = null;
  private dirty = false;
  private sendAcc = 0;
  private secAcc = 0;
  private checkAcc = 0;
  private setupKey = '';
  private wasActive = false;
  private t = 0;
  private objAcc = 0;
  private objectives = new Map<number, { pos: THREE.Vector3; urgent: boolean; fight?: number }>();
  private wander = new Map<number, { pos: THREE.Vector3; until: number }>();
  private clock = 0;
  // ---- drawing
  private stands = new Map<string, { key: string; collar: THREE.Mesh; flag: FlagModel; team: number; brickId: number | null; pos: THREE.Vector3 }>();
  /** Virtual spawns (auto setup) are shown as flat team-coloured pads. */
  private pads: THREE.Mesh[] = [];
  private padsKey = '';
  private reviewMarks: THREE.Object3D[] = [];
  private standsVersion = '';
  private carried = new Map<number, { flag: FlagModel; marker: THREE.Mesh; body: THREE.Object3D | null }>();
  private dropped = new Map<number, { flag: FlagModel; marker: THREE.Mesh }>();
  private group = new THREE.Group();
  private hud: HTMLDivElement;
  private banner: HTMLDivElement;
  private hudSig = '';

  constructor(private d: CtfDeps) {
    d.scene.add(this.group);
    d.play.activateHooks.push(() => this.start());
    this.hud = document.createElement('div');
    this.hud.id = 'ctf-hud';
    this.banner = document.createElement('div');
    this.banner.id = 'ctf-banner';
    const style = document.createElement('style');
    style.textContent = `
      #ctf-hud { position: fixed; left: calc((100% - 330px) / 2); top: 30px; transform: translateX(-50%); z-index: 29; display: none; gap: 3px; pointer-events: none;
        font: bold 12px 'Comic Sans MS', 'Comic Neue', cursive; color: #fff; text-shadow: 1px 1px 0 #000; white-space: nowrap; }
      body.input-touch #ctf-hud { top: 62px; }
      body.playing #ctf-hud.on { display: flex; }
      #ctf-hud .ctf-team { display: flex; align-items: center; gap: 4px; padding: 1px 6px 2px; background: rgba(60, 60, 64, 0.6); border-bottom: 3px solid; }
      #ctf-hud .ctf-caps { font-size: 15px; }
      #ctf-hud .ctf-state { font-size: 10px; font-weight: normal; opacity: 0.95; }
      #ctf-hud .ctf-time { padding: 1px 7px 2px; background: rgba(60, 60, 64, 0.6); align-self: stretch; display: flex; align-items: center; }
      #ctf-banner { position: fixed; left: 50%; top: 28%; transform: translate(-50%, -50%); z-index: 45; display: none; pointer-events: none; text-align: center;
        font: bold 40px 'Comic Sans MS', 'Comic Neue', cursive; color: #fff; text-shadow: 3px 3px 0 #000, -1px -1px 0 #000; padding: 10px 28px 14px;
        background: rgba(40, 40, 44, 0.55); border: 2px solid rgba(255, 255, 255, 0.5); }
      body.playing #ctf-banner.on { display: block; }
      #ctf-banner .ctf-sub { font-size: 16px; margin-top: 4px; }`;
    document.head.append(style);
    document.body.append(this.hud, this.banner);
  }

  // =============================================================================== setup

  /** The setup for the settings in force, worked out from the level. */
  private computeNow(): TeamSetup | null {
    const s = activeSettings();
    if (s.teams < 2) return null;
    const ctf = ctfActive(s);
    const hasSpawns = [...this.d.world.specials.values()].some((b) => b.kind === 'spawn');
    const setup = computeSetup(this.d.world, s.teams, ctf);
    // team deathmatch on a level without any spawn bricks: players start where they are, as before
    if (!ctf && !hasSpawns) setup.virtualSpawns = [];
    return setup;
  }

  private keyNow(): string {
    const s = activeSettings();
    const parts = [...this.d.world.specials.values()]
      .filter((b) => b.kind === 'spawn' || b.kind === 'flagstand')
      .map((b) => `${b.id}:${b.x},${b.y},${b.z}:${prop<string>(b, 'team')}`)
      .sort()
      .join(';');
    return `${s.teams}|${ctfActive(s)}|${parts}`;
  }

  /** Use a setup: spawn overrides for the spawn code, flags at the stands. */
  private applySetup(setup: TeamSetup | null) {
    this.setup = setup;
    this.d.specials.teamSetup = setup
      ? {
          teams: new Map(setup.spawnTeams.map(([id, t]) => [id, teamSpawnName(t)])),
          virtual: setup.virtualSpawns.map((v) => ({ team: teamSpawnName(v.team), pos: new THREE.Vector3(v.x, v.y, v.z) })),
        }
      : null;
    this.flags = setup?.ctf ? setup.stands.map((st) => ({ team: st.team, status: 'home' as FlagStatus, carrier: null, pos: new THREE.Vector3(st.x, st.y, st.z), timer: 0 })) : [];
    this.running = !!setup?.ctf && this.flags.length >= 2;
    this.standsVersion = '';
  }

  /** Play mode starts (before the spawn point is chosen). */
  private start() {
    this.wasActive = true;
    this.objectives.clear();
    this.wander.clear();
    this.ended = null;
    if (this.role === 'member') {
      if (this.lastWire) this.applyWire(this.lastWire, true);
      else this.applySetup(this.computeNow());
      return;
    }
    this.setupKey = this.keyNow();
    this.applySetup(this.computeNow());
    this.round = 0;
    this.resetRoundState();
    this.dirty = true;
  }

  private stop() {
    this.wasActive = false;
    this.showSetupMarkers(false);
    this.applySetup(null);
    if (this.role === 'host') this.onState?.(this.wire());
    this.ended = null;
    this.timeLeft = null;
    this.objectives.clear();
    this.clearDynamic();
    this.hud.classList.remove('on');
    this.banner.classList.remove('on');
  }

  private resetRoundState() {
    for (const f of this.flags) this.home(f);
    const s = activeSettings();
    this.timeLeft = this.running && s.ctf.timeLimit > 0 ? s.ctf.timeLimit * 60 : null;
    this.ended = null;
  }

  // =============================================================================== per frame

  frame(dt: number) {
    const active = this.d.play.active;
    if (active !== this.wasActive) {
      if (active) this.start();
      else this.stop();
    }
    if (active && !this.d.play.frozen) this.step(dt);
    this.t += dt;
    this.draw();
  }

  /** One simulation step (tests call it in lockstep with the NPCs). */
  step(dt: number) {
    if (!this.d.play.active) return;
    this.clock += dt;
    if (this.role === 'member') {
      // timers run on between the host's messages
      for (const f of this.flags) if (f.status === 'dropped') f.timer = Math.max(0, f.timer - dt);
      if (this.ended) this.ended.left = Math.max(0, this.ended.left - dt);
      if (this.timeLeft !== null && !this.ended) this.timeLeft = Math.max(0, this.timeLeft - dt);
      return;
    }
    this.checkAcc += dt;
    if (this.checkAcc >= 0.5) {
      this.checkAcc = 0;
      const k = this.keyNow();
      if (k !== this.setupKey) {
        // teams, CTF or the level's spawns / stands changed in play: a fresh setup, flags home
        this.setupKey = k;
        this.applySetup(this.computeNow());
        this.resetRoundState();
        this.dirty = true;
      }
    }
    if (this.running) this.rules(dt);
    this.sendAcc += dt;
    if (this.dirty && this.sendAcc >= 0.1) {
      this.sendAcc = 0;
      this.dirty = false;
      this.onState?.(this.wire());
    }
  }

  private rules(dt: number) {
    const s = activeSettings();
    if (this.ended) {
      this.ended.left -= dt;
      this.secTick(dt);
      if (this.ended.left <= 0) this.newRound();
      return;
    }
    if (this.timeLeft !== null) {
      this.timeLeft -= dt;
      this.secTick(dt);
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        const caps = scores.teamCaptures.slice(0, s.teams);
        const best = Math.max(...caps);
        const winners = caps.map((c, i) => (c === best ? i : -1)).filter((i) => i >= 0);
        this.endRound(winners.length === 1 ? winners[0] : -1);
        return;
      }
    }
    const figs = this.d.figures();
    const byKey = new Map(figs.map((f) => [f.key, f]));
    for (const f of this.flags) {
      if (f.status === 'carried') {
        const c = byKey.get(f.carrier!);
        if (!c || !c.alive || c.team === null) this.drop(f, c?.name ?? null, c?.team ?? null);
        else f.pos.copy(c.pos);
      } else if (f.status === 'dropped') {
        f.timer -= dt;
        if (f.timer <= 0) this.goHome(f, null, null);
      }
    }
    for (const fig of figs) {
      if (!fig.alive || fig.team === null || fig.team >= s.teams) continue;
      let carrying = this.flags.find((f) => f.carrier === fig.key) ?? null;
      for (const f of this.flags) {
        if (f.status === 'carried') continue;
        if (!this.near(fig.pos, f.pos)) continue;
        if (f.team === fig.team) {
          if (f.status === 'dropped') this.goHome(f, fig.name, fig.team, fig.key);
        } else if (!carrying) {
          this.take(f, fig);
          carrying = f;
        }
      }
      if (carrying && carrying.status === 'carried') {
        const mine = this.flagOf(fig.team);
        const stand = this.standPos(fig.team);
        if (stand && this.near(fig.pos, stand) && (!s.ctf.ownFlagHome || mine?.status === 'home')) this.capture(fig, carrying);
      }
      if (this.ended) return;
    }
    this.objAcc += dt;
    if (this.objAcc >= OBJ_EVERY) {
      this.objAcc = 0;
      this.planBots(figs, byKey);
    }
  }

  private secTick(dt: number) {
    this.secAcc += dt;
    if (this.secAcc >= 1) {
      this.secAcc = 0;
      this.dirty = true;
    }
  }

  private near(p: THREE.Vector3, at: THREE.Vector3): boolean {
    return Math.hypot(p.x - at.x, p.z - at.z) <= TOUCH_R && p.y >= at.y - 4.5 && p.y <= at.y + 2.5;
  }

  flagOf(team: number): Flag | undefined {
    return this.flags.find((f) => f.team === team);
  }

  /** Where a team's flag lives (its stand top), or null. */
  standPos(team: number): THREE.Vector3 | null {
    const st = this.setup?.stands.find((x) => x.team === team);
    return st ? new THREE.Vector3(st.x, st.y, st.z) : null;
  }

  private home(f: Flag) {
    f.status = 'home';
    f.carrier = null;
    f.timer = 0;
    const p = this.standPos(f.team);
    if (p) f.pos.copy(p);
  }

  private take(f: Flag, fig: CtfFigure) {
    f.status = 'carried';
    f.carrier = fig.key;
    f.pos.copy(fig.pos);
    this.emit({ k: 'take', team: f.team, who: fig.name, wt: fig.team });
  }

  private drop(f: Flag, who: string | null, wt: number | null) {
    const p = f.pos.clone();
    const w = this.d.world;
    const top = w.groundHeight(Math.floor(p.x), Math.floor(p.z), Math.floor(p.x), Math.floor(p.z), Math.ceil((p.y + 1) / PLATE_HEIGHT));
    const under = w.brickAtPoint(p.x, top - 0.1, p.z);
    f.carrier = null;
    // over the void, deep down or in lava: straight home
    if (p.y < -40 || !under || under.kind === 'lava' || p.y - top > 40) {
      this.emit({ k: 'drop', team: f.team, who, wt });
      this.goHome(f, null, null);
      return;
    }
    f.status = 'dropped';
    f.pos.set(p.x, top, p.z);
    f.timer = activeSettings().ctf.returnTime;
    this.emit({ k: 'drop', team: f.team, who, wt });
  }

  private goHome(f: Flag, who: string | null, wt: number | null, key?: string) {
    this.home(f);
    if (key) scores.flagReturn(key);
    this.emit({ k: 'return', team: f.team, who, wt });
  }

  private capture(fig: CtfFigure, f: Flag) {
    this.home(f);
    scores.capture(fig.key, fig.team!);
    this.emit({ k: 'capture', team: f.team, who: fig.name, wt: fig.team });
    if (scores.teamCaptures[fig.team!] >= activeSettings().ctf.captureLimit) this.endRound(fig.team!);
  }

  private endRound(winner: number) {
    this.ended = { winner, left: INTERMISSION };
    for (const f of this.flags) this.home(f);
    this.emit({ k: 'win', team: winner, who: null, wt: null });
  }

  private newRound() {
    this.round++;
    scores.reset();
    this.resetRoundState();
    this.d.restartLocal();
    this.d.restartNpcs();
    this.emit({ k: 'round', team: -1, who: null, wt: null });
  }

  private emit(e: CtfEvent) {
    this.dirty = true;
    this.note(e);
    this.onEvent?.(e);
  }

  /** Feed line and sound for an event (here, and on members from the host's message). */
  private note(e: CtfEvent) {
    this.events.push(e);
    if (this.events.length > 100) this.events.shift();
    const s = activeSettings();
    const col = (t: number | null) => (t !== null && t >= 0 ? this.flagColor(t) : '#ffffff');
    const team = (t: number) => ({ text: `${TEAM_NAMES[t] ?? 'Team ' + (t + 1)} flag`, color: col(t) });
    const who = e.who ? [{ text: e.who, color: e.wt !== null && e.wt >= 0 ? s.teamColors[e.wt] : '#ffffff' }] : [];
    const at = this.standPos(e.team) ?? undefined;
    switch (e.k) {
      case 'take':
        announce([...who, { text: ' took the ' }, team(e.team)]);
        sound('ctf/take');
        break;
      case 'drop':
        announce([...who, { text: ' dropped the ' }, team(e.team)]);
        sound('ctf/drop');
        break;
      case 'return':
        if (e.who) announce([...who, { text: ' returned the ' }, team(e.team)]);
        else announce([{ text: 'The ' }, team(e.team), { text: ' went home' }]);
        sound('ctf/return', at ? { at, volume: 1 } : {});
        break;
      case 'capture':
        announce([...who, { text: ' captured the ' }, team(e.team), { text: '!' }]);
        sound('ctf/capture');
        break;
      case 'win':
        announce(e.team >= 0 ? [{ text: `${TEAM_NAMES[e.team]} team`, color: s.teamColors[e.team] }, { text: ' wins the round!' }] : [{ text: 'The round is a draw' }]);
        sound('ctf/win');
        break;
      case 'round':
        announce([{ text: 'A new round begins' }]);
        break;
    }
  }

  // =============================================================================== bots

  /** Where a bot should go now (npcs.objective), from the last plan. */
  objectiveFor(npcId: number): { pos: THREE.Vector3; urgent: boolean; fight?: number } | null {
    if (!this.running || this.ended || this.role === 'member') return null;
    return this.objectives.get(npcId) ?? null;
  }

  /**
   * Plan every bot's objective (a few times a second): carriers run home; the two nearest bots of
   * a team whose flag lies dropped go to return it; while an enemy carries their flag the others
   * hunt the carrier (one guard stays home with three or more bots); otherwise every third bot of a team defends its stand and the rest go for the nearest enemy
   * flag they can take (or follow a teammate who carries one). Attackers and escorts only stop to
   * fight enemies within a few studs; defenders and chasers fight anyone near.
   */
  private planBots(figs: CtfFigure[], byKey: Map<string, CtfFigure>) {
    this.objectives.clear();
    const bots = figs.filter((f) => f.npc?.bot && f.alive && f.team !== null).sort((a, b) => a.npc!.id - b.npc!.id);
    const byTeam = new Map<number, CtfFigure[]>();
    for (const b of bots) {
      const l = byTeam.get(b.team!) ?? [];
      l.push(b);
      byTeam.set(b.team!, l);
    }
    for (const [team, list] of byTeam) {
      const mine = this.flagOf(team);
      const stand = this.standPos(team);
      const returners = mine?.status === 'dropped' ? list.slice().sort((a, b) => a.pos.distanceTo(mine.pos) - b.pos.distanceTo(mine.pos)).slice(0, 2) : [];
      list.forEach((b, i) => {
        const id = b.npc!.id;
        const carrying = this.flags.find((f) => f.carrier === b.key);
        if (carrying) {
          if (stand) this.objectives.set(id, { pos: stand, urgent: true });
          return;
        }
        if (returners.includes(b) && mine) {
          this.objectives.set(id, { pos: mine.pos.clone(), urgent: true });
          return;
        }
        if (mine?.status === 'carried') {
          // our flag is on the move: everyone but one guard (when there are three or more) hunts the carrier
          const c = byKey.get(mine.carrier!);
          if (c && (list.length < 3 || i % 3 !== 2 || c.pos.distanceTo(b.pos) < 60)) {
            this.objectives.set(id, { pos: c.pos.clone(), urgent: false, fight: 30 });
            return;
          }
        }
        const defend = i % 3 === 2;
        if (!defend) {
          let best: THREE.Vector3 | null = null;
          let bestD = Infinity;
          for (const f of this.flags) {
            if (f.team === team || f.status === 'carried') continue;
            const dd = f.pos.distanceTo(b.pos);
            if (dd < bestD) {
              bestD = dd;
              best = f.pos;
            }
          }
          if (!best) {
            // every enemy flag is on the move: escort a teammate who carries one
            const mateCarrier = this.flags.map((f) => (f.carrier ? byKey.get(f.carrier) : undefined)).find((c) => c && c.team === team && c !== b);
            if (mateCarrier) best = mateCarrier.pos;
          }
          if (best) {
            this.objectives.set(id, { pos: best.clone(), urgent: false, fight: 7 });
            return;
          }
        }
        if (stand) {
          // guard the stand: wander a little round it
          let w = this.wander.get(id);
          if (!w || this.clock > w.until) {
            const a = ((id * 2.39 + this.clock * 0.7) % (Math.PI * 2)) || 0;
            const r = 3 + ((id * 1.7 + this.clock) % 5);
            w = { pos: new THREE.Vector3(stand.x + Math.cos(a) * r, stand.y, stand.z + Math.sin(a) * r), until: this.clock + 4 };
            this.wander.set(id, w);
          }
          this.objectives.set(id, { pos: w.pos, urgent: false, fight: 30 });
        }
      });
    }
  }

  // =============================================================================== online

  wire(): CtfWire {
    return {
      r: this.round,
      f: this.flags.map((f) => [f.team, STATUS.indexOf(f.status), f.carrier, round2(f.pos.x), round2(f.pos.y), round2(f.pos.z), Math.round(f.timer * 10) / 10]),
      e: this.ended ? [this.ended.winner, Math.round(this.ended.left * 10) / 10] : null,
      tl: this.timeLeft === null ? null : Math.round(this.timeLeft * 10) / 10,
      s: this.setup,
      on: this.running,
    };
  }

  /** Member: the host's state. */
  applyWire(w: CtfWire, starting = false) {
    this.lastWire = w;
    if (this.role !== 'member' || (!this.d.play.active && !starting)) return;
    if (JSON.stringify(w.s) !== JSON.stringify(this.setup)) this.applySetup(w.s);
    this.running = w.on && this.flags.length >= 2;
    for (const [team, st, carrier, x, y, z, timer] of w.f ?? []) {
      const f = this.flagOf(team);
      if (!f) continue;
      f.status = STATUS[st] ?? 'home';
      f.carrier = carrier;
      f.pos.set(x, y, z);
      f.timer = timer;
    }
    const newRound = w.r !== this.round;
    this.round = w.r;
    this.ended = w.e ? { winner: w.e[0], left: w.e[1] } : null;
    this.timeLeft = w.tl;
    if (newRound && !starting) this.d.restartLocal();
  }

  /** Member: an event from the host (feed line and sound). */
  applyEvent(e: CtfEvent) {
    if (this.role === 'member') this.note(e);
  }

  // =============================================================================== editor

  /**
   * Edit > Apply Team Setup to Level: what the auto setup would add for the level's settings,
   * made into bricks (flag stands and spawns), and neutral spawns given their teams. One undo step.
   */
  applyToLevel(session: EditSession): string {
    const s = activeSettings();
    if (s.teams < 2) return 'Turn teams on first (Edit > Level Settings > Teams).';
    const setup = computeSetup(this.d.world, s.teams, ctfActive(s));
    const { add, retag } = setupBricks(setup);
    const w = this.d.world;
    const fits = add.filter((b) => w.fits(brickBox(b)));
    const updates: [number, (b: ReturnType<typeof cloneBrickData>) => void][] = retag.map(([id, team]) => [id, (b) => (b.props = { ...(b.props ?? {}), team })]);
    if (!fits.length && !updates.length) return 'Nothing to add: every team has its spawns' + (ctfActive(s) ? ' and flag stand.' : '.');
    session.batch(fits, updates);
    const stands = fits.filter((b) => b.kind === 'flagstand').length;
    const spawns = fits.filter((b) => b.kind === 'spawn').length;
    return `Team setup applied: ${stands} flag stand${stands === 1 ? '' : 's'}, ${spawns} spawn${spawns === 1 ? '' : 's'} added, ${updates.length} spawn${updates.length === 1 ? '' : 's'} given a team.`;
  }

  // =============================================================================== drawing

  /** The colour of a team's flag (its stand's flag colour, else the team colour). */
  flagColor(team: number): string {
    const st = this.setup?.stands.find((x) => x.team === team);
    const c = st?.color ?? 'team';
    return c !== 'team' && /^#[0-9a-f]{6}$/i.test(c) ? c : activeSettings().teamColors[team] ?? '#808080';
  }

  private brickFlagColor(team: number, color: string): string {
    return color !== 'team' && /^#[0-9a-f]{6}$/i.test(color) ? color : activeSettings().teamColors[team] ?? '#808080';
  }

  private clearDynamic() {
    for (const c of this.carried.values()) {
      c.flag.dispose();
      c.marker.removeFromParent();
    }
    this.carried.clear();
    for (const c of this.dropped.values()) {
      c.flag.dispose();
      c.marker.removeFromParent();
    }
    this.dropped.clear();
  }

  /** Stands to draw now: every stand brick, plus the virtual stands in play. */
  private syncStands() {
    const w = this.d.world;
    const s = activeSettings();
    const active = this.d.play.active;
    const want = new Map<string, { team: number; pos: THREE.Vector3; color: string; brickId: number | null }>();
    for (const b of w.specials.values()) {
      if (b.kind !== 'flagstand') continue;
      const team = Math.max(0, FLAG_TEAMS.indexOf(prop<string>(b, 'team') as never));
      want.set(`b${b.id}`, { team, pos: standTop(b), color: this.brickFlagColor(team, String(prop<string>(b, 'flagColor'))), brickId: b.id });
    }
    if (active && this.setup)
      for (const st of this.setup.stands)
        if (st.brickId === null) want.set(`v${st.team}`, { team: st.team, pos: new THREE.Vector3(st.x, st.y, st.z), color: this.brickFlagColor(st.team, st.color), brickId: null });
    const sig = JSON.stringify([...want].map(([k, v]) => [k, v.team, v.pos.toArray(), v.color])) + s.teamColors.join();
    if (sig === this.standsVersion) return;
    this.standsVersion = sig;
    for (const [k, v] of this.stands) {
      const nw = want.get(k);
      if (nw && v.key === JSON.stringify([nw.team, nw.pos.toArray(), nw.color])) continue;
      v.collar.removeFromParent();
      v.collar.geometry.dispose();
      v.flag.dispose();
      this.stands.delete(k);
    }
    for (const [k, v] of want) {
      if (this.stands.has(k)) continue;
      const collar = standCollar(this.d.mat, s.teamColors[v.team] ?? '#808080', v.brickId === null);
      collar.position.copy(v.pos);
      const flag = new FlagModel(this.d.mat, v.color, v.team * 1.3 + (v.brickId ?? 0) * 0.17);
      flag.root.position.copy(v.pos).add(new THREE.Vector3(0, 0.2, 0));
      this.group.add(collar, flag.root);
      this.stands.set(k, { key: JSON.stringify([v.team, v.pos.toArray(), v.color]), collar, flag, team: v.team, brickId: v.brickId, pos: v.pos });
    }
  }

  private syncPads() {
    const s = activeSettings();
    const list = this.d.play.active ? this.setup?.virtualSpawns ?? [] : [];
    const key = JSON.stringify(list) + s.teamColors.join();
    if (key === this.padsKey) return;
    this.padsKey = key;
    for (const m of this.pads) {
      m.removeFromParent();
      (m.material as THREE.Material).dispose();
    }
    this.pads = list.map((v) => {
      const m = new THREE.Mesh(padGeo(), new THREE.MeshBasicMaterial({ color: new THREE.Color(s.teamColors[v.team] ?? '#808080'), transparent: true, opacity: 0.55, depthWrite: false }));
      m.position.set(v.x, v.y + 0.03, v.z);
      m.renderOrder = 2;
      this.group.add(m);
      return m;
    });
  }

  /**
   * Review images only (tests): tall team-coloured beacons on the stands and markers on every spawn
   * place, so a picture from high above shows the setup. Not part of the game.
   */
  showSetupMarkers(on: boolean) {
    for (const m of this.reviewMarks) m.removeFromParent();
    this.reviewMarks = [];
    if (!on || !this.setup) return;
    const s = activeSettings();
    const col = (t: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(s.teamColors[t] ?? '#808080'), depthTest: false, transparent: true, opacity: 0.85 });
    for (const st of this.setup.stands) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 1, 8), col(st.team));
      m.position.set(st.x, st.y + 30, st.z);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(5.5, 0.9, 4, 16).rotateX(Math.PI / 2), col(st.team));
      ring.position.copy(m.position);
      this.reviewMarks.push(m, ring);
    }
    const spots: { team: number; x: number; y: number; z: number }[] = [...this.setup.virtualSpawns];
    for (const b of this.d.world.specials.values()) {
      if (b.kind !== 'spawn') continue;
      const t = ['red', 'blue', 'green', 'yellow'].indexOf(this.d.specials.spawnTeamOf(b));
      if (t >= 0 && t < this.setup.teams) spots.push({ team: t, x: b.x + 3, y: (b.y + 3) * PLATE_HEIGHT, z: b.z + 3 });
    }
    for (const p of spots) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1, 2.4), col(p.team));
      m.position.set(p.x, p.y + 30, p.z);
      this.reviewMarks.push(m);
    }
    for (const m of this.reviewMarks) {
      m.renderOrder = 1000;
      this.group.add(m);
    }
  }

  private draw() {
    this.syncStands();
    this.syncPads();
    const active = this.d.play.active;
    const t = this.t;
    // flags at their stands: always in edit mode; in play only the team's live stand with its flag at home
    for (const st of this.stands.values()) {
      let show = !active;
      if (active && this.running) {
        const live = this.setup?.stands.find((x) => x.team === st.team);
        const isLive = !!live && live.brickId === st.brickId;
        show = isLive && this.flagOf(st.team)?.status === 'home';
      }
      st.flag.root.visible = show;
      if (show) st.flag.update(t);
    }
    if (!active || !this.running) {
      if (this.carried.size || this.dropped.size) this.clearDynamic();
      this.drawHud();
      return;
    }
    const figs = this.d.figures();
    const byKey = new Map(figs.map((f) => [f.key, f]));
    for (const f of this.flags) {
      // carried: on the carrier's back, a marker over its head
      let c = this.carried.get(f.team);
      const fig = f.status === 'carried' && f.carrier ? byKey.get(f.carrier) : undefined;
      if (fig && fig.body) {
        if (!c) {
          c = { flag: new FlagModel(this.d.mat, this.flagColor(f.team), f.team), marker: markerMesh(this.flagColor(f.team)), body: null };
          c.flag.root.scale.setScalar(0.48);
          c.flag.root.position.set(0, HIPS_TOP - 0.3, -0.72);
          c.flag.root.rotation.set(-0.22, Math.PI, 0);
          this.group.add(c.marker);
          this.carried.set(f.team, c);
        }
        if (c.body !== fig.body) {
          fig.body.add(c.flag.root);
          c.body = fig.body;
        }
        c.flag.setColor(this.flagColor(f.team));
        const hide = fig.local && this.d.firstPerson();
        c.flag.root.visible = !hide;
        c.marker.visible = !hide && fig.alive;
        c.marker.position.set(fig.pos.x, fig.pos.y + 7.6 + Math.sin(t * 3) * 0.2, fig.pos.z);
        c.marker.rotation.y = t * 2;
        c.flag.update(t * 1.6);
      } else if (c) {
        c.flag.dispose();
        c.marker.removeFromParent();
        this.carried.delete(f.team);
      }
      // dropped: lying (leaning) where it fell, a marker over it
      let dr = this.dropped.get(f.team);
      if (f.status === 'dropped') {
        if (!dr) {
          dr = { flag: new FlagModel(this.d.mat, this.flagColor(f.team), f.team * 2.1), marker: markerMesh(this.flagColor(f.team)) };
          dr.flag.root.scale.setScalar(0.7);
          dr.flag.root.rotation.set(0.35, f.team * 1.1, 0.25);
          this.group.add(dr.flag.root, dr.marker);
          this.dropped.set(f.team, dr);
        }
        dr.flag.root.position.copy(f.pos);
        dr.marker.position.set(f.pos.x, f.pos.y + 7.4 + Math.sin(t * 3) * 0.2, f.pos.z);
        dr.marker.rotation.y = t * 2;
        dr.flag.update(t);
      } else if (dr) {
        dr.flag.dispose();
        dr.marker.removeFromParent();
        this.dropped.delete(f.team);
      }
    }
    this.drawHud();
  }

  private drawHud() {
    const on = this.d.play.active && this.running;
    const s = activeSettings();
    const parts: string[] = [];
    if (on) {
      for (let tm = 0; tm < s.teams; tm++) {
        const f = this.flagOf(tm);
        const st = !f ? 'no flag' : f.status === 'home' ? 'home' : f.status === 'carried' ? 'taken' : `dropped ${Math.ceil(f.timer)}s`;
        parts.push(`${tm}|${scores.teamCaptures[tm]}|${st}`);
      }
    }
    const time = on && this.timeLeft !== null ? Math.ceil(this.timeLeft) : -1;
    const end = on && this.ended ? `${this.ended.winner}|${Math.ceil(this.ended.left)}` : '';
    const sig = `${on}|${parts.join(';')}|${time}|${end}|${s.teamColors.join()}|${s.ctf.captureLimit}`;
    if (sig === this.hudSig) return;
    this.hudSig = sig;
    this.hud.classList.toggle('on', on);
    this.banner.classList.toggle('on', !!end);
    if (!on) return;
    const kids: HTMLElement[] = [];
    for (const p of parts) {
      const [tm, caps, st] = p.split('|');
      const box = document.createElement('div');
      box.className = 'ctf-team';
      box.dataset.team = tm;
      box.style.borderBottomColor = s.teamColors[Number(tm)];
      const name = document.createElement('span');
      name.textContent = TEAM_NAMES[Number(tm)];
      name.style.color = s.teamColors[Number(tm)];
      const c = document.createElement('span');
      c.className = 'ctf-caps';
      c.textContent = `${caps}/${s.ctf.captureLimit}`;
      const sp = document.createElement('span');
      sp.className = 'ctf-state';
      sp.textContent = st;
      box.append(name, c, sp);
      kids.push(box);
    }
    if (time >= 0) {
      const tb = document.createElement('div');
      tb.className = 'ctf-time';
      tb.textContent = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
      kids.push(tb);
    }
    this.hud.replaceChildren(...kids);
    if (end) {
      const [w, left] = end.split('|').map(Number);
      this.banner.replaceChildren();
      const title = document.createElement('div');
      title.className = 'ctf-title';
      if (w >= 0) {
        title.textContent = `${TEAM_NAMES[w]} team wins!`;
        title.style.color = s.teamColors[w];
      } else title.textContent = 'Draw!';
      const sub = document.createElement('div');
      sub.className = 'ctf-sub';
      sub.textContent = `Next round in ${left}`;
      this.banner.append(title, sub);
    }
  }

  // =============================================================================== tests

  describe() {
    this.draw(); // the drawn state as of now (tests read it between frames)
    return {
      role: this.role,
      running: this.running,
      round: this.round,
      ended: this.ended ? { ...this.ended } : null,
      timeLeft: this.timeLeft,
      caps: scores.teamCaptures.slice(),
      flags: this.flags.map((f) => ({ team: f.team, status: f.status, carrier: f.carrier, pos: f.pos.toArray().map((v) => +v.toFixed(2)), timer: +f.timer.toFixed(2) })),
      setup: this.setup ? structuredClone(this.setup) : null,
      pads: this.pads.length,
      stands: [...this.stands.entries()].map(([k, v]) => ({ key: k, team: v.team, brickId: v.brickId, flagShown: v.flag.root.visible, pos: v.collar.position.toArray() })),
      carriedShown: [...this.carried.entries()].map(([team, c]) => ({ team, visible: c.flag.root.visible, marker: c.marker.visible })),
      droppedShown: [...this.dropped.keys()],
      events: this.events.map((e) => ({ ...e })),
      hud: this.hud.classList.contains('on') ? this.hud.textContent : null,
      banner: this.banner.classList.contains('on') ? this.banner.textContent : null,
      objectives: [...this.objectives.entries()].map(([id, o]) => ({ id, pos: o.pos.toArray().map((v) => +v.toFixed(1)), urgent: o.urgent })),
    };
  }
}
