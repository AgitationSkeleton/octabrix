/**
 * The Octabrix server's HTTP API, typed: identity, lobby list, rooms, shared levels. No UI.
 *
 *   const net = new OctabrixNet();
 *   const me = await net.identity();            // made on first use, kept in localStorage
 *   await net.setName('Brick Master');          // needed before hosting or uploading
 *   const { code } = await net.createRoom({ name: 'Castle Siege', settings, source: 'level', level: { code: 'ABCD2345' } });
 *   const room = net.joinRoom(code);            // a RoomConnection (room.ts)
 *
 * Errors are ApiError: `error` is the server's short reason ('unavailable', 'name required', 'rate',
 * 'name taken', ...), `message` a sentence to show when the server gave one.
 *
 * Hosting and uploading solve a small proof of work first (pow.ts). Chosen names are sent with the
 * player's name key (nameKey.ts).
 */
import { collectDeviceInfo } from './device';
import { getNameKey } from './nameKey';
import { solvePow } from './pow';
import type { Identity, LevelCard, LevelFormat, LevelPage, LobbyEntry, RoomInfo } from './protocol';
import { RoomConnection, type RoomConnectionOptions } from './room';
import type { GameSettings, SettingsSource } from './settings';

/** The production server. Builds may override it with VITE_OCTABRIX_SERVER. */
export const DEFAULT_SERVER = 'https://octabrixserver.viosarcade.xyz';
const STORAGE_KEY = 'octabrix.identity';

/**
 * Which server to use: VITE_OCTABRIX_SERVER at build time, else the default. A `?server=` URL
 * parameter is honoured only on development pages (localhost or a LAN address), so an invite
 * link can never send players to someone else's server.
 */
export function serverRoot(): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const built = env?.VITE_OCTABRIX_SERVER;
  try {
    const host = location.hostname;
    const dev = host === 'localhost' || host === '127.0.0.1' || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host);
    const param = new URLSearchParams(location.search).get('server');
    if (dev && param && /^https?:\/\/[^/\s]+$/.test(param)) return param;
  } catch {
    /* not in a page */
  }
  return (built || DEFAULT_SERVER).replace(/\/+$/, '');
}

/** What the menus say when the server cannot be reached. */
export const UNAVAILABLE_TEXT = 'Could not connect to the server. Try again later.';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    message?: string,
  ) {
    super(message || error);
  }
}

export interface CreateRoomOptions {
  /** Lobby name (letters, digits, single spaces; the server filters it). */
  name?: string;
  source?: SettingsSource;
  /** The host's own settings (privacy, max players and bots always apply). */
  settings?: Partial<GameSettings>;
  /** A shared level by code, or the host's own level by name (with its settings). */
  level?: { code: string } | { name: string; settings?: Partial<GameSettings> } | null;
  password?: string;
}

export interface BrowseOptions {
  sort?: 'new' | 'plays' | 'name';
  q?: string;
  type?: string;
  /** 'brick': levels without scripts (Brick-Built); 'scripted': with scripts. */
  kind?: 'all' | 'brick' | 'scripted';
  page?: number;
}

export interface UploadOptions {
  name: string;
  /** A line or two about the level (the server filters it). */
  description?: string;
  /** The .octb bytes (or the JSON mirror's text). */
  file: Uint8Array | Blob | string;
  /** PNG or JPEG, at most 256 KB. */
  thumb?: Blob | Uint8Array | null;
  settings?: Partial<GameSettings>;
}

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** The server's public settings (GET /config). */
export interface ServerConfig {
  /** Show the notice before hosting and uploading. */
  notice: boolean;
}

const CONFIG_MS = 60000;

export class OctabrixNet {
  readonly server: string;
  private storage: StorageLike | null;
  private me: Identity | null = null;
  private pending: Promise<Identity> | null = null;
  private cfg: { at: number; value: ServerConfig } | null = null;

