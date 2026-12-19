/**
 * Name rules shared by the game and the server (the server bundles this file too).
 *
 * Player, level and lobby names are letters and digits with single spaces between words, length
 * capped per kind. Server-assigned names ("Octabrikkian #0042" and others) are exempt from the charset.
 */

export type NameKind = 'player' | 'level' | 'lobby';

export const NAME_LIMITS: Record<NameKind, { min: number; max: number }> = {
  player: { min: 3, max: 20 },
  level: { min: 3, max: 32 },
  lobby: { min: 3, max: 32 },
};

export const DEFAULT_NAME_PREFIX = 'Octabrikkian #';
export const DEFAULT_NAME_RE = /^Octabrikkian #\d{4,}$/;

const WELL_FORMED = /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/;

/** The default name for a numeric player id: "Octabrikkian #0042". */
export function defaultName(id: number): string {
  return DEFAULT_NAME_PREFIX + String(Math.max(0, Math.floor(id))).padStart(4, '0');
}

/**
 * A typed name as the rules allow it: every other character dropped, runs of spaces made one,
 * trimmed, cut to the kind's length. Returns null if it is shorter than the minimum after that.
 */
export function cleanName(raw: unknown, kind: NameKind): string | null {
  const lim = NAME_LIMITS[kind];
  let s = String(raw ?? '')
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9 ]+/g, '')
    .replace(/ +/g, ' ')
    .trim();
  if (s.length > lim.max) s = s.slice(0, lim.max).trim();
  return s.length >= lim.min ? s : null;
}

/** Is this exactly a name the rules allow (no cleaning needed)? */
export function isWellFormedName(s: unknown, kind: NameKind): boolean {
  if (typeof s !== 'string') return false;
  const lim = NAME_LIMITS[kind];
  return s.length >= lim.min && s.length <= lim.max && WELL_FORMED.test(s);
}

