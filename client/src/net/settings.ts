/**
 * Game settings for a room or a level, as a validated schema shared by the game and the server
 * (the server bundles this file). `validateSettings` never throws: unknown keys are dropped,
 * numbers clamped, unknown enum values replaced by the default, so whatever arrives becomes a
 * complete, safe GameSettings.
 *
 * A level carries its own settings. A host follows them by default (`source: 'level'`), or picks
 * "my settings" (`source: 'host'`). Room-level keys (HOST_ONLY_KEYS: privacy, max players, bots)
 * always come from the host, whichever source is chosen.
 */

/** The procedural skies (render/environments.ts). */
export const PROCEDURAL_SKIES = ['day', 'morning', 'sunset', 'night', 'overcast', 'space'] as const;
/**
 * Cube-map skies (client/public/skies, rendered by tools/skygen; render/cubeSkies.ts). Keep in step
 * with public/skies/index.json (scripts/skytest.mjs checks). An unknown sky id in a level falls back
 * to the default.
 */
export const CUBE_SKIES = [
  'bryce-noon', 'bryce-golden', 'bryce-sunset', 'bryce-dusk', 'bryce-night', 'bryce-overcast', 'bryce-alien', 'bryce-checker',
  'wire-ice', 'wire-police', 'wire-classic', 'wire-phosphor',
  'grad-town', 'grad-harbour', 'grad-castle', 'grad-forest', 'grad-dawn', 'grad-night',
] as const;
export const SKIES = [...PROCEDURAL_SKIES, ...CUBE_SKIES] as const;
/**
 * Game types: build, combat with all weapons ('combat'), swords only ('swordfight'), rockets only
 * ('rocket-arena'), hangout, obstacle course, none (custom). 'no-items' is kept for older data.
 */
export const GAME_TYPES = ['build', 'combat', 'swordfight', 'rocket-arena', 'no-items', 'hangout', 'obstacle', 'none'] as const;
/** 'normal' = all damage (PvP and PvE), 'pvp-off' = players cannot hurt each other, 'none' = invincible. */
export const DAMAGE_MODES = ['normal', 'high', 'one-hit', 'none', 'pvp-off'] as const;
export const PRIVACY = ['public', 'password', 'invite'] as const;
export const NAMEPLATES = ['all', 'players', 'npcs', 'none'] as const;
export const TEAM_COUNTS = [0, 2, 3, 4] as const;
export const TIME_MODES = ['static', 'cycle'] as const;
export const SETTINGS_SOURCES = ['level', 'host'] as const;

export type SkyId = (typeof SKIES)[number];
export type GameType = (typeof GAME_TYPES)[number];
export type DamageMode = (typeof DAMAGE_MODES)[number];
export type Privacy = (typeof PRIVACY)[number];
export type NameplateMode = (typeof NAMEPLATES)[number];
export type TeamCount = (typeof TEAM_COUNTS)[number];
export type SettingsSource = (typeof SETTINGS_SOURCES)[number];

export const MAX_PLAYERS_LIMIT = 16;
export const MAX_ITEMS = 64;
export const DEFAULT_GRAVITY = 196.2;
export const DEFAULT_TEAM_COLORS = ['#c4281c', '#0d69ac', '#287f47', '#f5cd30'];

export interface TimeOfDay {
  mode: (typeof TIME_MODES)[number];
  /** Hour of the day, 0..24 (static), or the starting hour (cycle). */
  hour: number;
  /** Cycle speed: real minutes per in-game day, 1..120. */
  minutesPerDay: number;
}

export interface BotSettings {
  enabled: boolean;
  /** Bots fill the room up to this many players in all. */
  quota: number;
}

/**
 * Capture the Flag, a variant of the team mode (needs teams on: 2, 3 or 4). Carry an enemy flag
 * (touch it at its stand or where it was dropped) to your own flag stand to capture it.
 */
export interface CtfSettings {
  /** Capture the Flag instead of team deathmatch (only with teams on). */
  enabled: boolean;
  /** Classic rule: a capture only counts while your own flag is at home. */
  ownFlagHome: boolean;
  /** Seconds before a dropped flag goes home by itself (5..120). */
  returnTime: number;
  /** Captures that win the round (1..20). */
  captureLimit: number;
  /** Round time limit in minutes, 0 = none (0..60). */
  timeLimit: number;
}

