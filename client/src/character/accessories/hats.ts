/**
 * Headwear inspired by classic toy-figure headgear in the reference folder (original designs).
 *
 * Hat space: origin at the top centre of the head, +Y up, +Z where the face looks. The head is a
 * 1.3 x 1.2 x 1.2 box with small chamfers (HEAD_OCT), occupying y in [-1.2, 0]. Shells fit over it
 * with about 0.05 clearance. The head sits straight on the torso, so nothing goes below y = -1.16
 * at the sides. The face's eyes start at about y = -0.42, so brows stay above that.
 *
 * Hats are single-colour (opts.primary, else the default in HATS), except the bicorne's skull
 * decal and the visor helmet's visor (opts.secondary, transparent or opaque).
 */
import * as THREE from 'three';
import { Accessory, AccessoryBuildOptions } from '../catalog';
import { chamferedBox, convex, extrude, hex, prism, toFF } from '../geometry';
import { HEAD_OCT, Oct, P3, grow, ring, rings, rod, shell, sidePoint, slab } from './shapes';

/** Default main colour of each hat. */
const DEFAULT = {
  bicorne: hex('#1e1e22'),
  spaceHelmet: hex('#1f5fb4'),
  crown: hex('#e2b13c'),
  knightHelmet: hex('#3a3f47'),
  visorHelmet: hex('#c4281c'),
  hood: hex('#4e3628'),
  grilleHelmet: hex('#9fa1a6'),
  pointedHelmet: hex('#6b6a52'),
  tricorne: hex('#2a2422'),
  forestHat: hex('#287f47'),
  wizardHat: hex('#1f5fb4'),
  bandana: hex('#c4281c'),
};
const VISOR_TINT = hex('#4a2018');
const PLUME_RED = hex('#c4281c');
const PLUME_BLUE = hex('#1f5fb4');


/** One point of a swept panel: centre-line x, z, and the bottom/top heights there. */
interface SweepPt {
  x: number;
  z: number;
  y0: number;
  y1: number;
}

/**
 * A thin curved panel (hat brims, visor bands): consecutive samples become convex slabs, each
 * `t` thick along Z. `lean` moves the top edge along Z (negative leans back).
 */
function sweepPanel(pts: SweepPt[], t: number, lean = 0): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const q: P3[] = [];
    for (const p of [pts[i], pts[i + 1]])
      for (const dz of [-t / 2, t / 2]) {
        q.push([p.x, p.y0, p.z + dz]);
        q.push([p.x, p.y1, p.z + dz + lean * (p.y1 - p.y0)]);
      }
    out.push(convex(q));
  }
  return out;
}

const range = (n: number, f: (t: number) => SweepPt) => Array.from({ length: n + 1 }, (_, i) => f(-1 + (2 * i) / n));

/** Inner surface of a helmet shell, and its outer surface for the usual thickness. */
const IN = grow(HEAD_OCT, 0.05);
const T = 0.08;
const OUT = grow(HEAD_OCT, 0.05 + T);
/** Lowest a hat may reach at the sides/back (the shoulders are just below the head). */
const LOW = -1.16;
const ALL = [0, 1, 2, 3, 4, 5, 6, 7];
const NOT_FRONT = [0, 2, 3, 4, 5, 6, 7];

const oct = (a: number, b: number, c: number): Oct => ({ a, b, c });

/** Rounded helmet top: covers the head from y0 up, about 0.13 thick, with a dome of given height. */
function helmetCap(y0: number, top = 0.2, apex?: number): THREE.BufferGeometry {
  return rings(
    [[OUT, y0], [OUT, -0.06], [oct(0.6, 0.55, 0.22), top * 0.6], [oct(0.36, 0.32, 0.14), top]],
    apex !== undefined ? [[0, apex, 0]] : [],
  );
}

/** Ridge rods running over a cap along the centre lines (front-back and side-side). */
function ridges(y0: number, top: number, apexY: number, r = 0.035): THREE.BufferGeometry[] {
  const o = OUT;
  const m = oct(0.6, 0.55, 0.22);
  const out: THREE.BufferGeometry[] = [];
  for (const [ax, sgn] of [['z', 1], ['z', -1], ['x', 1], ['x', -1]] as const) {
    const pt = (half: number, y: number): P3 => (ax === 'z' ? [0, y, sgn * half] : [sgn * half, y, 0]);
    const h0 = ax === 'z' ? o.b : o.a;
    const h1 = ax === 'z' ? m.b : m.a;
    out.push(rod(pt(h0, y0), pt(h0, -0.06), r), rod(pt(h0, -0.06), pt(h1, top * 0.6), r), rod(pt(h1, top * 0.6), [0, apexY, 0], r));
  }
  return out;
}

