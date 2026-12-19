/**
 * Rebindable controls: the table of named actions, their default bindings (the keys and buttons
 * the game used before bindings existed, except that the left / right arrows now turn the camera
 * instead of strafing), the player's changes (saved in this browser) and the helpers every key /
 * button check goes through.
 *
 * - Each action holds up to two keyboard / mouse bindings and up to two gamepad buttons.
 * - A keyboard binding is a KeyboardEvent.code ("KeyW", "Space", "ShiftLeft"), optionally with
 *   modifiers ("Ctrl+KeyZ", "Ctrl+Shift+KeyZ", "Shift+KeyR"), or a mouse button ("Mouse0" = left).
 *   Ctrl must match exactly; Shift and Alt are required when named and ignored otherwise (so Shift
 *   held to walk does not stop W). When several bindings match, the one naming more modifiers wins
 *   (bestMatch: Shift+R turns the other way, Ctrl+Shift+Z redoes).
 * - Gamepad bindings are standard-mapping button indices read by label (gamepad.ts: on a
 *   Nintendo-style pad index 0 is the button marked A). There is one set per pad layout
 *   (standard / Nintendo, as ShareDoom keeps padBindings / padBindingsN); the one in use follows
 *   padKind(). Start always opens the game menu and cancels a capture, so it is not bindable.
 * - The keyboard state is tracked here (capture-phase listeners, registered on import, so they run
 *   before the game's own handlers): keyHeld(id) answers "is a key bound to this held now".
 *
 * Saved as `octabrix.bindings.v1`: only the actions the player changed, so new defaults reach old
 * profiles. Test hooks: window.__octabrixBindings.
 */
import { BUTTON_COUNT, Btn, padKind } from './gamepad';

export type Category = 'play' | 'vehicle' | 'edit' | 'menu';
export type PadLayout = 'standard' | 'nintendo';
export const PAD_LAYOUTS: PadLayout[] = ['standard', 'nintendo'];

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'play', label: 'Play' },
  { id: 'vehicle', label: 'Vehicles' },
  { id: 'edit', label: 'Editor' },
  { id: 'menu', label: 'Menus' },
];

export interface ActionDef {
  id: string;
  cat: Category;
  label: string;
  /** Default keyboard / mouse bindings (at most 2). */
  keys: string[];
  /** Default gamepad buttons (at most 2), the same on both layouts (buttons are read by label). */
  pad: number[];
  /** No keyboard / mouse column; the text shown instead. */
  kbmFixed?: string;
  /** No gamepad column; the text shown instead. */
  padFixed?: string;
  /** Contexts inside the category: two actions only conflict when they share one (car vs plane). */
  ctx?: string[];
  /** Actions this one may share a pad button with on purpose (tap / hold). */
  sharePad?: string[];
}

const { A, B, X, Y, LB, RB, LT, RT, Back, L3, R3, Up, Down, Left, Right } = Btn;

const TOOL_NAMES = ['Mover', 'Copier', 'Deleter', 'Placer', 'Painter', 'Stretcher', 'Surface', 'Lock', 'Configure'];

