/**
 * Teams and who may hurt whom, for the player and (later) NPCs. Pure rules over GameSettings; the
 * settings in force are set by play/gameRules.ts, so other code (the NPC stream) can just call
 * `canDamage(attacker, victim)` / `damageAfterRules(...)` without holding the settings.
 *
 * Teams are numbered 0..3 = red, blue, green, yellow (DEFAULT_TEAM_COLORS order; spawn bricks use
 * the names in world/specials.ts TEAMS, where index 0 is 'neutral', so team i = TEAMS[i + 1]).
 */
import { DEFAULT_SETTINGS, GameSettings } from '../net/settings';
import { TEAMS, Team } from '../world/specials';

/** Someone or something that deals or takes damage. */
export interface Combatant {
  kind: 'player' | 'npc' | 'world';
  /** The local player itself (own rockets): never blocked by team rules or PvP off. */
  self?: boolean;
  /** Any id that tells players / NPCs apart (net peer id, NPC id). */
  id?: string | number;
  /** Team index 0..3, or null / undefined for none. */
  team?: number | null;
  /**
   * NPC side: 'player' = fights with the players (counts as its team, or as everyone's friend when
   * teams are off), 'hostile' = against everyone, 'neutral' = against no one in particular.
   */
  alignment?: 'player' | 'hostile' | 'neutral';
  /** Hostile NPCs: their faction (world/npcSpec.ts); hostile figures of different factions fight. */
  faction?: string;
}


export const TEAM_NAMES = ['Red', 'Blue', 'Green', 'Yellow'];
/** Arms, legs and hips of a team uniform. */
export const UNIFORM_BLACK: [number, number, number] = [27, 42, 53];

let active: GameSettings = DEFAULT_SETTINGS as GameSettings;
/** The settings in force (gameRules.ts keeps this current). */
export function activeSettings(): GameSettings {
  return active;
}
export function setActiveSettings(s: GameSettings) {
  active = s;
}

/** The spawn-brick team name for team index i (null = neutral). */
export function teamSpawnName(i: number | null | undefined): Team {
  return i === null || i === undefined || i < 0 ? 'neutral' : (TEAMS[i + 1] ?? 'neutral');
}

/** A team colour as RGB 0..255. */
export function teamRGB(i: number, s: GameSettings = active): [number, number, number] {
  const hex = s.teamColors[i] ?? '#808080';
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** True when a and b are on the same side (same team; player-aligned NPCs side with players). */
export function sameSide(a: Combatant, b: Combatant, s: GameSettings = active): boolean {
  const playerish = (c: Combatant) => c.kind === 'player' || (c.kind === 'npc' && c.alignment === 'player');
  if (!playerish(a) || !playerish(b)) return false;
  if (s.teams > 0) {
    const ta = a.team ?? null;
    const tb = b.team ?? null;
    if (ta !== null && tb !== null) return ta === tb;
    // a player-aligned NPC without a team is everyone's friend
    return (a.kind === 'npc' && ta === null) || (b.kind === 'npc' && tb === null);
  }
  // no teams: players are not one side against each other, but player-aligned NPCs are their friends
  return a.kind === 'npc' || b.kind === 'npc';
}

/** May `attacker` hurt `victim` under the settings (damage mode, PvP, friendly fire)? */
export function canDamage(attacker: Combatant, victim: Combatant, s: GameSettings = active): boolean {
  if (s.damageMode === 'none') return false;
  if (attacker.kind === 'world' || attacker.self) return true;
  if (s.damageMode === 'pvp-off' && attacker.kind === 'player' && victim.kind === 'player') return false;
  if (!s.friendlyFire && sameSide(attacker, victim, s)) return false;
  return true;
}

/** The damage actually taken: 0 when not allowed, scaled by the legacy high / one-hit modes. */
export function damageAfterRules(amount: number, attacker: Combatant, victim: Combatant, s: GameSettings = active): number {
  if (!canDamage(attacker, victim, s)) return 0;
  if (s.damageMode === 'high') return amount * 1.5;
  if (s.damageMode === 'one-hit' && attacker.kind !== 'world') return 1e6;
  return amount;
}

/** The team with the fewest members (ties: the lowest index), for automatic assignment. */
export function smallestTeam(counts: number[], teams: number): number {
  let best = 0;
  for (let i = 1; i < teams; i++) if ((counts[i] ?? 0) < (counts[best] ?? 0)) best = i;
  return best;
}