/** Small round boss on the side of a helmet (visor pivots, rivets), facing +X or -X. */
function sideBoss(sx: number, y: number, r: number, depth: number, x = OUT.a): THREE.BufferGeometry {
  const g = prism(8, r, depth);
  g.rotateZ(Math.PI / 2);
  g.translate(sx * (x + depth / 2 - 0.01), y, 0);
  return g;
}

function bicorne(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const black = opts?.primary ?? DEFAULT.bicorne;
  const white = hex('#f2f2ee');
  const parts: THREE.BufferGeometry[] = [];
  // worn side to side: a tall crescent brim in front and a lower one behind, both sweeping round
  // to points well past the sides of the head; a low crown cap fills the space between
  const W = 1.2; // half span to the points
  const TH = 0.1;
  const LEAN = -0.2; // the front brim leans back a little
  const front = range(14, (t) => {
    const y0 = -0.3 + 0.14 * t * t;
    return { x: t * W, z: 0.62 - 0.46 * t * t, y0, y1: y0 + 0.04 + 0.9 * Math.pow(1 - t * t, 0.75) };
  });
  const back = range(14, (t) => {
    const y0 = -0.3 + 0.14 * t * t;
    return { x: t * W, z: -(0.56 - 0.4 * t * t), y0, y1: y0 + 0.04 + 0.7 * Math.pow(1 - t * t, 0.75) };
  });
  parts.push(...sweepPanel(front, TH, LEAN).map((g) => toFF(g, black)));
  parts.push(...sweepPanel(back, TH, 0.16).map((g) => toFF(g, black)));
  // crown cap over the head top, between the brims
  parts.push(toFF(rings([[grow(HEAD_OCT, 0.04), -0.3], [oct(0.62, 0.5, 0.2), 0.08], [oct(0.4, 0.28, 0.12), 0.3]]), black));
  // close the points where the brims meet
  for (const side of [-1, 1]) {
    const f = front[side < 0 ? 0 : front.length - 1];
    const b = back[side < 0 ? 0 : back.length - 1];
    parts.push(toFF(convex([[f.x, f.y0, f.z + TH / 2], [f.x, f.y1, f.z + TH / 2], [b.x, b.y0, b.z - TH / 2], [b.x, b.y1, b.z - TH / 2], [f.x * 0.94, f.y0, 0], [f.x * 0.94, f.y1, 0]]), black));
  }
  // skull and crossbones on the front brim, centred, tilted to its lean
  const tilt = Math.atan(-LEAN);
  const emblem: THREE.BufferGeometry[] = [];
  const skull = prism(8, 0.12, 0.03);
  skull.rotateX(Math.PI / 2);
  skull.translate(0, 0.06, 0);
  const jaw = chamferedBox(0.13, 0.08, 0.03, 0.01);
  jaw.translate(0, -0.06, 0);
  emblem.push(skull, jaw);
  for (const sg of [-1, 1]) {
    const bone = chamferedBox(0.42, 0.04, 0.02, 0.008);
    bone.rotateZ(sg * 0.62);
    bone.translate(0, -0.04, -0.012);
    emblem.push(bone);
    for (const e of [-1, 1]) {
      const end = prism(8, 0.035, 0.02);
      end.rotateX(Math.PI / 2);
      end.translate(e * 0.18 * Math.cos(0.62), -0.04 + e * sg * 0.18 * Math.sin(0.62), -0.012);
      emblem.push(end);
    }
  }
  const eyes: THREE.BufferGeometry[] = [];
  for (const sg of [-1, 1]) {
    const eye = prism(6, 0.032, 0.02);
    eye.rotateX(Math.PI / 2);
    eye.translate(sg * 0.05, 0.065, 0.012);
    eyes.push(eye);
  }
  const ey = 0.16; // emblem centre height on the brim
  const place = (g: THREE.BufferGeometry) => {
    g.rotateX(-tilt);
    g.translate(0, ey, 0.62 + TH / 2 + LEAN * (ey - -0.3) + 0.012);
    return g;
  };
  for (const g of emblem) parts.push(toFF(place(g), white));
  for (const g of eyes) parts.push(toFF(place(g), hex('#1e1e22'))); // skull decal: eye holes
  return parts;
}

