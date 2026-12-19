/**
 * Special bricks: behaviour presets in place of scripting (PLAN.md §4).
 *
 * A special brick is an ordinary brick record with a `kind` and a small property bag (`props`).
 * Everything here is data: the property schema drives the Configure panel, the defaults fill in
 * missing values when a level is loaded, and play/specials.ts implements the behaviour.
 *
 * Solidity (`solid: false` = players walk through it) and opacity apply to every brick, special or not.
 */
import type { Brick, BrickData } from './brick';
import { NPC_FIELDS, WAYPOINT_FIELDS } from './npcSpec';

export type SpecialKind = 'spawn' | 'lava' | 'water' | 'seat' | 'pickup' | 'teleporter' | 'jumppad' | 'healpad' | 'npc' | 'waypoint' | 'flagstand';
export const SPECIAL_KINDS: SpecialKind[] = ['spawn', 'lava', 'water', 'seat', 'pickup', 'teleporter', 'jumppad', 'healpad', 'npc', 'waypoint', 'flagstand'];

export type PropValue = number | string | boolean;
export type SpecialProps = Record<string, PropValue>;

export const TEAMS = ['neutral', 'red', 'blue', 'green', 'yellow'] as const;
export type Team = (typeof TEAMS)[number];
/** Emblem colours per team (sRGB 0..1), same order as TEAMS. */
export const TEAM_RGB: [number, number, number][] = [
  [0.16, 0.17, 0.2],
  [0.9, 0.12, 0.08],
  [0.1, 0.35, 0.95],
  [0.12, 0.75, 0.2],
  [1.0, 0.85, 0.1],
];

export interface PropField {
  key: string;
  label: string;
  /** 'outfit': a CharacterSpec as JSON (the NPC appearance editor, ui/npcPanel.ts). */
  type: 'number' | 'choice' | 'bool' | 'item' | 'outfit';
  default: PropValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: PropValue; label: string }[];
  hint?: string;
  /** Checkboxes next to each other with the same group are drawn as one row under this heading. */
  group?: string;
}

export const KIND_LABEL: Record<SpecialKind, string> = {
  spawn: 'Spawn Point',
  lava: 'Lava',
  water: 'Water',
  seat: 'Vehicle Seat',
  pickup: 'Item Pickup',
  teleporter: 'Teleporter',
  jumppad: 'Jump Pad',
  healpad: 'Health Pad',
  npc: 'NPC Spawner',
  waypoint: 'NPC Waypoint',
  flagstand: 'Flag Stand',
};

/** The teams a flag stand can belong to (no neutral flags). */
export const FLAG_TEAMS = ['red', 'blue', 'green', 'yellow'] as const;
/**
 * Flag colours offered in Configure: 'team' (the team's colour from the game settings) or a fixed
 * colour. Hex values so the server's choice check (levelcheck.js) needs nothing new.
 */
export const FLAG_COLORS: { value: string; label: string }[] = [
  { value: 'team', label: 'Team colour' },
  { value: '#c4281c', label: 'Red' },
  { value: '#0d69ac', label: 'Blue' },
  { value: '#287f47', label: 'Green' },
  { value: '#f5cd30', label: 'Yellow' },
  { value: '#da8541', label: 'Orange' },
  { value: '#6b327c', label: 'Purple' },
  { value: '#e8bac8', label: 'Pink' },
  { value: '#6ec3e6', label: 'Light blue' },
  { value: '#a4bd47', label: 'Lime' },
  { value: '#f2f3f3', label: 'White' },
  { value: '#1b2a35', label: 'Black' },
  { value: '#7c5c46', label: 'Brown' },
];

const FACING = [
  { value: 0, label: 'South (+Z)' },
  { value: 1, label: 'East (+X)' },
  { value: 2, label: 'North (-Z)' },
  { value: 3, label: 'West (-X)' },
];

