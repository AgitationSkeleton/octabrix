/**
 * Options > Controls: rebind every action (input/actions.ts) in the grey period style.
 *
 * Tabs per category (Play, Vehicles, Editor, Menus), two keyboard / mouse slots and two gamepad
 * slots per action. Click a slot (or press A on it), then press a key, mouse button or pad button.
 * Esc or the pad's Start cancels, Backspace / Delete clears the slot. A binding another action of
 * the category already uses is highlighted on both, with a Swap button. "Reset to defaults" works
 * per category (keys and the shown pad layout). Changes are saved at once (localStorage).
 *
 * Reachable from the title's Options, the in-game game menu, the editor's Help menu and the
 * controls help window. While open it takes the keyboard, so the game behind it ignores keys.
 */
import {
  CATEGORIES,
  Category,
  Column,
  PadLayout,
  actionDef,
  actionsIn,
  beginCapture,
  codeFromEvent,
  conflicts,
  endCapture,
  isModifierCode,
  keyLabel,
  keysOf,
  padButtonName,
  padOf,
  resetCategory,
  setKey,
  setPad,
  usersOf,
  CaptureResult,
  activeCapture,
} from './actions';
import { padKind } from './gamepad';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const CSS = `
.m-window.m-controls { top: 3%; bottom: 3%; width: min(780px, 96vw); }
.m-controls .m-body { display: flex; flex-direction: column; overflow: hidden; }
.cb-tabs { display: flex; margin-bottom: -2px; position: relative; z-index: 1; flex: none; }
.cb-tab { border-bottom: none; padding: 2px 12px; margin-right: 1px; position: relative; top: 2px; }
.cb-tab.active { border-color: var(--hi) var(--lo) var(--face) var(--hi); top: 0; padding-bottom: 4px; font-weight: bold; background: var(--face); }
.cb-page { border: 2px solid; border-color: var(--hi) var(--lo) var(--lo) var(--hi); padding: 6px; display: flex; flex-direction: column; min-height: 0; flex: 1; }
.cb-bar { display: flex; gap: 8px; align-items: center; margin-bottom: 4px; flex-wrap: wrap; flex: none; }
.cb-bar .cb-hint { font-size: 12px; color: #333; }
.cb-note { min-height: 20px; margin-bottom: 4px; padding: 2px 6px; background: #ffffe1; border: 1px solid #000; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; flex: none; }
.cb-note:empty { visibility: hidden; }
.cb-wrap { background: #fff; border: 2px solid; border-color: var(--lo) var(--hi) var(--hi) var(--lo); overflow-y: auto; flex: 1; min-height: 120px; }
.cb-table { width: 100%; border-collapse: collapse; }
.cb-table th { position: sticky; top: 0; z-index: 1; text-align: left; font-weight: normal; background: var(--face); border: 1px solid; border-color: var(--hi) var(--lo) var(--lo) var(--hi); padding: 1px 6px; }
.cb-table td { padding: 1px 3px; }
.cb-table tr:nth-child(even) td { background: #f2f2f2; }
.cb-table td.cb-label { white-space: nowrap; padding-left: 6px; }
.cb-table td.cb-gap { width: 6px; }
button.cb-slot { width: 100%; min-width: 96px; text-align: center; white-space: nowrap; }
button.cb-slot.cb-empty { color: #707070; }
button.cb-slot.cb-conflict { background: #ffb4b4; color: #800000; font-weight: bold; }
button.cb-slot.cb-capturing { background: #0a246a; color: #fff; }
button.cb-slot:disabled { color: #808080; cursor: default; }
.m-controls .m-foot .cb-spacer { flex: 1; }
`;
let styled = false;

let current: { close: () => void } | null = null;

/** Is the Controls window open? */
export function controlsOpen(): boolean {
  return !!document.querySelector('.cb-shade');
}

export function closeControls() {
  current?.close();
}

