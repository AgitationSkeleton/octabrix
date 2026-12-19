/**
 * Animation clips for NPCs, registered into the shared clip tables (character/animation.ts) the
 * same way play/melee.ts adds its stagger:
 *
 *  - shamble (loco): the undead walk: stiff short strides, a rolling sway, head lolling, both arms
 *    held straight out forward. A held weapon still takes the tool arm (the hold pose wins).
 *  - undead-idle (loco): standing with the arms out, swaying.
 *  - claw (action): both arms rise and slam down and forward (the zombie's hit).
 */
import * as THREE from 'three';
import { ACTION_CLIPS, AnimCtx, E, LOCO_CLIPS, NOMINAL_SPEED, ease } from '../character/animation';
import { LEG_H } from '../character/body';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const legDrop = (a: number) => LEG_H * (1 - Math.cos(a));
/** Shoulder angle for an arm held straight out forward. */
const ARMS_OUT = -Math.PI / 2 + 0.06;

const SHAMBLE_T = 1.15;
LOCO_CLIPS.shamble = {
  duration: SHAMBLE_T,
  loop: true,
  sample(t) {
    const ph = (2 * Math.PI * t) / SHAMBLE_T;
    const s = Math.sin(ph);
    const legs = 0.32 * Math.sign(s) * Math.pow(Math.abs(s), 0.5); // stiff: dwell, then lurch
    return {
      neck: E(0.18, 0.1 * Math.sin(ph * 0.5), 0.12 * s),
      rightShoulder: E(ARMS_OUT + 0.07 * Math.sin(ph + 0.8), 0, 0.06),
      leftShoulder: E(ARMS_OUT + 0.07 * Math.sin(ph + 2.2), 0, -0.06),
      rightHip: E(-legs, 0, 0.04),
      leftHip: E(legs, 0, -0.04),
      pos: v(0, -0.5 * legDrop(Math.abs(legs)), 0),
      rot: v(0.1, 0.05 * s, 0.07 * s),
    };
  },
};
NOMINAL_SPEED.shamble = 6;

LOCO_CLIPS['undead-idle'] = {
  duration: 3.2,
  loop: true,
  sample(t) {
    const b = Math.sin((2 * Math.PI * t) / 3.2);
    const c = Math.sin((2 * Math.PI * t) / 1.6);
    return {
      neck: E(0.2 + 0.05 * c, 0.15 * b, 0.1 * b),
      rightShoulder: E(ARMS_OUT + 0.05 * c, 0, 0.06),
      leftShoulder: E(ARMS_OUT - 0.05 * c, 0, -0.06),
      leftHip: E(),
      rightHip: E(),
      rot: v(0.06, 0, 0.05 * b),
    };
  },
};

const CLAW_T = 0.62;
/** When in the claw the blow lands (seconds). */
export const CLAW_HIT_AT = 0.3;
ACTION_CLIPS.claw = {
  duration: () => CLAW_T,
  chainAt: () => CLAW_T,
  sample(t: number, _c: AnimCtx) {
    const u = t / CLAW_T;
    // raise (0..0.35), slam (0.35..0.5), recover
    let a: number;
    if (u < 0.35) a = ARMS_OUT - 0.75 * ease.out(u / 0.35);
    else if (u < 0.5) a = ARMS_OUT - 0.75 + 1.2 * ease.in((u - 0.35) / 0.15);
    else a = ARMS_OUT + 0.45 - 0.45 * ease.inOut((u - 0.5) / 0.5);
    const lean = u < 0.35 ? -0.1 * (u / 0.35) : u < 0.6 ? 0.22 : 0.22 * (1 - (u - 0.6) / 0.4);
    return {
      abs: { rightShoulder: E(a, 0, 0.12), leftShoulder: E(a, 0, -0.12) },
      add: { rot: v(lean, 0, 0), neck: E(-0.2 * Math.sin(Math.PI * u)) },
    };
  },
};

/** Loco clip names an undead NPC uses in place of idle / walk. */
export const UNDEAD_LOCO = { idle: 'undead-idle', walk: 'shamble' } as const;
