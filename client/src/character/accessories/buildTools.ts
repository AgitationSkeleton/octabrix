/**
 * Held models for the nine building tools (the hammer and wrench models live in tools.ts), shown in the figure's hand when a building tool is
 * used in play mode. Each is a small classic-toy-style tool close to its function. Original
 * designs. Same grip-space conventions as tools.ts (handle along Y, business end +Y, +Z forward),
 * and like the melee tools they rest against the front of the fist.
 */
import * as THREE from 'three';
import { Accessory } from '../catalog';
import { RGB, chamferedBox, convex, extrude, hex, prism, toFF } from '../geometry';
import { P3, rod } from './shapes';
import { hammerModel, wrenchModel } from './tools';

const WOOD: RGB = hex('#7a5230');
const STEEL: RGB = hex('#b8bcc2');
const DARK: RGB = hex('#3a3d42');
const RED: RGB = hex('#c4281c');
const YELLOW: RGB = hex('#f5cd30');
const GOLD: RGB = hex('#e2b13c');
const WHITE: RGB = hex('#f2f2ee');

const FIST_FRONT = 0.25;
const out = (parts: THREE.BufferGeometry[], r = 0.11) => parts.map((g) => g.translate(0, 0, FIST_FRONT + r + 0.02));
const bar = (y0: number, y1: number, r: number) => rod([0, y0, 0], [0, y1, 0], r);

/** Placer: mason's trowel, a pointed flat blade on a short cranked shank. */
function trowel(): THREE.BufferGeometry[] {
  const blade = convex([
    [-0.26, 0.55, -0.02], [0.26, 0.55, -0.02], [-0.26, 0.55, 0.02], [0.26, 0.55, 0.02],
    [0, 1.35, -0.02], [0, 1.35, 0.02], [-0.2, 0.48, 0], [0.2, 0.48, 0],
  ]);
  return out([
    toFF(bar(-0.32, 0.32, 0.1), WOOD),
    toFF(prism(8, 0.12, 0.06).translate(0, 0.34, 0), STEEL),
    toFF(rod([0, 0.36, 0], [0, 0.5, 0.06], 0.035), STEEL),
    toFF(blade, STEEL),
  ]);
}

/** Mover: horseshoe magnet, red with steel pole tips, opening upward. */
function magnet(): THREE.BufferGeometry[] {
  // held by its curve: the bottom of the U sits in the hand
  const parts: THREE.BufferGeometry[] = [];
  const r = 0.28;
  const cy = r;
  const arc: P3[] = [];
  for (let k = 0; k <= 8; k++) {
    const a = Math.PI + (k / 8) * Math.PI;
    arc.push([r * Math.cos(a), cy + r * Math.sin(a), 0]);
  }
  for (let k = 0; k < arc.length - 1; k++) parts.push(toFF(rod(arc[k], arc[k + 1], 0.1), RED));
  for (const sx of [-1, 1]) {
    parts.push(toFF(rod([sx * r, cy, 0], [sx * r, cy + 0.3, 0], 0.1), RED));
    parts.push(toFF(rod([sx * r, cy + 0.3, 0], [sx * r, cy + 0.44, 0], 0.1), STEEL));
  }
  return out(parts);
}


/** Painter: paint roller, a red grip, a bent wire frame and a fat white roller. */
function paintRoller(): THREE.BufferGeometry[] {
  const roller = prism(8, 0.19, 0.66);
  roller.rotateZ(Math.PI / 2);
  roller.translate(0.16, 1.02, 0);
  return out([
    toFF(bar(-0.34, 0.32, 0.1), RED),
    toFF(rod([0, 0.32, 0], [0, 0.72, 0], 0.04), STEEL),
    toFF(rod([0, 0.72, 0], [-0.24, 0.9, 0], 0.04), STEEL),
    toFF(rod([-0.24, 0.9, 0], [-0.24, 1.02, 0], 0.04), STEEL),
    toFF(rod([-0.24, 1.02, 0], [0.52, 1.02, 0], 0.035), STEEL),
    toFF(roller, WHITE),
  ]);
}

/** Stretcher: tape measure, a chunky case with the tape pulled out and up. */
function tapeMeasure(): THREE.BufferGeometry[] {
  return out(
    [
      toFF(chamferedBox(0.52, 0.52, 0.34, 0.08).translate(0, 0.1, 0), YELLOW),
      toFF(prism(8, 0.12, 0.36).rotateX(Math.PI / 2).translate(0, 0.1, 0), DARK),
      toFF(chamferedBox(0.12, 0.95, 0.025, 0.005).translate(0.14, 0.82, 0.12), hex('#f0e6a0')),
      toFF(chamferedBox(0.16, 0.05, 0.08, 0.01).translate(0.14, 1.3, 0.13), STEEL),
    ],
    0.17,
  );
}


