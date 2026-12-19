/**
 * NPC spawners as special bricks: the property schema (drives the Configure panel and the level
 * format through world/specials.ts) and the per-type defaults. Data only: this module is also
 * bundled into the mesh worker (through specials.ts), so it must not pull in figures or three.js.
 *
 * An NPC spawner is a thin walk-through marker plate (kind 'npc'): the figure stands on it in edit
 * mode and spawns there in play mode (the marker itself is hidden while playing). Patrol routes are
 * waypoint markers (kind 'waypoint') sharing a route number; the NPC visits them in id order.
 *
 * The figure's look is `outfit`: a CharacterSpec as JSON, or '' for the type's built-in look
 * (zombie / skeleton) or the default figure (bot / NPC). `weapon` is what it holds ('' = nothing).
 */
import type { PropField, SpecialProps } from './specials';
import { SAFE_CHAT_TREE, PhraseNode } from '../net/safeChat';

export const NPC_TYPES = ['zombie', 'skeleton', 'bot', 'npc'] as const;
export type NpcType = (typeof NPC_TYPES)[number];
export const NPC_TYPE_LABEL: Record<NpcType, string> = { zombie: 'Zombie', skeleton: 'Skeleton', bot: 'Bot', npc: 'NPC' };

export type Alignment = 'enemy' | 'neutral' | 'player';
export type Targeting = 'players' | 'enemies' | 'none';
export type Patrol = 'stand' | 'wander' | 'route' | 'backforth';
/**
 * Which side a hostile figure is on among the hostile ones: two hostile figures fight when their
 * factions differ, or when either is a lone wolf ('ffa'). 'auto' follows the character: zombies
 * and skeletons are the undead, bots are bots, NPCs are townsfolk. Player-aligned and neutral
 * figures keep their own rules (player-aligned fight every hostile one; nobody fights neutral).
 */
export type Faction = 'auto' | 'undead' | 'bots' | 'bandits' | 'beasts' | 'folk' | 'ffa';
export const FACTIONS: Faction[] = ['auto', 'undead', 'bots', 'bandits', 'beasts', 'folk', 'ffa'];
/** The faction a figure fights for (auto resolved by its character). */
export function factionOf(f: unknown, type: NpcType): Exclude<Faction, 'auto'> {
  const v = FACTIONS.includes(f as Faction) ? (f as Faction) : 'auto';
  if (v !== 'auto') return v;
  return type === 'zombie' || type === 'skeleton' ? 'undead' : type === 'bot' ? 'bots' : 'folk';
}

/** Weapons an NPC can hold (catalogue ids; the hotbar list is filtered by level rules, this is not). */
export const NPC_WEAPONS: { value: string; label: string }[] = [
  { value: '', label: 'None (fists / claws)' },
  { value: 'tool-sword', label: 'Sword' },
  { value: 'tool-cutlass', label: 'Cutlass' },
  { value: 'tool-beam-saber', label: 'Beam Saber' },
  { value: 'tool-double-beam-saber', label: 'Double Beam Saber' },
  { value: 'tool-megaphone-blaster', label: 'Megaphone Blaster' },
  { value: 'tool-rocket-launcher', label: 'Rocket Launcher' },
];

/** Safe Chat phrases an NPC can say (leaves of the fixed tree), plus "nothing". */
function phraseOptions(): { value: string; label: string }[] {
  const out = [{ value: '', label: '(says nothing)' }];
  const walk = (nodes: PhraseNode[], prefix: string) => {
    for (const n of nodes) {
      if (n.children) {
        if (n.say) out.push({ value: n.id, label: `${n.text}: ${n.say}` });
        walk(n.children, n.text);
      } else out.push({ value: n.id, label: prefix ? `${prefix}: ${n.text}` : n.text });
    }
  };
  walk(SAFE_CHAT_TREE, '');
  return out;
}

