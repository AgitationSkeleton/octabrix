/**
 * Procedural animation for the figure.
 *
 * A Pose is a set of joint rotations (quaternions) plus an optional body offset and body rotation
 * about the figure's middle (PIVOT_Y), which is what flips and spins turn. Clips are functions of
 * time that return poses. The Animator stacks three layers each frame:
 *
 *   1. locomotion (idle, walk, run, jump, fall, land, saber acrobatics), crossfaded on change;
 *   2. the tool hold for the equipped tool class (overrides the tool arm and the grip);
 *   3. an action (swing, twirl, recoil, "use" gesture): overrides the tool arm and grip, and adds
 *      its body twist / lean / leg split on top of whatever the legs are doing.
 *
 * Style: rigid blocky limbs swinging from their pivots (no elbows or knees), snappy timing.
 *
 * Everything is authored in one frame: the tool arm is the pose's `rightShoulder` field and sits
 * on +X. The figure's own right side is -X (it faces +Z), so toFigure() maps the authored pose
 * onto the real figure: right-handed = reflected across X (names kept), left-handed = left and
 * right swapped (geometry kept, the tool arm really is on +X).
 *
 * Axes: the figure faces +Z, +Y is up. Arms and legs hang along -Y from their pivots, so a negative
 * X rotation swings a limb forward. "Screen right" when seen from behind is -X.
 */
import * as THREE from 'three';
import type { Character } from './character';
import type { CharacterSpec } from './spec';
import { LEG_H } from './body';

export type JointName = 'neck' | 'leftShoulder' | 'rightShoulder' | 'leftHip' | 'rightHip' | 'hand';
export const JOINT_NAMES: JointName[] = ['neck', 'leftShoulder', 'rightShoulder', 'leftHip', 'rightHip', 'hand'];

export interface Pose {
  neck?: THREE.Quaternion;
  leftShoulder?: THREE.Quaternion;
  rightShoulder?: THREE.Quaternion;
  leftHip?: THREE.Quaternion;
  rightHip?: THREE.Quaternion;
  /** The grip, relative to the tool arm. */
  hand?: THREE.Quaternion;
  /** Body offset in studs (figure space). */
  pos?: THREE.Vector3;
  /** Body rotation in radians (Euler YXZ) about (0, PIVOT_Y, 0). Can exceed 2 pi for flips. */
  rot?: THREE.Vector3;
}

/** Where flips and spins turn: about the hips / lower torso. */
export const PIVOT_Y = 2.6;

export type ToolClass = 'none' | 'melee' | 'heavy' | 'saber' | 'dsaber' | 'ranged' | 'build';
export type Stance = 'fast' | 'medium' | 'strong';
export const STANCES: Stance[] = ['fast', 'medium', 'strong'];

export function toolClassOf(id: string | null | undefined): ToolClass {
  if (!id) return 'none';
  if (id.startsWith('build-')) return 'build';
  switch (id) {
    case 'tool-beam-saber':
      return 'saber';
    case 'tool-double-beam-saber':
      return 'dsaber';
    case 'tool-megaphone-blaster':
    case 'tool-rocket-launcher':
      return 'ranged';
    case 'tool-hammer':
    case 'tool-wrench':
      return 'heavy';
    default:
      return 'melee';
  }
}

export interface AnimCtx {
  tool: ToolClass;
  /** The tool's id, for per-tool tweaks (rocket recoil is bigger). */
  toolId: string | null;
  stance: Stance;
  /** Cartwheel direction: +1 toward screen right, -1 toward screen left. */
  dir: number;
  left: boolean;
  /**
   * Lit blades of the double saber: 2 = staff style, 1 = second blade off, played like the single
   * saber in the current stance (JKA's style key toggles the second blade, research 6.4).
   */
  blades: 1 | 2;
}

export function defaultCtx(): AnimCtx {
  return { tool: 'none', toolId: null, stance: 'medium', dir: 1, left: false, blades: 2 };
}

/** True when the double saber is held with one blade lit (it then plays like the single saber). */
export const oneBlade = (c: AnimCtx) => c.tool === 'dsaber' && c.blades === 1;

// ------------------------------------------------------------------ small maths

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _e = new THREE.Euler();
/** Quaternion from Euler angles, order YXZ (turn, then raise, then roll out to the side). */
export function E(x = 0, y = 0, z = 0): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(_e.set(x, y, z, 'YXZ'));
}
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = {
  inOut: (t: number) => {
    t = clamp01(t);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  },
  out: (t: number) => 1 - Math.pow(1 - clamp01(t), 3),
  in: (t: number) => Math.pow(clamp01(t), 3),
  smooth: (t: number) => {
    t = clamp01(t);
    return t * t * (3 - 2 * t);
  },
  /** Quick through the middle, settles at both ends: the snappy swing curve. */
  snap: (t: number) => {
    t = clamp01(t);
    return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
  },
};
/** sin shaped toward a square wave: limbs dwell at the ends of a swing, then snap across. */
const stiff = (s: number, p = 0.7) => Math.sign(s) * Math.pow(Math.abs(s), p);
/** How far the hips must drop to keep both feet down with legs split by +-a. */
const legDrop = (a: number) => LEG_H * (1 - Math.cos(a));

/**
 * Point the arm along `armDir` and the held tool's +Y (its business end) along `toolDir`, both in
 * figure space. Returns the shoulder rotation and the grip rotation (a single bend about the arm's
 * X axis, like a wrist). The arm's front face turns toward the tool, so the grip only ever tips.
 */
export function aim(armDir: THREE.Vector3, toolDir: THREE.Vector3, spin = 0): { arm: THREE.Quaternion; hand: THREE.Quaternion } {
  const a = armDir.clone().normalize();
  const b = toolDir.clone().normalize();
  const yAxis = a.clone().negate();
  const along = b.dot(a);
  const perp = b.clone().addScaledVector(a, -along);
  let pl = perp.length();
  if (pl < 1e-4) {
    // tool straight along the arm: keep the arm's front face up (or forward if the arm is vertical)
    perp.set(0, 1, 0).addScaledVector(a, -a.y);
    if (perp.lengthSq() < 1e-4) perp.set(0, 0, 1).addScaledVector(a, -a.z);
    pl = 0;
  }
  const zAxis = perp.normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
  const arm = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
  const theta = Math.atan2(pl, -along);
  const hand = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), spin).multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), theta));
  return { arm, hand };
}

/**
 * The double saber lies across the fist along the grip's X axis. Point the arm along `armDir` and
 * the staff along `staffDir` (made perpendicular to the arm, since the staff can only turn about it).
 */
export function staffAim(armDir: THREE.Vector3, staffDir: THREE.Vector3): { arm: THREE.Quaternion; hand: THREE.Quaternion } {
  const a = armDir.clone().normalize();
  const s = staffDir.clone().addScaledVector(a, -staffDir.dot(a));
  if (s.lengthSq() < 1e-6) s.set(1, 0, 0).addScaledVector(a, -a.x);
  s.normalize();
  // The arm keeps its natural roll, as with every other weapon: its local X stays on the figure's
  // +X side (the authored arm's shoulder peg, at local -X, faces the torso). The staff's turn about
  // the arm goes into the hand instead, so the arm never rolls over and shows its peg outward.
  const yAxis = a.clone().negate();
  const xAxis = new THREE.Vector3(1, 0, 0).addScaledVector(a, -a.x);
  if (xAxis.lengthSq() < 0.02) xAxis.crossVectors(yAxis, new THREE.Vector3(0, 0, 1)); // arm straight out sideways
  xAxis.normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis);
  const arm = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
  // the grip lies along its X axis; Rx(90 deg) is the across-the-fist hold aim() gives a staff
  const phi = Math.atan2(-s.dot(zAxis), s.dot(xAxis));
  const hand = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), phi).multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), Math.PI / 2));
  return { arm, hand };
}