function spaceHelmet(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.spaceHelmet;
  return [
    toFF(helmetCap(-0.34, 0.24), c),
    ...shell(IN, LOW, IN, -0.34, T, NOT_FRONT).map((g) => toFF(g, c)),
    // chin guard below the mouth
    toFF(slab(IN, LOW, IN, -0.98, T, 1), c),
    // a thin rim around the face opening
    ...[-1, 1].map((s) => toFF(rod(sidePoint(OUT, LOW, s > 0 ? 0 : 3, s > 0 ? 0.55 : 0.45), sidePoint(OUT, -0.34, s > 0 ? 0 : 3, s > 0 ? 0.55 : 0.45), 0.03), c)),
  ];
}

function crown(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const gold = opts?.primary ?? DEFAULT.crown;
  const inner = grow(HEAD_OCT, 0.03);
  const outer = grow(inner, 0.07);
  const yb = -0.44;
  const yt = -0.06;
  const parts: THREE.BufferGeometry[] = [];
  // tall band with a raised rim around its middle
  for (const s of ALL) parts.push(toFF(slab(inner, yb, inner, yt, 0.07, s), gold));
  for (const s of ALL) parts.push(toFF(slab(outer, yb + 0.15, outer, yb + 0.22, 0.03, s), gold));
  // sharp crenellations: two on the front, back and sides, one on each corner cut
  const pointsOn: [number, number[]][] = [[1, [0.25, 0.75]], [5, [0.25, 0.75]], [3, [0.25, 0.75]], [7, [0.25, 0.75]], [0, [0.5]], [2, [0.5]], [4, [0.5]], [6, [0.5]]];
  for (const [side, fs] of pointsOn) {
    const w = fs.length === 2 ? 0.25 : 0.5;
    for (const f of fs) {
      const pts: P3[] = [];
      for (const o of [inner, outer]) pts.push(sidePoint(o, yt - 0.01, side, f - w), sidePoint(o, yt - 0.01, side, f + w));
      pts.push(sidePoint(grow(inner, 0.02), yt + 0.3, side, f), sidePoint(grow(inner, 0.05), yt + 0.3, side, f));
      parts.push(toFF(convex(pts), gold));
    }
  }
  // ribbed dome rising inside the band, with a stud on top
  parts.push(toFF(rings([[grow(HEAD_OCT, 0.0), yt - 0.02], [oct(0.56, 0.52, 0.2), 0.16], [oct(0.3, 0.27, 0.11), 0.3]]), gold));
  for (const side of [1, 3, 5, 7]) {
    const a = sidePoint(grow(HEAD_OCT, 0.02), yt, side, 0.5);
    const m = sidePoint(oct(0.58, 0.54, 0.21), 0.17, side, 0.5);
    parts.push(toFF(rod(a, m, 0.045), gold), toFF(rod(m, [m[0] * 0.45, 0.31, m[2] * 0.45], 0.045), gold));
  }
  parts.push(toFF(prism(8, 0.13, 0.12).translate(0, 0.36, 0), gold));
  // neck guard round the sides and back, and short cheek flaps by the face
  parts.push(...shell(grow(HEAD_OCT, 0.07), -1.06, grow(HEAD_OCT, 0.07), yb + 0.02, 0.06, [3, 4, 5, 6, 7]).map((g) => toFF(g, gold)));
  parts.push(toFF(slab(grow(HEAD_OCT, 0.07), -0.86, grow(HEAD_OCT, 0.07), yb + 0.02, 0.06, 0, 0, 0.45), gold));
  parts.push(toFF(slab(grow(HEAD_OCT, 0.07), -0.86, grow(HEAD_OCT, 0.07), yb + 0.02, 0.06, 2, 0.55, 1), gold));
  return parts;
}


/**
 * A feather plume: a flat ribbon swept along a path that curls in a plane (given by its normal). It
 * is broad in the plane of the curl and thin edge-on, widest a little past the base, tapering to a point.
 */
