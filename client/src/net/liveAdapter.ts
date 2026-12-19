/**
 * The menus' OnlineAdapter (menu/onlineAdapter.ts) on the real server, built on OctabrixNet and
 * RoomConnection. Not wired in here: call setOnlineAdapter(createLiveAdapter()) to use it.
 *
 * Level hand-over in a room: a shared level is downloaded by its code; a level the host has only
 * locally is sent by the host's browser to each member as binary frames, first byte LEVEL_FRAME:
 *   [0x4c 'L'][u32 total][u32 offset][bytes]   (little-endian, at most LEVEL_CHUNK bytes each)
 * Game frames should use other first bytes.
 *
 * Names: the server only uses names it has checked. Hosting and uploading need a chosen name, so
 * the player name the menus pass is sent to the server first, with the name key (a default
 * "Octabrikkian" name is not); hosting without one fails with "Pick a player name first."; a
 * name another key holds fails with "That name belongs to someone else."
 */
import type {
  Access,
  HostOptions,
  LevelPage as MenuLevelPage,
  LevelQuery,
  LobbyInfo,
  OnlineAdapter,
  RoomSession,
  RoomState,
  SharedLevel,
  UploadInfo,
  UploadResult,
} from '../menu/onlineAdapter';
import { fromJSON, saveBinary } from '../world/levelFormat';
import { ApiError, OctabrixNet } from './api';
import { CLOSE, type RoomView } from './protocol';
import type { RoomConnection } from './room';
import { setOnlineCountry } from './country';

export const LEVEL_FRAME = 0x4c;
export const LEVEL_CHUNK = 16000;
const MAX_LEVEL = 3 * 1024 * 1024;

const GAME_TYPE_LABELS: Record<string, string> = {
  build: 'Build',
  combat: 'Brickbattle',
  swordfight: 'Swordfight',
  'rocket-arena': 'Rocket Arena',
  'no-items': 'No items',
};

const CLOSE_TEXT: Record<number, string> = {
  [CLOSE.PASSWORD]: 'Wrong password.',
  [CLOSE.FULL]: 'That lobby is full.',
  [CLOSE.KICKED]: 'You were removed from the lobby.',
  [CLOSE.SILENT]: 'The connection went quiet.',
  [CLOSE.IDENTITY]: 'The server did not know this player. Try again.',
  [CLOSE.RATE]: 'Too many wrong passwords. Wait a minute.',
  [CLOSE.BUSY]: 'The lobby is busy. Try again.',
  [CLOSE.UNAVAILABLE]: 'Could not reach the lobby.',
  [CLOSE.NOT_OPEN]: 'That lobby is not open yet.',
};

const minutesText = (n: number) => (n >= 1440 && n % 1440 === 0 ? `${n / 1440} day${n === 1440 ? '' : 's'}` : n >= 60 && n % 60 === 0 ? `${n / 60} hour${n === 60 ? '' : 's'}` : `${n} minute${n === 1 ? '' : 's'}`);

/** What to tell a player the host removed (and maybe kept out for a while). */
export function kickedText(k: { minutes?: number; left?: number } | undefined): string {
  if (k?.left !== undefined) return k.left > 0 ? `You can't join that lobby for ${minutesText(k.left)} more.` : "You can't join that lobby.";
  if (k?.minutes === 0) return 'The host removed you from the lobby.';
  if (k?.minutes !== undefined && k.minutes > 0) return `The host removed you from the lobby for ${minutesText(k.minutes)}.`;
  if (k?.minutes === -1) return 'The host removed you from the lobby until it closes.';
  return CLOSE_TEXT[CLOSE.KICKED];
}

/** An ApiError (or anything) as an Error whose message the menus can show. */
function friendly(e: unknown): Error {
  if (e instanceof ApiError) {
    if (e.message && e.message !== e.error) return new Error(e.message);
    if (e.status === 404) return new Error('Not found. Check the code.');
    if (e.status === 429) return new Error('Too many requests. Try again later.');
    return new Error(`The server said no (${e.error}).`);
  }
  return e instanceof Error ? e : new Error(String(e));
}