/**
 * One-blade mode turns the grip a quarter about its Z axis so the lit blade (the grip's -X end)
 * takes the place of a single saber's blade (+Y). The pose is reflected for right-handers
 * (toFigure), which flips which end is -X, hence the sign.
 */
const ONE_BLADE_TURN = {
  right: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2),
  left: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2),
};
function bladeFix(p: Pose, c: AnimCtx): Pose {
  if (!oneBlade(c) || !p.hand) return p;
  return { ...p, hand: p.hand.clone().multiply(c.left ? ONE_BLADE_TURN.left : ONE_BLADE_TURN.right) };
}

function slerpQ(a: THREE.Quaternion | undefined, b: THREE.Quaternion | undefined, w: number): THREE.Quaternion {
  const qa = a ?? new THREE.Quaternion();
  const qb = b ?? new THREE.Quaternion();
  return qa.clone().slerp(qb, w);
}

/** Crossfade / override: joints present in `b` replace those in `a` by weight w. */
export function blend(a: Pose, b: Pose, w: number): Pose {
  const out: Pose = {};
  for (const j of JOINT_NAMES) {
    if (b[j]) out[j] = w >= 1 ? b[j]!.clone() : slerpQ(a[j], b[j], w);
    else if (a[j]) out[j] = a[j]!.clone();
  }
  if (a.pos || b.pos) out.pos = (a.pos ?? v()).clone().lerp(b.pos ?? a.pos ?? v(), w);
  if (a.rot || b.rot) {
    const ar = a.rot ?? v();
    const br = b.rot ?? ar;
    out.rot = v(lerp(ar.x, br.x, w), lerp(ar.y, br.y, w), lerp(ar.z, br.z, w));
  }
  return out;
}

/** Full crossfade between two complete poses (missing parts count as rest). */
function crossfade(a: Pose, b: Pose, w: number): Pose {
  const out: Pose = {};
  for (const j of JOINT_NAMES) if (a[j] || b[j]) out[j] = slerpQ(a[j], b[j], w);
  out.pos = (a.pos ?? v()).clone().lerp(b.pos ?? v(), w);
  const ar = a.rot ?? v();
  const br = b.rot ?? v();
  out.rot = v(lerp(ar.x, br.x, w), lerp(ar.y, br.y, w), lerp(ar.z, br.z, w));
  return out;
}

/** Layer `d` on top of `a`: joint rotations multiply (in the joint's frame), offsets add. */
export function additive(a: Pose, d: Pose): Pose {
  const out: Pose = { ...a };
  for (const j of JOINT_NAMES) if (d[j]) out[j] = (a[j] ?? new THREE.Quaternion()).clone().multiply(d[j]!);
  if (d.pos) out.pos = (a.pos ?? v()).clone().add(d.pos);
  if (d.rot) out.rot = (a.rot ?? v()).clone().add(d.rot);
  return out;
}

const mirrorQ = (q: THREE.Quaternion | undefined) => (q ? new THREE.Quaternion(q.x, -q.y, -q.z, q.w) : undefined);
/** Mirror a pose across the figure's X = 0 plane, swapping left and right. */
export function mirror(p: Pose): Pose {
  const out: Pose = {
    neck: mirrorQ(p.neck),
    leftShoulder: mirrorQ(p.rightShoulder),
    rightShoulder: mirrorQ(p.leftShoulder),
    leftHip: mirrorQ(p.rightHip),
    rightHip: mirrorQ(p.leftHip),
    hand: mirrorQ(p.hand),
  };
  if (p.pos) out.pos = v(-p.pos.x, p.pos.y, p.pos.z);
  if (p.rot) out.rot = v(p.rot.x, -p.rot.y, -p.rot.z);
  return out;
}

/** Reflect a pose across X = 0 keeping joint names (each limb keeps its pose, mirrored). */
function reflect(p: Pose): Pose {
  const out: Pose = {};
  for (const j of JOINT_NAMES) if (p[j]) out[j] = mirrorQ(p[j]);
  if (p.pos) out.pos = v(-p.pos.x, p.pos.y, p.pos.z);
  if (p.rot) out.rot = v(p.rot.x, -p.rot.y, -p.rot.z);
  return out;
}

/** Authored pose (tool arm on +X) -> the real figure for the given handedness. */
export function toFigure(p: Pose, left: boolean): Pose {
  // left-handed: the tool arm (leftShoulder) is on +X, so only the names swap (mirror twice = rename)
  return left ? reflect(mirror(p)) : reflect(p);
}

/** Wrap body angles into (-pi, pi] so a crossfade out of a flip never unwinds it. */
function wrapRot(p: Pose): Pose {
  if (!p.rot) return p;
  const w = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  return { ...p, rot: v(w(p.rot.x), w(p.rot.y), w(p.rot.z)) };
}

const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const PIVOT = new THREE.Vector3(0, PIVOT_Y, 0);
/** Write a pose to a figure. Missing joints return to rest. */
export function applyPose(ch: Character, p: Pose) {
  for (const j of JOINT_NAMES) {
    const target = j === 'hand' ? ch.hand : ch.joints[j];
    target.quaternion.copy(p[j] ?? _q.identity());
  }
  const r = p.rot ?? v();
  ch.body.quaternion.setFromEuler(_e.set(r.x, r.y, r.z, 'YXZ'));
  // rotate about PIVOT: pos = pivot - R * pivot + offset
  _p.copy(PIVOT).applyQuaternion(ch.body.quaternion);
  ch.body.position.copy(PIVOT).sub(_p);
  if (p.pos) ch.body.position.add(p.pos);
}

// ------------------------------------------------------------------ tool holds

const F = v(0, 0, 1);
const UP = v(0, 1, 0);

/** The static editor pose: tool arm straight forward, tool upright (the classic hold). */
export function restPose(spec: Pick<CharacterSpec, 'tool' | 'handedness'>, heldTool?: string | null): Pose {
  const tool = heldTool !== undefined && heldTool !== null ? heldTool : spec.tool;
  if (!tool) return {};
  const { arm, hand } = aim(F, UP);
  const p: Pose = { rightShoulder: arm, hand };
  return toFigure(p, spec.handedness === 'left');
}

const STAFF_HOLD_ARM = v(0.08, -0.55, 0.85);
const STAFF_HOLD_DIR = v(-1, 0.3, 0);