  constructor(opts: { server?: string; storage?: StorageLike | null } = {}) {
    this.server = (opts.server || serverRoot()).replace(/\/+$/, '');
    this.storage = opts.storage !== undefined ? opts.storage : typeof localStorage !== 'undefined' ? localStorage : null;
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (raw) this.me = JSON.parse(raw) as Identity;
    } catch {
      this.me = null;
    }
  }

  // ---- plumbing -----------------------------------------------------------------------------------
  private async request<T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.auth) headers.set('X-Player-Token', (await this.identity()).token);
    let res: Response;
    try {
      res = await fetch(this.server + path, { ...init, headers });
    } catch {
      throw new ApiError(0, 'unavailable', UNAVAILABLE_TEXT);
    }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json().catch(() => null) : null;
    if (!res.ok) {
      const d = (data || {}) as { error?: string; message?: string };
      if (res.status === 401 && d.error === 'identity' && init.auth) this.forget();
      if (res.status >= 500 && !d.message) throw new ApiError(res.status, 'unavailable', UNAVAILABLE_TEXT);
      throw new ApiError(res.status, d.error || 'http ' + res.status, d.message);
    }
    return data as T;
  }

  private postJson<T>(path: string, body: unknown, auth = true): Promise<T> {
    return this.request<T>(path, { method: 'POST', auth, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  private save(me: Identity) {
    this.me = me;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(me));
    } catch {
      /* private mode */
    }
  }

  private forget() {
    this.me = null;
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch {
      /* private mode */
    }
  }

  // ---- identity -----------------------------------------------------------------------------------
  /** The player's identity: the stored one (refreshed), or a new one from the server. */
  async identity(): Promise<Identity> {
    if (this.me) return this.me;
    if (!this.pending) {
      this.pending = this.request<Identity>('/identity', { method: 'POST' })
        .then((me) => {
          this.save(me);
          return me;
        })
        .finally(() => (this.pending = null));
    }
    return this.pending;
  }

  /** The cached identity without asking the server (null before the first identity()). */
  get cachedIdentity(): Identity | null {
    return this.me;
  }

  /** Ask the server for the current name. */
  async refreshIdentity(): Promise<Identity> {
    const me = await this.identity();
    try {
      const r = await this.request<{ id: number; name: string; named: boolean }>('/identity', { auth: true });
      const next = { ...me, ...r };
      this.save(next);
      return next;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return this.identity();
      throw e;
    }
  }

  /**
   * Pick a name (the server answers with the name it will use).
   * The name key (made now if there is none) claims it; a name another key holds is refused with
   * ApiError 'name taken' ("That name belongs to someone else.").
   */
  async setName(name: string): Promise<Identity> {
    const me = await this.identity();
    const nameKey = getNameKey(true, this.storage);
    const r = await this.postJson<{ id: number; name: string; named: boolean }>('/identity/name', { name, nameKey });
    this.save({ ...me, id: r.id, name: r.name, named: r.named, nameKeySent: nameKey ?? undefined });
    return { ...me, ...r };
  }

  /** This device's name key (null until the first chosen name is sent, or one is pasted). */
  get nameKey(): string | null {
    return getNameKey(false, this.storage);
  }

  // ---- server settings and the anti-spam check ----------------------------------------------------
  /** The server's public settings, cached for a minute. */
  async serverConfig(fresh = false): Promise<ServerConfig> {
    if (!fresh && this.cfg && Date.now() - this.cfg.at < CONFIG_MS) return this.cfg.value;
    const r = await this.request<Partial<ServerConfig>>('/config');
    const value = { notice: r?.notice === true };
    this.cfg = { at: Date.now(), value };
    return value;
  }

  /** The device details, while the server asks for them. */
  private async deviceInfo() {
    try {
      return (await this.serverConfig()).notice ? collectDeviceInfo() : undefined;
    } catch {
      return undefined;
    }
  }

  /** A solved proof of work for hosting or uploading. */
  private async pow(purpose: 'host' | 'upload'): Promise<{ challenge: string; nonce: string }> {
    const c = await this.request<{ challenge: string; bits: number }>('/pow?for=' + purpose, { auth: true });
    return { challenge: c.challenge, nonce: await solvePow(c.challenge, c.bits) };
  }

  // ---- lobbies and rooms --------------------------------------------------------------------------
  async listLobbies(q = ''): Promise<LobbyEntry[]> {
    const r = await this.request<{ lobbies: LobbyEntry[] }>('/lobbies' + (q ? '?q=' + encodeURIComponent(q.slice(0, 80)) : ''));
    return r.lobbies;
  }

  async roomInfo(code: string): Promise<RoomInfo> {
    return this.request<RoomInfo>('/rooms/' + encodeURIComponent(code.toUpperCase()));
  }

  /** Make a room (needs a chosen name; logged, with IP and device only while the server collects them). Then joinRoom(code). */
  async createRoom(opts: CreateRoomOptions = {}): Promise<{ code: string; name: string }> {
    const fp = await this.deviceInfo();
    const pow = await this.pow('host');
    return this.postJson('/rooms', { ...opts, fp, pow });
  }

  /** Connect to a room by code. */
  joinRoom(code: string, opts: Omit<RoomConnectionOptions, 'server' | 'token'> = {}): RoomConnection {
    const device = opts.device ?? this.cfg?.value.notice === true;
    const conn = new RoomConnection(code, { ...opts, device, server: this.server, token: () => this.identity().then((m) => m.token) });
    conn.connect();
    return conn;
  }

  // ---- levels -------------------------------------------------------------------------------------
  async browseLevels(opts: BrowseOptions = {}): Promise<LevelPage> {
    const p = new URLSearchParams();
    if (opts.sort) p.set('sort', opts.sort);
    if (opts.q) p.set('q', opts.q.slice(0, 80));
    if (opts.type) p.set('type', opts.type);
    if (opts.kind && opts.kind !== 'all') p.set('kind', opts.kind);
    if (opts.page) p.set('page', String(opts.page));
    const qs = p.toString();
    return this.request<LevelPage>('/levels' + (qs ? '?' + qs : ''));
  }

  async getLevel(code: string): Promise<LevelCard> {
    return this.request<LevelCard>('/levels/' + encodeURIComponent(code.toUpperCase()), { auth: !!this.me });
  }

  async myLevels(): Promise<LevelCard[]> {
    return (await this.request<{ levels: LevelCard[] }>('/levels/mine', { auth: true })).levels;
  }

  /** The level file: .octb bytes, or the JSON mirror's bytes (see format). */
  async downloadLevel(code: string): Promise<{ format: LevelFormat; bytes: Uint8Array }> {
    const headers = new Headers();
    if (this.me) headers.set('X-Player-Token', this.me.token);
    const res = await fetch(`${this.server}/levels/${encodeURIComponent(code.toUpperCase())}/file`, { headers });
    if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'no such level' : 'http ' + res.status);
    const format: LevelFormat = (res.headers.get('content-type') || '').includes('json') ? 'json' : 'octb';
    return { format, bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  thumbnailUrl(code: string): string {
    return `${this.server}/levels/${encodeURIComponent(code.toUpperCase())}/thumb`;
  }

  /** Share a level (needs a chosen name). status is 'pending' until it is listed. */
  async uploadLevel(opts: UploadOptions): Promise<{ code: string; name: string; status: 'approved' | 'pending' }> {
    const fp = await this.deviceInfo();
    const pow = await this.pow('upload');
    const form = new FormData();
    form.append('meta', JSON.stringify({ name: opts.name, description: opts.description, settings: opts.settings, fp, pow }));
    const isText = typeof opts.file === 'string';
    const file = opts.file instanceof Blob ? opts.file : new Blob([opts.file as BlobPart], { type: isText ? 'application/json' : 'application/octet-stream' });
    form.append('file', file, isText ? 'level.json' : 'level.octb');
    if (opts.thumb) form.append('thumb', opts.thumb instanceof Blob ? opts.thumb : new Blob([opts.thumb as BlobPart]), 'thumb');
    return this.request('/levels', { method: 'POST', auth: true, body: form });
  }

  async deleteLevel(code: string): Promise<void> {
    await this.request('/levels/' + encodeURIComponent(code.toUpperCase()), { method: 'DELETE', auth: true });
  }

  /** Count a play of a level (once per player). */
  async countPlay(code: string): Promise<number> {
    return (await this.request<{ plays: number }>(`/levels/${encodeURIComponent(code.toUpperCase())}/play`, { method: 'POST', auth: true })).plays;
  }
}

