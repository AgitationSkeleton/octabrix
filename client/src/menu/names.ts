/**
 * Player, level and lobby names: letters, digits and single spaces only, length-capped
 * (docs/PLAN-M4.md, "Text entry").
 */

export const NAME_MAX = 20;

/** Keep A-Z, a-z, 0-9 and single spaces; trim; cap the length. */
export function cleanName(raw: string, max = NAME_MAX): string {
  return raw
    .replace(/[^A-Za-z0-9 ]+/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ +/, '')
    .slice(0, max)
    .trimEnd();
}

/** For live typing: like cleanName but keeps one trailing space so words can be typed. */
export function cleanTyping(raw: string, max = NAME_MAX): string {
  return raw
    .replace(/[^A-Za-z0-9 ]+/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ +/, '')
    .slice(0, max);
}

export function isValidName(s: string, max = NAME_MAX): boolean {
  return s.length > 0 && s === cleanName(s, max);
}

const PLAYER_NAME_KEY = 'octabrix.playerName.v1';

/** The player's chosen name, or null for the server-numbered default ("Octabrikkian #NNNN"). */
export function storedPlayerName(): string | null {
  const s = localStorage.getItem(PLAYER_NAME_KEY);
  return s && isValidName(s) ? s : null;
}

/** Whether the player set a name themselves (hosting and uploading need one). */
export function hasChosenName(): boolean {
  return !!storedPlayerName();
}

/** Save a name; an empty (or invalid) name goes back to the numbered default. */
export function setPlayerName(name: string) {
  const c = cleanName(name);
  if (c) localStorage.setItem(PLAYER_NAME_KEY, c);
  else localStorage.removeItem(PLAYER_NAME_KEY);
}

export function defaultPlayerName(n: number): string {
  return `Octabrikkian #${String(n).padStart(4, '0')}`;
}

/**
 * In a lobby or an online game the name is fixed: other players already know you by it. It can be
 * changed again after leaving (disconnecting).
 */
let onlineSession = false;
export function setOnlineSession(on: boolean) {
  onlineSession = on;
}
export function inOnlineSession(): boolean {
  return onlineSession;
}