/** Per-tool-class carry pose (right-handed). Overrides the tool arm and grip. */
export function holdPose(c: AnimCtx): Pose {
  const h = (armDir: THREE.Vector3, toolDir: THREE.Vector3, extra: Pose = {}): Pose => {
    const { arm, hand } = aim(armDir, toolDir);
    return { ...extra, rightShoulder: arm, hand };
  };
  switch (c.tool) {
    case 'none':
      return {};
    case 'melee':
    case 'build':
      return h(v(0.15, -0.3, 1), v(0.3, 1, 0.25)); // blade tipped out, clear of the face
    case 'heavy':
      return h(v(0.12, -0.8, 0.6), v(0, 0.75, 0.65));
    case 'saber':
      if (c.stance === 'fast') return h(v(0.12, -0.5, 1), v(-0.2, 0.6, 1), { leftShoulder: E(-0.35, 0, -0.25) });
      if (c.stance === 'strong') return h(v(0.4, 0.45, 0.7), v(-0.15, 0.8, -0.45), { leftShoulder: E(-0.55, 0, -0.3) });
      return h(v(0.08, -0.25, 1), v(0.12, 1, 0.4), { leftShoulder: E(-0.2, 0, -0.15) });
    case 'dsaber': {
      if (c.blades === 1) return holdPose({ ...c, tool: 'saber' });
      // staff stance: held across the front, rising toward the off side
      const s = staffAim(STAFF_HOLD_ARM, STAFF_HOLD_DIR);
      return { leftShoulder: E(-0.2, 0, -0.25), rightShoulder: s.arm, hand: s.hand };
    }
    case 'ranged':
      return h(F, UP);
  }
}

// ------------------------------------------------------------------ locomotion clips

export interface Clip {
  duration: number;
  loop?: boolean;
  sample(t: number, c: AnimCtx): Pose;
}

/** Arms hang a touch out from the body so they never graze the torso. */
const ARM_OUT = 0.05;

const idle: Clip = {
  duration: 4.8,
  loop: true,
  sample(t) {
    const b = Math.sin((2 * Math.PI * t) / 2.4);
    const sway = Math.sin((2 * Math.PI * t) / 4.8);
    return {
      neck: E(0.025 * b, 0.07 * sway, 0),
      rightShoulder: E(0.04 * b, 0, ARM_OUT + 0.02 * b),
      leftShoulder: E(0.04 * b, 0, -ARM_OUT - 0.02 * b),
      leftHip: E(),
      rightHip: E(),
    };
  },
};

/** Walk / run cycle. Nominal speeds: walk 8, run 16 studs/s (the Animator scales the rate). */
function gait(period: number, legA: number, armA: number, lean: number, bounce: number): Clip {
  return {
    duration: period,
    loop: true,
    sample(t) {
      const ph = (2 * Math.PI * t) / period;
      const s = stiff(Math.sin(ph), 0.75);
      const legs = legA * s;
      return {
        neck: E(-lean * 0.6, 0, 0),
        rightHip: E(-legs),
        leftHip: E(legs),
        rightShoulder: E(armA * s, 0, ARM_OUT + 0.06 * Math.abs(s) * bounce),
        leftShoulder: E(-armA * s, 0, -ARM_OUT - 0.06 * Math.abs(s) * bounce),
        // keep the feet near the floor (half the geometric drop: a little lift reads as a stride)
        pos: v(0, -0.5 * legDrop(Math.abs(legs)) + bounce * 0.12 * Math.abs(Math.cos(ph)), 0),
        rot: v(lean, 0, 0),
      };
    },
  };
}
const walk = gait(0.6, 0.55, 0.6, 0.03, 0);
const run = gait(0.42, 0.85, 1.0, 0.14, 1);

const jump: Clip = {
  duration: 0.35,
  sample(t) {
    const k = ease.out(t / 0.18);
    return {
      neck: E(-0.12 * k),
      rightShoulder: E(-2.7 * k, 0, 0.12 * k + ARM_OUT),
      leftShoulder: E(-2.7 * k, 0, -0.12 * k - ARM_OUT),
      rightHip: E(-0.35 * k),
      leftHip: E(0.2 * k),
    };
  },
};

const fall: Clip = {
  duration: 0.8,
  loop: true,
  sample(t) {
    const f = Math.sin((2 * Math.PI * t) / 0.8);
    return {
      neck: E(0.1),
      rightShoulder: E(-2.2 + 0.15 * f, 0, 0.5 + 0.1 * f),
      leftShoulder: E(-2.2 - 0.15 * f, 0, -0.5 - 0.1 * f),
      rightHip: E(-0.22 - 0.1 * f, 0, 0.06),
      leftHip: E(0.18 + 0.1 * f, 0, -0.06),
    };
  },
};

const land: Clip = {
  duration: 0.24,
  sample(t) {
    const k = 1 - ease.in(t / 0.24);
    const a = 0.34 * k;
    return {
      neck: E(0.15 * k),
      rightShoulder: E(-0.55 * k, 0, 0.35 * k + ARM_OUT),
      leftShoulder: E(-0.55 * k, 0, -0.35 * k - ARM_OUT),
      rightHip: E(-a),
      leftHip: E(a),
      pos: v(0, -legDrop(a), 0),
      rot: v(0.12 * k, 0, 0),
    };
  },
};

/** Saber acrobatics: a full turn of the body about the pivot while in the air. */
const FLIP_T = 0.62;
function flip(axis: 'front' | 'back' | 'side'): Clip {
  return {
    duration: FLIP_T,
    sample(t, c) {
      const u = clamp01(t / FLIP_T);
      const turn = 2 * Math.PI * ease.inOut(u);
      const tuck = Math.sin(Math.PI * u); // 0 -> 1 -> 0
      if (axis === 'front')
        return {
          neck: E(0.35 * tuck),
          leftShoulder: E(-1.3 * tuck, 0, -0.25 * tuck - ARM_OUT),
          rightShoulder: E(-1.3 * tuck, 0, 0.25 * tuck + ARM_OUT),
          leftHip: E(-1.05 * tuck, 0, -0.05),
          rightHip: E(-1.05 * tuck, 0, 0.05),
          rot: v(turn, 0, 0),
        };
      if (axis === 'back')
        return {
          neck: E(-0.4 * tuck),
          leftShoulder: E(-2.7 * tuck, 0, -0.2 * tuck - ARM_OUT),
          rightShoulder: E(-2.7 * tuck, 0, 0.2 * tuck + ARM_OUT),
          leftHip: E(-0.55 * tuck, 0, -0.05),
          rightHip: E(0.25 * tuck, 0, 0.05),
          rot: v(-turn, 0, 0),
        };
      // cartwheel: arms and legs spread like a star, turning toward the move direction
      const spread = clamp01(tuck * 1.6);
      return {
        neck: E(),
        leftShoulder: E(0, 0, -1.9 * spread - ARM_OUT),
        rightShoulder: E(0, 0, 1.9 * spread + ARM_OUT),
        leftHip: E(0, 0, -0.5 * spread),
        rightHip: E(0, 0, 0.5 * spread),
        rot: v(0, 0, c.dir * turn),
      };
    },
  };
}

export const LOCO_CLIPS: Record<string, Clip> = {
  idle,
  walk,
  run,
  jump,
  fall,
  land,
  frontflip: flip('front'),
  backflip: flip('back'),
  cartwheel: flip('side'),
  // a still base under the full-body staff specials, which add all their limb motion themselves
  neutral: { duration: 1, loop: true, sample: () => ({ neck: E(), leftShoulder: E(0, 0, -ARM_OUT), rightShoulder: E(0, 0, ARM_OUT), leftHip: E(), rightHip: E() }) },
};
export const NOMINAL_SPEED: Record<string, number> = { walk: 8, run: 16 };

// ------------------------------------------------------------------ action clips