function plume(path: P3[], width: number, thick = 0.07, planeNormal: P3 = [1, 0, 0]): THREE.BufferGeometry[] {
  const n = path.length;
  const section = (i: number): P3[] => {
    const p = path[i];
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(n - 1, i + 1)];
    // tangent, then the broad direction = tangent x plane normal (lies in the curl plane)
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const tz = b[2] - a[2];
    const [px, py, pz] = planeNormal;
    let wx = ty * pz - tz * py;
    let wy = tz * px - tx * pz;
    let wz = tx * py - ty * px;
    const l = Math.hypot(wx, wy, wz) || 1;
    wx /= l;
    wy /= l;
    wz /= l;
    const t = i / (n - 1);
    const w = width * (0.55 + 1.6 * t * (1 - t) * 1.6) * (1 - 0.85 * Math.pow(t, 3)); // swell, then taper
    const th = thick * (1 - 0.6 * t);
    const out: P3[] = [];
    for (const sw of [-1, 1]) for (const sn of [-1, 1]) out.push([p[0] + (sw * w * wx) / 2 + (sn * th * px) / 2, p[1] + (sw * w * wy) / 2 + (sn * th * py) / 2, p[2] + (sw * w * wz) / 2 + (sn * th * pz) / 2]);
    return out;
  };
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n - 1; i++) out.push(convex([...section(i), ...section(i + 1)]));
  return out;
}

function forestHat(opts?: AccessoryBuildOptions, plumed = false): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.forestHat;
  const parts: THREE.BufferGeometry[] = [];
  // teardrop brim seen from above: rounded at the front, drawn out to a point at the back
  const outline: [number, number][] = [];
  for (let k = 0; k <= 16; k++) {
    const a = Math.PI * 1.1 - (k / 16) * Math.PI * 1.2; // front arc, from left round to right
    outline.push([1.0 * Math.cos(a), 0.1 + 0.86 * Math.sin(a)]);
  }
  outline.push([0.42, -0.78], [0, -1.36], [-0.42, -0.78]);
  const brim = extrude(outline, 0.08); // outline is (x, z): after the turn below, its y becomes world z
  brim.rotateX(Math.PI / 2);
  brim.translate(0, -0.2, 0);
  parts.push(toFF(brim, c));
  // crown: hugs the head top and rises to a peak set toward the back, sloping down to the front
  const base = ring(grow(HEAD_OCT, 0.07), -0.2);
  const mid = ring(oct(0.6, 0.56, 0.2), 0.1).map(([x, y, z]) => [x, y, z - 0.1] as P3);
  // peak set well back, so the crown slopes down toward the front like the reference cap
  parts.push(toFF(convex([...base, ...mid, [0, 0.52, -0.52], [0.1, 0.48, -0.52], [-0.1, 0.48, -0.52]]), c));
  if (plumed) {
    const pc = opts?.secondary ?? PLUME_RED;
    // feather from a hole at the side-back, curling up and back
    // feather tucked into the side of the crown on the wearer's right (the viewer's left), rising
    // almost upright with a slight outward curl, broad when seen from the front
    const path: P3[] = [];
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      path.push([-0.34 - 0.2 * Math.sin(t * Math.PI * 0.8) + 0.06 * t * t, -0.02 + 1.12 * t, -0.16 - 0.1 * t]);
    }
    parts.push(...plume(path, 0.24, 0.07, [0, 0, 1]).map((g) => toFF(g, pc)));
  }
  return parts;
}

function wizardHat(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.wizardHat;
  const parts: THREE.BufferGeometry[] = [];
  // wide round brim
  parts.push(toFF(prism(16, 1.02, 0.08).translate(0, -0.2, 0), c));
  // one continuous octagonal cone that bends back toward the tip, with a few soft fold creases
  // (rings a touch wider) like floppy cloth, rather than separate stacked pieces
  const N = 14;
  const ring8 = (y: number, z: number, r: number): P3[] => {
    const pts: P3[] = [];
    for (let k = 0; k < 8; k++) {
      const a = Math.PI / 8 + (k * Math.PI) / 4;
      pts.push([r * Math.cos(a), y, z + r * Math.sin(a)]);
    }
    return pts;
  };
  const folds = [0.36, 0.6, 0.8];
  const rings: P3[][] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = -0.2 + 1.66 * t;
    const z = -0.6 * Math.pow(t, 2.0); // bends backward, away from the face, more toward the tip
    let r = 0.92 * Math.pow(1 - t, 0.9) + 0.02;
    for (const f of folds) r += 0.035 * Math.exp(-Math.pow((t - f) / 0.03, 2));
    rings.push(ring8(y, z, r));
  }
  for (let i = 0; i < N; i++) parts.push(toFF(convex([...rings[i], ...rings[i + 1]]), c));
  // small buckle on the front of the band
  parts.push(toFF(chamferedBox(0.2, 0.18, 0.05, 0.02).translate(0, -0.04, 0.84), c));
  return parts;
}

