/**
 * Placer presets: what the brick panel offers. A preset is either one brick (a base type, with an
 * optional special kind and its default size, colour and surfaces) or a template (a ready-made
 * group of bricks, e.g. a car).
 *
 * Templates for vehicles are placed loose (unanchored): vehicles must be unanchored to drive.
 *
 * Later streams add their own entries with registerPreset() (the NPC stream replaces the greyed-out
 * "Characters" placeholders).
 */
import { BrickData, BrickType, Surface, Surfaces, defaultSurfaces } from './brick';
import { Col } from './palette';
import { SpecialKind, SpecialProps, defaultProps, defaultSolid } from './specials';

export type PresetGroup = 'Bricks' | 'Special' | 'Gameplay' | 'Vehicles' | 'Characters';
export const PRESET_GROUPS: PresetGroup[] = ['Bricks', 'Special', 'Gameplay', 'Vehicles', 'Characters'];

export interface Preset {
  id: string;
  label: string;
  group: PresetGroup;
  hint: string;
  /** Single-brick presets. */
  type?: BrickType;
  kind?: SpecialKind;
  /** Default size (studs, plates, studs) and paint, applied to the panel when picked. */
  size?: [number, number, number];
  color?: number;
  opacity?: number;
  surfaces?: () => Surfaces;
  /** Template presets: a group of bricks with its minimum corner at the origin. */
  template?: () => BrickData[];
  /** Shown but not yet available (placeholders for a later update). */
  disabled?: boolean;
  /** Special presets: properties laid over the kind's defaults (read at each placement). */
  props?: () => SpecialProps;
  /** Own panel icon (a data URL); otherwise ui/presetIcons.ts draws one. */
  icon?: () => string;
}

const S = Surface;
const flatTop = (): Surfaces => [S.Smooth, S.Smooth, S.Smooth, S.Inlet, S.Smooth, S.Smooth];
const allSmooth = (): Surfaces => [S.Smooth, S.Smooth, S.Smooth, S.Smooth, S.Smooth, S.Smooth];

function b(type: BrickType, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, extra: Partial<BrickData> = {}): BrickData {
  return { type, x, y, z, sx, sy, sz, rot: 0, color, opacity: 1, surfaces: defaultSurfaces(), locked: false, anchored: false, ...extra };
}

function seat(x: number, y: number, z: number, mode: string, dir = 0): BrickData {
  return b('brick', x, y, z, 2, 2, 2, Col.Black, { surfaces: [S.Smooth, S.Smooth, S.Smooth, S.Weld, S.Smooth, S.Smooth], kind: 'seat', props: { ...defaultProps('seat'), mode, dir } });
}

/** Plain chassis, four wheels on hinges along its sides, a seat on top. Faces +Z. */
function carTemplate(): BrickData[] {
  const hinge: Surfaces = [S.Hinge, S.Hinge, S.Studs, S.Inlet, S.Smooth, S.Smooth];
  const wheel = (x: number, z: number) => b('wheel', x, 0, z, 1, 10, 4, Col.LightGray);
  return [
    b('brick', 1, 3, 0, 4, 3, 10, Col.Red, { surfaces: hinge }),
    wheel(0, 0),
    wheel(5, 0),
    wheel(0, 6),
    wheel(5, 6),
    seat(2, 6, 4, 'car'),
  ];
}

/**
 * Plain body, two welded wings, tail fin, a welded nose slope and a seat. Faces +Z. The belly is
 * smooth so the plane is not held by the studs it stands on (it must be loose to fly).
 */
function planeTemplate(): BrickData[] {
  const weldSides: Surfaces = [S.Weld, S.Weld, S.Studs, S.Smooth, S.Smooth, S.Smooth];
  return [
    b('brick', 6, 0, 0, 2, 3, 10, Col.White, { surfaces: weldSides }),
    b('slope', 6, 0, 10, 2, 3, 2, Col.White, { surfaces: [S.Smooth, S.Smooth, S.Studs, S.Smooth, S.Smooth, S.Weld] }),
    b('plate', 0, 1, 4, 6, 1, 3, Col.Blue, { surfaces: [S.Weld, S.Smooth, S.Studs, S.Inlet, S.Smooth, S.Smooth] }),
    b('plate', 8, 1, 4, 6, 1, 3, Col.Blue, { surfaces: [S.Smooth, S.Weld, S.Studs, S.Inlet, S.Smooth, S.Smooth] }),
    b('brick', 6, 3, 0, 2, 6, 1, Col.Blue, { surfaces: [S.Smooth, S.Smooth, S.Smooth, S.Weld, S.Smooth, S.Smooth] }),
    seat(6, 3, 5, 'plane'),
  ];
}

/** A raft of brown welded planks and a seat. Faces +Z. Smooth bottoms: the raft is never held by studs. */
function boatTemplate(): BrickData[] {
  const plank = (x: number, c: number): BrickData => b('brick', x, 0, 0, 2, 2, 8, c, { surfaces: [S.Weld, S.Weld, S.Studs, S.Smooth, S.Smooth, S.Smooth] });
  return [plank(0, Col.Brown), plank(2, Col.ReddishBrown), plank(4, Col.Brown), plank(6, Col.ReddishBrown), seat(3, 2, 3, 'boat')];
}