export interface ActionPose {
  /** Overrides (tool arm, grip, sometimes the off arm). */
  abs: Pose;
  /** Added on top of the locomotion pose (body twist and lean, leg split, off-arm counter-swing). */
  add: Pose;
}
export interface ActionClip {
  duration(c: AnimCtx): number;
  sample(t: number, c: AnimCtx): ActionPose;
  /** Seconds after which the swing may chain into the next one (end of the attack phase). */
  chainAt?(c: AnimCtx): number;
}

/** Screen-relative quadrant directions (seen from behind), in degrees clockwise from the top. */
const QUAD: Record<string, number> = { T: 0, TR: 45, R: 90, BR: 135, B: 180, BL: 225, L: 270, TL: 315 };
/** Unit vector in the frontal plane; screen right from behind is -X. */
const quadDir = (deg: number) => {
  const r = THREE.MathUtils.degToRad(deg);
  return v(-Math.sin(r), Math.cos(r), 0);
};

interface ArcStyle {
  start: number;
  attack: number;
  ret: number;
  /** Extra sweep past each end of the half circle (radians): bigger = longer wind-up / follow-through. */
  over: number;
  /** How much the hand follows the blade (bigger = arm reaches further up / out). */
  reach: number;
  /** Body twist and forward lean that follow the blade. */
  twist: number;
  lean: number;
  /** Rotate the swing plane toward the top (degrees): strong style chops from higher. */
  topBias: number;
}

const ARC: Record<Stance, ArcStyle> = {
  // durations are the research doc's suggested start / attack / return times per style (5.2)
  fast: { start: 0.1, attack: 0.25, ret: 0.15, over: 0.12, reach: 0.55, twist: 0.3, lean: 0.06, topBias: 0 },
  medium: { start: 0.15, attack: 0.35, ret: 0.2, over: 0.35, reach: 0.75, twist: 0.45, lean: 0.1, topBias: 10 },
  strong: { start: 0.2, attack: 0.5, ret: 0.25, over: 0.85, reach: 1.15, twist: 0.6, lean: 0.22, topBias: 28 },
};

/** Arm + blade for a point on an arc. psi = 0 at the start quadrant, pi at the opposite one. */
/** The arm for a blade direction on a swing arc: it reaches toward the blade. */
function arcArm(blade: THREE.Vector3, st: ArcStyle): THREE.Vector3 {
  const arm = F.clone().addScaledVector(blade, st.reach).add(v(0.25, 0, 0));
  // keep the arm out of the torso and the head: not too far across, not behind
  if (arm.x < -0.15 * arm.length()) arm.x = -0.15 * arm.length();
  arm.normalize();
  if (arm.z < 0.3) {
    arm.z = 0.3;
    arm.normalize();
  }
  return arm;
}

function arcPoint(d0: THREE.Vector3, psi: number, st: ArcStyle) {
  const blade = d0.clone().multiplyScalar(Math.cos(psi)).addScaledVector(F, Math.sin(psi)).normalize();
  const arm = arcArm(blade, st);
  // the blade tip must not point back up the arm (that would be through the fist)
  const along = blade.dot(arm);
  if (along < -0.25) blade.addScaledVector(arm, -0.25 - along).normalize();
  const { arm: qa, hand } = aim(arm, blade);
  return {
    abs: { rightShoulder: qa, hand } as Pose,
    add: {
      rot: v(Math.max(0, -blade.y) * st.lean, st.twist * blade.x, 0),
      // off arm swings back and out of the blade's way when the blade crosses to its side
      leftShoulder: E(Math.max(0, -blade.x) * 0.5, 0, -0.35 * Math.abs(blade.x) - 0.1),
    } as Pose,
  };
}

/** A swing from one quadrant to the opposite one, through the front. */
function arcSwing(from: string, styleOf: (c: AnimCtx) => ArcStyle): ActionClip {
  const total = (st: ArcStyle) => st.start + st.attack + st.ret;
  return {
    duration: (c) => total(styleOf(c)),
    chainAt: (c) => styleOf(c).start + styleOf(c).attack,
    sample(t, c) {
      const st = styleOf(c);
      const d0 = quadDir(QUAD[from] + (from === 'T' || from === 'B' ? 0 : from.includes('L') ? st.topBias : -st.topBias));
      const hold = holdPose(c);
      const p0 = arcPoint(d0, -st.over, st);
      const p1 = arcPoint(d0, Math.PI + st.over, st);
      const restAdd: Pose = { rot: v(), leftShoulder: E() };
      if (t < st.start) {
        const w = ease.inOut(t / st.start);
        return { abs: blend(hold, p0.abs, w), add: blend(restAdd, p0.add, w) };
      }
      if (t < st.start + st.attack) {
        const u = ease.snap((t - st.start) / st.attack);
        return arcPoint(d0, lerp(-st.over, Math.PI + st.over, u), st);
      }
      const w = ease.inOut((t - st.start - st.attack) / st.ret);
      return { abs: blend(p1.abs, hold, w), add: blend(p1.add, restAdd, w) };
    },
  };
}

/** The JK2-style saber set: direction from the movement keys, timing and arc size from the stance. */
const saberStyle = (c: AnimCtx) => ARC[c.stance];
const SABER_SWINGS: Record<string, ActionClip> = {
  'saber-TL_BR': arcSwing('TL', saberStyle),
  'saber-L_R': arcSwing('L', saberStyle),
  'saber-BL_TR': arcSwing('BL', saberStyle),
  'saber-BR_TL': arcSwing('BR', saberStyle),
  'saber-R_L': arcSwing('R', saberStyle),
  'saber-TR_BL': arcSwing('TR', saberStyle),
  'saber-T_B': arcSwing('T', saberStyle),
};

/** Melee weapons (sword, cutlass, hammer, wrench): heavier tools swing slower. */
const meleeSlow = (c: AnimCtx) => (c.tool === 'heavy' ? 1.3 : 1);
const slashStyle = (c: AnimCtx): ArcStyle => {
  const k = meleeSlow(c);
  return { start: 0.12 * k, attack: 0.2 * k, ret: 0.2 * k, over: 0.3, reach: 0.7, twist: 0.5, lean: 0.05, topBias: 12 };
};
const chopStyle = (c: AnimCtx): ArcStyle => {
  const k = meleeSlow(c);
  return { start: 0.18 * k, attack: 0.22 * k, ret: 0.22 * k, over: 0.9, reach: 1.1, twist: 0.1, lean: 0.25, topBias: 0 };
};

function timed(dur: (c: AnimCtx) => number, fn: (u: number, c: AnimCtx) => ActionPose): ActionClip {
  return { duration: dur, sample: (t, c) => fn(clamp01(t / dur(c)), c) };
}

