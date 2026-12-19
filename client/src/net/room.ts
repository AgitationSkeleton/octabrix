/**
 * A connection to a room (server/src/room.js): JSON control messages and binary game frames over
 * one WebSocket, with reconnects (the same token keeps your place for 15 s), keep-alive pings and
 * round-trip times. No UI: listen with on(...), act with the methods.
 *
 *   room.on('room', (view) => ...);             // the full room, after every change
 *   room.on('say', ({ from, phrase }) => showBubble(from, phraseText(phrase)));
 *   room.on('frame', ({ peer, bytes }) => ...);  // game frames (peer 0 = the host)
 *   room.say('greet.hello'); room.emote('dance');
 *   if (room.isHost) room.broadcast(snapshotBytes); else room.sendToHost(inputBytes);
 */
import { collectDeviceInfo } from './device';
import { CLOSE, MAX_FRAME_BYTES, PEER_ALL, type RoomPhase, type RoomView, type ServerMessage } from './protocol';
import { isEmoteId, isPhraseId } from './safeChat';
import type { GameSettings, SettingsSource } from './settings';

export interface RoomConnectionOptions {
  server: string;
  /** The player's token (a function, so a new identity can be fetched first). */
  token: () => Promise<string>;
  password?: string;
  /** Send the device details with hello (only while the server asks for them). Default true. */
  device?: boolean;
  /** Reconnect attempts after an unexpected drop. Default 6. */
  reconnects?: number;
}

export interface RoomEvents {
  welcome: { you: string; peer: number; room: RoomView };
  room: RoomView;
  joined: { member: string; name: string };
  left: { member: string; name: string; why?: string };
  host: { member: string; name: string; from: string };
  say: { from: string; name: string; phrase: string };
  emote: { from: string; emote: string };
  rtc: { from: string; data: unknown };
  phase: RoomPhase;
  error: { reason: string; message?: string };
  /** Removed by the host: minutes = the time kept out (-1 for the room's lifetime, 0 none); left = minutes still kept out when coming back early. */
  kicked: { minutes?: number; left?: number };
  bye: { reason: string };
  frame: { peer: number; bytes: Uint8Array };
  rtt: number;
  reconnecting: { attempt: number };
  /** The connection is over for good (code: CLOSE.*, or the browser's). */
  closed: { code: number; reason: string };
}

type Handler<T> = (v: T) => void;

/** Close codes after which reconnecting would not help. */
const FINAL = new Set<number>([CLOSE.PASSWORD, CLOSE.FULL, CLOSE.KICKED, CLOSE.IDENTITY, CLOSE.RATE, CLOSE.UNAVAILABLE, CLOSE.NOT_OPEN]);
const PING_MS = 3000;

export class RoomConnection {
  readonly code: string;
  room: RoomView | null = null;
  you: string | null = null;
  peer: number | null = null;
  rtt = 0;
  private ws: WebSocket | null = null;
  private handlers = new Map<keyof RoomEvents, Set<Handler<never>>>();
  private attempts = 0;
  private ended = false;
  private closedEmitted = false;
  private pinger: ReturnType<typeof setInterval> | null = null;

  constructor(
    code: string,
    private opts: RoomConnectionOptions,
  ) {
    this.code = code.toUpperCase();
  }

  get isHost(): boolean {
    return !!this.room && !!this.you && this.room.host === this.you;
  }

  get connected(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN && !!this.you;
  }

  on<K extends keyof RoomEvents>(event: K, fn: Handler<RoomEvents[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  private emit<K extends keyof RoomEvents>(event: K, v: RoomEvents[K]) {
    for (const fn of this.handlers.get(event) || []) {
      try {
        (fn as Handler<RoomEvents[K]>)(v);
      } catch (e) {
        console.error(e);
      }
    }
  }

  // ---- connection ---------------------------------------------------------------------------------
  async connect(): Promise<void> {
    if (this.ended) return;
    const token = await this.opts.token();
    const url = this.opts.server.replace(/^http/, 'ws') + '/rooms/' + encodeURIComponent(this.code) + '/ws';
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      const hello: Record<string, unknown> = { type: 'hello', token };
      if (this.opts.password) hello.password = this.opts.password;
      if (this.opts.device !== false) hello.fp = collectDeviceInfo();
      ws.send(JSON.stringify(hello));
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') {
        const b = new Uint8Array(ev.data as ArrayBuffer);
        if (b.length >= 1) this.emit('frame', { peer: b[0], bytes: b.subarray(1) });
        return;
      }
      let m: ServerMessage;
      try {
        m = JSON.parse(ev.data) as ServerMessage;
      } catch {
        return;
      }
      this.onMessage(m);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      const code = ev.code || 1006;
      const finalClose = this.ended || FINAL.has(code) || code === CLOSE.NORMAL;
      if (!finalClose && this.attempts < (this.opts.reconnects ?? 6)) {
        this.attempts++;
        this.emit('reconnecting', { attempt: this.attempts });
        setTimeout(() => void this.connect().catch(() => this.finish(1006, 'reconnect failed')), Math.min(8000, 500 * 2 ** (this.attempts - 1)));
        return;
      }
      this.finish(code, ev.reason || '');
    };
  }