/** Open the Controls window (on the given category); onClose runs when it closes. */
export function openControls(opts: { category?: Category; onClose?: () => void } = {}) {
  closeControls();
  if (!styled) {
    const s = el('style');
    s.textContent = CSS;
    document.head.append(s);
    styled = true;
  }
  let cat: Category = opts.category ?? 'play';
  let layout: PadLayout = padKind();
  let cap: { id: string; col: Column; slot: number } | null = null;
  let pendingMod = '';
  let swallowClick = false;

  const shade = el('div', 'm-shade cb-shade');
  const win = el('div', 'm-window m-controls');
  win.dataset.screen = 'controls';
  const bar = el('div', 'dialog-title', 'Controls');
  const x = el('button', 'small', 'x');
  x.addEventListener('click', () => close());
  bar.append(x);
  const body = el('div', 'm-body');
  const foot = el('div', 'm-foot');
  win.append(bar, body, foot);
  shade.append(win);

  const tabs = el('div', 'cb-tabs');
  const page = el('div', 'cb-page');
  const tools = el('div', 'cb-bar');
  const note = el('div', 'cb-note');
  const wrap = el('div', 'cb-wrap');
  const table = el('table', 'cb-table');
  wrap.append(table);
  page.append(tools, note, wrap);
  body.append(tabs, page);

  for (const c of CATEGORIES) {
    const b = el('button', 'cb-tab', c.label);
    b.dataset.cat = c.id;
    b.addEventListener('click', () => {
      if (cap) return;
      cat = c.id;
      setNote('');
      render();
    });
    tabs.append(b);
  }

  // pad layout: the set being edited (the connected pad's, or the forced one, by default)
  const layoutSel = el('select', 'cb-layout');
  for (const [v, t] of [
    ['standard', 'Standard (A bottom)'],
    ['nintendo', 'Nintendo-style (A right)'],
  ] as const) {
    const o = el('option', '', t);
    o.value = v;
    o.selected = v === layout;
    layoutSel.append(o);
  }
  layoutSel.addEventListener('change', () => {
    layout = layoutSel.value === 'nintendo' ? 'nintendo' : 'standard';
    render();
  });
  const layoutLbl = el('label', '', 'Gamepad layout: ');
  layoutLbl.append(layoutSel);
  const hint = el('span', 'cb-hint');
  tools.append(layoutLbl, hint);

  const reset = el('button', 'cb-reset');
  reset.addEventListener('click', () => {
    if (cap) return;
    resetCategory(cat, layout);
    setNote(`${catLabel()} controls are back to the defaults${cat === 'menu' ? '' : ` (keys and the ${layout === 'nintendo' ? 'Nintendo' : 'standard'} pad layout)`}.`);
    render();
  });
  const done = el('button', 'm-primary', 'Done');
  done.addEventListener('click', () => close());
  foot.append(reset, el('span', 'cb-spacer'), done);

  const catLabel = () => CATEGORIES.find((c) => c.id === cat)!.label;

  function setNote(text: string, ...extra: HTMLElement[]) {
    note.replaceChildren();
    if (text) note.append(el('span', '', text));
    note.append(...extra);
  }

  const valueAt = (id: string, col: Column, slot: number): string => (col === 'kbm' ? (keysOf(id)[slot] ?? '') : String(padOf(id, layout)[slot] ?? ''));
  const nameOf = (col: Column, v: string) => (!v ? '' : col === 'kbm' ? keyLabel(v) : padButtonName(Number(v), layout));

  function render() {
    tabs.querySelectorAll<HTMLButtonElement>('.cb-tab').forEach((b) => b.classList.toggle('active', b.dataset.cat === cat));
    reset.textContent = `Reset ${catLabel()} to defaults`;
    hint.textContent =
      cat === 'vehicle'
        ? 'Driving uses these instead of the Play keys. Options > Invert flight controls picks which plane key lifts the nose.'
        : cat === 'menu'
          ? 'Menus use the mouse and keyboard as usual; these are the gamepad buttons.'
          : cat === 'edit'
            ? 'Sticks fly and look; Start always opens the game menu.'
            : 'Sticks move and turn the camera; the right mouse button looks around (in first person a click captures the mouse, Esc lets it go).';
    const kc = conflicts(cat, 'kbm', layout);
    const pc = conflicts(cat, 'pad', layout);
    table.replaceChildren();
    const head = el('tr');
    head.append(el('th', '', 'Action'), el('th', '', 'Keyboard / mouse'), el('th', '', ''), el('th', '', 'Gamepad'), el('th', '', ''));
    const thead = el('thead');
    thead.append(head);
    const tbody = el('tbody');
    table.append(thead, tbody);
    for (const a of actionsIn(cat)) {
      const tr = el('tr');
      tr.dataset.action = a.id;
      tr.append(el('td', 'cb-label', a.label));
      for (const col of ['kbm', 'pad'] as Column[]) {
        const fixed = col === 'kbm' ? a.kbmFixed : a.padFixed;
        for (let slot = 0; slot < 2; slot++) {
          const td = el('td');
          const b = el('button', 'cb-slot');
          b.dataset.action = a.id;
          b.dataset.col = col;
          b.dataset.slot = String(slot);
          if (fixed) {
            b.disabled = true;
            b.textContent = slot === 0 ? (fixed === 'Start' ? padButtonName(9, layout) : fixed) : '';
            b.title = 'Fixed';
          } else {
            const v = valueAt(a.id, col, slot);
            const capturing = cap && cap.id === a.id && cap.col === col && cap.slot === slot;
            b.textContent = capturing ? (col === 'kbm' ? 'Press a key...' : 'Press a button...') : v ? nameOf(col, v) : '-';
            if (!v && !capturing) b.classList.add('cb-empty');
            if (capturing) b.classList.add('cb-capturing');
            if (v && (col === 'kbm' ? kc : pc).get(a.id)?.has(v)) {
              b.classList.add('cb-conflict');
              const others = usersOf(cat, col, v, a.id, layout).map((id) => actionDef(id)?.label ?? id);
              b.title = `Also used by: ${others.join(', ')}`;
            }
            b.addEventListener('click', () => startCapture(a.id, col, slot));
          }
          td.append(b);
          tr.append(td);
        }
      }
      tbody.append(tr);
    }
  }

  function startCapture(id: string, col: Column, slot: number) {
    if (cap) return;
    cap = { id, col, slot };
    pendingMod = '';
    const label = actionDef(id)?.label ?? id;
    setNote(
      col === 'kbm'
        ? `Press a key or mouse button for "${label}". Esc or Start cancels, Backspace / Delete clears.`
        : `Press a gamepad button for "${label}". Start or Esc cancels, Backspace / Delete clears.`,
    );
    beginCapture({ col, done: finish });
    render();
  }

  function finish(r: CaptureResult) {
    const c = cap;
    cap = null;
    pendingMod = '';
    if (!c) return;
    const label = actionDef(c.id)?.label ?? c.id;
    if (r === null) {
      setNote('Cancelled.');
      render();
      return;
    }
    if (r === 'clear') {
      if (c.col === 'kbm') setKey(c.id, c.slot, '');
      else setPad(c.id, c.slot, -1, layout);
      setNote(`Cleared a binding of "${label}".`);
      render();
      return;
    }
    const value = c.col === 'kbm' ? ('code' in r ? r.code : '') : 'btn' in r ? String(r.btn) : '';
    if (!value) {
      render();
      return;
    }
    const old = valueAt(c.id, c.col, c.slot);
    if (c.col === 'kbm') setKey(c.id, c.slot, value);
    else setPad(c.id, c.slot, Number(value), layout);
    const others = usersOf(cat, c.col, value, c.id, layout);
    if (others.length) {
      const swap = el('button', 'cb-swap', 'Swap');
      swap.title = old ? `Give ${others.map((o) => actionDef(o)?.label).join(', ')} ${nameOf(c.col, old)} instead` : 'Take it away from the other action';
      swap.addEventListener('click', () => {
        for (const o of others) {
          const list = c.col === 'kbm' ? keysOf(o) : padOf(o, layout).map(String);
          const i = list.indexOf(value);
          if (i < 0) continue;
          if (c.col === 'kbm') setKey(o, i, old);
          else setPad(o, i, old ? Number(old) : -1, layout);
        }
        setNote(old ? `Swapped: ${others.map((o) => actionDef(o)?.label).join(', ')} now ${others.length > 1 ? 'use' : 'uses'} ${nameOf(c.col, old)}.` : `Swapped: ${nameOf(c.col, value)} is now only "${label}".`);
        render();
      });
      const keep = el('button', 'cb-keep', 'Keep both');
      keep.addEventListener('click', () => setNote(''));
      setNote(`${nameOf(c.col, value)} is also used by ${others.map((o) => `"${actionDef(o)?.label ?? o}"`).join(', ')}.`, swap, keep);
    } else setNote(`"${label}" set to ${nameOf(c.col, value)}.`);
    render();
  }

  // ---- the keyboard and mouse while the window is open (capture phase: the game sees nothing)
  const onKeyDown = (e: KeyboardEvent) => {
    if (!shade.isConnected) return;
    const t = e.target as HTMLElement | null;
    if (!cap && t?.tagName === 'SELECT' && /^Arrow|^Enter$|^Space$/.test(e.code)) {
      e.stopImmediatePropagation();
      return; // let the drop-down work
    }
    e.stopImmediatePropagation();
    if (cap) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'Escape') return endCapture(null);
      if (e.code === 'Backspace' || e.code === 'Delete') return endCapture('clear');
      if (cap.col !== 'kbm') return;
      if (isModifierCode(e.code)) {
        pendingMod = e.code; // a lone modifier binds on release; with another key it is a modifier
        return;
      }
      endCapture({ code: codeFromEvent(e) });
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.code === 'Tab' || e.code === 'Space' || e.code === 'Enter') {
      /* keep the browser's own focus moving and button pressing */
    } else e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (cap?.col === 'kbm' && pendingMod && e.code === pendingMod) {
      e.preventDefault();
      endCapture({ code: e.code });
    }
  };
  // the button that was bound must not also press what is under the pointer: swallow the click
  // (left), context menu (right) or aux click (others) that follows it, for a moment
  let swallowUntil = 0;
  const onMouseDown = (e: MouseEvent) => {
    if (!cap || cap.col !== 'kbm') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    swallowClick = true;
    swallowUntil = performance.now() + 800;
    endCapture({ code: `Mouse${e.button}` });
  };
  const onClick = (e: MouseEvent) => {
    if (!swallowClick) return;
    swallowClick = false;
    if (performance.now() > swallowUntil) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // a click / aux click comes straight after the release (the right button's context menu may come later)
  const onMouseUp = (e: MouseEvent) => {
    if (swallowClick && e.button !== 2) setTimeout(() => (swallowClick = false), 0);
  };
  const onContext = (e: MouseEvent) => {
    if (cap || (swallowClick && performance.now() <= swallowUntil)) e.preventDefault();
    swallowClick = false;
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('auxclick', onClick, true);
  window.addEventListener('contextmenu', onContext, true);
  shade.addEventListener('mousedown', (e) => e.stopPropagation());

  function close() {
    if (!shade.isConnected) return;
    if (cap && activeCapture()) endCapture(null);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('auxclick', onClick, true);
    window.removeEventListener('contextmenu', onContext, true);
    shade.remove();
    current = null;
    opts.onClose?.();
  }
  current = { close };

  document.body.append(shade);
  render();
}