export const ACTIONS: ActionDef[] = [
  // ---- play mode
  { id: 'play.forward', cat: 'play', label: 'Move forward', keys: ['KeyW', 'ArrowUp'], pad: [] },
  { id: 'play.back', cat: 'play', label: 'Move back', keys: ['KeyS', 'ArrowDown'], pad: [] },
  { id: 'play.left', cat: 'play', label: 'Move left', keys: ['KeyA'], pad: [] },
  { id: 'play.right', cat: 'play', label: 'Move right', keys: ['KeyD'], pad: [] },
  // the arrow keys turn the camera (they used to strafe, which A / D still do)
  { id: 'play.turnLeft', cat: 'play', label: 'Turn the camera left', keys: ['ArrowLeft'], pad: [] },
  { id: 'play.turnRight', cat: 'play', label: 'Turn the camera right', keys: ['ArrowRight'], pad: [] },
  { id: 'play.zoomIn', cat: 'play', label: 'Zoom in (all the way: first person)', keys: ['Equal', 'NumpadAdd'], pad: [] },
  { id: 'play.zoomOut', cat: 'play', label: 'Zoom out (back to third person)', keys: ['Minus', 'NumpadSubtract'], pad: [] },
  { id: 'play.view', cat: 'play', label: 'First / third person', keys: ['KeyV'], pad: [Down] },
  { id: 'play.jump', cat: 'play', label: 'Jump', keys: ['Space'], pad: [A] },
  { id: 'play.walk', cat: 'play', label: 'Walk (hold)', keys: ['KeyC'], pad: [L3] },
  { id: 'play.shoulder', cat: 'play', label: 'Over-the-shoulder view (tap)', keys: ['ShiftLeft', 'ShiftRight'], pad: [] },
  { id: 'play.attack', cat: 'play', label: 'Attack / use the tool in hand', keys: ['Mouse0'], pad: [RT] },
  { id: 'play.alt', cat: 'play', label: 'Alt attack (kicks, kata)', keys: ['KeyF'], pad: [LT, X] },
  { id: 'play.duck', cat: 'play', label: 'Spin attack (saber)', keys: ['KeyZ'], pad: [B] },
  { id: 'play.stance', cat: 'play', label: 'Saber stance / second blade', keys: ['KeyL'], pad: [R3] },
  { id: 'play.swap', cat: 'play', label: 'Swap building tools / weapons', keys: ['Tab'], pad: [Up] },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ id: `play.slot${n}`, cat: 'play' as Category, label: `Hotbar slot ${n}`, keys: [`Digit${n % 10}`], pad: [] })),
  { id: 'play.next', cat: 'play', label: 'Next hotbar slot', keys: [], pad: [RB, Right] },
  { id: 'play.prev', cat: 'play', label: 'Previous hotbar slot', keys: [], pad: [LB, Left] },
  { id: 'play.turn', cat: 'play', label: "Turn the brick / tool's option", keys: ['KeyR'], pad: [Y] },
  { id: 'play.turnBack', cat: 'play', label: 'Turn the other way', keys: ['Shift+KeyR'], pad: [] },
  { id: 'play.tip', cat: 'play', label: 'Tip the brick onto its side', keys: ['KeyT'], pad: [] },
  { id: 'play.tipBack', cat: 'play', label: 'Tip the other way', keys: ['Shift+KeyT'], pad: [] },
  { id: 'play.flip', cat: 'play', label: 'Flip the brick upside down', keys: ['KeyY'], pad: [] },
  { id: 'play.cancel', cat: 'play', label: 'Cancel a drag (building tool)', keys: ['Escape'], pad: [] },
  { id: 'play.scoreboard', cat: 'play', label: 'Scoreboard (tap: show / hide, hold: peek)', keys: ['Backquote'], pad: [Back], sharePad: ['play.toggle'] },
  { id: 'play.chat', cat: 'play', label: 'Safe Chat (pick something to say)', keys: ['Slash'], pad: [] },
  { id: 'play.menu', cat: 'play', label: 'Game menu (pauses)', keys: [], pad: [], padFixed: 'Start' },
  { id: 'play.toggle', cat: 'play', label: 'Play / Edit', keys: ['KeyP'], pad: [Back], sharePad: ['play.scoreboard'] },

  // ---- vehicles (car and boat share the "car" context; the plane has its own)
  { id: 'veh.accel', cat: 'vehicle', label: 'Car / boat: accelerate', keys: ['KeyW', 'ArrowUp'], pad: [], ctx: ['car'] },
  { id: 'veh.reverse', cat: 'vehicle', label: 'Car / boat: brake and reverse', keys: ['KeyS', 'ArrowDown'], pad: [], ctx: ['car'] },
  { id: 'veh.left', cat: 'vehicle', label: 'Steer / turn left', keys: ['KeyA', 'ArrowLeft'], pad: [], ctx: ['car', 'plane'] },
  { id: 'veh.right', cat: 'vehicle', label: 'Steer / turn right', keys: ['KeyD', 'ArrowRight'], pad: [], ctx: ['car', 'plane'] },
  { id: 'veh.noseUp', cat: 'vehicle', label: 'Car / boat: nose up', keys: ['KeyE', 'KeyF'], pad: [LT, X], ctx: ['car'] },
  { id: 'veh.noseDown', cat: 'vehicle', label: 'Car / boat: nose down', keys: ['KeyQ', 'KeyC'], pad: [B], ctx: ['car'] },
  { id: 'veh.pitchFwd', cat: 'vehicle', label: 'Plane: speed up (hold)', keys: ['KeyW', 'ArrowUp'], pad: [RB], ctx: ['plane'] },
  { id: 'veh.pitchBack', cat: 'vehicle', label: 'Plane: slow down (hold)', keys: ['KeyS', 'ArrowDown'], pad: [LB], ctx: ['plane'] },
  { id: 'veh.climb', cat: 'vehicle', label: 'Plane: nose up', keys: ['KeyE', 'KeyF'], pad: [], ctx: ['plane'] },
  { id: 'veh.slow', cat: 'vehicle', label: 'Plane: nose down', keys: ['KeyQ', 'KeyC'], pad: [], ctx: ['plane'] },

  // ---- editor
  { id: 'edit.forward', cat: 'edit', label: 'Fly forward', keys: ['KeyW'], pad: [] },
  { id: 'edit.back', cat: 'edit', label: 'Fly back', keys: ['KeyS'], pad: [] },
  { id: 'edit.left', cat: 'edit', label: 'Fly left', keys: ['KeyA'], pad: [] },
  { id: 'edit.right', cat: 'edit', label: 'Fly right', keys: ['KeyD'], pad: [] },
  { id: 'edit.up', cat: 'edit', label: 'Fly up', keys: ['Space', 'KeyE'], pad: [A] },
  { id: 'edit.down', cat: 'edit', label: 'Fly down', keys: ['KeyQ'], pad: [B] },
  { id: 'edit.turnLeft', cat: 'edit', label: 'Turn the camera left', keys: ['ArrowLeft'], pad: [] },
  { id: 'edit.turnRight', cat: 'edit', label: 'Turn the camera right', keys: ['ArrowRight'], pad: [] },
  { id: 'edit.fast', cat: 'edit', label: 'Fly faster (hold)', keys: ['ShiftLeft', 'ShiftRight'], pad: [LT] },
  { id: 'edit.use', cat: 'edit', label: 'Use the tool', keys: ['Mouse0'], pad: [RT] },
  { id: 'edit.shiftUse', cat: 'edit', label: 'Hold with Use for Shift + click', keys: [], pad: [X], kbmFixed: 'Shift' },
  ...TOOL_NAMES.map((t, i) => ({ id: `edit.tool${i + 1}`, cat: 'edit' as Category, label: `Tool ${i + 1}: ${t} (weapon ${i + 1})`, keys: [`Digit${i + 1}`], pad: [] })),
  { id: 'edit.tool10', cat: 'edit', label: 'Weapon 10', keys: ['Digit0'], pad: [] },
  { id: 'edit.nextTool', cat: 'edit', label: 'Next tool', keys: [], pad: [RB] },
  { id: 'edit.prevTool', cat: 'edit', label: 'Previous tool', keys: [], pad: [LB] },
  { id: 'edit.rotate', cat: 'edit', label: "Turn the brick / tool's option", keys: ['KeyR'], pad: [Up] },
  { id: 'edit.rotateBack', cat: 'edit', label: 'Turn the other way', keys: ['Shift+KeyR'], pad: [] },
  { id: 'edit.tip', cat: 'edit', label: 'Tip the brick onto its side', keys: ['KeyT'], pad: [] },
  { id: 'edit.tipBack', cat: 'edit', label: 'Tip the other way', keys: ['Shift+KeyT'], pad: [] },
  { id: 'edit.flip', cat: 'edit', label: 'Flip the brick upside down', keys: ['KeyY'], pad: [] },
  { id: 'edit.cancel', cat: 'edit', label: 'Cancel a drag / drop the selection', keys: ['Escape'], pad: [Down] },
  { id: 'edit.undo', cat: 'edit', label: 'Undo', keys: ['Ctrl+KeyZ'], pad: [Left] },
  { id: 'edit.redo', cat: 'edit', label: 'Redo', keys: ['Ctrl+KeyY', 'Ctrl+Shift+KeyZ'], pad: [Right] },
  { id: 'edit.swap', cat: 'edit', label: 'Swap building tools / weapons', keys: ['Tab'], pad: [Y] },
  { id: 'edit.toggle', cat: 'edit', label: 'Play / Edit', keys: ['KeyP'], pad: [Back] },
  { id: 'edit.menu', cat: 'edit', label: 'Game menu', keys: [], pad: [], padFixed: 'Start' },

  // ---- menus (gamepad only; the D-pad / left stick move the highlight)
  { id: 'menu.accept', cat: 'menu', label: 'Press the highlighted button', keys: [], pad: [A], kbmFixed: 'Mouse / Enter' },
  { id: 'menu.back', cat: 'menu', label: 'Back / cancel / close', keys: [], pad: [B], kbmFixed: 'Esc' },
];

