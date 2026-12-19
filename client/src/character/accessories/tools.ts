/**
 * Held tools and weapons inspired by classic toy-figure accessories (original designs).
 *
 * Grip space: origin in the middle of the grip, handle along Y, business end toward +Y, +Z away
 * from the holder. The holder's arm ends just behind the grip (z < -0.05, y about -0.5..0.4), so
 * parts that stick backward stay above y = 0.45. Blades are modelled in the XY plane and then turned
 * a quarter about Y (see `turned`), so their flat faces left/right and the edge leads forward.
 * Swords are about 3 studs long.
 */
import * as THREE from 'three';
import { Accessory, AccessoryBuildOptions } from '../catalog';
import { RGB, SURF_FULLBRIGHT, chamferedBox, convex, extrude, frustum, hex, prism, toFF } from '../geometry';
import { P3, knob, rod } from './shapes';

const STEEL = hex('#c2c6cc');
const DARK = hex('#2b2d31');
const BLACK = hex('#1c1c20');

/** Plain octagonal handle from y0 to y1. */
const handle = (y0: number, y1: number, r = 0.09) => rod([0, y0, 0], [0, y1, 0], r);

/** Ribs (slightly wider rings) along a handle. */
function ribs(y0: number, y1: number, n: number, r: number, h = 0.05): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const g = prism(8, r, h);
    g.translate(0, y0 + ((y1 - y0) * (i + 0.5)) / n, 0);
    out.push(g);
  }
  return out;
}

/** An octagonal piece along Z (barrels, tubes): frustum from z0 (radius r0) to z1 (radius r1). */
function alongZ(x: number, y: number, z0: number, z1: number, r0: number, r1 = r0): THREE.BufferGeometry {
  const g = frustum(8, r0, r1, z1 - z0);
  g.rotateX(Math.PI / 2);
  g.translate(x, y, (z0 + z1) / 2);
  return g;
}

function cutlass(): THREE.BufferGeometry[] {
  // curved blade: centre line bends toward +X, edge on the outer (-X) side
  const y0 = 0.4;
  const len = 2.35;
  const n = 8;
  const edge: [number, number][] = [];
  const spine: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const cx = 0.55 * t * t;
    const y = y0 + len * t;
    const w = t < 0.8 ? 0.27 - 0.05 * t : (0.23 * (1 - t)) / 0.2;
    edge.push([cx - w * 0.55, y]);
    spine.push([cx + w * 0.45, y]);
  }
  const tip: [number, number] = [0.55 + 0.04, y0 + len + 0.12];
  const outline: [number, number][] = [...spine, tip, ...edge.reverse()];
  const parts = [toFF(extrude(outline, 0.06), STEEL)];
  // guard plate and knuckle loop on the edge side
  const guard = chamferedBox(0.5, 0.07, 0.16, 0.025);
  guard.translate(-0.04, 0.38, 0);
  parts.push(toFF(guard, STEEL));
  const loop: P3[] = [[-0.28, 0.38, 0], [-0.36, 0.18, 0], [-0.37, -0.12, 0], [-0.3, -0.34, 0], [-0.12, -0.44, 0]];
  for (let i = 0; i < loop.length - 1; i++) parts.push(toFF(rod(loop[i], loop[i + 1], 0.04), STEEL));
  parts.push(toFF(handle(-0.42, 0.36, 0.085), hex('#5c3b22')));
  parts.push(toFF(knob([0, -0.48, 0], 0.1), STEEL));
  return parts;
}

function hammer(): THREE.BufferGeometry[] {
  const head = convex([
    // striking face (+X): square, chamfered
    ...([[-1, -1], [-1, 1], [1, -1], [1, 1]] as const).flatMap(([a, b]): P3[] => [[0.4, a * 0.12, b * 0.16], [0.4, a * 0.16, b * 0.12]]),
    // body
    ...([[-1, -1], [-1, 1], [1, -1], [1, 1]] as const).flatMap(([a, b]): P3[] => [[0.1, a * 0.17, b * 0.17]]),
    // wedge (peen) toward -X
    [-0.42, 0.04, -0.15], [-0.42, 0.04, 0.15], [-0.42, -0.02, -0.15], [-0.42, -0.02, 0.15],
    [-0.12, 0.17, -0.17], [-0.12, 0.17, 0.17], [-0.12, -0.17, -0.17], [-0.12, -0.17, 0.17],
  ]);
  head.scale(1.25, 1.25, 1.25);
  head.translate(0, 1.18, 0);
  return [toFF(handle(-0.5, 1.05, 0.085), BLACK), toFF(head, DARK), toFF(prism(8, 0.1, 0.06).translate(0, -0.5, 0), BLACK)];
}

