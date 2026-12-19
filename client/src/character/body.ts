/**
 * The Octabrikkian body: chamfered, octagonal-section parts joined by octagonal pegs, after the
 * project's own concept art (reference/concepts/octabrikkian*.png, kept outside the repo).
 *
 * Units are studs. Feet stand on y = 0, the figure faces +Z. About 5.3 studs tall.
 */
import * as THREE from 'three';
import { BodyPart } from './catalog';
import { RGB, SurfaceRule, chamferedBox, chamferedBox3, convex, frustum, hex, merge, prism, surfaceFaces, toFF } from './geometry';
import { knob, rod } from './accessories/shapes';
import { createStudGeometry } from '../render/studs3d';
import { Surface } from '../world/brick';

// Brick surfaces on the figure: one texture cell per stud, centred on each part.
/**
 * Chamfer scale for the body (not the head): 1 with the Bevels setting on, 0 with it off, which
 * gives the parts sharp square edges. buildBodyPart sets it around each build.
 */
let chamferK = 1;
const ch = (c: number) => c * chamferK;
const cbox = (w: number, h: number, d: number, c: number) => chamferedBox(w, h, d, ch(c));
const cbox3 = (w: number, h: number, d: number, cv: number, ct: number, cb: number) => chamferedBox3(w, h, d, ch(cv), ch(ct), ch(cb));
const headBox = chamferedBox;

const UP = (_x: number, ny: number) => ny > 0.95;
const DOWN = (_x: number, ny: number) => ny < -0.95;
const top = (surface: number, cx: number, cz: number): SurfaceRule => ({ test: UP, surface, u: (x) => x + cx, v: (_x, _y, z) => z + cz });
const bottom = (surface: number, cx: number, cz: number): SurfaceRule => ({ test: DOWN, surface, u: (x) => x + cx, v: (_x, _y, z) => z + cz });

import { HEAD_CHAMFER, HEAD_D, HEAD_H, HEAD_W } from './headDims';
export { HEAD_CHAMFER, HEAD_D, HEAD_H, HEAD_W };
/** Width (and height) of the head front that the face canvas covers. */
export const FACE_SPAN = 1.05;

export const TORSO_W = 2.0;
export const TORSO_H = 1.7;
export const TORSO_D = 1.0;

const HIPS_H = 0.32;
export const LEG_W = 0.98;
export const LEG_H = 1.95;
const LEG_D = 1.0;
const FOOT_H = 0.46;

export const ARM_W = 0.85;
export const ARM_H = 1.85;
const ARM_D = 0.95;

// vertical layout
export const LEG_TOP = LEG_H;
export const HIPS_TOP = LEG_TOP + HIPS_H;
export const TORSO_TOP = HIPS_TOP + TORSO_H;
/** The head sits straight on the torso (no neck piece). */
export const HEAD_BOTTOM = TORSO_TOP;
export const HEAD_TOP = HEAD_BOTTOM + HEAD_H;

/** Joint positions in figure space. */
export const JOINTS = {
  neck: new THREE.Vector3(0, HEAD_BOTTOM, 0),
  // the figure faces +Z, so its right side is -X and its left side is +X
  leftShoulder: new THREE.Vector3(TORSO_W / 2 + 0.06 + ARM_W / 2, TORSO_TOP - 0.32, 0),
  rightShoulder: new THREE.Vector3(-(TORSO_W / 2 + 0.06 + ARM_W / 2), TORSO_TOP - 0.32, 0),
  leftHip: new THREE.Vector3(LEG_W / 2 + 0.02, LEG_TOP, 0),
  rightHip: new THREE.Vector3(-(LEG_W / 2 + 0.02), LEG_TOP, 0),
};
/** Hand (tool grip) in arm space (either arm): the arm hangs along -Y from the shoulder pivot. */
// The grip sits about 0.25 studs inside the end of the arm, so handles disappear into the "fist".
export const HAND = new THREE.Vector3(0, -(ARM_H - 0.3) + 0.25, 0);