function dataUrlToBlob(url: string | null): Blob | null {
  const m = url && /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(url);
  if (!m) return null;
  const bin = atob(m[2]);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: m[1] });
}

class LiveRoom implements RoomSession {
  private changeFns = new Set<(s: RoomState) => void>();
  private startFns = new Set<(l: { name: string; data: Uint8Array }) => void>();
  private closedFns = new Set<(r: string) => void>();
  private current: RoomState;
  private sentTo = new Set<string>();
  private incoming: { total: number; got: number; buf: Uint8Array } | null = null;
  private levelData: Uint8Array | null;
  private levelWaiters: ((d: Uint8Array) => void)[] = [];
  private startedFired = false;
  private lastError = '';
  private gone = false;

  constructor(
    private net: OctabrixNet,
    private conn: RoomConnection,
    view: RoomView,
    you: string,
    localLevel: Uint8Array | null,
  ) {
    this.levelData = localLevel;
    this.current = this.toState(view, you);
    conn.on('room', (v) => {
      this.current = this.toState(v, this.conn.you || this.current.you);
      this.sendLevelToNewMembers(v);
      for (const f of this.changeFns) f(this.current);
      if (v.phase === 'playing') void this.fireStart();
    });
    conn.on('phase', (p) => {
      if (p === 'playing') void this.fireStart();
      else this.startedFired = false;
    });
    conn.on('frame', ({ peer, bytes }) => {
      if (peer === 0 && bytes[0] === LEVEL_FRAME) this.onLevelFrame(bytes);
    });
    conn.on('error', (e) => (this.lastError = e.message || ''));
    conn.on('kicked', (k) => this.closed(kickedText(k)));
    conn.on('bye', () => this.closed('The lobby closed.'));
    conn.on('closed', ({ code }) => this.closed(this.lastError || CLOSE_TEXT[code] || 'The connection was lost.'));
    this.sendLevelToNewMembers(view);
    if (view.phase === 'playing') void this.fireStart();
  }

  get state(): RoomState {
    return this.current;
  }

  /** The connection (the game's network play runs over it once the game starts). */
  get connection(): RoomConnection {
    return this.conn;
  }

  private toState(v: RoomView, you: string): RoomState {
    // the server's word on our country, for the scoreboard flag
    setOnlineCountry(v.members.find((m) => m.id === you)?.country ?? null);
    return {
      code: v.code,
      name: v.name,
      access: v.settings.privacy as Access,
      maxPlayers: v.settings.maxPlayers,
      levelName: v.level?.name ?? '',
      useLevelSettings: v.source === 'level',
      members: v.members.map((m) => ({ id: m.id, name: m.name, isHost: m.host, ready: m.ready, ping: m.rtt || undefined })),
      you,
      started: v.phase === 'playing',
    };
  }

  // ---- level hand-over ------------------------------------------------------------------------
  private sendLevelToNewMembers(v: RoomView) {
    if (!this.conn.isHost || !this.levelData || v.level?.code) return;
    for (const m of v.members) {
      if (m.host || !m.connected || this.sentTo.has(m.id)) continue;
      this.sentTo.add(m.id);
      this.sendLevel(m.peer, this.levelData);
    }
  }

  private sendLevel(peer: number, data: Uint8Array) {
    for (let off = 0; off < data.length || off === 0; off += LEVEL_CHUNK) {
      const part = data.subarray(off, off + LEVEL_CHUNK);
      const f = new Uint8Array(9 + part.length);
      const dv = new DataView(f.buffer);
      f[0] = LEVEL_FRAME;
      dv.setUint32(1, data.length, true);
      dv.setUint32(5, off, true);
      f.set(part, 9);
      this.conn.sendTo(peer, f);
      if (!data.length) break;
    }
  }