const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));
export const actionDef = (id: string) => BY_ID.get(id);
export const actionsIn = (cat: Category) => ACTIONS.filter((a) => a.cat === cat);

// ---- stored changes ---------------------------------------------------------------------------

const STORE_KEY = 'octabrix.bindings.v1';
interface Stored {
  keys: Record<string, string[]>;
  pad: Record<PadLayout, Record<string, number[]>>;
}
const emptyStore = (): Stored => ({ keys: {}, pad: { standard: {}, nintendo: {} } });
let store: Stored = load();
const listeners = new Set<() => void>();

function load(): Stored {
  const s = emptyStore();
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return s;
    const o = JSON.parse(raw) as Partial<Stored>;
    for (const [id, v] of Object.entries(o.keys ?? {})) if (BY_ID.has(id) && Array.isArray(v)) s.keys[id] = v.filter((c) => typeof c === 'string' && validCode(c)).slice(0, 2);
    for (const l of PAD_LAYOUTS)
      for (const [id, v] of Object.entries(o.pad?.[l] ?? {})) if (BY_ID.has(id) && Array.isArray(v)) s.pad[l][id] = v.filter((b) => bindableButton(b)).slice(0, 2);
  } catch {
    /* defaults */
  }
  return s;
}

function save() {
  try {
    const keys = Object.keys(store.keys).length || PAD_LAYOUTS.some((l) => Object.keys(store.pad[l]).length);
    if (keys) localStorage.setItem(STORE_KEY, JSON.stringify(store));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    /* storage full / private mode: keep for this session */
  }
  for (const f of listeners) f();
}