/** Thrust: pull the arm back, then lunge forward with the blade along the arm. */
const lunge: ActionClip = timed(
  (c) => 0.5 * meleeSlow(c),
  (u, c) => {
    const hold = holdPose(c);
    const back = aim(v(0.35, -0.7, -0.15), v(0, 0.35, 1));
    const out = aim(v(0, -0.08, 1), v(0, 0.02, 1));
    // phases: 0-0.3 wind back, 0.3-0.5 thrust, 0.5-1 recover
    let abs: Pose;
    let k: number; // lunge amount for the body
    if (u < 0.3) {
      const w = ease.inOut(u / 0.3);
      abs = blend(hold, { rightShoulder: back.arm, hand: back.hand }, w);
      k = -0.25 * w;
    } else if (u < 0.5) {
      const w = ease.out((u - 0.3) / 0.2);
      abs = blend({ rightShoulder: back.arm, hand: back.hand }, { rightShoulder: out.arm, hand: out.hand }, w);
      k = lerp(-0.25, 1, w);
    } else {
      const w = ease.inOut((u - 0.5) / 0.5);
      abs = blend({ rightShoulder: out.arm, hand: out.hand }, hold, w);
      k = 1 - w;
    }
    const legs = 0.5 * Math.max(0, k);
    return {
      abs,
      add: {
        rightHip: E(-legs),
        leftHip: E(legs * 0.9),
        leftShoulder: E(0.6 * Math.max(0, k), 0, -0.3 * Math.max(0, k)),
        pos: v(0, -legDrop(legs) * 0.95, 0.55 * k),
        rot: v(0.1 * k, -0.25 * k, 0),
      },
    };
  },
);

/** Blend helper for actions that start and end in the hold pose. */
function inOut(u: number, edge: number) {
  return u < edge ? ease.inOut(u / edge) : u > 1 - edge ? ease.inOut((1 - u) / edge) : 1;
}

/** Saber jump attack: a full spin with the blade held out level. */
const saberSpin: ActionClip = timed(
  () => 0.6,
  (u, c) => {
    const w = inOut(u, 0.18);
    const hold = holdPose(c);
    const out = aim(v(1, -0.05, 0.35), v(-0.25, 0.05, 1));
    return {
      abs: blend(hold, { rightShoulder: out.arm, hand: out.hand }, w),
      add: {
        rot: v(0.1 * w, 2 * Math.PI * ease.inOut(u), -0.22 * w),
        leftShoulder: E(0, 0, -1.1 * w),
        leftHip: E(-0.3 * w),
        rightHip: E(0.2 * w),
      },
    };
  },
);

// ------------------------------------------------------------------ double saber: staff style
//
// Modelled on the JKA staff style (research 6). The staff swings the single saber's seven
// directions, but as a two-ended spin: while the arm sweeps the arc, the staff turns half a
// circle about the hand, so the leading blade travels from the start quadrant to the opposite
// one and the trailing blade sweeps the other way. The spin plane is the frontal plane tipped
// toward the cut by STAFF_TILT, which keeps the trailing blade in front of the body.

/** Swing timing (s) and arc shape. JKA has no numbers for these (animation lengths, research 6.8). */
export const STAFF_ARC: ArcStyle = { start: 0.12, attack: 0.32, ret: 0.18, over: 0.2, reach: 0.5, twist: 0.55, lean: 0.12, topBias: 10 };
const STAFF_TILT = 0.5;
const STAFF_LEG_CLEAR = 0.5;

/** Start direction of a swing from quadrant `from`, with the style's top bias. */
function quadStart(from: string, st: ArcStyle) {
  return quadDir(QUAD[from] + (from === 'T' || from === 'B' ? 0 : from.includes('L') ? st.topBias : -st.topBias));
}

/** Arm + staff at a point of a staff swing. psi = 0 at the start quadrant, pi at the opposite one. */
function staffDirs(d0: THREE.Vector3, psi: number, st: ArcStyle) {
  const lead = d0.clone().multiplyScalar(Math.cos(psi)).addScaledVector(F, Math.sin(psi)).normalize();
  // the staff's hand stays further out in front than a single saber's, so neither end reaches the body
  const arm = arcArm(lead, st).addScaledVector(F, 0.6).normalize();
  const n = new THREE.Vector3().crossVectors(d0, F).normalize();
  const w = F.clone().multiplyScalar(Math.cos(STAFF_TILT)).addScaledVector(n, Math.sin(STAFF_TILT));
  const s = d0.clone().multiplyScalar(Math.cos(psi)).addScaledVector(new THREE.Vector3().crossVectors(w, d0), Math.sin(psi));
  // tip the lower blade forward, clear of the legs (the upper one leans back over the shoulder)
  // (the staff is a line: s - F s.y k tips whichever end points down toward +Z)
  s.addScaledVector(F, -s.y * STAFF_LEG_CLEAR);
  return { lead, arm, s };
}
function staffPoint(d0: THREE.Vector3, psi: number, st: ArcStyle): ActionPose {
  const { lead, arm, s } = staffDirs(d0, psi, st);
  const { arm: qa, hand } = staffAim(arm, s);
  return {
    abs: { rightShoulder: qa, hand },
    add: {
      rot: v(Math.max(0, -lead.y) * st.lean, st.twist * lead.x, 0),
      leftShoulder: E(Math.max(0, -lead.x) * 0.5 - 0.15, 0, -0.45 * Math.abs(lead.x) - 0.2),
    },
  };
}
/**
 * Between the stance and a point of a swing, move the arm and the staff direction (not the joint
 * rotations), so the staff takes the short way round and stays clear of the body.
 */
function staffToHold(d0: THREE.Vector3, psi: number, st: ArcStyle, w: number): Pose {
  const { arm, s } = staffDirs(d0, psi, st);
  const hs = STAFF_HOLD_DIR.clone().normalize();
  if (s.dot(hs) < 0) s.negate();
  const p = staffAim(arm.lerp(STAFF_HOLD_ARM.clone().normalize(), w).normalize(), s.lerp(hs, w).normalize());
  return { rightShoulder: p.arm, hand: p.hand };
}

/** A staff swing from quadrant `from` to the opposite one (the start phase doubles as JKA's transition). */
function staffSwing(from: string): ActionClip {
  const st = STAFF_ARC;
  return {
    duration: () => st.start + st.attack + st.ret,
    chainAt: () => st.start + st.attack,
    sample(t, c) {
      const d0 = quadStart(from, st);
      const hold = holdPose(c);
      const restAdd: Pose = { rot: v(), leftShoulder: E() };
      if (t < st.start) {
        const w = ease.inOut(t / st.start);
        return { abs: { ...hold, ...staffToHold(d0, -st.over, st, 1 - w) }, add: blend(restAdd, staffPoint(d0, -st.over, st).add, w) };
      }
      if (t < st.start + st.attack) return staffPoint(d0, lerp(-st.over, Math.PI + st.over, ease.snap((t - st.start) / st.attack)), st);
      const w = ease.inOut((t - st.start - st.attack) / st.ret);
      return { abs: { ...hold, ...staffToHold(d0, Math.PI + st.over, st, w) }, add: blend(staffPoint(d0, Math.PI + st.over, st).add, restAdd, w) };
    },
  };
}

/** Start and end quadrant of a directional swing clip ('saber-TL_BR', 'dsaber-L_R', ...). */
export function swingQuads(name: string): { from: string; to: string } | null {
  const m = /^d?saber-(T|TR|R|BR|B|BL|L|TL)_(T|TR|R|BR|B|BL|L|TL)$/.exec(name);
  return m ? { from: m[1], to: m[2] } : null;
}

/**
 * Keyframed staff move: the arm direction, the staff's turn about the arm (phi), the body turn /
 * offset and the other limbs (Euler angles) are eased between keys. The first and last
 * `edge` seconds blend from and back to the hold pose. phi is measured in the plane across the arm
 * from the arm's "backward" side, so it stays continuous whichever way the arm points (arms never
 * point backward). `mirror` flips the body turn and lean by the context's direction (butterflies).
 */