export const DEFAULT_CTF: Readonly<CtfSettings> = Object.freeze({ enabled: false, ownFlagHome: true, returnTime: 30, captureLimit: 3, timeLimit: 0 });

export interface GameSettings {
  sky: SkyId;
  timeOfDay: TimeOfDay;
  /** Item ids play mode allows (building tools and weapons); null = everything. Empty hides the hotbar. */
  allowedItems: string[] | null;
  /** Studs per second squared. */
  gravity: number;
  gameType: GameType;
  saberAcrobatics: boolean;
  damageMode: DamageMode;
  maxPlayers: number;
  privacy: Privacy;
  teams: TeamCount;
  teamColors: string[];
  friendlyFire: boolean;
  /** true: the server balances teams; false: players pick with the team picker. */
  autoTeams: boolean;
  bots: BotSettings;
  /** Seconds of protection after a spawn, 0..10. */
  spawnProtection: number;
  /** Seconds before blasted bricks come back, 0 = they stay gone until play ends (0..120). */
  brickRegen: number;
  /** Passive healing of players (and NPCs set to heal like players), health per second; 0 = off (0..20). */
  healthRegen: number;
  nameplates: NameplateMode;
  /** Capture the Flag (with teams on); off = team deathmatch. */
  ctf: CtfSettings;
}

/** Keys the host always decides, even when following the level's settings. */
export const HOST_ONLY_KEYS = ['privacy', 'maxPlayers', 'bots'] as const satisfies readonly (keyof GameSettings)[];

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
  sky: 'day',
  timeOfDay: { mode: 'static', hour: 14, minutesPerDay: 20 }, // 14:00 = the 'day' sky's sun
  allowedItems: null,
  gravity: DEFAULT_GRAVITY,
  gameType: 'build',
  saberAcrobatics: true,
  damageMode: 'normal',
  maxPlayers: 8,
  privacy: 'public',
  teams: 0,
  teamColors: DEFAULT_TEAM_COLORS.slice(),
  friendlyFire: false,
  autoTeams: true,
  bots: { enabled: false, quota: 0 },
  spawnProtection: 3,
  brickRegen: 8,
  healthRegen: 1,
  nameplates: 'all',
  ctf: { ...DEFAULT_CTF },
} satisfies GameSettings);

/** What a room carries: where its settings come from, and the settings in force. */
export interface RoomSettingsPayload {
  source: SettingsSource;
  settings: GameSettings;
}

const ITEM_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const COLOR = /^#[0-9a-f]{6}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
function pick<T extends readonly (string | number)[]>(list: T, v: unknown, fallback: T[number]): T[number] {
  return (list as readonly unknown[]).includes(v) ? (v as T[number]) : fallback;
}
function num(v: unknown, lo: number, hi: number, fallback: number, step = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  const c = Math.min(hi, Math.max(lo, n));
  // (toFixed: no 196.20000000000002 from stepping an already-stepped value)
  return step ? Number((Math.round(c / step) * step).toFixed(4)) : c;
}
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

function cloneSettings(s: Readonly<GameSettings>): GameSettings {
  return {
    ...s,
    timeOfDay: { ...s.timeOfDay },
    allowedItems: s.allowedItems ? s.allowedItems.slice() : null,
    teamColors: s.teamColors.slice(),
    bots: { ...s.bots },
    ctf: { ...DEFAULT_CTF, ...s.ctf },
  };
}

