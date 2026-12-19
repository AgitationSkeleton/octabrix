/**
 * Gamepad focus navigation for the DOM menus: the title screen and its windows, message boxes,
 * the editor's dialogs, the character editor and the game menu. The D-pad (or left stick) moves
 * a highlight to the nearest control in that direction, A presses it, B goes back (the window's
 * Back / Cancel / Close / x button), and left / right change a focused slider or drop-down.
 */

/** Containers that take the gamepad when they are showing, most on top first. */
const MODAL_ROOTS = ['#game-menu', '.input-help', '.m-shade', '.dialog', '.char-editor'];

const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"]), .m-table tbody tr, .menu-item';

export function visible(e: Element | null): e is HTMLElement {
  if (!e || !(e instanceof HTMLElement)) return false;
  if (e.offsetParent === null && getComputedStyle(e).position !== 'fixed') return false;
  const r = e.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const s = getComputedStyle(e);
  return s.visibility !== 'hidden' && s.display !== 'none';
}

/** The element that menu navigation works inside right now, or null (the game has the pad). */
export function navRoot(): HTMLElement | null {
  for (const sel of MODAL_ROOTS) {
    const all = [...document.querySelectorAll(sel)].filter(visible);
    if (all.length) return all[all.length - 1] as HTMLElement;
  }
  if (document.body.classList.contains('title-screen')) {
    const t = document.getElementById('title-ui');
    if (t) return t;
  }
  return null;
}

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => {
    if ((e as HTMLButtonElement).disabled) return false;
    if (e instanceof HTMLInputElement && (e.type === 'hidden' || e.type === 'file')) return false;
    return visible(e);
  });
}

const centre = (e: Element) => {
  const r = e.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, r };
};

export type NavDir = 'up' | 'down' | 'left' | 'right';

export class MenuNav {
  current: HTMLElement | null = null;
  private root: HTMLElement | null = null;
  private win: Element | null = null;

  /** Forget the highlight (the mouse or touch took over). */
  clear() {
    this.current?.classList.remove('pad-focus');
    this.current = null;
  }

  /** Keep the highlight inside the active root; pick a first control when there is none. */
  sync(root: HTMLElement) {
    if (root !== this.root) {
      this.root = root;
      this.clear();
    }
    if (this.current && (!root.contains(this.current) || !visible(this.current))) this.clear();
    // a title window (Options, Build...) opened or closed: start again inside it
    const win = [...root.querySelectorAll('.m-window')].filter(visible).pop() ?? null;
    if (win !== this.win) {
      this.win = win;
      this.clear();
    }
    if (!this.current) {
      const list = focusables(root);
      // start inside the open title window, not on the corner buttons
      const inWin = win ? list.filter((e) => win.contains(e)) : [];
      const pool = inWin.length ? inWin : list;
      const notClose = pool.filter((e) => !/^(x|×)$/i.test((e.textContent ?? '').trim()));
      const pref = pool.find((e) => e.matches('.ok, .title-btn, .m-primary, [data-default]')) ?? notClose[0] ?? pool[0];
      if (pref) this.set(pref);
    }
  }

  private set(e: HTMLElement) {
    this.current?.classList.remove('pad-focus');
    this.current = e;
    e.classList.add('pad-focus');
    try {
      e.focus({ preventScroll: true });
    } catch {
      /* not focusable: the class is the highlight */
    }
    e.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  move(dir: NavDir) {
    const root = this.root;
    if (!root) return;
    const cur = this.current;
    // sliders and drop-downs take left / right
    if (cur && (dir === 'left' || dir === 'right')) {
      const d = dir === 'right' ? 1 : -1;
      if (cur instanceof HTMLInputElement && cur.type === 'range') {
        const step = Number(cur.step) || 1;
        const v = Math.min(Number(cur.max), Math.max(Number(cur.min), Number(cur.value) + d * step));
        cur.value = String(v);
        cur.dispatchEvent(new Event('input', { bubbles: true }));
        cur.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      if (cur instanceof HTMLSelectElement) {
        const i = Math.min(cur.options.length - 1, Math.max(0, cur.selectedIndex + d));
        if (i !== cur.selectedIndex) {
          cur.selectedIndex = i;
          cur.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
    }
    const list = focusables(root);
    if (!cur) {
      if (list[0]) this.set(list[0]);
      return;
    }
    const a = centre(cur);
    const v = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
    // stay inside the current title window while it has something that way
    const win = cur.closest('.m-window');
    const ahead = (e: HTMLElement) => {
      const b = centre(e);
      return (b.x - a.x) * v[0] + (b.y - a.y) * v[1] > 2;
    };
    const inWin = win ? list.filter((e) => e !== cur && win.contains(e) && ahead(e)) : [];
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const e of inWin.length ? inWin : list) {
      if (e === cur) continue;
      const b = centre(e);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const along = dx * v[0] + dy * v[1];
      if (along <= 2) continue;
      const across = Math.abs(dx * v[1] - dy * v[0]);
      // overlapping in the cross axis counts as straight ahead
      const overlap = v[0] !== 0 ? Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) : Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const score = along + (overlap > 0 ? 0 : across * 2.5);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    if (best) this.set(best);
  }

  /** A: press the highlighted control. */
  activate() {
    const e = this.current;
    if (!e) return;
    if (e instanceof HTMLInputElement && (e.type === 'text' || e.type === 'number')) {
      e.focus();
      return;
    }
    if (e.classList.contains('menu-item')) {
      // editor drop-down rows act on mouseup
      e.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return;
    }
    e.click();
  }

  /** B: the window's way back. Returns false if there was nothing to go back to. */
  back(): boolean {
    const root = this.root;
    if (!root) return false;
    const btns = focusables(root).filter((e) => e.tagName === 'BUTTON');
    const named = (re: RegExp) => btns.find((b) => re.test((b.textContent ?? '').trim()));
    const b = named(/^(back|cancel|close|resume|done)$/i) ?? root.querySelector<HTMLElement>('.dialog-title button') ?? named(/^(x|ok)$/i);
    if (b && visible(b)) {
      b.click();
      return true;
    }
    return false;
  }
}