export const KIND_FIELDS: Record<SpecialKind, PropField[]> = {
  spawn: [
    { key: 'team', label: 'Team', type: 'choice', default: 'neutral', options: TEAMS.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) })) },
    { key: 'destructible', label: 'Destructible', type: 'bool', default: false, hint: 'Explosions can knock it out.' },
  ],
  lava: [
    { key: 'damage', label: 'Damage', type: 'number', default: 60, min: 0, max: 1000, step: 5, unit: 'per second', hint: '100 or more kills almost at once.' },
    { key: 'instakill', label: 'Instant kill', type: 'bool', default: false, hint: 'Touching it kills at once (spawn protection and no-damage game types still protect).' },
    { key: 'undulo', label: 'Undulation', type: 'number', default: 0.5, min: 0, max: 1, step: 0.05, hint: 'How much the surface heaves.' },
    { key: 'glow', label: 'Luminescence', type: 'number', default: 1, min: 0, max: 1, step: 0.05, hint: '1 = glows in the dark, 0 = lit like plastic.' },
  ],
  water: [
    { key: 'undulo', label: 'Undulation', type: 'number', default: 0.35, min: 0, max: 1, step: 0.05 },
    { key: 'swim', label: 'Swim speed', type: 'number', default: 0.55, min: 0.1, max: 1, step: 0.05, unit: 'x walk' },
  ],
  seat: [
    { key: 'mode', label: 'Drives as', type: 'choice', default: 'car', options: [
      { value: 'car', label: 'Car' },
      { value: 'plane', label: 'Plane' },
      { value: 'boat', label: 'Boat' },
      { value: 'none', label: 'Passenger (does not drive)' },
    ], hint: 'Drives the loose build the seat is part of (W/S, A/D; plane: E/Q pitch). Jump to get up.' },
    { key: 'dir', label: 'Facing', type: 'choice', default: 0, options: FACING },
  ],
  pickup: [
    { key: 'item', label: 'Item', type: 'item', default: 'tool-sword' },
    { key: 'respawn', label: 'Regenerates after', type: 'number', default: 15, min: 0, max: 600, step: 1, unit: 's' },
  ],
  teleporter: [
    { key: 'role', label: 'Role', type: 'choice', default: 'entrance', options: [
      { value: 'entrance', label: 'Entrance' },
      { value: 'exit', label: 'Exit' },
      { value: 'both', label: 'Both ways' },
    ] },
    { key: 'channel', label: 'Channel', type: 'number', default: 1, min: 0, max: 999, step: 1, hint: 'Entrances send you to an exit on the same channel.' },
    { key: 'show', label: 'Visible in play', type: 'bool', default: false, hint: 'Off: only a faint shimmer in play mode.' },
    { key: 'flash', label: 'Flash', type: 'bool', default: true, hint: 'A brief flash here when someone teleports from or to this pad.' },
    { key: 'particles', label: 'Particles', type: 'bool', default: true, hint: 'A burst of sparks here when someone teleports from or to this pad.' },
  ],
  jumppad: [{ key: 'force', label: 'Force', type: 'number', default: 110, min: 10, max: 600, step: 5, unit: 'studs/s' }],
  healpad: [
    { key: 'heal', label: 'Heals', type: 'number', default: 50, min: 1, max: 100, step: 1, unit: 'health' },
    { key: 'cooldown', label: 'Cooldown', type: 'number', default: 10, min: 0, max: 600, step: 1, unit: 's' },
  ],
  npc: NPC_FIELDS,
  waypoint: WAYPOINT_FIELDS,
  flagstand: [
    { key: 'team', label: 'Team', type: 'choice', default: 'red', options: FLAG_TEAMS.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) })), hint: "Its flag belongs to this team, and the team's carriers capture here." },
    { key: 'flagColor', label: 'Flag colour', type: 'choice', default: 'team', options: FLAG_COLORS, hint: "Team colour follows the game settings' team colours." },
  ],
};