function bandana(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.bandana;
  const parts: THREE.BufferGeometry[] = [];
  // snug cloth cap, puffing out and sloping down toward the back of the head
  parts.push(toFF(rings([[grow(HEAD_OCT, 0.03), -0.3], [grow(HEAD_OCT, 0.05), -0.06], [oct(0.6, 0.6, 0.22), 0.12], [oct(0.36, 0.36, 0.14), 0.2]],
    [[0, 0.08, -0.7], [0.3, 0.02, -0.72], [-0.3, 0.02, -0.72], [0, -0.2, -0.74], [0.4, -0.22, -0.7], [-0.4, -0.22, -0.7]]), c));
  // rolled band hugging the head across the brow
  parts.push(...shell(grow(HEAD_OCT, 0.03), -0.42, grow(HEAD_OCT, 0.03), -0.28, 0.06, ALL).map((g) => toFF(g, c)));
  // knot at the back on the wearer's right (-X), with two flat tails hanging to the neck
  const knotAt: P3 = [-0.46, -0.34, -0.7];
  parts.push(toFF(chamferedBox(0.34, 0.28, 0.24, 0.07).translate(knotAt[0], knotAt[1], knotAt[2]), c));
  const tail = (dx: number, dz: number, len: number): P3[] => {
    const pts: P3[] = [];
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      pts.push([knotAt[0] + dx * t, knotAt[1] - 0.1 - len * t, knotAt[2] - 0.06 + dz * t - 0.05 * Math.sin(t * Math.PI)]);
    }
    return pts;
  };
  parts.push(...plume(tail(-0.16, -0.08, 0.66), 0.3, 0.06, [0, 0, 1]).map((g) => toFF(g, c)));
  parts.push(...plume(tail(0.1, -0.12, 0.54), 0.26, 0.06, [0, 0, 1]).map((g) => toFF(g, c)));
  return parts;
}

function knightHelmet(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.knightHelmet;
  const y0 = -0.36;
  const flare = grow(HEAD_OCT, 0.16);
  return [
    toFF(helmetCap(y0, 0.22, 0.4), c),
    ...ridges(y0, 0.22, 0.4).map((g) => toFF(g, c)),
    // brow band
    ...shell(OUT, -0.41, OUT, -0.29, 0.04, ALL).map((g) => toFF(g, c)),
    // nose guard between the eyes
    toFF(convex([[-0.05, -0.41, OUT.b - 0.02], [0.05, -0.41, OUT.b - 0.02], [-0.05, -0.41, OUT.b + 0.05], [0.05, -0.41, OUT.b + 0.05],
      [-0.035, -0.68, OUT.b - 0.02], [0.035, -0.68, OUT.b - 0.02], [-0.03, -0.68, OUT.b + 0.04], [0.03, -0.68, OUT.b + 0.04]]), c),
    // neck and cheek guard flaring out at the back and sides
    ...shell(flare, LOW, IN, y0, T, [3, 4, 5, 6, 7]).map((g) => toFF(g, c)),
  ];
}

function visorHelmet(opts?: AccessoryBuildOptions, raised = false): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.visorHelmet;
  const tint = opts?.secondary ?? VISOR_TINT;
  const visor = { alpha: opts?.secondaryTransparent === false ? 1 : 0.45 };
  const vIn = grow(HEAD_OCT, 0.15);
  // hinge on the side bosses, near the centre of the cap's curve so the visor swings clear of it
  const HINGE_Y = -0.25;
  // the visor: a tinted panel over the face with short returns on the sides
  let visorParts = [
    ...[0, 1, 2].map((s) => slab(vIn, -1.0, vIn, -0.28, 0.035, s)),
    ...[3, 7].map((s) => slab(vIn, -0.62, vIn, -0.28, 0.035, s, s === 3 ? 0 : 0.8, s === 3 ? 0.2 : 1)),
  ];
  if (raised) {
    // the same visor swung up on its hinge: scaled a touch about the hinge so its swing clears
    // the cap, then rotated until its lower edge sits just above the face opening (top y = -0.34)
    visorParts = visorParts.map((g) => g.translate(0, -HINGE_Y, 0).scale(1, 1.07, 1.07).rotateX(-0.72).translate(0, HINGE_Y, 0));
  }
  return [
    toFF(helmetCap(-0.34, 0.22), c),
    ...shell(IN, LOW, IN, -0.34, T, NOT_FRONT).map((g) => toFF(g, c)),
    toFF(slab(IN, LOW, IN, -0.98, T, 1), c),
    ...visorParts.map((g) => toFF(g, tint, visor)),
    ...[-1, 1].map((s) => toFF(sideBoss(s, HINGE_Y, 0.1, 0.06, vIn.a), c)),
  ];
}