/** A glowing blade from y0 to y1 (negative direction allowed): white-hot core plus a soft shell. */
function beamBlade(y0: number, y1: number, core: RGB, glow: RGB): THREE.BufferGeometry[] {
  const s = Math.sign(y1 - y0);
  const c = rod([0, y0, 0], [0, y1 - s * 0.08, 0], 0.055);
  const cTip = rod([0, y1 - s * 0.08, 0], [0, y1, 0], 0.055, 0.03);
  const g = rod([0, y0 - s * 0.02, 0], [0, y1 - s * 0.05, 0], 0.11);
  const gTip = rod([0, y1 - s * 0.05, 0], [0, y1 + s * 0.06, 0], 0.11, 0.05);
  return [
    toFF(c, core, { surface: SURF_FULLBRIGHT }),
    toFF(cTip, core, { surface: SURF_FULLBRIGHT }),
    toFF(g, glow, { surface: SURF_FULLBRIGHT, alpha: 0.35 }),
    toFF(gTip, glow, { surface: SURF_FULLBRIGHT, alpha: 0.35 }),
  ];
}

/** Metal hilt from y0 to y1 with grip ribs and an emitter collar at the y1 end (and y0 if double). */
function hilt(y0: number, y1: number, double: boolean): THREE.BufferGeometry[] {
  const out = [toFF(handle(y0, y1, 0.095), STEEL)];
  const mid = (y0 + y1) / 2;
  const half = (y1 - y0) / 2;
  out.push(...ribs(mid - half * 0.55, mid + half * 0.55, double ? 7 : 4, 0.11, 0.045).map((g) => toFF(g, DARK)));
  const collar = (y: number, s: number) => {
    const g = frustum(8, 0.11, 0.135, 0.12);
    if (s < 0) g.rotateX(Math.PI);
    g.translate(0, y - s * 0.06, 0);
    return toFF(g, STEEL);
  };
  out.push(collar(y1, 1));
  if (double) out.push(collar(y0, -1));
  else out.push(toFF(prism(8, 0.11, 0.08).translate(0, y0 + 0.04, 0), DARK));
  return out;
}

/** Glow and near-white core colours for a beam, from the owner's weapon colour or a default. */
function beamColors(opts: AccessoryBuildOptions | undefined, fallback: RGB): [RGB, RGB] {
  const glow = (opts?.weaponColor ?? fallback) as RGB;
  const core: RGB = [0, 1, 2].map((i) => Math.round(glow[i] + (255 - glow[i]) * 0.8)) as RGB;
  return [core, glow];
}

function beamSaber(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const [core, glow] = beamColors(opts, hex('#3d8dff'));
  return [...hilt(-0.42, 0.42, false), ...beamBlade(0.44, 2.75, core, glow)];
}

function doubleBeamSaber(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const [core, glow] = beamColors(opts, hex('#ff2a1a'));
  return [...hilt(-0.62, 0.62, true), ...beamBlade(0.64, 2.6, core, glow), ...beamBlade(-0.64, -2.6, core, glow)];
}

/**
 * Loudhailer-style blaster, turned around: a big octagonal flared cone at the back (riding over
 * the holder's arm), a fat ribbed octagonal barrel running forward, and a trans-orange square
 * plate with an octagonal stud capping the narrow front end. Only a stub of handle shows.
 */