/**
 * Per-NPC switches for the special bricks that act on it (Configure, a row of checkboxes). 'move'
 * is moving brick builds carrying it (platforms, conveyors built with motors), the nearest thing the
 * game has to conveyor belts.
 */
export const NPC_SPECIAL_FLAGS = [
  { key: 'fxLava', label: 'Lava', what: 'lava' },
  { key: 'fxWater', label: 'Water', what: 'water' },
  { key: 'fxHeal', label: 'Health pads', what: 'healpad' },
  { key: 'fxTele', label: 'Teleporters', what: 'teleporter' },
  { key: 'fxJump', label: 'Jump pads', what: 'jumppad' },
  { key: 'fxMove', label: 'Moving bricks', what: 'move' },
  { key: 'fxPickup', label: 'Pickups', what: 'pickup' },
] as const;
export type NpcSpecialWhat = (typeof NPC_SPECIAL_FLAGS)[number]['what'];

const FACING = [
  { value: 0, label: 'South (+Z)' },
  { value: 1, label: 'East (+X)' },
  { value: 2, label: 'North (-Z)' },
  { value: 3, label: 'West (-X)' },
];

export const NPC_FIELDS: PropField[] = [
  { key: 'type', label: 'Character', type: 'choice', default: 'zombie', options: NPC_TYPES.map((t) => ({ value: t, label: NPC_TYPE_LABEL[t] })), hint: 'Zombies claw, skeletons swing a cutlass, bots fight with any weapon, NPCs mostly stroll.' },
  { key: 'outfit', label: 'Appearance', type: 'outfit', default: '' },
  { key: 'weapon', label: 'Weapon', type: 'choice', default: '', options: NPC_WEAPONS },
  { key: 'health', label: 'Health', type: 'number', default: 100, min: 1, max: 10000, step: 5 },
  { key: 'align', label: 'Alignment', type: 'choice', default: 'enemy', options: [
    { value: 'enemy', label: 'Enemy' },
    { value: 'neutral', label: 'Neutral' },
    { value: 'player', label: 'Player-aligned' },
  ], hint: 'Player-aligned figures fight on the players\' side; nobody targets neutral ones.' },
  { key: 'team', label: 'Team', type: 'choice', default: 'none', options: [
    { value: 'none', label: 'None' },
    { value: 'red', label: 'Team 1 (Red)' },
    { value: 'blue', label: 'Team 2 (Blue)' },
    { value: 'green', label: 'Team 3 (Green)' },
    { value: 'yellow', label: 'Team 4 (Yellow)' },
  ], hint: 'When the level has teams: wears the team uniform, blades and shots in the team colour, and sides with that team.' },
  { key: 'target', label: 'Attacks', type: 'choice', default: 'players', options: [
    { value: 'players', label: 'Players and their allies' },
    { value: 'enemies', label: 'Enemy figures only' },
    { value: 'none', label: 'Nobody' },
  ], hint: 'Never its own side. Level-wide "No Target" (Edit menu) spares players.' },
  { key: 'faction', label: 'Faction', type: 'choice', default: 'auto', options: [
    { value: 'auto', label: 'By character (undead / bots / townsfolk)' },
    { value: 'undead', label: 'Undead' },
    { value: 'bots', label: 'Bots' },
    { value: 'bandits', label: 'Bandits' },
    { value: 'beasts', label: 'Beasts' },
    { value: 'folk', label: 'Townsfolk' },
    { value: 'ffa', label: 'Lone wolf (fights every figure)' },
  ], hint: 'Enemy figures of different factions fight each other (zombies against bots, by default). Lone wolves fight everyone.' },

  { key: 'range', label: 'Sight range', type: 'number', default: 40, min: 4, max: 200, step: 1, unit: 'studs', hint: 'Needs a clear line of sight; gives up at twice this.' },
  { key: 'patrol', label: 'Patrol', type: 'choice', default: 'wander', options: [
    { value: 'stand', label: 'Stand guard' },
    { value: 'wander', label: 'Wander in radius' },
    { value: 'route', label: 'Follow waypoints' },
    { value: 'backforth', label: 'Back and forth' },
  ] },
  { key: 'radius', label: 'Radius / distance', type: 'number', default: 12, min: 1, max: 200, step: 1, unit: 'studs', hint: 'Wander radius, or how far back and forth goes (along its facing).' },
  { key: 'route', label: 'Waypoint route', type: 'number', default: 1, min: 0, max: 999, step: 1, hint: 'Visits the NPC Waypoints with this route number in order.' },
  { key: 'dir', label: 'Facing', type: 'choice', default: 0, options: FACING },
  { key: 'speed', label: 'Speed', type: 'number', default: 6, min: 1, max: 40, step: 1, unit: 'studs/s', hint: 'The player runs at 16.' },
  { key: 'damage', label: 'Damage', type: 'number', default: 15, min: 0, max: 1000, step: 1, unit: 'per hit' },
  { key: 'respawn', label: 'Respawn', type: 'bool', default: false },
  { key: 'respawnDelay', label: 'Respawn after', type: 'number', default: 10, min: 0, max: 600, step: 1, unit: 's' },
  { key: 'line', label: 'Says', type: 'choice', default: '', options: phraseOptions(), hint: 'A Safe Chat line shown when a player comes close.' },
  { key: 'regen', label: 'Heals over time', type: 'choice', default: 'level', options: [
    { value: 'level', label: 'Like players (Level Settings)' },
    { value: 'on', label: 'At its own rate' },
    { value: 'off', label: 'Never' },
  ], hint: 'Passive healing while alive. "Like players" follows the level\'s health regeneration setting.' },
  { key: 'regenRate', label: 'Healing rate', type: 'number', default: 1, min: 0.1, max: 100, step: 0.5, unit: 'health/s', hint: 'Used with "At its own rate".' },
  // which special bricks act on it (play/npcs.ts npcSpecials); all on by default
  ...NPC_SPECIAL_FLAGS.map((f): PropField => ({ key: f.key, label: f.label, type: 'bool', default: true, group: 'Special bricks that affect it' })),
];

