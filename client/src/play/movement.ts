/**
 * Movement profiles for the play-mode controller. Units: studs, seconds.
 *
 * BASE is the classic-sandbox feel the plan settles on (PLAN.md §3, research/physics.md):
 * gravity 196.2 studs/s², run 16 studs/s, jump velocity 50 studs/s, which gives a 6.37-stud jump
 * that lasts 0.51 s. Full air control, as in the period games.
 *
 * SABER is used while a beam saber is held. It keeps the same take-off, but holding jump makes it
 * a "force jump" in the manner of JK2, with floatier gravity and acrobatic flips.
 *
 * Force-jump mapping (numbers from research/combat-jk2-q3.md):
 *   - JK2 units: player box 64 u tall, gravity 800 u/s², jump velocity 225 u/s, so a plain jump
 *     rises 225² / 1600 = 31.6 u (about half a body height).
 *   - Holding jump lets a Force user keep rising up to forceJumpHeight above the take-off point:
 *     32 / 96 / 192 / 384 u for Force Jump ranks 0 / 1 / 2 / 3.
 *   - Scale by body height, as the doc suggests: our figure is 5.17 studs tall, so
 *     1 u = 5.17 / 64 = 0.0808 studs. Rank 2 (192 u) = 15.5 studs, three body heights. That is
 *     the cap used here: about 2.4x the base jump. (Rank 3, 31 studs, would clear most builds;
 *     rank 1, 7.8 studs, is barely above the base jump.)
 *   - A tap gives the plain jump (JK2's rank-0 height, 2.6 studs, is lower than our base jump, so
 *     the base jump stands in for it).
 *   - Shape: while jump is held and the figure is still rising below the cap, gravity drops to
 *     v0² / (2 · cap) so the rise reaches the cap exactly when held all the way
 *     (50² / 31 = 80.6 studs/s², 0.41 g, apex after 0.62 s). Releasing early restores full gravity,
 *     so any height between the tap and the cap can be chosen. Falling uses 0.6 g (0.4 g while
 *     jump is still held, a slow "float" down) with a lower terminal speed.
 *   - Flips (jump while moving forward / back / sideways) always get at least 0.25 s of held
 *     float, so even a tapped flip has time to turn over.
 */

export interface ForceJump {
  /** Highest rise above the take-off point while jump is held (studs). */
  maxHeight: number;
  /** Gravity multiplier while falling (jump released / held). */
  fallScale: number;
  fallScaleHeld: number;
  /** Minimum float time (s) applied to flip jumps. */
  flipMinHold: number;
}

export interface MoveProfile {
  id: 'base' | 'saber';
  runSpeed: number;
  walkSpeed: number;
  gravity: number;
  jumpVelocity: number;
  /** Horizontal acceleration toward the wanted velocity (studs/s²). */
  groundAccel: number;
  airAccel: number;
  maxFallSpeed: number;
  force: ForceJump | null;
}

export const BASE: MoveProfile = {
  id: 'base',
  runSpeed: 16,
  walkSpeed: 8,
  gravity: 196.2,
  jumpVelocity: 50,
  groundAccel: 160,
  airAccel: 120,
  maxFallSpeed: 150,
  force: null,
};

export const SABER: MoveProfile = {
  ...BASE,
  id: 'saber',
  airAccel: 140,
  maxFallSpeed: 70,
  force: { maxHeight: 15.5, fallScale: 0.6, fallScaleHeld: 0.4, flipMinHold: 0.25 },
};

/** Gravity while holding jump on the way up, chosen so a full hold peaks at maxHeight. */
export function holdGravity(p: MoveProfile): number {
  return p.force ? (p.jumpVelocity * p.jumpVelocity) / (2 * p.force.maxHeight) : p.gravity;
}

/** Plain jump apex for a profile (no hold). */
export function tapHeight(p: MoveProfile): number {
  return (p.jumpVelocity * p.jumpVelocity) / (2 * p.gravity);
}

/**
 * JK2 movement multipliers while swinging (research 1.8), by stance. `back` applies when
 * moving backwards during an attack.
 */
export const SWING_SPEED = {
  fast: { attack: 1.0, back: 0.75 },
  medium: { attack: 0.85, back: 0.6 },
  strong: { attack: 0.55, back: 0.45 },
} as const;