/** Shape variants per body part (colours still come from the spec). */
export const PART_VARIANTS: Record<BodyPart, { id: string; name: string }[]> = {
  head: [{ id: 'standard', name: 'Standard' }],
  torso: [{ id: 'standard', name: 'Standard' }, { id: 'narrow', name: 'Narrow' }, { id: 'skeleton', name: 'Skeleton' }],
  hips: [{ id: 'standard', name: 'Standard' }, { id: 'skeleton', name: 'Skeleton' }],
  leftArm: [{ id: 'standard', name: 'Standard' }, { id: 'skeleton', name: 'Skeleton' }, { id: 'hook', name: 'Hook' }],
  rightArm: [{ id: 'standard', name: 'Standard' }, { id: 'skeleton', name: 'Skeleton' }, { id: 'hook', name: 'Hook' }],
  leftLeg: [{ id: 'standard', name: 'Standard' }, { id: 'skeleton', name: 'Skeleton' }, { id: 'peg', name: 'Peg Leg' }],
  rightLeg: [{ id: 'standard', name: 'Standard' }, { id: 'skeleton', name: 'Skeleton' }, { id: 'peg', name: 'Peg Leg' }],
};

const STEEL: RGB = hex('#b8bcc2');
const WOOD: RGB = hex('#7a5230');

/** Each part's geometry in its own joint space (head/arms/legs) or figure space (torso, hips). */
/** Real octagonal studs for a figure part (when 3D studs are on): stud centres in part space. */
function studsOn(part: BodyPart, variant: string): [number, number, number][] {
  const skeleton = variant === 'skeleton';
  switch (part) {
    case 'torso':
      return []; // the torso's single neck stud is always real geometry (buildBodyPart)
    case 'hips':
      return skeleton ? [] : [[-0.5, HIPS_TOP, 0], [0.5, HIPS_TOP, 0]];
    case 'leftArm':
    case 'rightArm':
      return skeleton ? [] : [[0, 0.3, 0]];
    case 'leftLeg':
    case 'rightLeg':
      return skeleton ? [[0, 0, 0]] : [[0, 0, 0]];
    default:
      return [];
  }
}

/** A body part, with real 3D studs on its stud surfaces if `studs3d`; sharp edges if `bevels` is off. */
export function buildBodyPart(part: BodyPart, rgb: RGB, variant = 'standard', studs3d = false, bevels = true): THREE.BufferGeometry {
  chamferK = bevels ? 1 : 0;
  let base: THREE.BufferGeometry;
  try {
    base = buildBodyPartBase(part, rgb, variant);
  } finally {
    chamferK = 1;
  }
  // one stud in the middle of the torso top, under the head (the neck), in every render mode
  if (part === 'torso') base = merge([base, toFF(createStudGeometry().translate(0, TORSO_TOP, 0), rgb)]);
  if (!studs3d) return base;
  const pts = studsOn(part, variant);
  if (!pts.length) return base;
  const studs = pts.map(([x, y, z]) => toFF(createStudGeometry().translate(x, y, z), rgb));
  return merge([base, ...studs]);
}

