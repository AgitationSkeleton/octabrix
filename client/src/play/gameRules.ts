/**
 * Game settings in play: works out the settings in force (the level's, or the host's, with the
 * host's privacy / max players / bots; net/settings.ts effectiveSettings) and applies them:
 * allowed items (the hotbar hides when nothing is allowed), gravity, saber acrobatics, damage mode,
 * spawn protection, the sky and time of day (cycling re-lights the scene), teams (team uniform,
 * team spawns, friendly fire, automatic assignment or the team picker) and nameplates.
 *
 * main.ts creates one, calls `apply()` when the level or settings change, `onToggle()` when play
 * mode turns on or off and `frame()` every frame. The Edit > Level Settings and Play > Host
 * Settings dialogs open from here.
 */
import { announceTeam } from '../ui/feed';
import * as THREE from 'three';
import type { Character } from '../character/character';
import type { PlayMode } from './controller';
import type { World } from '../world/world';
import type { Team } from '../world/specials';
import type { Environment } from '../render/environments';
import { DEFAULT_GRAVITY, GameSettings, RoomSettingsPayload, SettingsSource, effectiveSettings, validateSettings } from '../net/settings';
import { loadHostSettings, saveHostSettings } from './hostSettings';
import { setAllowed, setLoadout } from './hotbar';
import { Combatant, TEAM_NAMES, UNIFORM_BLACK, damageAfterRules, setActiveSettings, smallestTeam, teamRGB, teamSpawnName } from './teams';
import { environmentFor } from '../render/timeOfDay';
import { nameplates } from '../render/nameplates';
import { openSettingsDialog } from '../ui/settingsDialog';
import { openTeamPicker } from '../ui/teamPicker';
import { storedPlayerName } from '../menu/names';

export interface GameRulesDeps {
  world: World;
  play: PlayMode;
  /** Special bricks: the team whose spawn points are used. */
  specials: { team: Team };
  player: Character;
  camera: THREE.Camera;
  /** Light and sky for play mode; null = back to the View menu's sky (edit mode). */
  setEnvironment(env: Environment | null): void;
  /** The level's settings were edited (mark the level changed for autosave). */
  levelEdited(): void;
  /** The level's sky was chosen in Level Settings (show it in the editor too). */
  previewSky?(sky: string): void;
  status?(msg: string): void;
}

/** Seconds between re-lighting steps while time cycles. */
const RELIGHT_EVERY = 0.5;

/** An online room's say (netplay): its settings, our team and member id. */
export interface OnlineRules {
  /** Our room member id: our score key is 'p:<id>'. */
  id: string;
  settings(): GameSettings;
  /** Our team from the room (the server assigns and balances teams). */
  team(): number | null;
  counts(): number[];
  pickTeam(team: number): void;
}

export class GameRules {
  host: RoomSettingsPayload = loadHostSettings();
  /** The settings in force. */
  settings: GameSettings;
  /** The local player's team (0..3), or null. */
  team: number | null = null;
  /** In-game hour (play mode). */
  hour = 14;
  /** Team sizes for the picker and automatic assignment (online rooms replace this). */
  teamCounts: () => number[] = () => [0, 0, 0, 0];
  /** The local player's nameplate name (the menu's player name). */
  playerName: () => string = () => storedPlayerName() ?? 'Player';
  private startHour = 14;
  private relightClock = 0;
  private litHour = NaN;
  private envKey = '';
  private lastEnv: Environment | null = null;
  private picker: HTMLDivElement | null = null;
  /** Inside beforePlay: play is turning on, onToggle finishes the job. */
  private starting = false;
  /** Online: the room's settings and teams win over the level's and the host's stored ones. */
  online: OnlineRules | null = null;
  private pickedOnline = false;

  constructor(private d: GameRulesDeps) {
    this.settings = effectiveSettings(this.host.source, this.host.settings, d.world.settings);
    d.play.activateHooks.push(() => this.beforePlay());
    const self = this;
    nameplates.add({
      object: d.player.root,
      name: () => self.playerName(),
      kind: 'player',
      local: true, // your own name and health bar are not shown to you
      health: () => d.play.health / 100,
      visible: () => d.play.active && d.play.dead <= 0 && d.player.root.visible && !d.play.viewFirstPerson && d.player.fade > 0.5,
      color: () => (self.team !== null ? self.settings.teamColors[self.team] : null),
    });
    this.apply();
  }

  /** The local player as a combatant (for damage rules). */
  localCombatant(): Combatant {
    return this.online ? { kind: 'player', id: this.online.id, team: this.team } : { kind: 'player', team: this.team };
  }

