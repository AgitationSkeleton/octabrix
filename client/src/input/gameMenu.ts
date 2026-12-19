/**
 * The game menu (Esc, Start on a controller, Menu on the touch bar): resume, players (with the
 * room owner's Kick / Keep Out), character setup, options, controls, play / edit, undo / redo, save and
 * quit to the title, so a controller or a phone can reach what the editor's menu bar offers.
 * Offline play is paused while it is open; online it never pauses (input/index.ts openGameMenu).
 */

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface GameMenuItem {
  label: string;
  run: () => void;
  /** Leave the menu open after running (e.g. undo). */
  stay?: boolean;
  /**
   * The window the item opens (a CSS selector), for items that stay: the menu steps aside while it is
   * up, so it never covers it, and comes back when it closes.
   */
  child?: string;
  id: string;
}

export class GameMenu {
  root: HTMLDivElement | null = null;
  onClose: (() => void) | null = null;

  get isOpen() {
    if (this.root && !this.root.isConnected) this.close(); // removed by another dialog
    return !!this.root;
  }

  open(title: string, items: GameMenuItem[]) {
    this.close();
    const d = el('div', 'dialog');
    d.id = 'game-menu';
    const t = el('div', 'dialog-title', title);
    const x = el('button', 'small', 'x');
    x.addEventListener('click', () => this.close());
    t.append(x);
    const list = el('div', 'gm-list');
    for (const it of items) {
      const b = el('button', 'gm-btn', it.label);
      b.dataset.item = it.id;
      if (it.id === 'resume') b.dataset.default = '1';
      b.addEventListener('click', () => {
        if (!it.stay) this.close();
        it.run();
        if (it.stay && it.child) this.stepAside(it.child);
      });
      list.append(b);
    }
    d.append(t, list);
    d.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.append(d);
    this.root = d;
  }

  /** Hide while the window sel is up (it may take a moment to appear), then show again. */
  stepAside(sel: string) {
    const root = this.root;
    if (!root) return;
    root.style.display = 'none';
    const t0 = performance.now();
    let seen = false;
    const tick = window.setInterval(() => {
      if (this.root !== root) return void window.clearInterval(tick);
      const up = !!document.querySelector(sel);
      seen ||= up;
      if (up || (!seen && performance.now() - t0 < 1500)) return;
      window.clearInterval(tick);
      root.style.display = '';
    }, 120);
  }

  close() {
    if (!this.root) return;
    this.root.remove();
    this.root = null;
    this.onClose?.();
  }
}
