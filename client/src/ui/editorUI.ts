/**
 * Editor chrome: menu bar, tool bar, brick panel, status bar. Plain DOM, period styling in style.css.
 */
import { BrickType, MAX_MOTOR_SPEED, Surface, constrainSize } from '../world/brick';
import { PRESETS, PRESET_GROUPS, presetById } from '../world/presets';
import { presetIcon } from './presetIcons';
import { PaletteEntry } from '../world/palette';
import { BuildState } from '../edit/buildState';
import { LOCK_MODES, MOVE_MODES, STRETCH_MODES, SURFACE_OPTIONS, TOOL_ORDER, ToolId } from '../edit/tools';
import { SilkIcon, silkIcon } from './silk';
import { accessoryIcon } from '../character/iconRenderer';
import { weaponItems } from '../play/hotbar';

export type MenuAction =
  | 'reset-character'
  | 'new-empty'
  | 'new-test'
  | 'new'
  | 'save-slot'
  | 'save-as'
  | 'publish'
  | 'open'
  | 'save'
  | 'export-json'
  | 'undo'
  | 'redo'
  | 'help'
  | 'input-help'
  | 'controls'
  | 'about'
  | 'character'
  | 'level-rules'
  | 'room-rules'
  | 'host-source'
  | 'team'
  | 'play'
  | 'title'
  | `view:${string}`
  | `npc:${string}`
  | `ctf:${string}`
  | `script:${string}`;

export interface MenuItem {
  label: string;
  action?: MenuAction;
  check?: () => boolean;
  sep?: boolean;
  key?: string;
  /** Silk icon shown in the menu's left column (a check mark takes its place when checked). */
  icon?: SilkIcon;
  /** A submenu that opens to the right when the row is hovered. */
  children?: MenuItem[];
}