export function defaultProps(kind: SpecialKind): SpecialProps {
  const p: SpecialProps = {};
  for (const f of KIND_FIELDS[kind]) p[f.key] = f.default;
  return p;
}

/** Bricks of these kinds are walk-through unless the author says otherwise. */
export function defaultSolid(kind: SpecialKind | undefined): boolean {
  return kind !== 'water' && kind !== 'teleporter' && kind !== 'npc' && kind !== 'waypoint';
}

/**
 * New bricks of these kinds are anchored (the Placer, the Copier and Configure all default to it):
 * a loose lava pool or teleporter would fall over or slide away in play. Only the vehicle templates
 * are placed loose, and a seat copied or configured inside a loose build keeps its loose flag so the
 * build still drives.
 */
export function anchorsByDefault(kind: SpecialKind | undefined): boolean {
  return kind !== undefined && isSpecialKind(kind);
}

export function isSpecialKind(k: unknown): k is SpecialKind {
  return typeof k === 'string' && (SPECIAL_KINDS as string[]).includes(k);
}

/** A property of a special brick, falling back to the schema default. */
export function prop<T extends PropValue>(b: Pick<Brick, 'kind' | 'props'>, key: string): T {
  const v = b.props?.[key];
  if (v !== undefined) return v as T;
  const f = b.kind ? KIND_FIELDS[b.kind].find((x) => x.key === key) : undefined;
  return (f?.default ?? 0) as T;
}

export function isSolid(b: Pick<Brick, 'solid'>): boolean {
  return b.solid !== false;
}

/** Explosions skip walk-through bricks and indestructible ones (spawns unless set destructible, flag stands). */
export function isDestructible(b: Pick<Brick, 'kind' | 'props' | 'solid'>): boolean {
  if (!isSolid(b)) return false;
  if (b.kind === 'spawn') return prop<boolean>(b, 'destructible') === true;
  if (b.kind === 'flagstand') return false;
  return true;
}

/** Copy of a property bag with keys sorted, so equal bags serialise identically. */
export function cloneProps(p: SpecialProps | undefined): SpecialProps {
  const out: SpecialProps = {};
  if (!p) return out;
  for (const k of Object.keys(p).sort()) {
    const v = p[k];
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/**
 * Shader effect for a brick's mesh (aFx attribute): x = effect code, y = parameter, z = glow.
 * 0 none, 1 lava (y = undulation amplitude in studs), 2 water (y = amplitude), 3 teleporter
 * (y = 1 if visible in play), 4 jump pad, 5 spawn (y = team index), 6 editor-only marker (NPC
 * spawners and waypoints: hidden in play mode).
 */
export function fxOf(b: Pick<Brick, 'kind' | 'props'>): [number, number, number] | null {
  switch (b.kind) {
    case 'lava':
      return [1, 0.4 * clamp01(prop<number>(b, 'undulo')), clamp01(prop<number>(b, 'glow'))];
    case 'water':
      return [2, 0.4 * clamp01(prop<number>(b, 'undulo')), 0];
    case 'teleporter':
      return [3, prop<boolean>(b, 'show') ? 1 : 0, 0.7];
    case 'jumppad':
      return [4, 0, 0.5];
    case 'spawn':
      return [5, Math.max(0, TEAMS.indexOf(prop<string>(b, 'team') as Team)), 0.4];
    case 'npc':
    case 'waypoint':
      return [6, 0, 0];
    default:
      return null;
  }
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number(v) || 0));

/** Face index the seat looks along (0 +Z, 1 +X, 2 -Z, 3 -X) as a figure facing angle. */
export function facingOfDir(dir: number): number {
  return [0, Math.PI / 2, Math.PI, -Math.PI / 2][dir & 3];
}

/** A brick turned a quarter turn (+X to +Z) keeps its seat facing the same way relative to it. */
export function rotateSpecialQuarter(b: BrickData) {
  if ((b.kind === 'seat' || b.kind === 'npc') && b.props) b.props.dir = ((Number(b.props.dir) || 0) + 3) & 3;
}