/** Any input, made into complete, in-range settings (missing or bad values come from `base`). */
export function validateSettings(input: unknown, base: Readonly<GameSettings> = DEFAULT_SETTINGS): GameSettings {
  const b = cloneSettings(base);
  if (!isObj(input)) return b;
  const t = isObj(input.timeOfDay) ? input.timeOfDay : {};
  const bots = isObj(input.bots) ? input.bots : {};
  const ctf = isObj(input.ctf) ? input.ctf : {};
  let allowedItems = b.allowedItems;
  if (input.allowedItems === null) allowedItems = null;
  else if (Array.isArray(input.allowedItems)) {
    allowedItems = [...new Set(input.allowedItems.filter((x): x is string => typeof x === 'string' && ITEM_ID.test(x)))].slice(0, MAX_ITEMS);
  }
  const teams = pick(TEAM_COUNTS, num(input.teams, 0, 4, NaN), b.teams) as TeamCount;
  const colorsIn = Array.isArray(input.teamColors) ? input.teamColors : b.teamColors;
  const teamColors = DEFAULT_TEAM_COLORS.map((d, i) => {
    const c = typeof colorsIn[i] === 'string' ? (colorsIn[i] as string).toLowerCase() : '';
    return COLOR.test(c) ? c : b.teamColors[i] && COLOR.test(b.teamColors[i]) ? b.teamColors[i] : d;
  });
  const maxPlayers = num(input.maxPlayers, 2, MAX_PLAYERS_LIMIT, b.maxPlayers, 1);
  return {
    sky: pick(SKIES, input.sky, b.sky),
    timeOfDay: {
      mode: pick(TIME_MODES, t.mode, b.timeOfDay.mode),
      hour: num(t.hour, 0, 24, b.timeOfDay.hour, 0.25),
      minutesPerDay: num(t.minutesPerDay, 1, 120, b.timeOfDay.minutesPerDay, 1),
    },
    allowedItems,
    gravity: num(input.gravity, 0, 1000, b.gravity, 0.1),
    gameType: pick(GAME_TYPES, input.gameType, b.gameType),
    saberAcrobatics: bool(input.saberAcrobatics, b.saberAcrobatics),
    damageMode: pick(DAMAGE_MODES, input.damageMode, b.damageMode),
    maxPlayers,
    privacy: pick(PRIVACY, input.privacy, b.privacy),
    teams,
    teamColors,
    friendlyFire: bool(input.friendlyFire, b.friendlyFire),
    autoTeams: bool(input.autoTeams, b.autoTeams),
    bots: {
      enabled: bool(bots.enabled, b.bots.enabled),
      quota: num(bots.quota, 0, maxPlayers, Math.min(b.bots.quota, maxPlayers), 1),
    },
    spawnProtection: num(input.spawnProtection, 0, 10, b.spawnProtection, 0.5),
    brickRegen: num(input.brickRegen, 0, 120, b.brickRegen, 1),
    healthRegen: num(input.healthRegen, 0, 20, b.healthRegen ?? DEFAULT_SETTINGS.healthRegen, 0.5),
    nameplates: pick(NAMEPLATES, input.nameplates, b.nameplates),
    ctf: {
      enabled: bool(ctf.enabled, b.ctf.enabled),
      ownFlagHome: bool(ctf.ownFlagHome, b.ctf.ownFlagHome),
      returnTime: num(ctf.returnTime, 5, 120, b.ctf.returnTime, 1),
      captureLimit: num(ctf.captureLimit, 1, 20, b.ctf.captureLimit, 1),
      timeLimit: num(ctf.timeLimit, 0, 60, b.ctf.timeLimit, 1),
    },
  };
}

/** Capture the Flag is on: the CTF setting with at least two teams. */
export function ctfActive(s: Pick<GameSettings, 'teams' | 'ctf'>): boolean {
  return !!s.ctf?.enabled && s.teams >= 2;
}

/**
 * The settings in force: the level's (with the host's room-level keys) when following the level,
 * else the host's own.
 */
export function effectiveSettings(source: SettingsSource, host: unknown, level: unknown): GameSettings {
  const h = validateSettings(host);
  if (source !== 'level' || !isObj(level)) return h;
  const l = validateSettings(level);
  for (const k of HOST_ONLY_KEYS) (l as unknown as Obj)[k] = (h as unknown as Obj)[k];
  l.bots.quota = Math.min(l.bots.quota, l.maxPlayers);
  return l;
}

export function validateSource(v: unknown): SettingsSource {
  return pick(SETTINGS_SOURCES, v, 'level');
}