interface StaffKey {
  t: number;
  arm: [number, number, number];
  phi: number;
  rot?: [number, number, number];
  pos?: [number, number, number];
  lh?: [number, number, number];
  rh?: [number, number, number];
  ls?: [number, number, number];
  neck?: [number, number, number];
}
/** The plane across the arm in which keyed staff moves measure phi: (back, across). */
function staffBasis(arm: THREE.Vector3) {
  const back = v(0, 0, -1).addScaledVector(arm, arm.z).normalize();
  return { back, across: new THREE.Vector3().crossVectors(arm, back) };
}
/** phi of the staff stance, and its copy (mod pi: the staff is a line) nearest `near`. */
const HOLD_PHI = (() => {
  const a = STAFF_HOLD_ARM.clone().normalize();
  const { back, across } = staffBasis(a);
  return Math.atan2(STAFF_HOLD_DIR.dot(across), STAFF_HOLD_DIR.dot(back));
})();
const hp = (near = 0) => HOLD_PHI + Math.PI * Math.round((near - HOLD_PHI) / Math.PI);

function keyedStaff(keys: StaffKey[], edge = 0.12, mirror = false): ActionClip {
  const dur = keys[keys.length - 1].t;
  const vec = (a?: [number, number, number]) => (a ? v(a[0], a[1], a[2]) : v());
  return {
    duration: () => dur,
    sample(t, c) {
      let i = 0;
      while (i < keys.length - 2 && t > keys[i + 1].t) i++;
      const k0 = keys[i];
      const k1 = keys[i + 1];
      const w = ease.inOut((t - k0.t) / Math.max(1e-6, k1.t - k0.t));
      const mix = (a?: [number, number, number], b?: [number, number, number]) => vec(a).lerp(vec(b), w);
      const arm = mix(k0.arm, k1.arm).normalize();
      const phi = lerp(k0.phi, k1.phi, w);
      const { back, across } = staffBasis(arm);
      const s = back.multiplyScalar(Math.cos(phi)).addScaledVector(across, Math.sin(phi));
      const p = staffAim(arm, s);
      const hold = holdPose(c);
      const hw = Math.min(clamp01(t / edge), clamp01((dur - t) / edge));
      const he = ease.inOut(hw);
      const rot = mix(k0.rot, k1.rot);
      if (mirror) {
        rot.y *= c.dir;
        rot.z *= c.dir;
      }
      const eul = (a?: [number, number, number], b?: [number, number, number]) => {
        const e = mix(a, b);
        return E(e.x, e.y, e.z);
      };
      return {
        abs: { rightShoulder: slerpQ(hold.rightShoulder, p.arm, he), hand: slerpQ(hold.hand, p.hand, he) },
        add: {
          rot,
          pos: mix(k0.pos, k1.pos),
          leftHip: eul(k0.lh, k1.lh),
          rightHip: eul(k0.rh, k1.rh),
          leftShoulder: eul(k0.ls, k1.ls),
          neck: eul(k0.neck, k1.neck),
        },
      };
    },
  };
}

const TAU = 2 * Math.PI;
/** Hip drop for a leg split of +-a (both feet on the ground). */
const split = (a: number): [number, number, number] => [0, -legDrop(a), 0];

/**
 * JKA staff specials (research 6.3). Timings are ours; the trigger rules and the jump numbers are
 * in play/saberRules.ts.
 */
const STAFF_SPECIALS: Record<string, ActionClip> = {
  // crouch + forward + attack: two full turns with the staff held flat out at the side
  'dsaber-spinatk': keyedStaff([
    { t: 0, arm: [0.08, -0.55, 0.85], phi: hp() },
    { t: 0.16, arm: [1, -0.12, 0.3], phi: 0, lh: [0, 0, -0.35], rh: [0, 0, 0.35], pos: split(0.35), ls: [0, 0, -1.3] },
    { t: 0.86, arm: [1, -0.12, 0.3], phi: 0, rot: [0, -2 * TAU, 0], lh: [0, 0, -0.35], rh: [0, 0, 0.35], pos: split(0.35), ls: [0, 0, -1.3] },
    { t: 1.0, arm: [0.08, -0.55, 0.85], phi: hp(0), rot: [0, -2 * TAU, 0] },
  ]),
  // attack + alt attack standing still: the "soul cal" kata, a stepping series of staff spins
  'dsaber-kata': keyedStaff([
    { t: 0, arm: [0.08, -0.55, 0.85], phi: hp() },
    { t: 0.16, arm: [0.6, -0.35, 0.75], phi: 0, rot: [0.08, 0.35, 0], lh: [-0.4, 0, 0], rh: [0.3, 0, 0], pos: [0, -0.1, 0], ls: [-0.3, 0, -0.6] },
    { t: 0.6, arm: [0.6, 0.15, 0.8], phi: 3 * Math.PI, rot: [0.08, 0.5, 0], lh: [-0.4, 0, 0], rh: [0.3, 0, 0], pos: [0, -0.1, 0], ls: [-0.3, 0, -0.6] },
    { t: 0.74, arm: [1, -0.1, 0.3], phi: 3 * Math.PI, rot: [0.05, 0.5, 0], lh: [0, 0, -0.3], rh: [0, 0, 0.3], pos: [0, -0.09, 0], ls: [0, 0, -1.3] },
    { t: 1.1, arm: [1, -0.1, 0.3], phi: 3 * Math.PI, rot: [0.05, 0.5 - TAU, 0], lh: [0, 0, -0.3], rh: [0, 0, 0.3], pos: [0, -0.09, 0], ls: [0, 0, -1.3] },
    { t: 1.22, arm: [0.35, 1, 0.3], phi: 3 * Math.PI, rot: [0, -TAU, 0], pos: [0, 0, 0], ls: [0, 0, -0.8] },
    { t: 1.46, arm: [0.35, 1, 0.3], phi: 5 * Math.PI, rot: [0, -TAU, 0], pos: [0, 0, 0], ls: [0, 0, -0.8] },
    { t: 1.62, arm: [0.12, -0.3, 1], phi: 5.5 * Math.PI, rot: [0.2, -TAU, 0], lh: [-0.5, 0, 0], rh: [0.4, 0, 0], pos: [0, -0.2, 0], ls: [0.3, 0, -0.5] },
    { t: 1.8, arm: [0.08, -0.55, 0.85], phi: hp(5.5 * Math.PI), rot: [0, -TAU, 0], pos: [0, 0, 0] },
  ]),
  // strafe + jump + attack: the butterfly, body tipped flat and spinning while the staff wheels
  'dsaber-butterfly': keyedStaff(
    [
      { t: 0, arm: [0.08, -0.55, 0.85], phi: hp() },
      { t: 0.08, arm: [0.6, 0.35, 0.7], phi: 0.6, rot: [0.45, 0, 0], lh: [0.45, 0, 0], rh: [-0.3, 0, 0], ls: [0, 0, -1.2] },
      { t: 0.25, arm: [0.9, 0.2, 0.4], phi: Math.PI, rot: [1.2, Math.PI, 0], lh: [0.9, 0, -0.2], rh: [-0.6, 0, 0.2], ls: [0, 0, -1.6] },
      { t: 0.42, arm: [0.6, 0.35, 0.7], phi: TAU, rot: [0.35, TAU, 0], lh: [0.3, 0, 0], rh: [-0.2, 0, 0], ls: [0, 0, -1.2] },
      { t: 0.52, arm: [0.08, -0.55, 0.85], phi: hp(TAU), rot: [0, TAU, 0] },
    ],
    0.08,
    true,
  ),
  // forward + jump + attack: crouch with the staff spinning overhead, a twisting leap, a chop on landing
  'dsaber-jumpatk': keyedStaff([
    { t: 0, arm: [0.08, -0.55, 0.85], phi: hp() },
    { t: 0.2, arm: [0.35, 1, 0.3], phi: Math.PI, rot: [0.25, 0, 0], lh: [-0.35, 0, 0], rh: [0.35, 0, 0], pos: split(0.35), ls: [0, 0, -0.9] },
    { t: 0.26, arm: [0.35, 1, 0.3], phi: 1.4 * Math.PI, rot: [0.25, 0, 0], lh: [-0.2, 0, 0], rh: [0.2, 0, 0], ls: [0, 0, -0.9] },
    { t: 0.45, arm: [0.9, 0.25, 0.45], phi: 2.5 * Math.PI, rot: [0.9, -Math.PI, 0], lh: [0.8, 0, 0], rh: [-0.5, 0, 0], ls: [0, 0, -1.5] },
    { t: 0.62, arm: [0.35, 1, 0.3], phi: 3 * Math.PI, rot: [0.15, -TAU, 0], lh: [-0.3, 0, 0], rh: [0.3, 0, 0], ls: [0, 0, -0.9] },
    { t: 0.76, arm: [0.12, -0.35, 1], phi: hp(3.6 * Math.PI), rot: [0.3, -TAU, 0], lh: [-0.5, 0, 0], rh: [0.4, 0, 0], pos: [0, -0.2, 0], ls: [0.3, 0, -0.5] },
    { t: 0.88, arm: [0.12, -0.35, 1], phi: hp(3.6 * Math.PI), rot: [0.3, -TAU, 0], lh: [-0.5, 0, 0], rh: [0.4, 0, 0], pos: [0, -0.2, 0], ls: [0.3, 0, -0.5] },
    { t: 1.05, arm: [0.08, -0.55, 0.85], phi: hp(3.6 * Math.PI), rot: [0, -TAU, 0] },
  ]),
  // back + jump + attack: a high back flip with the staff wheeling overhead
  'dsaber-backflip': keyedStaff([
    { t: 0, arm: [0.08, -0.55, 0.85], phi: hp() },
    { t: 0.06, arm: [0.2, -0.6, 0.8], phi: 0.2, rot: [0.15, 0, 0], pos: [0, -0.15, 0] },
    { t: 0.38, arm: [0.35, 1, 0.3], phi: Math.PI, rot: [-Math.PI, 0, 0], lh: [-0.9, 0, -0.05], rh: [-0.6, 0, 0.05], ls: [-2.4, 0, -0.3] },
    { t: 0.7, arm: [0.15, 0.4, 0.95], phi: TAU, rot: [-TAU, 0, 0], lh: [-0.2, 0, 0], rh: [0.1, 0, 0], ls: [-0.6, 0, -0.4] },
    { t: 0.8, arm: [0.15, 0.4, 0.95], phi: TAU, rot: [-TAU, 0, 0], ls: [-0.3, 0, -0.3] },
    { t: 0.95, arm: [0.08, -0.55, 0.85], phi: hp(TAU), rot: [-TAU, 0, 0] },
  ]),
};

