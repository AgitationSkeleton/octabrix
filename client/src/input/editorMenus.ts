/**
 * Editor Menus (game menu > Editor Menus..., in the editor): everything the desktop menu bar offers,
 * as pages of buttons, for touch screens and controllers where the menu bar is hidden. Built from the
 * same definitions as the menu bar (main.ts menus), so nothing it has is missing here. A submenu's
 * items are listed under its name; ticked options show their tick and stay open to toggle again.
 */
import type { MenuItem } from '../ui/editorUI';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function openEditorMenus(menus: Record<string, MenuItem[]>, run: (action: string) => void) {
  document.getElementById('editor-menus')?.remove();
  const d = el('div', 'dialog');
  d.id = 'editor-menus';
  const title = el('div', 'dialog-title', 'Editor Menus');
  const x = el('button', 'small', 'x');
  const close = () => d.remove();
  x.addEventListener('click', close);
  title.append(x);
  const body = el('div', 'dialog-body em-body');

  const add = (items: MenuItem[], grid: HTMLElement, prefix: string) => {
    for (const it of items) {
      if (it.sep) continue;
      if (it.children) {
        add(it.children, grid, `${prefix}${it.label}: `);
        continue;
      }
      if (!it.action) continue;
      const action = it.action;
      const checked = it.check?.();
      const b = el('button', 'em-btn', `${checked ? '✓ ' : ''}${prefix}${it.label}`);
      b.type = 'button';
      if (checked) b.classList.add('on');
      b.dataset.action = action;
      b.addEventListener('click', () => {
        if (it.check) {
          // an option: toggle it here and show the new state
          run(action);
          window.setTimeout(draw, 0);
        } else {
          close(); // first, so a window the action opens is not under this page
          run(action);
        }
      });
      grid.append(b);
    }
  };
  const draw = () => {
    const top = body.scrollTop;
    body.innerHTML = '';
    for (const [name, items] of Object.entries(menus)) {
      const fs = el('fieldset', 'em-group');
      fs.append(el('legend', '', name));
      const grid = el('div', 'em-grid');
      add(items, grid, '');
      if (!grid.childElementCount) continue;
      fs.append(grid);
      body.append(fs);
    }
    body.scrollTop = top;
  };
  draw();
  d.append(title, body);
  d.addEventListener('mousedown', (e) => e.stopPropagation());
  d.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  });
  document.body.append(d);
}
