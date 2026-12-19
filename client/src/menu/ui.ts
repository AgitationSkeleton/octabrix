/** Small DOM helpers for the period menus (grey bevelled windows, Comic Sans; menu.css). */
import { play as sound } from '../audio/sounds';
import { World } from '../world/world';
import { SilkIcon, silkIcon } from '../ui/silk';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', cls, label);
  b.addEventListener('click', () => {
    sound('ui/button_click', 0.35, 0.02);
    onClick();
  });
  return b;
}

/** A dialog button with a Silk icon before its label (textContent stays the label). */
export function iconButton(icon: SilkIcon, label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = button(label, onClick, cls);
  b.prepend(silkIcon(icon));
  return b;
}

/** A labelled row: <label>text</label> control. */
export function row(label: string, ...controls: HTMLElement[]): HTMLDivElement {
  const r = el('div', 'm-row');
  r.append(el('label', 'm-lbl', label), ...controls);
  return r;
}

export function select<T extends string | number>(options: [T, string][], value: T, onChange: (v: T) => void): HTMLSelectElement {
  const s = el('select');
  for (const [v, t] of options) {
    const o = el('option', '', t);
    o.value = String(v);
    o.selected = v === value;
    s.append(o);
  }
  s.addEventListener('change', () => {
    const o = options.find(([v]) => String(v) === s.value);
    if (o) onChange(o[0]);
  });
  return s;
}

export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLLabelElement {
  const l = el('label', 'm-check');
  const c = el('input');
  c.type = 'checkbox';
  c.checked = checked;
  c.addEventListener('change', () => onChange(c.checked));
  l.append(c, document.createTextNode(' ' + label));
  return l;
}

export function slider(min: number, max: number, step: number, value: number, onInput: (v: number) => void): HTMLInputElement {
  const s = el('input');
  s.type = 'range';
  s.min = String(min);
  s.max = String(max);
  s.step = String(step);
  s.value = String(value);
  s.addEventListener('input', () => onInput(Number(s.value)));
  return s;
}

/** A text box whose value is cleaned while typing (names, codes). */
export function textInput(value: string, max: number, clean: (s: string) => string, placeholder = ''): HTMLInputElement {
  const t = el('input');
  t.type = 'text';
  t.value = value;
  t.maxLength = max;
  t.placeholder = placeholder;
  t.spellcheck = false;
  t.addEventListener('input', () => {
    const c = clean(t.value);
    if (c !== t.value) {
      const pos = Math.max(0, (t.selectionStart ?? c.length) - (t.value.length - c.length));
      t.value = c;
      t.setSelectionRange(pos, pos);
    }
  });
  return t;
}

/** A centred window with a title bar, a body and an optional close (x) button. */
export function panel(title: string, onClose: (() => void) | null, cls = ''): { root: HTMLDivElement; body: HTMLDivElement; foot: HTMLDivElement } {
  const root = el('div', 'm-window ' + cls);
  const bar = el('div', 'dialog-title', title);
  if (onClose) bar.append(button('x', onClose, 'small'));
  const body = el('div', 'm-body');
  const foot = el('div', 'm-foot');
  root.append(bar, body, foot);
  return { root, body, foot };
}

/** A modal message box on top of everything; resolves when closed. */
export function message(title: string, text: string): Promise<void> {
  return new Promise((resolve) => {
    const shade = el('div', 'm-shade');
    const { root, body, foot } = panel(title, () => close(), 'm-modal');
    body.append(el('p', '', text));
    const close = () => {
      shade.remove();
      resolve();
    };
    foot.append(iconButton('accept', 'OK', close, 'ok'));
    shade.append(root);
    document.body.append(shade);
  });
}

/** A modal yes/no box. */
export function confirmBox(title: string, text: string, yes = 'OK', no = 'Cancel'): Promise<boolean> {
  return new Promise((resolve) => {
    const shade = el('div', 'm-shade');
    const done = (v: boolean) => {
      shade.remove();
      resolve(v);
    };
    const { root, body, foot } = panel(title, () => done(false), 'm-modal');
    body.append(el('p', '', text));
    foot.append(iconButton('accept', yes, () => done(true)), iconButton('cross', no, () => done(false)));
    shade.append(root);
    document.body.append(shade);
  });
}

/** A modal box asking for one line of text. Resolves null on cancel. */
export function promptBox(title: string, label: string, value: string, max: number, clean: (s: string) => string): Promise<string | null> {
  return new Promise((resolve) => {
    const shade = el('div', 'm-shade');
    const done = (v: string | null) => {
      shade.remove();
      resolve(v);
    };
    const { root, body, foot } = panel(title, () => done(null), 'm-modal');
    const t = textInput(value, max, clean);
    t.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(t.value);
      if (e.key === 'Escape') done(null);
    });
    body.append(row(label, t));
    foot.append(iconButton('accept', 'OK', () => done(t.value)), iconButton('cross', 'Cancel', () => done(null)));
    shade.append(root);
    document.body.append(shade);
    t.focus();
    t.select();
  });
}

export function downloadBlob(data: BlobPart, name: string, type = 'application/octet-stream') {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** What the title screen hands to the editor/game. */
export interface MenuResult {
  world: World;
  /** Start in play mode instead of the editor. */
  play: boolean;
  /** Shown in the editor's status bar. */
  note: string;
  /** Joined someone else's lobby: a guest (no Lock tool). */
  guest?: boolean;
  /** Started from a lobby (online game): the name stays fixed, joins are announced. */
  online?: boolean;
  /** The lobby the game runs in (online play), still connected. */
  room?: import('./onlineAdapter').RoomSession;
}


/** What a submenu screen gets from the title screen. */
export interface MenuContext {
  /** Mount point for the screen's window. */
  host: HTMLElement;
  /** Back to the main title menu. */
  back(): void;
  /** Switch to another screen (closing this one). */
  open(screen: 'online' | 'browse' | 'build' | 'character' | 'options'): void;
  /** Leave the title screen for the editor / game. */
  finish(r: MenuResult): void;
  /** The player's name (chosen, or the numbered default). */
  playerName(): Promise<string>;
}