  private onLevelFrame(b: Uint8Array) {
    if (b.length < 9) return;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const total = dv.getUint32(1, true);
    const off = dv.getUint32(5, true);
    if (total > MAX_LEVEL) return;
    if (!this.incoming || this.incoming.total !== total || off === 0) this.incoming = { total, got: 0, buf: new Uint8Array(total) };
    const part = b.subarray(9);
    if (off + part.length > total) return;
    this.incoming.buf.set(part, off);
    this.incoming.got += part.length;
    if (this.incoming.got >= total) {
      this.levelData = this.incoming.buf;
      this.incoming = null;
      for (const w of this.levelWaiters.splice(0)) w(this.levelData);
    }
  }

  private async levelBytes(): Promise<Uint8Array> {
    const code = this.conn.room?.level?.code;
    if (code) return downloadOctb(this.net, code);
    if (this.levelData) return this.levelData;
    return new Promise((r) => this.levelWaiters.push(r));
  }

  private async fireStart() {
    if (this.startedFired) return;
    this.startedFired = true;
    try {
      const data = await this.levelBytes();
      for (const f of this.startFns) f({ name: this.current.levelName, data });
    } catch (e) {
      this.closed(friendly(e).message);
    }
  }

  private closed(reason: string) {
    if (this.gone) return;
    this.gone = true;
    setOnlineCountry(undefined); // offline again: the flag follows the browser locale
    for (const f of this.closedFns) f(reason);
  }

  // ---- RoomSession ----------------------------------------------------------------------------
  onChange(fn: (s: RoomState) => void) {
    this.changeFns.add(fn);
    return () => void this.changeFns.delete(fn);
  }
  onStart(fn: (l: { name: string; data: Uint8Array }) => void) {
    this.startFns.add(fn);
    return () => void this.startFns.delete(fn);
  }
  onClosed(fn: (r: string) => void) {
    this.closedFns.add(fn);
    return () => void this.closedFns.delete(fn);
  }
  setReady(ready: boolean) {
    this.conn.setReady(ready);
  }
  start() {
    if (this.conn.isHost) this.conn.start();
  }
  leave() {
    this.gone = true;
    setOnlineCountry(undefined);
    this.conn.leave();
    this.changeFns.clear();
    this.startFns.clear();
    this.closedFns.clear();
  }
  inviteLink() {
    return `${location.origin}${location.pathname}?join=${this.current.code}`;
  }
}

/** A shared level as .octb bytes (a JSON-mirror upload is converted). */
async function downloadOctb(net: OctabrixNet, code: string): Promise<Uint8Array> {
  const f = await net.downloadLevel(code);
  if (f.format === 'octb') return f.bytes;
  return saveBinary(fromJSON(new TextDecoder().decode(f.bytes)));
}

/** Connect and wait for the room's welcome (or the reason it refused). */
function enter(net: OctabrixNet, code: string, password: string | undefined, localLevel: Uint8Array | null): Promise<LiveRoom> {
  return new Promise((resolve, reject) => {
    const conn = net.joinRoom(code, { password });
    let lastError = '';
    const offs = [
      conn.on('error', (e) => (lastError = e.message || lastError)),
      conn.on('welcome', ({ you, room }) => {
        offs.forEach((o) => o());
        resolve(new LiveRoom(net, conn, room, you, localLevel));
      }),
      conn.on('closed', ({ code: c }) => {
        offs.forEach((o) => o());
        reject(new Error(lastError || CLOSE_TEXT[c] || 'Could not reach the lobby.'));
      }),
      conn.on('kicked', (k) => {
        offs.forEach((o) => o());
        reject(new Error(kickedText(k)));
      }),
    ];
  });
}