function buildBodyPartBase(part: BodyPart, rgb: RGB, variant = 'standard'): THREE.BufferGeometry {
  if (variant !== 'standard') {
    const v = buildVariant(part, rgb, variant);
    if (v) return v;
  }
  switch (part) {
    case 'head': {
      // head space: origin at the neck joint, head sits on top
      const head = headBox(HEAD_W, HEAD_H, HEAD_D, HEAD_CHAMFER);
      head.translate(0, HEAD_H / 2, 0);
      // the face canvas maps onto the middle of the front (features read bigger, like the concept)
      return toFF(head, rgb, { decal: { x0: -FACE_SPAN / 2, x1: FACE_SPAN / 2, y0: HEAD_H / 2 - FACE_SPAN / 2, y1: HEAD_H / 2 + FACE_SPAN / 2, minNz: 0.2 } });
    }
    case 'torso': {
      const t = cbox3(TORSO_W, TORSO_H, TORSO_D, 0.08, 0.08, 0.03);
      t.translate(0, HIPS_TOP + TORSO_H / 2, 0);
      return surfaceFaces(toFF(t, rgb, { decal: { x0: -TORSO_W / 2, x1: TORSO_W / 2, y0: HIPS_TOP, y1: TORSO_TOP, minNz: 0.5 } }), [
        bottom(Surface.Inlet, TORSO_W / 2, TORSO_D / 2),
        { test: (nx) => Math.abs(nx) > 0.95, surface: Surface.Weld, u: (_x, _y, z) => z + TORSO_D / 2, v: (_x, y) => y },
      ]);
    }
    case 'hips': {
      // flared belt piece: narrower on top, wider at the bottom, like the concept art
      const wt = TORSO_W * 0.94 / 2;
      const wb = TORSO_W * 1.05 / 2;
      const dt = TORSO_D * 0.96 / 2;
      const db = TORSO_D * 1.04 / 2;
      const c = ch(0.05);
      const pts: [number, number, number][] = [];
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          pts.push([sx * (wt - c), HIPS_TOP, sz * dt], [sx * wt, HIPS_TOP, sz * (dt - c)]);
          pts.push([sx * (wb - c), LEG_TOP, sz * db], [sx * wb, LEG_TOP, sz * (db - c)]);
        }
      return surfaceFaces(toFF(convex(pts), rgb), [top(Surface.Studs, TORSO_W / 2, TORSO_D / 2)]);
    }
    case 'leftArm':
    case 'rightArm': {
      // arm space: origin at the shoulder pivot, hangs down
      const a = cbox(ARM_W, ARM_H, ARM_D, 0.1);
      a.translate(0, -ARM_H / 2 + 0.3, 0);
      const peg = prism(8, 0.17, 0.2);
      peg.rotateZ(Math.PI / 2);
      peg.translate(part === 'leftArm' ? -ARM_W / 2 - 0.04 : ARM_W / 2 + 0.04, 0, 0); // toward the torso
      return merge([surfaceFaces(toFF(a, rgb), [top(Surface.Studs, 0.5, 0.5), bottom(Surface.Inlet, 0.5, 0.5)]), toFF(peg, rgb)]);
    }
    case 'leftLeg':
    case 'rightLeg': {
      // leg space: origin at the hip joint, leg hangs down to y = -LEG_H
      const upper = cbox3(LEG_W, LEG_H - FOOT_H + 0.02, LEG_D, 0.07, 0.02, 0.0);
      upper.translate(0, -(LEG_H - FOOT_H) / 2, 0);
      // boot: deeper than the leg, toe sticks forward, top front edge cut at a slant
      const x = LEG_W / 2;
      const zb = -LEG_D / 2;
      const zf = LEG_D / 2 + 0.2;
      const y0 = -LEG_H;
      const y1 = -LEG_H + FOOT_H;
      const c = ch(0.06);
      const foot = convex([
        [-x + c, y0, zb], [x - c, y0, zb], [-x, y0, zb + c], [x, y0, zb + c],
        [-x + c, y0, zf], [x - c, y0, zf], [-x, y0, zf - c], [x, y0, zf - c],
        [-x, y1 - 0.14, zf - c], [x, y1 - 0.14, zf - c], [-x + c, y1 - 0.14, zf], [x - c, y1 - 0.14, zf],
        [-x, y1, zb + c], [x, y1, zb + c], [-x + c, y1, zb], [x - c, y1, zb],
        [-x, y1, LEG_D / 2 - 0.05], [x, y1, LEG_D / 2 - 0.05],
      ]);
      // one inlet under each foot, stretched over the sole (which is a little longer than a stud)
      const sole = soleInlet(-x, x, zb, zf);
      return merge([surfaceFaces(toFF(upper, rgb), [top(Surface.Studs, 0.5, 0.5)]), surfaceFaces(toFF(foot, rgb), [sole])]);
    }
  }
}

// ------------------------------------------------------------------ part variants

const STUDS_TOP = (cx: number, cz: number) => top(Surface.Studs, cx, cz);
/** A single inlet filling a sole from x0..x1, z0..z1 (one texture cell, stretched to fit). */
function soleInlet(x0: number, x1: number, z0: number, z1: number): SurfaceRule {
  return { test: DOWN, surface: Surface.Inlet, u: (x) => (x - x0) / (x1 - x0), v: (_x, _y, z) => (z - z0) / (z1 - z0) };
}