function hood(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.hood;
  const parts: THREE.BufferGeometry[] = [];
  const TH = 0.08;
  // cowl cross-sections from the shoulder skirt up to the crown (inner surfaces)
  const L: [Oct, number][] = [
    [oct(0.98, 0.7, 0.32), -1.22], // skirt resting on the shoulders (within the torso width)
    [oct(0.84, 0.74, 0.3), -0.98],
    [grow(HEAD_OCT, 0.1), -0.3],
    [oct(0.66, 0.7, 0.26), 0.05],
  ];
  const FRONT = 1;
  for (let i = 0; i < L.length - 1; i++) {
    const [o0, y0] = L[i];
    const [o1, y1] = L[i + 1];
    // the face opening: no front wall between the chin drape and the brow
    const sides = i === 1 ? ALL.filter((s) => s !== FRONT) : ALL;
    parts.push(...shell(o0, y0, o1, y1, TH, sides).map((g) => toFF(g, c)));
  }
  // crown: rises to a soft peak toward the back
  parts.push(toFF(rings([[grow(oct(0.66, 0.7, 0.26), TH), 0.05], [oct(0.42, 0.5, 0.17), 0.3]], [[0, 0.5, -0.28]]), c));
  // thick rolled rim around the oval face opening
  const zr = grow(HEAD_OCT, 0.1).b + TH;
  const rim: P3[] = [
    [-0.5, -0.98, zr - 0.04], [-0.54, -0.7, zr], [-0.5, -0.42, zr + 0.02], [-0.3, -0.26, zr + 0.04], [0, -0.22, zr + 0.05],
    [0.3, -0.26, zr + 0.04], [0.5, -0.42, zr + 0.02], [0.54, -0.7, zr], [0.5, -0.98, zr - 0.04],
  ];
  for (let i = 0; i < rim.length - 1; i++) parts.push(toFF(rod(rim[i], rim[i + 1], 0.08), c));
  parts.push(toFF(rod(rim[rim.length - 1], rim[0], 0.08), c));
  return parts;
}

function grilleHelmet(opts?: AccessoryBuildOptions, plumed = false): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.grilleHelmet;
  const y0 = -0.36;
  const parts: THREE.BufferGeometry[] = [
    // rounded dome
    toFF(rings([[OUT, y0], [OUT, -0.1], [oct(0.62, 0.58, 0.24), 0.12], [oct(0.42, 0.38, 0.16), 0.24], [oct(0.2, 0.18, 0.08), 0.3]]), c),
    ...shell(IN, LOW, IN, y0, T, NOT_FRONT).map((g) => toFF(g, c)),
    toFF(slab(IN, LOW, IN, -0.98, T, 1), c),
  ];
  // ridge crest from brow to nape, stud on top
  const crest: P3[] = [[0, -0.12, OUT.b + 0.02], [0, 0.12, 0.6], [0, 0.26, 0.4], [0, 0.32, 0], [0, 0.26, -0.4], [0, 0.12, -0.6], [0, -0.12, -OUT.b - 0.02]];
  for (let i = 0; i < crest.length - 1; i++) parts.push(toFF(rod(crest[i], crest[i + 1], 0.06), c));
  parts.push(toFF(prism(8, 0.13, 0.12).translate(0, 0.38, 0), c));
  // protruding visor: curved brow and chin bands joined by three broad bars, hinged at the sides
  const zf = OUT.b + 0.16;
  const band = (yb: number, yt: number) =>
    sweepPanel(range(10, (t) => ({ x: t * (OUT.a + 0.02), z: zf - 0.32 * Math.pow(Math.abs(t), 3), y0: yb, y1: yt })), 0.07);
  parts.push(...band(-0.5, -0.38).map((g) => toFF(g, c)));
  parts.push(...band(-1.02, -0.9).map((g) => toFF(g, c)));
  for (const x of [-0.3, 0, 0.3]) {
    const zb = zf - 0.32 * Math.pow(Math.abs(x) / (OUT.a + 0.02), 3);
    parts.push(toFF(chamferedBox(0.14, 0.42, 0.07, 0.02).translate(x, -0.7, zb), c));
  }
  parts.push(...[-1, 1].map((s) => toFF(sideBoss(s, -0.62, 0.12, 0.07), c)));
  if (plumed) {
    const pc = opts?.secondary ?? PLUME_BLUE;
    // two-lobed plume from the crest stud, rising and sweeping back in waves
    const a: P3[] = [[0, 0.42, 0], [0, 0.66, 0], [0, 0.88, -0.08], [0, 1.02, -0.24], [0.01, 1.04, -0.44], [0.02, 1.0, -0.62], [0.03, 1.04, -0.8], [0.04, 1.16, -0.94], [0.04, 1.32, -1.02]];
    const b: P3[] = [[0, 0.6, -0.02], [0.03, 0.7, -0.22], [0.05, 0.72, -0.42], [0.07, 0.66, -0.62], [0.09, 0.66, -0.82], [0.1, 0.76, -1.0], [0.1, 0.92, -1.1]];
    parts.push(...plume(a, 0.24).map((g) => toFF(g, pc)));
    parts.push(...plume(b, 0.2).map((g) => toFF(g, pc)));
  }
  return parts;
}