/** Silk icons beside the tool names on the editor's tool bar. */
export const TOOL_ICONS: Record<ToolId, SilkIcon> = {
  move: 'arrow_out',
  copy: 'page_copy',
  delete: 'brick_delete',
  place: 'brick_add',
  paint: 'paintbrush',
  stretch: 'shape_handles',
  surface: 'layers',
  lock: 'lock',
  configure: 'wrench',
};
const OPACITIES = [1, 0.75, 0.5, 0.25];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class EditorUI {
  private toolButtons = new Map<ToolId, HTMLButtonElement>();
  private toolbarEl!: HTMLDivElement;
  private weaponBar!: HTMLDivElement;
  /** Called when a weapon is picked on the tool bar's weapon set. */
  onWeapon: ((id: string) => void) | null = null;
  private statusLeft = el('span', 'left');
  private statusRight = el('span', 'right');
  private statusTimer = 0;
  private hint = '';
  private openMenu: HTMLElement | null = null;
  readonly fileInput: HTMLInputElement;

  constructor(
    private state: BuildState,
    private palette: () => PaletteEntry[],
    private menus: Record<string, MenuItem[]>,
    private onTool: (id: ToolId) => void,
    private onMenu: (a: MenuAction) => void,
  ) {
    document.body.append(this.buildMenuBar(), this.buildToolBar());
    const panel = this.buildPanel();
    document.body.append(panel);
    const status = el('div');
    status.id = 'statusbar';
    status.append(this.statusLeft, this.statusRight);
    document.body.append(status);

    this.fileInput = el('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.octb,.json';
    this.fileInput.style.display = 'none';
    document.body.append(this.fileInput);

    document.addEventListener('mousedown', (e) => {
      if (this.openMenu && !(e.target as HTMLElement).closest('#menubar')) this.closeMenu();
    });
    state.listen(() => this.syncPanel());
    this.syncPanel();
  }

  // ---------------------------------------------------------------- menu bar
  private buildMenuBar() {
    const bar = el('div');
    bar.id = 'menubar';
    for (const [name, items] of Object.entries(this.menus)) {
      const m = el('div', 'menu');
      const title = el('span', 'menu-title', name);
      const drop = el('div', 'menu-drop');
      title.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (this.openMenu === drop) this.closeMenu();
        else this.showMenu(drop, items);
      });
      title.addEventListener('mouseenter', () => {
        if (this.openMenu && this.openMenu !== drop) this.showMenu(drop, items);
      });
      m.append(title, drop);
      bar.append(m);
    }
    const brand = el('span', 'brand', 'Octabrix');
    bar.append(brand);
    return bar;
  }

  private showMenu(drop: HTMLElement, items: MenuItem[]) {
    this.closeMenu();
    drop.innerHTML = '';
    this.fillMenu(drop, items);
    drop.classList.add('open');
    this.openMenu = drop;
  }

  private fillMenu(drop: HTMLElement, items: MenuItem[]) {
    for (const it of items) {
      if (it.sep) {
        drop.append(el('hr'));
        continue;
      }
      const row = el('div', 'menu-item');
      const checked = !!it.check?.() || !!it.children?.some((c) => c.check?.());
      const check = el('span', 'check', checked ? '✓' : '');
      if (!checked && it.icon) check.append(silkIcon(it.icon));
      row.append(check, el('span', 'label', it.label), el('span', 'key', it.children ? '▸' : (it.key ?? '')));
      if (it.children) {
        row.classList.add('has-sub');
        const sub = el('div', 'menu-drop menu-sub');
        this.fillMenu(sub, it.children);
        row.append(sub);
      } else {
        row.addEventListener('mouseup', () => {
          this.closeMenu();
          if (it.action) this.onMenu(it.action);
        });
      }
      drop.append(row);
    }
  }

  private closeMenu() {
    this.openMenu?.classList.remove('open');
    this.openMenu = null;
  }

  // ---------------------------------------------------------------- tool bar
  private buildToolBar() {
    const bar = el('div');
    bar.id = 'toolbar';
    this.toolbarEl = bar;
    this.weaponBar = el('div', 'weapon-set');
    this.weaponBar.style.display = 'none';
    for (const t of TOOL_ORDER) {
      const b = el('button', 'tool');
      b.innerHTML = `<span class="k">${t.key}</span>`;
      b.append(silkIcon(TOOL_ICONS[t.id]), document.createTextNode(t.label));
      b.dataset.tool = t.id;
      b.title = t.hint;
      b.addEventListener('click', () => this.onTool(t.id));
      this.toolButtons.set(t.id, b);
      bar.append(b);
    }
    bar.append(this.weaponBar);
    return bar;
  }

  /** Show the building tools or the weapons on the tool bar (Tab swaps them). */
  setToolbarSet(set: 'build' | 'weapons', equipped: string | null, allowed?: (id: string) => boolean) {
    for (const b of this.toolButtons.values()) b.style.display = set === 'build' ? '' : 'none';
    this.weaponBar.style.display = set === 'weapons' ? '' : 'none';
    if (set !== 'weapons') return;
    this.weaponBar.replaceChildren(el('div', 'set-title', 'Weapons'));
    weaponItems()
      .filter((w) => !allowed || allowed(w.slot.slice(2)))
      .forEach((w, i) => {
        const id = w.slot.slice(2);
        const b = el('button', 'tool weapon' + (equipped === id ? ' active' : ''));
        const url = accessoryIcon(w.iconId, 32);
        b.innerHTML = `<span class="k"></span>`;
        b.querySelector('.k')!.textContent = this.toolKeyLabel ? this.toolKeyLabel(i) : String(i + 1);
        if (url) {
          const img = el('img');
          img.src = url;
          img.width = 24;
          img.height = 24;
          b.append(img);
        }
        b.append(document.createTextNode(' ' + w.label));
        b.addEventListener('click', () => this.onWeapon?.(id));
        this.weaponBar.append(b);
      });
    void this.toolbarEl;
  }

  /** Key labels on the tool bar (the Editor's tool bindings); index 0 = the first tool / weapon. */
  private toolKeyLabel: ((i: number) => string) | null = null;
  setToolKeys(label: (i: number) => string) {
    this.toolKeyLabel = label;
    TOOL_ORDER.forEach((t, i) => {
      const k = this.toolButtons.get(t.id)?.querySelector('.k');
      if (k) k.textContent = label(i);
    });
    this.weaponBar.querySelectorAll('.k').forEach((k, i) => (k.textContent = label(i)));
  }

  setTool(id: ToolId) {
    for (const [k, b] of this.toolButtons) b.classList.toggle('active', k === id);
    const t = TOOL_ORDER.find((x) => x.id === id)!;
    this.hint = `${t.label}: ${t.hint}`;
    if (!this.statusShowing) this.statusLeft.textContent = this.hint;
    document.body.dataset.tool = id; // style.css shows the matching panel groups
  }

  // ---------------------------------------------------------------- brick panel
  private buildPanel() {
    const p = el('div');
    p.id = 'panel';
    const s = this.state;

    const types = el('fieldset', 'type-group');
    types.append(el('legend', '', 'Brick'));
    const list = el('div', 'preset-list');
    for (const g of PRESET_GROUPS) {
      const items = PRESETS.filter((p) => p.group === g);
      if (!items.length) continue;
      list.append(el('div', 'preset-group', g));
      for (const p of items) {
        const b = el('button', 'preset' + (p.disabled ? ' disabled' : ''));
        b.dataset.preset = p.id;
        b.title = p.hint;
        b.disabled = !!p.disabled;
        const img = el('img');
        img.src = presetIcon(p, this.palette());
        img.width = 24;
        img.height = 24;
        b.append(img, el('span', '', p.label));
        b.addEventListener('click', () => this.pickPreset(p.id));
        list.append(b);
      }
    }
    types.append(list);

    const sizes = el('div', 'sizes');
    const mk = (label: string, key: 'sx' | 'sy' | 'sz', unit: string) => {
      const row = el('div', 'row');
      const minus = el('button', 'small', '-');
      const plus = el('button', 'small', '+');
      const val = el('span', 'val');
      val.dataset.key = key;
      const bump = (d: number) => {
        const v = { sx: s.sx, sy: s.sy, sz: s.sz };
        if (s.type === 'ball') v.sx += d * 2; // one diameter
        else if (s.type === 'wheel' && key !== 'sx') v.sz += d * 2; // diameter; width is sx
        else v[key] += d;
        const [sx, sy, sz] = constrainSize(s.type, v.sx, v.sy, v.sz);
        s.set({ sx, sy, sz });
      };
      minus.addEventListener('click', () => bump(-1));
      plus.addEventListener('click', () => bump(1));
      row.append(el('span', 'lbl', label), minus, val, plus, el('span', 'unit', unit));
      return row;
    };
    sizes.append(mk('Width', 'sx', 'studs'), mk('Length', 'sz', 'studs'), mk('Height', 'sy', 'plates'));
    types.append(sizes);

    const colors = el('fieldset', 'color-group');
    colors.append(el('legend', '', 'Colour'));
    const sw = el('div', 'swatches');
    this.palette().forEach((pe, i) => {
      const b = el('button', 'swatch');
      b.style.background = `rgb(${pe.rgb.join(',')})`;
      b.title = pe.name;
      b.dataset.color = String(i);
      b.addEventListener('click', () => s.set({ color: i }));
      sw.append(b);
    });
    colors.append(sw);
    const op = el('div', 'row');
    op.append(el('span', 'lbl', 'Opacity'));
    for (const o of OPACITIES) {
      const b = el('button', 'pick small-pick', `${Math.round(o * 100)}%`);
      b.dataset.opacity = String(o);
      b.addEventListener('click', () => s.set({ opacity: o }));
      op.append(b);
    }
    colors.append(op);

    const surf = el('fieldset', 'surface-group');
    surf.append(el('legend', '', 'Surface'));
    const surfRow = el('div', 'row wrap');
    for (const { s: sv, label } of SURFACE_OPTIONS) {
      const b = el('button', 'pick', label);
      b.dataset.surface = String(sv);
      b.addEventListener('click', () => s.set({ surface: sv }));
      surfRow.append(b);
    }
    surf.append(surfRow);
    // motor speed and direction (shown while Motor is chosen); painting a motor face stores them
    const motor = el('div', 'motor-speed');
    const speedRow = el('div', 'row');
    const minus = el('button', 'small', '-');
    const plus = el('button', 'small', '+');
    minus.dataset.motor = 'minus';
    plus.dataset.motor = 'plus';
    const val = el('span', 'motor-val');
    const bump = (d: number) => {
      const sign = s.motorSpeed < 0 ? -1 : 1;
      const mag = Math.max(0, Math.min(MAX_MOTOR_SPEED, Math.round((Math.abs(s.motorSpeed) + d) * 2) / 2));
      s.set({ motorSpeed: sign * mag });
    };
    minus.addEventListener('click', () => bump(-0.5));
    plus.addEventListener('click', () => bump(0.5));
    speedRow.append(el('span', 'lbl', 'Speed'), minus, val, plus, el('span', 'unit', 'rad/s'));
    const dirRow = el('div', 'row wrap');
    for (const [dir, label, tip] of [
      [1, 'Counter-clockwise','Turns the attached part counter-clockwise, seen looking at the motor face.'],
      [-1, 'Clockwise', 'Turns the attached part clockwise, seen looking at the motor face.'],
    ] as const) {
      const b = el('button', 'pick', label);
      b.dataset.motordir = String(dir);
      b.title = tip;
      b.addEventListener('click', () => s.set({ motorSpeed: dir * Math.abs(s.motorSpeed) }));
      dirRow.append(b);
    }
    motor.title = `Motor speed in radians per second (0 to ${MAX_MOTOR_SPEED}; 6.3 is one turn a second).`;
    motor.append(speedRow, dirRow);
    surf.append(motor);

    const lock = el('fieldset', 'lock-group');
    lock.append(el('legend', '', 'Lock tool'));
    const lockRow = el('div', 'row wrap');
    const lockTips = {
      lock: 'Locked bricks cannot be picked up or changed by players in play mode.',
      anchor: 'Loose (unanchored) bricks are moved by gravity and explosions.',
    };
    for (const { m, label } of LOCK_MODES) {
      const b = el('button', 'pick');
      b.append(silkIcon(m), document.createTextNode(label));
      b.title = lockTips[m] + ' (R switches)';
      b.dataset.lockmode = m;
      b.addEventListener('click', () => s.set({ lockMode: m }));
      lockRow.append(b);
    }
    lock.append(lockRow);

    // the Stretcher's and Mover's modes (R cycles them too)
    const modeGroup = <M extends string>(cls: string, title: string, modes: { m: M; label: string; tip: string }[], icons: SilkIcon[], key: 'stretchmode' | 'movemode', pick: (m: M) => void) => {
      const f = el('fieldset', cls);
      f.append(el('legend', '', title));
      const r = el('div', 'row wrap');
      modes.forEach(({ m, label, tip }, i) => {
        const b = el('button', 'pick');
        b.append(silkIcon(icons[i]), document.createTextNode(label));
        b.title = tip + ' (R switches)';
        b.dataset[key] = m;
        b.addEventListener('click', () => pick(m));
        r.append(b);
      });
      f.append(r);
      return f;
    };
    const stretch = modeGroup('stretch-group', 'Stretcher mode', STRETCH_MODES, ['shape_handles', 'arrow_inout'], 'stretchmode', (m) => s.set({ stretchMode: m }));
    const move = modeGroup('move-group', 'Mover mode', MOVE_MODES, ['arrow_out', 'arrow_inout'], 'movemode', (m) => s.set({ moveMode: m }));

    p.append(types, colors, surf, lock, stretch, move);
    return p;
  }

  /** Pick a Placer preset: plain types keep the current size and paint, specials take their defaults. */
  pickPreset(id: string) {
    const s = this.state;
    const p = presetById(id);
    if (p.disabled) return;
    if (p.template) s.set({ preset: p.id });
    else if (p.kind && p.type) {
      const [w, h, l] = p.size ?? [s.sx, s.sy, s.sz];
      const [sx, sy, sz] = constrainSize(p.type, w, h, l);
      s.set({ preset: p.id, type: p.type, sx, sy, sz, color: p.color ?? s.color, opacity: p.opacity ?? 1 });
    } else {
      const t = p.type as BrickType;
      const [sx, sy, sz] = constrainSize(t, s.sx, t === 'plate' ? 1 : s.sy === 1 ? 3 : s.sy, s.sz);
      s.set({ preset: p.id, type: t, sx, sy, sz });
    }
  }

  private syncPanel() {
    const s = this.state;
    const q = (sel: string) => document.querySelectorAll<HTMLElement>(sel);
    q('#panel [data-preset]').forEach((b) => b.classList.toggle('active', b.dataset.preset === s.preset));
    const panel = document.getElementById('panel');
    if (panel) panel.dataset.template = presetById(s.preset).template ? '1' : '0';
    q('#panel [data-color]').forEach((b) => b.classList.toggle('active', Number(b.dataset.color) === s.color));
    q('#panel [data-opacity]').forEach((b) => b.classList.toggle('active', Number(b.dataset.opacity) === s.opacity));
    q('#panel [data-lockmode]').forEach((b) => b.classList.toggle('active', b.dataset.lockmode === s.lockMode));
    q('#panel [data-stretchmode]').forEach((b) => b.classList.toggle('active', b.dataset.stretchmode === s.stretchMode));
    q('#panel [data-movemode]').forEach((b) => b.classList.toggle('active', b.dataset.movemode === s.moveMode));
    q('#panel [data-surface]').forEach((b) => b.classList.toggle('active', Number(b.dataset.surface) === s.surface));
    q('#panel .motor-speed').forEach((m) => (m.style.display = s.surface === Surface.Motor ? '' : 'none'));
    q('#panel .motor-val').forEach((v) => (v.textContent = Math.abs(s.motorSpeed).toFixed(1)));
    q('#panel [data-motordir]').forEach((b) => b.classList.toggle('active', Number(b.dataset.motordir) === (s.motorSpeed < 0 ? -1 : 1)));
    q('#panel .val').forEach((v) => {
      const k = v.dataset.key as 'sx' | 'sy' | 'sz';
      v.textContent = String(s[k]);
    });
  }

  // ---------------------------------------------------------------- status
  /** The resting text of the status bar (a short tip, or session info); a status() message shows over it for a while. */
  setHint(text: string) {
    if (text === this.hint) return;
    this.hint = text;
    if (!this.statusShowing) this.statusLeft.textContent = text;
  }

  private get statusShowing(): boolean {
    return this.statusTimer !== 0;
  }

  status(msg: string) {
    this.statusLeft.textContent = msg;
    clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => {
      this.statusTimer = 0;
      this.statusLeft.textContent = this.hint;
    }, 3000);
  }

  stats(text: string) {
    this.statusRight.textContent = text;
  }

  /** Modal-ish message box in the period style. */
  dialog(title: string, html: string) {
    document.querySelector('.dialog')?.remove();
    const d = el('div', 'dialog');
    const t = el('div', 'dialog-title', title);
    const close = el('button', 'small', 'x');
    close.addEventListener('click', () => d.remove());
    t.append(close);
    const body = el('div', 'dialog-body');
    body.innerHTML = html;
    const ok = el('button', 'ok', 'OK');
    ok.prepend(silkIcon('accept'));
    ok.addEventListener('click', () => d.remove());
    d.append(t, body, ok);
    document.body.append(d);
  }
}