/** Copier: magic wand, a thin rod with a capped grip and a five-pointed star, translucent red. */
function magicWand(): THREE.BufferGeometry[] {
  const glass = { alpha: 0.78 };
  const star: [number, number][] = [];
  for (let k = 0; k < 10; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    const r = k % 2 === 0 ? 0.34 : 0.15;
    star.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const s = extrude(star, 0.08);
  s.translate(0, 1.2, 0);
  return out([
    toFF(prism(8, 0.1, 0.26).translate(0, -0.18, 0), RED, glass),
    toFF(bar(-0.05, 1.12, 0.05), RED, glass), // runs up into the star's centre
    toFF(s, RED, glass),
  ]);
}

/** Lock: a key, held by its octagonal bow, with toothed bit at the top. */
function key(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const ring: P3[] = [];
  for (let k = 0; k <= 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    ring.push([0.2 * Math.cos(a), 0.05 + 0.2 * Math.sin(a), 0]);
  }
  for (let k = 0; k < 8; k++) parts.push(toFF(rod(ring[k], ring[k + 1], 0.05), GOLD));
  parts.push(toFF(bar(0.25, 1.1, 0.055), GOLD));
  parts.push(toFF(chamferedBox(0.22, 0.08, 0.06, 0.01).translate(0.12, 0.98, 0), GOLD));
  parts.push(toFF(chamferedBox(0.16, 0.08, 0.06, 0.01).translate(0.1, 0.84, 0), GOLD));
  return out(parts, 0.08);
}

/** Configure: a screwdriver for adjusting a brick's settings: red ribbed handle, steel shaft, flat tip. */
function screwdriver(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [toFF(prism(8, 0.12, 0.66).translate(0, 0, 0), RED)];
  for (const y of [-0.22, 0, 0.22]) parts.push(toFF(prism(8, 0.135, 0.06).translate(0, y, 0), RED)); // grip ribs
  parts.push(toFF(prism(8, 0.09, 0.08).translate(0, 0.37, 0), DARK)); // ferrule
  parts.push(toFF(bar(0.4, 1.12, 0.04), STEEL));
  parts.push(toFF(convex([[-0.05, 1.1, -0.018], [0.05, 1.1, -0.018], [-0.05, 1.1, 0.018], [0.05, 1.1, 0.018], [-0.06, 1.24, -0.008], [0.06, 1.24, -0.008], [-0.06, 1.24, 0.008], [0.06, 1.24, 0.008]]), STEEL)); // flat blade tip
  return out(parts, 0.12);
}

/** Held models for building tools, keyed by tool id ('place', 'move', ...). */
export const BUILD_TOOL_MODELS: Accessory[] = [
  { id: 'build-place', name: 'Trowel', slot: 'tool', buildTool: 'place', inspiredBy: 'classic toy-figure trowel', build: trowel },
  { id: 'build-move', name: 'Magnet', slot: 'tool', buildTool: 'move', inspiredBy: 'classic toy-figure magnet', build: magnet },
  { id: 'build-delete', name: 'Hammer', slot: 'tool', buildTool: 'delete', inspiredBy: 'classic toy-figure hammer', build: hammerModel },
  { id: 'build-paint', name: 'Paint Roller', slot: 'tool', buildTool: 'paint', inspiredBy: 'classic toy-figure paint roller', build: paintRoller },
  { id: 'build-stretch', name: 'Tape Measure', slot: 'tool', buildTool: 'stretch', inspiredBy: 'tape measure', build: tapeMeasure },
  { id: 'build-surface', name: 'Wrench', slot: 'tool', buildTool: 'surface', inspiredBy: 'classic toy-figure wrench', build: wrenchModel },
  { id: 'build-copy', name: 'Magic Wand', slot: 'tool', buildTool: 'copy', inspiredBy: 'classic toy-figure magic wand with a star', build: magicWand },
  { id: 'build-lock', name: 'Key', slot: 'tool', buildTool: 'lock', inspiredBy: 'classic toy-figure key', build: key },
  { id: 'build-configure', name: 'Screwdriver', slot: 'tool', buildTool: 'configure', inspiredBy: 'screwdriver', build: screwdriver },
];

/** The held model for a building tool id, e.g. buildToolModel('copy') -> 'build-copy'. */
export const buildToolModelId = (toolId: string) => `build-${toolId}`;