function pointedHelmet(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.pointedHelmet;
  const y0 = -0.33;
  return [
    toFF(rings([[OUT, y0], [OUT, -0.02], [oct(0.5, 0.46, 0.2), 0.3]], [[0, 0.58, 0]]), c),
    ...ridges(y0, 0.5, 0.58).map((g) => toFF(g, c)),
    ...shell(IN, LOW, IN, y0, T, NOT_FRONT).map((g) => toFF(g, c)),
    // face opening: a chin bar below the mouth and narrow cheek strips
    toFF(slab(IN, LOW, IN, -0.95, T, 1), c),
    toFF(slab(IN, -0.95, IN, y0, T, 1, 0, 0.12), c),
    toFF(slab(IN, -0.95, IN, y0, T, 1, 0.88, 1), c),
    // a lip around the opening
    ...shell(OUT, -0.37, OUT, -0.29, 0.03, [0, 1, 2]).map((g) => toFF(g, c)),
  ];
}

function tricorne(opts?: AccessoryBuildOptions): THREE.BufferGeometry[] {
  const c = opts?.primary ?? DEFAULT.tricorne;
  const trim = c;
  const parts: THREE.BufferGeometry[] = [toFF(rings([[grow(HEAD_OCT, 0.05), -0.22], [oct(0.55, 0.5, 0.18), 0.15]]), c)];
  // the upturned brim, seen from above a rounded triangle: front corner and two back corners,
  // each wall bowed outward around the head's corners
  const front: [number, number] = [0, 1.28];
  const bl: [number, number] = [-1.2, -0.78];
  const br: [number, number] = [1.2, -0.78];
  const path: [number, number][] = [front, [-0.8, 0.46], bl, [0, -0.8], br, [0.8, 0.46], front];
  const yb = -0.22;
  for (let i = 0; i < path.length - 1; i++) {
    const [p, q] = [path[i], path[i + 1]];
    const corner = (k: [number, number]) => k === front || k === bl || k === br;
    const top = (k: [number, number]) => (corner(k) ? 0.42 : 0.26);
    const lean = 0.2; // walls lean outward as they rise
    const out = (k: [number, number], d: number): [number, number] => {
      const l = Math.hypot(k[0], k[1]);
      return [k[0] * (1 + d / l), k[1] * (1 + d / l)];
    };
    const pts: P3[] = [];
    for (const k of [p, q]) {
      const o = out(k, lean);
      pts.push([k[0], yb, k[1]], [o[0], top(k), o[1]]);
      const ki = out(k, -0.07);
      const oi = out(k, lean - 0.07);
      pts.push([ki[0], yb, ki[1]], [oi[0], top(k), oi[1]]);
    }
    parts.push(toFF(convex(pts), c));
    // flat brim floor under the wall, between the wall and the crown
    const fl: P3[] = [];
    for (const k of [p, q]) {
      const ki = out(k, -0.3);
      fl.push([k[0], yb, k[1]], [k[0], yb + 0.05, k[1]], [ki[0], yb, ki[1]], [ki[0], yb + 0.05, ki[1]]);
    }
    parts.push(toFF(convex(fl), c));
    // gold edge along the top of the wall
    parts.push(toFF(rod([out(p, lean)[0], top(p), out(p, lean)[1]], [out(q, lean)[0], top(q), out(q, lean)[1]], 0.035), trim));
  }
  return parts;
}

