/**
 * Level templates offered by Build a Level. Each one is a deterministic generator: the same
 * options (and seed) always build the same level, game settings included (world.settings: game
 * type, teams, allowed items, sky and time of day), which are saved with the level.
 */
import { World } from '../world';
import { Col, DEFAULT_PALETTE } from '../palette';
import { CtfSettings, GameSettings, GameType, validateSettings } from '../../net/settings';
import { applyGameType } from '../../play/gameTypes';
import { buildTestWorld } from '../testWorld';
import { baseplate, voidWorld, BASEPLATE_MIN, BASEPLATE_MAX } from './baseplate';
import { house } from './house';
import { castle } from './castle';
import { swordPlatforms } from './platforms';
import { canyon } from './canyon';
import { tropicalIsland } from './island';
import { obstacleCourse } from './obstacle';
import { fourCorners, triKeep, twinForts } from './ctfMaps';

export interface TemplateOptions {
  /** Baseplate edge length in studs. */
  size: number;
  /** Palette index of the baseplate. */
  color: number;
  /** Layout variation for the generated templates (1 = the reference layout). */
  seed?: number;
}

/** Options a template shows in Build a Level. */
export type TemplateField = 'size' | 'color' | 'seed';

export interface TemplateMeta {
  /** Spawn points the template places. */
  spawns: number;
  /** Rough brick count with the default options (the real count is world.bricks.size). */
  bricks: number;
  /** The level settings the template sets (on top of the game type's defaults). */
  settings?: { gameType: GameType } & Partial<GameSettings>;
}

export interface LevelTemplate {
  id: string;
  name: string;
  blurb: string;
  available: boolean;
  /** Options shown under the template list. */
  fields: TemplateField[];
  build?: (o: TemplateOptions) => World;
  meta?: TemplateMeta;
}

export const BASEPLATE_SIZES = [32, 64, 128, 256, 512];
export { BASEPLATE_MIN, BASEPLATE_MAX };
export const BASEPLATE_COLORS: number[] = [Col.Grass, Col.Green, Col.DarkGray, Col.LightGray, Col.White, Col.Tan, Col.Sky, Col.Blue, Col.Red, Col.Yellow, Col.Black, Col.Brown];
export const paletteName = (i: number) => DEFAULT_PALETTE[i]?.name ?? '?';
export const seedOf = (o: Partial<TemplateOptions>) => Math.max(1, Math.floor(Number(o.seed) || 1));

export { baseplate };

/** Level settings for a template: the game type's defaults (as the settings dialog applies them), then the extras. */
export function templateSettings(gameType: GameType, extra: Partial<GameSettings> = {}): GameSettings {
  return validateSettings({ ...applyGameType(validateSettings(null), gameType), ...extra });
}

/** Wrap a generator so the world it builds carries the template's settings. */
function withSettings(meta: TemplateMeta, gen: (o: TemplateOptions) => World): (o: TemplateOptions) => World {
  return (o) => {
    const w = gen(o);
    if (meta.settings) {
      const { gameType, ...extra } = meta.settings;
      w.settings = templateSettings(gameType, extra);
    }
    return w;
  };
}

function template(t: Omit<LevelTemplate, 'build' | 'available'> & { meta: TemplateMeta; gen: (o: TemplateOptions) => World }): LevelTemplate {
  const { gen, ...rest } = t;
  return { ...rest, available: true, build: withSettings(t.meta, gen) };
}
export { lastBuildStats } from './builder';

