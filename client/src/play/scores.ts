/**
 * Kill tracking for the scoreboard: frags, deaths, current and best streak, and score per
 * combatant (the local player, NPCs and bots, and network players by id once rooms carry play).
 *
 * Rules, as in the period arena shooters:
 *  - a kill of an enemy: the killer +1 frag, +1 score, +1 streak (best streak kept);
 *  - a kill of a friend (same side, friendly fire on): the killer -1 frag and -1 score;
 *  - a death without a killer (lava, falling out of the world) or by one's own hand (own rocket):
 *    a suicide, -1 score;
 *  - the victim always gets +1 death, and its streak ends.
 *
 * Damage carries its attacker everywhere (`Combatant`, play/teams.ts); whoever deals the killing
 * blow calls `scores.kill(victim, killer, cause)`. The roster (who is listed, with name, look and
 * team) comes from sources registered with `scores.addSource()`, so the scoreboard lists figures
 * that have not scored yet too. `reset()` runs on entering play.
 */
import type { CharacterSpec } from '../character/spec';
import type { ColorOverride } from '../character/character';
import { Combatant, sameSide } from './teams';

export type DeathCause = 'weapon' | 'explosion' | 'lava' | 'fall' | 'world';

export interface ScoreLine {
  frags: number;
  deaths: number;
  suicides: number;
  streak: number;
  bestStreak: number;
  score: number;
  /** Flags captured (Capture the Flag). */
  captures: number;
}

/** One listed figure, as its source describes it now. */
export interface RosterEntry {
  /** combatantKey() of the figure. */
  key: string;
  name: string;
  /** A person (local or network) or an NPC / bot. */
  kind: 'player' | 'npc';
  /** Room-filling bot (marked "BOT"); other NPCs are marked "NPC". */
  bot?: boolean;
  local?: boolean;
  /** Team index, or null. */
  team: number | null;
  /** Weapon colour, RGB 0..255 (the name's colour off a team); null = white. */
  color: readonly number[] | null;
  /** The figure's look for its portrait. */
  look: { spec: CharacterSpec; override: ColorOverride | null } | null;
  /** Round-trip time in ms; null = "-" (local player, NPCs, no networking yet). */
  ping: number | null;
  /** ISO 3166-1 alpha-2 country code (lower case), or null for no flag. */
  country: string | null;
  /** Lying in pieces right now (the portrait dims). */
  dead?: boolean;
  /**
   * Known by name (kill lines) but not listed on the scoreboard or in the Players menu: zombies,
   * skeletons and other level NPCs. Only players and bots that play like them are listed
   * (play/npcs.ts listedOnScoreboard).
   */
  unlisted?: boolean;
}

export interface KillEvent {
  victim: string;
  killer: string | null;
  cause: DeathCause;
  suicide: boolean;
  teamkill: boolean;
}

/** A stable key for a combatant: 'local' for this player, 'p:<id>' for network players, 'npc:<id>'. */
export function combatantKey(c: Combatant): string {
  if (c.kind === 'npc') return `npc:${c.id ?? '?'}`;
  if (c.kind === 'player') return c.id === undefined || c.id === null || c.id === 'local' ? 'local' : `p:${c.id}`;
  return `world:${c.id ?? ''}`;
}

const blank = (): ScoreLine => ({ frags: 0, deaths: 0, suicides: 0, streak: 0, bestStreak: 0, score: 0, captures: 0 });
/** Score for a flag capture and for returning one's own dropped flag (Capture the Flag). */
export const CAPTURE_SCORE = 3;
export const RETURN_SCORE = 1;

export class Scores {
  private lines = new Map<string, ScoreLine>();
  private sources: (() => RosterEntry[])[] = [];
  /** Bumped on every change (the scoreboard redraws only then, or when the roster changes). */
  version = 0;
  /** The last kills, newest last (tests, a future kill feed). */
  readonly log: KillEvent[] = [];
  readonly listeners: ((e: KillEvent) => void)[] = [];

  /** Captures per team (Capture the Flag), red, blue, green, yellow. */
  readonly teamCaptures = [0, 0, 0, 0];

  reset() {
    this.lines.clear();
    this.log.length = 0;
    this.teamCaptures.fill(0);
    this.version++;
  }