  /** Work out the settings in force and push them to play mode. */
  apply() {
    const s = (this.settings = this.online ? this.online.settings() : effectiveSettings(this.host.source, this.host.settings, this.d.world.settings));
    setActiveSettings(s);
    const allowed = s.allowedItems;
    setAllowed((id) => allowed === null || allowed.includes(id));
    setLoadout(allowed);
    const p = this.d.play;
    p.gravityScale = s.gravity / DEFAULT_GRAVITY;
    p.acrobatics = s.saberAcrobatics;
    p.protectTime = s.spawnProtection;
    p.damageRule = (amount, from) => damageAfterRules(amount, from, this.localCombatant(), s);
    nameplates.mode = s.nameplates;
    if (p.active && !this.starting) {
      p.setSet(p.set);
      this.syncTeam();
    }
    // the level's sky and time of day show in the editor too (time only runs in play mode), so a
    // change in Level Settings or the View menu takes effect at once
    const key = JSON.stringify([s.sky, s.timeOfDay, p.active]);
    if (!this.starting && key !== this.envKey) this.startTime();
  }

  /** The game type in force (status bar session info). */
  get gameType(): string {
    return this.settings.gameType;
  }

  /** The sky in force (the View menu's Sky entries show it checked). */
  get sky(): string {
    return this.settings.sky;
  }

  // ---------------------------------------------------------------- play mode

  /** Play mode is turning on (before the spawn point is chosen). */
  private beforePlay() {
    this.starting = true;
    this.apply();
    this.starting = false;
    const s = this.settings;
    this.team = null;
    if (this.online && s.teams > 0) {
      this.team = this.online.team();
      this.announceTeam();
    } else if (s.teams > 0 && s.autoTeams) {
      this.team = smallestTeam(this.teamCounts(), s.teams);
      this.announceTeam();
    }
    this.d.specials.team = teamSpawnName(this.team);
    this.dress();
  }

  /** Called by main.ts after play mode turned on or off. */
  onToggle(on: boolean) {
    nameplates.enabled = on;
    const p = this.d.play;
    if (on) {
      this.startTime();
      const s = this.settings;
      // online the room has already put us on a team: the picker offers a change once
      if (s.teams > 0 && !s.autoTeams && (this.team === null || (this.online && !this.pickedOnline)) && !this.picker) this.openPicker();
    } else {
      this.closePicker();
      p.inputLocked = false;
      this.team = null;
      this.d.specials.team = 'neutral';
      this.d.player.setColorOverride(null);
      this.startTime(); // back to the level's sky at its starting hour
    }
  }

  frame(dt: number) {
    const p = this.d.play;
    if (p.active) {
      const t = this.settings.timeOfDay;
      if (t.mode === 'cycle') {
        this.hour = (this.hour + (dt * 24) / (t.minutesPerDay * 60)) % 24;
        this.relightClock += dt;
        if (this.relightClock >= RELIGHT_EVERY && Math.abs(this.hour - this.litHour) >= 0.01) this.relight();
      }
    }
    nameplates.update(this.d.camera);
  }

  /** Level scripts: the hour now (NaN: back to the level's own). */
  scriptHour(h: number) {
    if (Number.isNaN(h)) return this.startTime();
    this.hour = ((h % 24) + 24) % 24;
    this.relight();
  }

  /** Start the day at the settings' hour and light the scene for it. */
  private startTime() {
    const s = this.settings;
    this.envKey = JSON.stringify([s.sky, s.timeOfDay, this.d.play.active]);
    this.hour = this.startHour = s.timeOfDay.hour;
    this.relight();
  }

  private relight() {
    const s = this.settings;
    this.lastEnv = environmentFor(s.sky, this.hour, s.timeOfDay.mode === 'cycle', this.startHour);
    this.litHour = this.hour;
    this.relightClock = 0;
    this.d.setEnvironment(this.lastEnv);
  }

  // ---------------------------------------------------------------- teams

  /** Keep the team valid after a settings change in play. */
  private syncTeam() {
    const s = this.settings;
    if (this.online) {
      const t = s.teams > 0 ? this.online.team() : null;
      if (t !== this.team) this.setTeam(t);
      if (s.teams === 0) this.closePicker();
      this.dress();
      return;
    }
    if (s.teams === 0) {
      if (this.team !== null) this.setTeam(null);
      this.closePicker();
      this.d.play.inputLocked = false;
    } else if (this.team === null || this.team >= s.teams) {
      if (s.autoTeams) this.setTeam(smallestTeam(this.teamCounts(), s.teams));
      else if (!this.picker) this.openPicker();
    }
    this.dress();
  }

  /** Join a team (null = none): uniform, spawn points, and a fresh spawn in play. */
  setTeam(team: number | null) {
    const changed = team !== this.team;
    this.team = team;
    if (changed) this.announceTeam();
    this.d.specials.team = teamSpawnName(team);
    this.dress();
    if (this.d.play.active) this.d.play.placeAtSpawn();
  }