export const PRESETS: Preset[] = [
  { id: 'brick', label: 'Brick', group: 'Bricks', hint: 'A plain brick.', type: 'brick' },
  { id: 'plate', label: 'Plate', group: 'Bricks', hint: 'A brick one plate tall.', type: 'plate' },
  { id: 'slope', label: 'Slope', group: 'Bricks', hint: 'A sloped brick.', type: 'slope' },
  { id: 'wheel', label: 'Wheel', group: 'Bricks', hint: 'A wheel with a tyre.', type: 'wheel' },
  { id: 'ball', label: 'Ball', group: 'Bricks', hint: 'A ball.', type: 'ball' },
  {
    id: 'spawn',
    label: 'Spawn Point',
    group: 'Gameplay',
    hint: 'Players start here. Team and destructibility in Configure.',
    type: 'brick',
    kind: 'spawn',
    size: [6, 3, 6],
    color: Col.LightGray,
    surfaces: () => [S.Weld, S.Weld, S.Smooth, S.Weld, S.Weld, S.Weld],
  },
  { id: 'lava', label: 'Lava', group: 'Special', hint: 'Glowing, heaving and hot: hurts on touch.', type: 'brick', kind: 'lava', size: [4, 3, 4], color: Col.Orange, surfaces: allSmooth },
  { id: 'water', label: 'Water', group: 'Special', hint: 'Walk-through and swimmable.', type: 'brick', kind: 'water', size: [8, 3, 8], color: Col.Blue, opacity: 0.5, surfaces: allSmooth },
  { id: 'seat', label: 'Vehicle Seat', group: 'Vehicles', hint: 'Sit on it in play mode. Car, plane or boat in Configure.', type: 'brick', kind: 'seat', size: [2, 2, 2], color: Col.Black, surfaces: () => [S.Smooth, S.Smooth, S.Smooth, S.Weld, S.Smooth, S.Smooth] },
  { id: 'car', label: 'Car', group: 'Vehicles', hint: 'Chassis, four wheels and a seat (loose).', template: carTemplate },
  { id: 'plane', label: 'Plane', group: 'Vehicles', hint: 'Body, wings and a seat (loose).', template: planeTemplate },
  { id: 'boat', label: 'Boat', group: 'Vehicles', hint: 'A raft of welded planks and a seat (loose).', template: boatTemplate },
  { id: 'pickup', label: 'Item Pickup', group: 'Gameplay', hint: 'Walk over it to get a tool or weapon; it comes back later.', type: 'plate', kind: 'pickup', size: [2, 1, 2], color: Col.LightGray, surfaces: flatTop },
  { id: 'teleporter', label: 'Teleporter', group: 'Gameplay', hint: 'Entrances send you to an exit on the same channel.', type: 'plate', kind: 'teleporter', size: [4, 1, 4], color: Col.Navy, opacity: 0.6, surfaces: flatTop },
  { id: 'jumppad', label: 'Jump Pad', group: 'Gameplay', hint: 'Throws you upward.', type: 'plate', kind: 'jumppad', size: [4, 1, 4], color: Col.Yellow, surfaces: flatTop },
  {
    id: 'flagstand',
    label: 'Flag Stand',
    group: 'Gameplay',
    hint: 'Capture the Flag: holds a team flag and is that team\'s capture point. Team and flag colour in Configure. Inert unless CTF is on.',
    type: 'brick',
    kind: 'flagstand',
    size: [4, 2, 4],
    color: Col.DarkGray,
    surfaces: allSmooth,
  },
  { id: 'healpad', label: 'Health Pad', group: 'Gameplay', hint: 'Heals; red while it recharges.', type: 'plate', kind: 'healpad', size: [4, 1, 4], color: Col.White, surfaces: flatTop },
  // room for the NPC stream: these become real entries there
  { id: 'npc-zombie', label: 'Zombie', group: 'Characters', hint: 'Coming in a later update.', disabled: true },
  { id: 'npc-skeleton', label: 'Skeleton', group: 'Characters', hint: 'Coming in a later update.', disabled: true },
  { id: 'npc-bot', label: 'Bot', group: 'Characters', hint: 'Coming in a later update.', disabled: true },
  { id: 'npc-npc', label: 'NPC', group: 'Characters', hint: 'Coming in a later update.', disabled: true },
];

/** Add or replace a preset (later streams). Replacing keeps the entry's place in the list. */
export function registerPreset(p: Preset) {
  const i = PRESETS.findIndex((x) => x.id === p.id);
  if (i >= 0) PRESETS[i] = p;
  else PRESETS.push(p);
}

export function presetById(id: string): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

/** The special part of a new brick from this preset: kind, default props and solidity. */
export function presetSpecial(p: Preset): { kind?: SpecialKind; props?: SpecialProps; solid?: boolean } {
  if (!p.kind) return {};
  return { kind: p.kind, props: { ...defaultProps(p.kind), ...(p.props?.() ?? {}) }, ...(defaultSolid(p.kind) ? {} : { solid: false }) };
}