/** Alt attack + direction: JKA's staff kicks (the staff has no throw). Keys are screen directions in the authoring frame. */
function staffKick(dir: 'F' | 'B' | 'L' | 'R'): ActionClip {
  const guard: [number, number, number] = [0.25, 0.35, 0.9];
  const leg = { F: { lh: [-1.45, 0, 0], rot: [-0.18, 0, 0] }, B: { lh: [1.2, 0, 0], rot: [0.4, 0, 0] }, L: { rh: [0, 0, 1.35], rot: [0, 0, 0.35] }, R: { lh: [0, 0, -1.35], rot: [0, 0, -0.35] } }[dir] as {
    lh?: [number, number, number];
    rh?: [number, number, number];
    rot: [number, number, number];
  };
  const half = (a?: [number, number, number]) => (a ? (a.map((x) => x * 0.55) as [number, number, number]) : undefined);
  return keyedStaff([
    { t: 0, arm: [0.08, -0.55, 0.85], phi: hp() },
    { t: 0.14, arm: guard, phi: hp(), lh: half(leg.lh), rh: half(leg.rh), rot: half(leg.rot), ls: [-0.6, 0, -0.5] },
    { t: 0.28, arm: guard, phi: hp(), lh: leg.lh, rh: leg.rh, rot: leg.rot, ls: [-0.6, 0, -0.5], neck: dir === 'B' ? [-0.35, 0, 0] : undefined },
    { t: 0.42, arm: guard, phi: hp(), lh: half(leg.lh), rh: half(leg.rh), rot: half(leg.rot), ls: [-0.6, 0, -0.5] },
    { t: 0.58, arm: [0.08, -0.55, 0.85], phi: hp() },
  ]);
}

const DSABER: Record<string, ActionClip> = {
  'dsaber-TL_BR': staffSwing('TL'),
  'dsaber-L_R': staffSwing('L'),
  'dsaber-BL_TR': staffSwing('BL'),
  'dsaber-BR_TL': staffSwing('BR'),
  'dsaber-R_L': staffSwing('R'),
  'dsaber-TR_BL': staffSwing('TR'),
  'dsaber-T_B': staffSwing('T'),
  ...STAFF_SPECIALS,
  'dsaber-kick-F': staffKick('F'),
  'dsaber-kick-B': staffKick('B'),
  'dsaber-kick-L': staffKick('L'),
  'dsaber-kick-R': staffKick('R'),
};

/** Ranged recoil: the arm kicks up and the body rocks back, then settles. Rockets kick harder. */
const recoil: ActionClip = {
  duration: (c) => (c.toolId === 'tool-rocket-launcher' ? 0.42 : 0.3),
  sample(t, c) {
    const big = c.toolId === 'tool-rocket-launcher';
    const dur = big ? 0.42 : 0.3;
    const kick = big ? 0.75 : 0.42;
    const k = t < 0.045 ? ease.out(t / 0.045) : 1 - ease.inOut((t - 0.045) / (dur - 0.045));
    const a = kick * k;
    const p = aim(v(0, Math.sin(a), Math.cos(a)), v(0, Math.cos(a), -Math.sin(a)));
    return {
      abs: { rightShoulder: p.arm, hand: p.hand },
      add: { rot: v(-(big ? 0.16 : 0.07) * k, (big ? 0.1 : 0.04) * k, 0), pos: v(0, 0, -(big ? 0.25 : 0.08) * k), neck: E(-0.1 * k) },
    };
  },
};

/** Building tools: a short reach-and-tap toward where the tool was applied. */
const use: ActionClip = timed(
  () => 0.32,
  (u, c) => {
    const hold = holdPose(c);
    const reach = aim(v(0.05, -0.15, 1), v(0, 0.2, 1));
    const tap = aim(v(0.05, -0.5, 0.9), v(0, -0.3, 1));
    let abs: Pose;
    if (u < 0.35) abs = blend(hold, { rightShoulder: reach.arm, hand: reach.hand }, ease.out(u / 0.35));
    else if (u < 0.55) abs = blend({ rightShoulder: reach.arm, hand: reach.hand }, { rightShoulder: tap.arm, hand: tap.hand }, ease.inOut((u - 0.35) / 0.2));
    else abs = blend({ rightShoulder: tap.arm, hand: tap.hand }, hold, ease.inOut((u - 0.55) / 0.45));
    const k = Math.sin(Math.PI * u);
    return { abs, add: { rot: v(0.06 * k, 0.08 * k, 0), neck: E(0.15 * k) } };
  },
);