export const WAYPOINT_FIELDS: PropField[] = [
  { key: 'route', label: 'Route', type: 'number', default: 1, min: 0, max: 999, step: 1, hint: 'NPCs set to follow waypoints visit every waypoint of their route, in the order placed.' },
  { key: 'wait', label: 'Wait here', type: 'number', default: 0, min: 0, max: 60, step: 0.5, unit: 's' },
];

/** Per-type defaults laid over the schema defaults (the Placer presets use these). */
export const NPC_TYPE_DEFAULTS: Record<NpcType, SpecialProps> = {
  zombie: { type: 'zombie', weapon: '', align: 'enemy', target: 'players', patrol: 'wander', speed: 6, damage: 15, health: 100 },
  skeleton: { type: 'skeleton', weapon: 'tool-cutlass', align: 'enemy', target: 'players', patrol: 'wander', speed: 7, damage: 20, health: 100 },
  bot: { type: 'bot', weapon: 'tool-sword', align: 'enemy', target: 'players', patrol: 'wander', speed: 12, damage: 20, health: 100 },
  npc: { type: 'npc', weapon: '', align: 'neutral', target: 'none', patrol: 'wander', speed: 5, damage: 10, health: 100, line: 'greet.hello', radius: 8 },
};

/** Team field value -> team index 0..3, or -1 for none. */
export const NPC_TEAM_VALUES = ['red', 'blue', 'green', 'yellow'];
export function npcTeamIndex(v: unknown): number {
  return NPC_TEAM_VALUES.indexOf(String(v));
}

export function isNpcType(t: unknown): t is NpcType {
  return typeof t === 'string' && (NPC_TYPES as readonly string[]).includes(t);
}