/** Called after any binding changes (labels, help, tips). Returns an unsubscribe function. */
export function onBindings(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Reload from storage (tests, another tab). */
export function reloadBindings() {
  store = load();
  for (const f of listeners) f();
}

const same = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The keyboard / mouse bindings of an action (0-2 codes). */
export function keysOf(id: string): string[] {
  const a = BY_ID.get(id);
  if (!a || a.kbmFixed) return [];
  return store.keys[id] ?? a.keys;
}

/** The gamepad buttons of an action in a layout (the pad in use by default). */
export function padOf(id: string, layout: PadLayout = padKind()): number[] {
  const a = BY_ID.get(id);
  if (!a || a.padFixed) return [];
  return store.pad[layout][id] ?? a.pad;
}

/** Set (or with '' clear) one keyboard slot. */
export function setKey(id: string, slot: number, code: string) {
  const a = BY_ID.get(id);
  if (!a || a.kbmFixed) return;
  const cur = [...keysOf(id)];
  while (cur.length <= slot) cur.push('');
  cur[slot] = code;
  const next = cur.filter((c, i) => c && cur.indexOf(c) === i).slice(0, 2);
  if (same(next, a.keys)) delete store.keys[id];
  else store.keys[id] = next;
  save();
}

/** Set (or with -1 clear) one gamepad slot of a layout. */
export function setPad(id: string, slot: number, btn: number, layout: PadLayout = padKind()) {
  const a = BY_ID.get(id);
  if (!a || a.padFixed) return;
  if (btn >= 0 && !bindableButton(btn)) return;
  const cur: number[] = [...padOf(id, layout)];
  while (cur.length <= slot) cur.push(-1);
  cur[slot] = btn;
  const next = cur.filter((b, i) => b >= 0 && cur.indexOf(b) === i).slice(0, 2);
  if (same(next, a.pad)) delete store.pad[layout][id];
  else store.pad[layout][id] = next;
  save();
}

/** Back to the defaults: one category's keys and its buttons on one layout (or every layout). */
export function resetCategory(cat: Category, layout: PadLayout | 'all' = padKind()) {
  for (const a of actionsIn(cat)) {
    delete store.keys[a.id];
    for (const l of PAD_LAYOUTS) if (layout === 'all' || l === layout) delete store.pad[l][a.id];
  }
  save();
}

export function resetAll() {
  store = emptyStore();
  save();
}

/** Start may not be bound (it opens the game menu and cancels a capture); nor may Home. */
export function bindableButton(b: unknown): b is number {
  return typeof b === 'number' && Number.isInteger(b) && b >= 0 && b < BUTTON_COUNT && b !== Btn.Start && b !== Btn.Home;
}

const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']);
export const isModifierCode = (c: string) => MODIFIER_CODES.has(c);

function validCode(c: string): boolean {
  return /^((Ctrl|Alt|Shift)\+)*[A-Za-z][A-Za-z0-9]*$/.test(c);
}

interface Parsed {
  base: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}
const parseCache = new Map<string, Parsed>();
export function parseCode(code: string): Parsed {
  let p = parseCache.get(code);
  if (!p) {
    const parts = code.split('+');
    const base = parts.pop() ?? '';
    p = { base, ctrl: parts.includes('Ctrl'), shift: parts.includes('Shift'), alt: parts.includes('Alt') };
    parseCache.set(code, p);
  }
  return p;
}
const modCount = (p: Parsed) => +p.ctrl + +p.shift + +p.alt;

/** The binding code a key event makes (with its modifiers), as the Controls screen records it. */
export function codeFromEvent(e: KeyboardEvent): string {
  if (isModifierCode(e.code)) return e.code;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code}`;
}

function modsOk(p: Parsed, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  if (isModifierCode(p.base)) return true;
  const ctrl = e.ctrlKey || e.metaKey;
  if (p.ctrl !== ctrl) return false;
  if (p.shift && !e.shiftKey) return false;
  if (p.alt && !e.altKey) return false;
  return true;
}

/** Does this key event press one of the action's keyboard bindings (modifiers included)? */
export function matchesKey(id: string, e: KeyboardEvent): boolean {
  return keysOf(id).some((c) => {
    const p = parseCode(c);
    return p.base === e.code && modsOk(p, e);
  });
}

/** The action whose binding this event matches best (most modifiers named), or null. */
export function bestMatch(e: KeyboardEvent, ids: string[]): string | null {
  let best: string | null = null;
  let bestN = -1;
  for (const id of ids)
    for (const c of keysOf(id)) {
      const p = parseCode(c);
      if (p.base !== e.code || !modsOk(p, e)) continue;
      if (modCount(p) > bestN) {
        bestN = modCount(p);
        best = id;
      }
    }
  return best;
}

/** Is a mouse button (0 left, 1 middle, 2 right...) bound to the action? */
export function matchesMouse(id: string, button: number): boolean {
  return keysOf(id).includes(`Mouse${button}`);
}

/** Does any of the action's bindings use this key code / "MouseN" (modifiers ignored; for releases)? */
export function usesCode(id: string, code: string): boolean {
  return keysOf(id).some((c) => parseCode(c).base === code);
}

// ---- keyboard / mouse state -------------------------------------------------------------------

/** Held codes -> pressed with Ctrl / Meta held (such a press only counts for Ctrl bindings). */
const heldCodes = new Map<string, boolean>();
const mods = { ctrl: false, shift: false, alt: false };
const typingIn = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};
function noteMods(e: KeyboardEvent | MouseEvent) {
  mods.ctrl = e.ctrlKey || e.metaKey;
  mods.shift = e.shiftKey;
  mods.alt = e.altKey;
}
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      noteMods(e);
      if (typingIn(e)) return;
      if (!heldCodes.has(e.code)) heldCodes.set(e.code, (e.ctrlKey || e.metaKey) && !isModifierCode(e.code));
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      noteMods(e);
      heldCodes.delete(e.code);
    },
    true,
  );
  // mouse buttons count while pressed on the game view (not on the menus and panels)
  window.addEventListener(
    'mousedown',
    (e) => {
      noteMods(e);
      if ((e.target as HTMLElement | null)?.tagName === 'CANVAS') heldCodes.set(`Mouse${e.button}`, false);
    },
    true,
  );
  window.addEventListener('mouseup', (e) => heldCodes.delete(`Mouse${e.button}`), true);
  window.addEventListener('blur', () => {
    heldCodes.clear();
    mods.ctrl = mods.shift = mods.alt = false;
  });
}

/** Is a key or mouse button bound to the action held right now? */
export function keyHeld(id: string): boolean {
  for (const c of keysOf(id)) {
    const p = parseCode(c);
    if (!heldCodes.has(p.base)) continue;
    if (p.base.startsWith('Mouse') || isModifierCode(p.base)) return true;
    const dirty = heldCodes.get(p.base)!;
    if (p.ctrl ? !(dirty && mods.ctrl) : dirty) continue;
    if (p.shift && !mods.shift) continue;
    if (p.alt && !mods.alt) continue;
    return true;
  }
  return false;
}

/** Forget held keys (tests). */
export function clearHeld() {
  heldCodes.clear();
}

// ---- play input fields: which action feeds each field, on foot or in a vehicle ----------------

export type HeldField = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'walk' | 'attack' | 'alt' | 'duck';
export const HELD_FIELDS: HeldField[] = ['forward', 'back', 'left', 'right', 'jump', 'walk', 'attack', 'alt', 'duck'];

/** Vehicle context of physics.seatedMode(): car and boat drive alike; a passenger uses the play keys. */
export function vehicleCtx(mode: string | null | undefined): 'car' | 'plane' | null {
  return mode === 'car' || mode === 'boat' ? 'car' : mode === 'plane' ? 'plane' : null;
}

/** The action that feeds a PlayInput field: the play binding on foot, the vehicle one when driving. */
export function fieldAction(f: HeldField, mode: string | null | undefined): string | null {
  const v = vehicleCtx(mode);
  if (v === 'car') {
    const m: Partial<Record<HeldField, string>> = { forward: 'veh.accel', back: 'veh.reverse', left: 'veh.left', right: 'veh.right', alt: 'veh.noseUp', duck: 'veh.noseDown' };
    if (m[f]) return m[f]!;
  } else if (v === 'plane') {
    const m: Partial<Record<HeldField, string | null>> = { forward: 'veh.pitchFwd', back: 'veh.pitchBack', left: 'veh.left', right: 'veh.right', alt: 'veh.climb', duck: 'veh.slow' };
    if (f in m) return m[f] ?? null;
  }
  return `play.${f}`;
}

/** Every action that can feed a field (to notice a key release after the mode changed). */
export function fieldActions(f: HeldField): string[] {
  return [fieldAction(f, null), fieldAction(f, 'car'), fieldAction(f, 'plane')].filter((x, i, l): x is string => !!x && l.indexOf(x) === i);
}

// ---- conflicts --------------------------------------------------------------------------------

export type Column = 'kbm' | 'pad';

/** Actions in a category that share a binding: action id -> the codes / buttons it shares. */
export function conflicts(cat: Category, col: Column, layout: PadLayout = padKind()): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const list = actionsIn(cat);
  const vals = (a: ActionDef) => (col === 'kbm' ? keysOf(a.id) : padOf(a.id, layout).map(String));
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (a.ctx && b.ctx && !a.ctx.some((c) => b.ctx!.includes(c))) continue;
      if (col === 'pad' && (a.sharePad?.includes(b.id) || b.sharePad?.includes(a.id))) continue;
      const vb = vals(b);
      for (const v of vals(a)) {
        if (!vb.includes(v)) continue;
        if (!out.has(a.id)) out.set(a.id, new Set());
        if (!out.has(b.id)) out.set(b.id, new Set());
        out.get(a.id)!.add(v);
        out.get(b.id)!.add(v);
      }
    }
  return out;
}

/** Other actions in the category (conflict rules applied) that use this code / button. */
export function usersOf(cat: Category, col: Column, value: string, except: string, layout: PadLayout = padKind()): string[] {
  const me = BY_ID.get(except);
  return actionsIn(cat)
    .filter((a) => a.id !== except)
    .filter((a) => !(me?.ctx && a.ctx && !me.ctx.some((c) => a.ctx!.includes(c))))
    .filter((a) => !(col === 'pad' && (me?.sharePad?.includes(a.id) || a.sharePad?.includes(except))))
    .filter((a) => (col === 'kbm' ? keysOf(a.id) : padOf(a.id, layout).map(String)).includes(value))
    .map((a) => a.id);
}

// ---- names ------------------------------------------------------------------------------------

const KEY_NAMES: Record<string, string> = {
  Space: 'Space',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  MetaLeft: 'Left Win',
  MetaRight: 'Right Win',
  ArrowUp: 'Up Arrow',
  ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow',
  ArrowRight: 'Right Arrow',
  Escape: 'Esc',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  CapsLock: 'Caps Lock',
  ContextMenu: 'Menu',
  IntlBackslash: '\\',
  Mouse0: 'Left Mouse',
  Mouse1: 'Middle Mouse',
  Mouse2: 'Right Mouse',
  Mouse3: 'Mouse 4',
  Mouse4: 'Mouse 5',
};

function baseName(code: string): string {
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  m = /^Numpad(.*)$/.exec(code);
  if (m) return `Num ${({ Add: '+', Subtract: '-', Multiply: '*', Divide: '/', Decimal: '.', Enter: 'Enter' } as Record<string, string>)[m[1]] ?? m[1]}`;
  m = /^Mouse(\d+)$/.exec(code);
  if (m) return `Mouse ${Number(m[1]) + 1}`;
  return code;
}

/** "Ctrl+Z", "Shift+R", "Left Mouse"... (long: "` (backtick)"). */
export function keyLabel(code: string, long = false): string {
  if (!code) return '';
  const p = parseCode(code);
  const base = long && p.base === 'Backquote' ? '` (backtick)' : baseName(p.base);
  return `${p.ctrl ? 'Ctrl+' : ''}${p.alt ? 'Alt+' : ''}${p.shift ? 'Shift+' : ''}${base}`;
}

/** All of an action's keys for the help: "W / Up Arrow", "Shift" for both Shifts; "(none)". */
export function keysLabel(id: string, long = false): string {
  const a = BY_ID.get(id);
  if (a?.kbmFixed) return a.kbmFixed;
  const ks = keysOf(id);
  if (!ks.length) return '(none)';
  for (const [l, r, n] of [
    ['ShiftLeft', 'ShiftRight', 'Shift'],
    ['ControlLeft', 'ControlRight', 'Ctrl'],
    ['AltLeft', 'AltRight', 'Alt'],
  ])
    if (ks.length === 2 && ks.includes(l) && ks.includes(r)) return n;
  return ks.map((k) => keyLabel(k, long)).join(' / ');
}

/** The first key of an action for the status bar tips ("W", "Space"); Shift for either Shift. */
export function key1(id: string): string {
  const ks = keysOf(id);
  if (!ks.length) return '(unbound)';
  if (ks[0] === 'ShiftLeft' || ks[0] === 'ShiftRight') return 'Shift';
  return keyLabel(ks[0]);
}

/** Pad button names by standard index (the Nintendo layout renames the shoulders and Back / Start). */
const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'D-pad Up', 'D-pad Down', 'D-pad Left', 'D-pad Right', 'Home'];
const NINTENDO_NAMES: Record<string, string> = { LB: 'L', RB: 'R', LT: 'ZL', RT: 'ZR', Back: 'Minus', Start: 'Plus' };
export function padButtonName(b: number, layout: PadLayout = padKind()): string {
  const n = PAD_NAMES[b] ?? `Button ${b}`;
  return layout === 'nintendo' ? (NINTENDO_NAMES[n] ?? n) : n;
}
/** Glyph names (glyphs.ts) by standard index. */
export const PAD_GLYPHS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right'] as const;