function megaphoneBlaster(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const studs = opts?.studs3d ?? true;
  const bevels = opts?.bevels ?? true;
  const body = hex('#5f6266');
  const orange: RGB = hex('#f08c28');
  const glow = { alpha: 0.72, surface: SURF_FULLBRIGHT };
  const y = 0.9; // barrel axis: the cone's lower edge clears the arm (top at y = 0.48)
  const parts: THREE.BufferGeometry[] = [];
  parts.push(toFF(handle(-0.2, y - 0.2, 0.11), body));
  // flared octagonal cone, wide end toward the holder, with a dark mouth
  parts.push(toFF(alongZ(0, y, -0.55, 0.28, 0.42, 0.22), body));
  parts.push(toFF(alongZ(0, y, -0.565, -0.545, 0.34), hex('#202124')));
  // fat ribbed barrel
  parts.push(toFF(alongZ(0, y, 0.26, 1.22, 0.22), body));
  for (let i = 0; i < 6; i++) {
    const z = 0.32 + i * 0.15;
    parts.push(toFF(alongZ(0, y, z, z + 0.09, 0.28), body));
  }
  parts.push(toFF(alongZ(0, y, 1.2, 1.36, 0.18), body)); // nose
  // the nose ends in a stud; the trans-orange square plate sits over it, pulled back onto the nose
  // so the stud is inside the plate (seen through it when 3D studs are on)
  const PLATE_BACK = 1.3;
  const PLATE_T = 0.18;
  if (studs) parts.push(toFF(alongZ(0, y, 1.36, 1.45, 0.15), body));
  parts.push(toFF(chamferedBox(0.56, 0.56, PLATE_T, bevels ? 0.045 : 0.001).translate(0, y, PLATE_BACK + PLATE_T / 2), orange, glow));
  // the plate's own stud on its front face (3D studs on)
  if (studs) parts.push(toFF(alongZ(0, y, PLATE_BACK + PLATE_T - 0.005, PLATE_BACK + PLATE_T + 0.09, 0.15), orange, glow));
  return parts;
}

/**
 * Space-camera-style launcher block, at the element's chunky proportions: about as wide as the
 * arm and some 2.4 studs long, riding just above the fist on a short peg. Outer side: two round
 * sockets; top: octagonal studs and a long tile; inner side: vent slots; a tube in the middle of
 * the front face and another on a side bracket at the back, both aimed forward.
 */
function rocketLauncher(): THREE.BufferGeometry[] {
  const grey = hex('#8b8f93');
  const hole = hex('#2a2c2f');
  const parts: THREE.BufferGeometry[] = [];
  const W = 0.76;
  const H = 0.7;
  const z0 = -0.78;
  const z1 = 1.62;
  const yb = 0.52; // body underside, just above the arm
  const yc = yb + H / 2;
  const yt = yb + H;
  parts.push(toFF(handle(-0.2, yb + 0.03, 0.11), grey));
  parts.push(toFF(chamferedBox(W, H, z1 - z0, 0.06).translate(0, yc, (z0 + z1) / 2), grey));
  // top: three octagonal studs and a long rounded tile
  for (const z of [z0 + 0.4, 0.95, 1.38]) parts.push(toFF(prism(8, 0.17, 0.13).translate(0, yt + 0.065, z), grey));
  parts.push(toFF(chamferedBox(0.28, 0.08, 0.7, 0.035).translate(0, yt + 0.04, 0.3), grey));
  // outer side (+X): two round sockets
  for (const z of [0.05, 0.85]) {
    const collar = prism(8, 0.2, 0.12);
    collar.rotateZ(Math.PI / 2);
    collar.translate(W / 2 + 0.06, yc, z);
    parts.push(toFF(collar, grey));
    const inner = prism(8, 0.125, 0.02);
    inner.rotateZ(Math.PI / 2);
    inner.translate(W / 2 + 0.125, yc, z);
    parts.push(toFF(inner, hole));
  }
  // inner side (-X): three vent slots
  for (let i = 0; i < 3; i++) {
    parts.push(toFF(chamferedBox(0.03, 0.08, 0.62, 0.015).translate(-W / 2 - 0.008, yc + 0.17 - i * 0.17, 1.05), hole));
  }
  // front tube in the middle of the front face, aimed forward
  const fx = 0;
  const fy = yc;
  parts.push(toFF(alongZ(fx, fy, z1 - 0.2, z1 + 0.34, 0.25), grey));
  parts.push(toFF(alongZ(fx, fy, z1 + 0.33, z1 + 0.35, 0.16), hole));
  // rear tube on a bracket off the inner side, aimed forward
  const rx = -W / 2 - 0.42;
  const ry = yc + 0.08;
  parts.push(toFF(chamferedBox(0.36, 0.22, 0.3, 0.03).translate(-W / 2 - 0.16, ry, z0 + 0.32), grey));
  parts.push(toFF(alongZ(rx, ry, z0, z0 + 0.62, 0.27), grey));
  parts.push(toFF(alongZ(rx, ry, z0 + 0.61, z0 + 0.63, 0.17), hole));
  return parts;
}