function buildVariant(part: BodyPart, rgb: RGB, variant: string): THREE.BufferGeometry | null {
  const isArm = part === 'leftArm' || part === 'rightArm';
  const isLeg = part === 'leftLeg' || part === 'rightLeg';
  const pegX = part === 'leftArm' ? -ARM_W / 2 - 0.04 : ARM_W / 2 + 0.04;
  const shoulderPeg = () => {
    const peg = prism(8, 0.17, 0.2);
    peg.rotateZ(Math.PI / 2);
    peg.translate(pegX, 0, 0);
    return toFF(peg, rgb);
  };

  if (part === 'torso' && variant === 'narrow') {
    // tapered torso: full width at the shoulders, narrower waist
    const wt = 0.98;
    const wb = 0.84;
    const dt = TORSO_D / 2;
    const db = TORSO_D / 2 - 0.04;
    const c = ch(0.08);
    const pts: [number, number, number][] = [];
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        pts.push([sx * (wt - c), TORSO_TOP, sz * dt], [sx * wt, TORSO_TOP, sz * (dt - c)], [sx * wt, TORSO_TOP - c, sz * dt]);
        pts.push([sx * (wb - c), HIPS_TOP, sz * db], [sx * wb, HIPS_TOP, sz * (db - c)]);
      }
    return surfaceFaces(toFF(convex(pts), rgb, { decal: { x0: -TORSO_W / 2, x1: TORSO_W / 2, y0: HIPS_TOP, y1: TORSO_TOP, minNz: 0.5 } }), [
      bottom(Surface.Inlet, 0.5, TORSO_D / 2),
      { test: (nx) => Math.abs(nx) > 0.95, surface: Surface.Weld, u: (_x, _y, z) => z + TORSO_D / 2, v: (_x, y) => y },
    ]);
  }

  if (part === 'torso' && variant === 'skeleton') {
    // shoulder yoke, spine and rib hoops
    const parts: THREE.BufferGeometry[] = [];
    const yoke = cbox(TORSO_W, 0.3, 0.8, 0.06).translate(0, TORSO_TOP - 0.15, 0);
    parts.push(surfaceFaces(toFF(yoke, rgb), [{ test: (nx) => Math.abs(nx) > 0.95, surface: Surface.Weld, u: (_x, _y, z) => z + 0.5, v: (_x, y) => y }]));
    parts.push(toFF(prism(8, 0.16, TORSO_H - 0.3).translate(0, HIPS_TOP + (TORSO_H - 0.3) / 2, -0.12), rgb));
    parts.push(toFF(rod([0, HIPS_TOP + 0.35, 0.36], [0, TORSO_TOP - 0.3, 0.38], 0.07), rgb)); // sternum
    for (let i = 0; i < 3; i++) {
      const y = TORSO_TOP - 0.45 - i * 0.32;
      const a = 0.8 - i * 0.1;
      const b = 0.4;
      const ring: [number, number, number][] = [[0.08, y, b], [a * 0.7, y, b], [a, y, b * 0.4], [a, y, -b * 0.4], [a * 0.6, y, -b], [0.12, y, -b]];
      for (const sx of [-1, 1])
        for (let k = 0; k < ring.length - 1; k++)
          parts.push(toFF(rod([sx * ring[k][0], y, ring[k][2]], [sx * ring[k + 1][0], y, ring[k + 1][2]], 0.06), rgb));
    }
    const base = cbox(1.0, 0.16, 0.7, 0.04).translate(0, HIPS_TOP + 0.08, 0);
    parts.push(surfaceFaces(toFF(base, rgb), [bottom(Surface.Inlet, 0.5, 0.35)]));
    return merge(parts);
  }

  if (part === 'hips' && variant === 'skeleton') {
    // pelvis: narrow on top, flaring to the hip joints
    const pts: [number, number, number][] = [];
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        pts.push([sx * 0.5, HIPS_TOP, sz * 0.32], [sx * 0.98, LEG_TOP + 0.04, sz * 0.42], [sx * 0.9, LEG_TOP, sz * 0.46]);
      }
    return surfaceFaces(toFF(convex(pts), rgb), [STUDS_TOP(0.5, 0.5)]);
  }

  if (isArm && variant === 'skeleton') {
    const parts = [
      shoulderPeg(),
      toFF(knob([0, 0, 0], 0.22), rgb),
      toFF(rod([0, -0.1, 0], [0, -0.75, 0], 0.11), rgb),
      toFF(knob([0, -0.8, 0], 0.15), rgb),
      toFF(rod([0, -0.85, 0], [0, -1.3, 0], 0.1), rgb),
    ];
    const hand = cbox(0.46, 0.3, 0.46, 0.05).translate(0, -1.42, 0);
    parts.push(surfaceFaces(toFF(hand, rgb), [bottom(Surface.Universal, 0.5, 0.5)]));
    return merge(parts);
  }

  if (isArm && variant === 'hook') {
    // shorter sleeve, a cuff, and a steel hook curling forward
    const parts = [shoulderPeg()];
    parts.push(surfaceFaces(toFF(cbox(ARM_W, 1.5, ARM_D, 0.1).translate(0, 0.3 - 0.75, 0), rgb), [top(Surface.Studs, 0.5, 0.5)]));
    parts.push(toFF(prism(8, 0.3, 0.14).translate(0, -1.27, 0), rgb));
    // shaft down from the cuff, then the hook curls down, inward and back up (in the XY plane)
    const cy = -1.62;
    const cz = 0.17;
    const r = 0.17;
    parts.push(toFF(rod([0, -1.3, 0], [0, cy, 0], 0.07), STEEL));
    const arc: [number, number, number][] = [];
    for (let k = 0; k <= 7; k++) {
      const phi = (k / 7) * Math.PI * 1.15;
      // turned a quarter about the arm's axis: the hook curls sideways, inward toward the body
      const inward = part === 'leftArm' ? -1 : 1;
      arc.push([inward * (cz - r * Math.cos(phi)), cy - r * Math.sin(phi), 0]);
    }
    for (let k = 0; k < arc.length - 1; k++) parts.push(toFF(rod(arc[k], arc[k + 1], 0.055), STEEL));
    return merge(parts);
  }

  if (isLeg && variant === 'skeleton') {
    const parts: THREE.BufferGeometry[] = [];
    const cap = cbox(0.56, 0.26, 0.56, 0.05).translate(0, -0.13, 0);
    parts.push(surfaceFaces(toFF(cap, rgb), [STUDS_TOP(0.5, 0.5)]));
    parts.push(toFF(rod([0, -0.26, 0], [0, -0.9, 0], 0.13), rgb));
    parts.push(toFF(knob([0, -0.96, 0], 0.17), rgb));
    parts.push(toFF(rod([0, -1.02, 0], [0, -1.62, 0], 0.12), rgb));
    // bony foot
    parts.push(toFF(convex([[-0.3, -LEG_H, -0.3], [0.3, -LEG_H, -0.3], [-0.3, -LEG_H, 0.62], [0.3, -LEG_H, 0.62], [-0.22, -1.62, -0.22], [0.22, -1.62, -0.22], [-0.2, -LEG_H + 0.14, 0.62], [0.2, -LEG_H + 0.14, 0.62]]), rgb));
    parts[parts.length - 1] = surfaceFaces(parts[parts.length - 1], [soleInlet(-0.3, 0.3, -0.3, 0.62)]);
    return merge(parts);
  }

  if (isLeg && variant === 'peg') {
    // the upper leg, then a tapered wooden peg
    const parts: THREE.BufferGeometry[] = [];
    const upper = cbox3(LEG_W, 0.92, LEG_D, 0.07, 0.02, 0.06).translate(0, -0.46, 0);
    parts.push(surfaceFaces(toFF(upper, rgb), [STUDS_TOP(0.5, 0.5)]));
    parts.push(toFF(frustum(8, 0.12, 0.24, LEG_H - 0.92).translate(0, -0.92 - (LEG_H - 0.92) / 2, 0), WOOD));
    parts.push(toFF(prism(8, 0.15, 0.06).translate(0, -LEG_H + 0.03, 0), hex('#3a2a1c')));
    return merge(parts);
  }
  return null;
}