export function padLabelOf(id: string, layout: PadLayout = padKind()): string {
  const a = BY_ID.get(id);
  if (a?.padFixed) return a.padFixed === 'Start' ? padButtonName(Btn.Start, layout) : a.padFixed;
  const bs = padOf(id, layout);
  return bs.length ? bs.map((b) => padButtonName(b, layout)).join(' / ') : '(none)';
}

// ---- capturing a binding (Controls screen) ---------------------------------------------------

export type CaptureResult = { code: string } | { btn: number } | 'clear' | null;
export interface Capture {
  col: Column;
  done: (r: CaptureResult) => void;
}
let capture: Capture | null = null;
/** The binding being captured, if any (the input manager feeds pad buttons into it). */
export const activeCapture = () => capture;
export function beginCapture(c: Capture) {
  capture = c;
}
export function endCapture(r: CaptureResult) {
  const c = capture;
  capture = null;
  c?.done(r);
}

// ---- test hooks -------------------------------------------------------------------------------

if (typeof window !== 'undefined') {
  (window as unknown as { __octabrixBindings: unknown }).__octabrixBindings = {
    actions: () => ACTIONS.map((a) => ({ id: a.id, cat: a.cat, label: a.label })),
    keysOf,
    padOf,
    setKey,
    setPad,
    resetCategory,
    resetAll,
    reload: reloadBindings,
    conflicts: (cat: Category, col: Column, layout?: PadLayout) => Object.fromEntries([...conflicts(cat, col, layout)].map(([k, v]) => [k, [...v]])),
    keysLabel,
    padLabelOf,
    keyHeld,
    stored: () => localStorage.getItem(STORE_KEY),
  };
}