function sword(): THREE.BufferGeometry[] {
  const blade = convex([
    // flat diamond-ish section: wide in X, thin in Z, bevelled edges
    ...[0.5, 2.55].flatMap((y): P3[] => [[-0.15, y, 0], [0.15, y, 0], [-0.1, y, 0.045], [0.1, y, 0.045], [-0.1, y, -0.045], [0.1, y, -0.045]]),
    // blunt rounded end
    [-0.1, 2.8, 0], [0.1, 2.8, 0], [-0.05, 2.86, 0.03], [0.05, 2.86, 0.03], [-0.05, 2.86, -0.03], [0.05, 2.86, -0.03],
  ]);
  const grey = hex('#8f8c84');
  return [
    toFF(blade, grey),
    toFF(rod([-0.42, 0.44, 0], [0.42, 0.44, 0], 0.07), grey),
    toFF(knob([-0.48, 0.44, 0], 0.1), grey),
    toFF(knob([0.48, 0.44, 0], 0.1), grey),
    toFF(handle(-0.42, 0.42, 0.085), grey),
    toFF(knob([0, -0.5, 0], 0.11), grey),
  ];
}

function wrench(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(toFF(handle(-0.48, 0.72, 0.085), BLACK));
  parts.push(...ribs(-0.45, 0.35, 6, 0.105, 0.05).map((g) => toFF(g, BLACK)));
  // open jaw: a thick C with the gap at the top
  const cy = 1.0;
  const ro = 0.32;
  const ri = 0.16;
  const outer: [number, number][] = [];
  const inner: [number, number][] = [];
  const a0 = Math.PI * 0.72;
  const a1 = Math.PI * 2.28; // round through the bottom, leaving a gap at the top
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    outer.push([ro * Math.cos(a), cy + ro * Math.sin(a)]);
    inner.push([ri * Math.cos(a), cy + ri * Math.sin(a)]);
  }
  parts.push(toFF(extrude([...outer, ...inner.reverse()], 0.16), BLACK));
  parts.push(toFF(rod([0, 0.68, 0], [0, cy - ro + 0.04, 0], 0.1, 0.13), BLACK));
  return parts;
}

/** Wrap a builder so the finished tool is turned a quarter about Y or X (sign picks the direction). */
function turned(
  build: (opts?: AccessoryBuildOptions) => THREE.BufferGeometry[],
  axis: 'x' | 'y' | 'z',
  sign = 1,
): (opts?: AccessoryBuildOptions) => THREE.BufferGeometry[] {
  const a = (sign * Math.PI) / 2;
  return (opts) => build(opts).map((g) => (axis === 'y' ? g.rotateY(a) : axis === 'x' ? g.rotateX(a) : g.rotateZ(a)));
}

/**
 * Held melee tools sit outside the fist: the handle is moved forward to rest against the front
 * of the hand (the arm occupies z < 0.25 of grip space) instead of passing through it.
 */
const FIST_FRONT = 0.25;
function outside(build: (opts?: AccessoryBuildOptions) => THREE.BufferGeometry[], handleR = 0.13): (opts?: AccessoryBuildOptions) => THREE.BufferGeometry[] {
  return (opts) => build(opts).map((g) => g.translate(0, 0, FIST_FRONT + handleR + 0.02));
}

/** The hammer and wrench are building-tool models (Deleter, Surface), not weapons. */
export const hammerModel = outside(turned(hammer, 'y', -1));
export const wrenchModel = outside(turned(wrench, 'y'));

export const TOOLS: Accessory[] = [
  { id: 'tool-cutlass', name: 'Cutlass', slot: 'tool', inspiredBy: 'classic toy-figure pirate cutlass', build: outside(turned(cutlass, 'y')) },
  { id: 'tool-beam-saber', name: 'Beam Saber', slot: 'tool', inspiredBy: 'classic toy-figure glowing sabre', build: outside(turned(beamSaber, 'y')) },
  { id: 'tool-double-beam-saber', name: 'Double Beam Saber', slot: 'tool', inspiredBy: 'classic toy-figure double-bladed glowing sabre', build: outside(turned(doubleBeamSaber, 'z')) }, // held horizontally across the hand
  { id: 'tool-megaphone-blaster', name: 'Megaphone Blaster', slot: 'tool', inspiredBy: 'classic toy-figure loudhailer, reversed, with a glowing stud', build: outside(megaphoneBlaster, 0.11) }, // handle against the front of the fist, like every held item
  { id: 'tool-rocket-launcher', name: 'Rocket Launcher', slot: 'tool', inspiredBy: 'classic toy-figure space camera / launcher block', build: outside(rocketLauncher, 0.11) },
  { id: 'tool-sword', name: 'Sword', slot: 'tool', inspiredBy: 'classic toy-figure knight sword', build: outside(turned(sword, 'y')) },
];
