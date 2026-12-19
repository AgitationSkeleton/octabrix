/**
 * What the menus need from the online services, as one thin interface. The menus only talk to
 * an OnlineAdapter; `mockAdapter` (in-browser, no network) stands in until the client net module
 * (client/src/net/) is connected with setOnlineAdapter(liveAdapter).
 *
 * Levels travel as .octb bytes (world/levelFormat.ts saveBinary / loadBinary).
 * Names passed in are already cleaned (menu/names.ts); the server checks them again and may
 * replace a name it rejects, which is why results carry the name actually used.
 */
import { World } from '../world/world';
import { defaultSurfaces } from '../world/brick';
import { saveBinary } from '../world/levelFormat';
import { baseplate } from './templates';
import { Col } from '../world/palette';
/** Test hook: the mock reports the notice as on while this is '1' in localStorage. */
export const MOCK_NOTICE_KEY = 'octabrix.mock.notice';

export type Access = 'public' | 'password' | 'invite';

/** One open lobby in the public list. */
export interface LobbyInfo {
  code: string;
  name: string;
  hostName: string;
  levelName: string;
  /** Free text from the level / host settings, e.g. "Build", "Brickbattle", "Swordfight". */
  gameType: string;
  players: number;
  maxPlayers: number;
  access: Access;
  inGame: boolean;
  /** Round trip to the host in ms, if known. */
  ping?: number;
}

/** Where a hosted lobby's level comes from. */
export type LevelSource =
  | { kind: 'bytes'; name: string; data: Uint8Array }
  | { kind: 'shared'; id: string; name: string };

export interface HostOptions {
  name: string;
  playerName: string;
  access: Access;
  password?: string;
  maxPlayers: number;
  level: LevelSource;
  /** true: the level's own settings; false: the host's settings. */
  useLevelSettings: boolean;
  /** The host's own game settings (used when not following the level's, and for bots). */
  hostSettings?: import('../net/settings').GameSettings;
  /** The level's settings (a level the host has only locally). */
  levelSettings?: import('../net/settings').GameSettings;
}


export interface RoomMember {
  id: string;
  name: string;
  isHost: boolean;
  ready: boolean;
  ping?: number;
}

export interface RoomState {
  code: string;
  name: string;
  access: Access;
  maxPlayers: number;
  levelName: string;
  useLevelSettings: boolean;
  members: RoomMember[];
  /** Your member id. */
  you: string;
  started: boolean;
}

/** A joined (or hosted) lobby. */
export interface RoomSession {
  readonly state: RoomState;
  /** Called on every change of state (members, ready flags, settings). Returns an unsubscribe. */
  onChange(fn: (s: RoomState) => void): () => void;
  /** Called when the host starts the game, with the level to play. */
  onStart(fn: (level: { name: string; data: Uint8Array }) => void): () => void;
  /** Called when the room closes on you (kicked, host gone, connection lost). */
  onClosed(fn: (reason: string) => void): () => void;
  setReady(ready: boolean): void;
  /** Host only. */
  start(): void;
  leave(): void;
  /** A link that opens this game with the code filled in. */
  inviteLink(): string;
  /** The live room's connection (the game's network play runs over it); absent for the mock. */
  readonly connection?: import('../net/room').RoomConnection;
}


export type LevelSort = 'new' | 'plays' | 'likes' | 'name';

export interface SharedLevel {
  id: string;
  name: string;
  author: string;
  description: string;
  /** ms since the epoch. */
  uploaded: number;
  plays: number;
  likes: number;
  bricks: number;
  /** Image URL (server thumbnail), or null. */
  thumb: string | null;
  /** Has scripts (a Scripted level); false: Brick-Built. */
  scripted?: boolean;
}

/** Which levels to list: every one, Brick-Built only (no scripts) or Scripted only. */
export type LevelKind = 'all' | 'brick' | 'scripted';

export interface LevelQuery {
  search: string;
  sort: LevelSort;
  page: number;
  kind?: LevelKind;
}

export interface LevelPage {
  levels: SharedLevel[];
  page: number;
  more: boolean;
}

export interface UploadInfo {
  name: string;
  description: string;
  author: string;
  data: Uint8Array;
  thumb: string | null;
}

export interface UploadResult {
  id: string;
  /** 'pending' until the level is listed. */
  status: 'approved' | 'pending';
  name: string;
}

