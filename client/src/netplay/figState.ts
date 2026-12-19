/**
 * A figure's state on the wire (players and NPCs alike, docs/research/netcode.md section 2) and the
 * interpolation buffer every remote figure keeps: timed samples, read about 100 ms in the past.
 */
import type { Animator } from '../character/animation';
import { STANCES, type Stance } from '../character/animation';
import { Reader, Writer } from './wire';
import { actionIndex, actionName, locoIndex, locoName, toolIndex } from './tables';

export const FLAG = {
  ALIVE: 1,
  SEATED: 2,
  GLOW: 4,
  /** Out of play mode (editing) or not playing: not drawn. */
  HIDDEN: 8,
  /** Sitting on a seat of a moving brick body: body and seat ids follow. */
  ON_BODY: 16,
  /** NPC: dead for good this round. */
  GONE: 32,
} as const;

export interface FigState {
  flags: number;
  x: number;
  y: number;
  z: number;
  facing: number;
  loco: number;
  /** Loco playback rate (negative = backwards). */
  rate: number;
  action: number;
  /** Bumped each time a new action starts. */
  seq: number;
  /** Seconds into the action. */
  actT: number;
  tool: number;
  /** Stance, blades, swing direction, handedness (styleByte). */
  style: number;
  /** Players: health 0..100. NPCs: share of the maximum 0..255. */
  health: number;
  body?: number;
  seat?: number;
}

export function writeFig(w: Writer, s: FigState) {
  w.u8(s.flags).pos(s.x).pos(s.y).pos(s.z).angle(s.facing);
  w.u8(s.loco).i8(s.rate * 16).u8(s.action).u8(s.seq).u8(Math.min(255, Math.round(s.actT * 100))).u8(s.tool).u8(s.style).u8(Math.max(0, Math.min(255, Math.round(s.health))));
  if (s.flags & FLAG.ON_BODY) w.u16(s.body ?? 0).u32(s.seat ?? 0);
}

export function readFig(r: Reader): FigState {
  const flags = r.u8();
  const s: FigState = {
    flags,
    x: r.pos(),
    y: r.pos(),
    z: r.pos(),
    facing: r.angle(),
    loco: r.u8(),
    rate: r.i8() / 16,
    action: r.u8(),
    seq: r.u8(),
    actT: r.u8() / 100,
    tool: r.u8(),
    style: r.u8(),
    health: r.u8(),
  };
  if (flags & FLAG.ON_BODY) {
    s.body = r.u16();
    s.seat = r.u32();
  }
  return s;
}

export function styleByte(stance: Stance, blades: 1 | 2, dir: number, left: boolean): number {
  return (Math.max(0, STANCES.indexOf(stance)) & 3) | (blades === 1 ? 4 : 0) | (dir < 0 ? 8 : 0) | (left ? 16 : 0);
}
export function readStyle(b: number): { stance: Stance; blades: 1 | 2; dir: number; left: boolean } {
  return { stance: STANCES[b & 3] ?? 'medium', blades: b & 4 ? 1 : 2, dir: b & 8 ? -1 : 1, left: !!(b & 16) };
}

/** Tracks an Animator's actions as a sequence number (a new action, or the same one restarted). */
export class ActionSeq {
  seq = 0;
  private name: string | null = null;
  private t = 0;
  update(a: Animator): number {
    const n = a.actionName;
    const t = a.actionTime;
    if (n && (n !== this.name || t + 1e-4 < this.t)) this.seq = (this.seq + 1) & 255;
    this.name = n;
    this.t = t;
    return this.seq;
  }
}

/** A figure's animation as wire numbers. */
export function animFields(a: Animator, seq: ActionSeq) {
  return {
    loco: locoIndex(a.locoName),
    rate: a.locoRate,
    action: actionIndex(a.actionName),
    seq: seq.update(a),
    actT: a.actionTime,
  };
}
export { toolIndex };

/** Timed samples of one figure; `at(t)` interpolates position and facing. */
export class SampleBuffer {
  readonly s: { t: number; v: FigState }[] = [];
  push(t: number, v: FigState) {
    const s = this.s;
    if (s.length && t <= s[s.length - 1].t) t = s[s.length - 1].t + 0.001;
    s.push({ t, v });
    if (s.length > 40) s.splice(0, s.length - 40);
  }
  get latest(): FigState | null {
    return this.s.length ? this.s[this.s.length - 1].v : null;
  }
  get latestTime(): number {
    return this.s.length ? this.s[this.s.length - 1].t : -Infinity;
  }
  /** The state at time t: position and facing blended between the samples around it; the rest from the earlier one. */
  at(t: number): { v: FigState; x: number; y: number; z: number; facing: number } | null {
    const s = this.s;
    if (!s.length) return null;
    if (t <= s[0].t) return { v: s[0].v, x: s[0].v.x, y: s[0].v.y, z: s[0].v.z, facing: s[0].v.facing };
    for (let i = s.length - 1; i >= 0; i--) {
      if (s[i].t > t) continue;
      const a = s[i];
      const b = s[i + 1];
      if (!b) return { v: a.v, x: a.v.x, y: a.v.y, z: a.v.z, facing: a.v.facing };
      const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
      // a jump of many studs (teleporter, respawn): no sliding across the map
      const far = Math.hypot(b.v.x - a.v.x, b.v.y - a.v.y, b.v.z - a.v.z) > 12;
      if (far) return { v: k < 0.5 ? a.v : b.v, x: (k < 0.5 ? a : b).v.x, y: (k < 0.5 ? a : b).v.y, z: (k < 0.5 ? a : b).v.z, facing: (k < 0.5 ? a : b).v.facing };
      let df = b.v.facing - a.v.facing;
      df -= 2 * Math.PI * Math.round(df / (2 * Math.PI));
      return { v: k < 0.5 ? a.v : b.v, x: a.v.x + (b.v.x - a.v.x) * k, y: a.v.y + (b.v.y - a.v.y) * k, z: a.v.z + (b.v.z - a.v.z) * k, facing: a.v.facing + df * k };
    }
    return null;
  }
  clear() {
    this.s.length = 0;
  }
}

/** Drive an Animator from a sample: loco clip and rate, a new action when the sequence moved on. */
export function driveAnimator(a: Animator, v: FigState, last: { seq: number }) {
  const ln = locoName(v.loco);
  if (ln) a.setLoco(ln, v.rate || 1, 0.12);
  if (v.seq !== last.seq) {
    last.seq = v.seq;
    const an = actionName(v.action);
    if (an) a.action(an, { at: Math.max(0, v.actT) });
  }
  if (v.action === 255 && a.actionName) a.stopAction();
}