export function createLiveAdapter(net: OctabrixNet = new OctabrixNet()): OnlineAdapter {
  /** Send the menus' player name to the server if it is a chosen one and differs. */
  async function ensureName(playerName: string | undefined) {
    const name = (playerName || '').trim();
    const me = await net.identity();
    if (!name || /^octabrikkian\b/i.test(name) || name.startsWith('[')) return;
    // (sent again when the name key changed: a key pasted from another device)
    const key = net.nameKey;
    if (me.named && me.name === name && (!key || me.nameKeySent === key)) return;
    await net.setName(name);
  }

  return {
    kind: 'live',

    async notice() {
      try {
        return (await net.serverConfig(true)).notice;
      } catch (e) {
        throw friendly(e);
      }
    },

    async playerNumber() {
      try {
        return (await net.identity()).id;
      } catch (e) {
        throw friendly(e);
      }
    },

    async listLobbies(search) {
      try {
        const list = await net.listLobbies(search.trim());
        return list.map(
          (l): LobbyInfo => ({
            code: l.code,
            name: l.name,
            hostName: l.hostName,
            levelName: l.level?.name ?? '',
            // a team game shows its kind: Capture the Flag, or Team Deathmatch with teams on
            gameType: l.ctf ? `Capture the Flag (${l.teams} teams)` : l.teams > 0 ? `Team Deathmatch (${l.teams} teams)` : (GAME_TYPE_LABELS[l.gameType] ?? l.gameType),
            players: l.players,
            maxPlayers: l.maxPlayers,
            access: l.access,
            inGame: l.inGame,
          }),
        );
      } catch (e) {
        throw friendly(e);
      }
    },

    async hostLobby(o: HostOptions) {
      try {
        await ensureName(o.playerName);
        const shared = o.level.kind === 'shared';
        const { code } = await net.createRoom({
          name: o.name,
          source: o.useLevelSettings ? 'level' : 'host',
          // the host's own settings and the level's, so the room plays by what the host chose
          settings: { ...(o.hostSettings ?? {}), privacy: o.access, maxPlayers: o.maxPlayers },
          password: o.access === 'password' ? o.password : undefined,
          level: o.level.kind === 'shared' ? { code: o.level.id } : { name: o.level.name, ...(o.levelSettings ? { settings: o.levelSettings } : {}) },

        });
        return await enter(net, code, undefined, shared ? null : (o.level as { data: Uint8Array }).data);
      } catch (e) {
        throw friendly(e);
      }
    },

    async joinLobby(code, playerName, password) {
      try {
        await ensureName(playerName).catch(() => undefined);
        return await enter(net, code.toUpperCase(), password, null);
      } catch (e) {
        throw friendly(e);
      }
    },

    async browseLevels(q: LevelQuery): Promise<MenuLevelPage> {
      try {
        const sort = q.sort === 'name' ? 'name' : q.sort === 'new' ? 'new' : 'plays';
        const r = await net.browseLevels({ sort, q: q.search.trim(), page: q.page, kind: q.kind ?? 'all' });
        return {
          page: r.page,
          more: r.more,
          levels: r.levels.map(
            (l): SharedLevel => ({
              id: l.code,
              name: l.name,
              author: l.author,
              description: l.description ?? '',
              uploaded: l.created,
              plays: l.plays,
              likes: 0,
              bricks: l.bricks,
              thumb: l.thumb ? net.thumbnailUrl(l.code) : null,
              scripted: l.scripted === true,
            }),
          ),
        };
      } catch (e) {
        throw friendly(e);
      }
    },

    async downloadLevel(id) {
      try {
        const data = await downloadOctb(net, id);
        void net.countPlay(id).catch(() => undefined);
        return data;
      } catch (e) {
        throw friendly(e);
      }
    },

    async uploadLevel(u: UploadInfo): Promise<UploadResult> {
      try {
        await ensureName(u.author);
        const r = await net.uploadLevel({ name: u.name, description: u.description, file: u.data, thumb: dataUrlToBlob(u.thumb) });
        return { id: r.code, status: r.status, name: r.name };
      } catch (e) {
        throw friendly(e);
      }
    },
  };
}