export const TEMPLATES: LevelTemplate[] = [
  {
    id: 'baseplate',
    name: 'Baseplate',
    blurb: 'One big empty baseplate. Pick its size (or type your own) and colour.',
    available: true,
    fields: ['size', 'color'],
    build: baseplate,
    meta: { spawns: 0, bricks: 1 },
  },
  {
    id: 'void',
    name: 'Void',
    blurb: 'Nothing at all: build from scratch in empty space. (In play there is nothing to stand on until you build it.)',
    available: true,
    fields: [],
    build: () => voidWorld(),
    meta: { spawns: 0, bricks: 0 },
  },
  {
    id: 'test-world',
    name: 'Test World',
    blurb: 'The original test level: a house, a tower, a car, scattered bricks and a lamp post.',
    available: true,
    fields: [],
    build: () => buildTestWorld(),
    meta: { spawns: 0, bricks: 432 },
  },
  template({
    id: 'house',
    name: 'House',
    blurb: 'A furnished house with a garden path, trees, a car in the driveway, a pile of bricks to build with and a playground: slide, swings, seesaw, sandbox and climbing frame.',
    fields: ['seed'],
    gen: (o) => house(seedOf(o)),
    meta: { spawns: 1, bricks: 759, settings: { gameType: 'build', sky: 'day', timeOfDay: { mode: 'static', hour: 11, minutesPerDay: 20 } } },
  }),
  template({
    id: 'castle',
    name: 'Castle',
    blurb: 'A walled castle with corner towers, a keep, a moat and a drawbridge, in a ring of mountains.',
    fields: ['seed'],
    gen: (o) => castle(seedOf(o)),
    meta: { spawns: 3, bricks: 1708, settings: { gameType: 'build', sky: 'morning', timeOfDay: { mode: 'static', hour: 9, minutesPerDay: 20 } } },
  }),
  template({
    id: 'sword-platforms',
    name: 'Sword Platforms',
    blurb: 'Floating islands joined by bridges and tightropes over a lava sea. Grab a sword and knock them off.',
    fields: ['seed'],
    gen: (o) => swordPlatforms(seedOf(o)),
    // swords come from the pickups only; no saber flips off the tightropes
    meta: {
      spawns: 4,
      bricks: 367,
      settings: { gameType: 'swordfight', allowedItems: [], saberAcrobatics: false, sky: 'sunset', timeOfDay: { mode: 'static', hour: 18.5, minutesPerDay: 20 }, spawnProtection: 3 },
    },
  }),
  template({
    id: 'canyon',
    name: 'Canyon',
    blurb: 'Red and blue bases with bunkers and watchtowers on either rim of a desert canyon. Everyone starts with a sword; blasters and rocket launchers are pickups.',
    fields: ['seed'],
    gen: (o) => canyon(seedOf(o)),
    meta: {
      spawns: 6,
      bricks: 522,
      settings: { gameType: 'combat', teams: 2, autoTeams: true, friendlyFire: false, allowedItems: ['tool-sword'], brickRegen: 15, sky: 'day', timeOfDay: { mode: 'static', hour: 15, minutesPerDay: 20 } },
    },
  }),
  template({
    id: 'tropical-island',
    name: 'Tropical Island',
    blurb: 'A palm-fringed island in open water, with a hut, a campfire, buried treasure and a boat at the dock.',
    fields: ['seed'],
    gen: (o) => tropicalIsland(seedOf(o)),
    meta: { spawns: 1, bricks: 801, settings: { gameType: 'hangout', sky: 'day', timeOfDay: { mode: 'cycle', hour: 16, minutesPerDay: 20 } } },
  }),
  template({
    id: 'obstacle-course',
    name: 'Obstacle Course',
    blurb: 'Three stages of jumps, beams, jump pads, lava and a glass bridge, linked by teleporter gates, up to a finish tower.',
    fields: ['seed'],
    gen: (o) => obstacleCourse(seedOf(o)),
    meta: { spawns: 1, bricks: 399, settings: { gameType: 'obstacle', sky: 'day', timeOfDay: { mode: 'static', hour: 13, minutesPerDay: 20 } } },
  }),
];

/** Capture the Flag settings the CTF maps set. */
const CTF_ON: CtfSettings = { enabled: true, ownFlagHome: true, returnTime: 30, captureLimit: 3, timeLimit: 10 };
const ctfMap = (teams: 2 | 3 | 4, sky: GameSettings['sky'], hour: number) =>
  ({
    gameType: 'combat',
    teams,
    autoTeams: true,
    friendlyFire: false,
    allowedItems: ['tool-sword'],
    brickRegen: 15,
    sky,
    timeOfDay: { mode: 'static', hour, minutesPerDay: 20 },
    ctf: { ...CTF_ON },
  }) as const satisfies { gameType: GameType } & Partial<GameSettings>;

TEMPLATES.push(
  template({
    id: 'twin-forts',
    name: 'Twin Forts',
    blurb: 'Capture the Flag for two teams: red and blue forts face off across a field, with ramparts, side gates, a central tower and teleporters to the lanes. Plays as team deathmatch too.',
    fields: ['seed'],
    gen: (o) => twinForts(seedOf(o)),
    meta: { spawns: 8, bricks: 900, settings: ctfMap(2, 'day', 13) },
  }),
  template({
    id: 'tri-keep',
    name: 'Tri-Keep',
    blurb: 'Capture the Flag for three teams: three keeps round a central hub with outposts between them. Towers, teleporters to the hub and a rocket launcher on its tower.',
    fields: ['seed'],
    gen: (o) => triKeep(seedOf(o)),
    meta: { spawns: 12, bricks: 900, settings: ctfMap(3, 'morning', 9) },
  }),
  template({
    id: 'four-corners',
    name: 'Four Corners',
    blurb: 'Capture the Flag for four teams: a keep in every corner, outposts on the edges and a hub in the middle, the same for every team. Plays as team deathmatch too.',
    fields: ['seed'],
    gen: (o) => fourCorners(seedOf(o)),
    meta: { spawns: 16, bricks: 1100, settings: ctfMap(4, 'sunset', 17.5) },
  }),
);

export function templateById(id: string): LevelTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

/** Add or replace a template. */
export function registerTemplate(t: LevelTemplate) {
  const i = TEMPLATES.findIndex((x) => x.id === t.id);
  if (i >= 0) TEMPLATES[i] = t;
  else TEMPLATES.push(t);
}