  /** `key` captured a flag for `team`: +1 capture and CAPTURE_SCORE, +1 team capture. */
  capture(key: string, team: number) {
    const l = this.line(key);
    l.captures++;
    l.score += CAPTURE_SCORE;
    if (team >= 0 && team < 4) this.teamCaptures[team]++;
    this.version++;
  }

  /** `key` returned its team's dropped flag. */
  flagReturn(key: string) {
    this.line(key).score += RETURN_SCORE;
    this.version++;
  }

  /** The score line of a key (zeros if it has none yet). */
  get(key: string): ScoreLine {
    return this.lines.get(key) ?? blank();
  }

  private line(key: string): ScoreLine {
    let l = this.lines.get(key);
    if (!l) this.lines.set(key, (l = blank()));
    return l;
  }

  /** `victim` died; `killer` dealt the blow (null / a 'world' combatant = no killer). */
  kill(victim: Combatant, killer: Combatant | null | undefined, cause: DeathCause = 'weapon'): KillEvent {
    const vk = combatantKey(victim);
    const byWorld = !killer || killer.kind === 'world';
    const kk = byWorld ? null : combatantKey(killer!);
    const suicide = kk === null || kk === vk;
    const teamkill = !suicide && sameSide(killer!, victim);
    const v = this.line(vk);
    v.deaths++;
    v.streak = 0;
    if (suicide) {
      v.suicides++;
      v.score--;
    } else {
      const k = this.line(kk!);
      if (teamkill) {
        k.frags--;
        k.score--;
      } else {
        k.frags++;
        k.score++;
        k.streak++;
        k.bestStreak = Math.max(k.bestStreak, k.streak);
      }
    }
    const e: KillEvent = { victim: vk, killer: kk, cause: byWorld && killer?.id ? (String(killer.id) as DeathCause) : cause, suicide, teamkill };
    this.log.push(e);
    if (this.log.length > 100) this.log.shift();
    this.version++;
    for (const f of this.listeners) f(e);
    return e;
  }

  /** Register a roster source (called whenever the scoreboard refreshes). Returns a remover. */
  addSource(fn: () => RosterEntry[]): () => void {
    this.sources.push(fn);
    return () => (this.sources = this.sources.filter((s) => s !== fn));
  }

  /** Everyone listed, with their score lines (`all`: the unlisted level NPCs too, e.g. for names). */
  roster(all = false): (RosterEntry & ScoreLine)[] {
    const out: (RosterEntry & ScoreLine)[] = [];
    for (const s of this.sources) for (const r of s()) if (all || !r.unlisted) out.push({ ...r, ...this.get(r.key) });
    return out;
  }

  /**
   * Online member: take the host's score lines as they are (key -> [frags, deaths, suicides, streak,
   * best, score, captures]; the key '#tc' holds the team captures).
   */
  load(lines: Record<string, number[]>) {
    this.lines.clear();
    this.teamCaptures.fill(0);
    for (const [k, v] of Object.entries(lines)) {
      if (!Array.isArray(v)) continue;
      const n = (i: number) => (Number.isFinite(v[i]) ? Number(v[i]) : 0);
      if (k === '#tc') {
        for (let i = 0; i < 4; i++) this.teamCaptures[i] = n(i);
        continue;
      }
      this.lines.set(k, { frags: n(0), deaths: n(1), suicides: n(2), streak: n(3), bestStreak: n(4), score: n(5), captures: n(6) });
    }
    this.version++;
  }

  /** The score lines in the wire form load() reads. */
  table(): Record<string, number[]> {
    const t: Record<string, number[]> = Object.fromEntries([...this.lines].map(([k, l]) => [k, [l.frags, l.deaths, l.suicides, l.streak, l.bestStreak, l.score, l.captures]]));
    if (this.teamCaptures.some((c) => c)) t['#tc'] = this.teamCaptures.slice();
    return t;
  }

  /** Online member: a kill the host reported (log and listeners only; the lines come with load()). */
  note(e: KillEvent) {
    this.log.push(e);
    if (this.log.length > 100) this.log.shift();
    for (const f of this.listeners) f(e);
  }

  /** All score lines (tests). */
  dump(): Record<string, ScoreLine> {

    return Object.fromEntries([...this.lines].map(([k, v]) => [k, { ...v }]));
  }
}

/** The game's one score keeper. */
export const scores = new Scores();