export const HATS: Accessory[] = [
  { id: 'hat-bicorne', name: 'Pirate Bicorne', slot: 'hat', inspiredBy: 'classic toy-figure pirate captain hat', build: bicorne, colors: { primary: DEFAULT.bicorne } },
  { id: 'hat-space-helmet', name: 'Space Helmet', slot: 'hat', inspiredBy: 'classic toy-figure open-face space helmet', build: spaceHelmet, colors: { primary: DEFAULT.spaceHelmet } },
  { id: 'hat-crown', name: 'Crown', slot: 'hat', inspiredBy: 'classic toy-figure royal crown', build: crown, colors: { primary: DEFAULT.crown } },
  { id: 'hat-knight-helmet', name: 'Knight Helmet', slot: 'hat', inspiredBy: 'classic toy-figure helmet with nose and neck guard', build: knightHelmet, colors: { primary: DEFAULT.knightHelmet } },
  { id: 'hat-visor-helmet', name: 'Visor Helmet', slot: 'hat', inspiredBy: 'classic toy-figure helmet with a see-through visor', build: visorHelmet, colors: { primary: DEFAULT.visorHelmet, secondary: { name: 'Visor', color: VISOR_TINT, transparent: true } } },
  { id: 'hat-visor-helmet-raised', name: 'Visor Helmet (raised)', slot: 'hat', inspiredBy: 'classic toy-figure space explorer helmet with the visor up', build: (o) => visorHelmet(o, true), colors: { primary: DEFAULT.visorHelmet, secondary: { name: 'Visor', color: VISOR_TINT, transparent: true } } },
  { id: 'hat-hood', name: 'Hood', slot: 'hat', inspiredBy: 'classic toy-figure cowl hood', build: hood, colors: { primary: DEFAULT.hood } },
  { id: 'hat-grille-helmet', name: 'Grille Helmet', slot: 'hat', inspiredBy: 'classic toy-figure knight helmet with bar visor', build: grilleHelmet, colors: { primary: DEFAULT.grilleHelmet } },
  { id: 'hat-grille-helmet-plumed', name: 'Grille Helmet (plumed)', slot: 'hat', inspiredBy: 'classic toy-figure knight helmet with a plume', build: (o) => grilleHelmet(o, true), colors: { primary: DEFAULT.grilleHelmet, secondary: { name: 'Plume', color: PLUME_BLUE, transparent: false } } },
  { id: 'hat-forest', name: 'Forest Hat', slot: 'hat', inspiredBy: 'classic toy-figure forest ranger cap', build: (o) => forestHat(o), colors: { primary: DEFAULT.forestHat } },
  { id: 'hat-forest-plumed', name: 'Forest Hat (plumed)', slot: 'hat', inspiredBy: 'classic toy-figure forest ranger cap with a feather', build: (o) => forestHat(o, true), colors: { primary: DEFAULT.forestHat, secondary: { name: 'Plume', color: PLUME_RED, transparent: false } } },
  { id: 'hat-bandana', name: 'Bandana', slot: 'hat', inspiredBy: 'classic toy-figure pirate bandana', build: bandana, colors: { primary: DEFAULT.bandana } },
  { id: 'hat-wizard', name: 'Wizard Hat', slot: 'hat', inspiredBy: 'classic toy-figure wizard hat', build: wizardHat, colors: { primary: DEFAULT.wizardHat } },
  { id: 'hat-pointed-helmet', name: 'Pointed Helmet', slot: 'hat', inspiredBy: 'classic toy-figure pointed knight helmet', build: pointedHelmet, colors: { primary: DEFAULT.pointedHelmet } },
  { id: 'hat-tricorne', name: 'Tricorne', slot: 'hat', inspiredBy: 'classic toy-figure three-cornered hat', build: tricorne, colors: { primary: DEFAULT.tricorne } },
];
