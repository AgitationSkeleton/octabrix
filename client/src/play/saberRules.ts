/**
 * Saber rules as data for the play-mode controller: the double saber's staff style (JKA,
 * research/combat-jk2-q3.md section 6) and the automatic block test.
 *
 * Unit conversion from JKA: lengths use the body-height scale of movement.ts (1 u = 5.17 / 64
 * studs). Jump speeds are converted by height, not by speed: a JKA launch speed v gives the apex
 * v² / 1600 u, and the launch speed here is the one that reaches the same apex (scaled) under the
 * base gravity, so jumps are as high as JKA's relative to the body but snappier, like the rest of
 * our movement. Horizontal speeds are scaled by run speed (JKA 250 u/s = our run).
 */
import { BASE } from './movement';

const U = 5.17 / 64;
const JKA_GRAVITY = 800;
const JKA_RUN = 250;
/** Launch speed (studs/s) that reaches the scaled apex of a JKA launch speed (u/s). */
export const jkaLaunch = (vu: number) => Math.sqrt(2 * BASE.gravity * ((vu * vu) / (2 * JKA_GRAVITY)) * U);
/** Horizontal JKA speed (u/s) as studs/s, relative to the run speed. */
export const jkaHorizontal = (vu: number) => (vu / JKA_RUN) * BASE.runSpeed;
/** A JKA height (u) in studs. */
export const jkaHeight = (hu: number) => hu * U;

/**
 * Movement while swinging the staff (research 6.7): the staff uses the medium numbers, and
 * spinning moves halve the speed.
 */
export const STAFF_SWING_SPEED = { attack: 0.85, back: 0.6, spin: 0.5 } as const;

export type StaffSpecialId = 'butterfly' | 'jumpatk' | 'backflip' | 'spinatk' | 'kata' | 'kick';

export interface StaffSpecial {
  /** Action clip (kicks add -F/-B/-L/-R). */
  action: string;
  /** Seconds into the move at which the figure leaves the ground (null = stays on the ground). */
  launchAt: number | null;
  /** Launch speed up (studs/s). */
  up: number;
  /** Speed along the facing (+ forward), studs/s, and to the side (sign from the keys). */
  forward: number;
  side: number;
  /** Seconds (from the start) during which that horizontal speed is pushed; input is ignored. */
  pushFrom: number;
  pushUntil: number;
  /** Facing frozen for the whole move (JKA locks the view angles). */
  lockFacing: boolean;
  /** Spinning move: movement x0.5 (only matters when input is not locked). */
  spinning: boolean;
}

/**
 * The staff's special moves (research 6.3). Trigger rules live in PlayMode.staffSpecial();
 * the numbers here come from JKA unless marked as ours.
 *   - butterfly: JKA launches 350 u/s up for right, 250 u/s for left (and a second hop with
 *     the values swapped); we use one value for both, 300 u/s. 190 u/s sideways, pushed while
 *     more than 450 ms of the move remain.
 *   - jumpatk: a delayed 250 u/s hop with a full forward push through the middle of the move.
 *   - backflip: 500 u/s up at once, 100 u/s backwards.
 *   - spinatk: input and view locked for the whole move.
 *   - kata: input ignored (JKA only blocks jumping); it steps slowly forward (ours).
 *   - kick: input ignored ("stiffened").
 */
export const STAFF_SPECIALS: Record<StaffSpecialId, StaffSpecial> = {
  butterfly: { action: 'dsaber-butterfly', launchAt: 0, up: jkaLaunch(300), forward: 0, side: jkaHorizontal(190), pushFrom: 0, pushUntil: 0.4, lockFacing: true, spinning: true },
  jumpatk: { action: 'dsaber-jumpatk', launchAt: 0.25, up: jkaLaunch(250), forward: BASE.runSpeed, side: 0, pushFrom: 0.22, pushUntil: 0.7, lockFacing: true, spinning: true },
  backflip: { action: 'dsaber-backflip', launchAt: 0, up: jkaLaunch(500), forward: -jkaHorizontal(100), side: 0, pushFrom: 0, pushUntil: 0.75, lockFacing: true, spinning: false },
  spinatk: { action: 'dsaber-spinatk', launchAt: null, up: 0, forward: 0, side: 0, pushFrom: 0, pushUntil: 1.0, lockFacing: true, spinning: true },
  kata: { action: 'dsaber-kata', launchAt: null, up: 0, forward: 1.2, side: 0, pushFrom: 0.15, pushUntil: 1.6, lockFacing: true, spinning: true },
  kick: { action: 'dsaber-kick', launchAt: null, up: 0, forward: 0, side: 0, pushFrom: 0, pushUntil: 0.58, lockFacing: false, spinning: false },
};

/**
 * Trigger windows for the jump specials (JKA): the forward / back jump attacks need the figure
 * on the ground or at most 40 u up and not falling; the butterflies need it rising faster than
 * 20 u/s and less than 70 u up (research 6.3).
 */
export const STAFF_JUMP_WINDOW = {
  fbMaxRise: jkaHeight(40),
  butterflyMaxRise: jkaHeight(70),
  butterflyMinUp: jkaLaunch(20), // 20 u/s, scaled like the jump speeds
};

// ------------------------------------------------------------------ automatic blocking

/**
 * JK2 / JKA auto-block (research 1.5, 6.5). No Force ranks here, so the Saber Defense rank is a
 * per-weapon constant (research 5.2 suggests 2 for fast / medium, 1 for strong; the staff counts
 * as medium). The cone is the same for the staff as for the single saber: JKA's block test has
 * no style rule. What the staff changes is coverage: its clash volume encloses both lit blades.
 */
export const BLOCK_THRESHOLD: Record<1 | 2 | 3, number> = { 1: 0.9, 2: 0.6, 3: 0.05 };
/** Subtracted from the threshold when the attack is a saber (swung or thrown): a wider cone. */
export const BLOCK_SABER_BONUS = 0.25;
export const DEFENSE_RANK = { fast: 2, medium: 2, strong: 1, staff: 2 } as const;

export type BlockQuadrant = 'top' | 'upper-left' | 'upper-right' | 'lower-left' | 'lower-right';

export interface BlockRule {
  rank: 1 | 2 | 3;
  /** Lit blades whose ends both guard (the staff's clash box spans both blades). */
  coverage: 'one-end' | 'both-ends';
  /** cos of the half-angle of the block cone, against projectiles and against sabers. */
  dotVsProjectile: number;
  dotVsSaber: number;
}

export function blockRule(style: keyof typeof DEFENSE_RANK, blades: 1 | 2): BlockRule {
  const rank = DEFENSE_RANK[style] as 1 | 2 | 3;
  const t = BLOCK_THRESHOLD[rank];
  return { rank, coverage: blades === 2 ? 'both-ends' : 'one-end', dotVsProjectile: t, dotVsSaber: t - BLOCK_SABER_BONUS };
}

/**
 * Which parry a hit point gets (JKA WP_SaberBlockNonRandom): compared with the eye, using the
 * flat right-dot. `rightDot` is +1 toward the figure's right; `aboveEye` in studs.
 */
export function parryQuadrant(rightDot: number, aboveEye: number): BlockQuadrant {
  const band = aboveEye > 0 ? 0.3 : aboveEye > -jkaHeight(20) ? 0.1 : -1;
  if (band < 0) return rightDot >= 0 ? 'lower-right' : 'lower-left';
  return rightDot > band ? 'upper-right' : rightDot < -band ? 'upper-left' : 'top';
}