export interface OnlineAdapter {
  /** 'mock' until the real network client is connected. */
  readonly kind: 'mock' | 'live';
  /** The number in the default player name "Octabrikkian #NNNN" (server-assigned later). */
  playerNumber(): Promise<number>;
  /**
   * Whether the server asks for the notice (GET /config notice): the game then shows it
   * once before the first hosting or upload (menu/notice.ts).
   */
  notice(): Promise<boolean>;
  listLobbies(search: string): Promise<LobbyInfo[]>;
  hostLobby(o: HostOptions): Promise<RoomSession>;
  joinLobby(code: string, playerName: string, password?: string): Promise<RoomSession>;
  browseLevels(q: LevelQuery): Promise<LevelPage>;
  downloadLevel(id: string): Promise<Uint8Array>;
  uploadLevel(u: UploadInfo): Promise<UploadResult>;
}

/** Room code alphabet shared by the lobby servers (no 0/O/1/I/L). */
export const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
export function cleanCode(s: string): string {
  return s
    .toUpperCase()
    .split('')
    .filter((c) => CODE_CHARS.includes(c))
    .join('')
    .slice(0, CODE_LENGTH);
}

// ------------------------------------------------------------------------------------------
// Mock: plausible data, no network. Hosting works (you alone in the room); joining one of the
// listed lobbies puts you in it with its fake members; Start hands back the level to play here.

const delay = <T>(v: T, ms = 120) => new Promise<T>((r) => setTimeout(() => r(v), ms));

function randomCode() {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

const MOCK_LOBBIES: LobbyInfo[] = [
  { code: 'K7MW2Q', name: 'Brickbattle Arena', hostName: 'Bricksmith', levelName: 'Twin Towers', gameType: 'Brickbattle', players: 5, maxPlayers: 8, access: 'public', inGame: true, ping: 48 },
  { code: 'PX4N8R', name: 'Build Together', hostName: 'Octabrikkian 2381', levelName: 'Baseplate 128', gameType: 'Build', players: 2, maxPlayers: 6, access: 'public', inGame: false, ping: 31 },
  { code: 'H3TJ9C', name: 'Swords at Dawn', hostName: 'Knightly', levelName: 'Sword Platforms', gameType: 'Swordfight', players: 3, maxPlayers: 4, access: 'password', inGame: false, ping: 77 },
  { code: 'D9VQ6E', name: 'Rocket Rumble', hostName: 'Boomer', levelName: 'Canyon', gameType: 'Rocket Arena', players: 8, maxPlayers: 8, access: 'public', inGame: true, ping: 112 },
  { code: 'R2ZB5W', name: 'Hangout Island', hostName: 'Sunny', levelName: 'Tropical Island', gameType: 'No items', players: 1, maxPlayers: 12, access: 'public', inGame: false, ping: 64 },
];

/** A small made-up level for mock downloads: a baseplate with a few towers. */
function mockLevel(seed: number): World {
  const w = baseplate({ size: 64, color: Col.Grass });
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(rnd() * 48) - 24;
    const z = Math.floor(rnd() * 48) - 24;
    const h = 1 + Math.floor(rnd() * 5);
    const color = [Col.Red, Col.Blue, Col.Yellow, Col.White, Col.Green][Math.floor(rnd() * 5)];
    for (let k = 0; k < h; k++) w.add({ type: 'brick', x, y: 1 + k * 3, z, sx: 2, sy: 3, sz: 4, rot: 0, color, opacity: 1, surfaces: defaultSurfaces(), locked: false });
  }
  return w;
}

interface MockStored extends SharedLevel {
  data?: string;
}

