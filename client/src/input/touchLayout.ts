/**
 * Customizable touch controls: every on-screen control (the move stick and each button, marked
 * data-ctl by input/touch.ts) can be dragged anywhere, hidden, and all of them made bigger or
 * smaller and more or less see-through; a left-handed layout swaps the stick and the buttons.
 * Saved in this browser (octabrix.touchLayout.v1). Opened from the game menu, the touch help and
 * Options > Controls ("Customize Touch Controls...").
 *
 * In customize mode the controls do nothing but move: a capture listener on the touch layer takes
 * every touch / mouse press on a control before the control sees it.
 */

const KEY = 'octabrix.touchLayout.v1';

export interface TouchLayout {
  /** Control centre, as fractions of the window (0..1); missing = where the game puts it. */
  pos: Record<string, { x: number; y: number }>;
  hidden: string[];
  /** Size multiplier, 0.6..1.6. */
  scale: number;
  /** 0.25..1. */
  opacity: number;
  /** Left-handed: the stick on the right, the buttons on the left. */
  mirror: boolean;
}

const LABELS: Record<string, string> = {
  stick: 'Move stick',
  jump: 'Jump',
  attack: 'Attack',
  alt: 'Alt attack',
  duck: 'Spin (saber)',
  stance: 'Style (saber)',
  up: 'Fly up',
  down: 'Fly down',
  menu: 'Menu',
  play: 'Play / Edit',
  swap: 'Set (tools / weapons)',
  rotate: 'Turn',
  undo: 'Undo',
  redo: 'Redo',
  panel: 'Brick panel',
  view: 'View (first person)',
  shoulder: 'Aim (shoulder view)',
  scores: 'Scores',
  chat: 'Chat',
  rotback: 'Turn back',
  tip: 'Tip',
  flip: 'Flip',
  group: 'Group',
  fine: 'Fine',
  cancel: 'Cancel',
};

export const defaultLayout = (): TouchLayout => ({ pos: {}, hidden: [], scale: 1, opacity: 1, mirror: false });

export function loadLayout(): TouchLayout {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw) as Partial<TouchLayout>;
      const d = defaultLayout();
      const pos: TouchLayout['pos'] = {};
      for (const [k, v] of Object.entries(o.pos ?? {})) if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) pos[k] = { x: clamp01(v.x), y: clamp01(v.y) };
      return {
        pos,
        hidden: Array.isArray(o.hidden) ? o.hidden.filter((h) => typeof h === 'string') : d.hidden,
        scale: Number.isFinite(o.scale) ? Math.min(1.6, Math.max(0.6, o.scale!)) : d.scale,
        opacity: Number.isFinite(o.opacity) ? Math.min(1, Math.max(0.25, o.opacity!)) : d.opacity,
        mirror: !!o.mirror,
      };
    }
  } catch {
    /* defaults */
  }
  return defaultLayout();
}