  private finish(code: number, reason: string) {
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.ended = true;
    this.stopPing();
    this.emit('closed', { code, reason });
  }

  private onMessage(m: ServerMessage) {
    switch (m.type) {
      case 'welcome':
        this.you = m.you;
        this.peer = m.peer;
        this.room = m.room;
        this.attempts = 0;
        this.startPing();
        this.emit('welcome', { you: m.you, peer: m.peer, room: m.room });
        this.emit('room', m.room);
        break;
      case 'room':
        this.room = m.room;
        if (this.you) {
          const me = m.room.members.find((x) => x.id === this.you);
          if (me) this.peer = me.peer;
        }
        this.emit('room', m.room);
        break;
      case 'pong':
        this.rtt = Math.max(0, Math.round(performance.now() - m.t));
        this.send({ type: 'rtt', rtt: this.rtt });
        this.emit('rtt', this.rtt);
        break;
      case 'joined':
      case 'left':
      case 'host':
      case 'say':
      case 'emote':
      case 'rtc':
      case 'error':
      case 'bye': {
        const { type, ...rest } = m;
        this.emit(type, rest as never);
        if (type === 'bye') this.ended = true;
        break;
      }
      case 'phase':
        this.emit('phase', m.phase);
        break;
      case 'kicked':
        this.ended = true;
        this.emit('kicked', { minutes: m.minutes, left: m.left });
        break;
    }
  }

  private startPing() {
    this.stopPing();
    this.pinger = setInterval(() => this.send({ type: 'ping', t: performance.now() }), PING_MS);
  }

  private stopPing() {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
  }

  private send(m: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  // ---- everyone -----------------------------------------------------------------------------------
  /** Say a Safe Chat phrase by id (client/src/net/safeChat.ts). Returns false if not a phrase. */
  say(phraseId: string): boolean {
    return isPhraseId(phraseId) && this.send({ type: 'say', phrase: phraseId });
  }

  emote(emoteId: string): boolean {
    return isEmoteId(emoteId) && this.send({ type: 'emote', emote: emoteId });
  }

  /** Ready (or not) for the host's start. */
  setReady(ready: boolean): boolean {
    return this.send({ type: 'ready', ready });
  }

  /** Pick a team (when the room has teams and does not assign them itself). */
  pickTeam(team: number): boolean {
    return this.send({ type: 'team', team });
  }

  /** WebRTC signalling to one member (offer/answer/candidates; at most 8 KB of JSON). */
  signal(to: string, data: unknown): boolean {
    return this.send({ type: 'rtc', to, data });
  }

  /** Leave the room for good. */
  leave() {
    this.ended = true;
    this.send({ type: 'leave' });
    const ws = this.ws;
    setTimeout(() => ws?.close(), 200);
  }

  // ---- the host -----------------------------------------------------------------------------------
  /** Change the room (host only): lobby name, settings source, settings, level, password. */
  updateSettings(change: { name?: string; source?: SettingsSource; settings?: Partial<GameSettings>; level?: { code: string } | { name: string; settings?: Partial<GameSettings> } | null; password?: string }): boolean {
    return this.send({ type: 'settings', ...change });
  }

  /**
   * Remove a member (host only). `minutes`: 0 = removed only (may come back), n = kept out of this
   * room for n minutes, -1 or left out = for as long as the room lasts.
   */
  kick(memberId: string, minutes?: number): boolean {
    return this.send(minutes === undefined ? { type: 'kick', member: memberId } : { type: 'kick', member: memberId, minutes });
  }


  start(): boolean {
    return this.send({ type: 'start' });
  }

  end(): boolean {
    return this.send({ type: 'ended' });
  }

  // ---- game frames --------------------------------------------------------------------------------
  private frame(peer: number, bytes: Uint8Array): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || bytes.length + 1 > MAX_FRAME_BYTES + 1) return false;
    const out = new Uint8Array(bytes.length + 1);
    out[0] = peer;
    out.set(bytes, 1);
    this.ws.send(out);
    return true;
  }

  /** Host: to one member by peer number. */
  sendTo(peer: number, bytes: Uint8Array): boolean {
    return this.isHost && peer > 0 && peer < PEER_ALL && this.frame(peer, bytes);
  }

  /** Host: to every other member. */
  broadcast(bytes: Uint8Array): boolean {
    return this.isHost && this.frame(PEER_ALL, bytes);
  }

  /** Member: to the host. */
  sendToHost(bytes: Uint8Array): boolean {
    return !this.isHost && this.frame(0, bytes);
  }

  /** Bytes waiting to be sent (for backpressure when streaming a level snapshot). */
  get bufferedAmount(): number {
    return this.ws?.bufferedAmount ?? 0;
  }
}