const MOCK_LEVELS_KEY = 'octabrix.mockLevels.v1';
const DAY = 86400000;
const BASE_LEVELS: SharedLevel[] = [
  { id: 'c1', name: 'Twin Towers', author: 'Bricksmith', description: 'Two towers and a bridge. Good for rockets.', uploaded: Date.now() - 2 * DAY, plays: 412, likes: 88, bricks: 1840, thumb: null },
  { id: 'c2', name: 'Sky Obby', author: 'Leapfrog', description: 'Jump from platform to platform.', uploaded: Date.now() - 9 * DAY, plays: 1290, likes: 301, bricks: 620, thumb: null },
  { id: 'c3', name: 'Pirate Cove', author: 'Captain Plank', description: 'A ship, a cove and buried treasure.', uploaded: Date.now() - 20 * DAY, plays: 233, likes: 54, bricks: 3420, thumb: null },
  { id: 'c4', name: 'Space Station', author: 'Orbit', description: 'Low gravity corridors.', uploaded: Date.now() - 1 * DAY, plays: 41, likes: 12, bricks: 2210, thumb: null },
  { id: 'c5', name: 'Racetrack', author: 'Speedy', description: 'Build a car and race.', uploaded: Date.now() - 40 * DAY, plays: 3010, likes: 610, bricks: 4100, thumb: null },
  { id: 'c6', name: 'Haunted Manor', author: 'Gloom', description: 'Creaky floors, secret doors.', uploaded: Date.now() - 5 * DAY, plays: 520, likes: 140, bricks: 2875, thumb: null },
  { id: 'c7', name: 'Village Square', author: 'Mayor Mo', description: 'Shops, a fountain and a clock tower.', uploaded: Date.now() - 12 * DAY, plays: 160, likes: 33, bricks: 1990, thumb: null },
  { id: 'c8', name: 'Lava Run', author: 'Ember', description: "Don't touch the red bricks.", uploaded: Date.now() - 3 * DAY, plays: 880, likes: 205, bricks: 940, thumb: null },
  { id: 'c9', name: 'Castle Siege', author: 'Knightly', description: 'Two castles facing off.', uploaded: Date.now() - 30 * DAY, plays: 1450, likes: 377, bricks: 5200, thumb: null },
  { id: 'c10', name: 'Tiny Town', author: 'Pixel', description: 'Small houses on a small baseplate.', uploaded: Date.now() - 60 * DAY, plays: 98, likes: 20, bricks: 760, thumb: null },
  { id: 'c11', name: 'Maze', author: 'Minotaur', description: 'Find the exit.', uploaded: Date.now() - 7 * DAY, plays: 302, likes: 61, bricks: 1500, thumb: null },
  { id: 'c12', name: 'Sword Pits', author: 'Duelist', description: 'Sunken arenas for sword fights.', uploaded: Date.now() - 15 * DAY, plays: 640, likes: 150, bricks: 1120, thumb: null },
];

function mockUploads(): MockStored[] {
  try {
    return JSON.parse(localStorage.getItem(MOCK_LEVELS_KEY) ?? '[]') as MockStored[];
  } catch {
    return [];
  }
}

function toB64(u: Uint8Array) {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string) {
  const b = atob(s);
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}

class MockRoom implements RoomSession {
  private changeFns = new Set<(s: RoomState) => void>();
  private startFns = new Set<(l: { name: string; data: Uint8Array }) => void>();
  private closedFns = new Set<(r: string) => void>();
  private timers: number[] = [];

  constructor(
    readonly state: RoomState,
    private level: () => Promise<Uint8Array>,
  ) {
    // someone wanders in a little later, so the member list visibly changes
    if (state.members.length < state.maxPlayers)
      this.timers.push(
        window.setTimeout(() => {
          this.state.members.push({ id: 'm' + Date.now(), name: 'Octabrikkian ' + (1000 + Math.floor(Math.random() * 9000)), isHost: false, ready: true, ping: 60 });
          this.emit();
        }, 2500),
      );
  }

  private emit() {
    for (const f of this.changeFns) f(this.state);
  }
  onChange(fn: (s: RoomState) => void) {
    this.changeFns.add(fn);
    return () => this.changeFns.delete(fn);
  }
  onStart(fn: (l: { name: string; data: Uint8Array }) => void) {
    this.startFns.add(fn);
    return () => this.startFns.delete(fn);
  }
  onClosed(fn: (r: string) => void) {
    this.closedFns.add(fn);
    return () => this.closedFns.delete(fn);
  }
  setReady(ready: boolean) {
    const me = this.state.members.find((m) => m.id === this.state.you);
    if (me) me.ready = ready;
    this.emit();
    // in a joined mock room the host starts once you are ready
    if (ready && !me?.isHost) this.timers.push(window.setTimeout(() => this.start(true), 1500));
  }
  start(fromHost = false) {
    const me = this.state.members.find((m) => m.id === this.state.you);
    if (!me?.isHost && !fromHost) return;
    this.state.started = true;
    this.emit();
    void this.level().then((data) => {
      for (const f of this.startFns) f({ name: this.state.levelName, data });
    });
  }
  leave() {
    for (const t of this.timers) clearTimeout(t);
    this.changeFns.clear();
    this.startFns.clear();
    this.closedFns.clear();
  }
  inviteLink() {
    return `${location.origin}${location.pathname}?join=${this.state.code}`;
  }
}

