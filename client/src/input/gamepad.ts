/**
 * Gamepad polling (Gamepad API, "standard" mapping). Every connected pad is merged into one state:
 * buttons are OR-ed and the stick with the bigger deflection wins, so it does not matter which
 * controller the player picks up. Sticks get a radial deadzone (rescaled so movement starts
 * smoothly at the edge of it); triggers are buttons with a little hysteresis.
 */

/** Standard mapping button indices (https://w3c.github.io/gamepad/#remapping). */
export const Btn = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  Back: 8,
  Start: 9,
  L3: 10,
  R3: 11,
  Up: 12,
  Down: 13,
  Left: 14,
  Right: 15,
  Home: 16,
} as const;
export type Btn = (typeof Btn)[keyof typeof Btn];
export const BUTTON_COUNT = 17;

// ---- Nintendo-style pads ------------------------------------------------------------------
// Switch Pro, GameCube-style and similar pads report the standard mapping by position: index 0
// is the bottom button (labelled B there), 1 the right one (A), 2 the left one (Y), 3 the top
// one (X). Octabrix reads them by label instead, so "A" (jump, confirm) is the button marked A
// on every pad. Detection follows the owner's other game (ShareDoom): Gamepad.id, overridable.

export type PadType = 'auto' | 'standard' | 'nintendo';
const PAD_TYPE_KEY = 'octabrix.padType.v1';

/** Is this a Nintendo-style pad, from Gamepad.id? (Chrome "... Vendor: 057e ...", Firefox "057e-2009-...") */
export function isNintendoPad(id: string): boolean {
  const s = String(id || '').toLowerCase();
  if (/xbox|xinput/.test(s)) return false;
  // 057e Nintendo; 20d6 PowerA (Switch pads such as the "Core Wired Controller")
  return /vendor:\s*(057e|20d6)|(^|[^0-9a-f])(057e|20d6)-|nintendo|pro controller|switch|gamecube|joy-con|powera|core.{0,8}wired/.test(s);
}

/** The layout setting (Options): auto = detect from the pad. */
export function padTypeSetting(): PadType {
  const v = localStorage.getItem(PAD_TYPE_KEY);
  return v === 'standard' || v === 'nintendo' ? v : 'auto';
}
export function setPadTypeSetting(t: PadType) {
  if (t === 'auto') localStorage.removeItem(PAD_TYPE_KEY);
  else localStorage.setItem(PAD_TYPE_KEY, t);
}

let shownKind: 'standard' | 'nintendo' = 'standard';
/** The layout the glyphs and help show: the forced one, else the first connected pad's. */
export function padKind(): 'standard' | 'nintendo' {
  return shownKind;
}
function kindOf(id: string): 'standard' | 'nintendo' {
  const t = padTypeSetting();
  if (t !== 'auto') return t;
  return isNintendoPad(id) ? 'nintendo' : 'standard';
}
/** Nintendo layout, standard mapping: the position-based index of each button, read as the button with that label. */
const BY_LABEL = [1, 0, 3, 2];
/**
 * Nintendo pads without the standard mapping report the native order: Y B A X, L R ZL ZR, Minus
 * Plus, L3 R3, Home, Capture; the D-pad is a hat on one axis. Raw index -> standard index (by label).
 */
const NATIVE = [3, 1, 0, 2, 4, 5, 6, 7, 8, 9, 10, 11, 16, -1];
/** A hat axis value -> D-pad directions (up, down, left, right), or null when centred. */
function hat(v: number): [boolean, boolean, boolean, boolean] | null {
  if (!(v >= -1.05 && v <= 1.05)) return null; // centred hats rest outside -1..1 (about 1.29)
  const k = Math.round((v + 1) / (2 / 7)); // 0 up, 1 up-right, 2 right, ... 7 up-left
  return [k === 0 || k === 1 || k === 7, k >= 3 && k <= 5, k >= 5 && k <= 7, k >= 1 && k <= 3];
}

/** Stick deadzone (radial, fraction of full deflection). */
export const STICK_DEADZONE = 0.2;
/** Trigger: pressed above this, released below TRIGGER_RELEASE. */
export const TRIGGER_PRESS = 0.35;
export const TRIGGER_RELEASE = 0.25;

export interface Stick {
  x: number;
  y: number;
}

export interface PadSnapshot {
  connected: boolean;
  /** Names of the connected pads. */
  names: string[];
  /** Left / right stick after the deadzone, -1..1 (y down is positive, as the API reports it). */
  left: Stick;
  right: Stick;
  /** Analog trigger values 0..1. */
  lt: number;
  rt: number;
  down: boolean[];
}

/** Apply a radial deadzone and rescale the rest to 0..1. */
export function deadzone(x: number, y: number, dz = STICK_DEADZONE): Stick {
  const m = Math.hypot(x, y);
  if (m < dz) return { x: 0, y: 0 };
  const k = Math.min(1, (m - dz) / (1 - dz)) / m;
  return { x: x * k, y: y * k };
}