  /** Feed line: "<name> joined team <Team>" (upper-left of the game view). */
  private announceTeam() {
    const t = this.team;
    if (t === null || this.settings.teams === 0) return;
    announceTeam(this.playerName(), teamRGB(t, this.settings), TEAM_NAMES[t] ?? `Team ${t + 1}`, this.settings.teamColors[t]);
  }

  /** Team uniform: team colour torso and weapon colour, black arms, legs and hips; the saved outfit is untouched. */
  private dress() {
    const t = this.team;
    if (t === null || this.settings.teams === 0) {
      this.d.player.setColorOverride(null);
      return;
    }
    const c = teamRGB(t, this.settings);
    const k = UNIFORM_BLACK;
    this.d.player.setColorOverride({ torso: c, hips: k, leftArm: k, rightArm: k, leftLeg: k, rightLeg: k, weapon: c }); // blades and shots in team colour too
  }

  openPicker() {
    const s = this.settings;
    if (!this.d.play.active || s.teams === 0) return;
    this.d.play.inputLocked = true;
    this.picker = openTeamPicker(s.teamColors.slice(0, s.teams), this.online ? this.online.counts() : this.teamCounts(), (i) => {
      this.picker = null;
      this.d.play.inputLocked = false;
      if (this.online) {
        this.pickedOnline = true;
        this.online.pickTeam(i); // the room confirms (syncTeam follows its answer)
      }
      this.setTeam(i);
    });

  }

  private closePicker() {
    this.picker?.remove();
    this.picker = null;
  }

  // ---------------------------------------------------------------- settings and dialogs

  /** Change the level's settings (validated; missing fields keep their values). */
  setLevel(partial: unknown) {
    this.d.world.settings = validateSettings(partial, this.d.world.settings);
    this.d.levelEdited();
    this.apply();
  }

  /** Change the host's settings and/or source, and remember them. */
  setHost(partial: unknown, source?: SettingsSource) {
    this.host = { source: source ?? this.host.source, settings: validateSettings(partial, this.host.settings) };
    saveHostSettings(this.host);
    this.onHostSettings?.(this.host);
    this.apply();
  }

  /** Online host: the host's settings changed (the room is told; its answer brings the settings in force). */
  onHostSettings: ((p: RoomSettingsPayload) => void) | null = null;
  /** Online host: the level's settings changed. */
  onLevelSettings: ((s: GameSettings) => void) | null = null;

  /** The one-click "level's settings / my settings" switch. */
  toggleSource() {
    this.setHost({}, this.host.source === 'level' ? 'host' : 'level');
    this.d.status?.(this.host.source === 'level' ? "Using the level's settings." : 'Using your host settings.');
  }

  openLevelDialog() {
    return openSettingsDialog({
      title: 'Level Settings',
      mode: 'level',
      level: this.d.world.settings,
      note: 'Saved with the level. A host may use their own settings instead.',
      onSave: ({ settings }) => {
        this.d.world.settings = settings;
        this.d.levelEdited();
        this.onLevelSettings?.(settings);
        this.apply(); // sky, time of day and the rest take effect immediately
      },

    });
  }

  openHostDialog() {
    return openSettingsDialog({
      title: 'Host Settings',
      mode: 'host',
      level: this.d.world.settings,
      host: this.host,
      note: "As the host you follow the level's settings, or use your own. (Kept in this browser until online rooms carry them.)",
      onSave: ({ settings, source }) => this.setHost(settings, source),
    });
  }

  // ---------------------------------------------------------------- test hooks

  hooks() {
    return {
      gameRules: this,
      settings: {
        level: () => structuredClone(this.d.world.settings),
        host: () => structuredClone(this.host),
        effective: () => structuredClone(this.settings),
        setLevel: (p: unknown) => this.setLevel(p),
        setHost: (p: unknown, source?: SettingsSource) => this.setHost(p, source),
        toggleSource: () => this.toggleSource(),
        openLevelDialog: () => !!this.openLevelDialog(),
        openHostDialog: () => !!this.openHostDialog(),
        team: () => this.team,
        setTeam: (t: number | null) => this.setTeam(t),
        hour: () => this.hour,
        /** Advance the in-game clock as if `seconds` passed (and re-light now). */
        passTime: (seconds: number) => {
          const t = this.settings.timeOfDay;
          if (t.mode === 'cycle') this.hour = (this.hour + (seconds * 24) / (t.minutesPerDay * 60)) % 24;
          this.relight();
          return this.hour;
        },
        env: () => {
          const e = this.lastEnv;
          return e ? { id: e.id, elevation: e.elevation, azimuth: e.azimuth, zenith: e.sky.zenith.toArray(), sun: e.sun.toArray() } : null;
        },
        nameplates: () => nameplates.describe(),
        pickerOpen: () => !!document.querySelector('.team-picker'),
      },
    };
  }
}