function saveLayout(l: TouchLayout) {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    /* storage full: this session only */
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const CSS = `
  #touch-ui .tc-placed { position: fixed !important; right: auto !important; bottom: auto !important; margin: 0 !important; }
  #touch-ui .tc-hidden { display: none !important; }
  #touch-ui.tc-mirror .tc-stick { left: auto; right: max(18px, env(safe-area-inset-right)); }
  #touch-ui.tc-mirror .tc-buttons { right: auto; left: max(14px, env(safe-area-inset-left)); }
  /* left-handed: each button's offset from the right edge of the cluster becomes one from the left */
  /* Size: real dimensions and offsets (so rows reflow instead of overlapping), from --tc-scale */
  #touch-ui { --s: calc(var(--tc-scale, 1) * var(--tc-auto, 1)); }
  #touch-ui .tc-top .tc-btn, #touch-ui .tc-build .tc-btn { min-width: calc(52px * var(--s)); min-height: calc(40px * var(--s)); font-size: calc(14px * var(--s)); }
  #touch-ui .tc-build .tc-btn { min-width: calc(50px * var(--s)); min-height: calc(36px * var(--s)); font-size: calc(12px * var(--s)); }
  #touch-ui .tc-stick { width: calc(132px * var(--s)); height: calc(132px * var(--s)); }
  #touch-ui .tc-knob { width: calc(58px * var(--s)); height: calc(58px * var(--s)); margin: calc(-29px * var(--s)) 0 0 calc(-29px * var(--s)); }
  #touch-ui .tc-buttons { width: calc(200px * var(--s)); height: calc(200px * var(--s)); }
  #touch-ui .tc-buttons .tc-btn { width: calc(54px * var(--s)); height: calc(54px * var(--s)); font-size: calc(12px * var(--s)); }
  #touch-ui .tc-buttons .tc-btn.big { width: calc(76px * var(--s)); height: calc(76px * var(--s)); font-size: calc(14px * var(--s)); }
  #touch-ui .tc-buttons .tc-stance { width: calc(46px * var(--s)) !important; height: calc(46px * var(--s)) !important; }
  /* a thumb arc: Jump in the corner, Attack up and to its left, Alt / Spin / Style above them. Only
     Jump is as low as the hotbar, so the bar has the bottom of the screen between the thumbs. */
  #touch-ui .tc-attack { right: calc(80px * var(--s)); bottom: calc(60px * var(--s)); }
  #touch-ui .tc-alt { right: calc(6px * var(--s)); bottom: calc(86px * var(--s)); }
  #touch-ui .tc-duck { right: calc(70px * var(--s)); bottom: calc(144px * var(--s)); }
  #touch-ui .tc-stance { right: calc(140px * var(--s)); bottom: calc(140px * var(--s)); }
  #touch-ui .tc-up { bottom: calc(86px * var(--s)); }
  /* left-handed: each button's offset from the right edge of the cluster becomes one from the left */
  #touch-ui.tc-mirror .tc-jump, #touch-ui.tc-mirror .tc-up, #touch-ui.tc-mirror .tc-down { right: auto; left: 0; }
  #touch-ui.tc-mirror .tc-attack { right: auto; left: calc(80px * var(--s)); }
  #touch-ui.tc-mirror .tc-alt { right: auto; left: calc(6px * var(--s)); }
  #touch-ui.tc-mirror .tc-duck { right: auto; left: calc(70px * var(--s)); }
  #touch-ui.tc-mirror .tc-stance { right: auto; left: calc(140px * var(--s)); }
  #touch-ui .tc-btn.tc-placed, #touch-ui .tc-stick.tc-placed { transform: translate(-50%, -50%); }
  #touch-ui.tc-customizing { z-index: 60; display: block !important; }
  /* customizing: the current mode's controls, outlined; hidden ones faded so they can be found */
  #touch-ui.tc-customizing [data-ctl] { outline: 2px dashed #ff0; outline-offset: 2px; touch-action: none; }
  #touch-ui .tc-ghost { opacity: 0.3; }
  /* under the controls (z 13-14, which must stay reachable to drag), over the game view */
  #tc-shade { position: fixed; inset: 0; z-index: 12; background: rgba(0, 0, 40, 0.35); }
  #tc-custom { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 70; width: min(360px, 94vw); max-height: 80vh; display: flex; flex-direction: column; }
  #tc-custom .dialog-body { overflow-y: auto; font-size: 13px; }
  #tc-custom .tc-row { display: flex; align-items: center; gap: 8px; margin: 4px 0; }
  #tc-custom .tc-row input[type=range] { flex: 1; }
  #tc-custom .tc-list { columns: 2; margin: 4px 0; }
  #tc-custom .tc-list label { display: block; white-space: nowrap; }
  #tc-custom .tc-foot { display: flex; gap: 6px; justify-content: flex-end; padding: 6px; }
  #tc-custom.tc-min .dialog-body, #tc-custom.tc-min .tc-foot > :not(.tc-show) { display: none; }
`;
let cssDone = false;

/** Put a layout on the touch layer's controls. */
export function applyLayout(root: HTMLElement, l: TouchLayout) {
  if (!cssDone) {
    const s = el('style');
    s.textContent = CSS;
    document.head.append(s);
    cssDone = true;
  }
  root.style.setProperty('--tc-scale', String(l.scale));
  root.style.opacity = String(l.opacity);
  root.classList.toggle('tc-mirror', l.mirror);
  for (const c of root.querySelectorAll<HTMLElement>('[data-ctl]')) {
    const id = c.dataset.ctl!;
    const p = l.pos[id];
    c.classList.toggle('tc-placed', !!p);
    if (p) {
      c.style.left = `${(p.x * 100).toFixed(2)}vw`;
      c.style.top = `${(p.y * 100).toFixed(2)}vh`;
    } else {
      c.style.left = '';
      c.style.top = '';
    }
    // hidden: gone in play, faded while customizing (so it can be ticked back or moved)
    const hide = l.hidden.includes(id);
    const customizing = root.classList.contains('tc-customizing');
    c.classList.toggle('tc-hidden', hide && !customizing);
    c.classList.toggle('tc-ghost', hide && customizing);
  }
}

/** Customize mode: drag controls, hide them, size / see-through / left-handed, Reset, Done. */
export function customizeTouch(root: HTMLElement, onDone?: () => void) {
  if (document.getElementById('tc-custom')) return;
  let l = loadLayout();
  const shade = el('div');
  shade.id = 'tc-shade';
  root.classList.add('tc-customizing');
  applyLayout(root, l);

  // dragging: a capture listener takes presses on controls before the controls see them
  let drag: { c: HTMLElement; id: string; touch: number | null } | null = null;
  const at = (x: number, y: number) => {
    if (!drag) return;
    const p = { x: clamp01(x / window.innerWidth), y: clamp01(y / window.innerHeight) };
    l.pos[drag.id] = p;
    applyLayout(root, l);
  };
  const start = (e: Event, x: number, y: number, touch: number | null) => {
    const c = (e.target as HTMLElement).closest<HTMLElement>('[data-ctl]');
    if (!c || !root.contains(c)) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { c, id: c.dataset.ctl!, touch };
    at(x, y);
  };
  const onTouchStart = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    start(e, t.clientX, t.clientY, t.identifier);
  };
  const onMouseDown = (e: MouseEvent) => start(e, e.clientX, e.clientY, null);
  const onTouchMove = (e: TouchEvent) => {
    if (!drag) return;
    e.preventDefault();
    e.stopPropagation();
    for (const t of e.changedTouches) if (t.identifier === drag.touch) at(t.clientX, t.clientY);
  };
  const onMouseMove = (e: MouseEvent) => {
    if (drag && drag.touch === null) at(e.clientX, e.clientY);
  };
  const end = (e: Event) => {
    if (!drag) return;
    e.stopPropagation();
    drag = null;
    saveLayout(l);
  };
  const opts = { capture: true, passive: false } as AddEventListenerOptions;
  root.addEventListener('touchstart', onTouchStart, opts);
  root.addEventListener('mousedown', onMouseDown, opts);
  root.addEventListener('click', swallowClick, true);
  window.addEventListener('touchmove', onTouchMove, opts);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('touchend', end, true);
  window.addEventListener('mouseup', end, true);
  function swallowClick(e: Event) {
    e.preventDefault();
    e.stopPropagation();
  }

  // the panel
  const d = el('div', 'dialog');
  d.id = 'tc-custom';
  const title = el('div', 'dialog-title', 'Customize Touch Controls');
  const body = el('div', 'dialog-body');
  const note = el('p', '', 'Drag any control (outlined in yellow) to move it. Untick a control to hide it.');
  const slider = (label: string, min: number, max: number, step: number, v: number, set: (v: number) => void) => {
    const row = el('div', 'tc-row');
    const s = el('input');
    s.type = 'range';
    s.min = String(min);
    s.max = String(max);
    s.step = String(step);
    s.value = String(v);
    const val = el('span', '', `${Math.round(v * 100)}%`);
    s.addEventListener('input', () => {
      set(Number(s.value));
      val.textContent = `${Math.round(Number(s.value) * 100)}%`;
      applyLayout(root, l);
      saveLayout(l);
    });
    row.append(el('span', '', label), s, val);
    return { row, s };
  };
  const size = slider('Size', 0.6, 1.6, 0.05, l.scale, (v) => (l.scale = v));
  const see = slider('Opacity', 0.25, 1, 0.05, l.opacity, (v) => (l.opacity = v));
  const mirrorRow = el('label', 'tc-row');
  const mirror = el('input');
  mirror.type = 'checkbox';
  mirror.checked = l.mirror;
  mirror.addEventListener('change', () => {
    l.mirror = mirror.checked;
    applyLayout(root, l);
    saveLayout(l);
  });
  mirrorRow.append(mirror, el('span', '', 'Left-handed (stick on the right, buttons on the left)'));
  const list = el('div', 'tc-list');
  const ids = [...root.querySelectorAll<HTMLElement>('[data-ctl]')].map((c) => c.dataset.ctl!);
  const boxes = new Map<string, HTMLInputElement>();
  for (const id of ids) {
    const lab = el('label');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = !l.hidden.includes(id);
    cb.dataset.ctl = id;
    cb.addEventListener('change', () => {
      l.hidden = l.hidden.filter((h) => h !== id);
      if (!cb.checked) l.hidden.push(id);
      applyLayout(root, l);
      saveLayout(l);
    });
    boxes.set(id, cb);
    lab.append(cb, document.createTextNode(` ${LABELS[id] ?? id}`));
    list.append(lab);
  }
  body.append(note, size.row, see.row, mirrorRow, el('div', '', 'Show:'), list);
  const foot = el('div', 'tc-foot');
  const btn = (label: string, fn: () => void, cls = '') => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  // the panel can fold away, to see and move what is behind it
  const fold = btn('Hide panel', () => {
    const min = d.classList.toggle('tc-min');
    fold.textContent = min ? 'Show panel' : 'Hide panel';
  }, 'tc-show');
  const reset = btn('Reset', () => {
    l = defaultLayout();
    saveLayout(l);
    size.s.value = '1';
    see.s.value = '1';
    mirror.checked = false;
    for (const cb of boxes.values()) cb.checked = true;
    applyLayout(root, l);
  });
  const done = btn('Done', () => close(), 'tc-show');
  done.dataset.default = '1';
  foot.append(fold, reset, done);
  d.append(title, body, foot);
  d.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  document.body.append(shade, d);

  function close() {
    root.removeEventListener('touchstart', onTouchStart, opts);
    root.removeEventListener('mousedown', onMouseDown, opts);
    root.removeEventListener('click', swallowClick, true);
    window.removeEventListener('touchmove', onTouchMove, opts);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('touchend', end, true);
    window.removeEventListener('mouseup', end, true);
    root.classList.remove('tc-customizing');
    saveLayout(l);
    applyLayout(root, l);
    shade.remove();
    d.remove();
    onDone?.();
  }
}
