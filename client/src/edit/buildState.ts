/** What the brick panel currently has selected. Listeners fire on every change. */
import { BrickType, DEFAULT_MOTOR_SPEED, Surface } from '../world/brick';

export interface BuildFields {
  /** Placer preset id (world/presets.ts). Setting only `type` picks the matching plain preset. */
  preset: string;
  type: BrickType;
  sx: number;
  sy: number;
  sz: number;
  color: number;
  opacity: number;
  surface: Surface;
  /** Speed the Surface tool gives a Motor face, rad/s; the sign is the direction (+ counter-clockwise seen facing it). */
  motorSpeed: number;
  /** What the Lock tool toggles: the player lock or the gravity anchor. */
  lockMode: LockMode;
  /** The Stretcher's mode: pull the face under the cursor, or drag ball handles on a selected brick. */
  stretchMode: StretchMode;
  /** The Mover's mode: drag a brick anywhere, or pull a selected brick along an axis with arrows. */
  moveMode: MoveMode;
}

export type LockMode = 'lock' | 'anchor';
export type StretchMode = 'pull' | 'axis';
export type MoveMode = 'drag' | 'axis';

export class BuildState implements BuildFields {
  preset = 'brick';
  type: BrickType = 'brick';
  sx = 2;
  sy = 3;
  sz = 4;
  color = 4;
  opacity = 1;
  surface: Surface = Surface.Weld;
  motorSpeed = DEFAULT_MOTOR_SPEED;
  lockMode: LockMode = 'lock';
  stretchMode: StretchMode = 'pull';
  moveMode: MoveMode = 'drag';
  private listeners: ((changed: Partial<BuildFields>) => void)[] = [];

  set(f: Partial<BuildFields>) {
    if (f.type && f.preset === undefined) f = { ...f, preset: f.type };
    Object.assign(this, f);
    for (const l of this.listeners) l(f);
  }

  listen(fn: (changed: Partial<BuildFields>) => void) {
    this.listeners.push(fn);
  }
}
