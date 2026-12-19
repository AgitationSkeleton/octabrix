/**
 * Game types and the defaults each one sets for the other settings when picked in the settings
 * dialog (the fields stay editable afterwards). Labels for the dialog's lists live here too.
 */
import { CUBE_SKIES, GameSettings, GameType, DamageMode, NameplateMode, Privacy, SkyId } from '../net/settings';
import { FAMILY_LABELS, cubeSkies } from '../render/cubeSkies';
import { buildItems, itemId, weaponItems } from './hotbar';

export const GAME_TYPE_LABELS: [GameType, string][] = [
  ['build', 'Build'],
  ['combat', 'Combat: All Weapons'],
  ['swordfight', 'Combat: Swords Only'],
  ['rocket-arena', 'Combat: Rockets Only'],
  ['hangout', 'Hangout'],
  ['obstacle', 'Obstacle Course'],
  ['none', 'None (custom)'],
];
/** Older data may still carry these; shown only when set. */
export const LEGACY_GAME_TYPES: [GameType, string][] = [['no-items', 'No Items']];

export const DAMAGE_LABELS: [DamageMode, string][] = [
  ['normal', 'All: PvP and PvE'],
  ['pvp-off', 'PvP off'],
  ['none', 'Invincible'],
];
export const LEGACY_DAMAGE: [DamageMode, string][] = [
  ['high', 'High damage'],
  ['one-hit', 'One hit kills'],
];

export const SKY_LABELS: [SkyId, string][] = [
  ['day', 'Day'],
  ['morning', 'Morning'],
  ['sunset', 'Sunset'],
  ['night', 'Night'],
  ['overcast', 'Overcast'],
  ['space', 'Space'],
];

/**
 * The sky list for the settings dialog: the procedural skies, then the cube-map skies of
 * public/skies/index.json grouped by family (third field = option group label).
 */
export function skyOptions(current?: string): [SkyId, string, string?][] {
  const out: [SkyId, string, string?][] = SKY_LABELS.map(([id, label]) => [id, label]);
  for (const s of cubeSkies()) {
    if ((CUBE_SKIES as readonly string[]).includes(s.id)) out.push([s.id as SkyId, s.name, FAMILY_LABELS[s.family] ?? 'More skies']);
  }
  if (current && !out.some(([id]) => id === current)) out.push([current as SkyId, current]);
  return out;
}

export const NAMEPLATE_LABELS: [NameplateMode, string][] = [
  ['all', 'All'],
  ['players', 'Players only'],
  ['npcs', 'NPCs only'],
  ['none', 'None'],
];

export const PRIVACY_LABELS: [Privacy, string][] = [
  ['public', 'Public (listed)'],
  ['password', 'Password'],
  ['invite', 'Invite only'],
];

export const TEAM_LABELS: [number, string][] = [
  [0, 'Off'],
  [2, '2 teams: Red, Blue'],
  [3, '3 teams: + Green'],
  [4, '4 teams: + Yellow'],
];

/** Every building tool id players may get. */
export const buildIds = () => buildItems().map((i) => itemId(i.slot));
/** Every weapon id. */
export const weaponIds = () => weaponItems().map((i) => itemId(i.slot));
/** Blades: swords and beam sabers. */
export const swordIds = () => weaponIds().filter((id) => /sword|saber|cutlass/.test(id));
export const ROCKET_IDS = ['tool-rocket-launcher'];

/** Settings with a game type's defaults applied (a new object). */
export function applyGameType(s: GameSettings, type: GameType): GameSettings {
  const o: GameSettings = structuredClone(s);
  o.gameType = type;
  const set = (p: Partial<GameSettings>) => Object.assign(o, p);
  switch (type) {
    case 'build':
      set({ allowedItems: buildIds(), damageMode: 'pvp-off', saberAcrobatics: true, spawnProtection: 3, teams: 0 });
      break;
    case 'combat':
      set({ allowedItems: weaponIds(), damageMode: 'normal', saberAcrobatics: true, spawnProtection: 3 });
      break;
    case 'swordfight':
      set({ allowedItems: swordIds(), damageMode: 'normal', saberAcrobatics: true, spawnProtection: 3 });
      break;
    case 'rocket-arena':
      set({ allowedItems: ROCKET_IDS.slice(), damageMode: 'normal', saberAcrobatics: false, spawnProtection: 3 });
      break;
    case 'hangout':
      set({ allowedItems: [], damageMode: 'none', spawnProtection: 0, teams: 0 });
      break;
    case 'obstacle':
      set({ allowedItems: [], damageMode: 'pvp-off', saberAcrobatics: false, spawnProtection: 0, teams: 0 });
      break;
    case 'no-items':
      set({ allowedItems: [] });
      break;
    case 'none':
      break;
  }
  return o;
}
