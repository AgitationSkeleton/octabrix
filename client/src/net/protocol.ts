/**
 * The wire protocol with the Octabrix server (server/src/*.js): shapes of replies and room
 * messages. Kept in step with the server by hand; the server's own headers are the reference.
 */
import type { GameSettings, GameType, Privacy, SettingsSource } from './settings';

export interface Identity {
  token: string;
  id: number;
  name: string;
  /** true once the player picked a name that passed the filter (needed to host and upload). */
  named: boolean;
  /** ISO country code from the server (CF-IPCountry), or null if it did not know. */
  country?: string | null;
  /** The name key sent with the current name (client side only: a pasted key means sending the name again). */
  nameKeySent?: string;
}

export interface LevelRef {
  /** 8-character share code, or null for the host's own unshared level. */
  code: string | null;
  name: string;
}

export interface LobbyEntry {
  code: string;
  name: string;
  hostName: string;
  access: Privacy;
  players: number;
  maxPlayers: number;
  gameType: GameType;
  teams: number;
  /** Capture the Flag is on (older servers leave it out). */
  ctf?: boolean;
  level: LevelRef | null;
  inGame: boolean;
  created: number;
}

export interface RoomInfo {
  exists: true;
  code: string;
  name: string;
  privacy: Privacy;
  needsPassword: boolean;
  players: number;
  maxPlayers: number;
  gameType: GameType;
  level: LevelRef | null;
  phase: RoomPhase;
}

export type RoomPhase = 'lobby' | 'playing';

export interface MemberView {
  id: string;
  /** The player's number ("Octabrikkian #0042" is 42). */
  player: number;
  name: string;
  peer: number;
  team: number | null;
  connected: boolean;
  rtt: number;
  host: boolean;
  /** Ready for the start (the host always is). */
  ready: boolean;
  /** ISO country code (CF-IPCountry when they connected), or null: the scoreboard's flag. */
  country?: string | null;
}

export interface RoomView {
  code: string;
  name: string;
  host: string | null;
  phase: RoomPhase;
  source: SettingsSource;
  settings: GameSettings;
  level: LevelRef | null;
  hasPassword: boolean;
  members: MemberView[];
  version: number;
}

export type LevelFormat = 'octb' | 'json';
export type LevelStatus = 'pending' | 'approved' | 'rejected';

export interface LevelCard {
  code: string;
  name: string;
  /** A line or two about the level ('' for none). */
  description?: string;
  author: string;
  authorId: number;
  format: LevelFormat;
  size: number;
  bricks: number;
  thumb: boolean;
  gameType: GameType | null;
  settings: GameSettings | null;
  plays: number;
  created: number;
  updated: number;
  /** The level has scripts (Scripted); false or missing: Brick-Built. */
  scripted?: boolean;
  /** Only on the player's own levels. */
  status?: LevelStatus;
  mine?: boolean;
}

export interface LevelPage {
  levels: LevelCard[];
  page: number;
  more: boolean;
}

/** Messages the room sends. */
export type ServerMessage =
  | { type: 'welcome'; you: string; peer: number; room: RoomView }
  | { type: 'room'; room: RoomView }
  | { type: 'pong'; t: number }
  | { type: 'joined'; member: string; name: string }
  | { type: 'left'; member: string; name: string; why?: string }
  | { type: 'host'; member: string; name: string; from: string }
  | { type: 'say'; from: string; name: string; phrase: string }
  | { type: 'emote'; from: string; emote: string }
  | { type: 'rtc'; from: string; data: unknown }
  | { type: 'phase'; phase: RoomPhase }
  | { type: 'error'; reason: string; message?: string }
  | { type: 'kicked'; minutes?: number; left?: number }

  | { type: 'bye'; reason: string };

/** WebSocket close codes the room uses. */
export const CLOSE = {
  NORMAL: 4000,
  PASSWORD: 4001,
  FULL: 4002,
  KICKED: 4003,
  SILENT: 4004,
  IDENTITY: 4005,
  RATE: 4007,
  BUSY: 4008,
  UNAVAILABLE: 4009,
  NOT_OPEN: 4010,
} as const;

/** Binary frames: the first byte is a peer number; 255 from the host means everyone. */
export const PEER_HOST = 0;
export const PEER_ALL = 255;
export const MAX_FRAME_BYTES = 16448;