export function createMockAdapter(): OnlineAdapter {
  const numberKey = 'octabrix.playerNumber.local';
  return {
    kind: 'mock',
    async notice() {
      return localStorage.getItem(MOCK_NOTICE_KEY) === '1';
    },
    async playerNumber() {
      let n = Number(localStorage.getItem(numberKey));
      if (!(n >= 1 && n <= 9999)) {
        n = 1 + Math.floor(Math.random() * 9999);
        localStorage.setItem(numberKey, String(n));
      }
      return n;
    },
    async listLobbies(search) {
      const q = search.trim().toLowerCase();
      const list = MOCK_LOBBIES.map((l) => ({ ...l, ping: l.ping !== undefined ? Math.max(10, l.ping + Math.round((Math.random() - 0.5) * 20)) : undefined }));
      return delay(q ? list.filter((l) => [l.name, l.hostName, l.levelName, l.gameType].some((s) => s.toLowerCase().includes(q))) : list);
    },
    async hostLobby(o) {
      const state: RoomState = {
        code: randomCode(),
        name: o.name,
        access: o.access,
        maxPlayers: o.maxPlayers,
        levelName: o.level.name,
        useLevelSettings: o.useLevelSettings,
        members: [{ id: 'me', name: o.playerName, isHost: true, ready: true, ping: 0 }],
        you: 'me',
        started: false,
      };
      const lvl = o.level;
      return delay(new MockRoom(state, async () => (lvl.kind === 'bytes' ? lvl.data : this.downloadLevel(lvl.id))));
    },
    async joinLobby(code, playerName, password) {
      const l = MOCK_LOBBIES.find((x) => x.code === cleanCode(code));
      if (!l) throw new Error(`No lobby with the code ${cleanCode(code) || '(empty)'}.`);
      if (l.players >= l.maxPlayers) throw new Error('That lobby is full.');
      if (l.access === 'password' && !password) throw new Error('That lobby needs a password.');
      const members: RoomMember[] = [{ id: 'h', name: l.hostName, isHost: true, ready: true, ping: l.ping }];
      for (let i = 1; i < l.players; i++) members.push({ id: 'p' + i, name: `Octabrikkian ${1000 + i * 317}`, isHost: false, ready: i % 2 === 0, ping: 40 + i * 9 });
      members.push({ id: 'me', name: playerName, isHost: false, ready: false });
      const state: RoomState = { code: l.code, name: l.name, access: l.access, maxPlayers: l.maxPlayers, levelName: l.levelName, useLevelSettings: true, members, you: 'me', started: l.inGame };
      const seed = l.code.charCodeAt(0);
      return delay(new MockRoom(state, () => saveBinary(mockLevel(seed))), 300);
    },
    async browseLevels(q) {
      const PAGE = 8;
      let list: SharedLevel[] = [...mockUploads().map(({ data: _d, ...m }) => m), ...BASE_LEVELS];
      const s = q.search.trim().toLowerCase();
      if (s) list = list.filter((l) => l.name.toLowerCase().includes(s) || l.author.toLowerCase().includes(s));
      if (q.kind === 'scripted') list = list.filter((l) => l.scripted);
      else if (q.kind === 'brick') list = list.filter((l) => !l.scripted);
      const by: Record<LevelSort, (a: SharedLevel, b: SharedLevel) => number> = {
        new: (a, b) => b.uploaded - a.uploaded,
        plays: (a, b) => b.plays - a.plays,
        likes: (a, b) => b.likes - a.likes,
        name: (a, b) => a.name.localeCompare(b.name),
      };
      list.sort(by[q.sort]);
      return delay({ levels: list.slice(q.page * PAGE, q.page * PAGE + PAGE), page: q.page, more: list.length > (q.page + 1) * PAGE });
    },
    async downloadLevel(id) {
      const up = mockUploads().find((m) => m.id === id);
      if (up?.data) return fromB64(up.data);
      const n = Number(id.replace(/\D/g, '')) || 1;
      return delay(await saveBinary(mockLevel(n)), 200);
    },
    async uploadLevel(u) {
      const list = mockUploads();
      const id = 'u' + Date.now().toString(36);
      const name = u.name;
      list.unshift({ id, name, author: u.author, description: u.description, uploaded: Date.now(), plays: 0, likes: 0, bricks: 0, thumb: u.thumb, data: toB64(u.data) });
      try {
        localStorage.setItem(MOCK_LEVELS_KEY, JSON.stringify(list.slice(0, 10)));
      } catch {
        throw new Error('Browser storage is full.');
      }
      return delay({ id, status: 'approved', name }, 400);
    },
  };
}

let adapter: OnlineAdapter = createMockAdapter();

export function onlineAdapter(): OnlineAdapter {
  return adapter;
}

/** Connect the real network client (client/src/net/) here. */
export function setOnlineAdapter(a: OnlineAdapter) {
  adapter = a;
}