export class GamepadPoller {
  readonly down: boolean[] = new Array(BUTTON_COUNT).fill(false);
  private prevDown: boolean[] = new Array(BUTTON_COUNT).fill(false);
  left: Stick = { x: 0, y: 0 };
  right: Stick = { x: 0, y: 0 };
  lt = 0;
  rt = 0;
  names: string[] = [];
  /** True when any button, trigger or stick moved this poll (switches the active input to gamepad). */
  activity = false;
  private known = new Set<string>();
  /** Called with the pad name when one appears or goes away. */
  onConnect: ((name: string, connected: boolean) => void) | null = null;

  get connected() {
    return this.names.length > 0;
  }

  poll() {
    let pads: (Gamepad | null)[] = [];
    try {
      pads = navigator.getGamepads ? Array.from(navigator.getGamepads() ?? []) : [];
    } catch {
      pads = [];
    }
    this.prevDown.splice(0, BUTTON_COUNT, ...this.down);
    const down = new Array<boolean>(BUTTON_COUNT).fill(false);
    let lx = 0,
      ly = 0,
      rx = 0,
      ry = 0,
      lt = 0,
      rt = 0;
    const names: string[] = [];
    for (const p of pads) {
      if (!p || p.connected === false) continue;
      names.push(p.id || `Gamepad ${p.index + 1}`);
      const kind = kindOf(p.id);
      if (names.length === 1) shownKind = kind;
      const b = p.buttons ?? [];
      const native = kind === 'nintendo' && p.mapping !== 'standard';
      if (native) {
        // the D-pad comes as a hat axis (usually axis 9)
        const ax = p.axes ?? [];
        const h = ax.length > 9 ? hat(ax[9]) : null;
        if (h) h.forEach((on, k) => on && (down[Btn.Up + k] = true));
      }
      for (let raw = 0; raw < BUTTON_COUNT && raw < b.length; raw++) {
        const i = native ? (NATIVE[raw] ?? -1) : kind === 'nintendo' && raw < 4 ? BY_LABEL[raw] : raw;
        if (i < 0) continue;
        const v = typeof b[raw] === 'number' ? (b[raw] as unknown as number) : (b[raw].value ?? (b[raw].pressed ? 1 : 0));
        const pressed = typeof b[raw] === 'number' ? v > 0.5 : b[raw].pressed || v > 0.5;
        if (i === Btn.LT || i === Btn.RT) {
          const on = this.prevDown[i] ? v > TRIGGER_RELEASE : v > TRIGGER_PRESS;
          if (on) down[i] = true;
          if (i === Btn.LT) lt = Math.max(lt, v);
          else rt = Math.max(rt, v);
        } else if (pressed) down[i] = true;
      }
      const a = p.axes ?? [];
      const L = deadzone(a[0] ?? 0, a[1] ?? 0);
      // non-standard (raw HID) pads report the right stick as Z / Rz: axes 2 and 5 (3 and 4 are
      // Rx / Ry, unused by them), so with axis 3 the view could turn but never look up or down
      const R = deadzone(a[2] ?? 0, (native && a.length > 5 ? a[5] : a[3]) ?? 0);
      if (Math.hypot(L.x, L.y) > Math.hypot(lx, ly)) ((lx = L.x), (ly = L.y));
      if (Math.hypot(R.x, R.y) > Math.hypot(rx, ry)) ((rx = R.x), (ry = R.y));
    }
    if (!names.length) shownKind = padTypeSetting() === 'nintendo' ? 'nintendo' : 'standard';
    // connect / disconnect notices
    const now = new Set(names);
    for (const n of now) if (!this.known.has(n)) this.onConnect?.(n, true);
    for (const n of this.known) if (!now.has(n)) this.onConnect?.(n, false);
    this.known = now;
    this.names = names;
    this.down.splice(0, BUTTON_COUNT, ...down);
    this.left = { x: lx, y: ly };
    this.right = { x: rx, y: ry };
    this.lt = lt;
    this.rt = rt;
    this.activity = down.some((d, i) => d && !this.prevDown[i]) || Math.hypot(lx, ly) > 0.3 || Math.hypot(rx, ry) > 0.3;
  }

  /** Went down this poll. */
  pressed(b: Btn) {
    return this.down[b] && !this.prevDown[b];
  }

  released(b: Btn) {
    return !this.down[b] && this.prevDown[b];
  }

  snapshot(): PadSnapshot {
    return { connected: this.connected, names: [...this.names], left: { ...this.left }, right: { ...this.right }, lt: this.lt, rt: this.rt, down: [...this.down] };
  }
}

/**
 * Key repeat for menu navigation from the D-pad or a stick held in one direction: fires at once,
 * then after `delay`, then every `rate` seconds.
 */
export class Repeater {
  private dir = '';
  private t = 0;
  constructor(
    private delay = 0.45,
    private rate = 0.11,
  ) {}
  /** Feed the held direction ('' = none); returns the direction to act on this tick, or ''. */
  update(dir: string, dt: number): string {
    if (dir !== this.dir) {
      this.dir = dir;
      this.t = this.delay;
      return dir;
    }
    if (!dir) return '';
    this.t -= dt;
    if (this.t <= 0) {
      this.t += this.rate;
      return dir;
    }
    return '';
  }
}