export const ACTION_CLIPS: Record<string, ActionClip> = {
  ...SABER_SWINGS,
  'saber-spin': saberSpin,
  ...DSABER,
  slash: arcSwing('L', slashStyle),
  overhead: arcSwing('T', chopStyle),
  lunge,
  recoil,
  use,
};

export interface MoveKeys {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
}

/**
 * Pick an attack for the tool and keys, like JK2's attack-for-movement table (research 1.4):
 * strafe + forward = diagonal down, strafe + back = diagonal up, strafe = horizontal, else overhead.
 * `combo` counts recent clicks (melee alternates slash / chop). Keys are screen-relative; for a
 * right-handed figure the caller swaps left and right (its final pose is reflected, see toFigure).
 */
export function chooseAttack(tool: ToolClass, keys: MoveKeys, airborne: boolean, combo: number, blades: 1 | 2 = 2): string | null {
  const { forward: f, back: b, left: l, right: r } = keys;
  // the seven JK2 / JKA directions (research 1.4, 6.1)
  const dir = () => (r && f ? 'TL_BR' : r && b ? 'BL_TR' : r ? 'L_R' : l && f ? 'TR_BL' : l && b ? 'BR_TL' : l ? 'R_L' : 'T_B');
  switch (tool) {
    case 'saber':
      if (airborne) return 'saber-spin';
      return `saber-${dir()}`;
    case 'dsaber':
      // one blade lit: the single saber's moves; staff: the same directions as two-ended spins,
      // in the air too (the staff's jump specials are picked by the controller, saberRules.ts)
      if (blades === 1) return chooseAttack('saber', keys, airborne, combo);
      return `dsaber-${dir()}`;
    case 'melee':
    case 'heavy':
      if (f && !b) return 'lunge';
      return combo % 2 === 0 ? 'slash' : 'overhead';
    case 'ranged':
      return 'recoil';
    case 'build':
      return 'use';
    case 'none':
      return null;
  }
}

// ------------------------------------------------------------------ the animator

const FADE = 0.12;

interface Track {
  name: string;
  t: number;
  rate: number;
  from: Pose | null;
  fadeT: number;
  fadeDur: number;
}

export class Animator {
  ctx: AnimCtx = defaultCtx();
  private loco: Track = { name: 'idle', t: 0, rate: 1, from: null, fadeT: 0, fadeDur: FADE };
  private act: (Track & { ctx: AnimCtx }) | null = null;
  private lastLoco: Pose = {};
  private lastAct: ActionPose | null = null;

  constructor(readonly ch: Character) {}

  get locoName() {
    return this.loco.name;
  }
  get locoTime() {
    return this.loco.t;
  }
  /** Playback rate of the locomotion clip (negative = backwards). */
  get locoRate() {
    return this.loco.rate;
  }
  get actionName() {
    return this.act?.name ?? null;
  }
  get actionTime() {
    return this.act?.t ?? 0;
  }
  /** True once the current action is past its attack phase (it may chain or be replaced). */
  get actionChainable() {
    if (!this.act) return true;
    const clip = ACTION_CLIPS[this.act.name];
    return this.act.t >= (clip.chainAt?.(this.act.ctx) ?? clip.duration(this.act.ctx) * 0.6);
  }

  /** Switch the locomotion clip (no-op if already playing; the rate is updated). */
  setLoco(name: string, rate = 1, fade = FADE) {
    if (!LOCO_CLIPS[name]) throw new Error(`no clip ${name}`);
    this.loco.rate = rate;
    if (name === this.loco.name) return;
    this.loco = { name, t: 0, rate, from: wrapRot(this.lastLoco), fadeT: 0, fadeDur: fade };
  }

  /**
   * Start an action clip; a running action crossfades into it. `at` starts it part-way (a chained
   * swing that begins where the last one ended skips its wind-up); `fade` sets the crossfade time
   * (a chained swing from another quadrant fades over its whole start phase, like JKA's transitions).
   */
  action(name: string, opts: { at?: number; fade?: number } = {}) {
    if (!ACTION_CLIPS[name]) throw new Error(`no action ${name}`);
    const from = this.act && this.lastAct ? this.lastAct.abs : null;
    const t = opts.at ?? 0;
    this.act = { name, t, rate: 1, from, fadeT: 0, fadeDur: opts.fade ?? 0.08, ctx: { ...this.ctx } };
  }

  stopAction() {
    this.act = null;
  }

  update(dt: number) {
    const L = this.loco;
    const clip = LOCO_CLIPS[L.name];
    L.t += dt * L.rate;
    if (clip.loop) L.t %= clip.duration;
    else L.t = Math.min(L.t, clip.duration);
    L.fadeT += dt;
    if (this.act) {
      this.act.t += dt;
      this.act.fadeT += dt;
      if (this.act.t >= ACTION_CLIPS[this.act.name].duration(this.act.ctx)) this.act = null;
    }
  }

  /** The composed pose for the current state, in the authoring frame (before toFigure). */
  evaluate(): Pose {
    const L = this.loco;
    let pose = LOCO_CLIPS[L.name].sample(L.t, this.ctx);
    if (L.from && L.fadeT < L.fadeDur) pose = crossfade(L.from, pose, ease.smooth(L.fadeT / L.fadeDur));
    this.lastLoco = pose;
    pose = composeTool(pose, this.ctx);
    if (this.act) {
      let ap = ACTION_CLIPS[this.act.name].sample(this.act.t, this.act.ctx);
      if (this.act.from && this.act.fadeT < this.act.fadeDur) ap = { abs: blend(this.act.from, ap.abs, ease.smooth(this.act.fadeT / this.act.fadeDur)), add: ap.add };
      this.lastAct = ap;
      pose = additive(blend(pose, ap.abs, 1), ap.add);
    } else this.lastAct = null;
    return bladeFix(pose, this.ctx);
  }

  apply() {
    const p = this.evaluate();
    applyPose(this.ch, toFigure(p, this.ctx.left));
  }
}

function composeTool(pose: Pose, c: AnimCtx): Pose {
  if (c.tool === 'none') return pose;
  const hold = holdPose(c);
  // the off arm keeps half its walk swing under a stance pose
  const out = blend(pose, { rightShoulder: hold.rightShoulder, hand: hold.hand }, 1);
  if (hold.leftShoulder) out.leftShoulder = slerpQ(pose.leftShoulder, hold.leftShoulder, 0.6);
  return out;
}

/**
 * Pose for a still (contact sheets, tests): locomotion clip `loco` at `locoT`, plus the tool hold,
 * plus action `action` at `actT` if given, mapped onto the figure (toFigure).
 */
export function samplePose(c: AnimCtx, loco: string, locoT: number, action?: string | null, actT = 0): Pose {
  let pose = composeTool(LOCO_CLIPS[loco].sample(locoT, c), c);
  if (action) {
    const ap = ACTION_CLIPS[action].sample(actT, c);
    pose = additive(blend(pose, ap.abs, 1), ap.add);
  }
  return toFigure(bladeFix(pose, c), c.left);
}
