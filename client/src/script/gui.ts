/**
 * What level scripts show on screen (DOM): ScreenGuis (Frame, TextLabel, TextButton, TextBox,
 * ImageLabel, ScrollingFrame, with UIListLayout / UICorner / UIPadding / UIStroke), BillboardGuis
 * over parts, Messages and Hints, ProximityPrompts, and the leaderboard (leaderstats).
 * Elements are made, changed and removed by the VMs' commands (script/host.ts); clicks and typing
 * go back to the VM as events.
 */
import * as THREE from 'three';

type Props = Record<string, unknown>;
interface GuiEl {
  id: number;
  cls: string;
  parent: number;
  props: Props;
  el: HTMLElement;
  /** The element children go in (a TextButton's text lives beside them). */
  box: HTMLElement;
  /** Billboards: the part they float over. */
  adornee?: number;
  vm: 'server' | 'client';
}

const GUI_CLASSES = new Set(['ScreenGui', 'BillboardGui', 'SurfaceGui', 'Frame', 'ScrollingFrame', 'TextLabel', 'TextButton', 'TextBox', 'ImageLabel', 'ImageButton', 'UIListLayout', 'UICorner', 'UIPadding', 'UIStroke']);
export const isGuiClass = (c: string) => GUI_CLASSES.has(c);

const FONTS: Record<string, string> = {
  Legacy: 'Arial, sans-serif',
  Arial: 'Arial, sans-serif',
  ArialBold: 'Arial, sans-serif',
  SourceSans: '"Trebuchet MS", Arial, sans-serif',
  SourceSansBold: '"Trebuchet MS", Arial, sans-serif',
  Cartoon: '"Comic Neue", "Comic Sans MS", cursive',
  Code: 'Consolas, "Courier New", monospace',
  Fantasy: 'Georgia, serif',
  Antique: 'Georgia, serif',
  Arcade: 'Consolas, "Courier New", monospace',
};

const rgba = (c: unknown, t: unknown = 0) => {
  const a = Array.isArray(c) ? c : [1, 1, 1];
  const alpha = 1 - Math.max(0, Math.min(1, Number(t) || 0));
  return `rgba(${Math.round(Number(a[0]) * 255)}, ${Math.round(Number(a[1]) * 255)}, ${Math.round(Number(a[2]) * 255)}, ${alpha})`;
};
const udim = (u: unknown, axis: 0 | 1) => {
  const a = Array.isArray(u) ? u : [0, 0, 0, 0];
  const s = Number(a[axis * 2]) || 0;
  const o = Number(a[axis * 2 + 1]) || 0;
  return `calc(${s * 100}% + ${o}px)`;
};

export interface GuiDeps {
  /** A part's world centre now (null: gone). */
  partPos(id: number): THREE.Vector3 | null;
  camera: THREE.Camera;
  canvas: HTMLCanvasElement;
  /** An element event for its VM: ['gui', id, what, ...]. */
  event(vm: 'server' | 'client', e: unknown[]): void;
  /** The local player's figure (prompt distances). */
  playerPos(): THREE.Vector3;
  /** A prompt was used: ['prompt', id, ...]. */
  prompt(id: number): void;
}

/** GUI elements one VM may have at once (more are left out, with a warning). */
const MAX_ELEMENTS = 3000;

export class ScriptGui {
  private els = new Map<number, GuiEl>();
  /** Children by parent id (finding them never scans every element). */
  private kids = new Map<number, Set<number>>();
  private counts = { server: 0, client: 0 };
  private warned = false;
  /** Told once when a VM reaches MAX_ELEMENTS. */
  onLimit: ((vm: 'server' | 'client') => void) | null = null;
  private layer: HTMLDivElement;
  private worldLayer: HTMLDivElement;
  private message: HTMLDivElement;
  private hint: HTMLDivElement;
  private board: HTMLDivElement;
  private promptEl: HTMLDivElement;
  private messages = new Map<number, { kind: string; text: string; vm: string }>();
  private prompts = new Map<number, { target: number; action: string; object: string; dist: number; enabled: boolean; key: string }>();
  private nearPrompt: number | null = null;
  private stats = new Map<number, { name: string; values: [string, number | string][] }>();
  private keyHandler = (e: KeyboardEvent) => {
    if (this.nearPrompt === null || e.repeat) return;
    const p = this.prompts.get(this.nearPrompt);
    if (!p) return;
    const want = 'Key' + p.key;
    if (e.code === want || (p.key.length === 1 && e.key.toUpperCase() === p.key)) {
      if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
      this.d.prompt(this.nearPrompt);
    }
  };

  constructor(private d: GuiDeps) {
    this.layer = document.createElement('div');
    this.layer.id = 'script-gui';
    this.worldLayer = document.createElement('div');
    this.worldLayer.id = 'script-gui-world';
    this.message = document.createElement('div');
    this.message.className = 'script-message';
    this.hint = document.createElement('div');
    this.hint.className = 'script-hint';
    this.board = document.createElement('div');
    this.board.className = 'script-leaderboard';
    this.promptEl = document.createElement('div');
    this.promptEl.className = 'script-prompt';
    this.promptEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (this.nearPrompt !== null) this.d.prompt(this.nearPrompt);
    });
    for (const e of [this.worldLayer, this.layer, this.message, this.hint, this.board, this.promptEl]) {
      e.style.display = e === this.layer || e === this.worldLayer ? '' : 'none';
      document.body.append(e);
    }
    window.addEventListener('keydown', this.keyHandler);
  }

  dispose() {
    window.removeEventListener('keydown', this.keyHandler);
    for (const e of [this.worldLayer, this.layer, this.message, this.hint, this.board, this.promptEl]) e.remove();
    this.els.clear();
  }

  // ---------------------------------------------------------------- GUI objects
  create(vm: 'server' | 'client', id: number, cls: string, parent: number, props: Props) {
    if (this.els.has(id)) this.remove(id);
    if (this.counts[vm] >= MAX_ELEMENTS) {
      if (!this.warned) {
        this.warned = true;
        this.onLimit?.(vm);
      }
      return;
    }
    this.counts[vm]++;
    const tag = cls === 'TextButton' || cls === 'ImageButton' ? 'button' : cls === 'TextBox' ? 'input' : 'div';
    const el = document.createElement(tag);
    el.className = 'sg sg-' + cls;
    const g: GuiEl = { id, cls, parent, props: { ...props }, el, box: el, vm };
    this.els.set(id, g);
    this.kidsOf(parent).add(id);
    if (cls === 'TextButton' || cls === 'ImageButton') {
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      el.addEventListener('mousedown', (e) => e.stopPropagation());
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.d.event(vm, ['gui', id, 'MouseButton1Click']);
        this.d.event(vm, ['gui', id, 'Activated']);
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.d.event(vm, ['gui', id, 'MouseButton2Click']);
      });
    }
    if (cls === 'TextBox') {
      const inp = el as HTMLInputElement;
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') inp.blur();
      });
      inp.addEventListener('keyup', (e) => e.stopPropagation());
      inp.addEventListener('input', () => this.d.event(vm, ['gui', id, 'text', inp.value]));
      inp.addEventListener('focus', () => {
        if (g.props.ClearTextOnFocus !== false) inp.value = '';
        this.d.event(vm, ['gui', id, 'Focused']);
      });
      inp.addEventListener('blur', () => this.d.event(vm, ['gui', id, 'FocusLost', true]));
      inp.addEventListener('mousedown', (e) => e.stopPropagation());
    }
    el.addEventListener('mouseenter', () => this.d.event(vm, ['gui', id, 'MouseEnter']));
    el.addEventListener('mouseleave', () => this.d.event(vm, ['gui', id, 'MouseLeave']));
    this.attach(g);
    this.style(g);
    // children that arrived first (out of order) find their parent now
    for (const k of this.kids.get(id) ?? []) {
      const c = this.els.get(k);
      if (c && c.el.parentElement !== g.box) this.attach(c);
    }
  }

  private kidsOf(parent: number): Set<number> {
    let s = this.kids.get(parent);
    if (!s) this.kids.set(parent, (s = new Set()));
    return s;
  }

  private attach(g: GuiEl) {
    const p = this.els.get(g.parent);
    if (g.cls === 'UIListLayout' || g.cls === 'UICorner' || g.cls === 'UIPadding' || g.cls === 'UIStroke') {
      // modifiers: styled onto the parent
      if (p) this.style(p);
      return;
    }
    if (p) {
      p.box.append(g.el);
      return;
    }
    if (g.cls === 'BillboardGui' || g.cls === 'SurfaceGui') {
      g.adornee = Number((g.props.Adornee as { i?: number } | null)?.i ?? g.parent) || g.parent;
      this.worldLayer.append(g.el);
      return;
    }
    // a ScreenGui (its parent, the PlayerGui, is not drawn) or an orphan element
    this.layer.append(g.el);
  }

  set(id: number, key: string, v: unknown) {
    const g = this.els.get(id);
    if (!g) return;
    if (key === 'Parent') {
      this.kids.get(g.parent)?.delete(id);
      g.parent = typeof v === 'number' ? v : 0;
      this.kidsOf(g.parent).add(id);
      g.el.remove();
      this.attach(g);
      return;
    }
    g.props[key] = v;
    if (key === 'Adornee') g.adornee = Number((v as { i?: number } | null)?.i ?? g.parent) || g.parent;
    if (g.cls === 'UIListLayout' || g.cls === 'UICorner' || g.cls === 'UIPadding' || g.cls === 'UIStroke') {
      const p = this.els.get(g.parent);
      if (p) this.style(p);
      return;
    }
    this.style(g);
  }

  remove(id: number) {
    const g = this.els.get(id);
    if (!g) return;
    this.els.delete(id);
    this.counts[g.vm]--;
    this.kids.get(g.parent)?.delete(id);
    g.el.remove();
    for (const k of [...(this.kids.get(id) ?? [])]) this.remove(k);
    this.kids.delete(id);
    const p = this.els.get(g.parent);
    if (p) this.style(p);
  }

  /** Every element a VM made goes (its VM stopped). */
  clearVm(vm: 'server' | 'client') {
    for (const g of [...this.els.values()]) if (g.vm === vm) this.remove(g.id);
    for (const [id, m] of [...this.messages]) if (m.vm === vm) this.messages.delete(id);
    this.showMessages();
  }

  has(id: number) {
    return this.els.has(id);
  }

  private modifiers(g: GuiEl) {
    const out: Record<string, GuiEl> = {};
    for (const k of this.kids.get(g.id) ?? []) {
      const c = this.els.get(k);
      if (c && (c.cls === 'UIListLayout' || c.cls === 'UICorner' || c.cls === 'UIPadding' || c.cls === 'UIStroke')) out[c.cls] = c;
    }
    return out;
  }

  private style(g: GuiEl) {
    const p = g.props;
    const s = g.el.style;
    const cls = g.cls;
    if (cls === 'ScreenGui') {
      s.position = 'absolute';
      s.inset = '0';
      s.display = p.Enabled === false ? 'none' : '';
      s.zIndex = String(10 + (Number(p.DisplayOrder) || 0));
      return;
    }
    if (cls === 'BillboardGui' || cls === 'SurfaceGui') {
      s.position = 'absolute';
      s.width = udim(p.Size, 0).replace(/calc\(0% \+ (.*)\)/, '$1');
      s.height = udim(p.Size, 1).replace(/calc\(0% \+ (.*)\)/, '$1');
      s.display = p.Enabled === false ? 'none' : '';
      s.transform = 'translate(-50%, -50%)';
      return;
    }
    const parent = this.els.get(g.parent);
    const listed = parent ? !!this.modifiers(parent).UIListLayout : false;
    s.position = listed ? 'relative' : 'absolute';
    if (!listed) {
      s.left = udim(p.Position, 0);
      s.top = udim(p.Position, 1);
    }
    s.width = udim(p.Size, 0);
    s.height = udim(p.Size, 1);
    const ap = Array.isArray(p.AnchorPoint) ? (p.AnchorPoint as number[]) : [0, 0];
    const rot = Number(p.Rotation) || 0;
    s.transform = `${listed ? '' : `translate(${-ap[0] * 100}%, ${-ap[1] * 100}%)`} ${rot ? `rotate(${rot}deg)` : ''}`.trim();
    s.display = p.Visible === false ? 'none' : '';
    s.zIndex = String(Number(p.ZIndex) || 1);
    s.order = String(Number(p.LayoutOrder) || 0);
    s.background = rgba(p.BackgroundColor3, p.BackgroundTransparency);
    const bw = Number(p.BorderSizePixel ?? 1);
    s.border = bw > 0 && Number(p.BackgroundTransparency ?? 0) < 1 ? `${bw}px solid ${rgba(p.BorderColor3)}` : 'none';
    s.boxSizing = 'border-box';
    s.overflow = p.ClipsDescendants || cls === 'ScrollingFrame' ? (cls === 'ScrollingFrame' ? 'auto' : 'hidden') : 'visible';
    s.pointerEvents = cls === 'TextButton' || cls === 'ImageButton' || cls === 'TextBox' || cls === 'ScrollingFrame' ? 'auto' : 'none';
    const mods = this.modifiers(g);
    if (mods.UIListLayout) {
      const m = mods.UIListLayout.props;
      s.display = p.Visible === false ? 'none' : 'flex';
      s.flexDirection = m.FillDirection === 'Horizontal' ? 'row' : 'column';
      const pad = Array.isArray(m.Padding) ? (m.Padding as number[]) : [0, 0];
      s.gap = `${pad[1] || 0}px`;
      const ha = String(m.HorizontalAlignment ?? 'Left');
      const va = String(m.VerticalAlignment ?? 'Top');
      const main = m.FillDirection === 'Horizontal' ? ha : va;
      const cross = m.FillDirection === 'Horizontal' ? va : ha;
      const map: Record<string, string> = { Left: 'flex-start', Top: 'flex-start', Center: 'center', Right: 'flex-end', Bottom: 'flex-end' };
      s.justifyContent = map[main] ?? 'flex-start';
      s.alignItems = map[cross] ?? 'flex-start';
    }
    if (mods.UICorner) {
      const r = Array.isArray(mods.UICorner.props.CornerRadius) ? (mods.UICorner.props.CornerRadius as number[]) : [0, 8];
      s.borderRadius = r[0] ? `${r[0] * 100}%` : `${r[1]}px`;
    } else s.borderRadius = '';
    if (mods.UIPadding) {
      const u = (k: string) => {
        const a = Array.isArray(mods.UIPadding.props[k]) ? (mods.UIPadding.props[k] as number[]) : [0, 0];
        return `${a[1] || 0}px`;
      };
      s.padding = `${u('PaddingTop')} ${u('PaddingRight')} ${u('PaddingBottom')} ${u('PaddingLeft')}`;
    } else s.padding = '';
    if (mods.UIStroke) {
      const st = mods.UIStroke.props;
      s.outline = `${Number(st.Thickness ?? 1)}px solid ${rgba(st.Color, st.Transparency)}`;
    } else s.outline = '';
    if (cls === 'TextLabel' || cls === 'TextButton' || cls === 'TextBox') {
      s.color = rgba(p.TextColor3, p.TextTransparency);
      s.fontFamily = FONTS[String(p.Font)] ?? FONTS.Legacy;
      s.fontWeight = String(p.Font).endsWith('Bold') || p.Font === 'Arcade' ? 'bold' : 'normal';
      const scaled = p.TextScaled === true;
      s.fontSize = scaled ? '' : `${Number(p.TextSize) || 14}px`;
      s.whiteSpace = p.TextWrapped || scaled ? 'normal' : 'nowrap';
      s.textAlign = String(p.TextXAlignment ?? 'Center').toLowerCase();
      if (!mods.UIListLayout) {
        s.display = p.Visible === false ? 'none' : 'flex';
        s.alignItems = { Top: 'flex-start', Center: 'center', Bottom: 'flex-end' }[String(p.TextYAlignment ?? 'Center')] ?? 'center';
        s.justifyContent = { Left: 'flex-start', Center: 'center', Right: 'flex-end' }[String(p.TextXAlignment ?? 'Center')] ?? 'center';
      }
      const stroke = 1 - (Number(p.TextStrokeTransparency ?? 1) || 0);
      s.textShadow = stroke > 0 ? `0 0 2px ${rgba(p.TextStrokeColor3, 1 - stroke)}` : '';
      if (cls === 'TextBox') {
        const inp = g.el as HTMLInputElement;
        if (document.activeElement !== inp) inp.value = String(p.Text ?? '');
        inp.placeholder = String(p.PlaceholderText ?? '');
      } else {
        // the text in its own node, so child elements stay
        let t = g.el.querySelector(':scope > .sg-text') as HTMLSpanElement | null;
        if (!t) {
          t = document.createElement('span');
          t.className = 'sg-text';
          g.el.prepend(t);
        }
        t.textContent = String(p.Text ?? '');
        if (scaled) requestAnimationFrame(() => this.fitText(g));
      }
    }
    if (cls === 'ImageLabel' || cls === 'ImageButton') {
      // images are the game's own icons by name (no web images)
      s.backgroundImage = '';
    }
  }

  private fitText(g: GuiEl) {
    const el = g.el;
    const h = el.clientHeight;
    const w = el.clientWidth;
    if (!h || !w) return;
    let size = Math.max(6, Math.floor(h * 0.75));
    el.style.fontSize = `${size}px`;
    for (let i = 0; i < 12 && (el.scrollWidth > w + 1 || el.scrollHeight > h + 1) && size > 6; i++) {
      size = Math.floor(size * 0.85);
      el.style.fontSize = `${size}px`;
    }
  }

  // ---------------------------------------------------------------- messages, hints
  showText(vm: 'server' | 'client', id: number, kind: string, text: string | null) {
    if (text === null) this.messages.delete(id);
    else this.messages.set(id, { kind, text, vm });
    this.showMessages();
  }

  /** Is this id a Message or Hint shown now? */
  isText(id: number): boolean {
    return this.messages.has(id);
  }

  /** A Message or Hint's new text (false: no such message). */
  setText(id: number, text: string): boolean {
    const m = this.messages.get(id);
    if (!m) return false;
    m.text = text;
    this.showMessages();
    return true;
  }

  private showMessages() {
    const last = (k: string) => [...this.messages.values()].filter((m) => (k === 'Hint' ? m.kind === 'Hint' : m.kind !== 'Hint')).pop();
    const m = last('Message');
    const h = last('Hint');
    this.message.style.display = m && m.text ? '' : 'none';
    this.message.textContent = m?.text ?? '';
    this.hint.style.display = h && h.text ? '' : 'none';
    this.hint.textContent = h?.text ?? '';
  }

  // ---------------------------------------------------------------- prompts
  setPrompt(id: number, target: number, action: string, object: string, dist: number, enabled: boolean, key: string) {
    if (!target) this.prompts.delete(id);
    else this.prompts.set(id, { target, action, object, dist, enabled, key });
  }

  // ---------------------------------------------------------------- leaderboard
  setStats(userId: number, name: string, values: [string, number | string][]) {
    if (!values.length) this.stats.delete(userId);
    else this.stats.set(userId, { name, values });
    this.drawBoard();
  }

  private drawBoard() {
    const rows = [...this.stats.values()];
    if (!rows.length) {
      this.board.style.display = 'none';
      return;
    }
    const cols: string[] = [];
    for (const r of rows) for (const [k] of r.values) if (!cols.includes(k)) cols.push(k);
    const first = cols[0];
    rows.sort((a, b) => {
      const va = a.values.find((v) => v[0] === first)?.[1] ?? 0;
      const vb = b.values.find((v) => v[0] === first)?.[1] ?? 0;
      return typeof va === 'number' && typeof vb === 'number' ? vb - va : String(va).localeCompare(String(vb));
    });
    const t = document.createElement('table');
    const head = t.insertRow();
    for (const h of ['Player', ...cols]) {
      const th = document.createElement('th');
      th.textContent = h;
      head.append(th);
    }
    for (const r of rows) {
      const tr = t.insertRow();
      tr.insertCell().textContent = r.name;
      for (const c of cols) {
        const v = r.values.find((x) => x[0] === c)?.[1];
        tr.insertCell().textContent = typeof v === 'number' ? (Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1)) : String(v ?? '');
      }
    }
    this.board.replaceChildren(t);
    this.board.style.display = '';
  }

  // ---------------------------------------------------------------- per frame
  private readonly v = new THREE.Vector3();
  private readonly cv = new THREE.Vector3();
  /** Is a world point behind the camera? */
  private behind(p: THREE.Vector3): boolean {
    this.cv.copy(p).applyMatrix4(this.d.camera.matrixWorldInverse);
    return this.cv.z >= 0;
  }
  frame() {
    const cam = this.d.camera;
    // the leaderboard sits under the game's scoreboard window when that is open
    if (this.board.style.display !== 'none') {
      const sb = document.getElementById('scoreboard');
      const r = sb ? sb.getBoundingClientRect() : null;
      this.board.style.top = `${r && r.height > 0 && r.bottom > 0 ? Math.round(r.bottom + 6) : 34}px`;
    }
    const rect = this.d.canvas.getBoundingClientRect();
    // billboards over their parts
    for (const g of this.els.values()) {
      if (g.cls !== 'BillboardGui' && g.cls !== 'SurfaceGui') continue;
      const pos = this.d.partPos(g.adornee ?? g.parent);
      if (!pos || g.props.Enabled === false) {
        g.el.style.display = 'none';
        continue;
      }
      const off = Array.isArray(g.props.StudsOffset) ? (g.props.StudsOffset as number[]) : [0, 0, 0];
      this.v.set(pos.x + off[0], pos.y + off[1], pos.z + off[2]);
      const dist = this.v.distanceTo(cam.position);
      const behind = this.behind(this.v);
      this.v.project(cam);
      if (behind || this.v.z > 1 || dist > (Number(g.props.MaxDistance) || 100)) {
        g.el.style.display = 'none';
        continue;
      }
      g.el.style.display = '';
      g.el.style.left = `${rect.left + ((this.v.x + 1) / 2) * rect.width}px`;
      g.el.style.top = `${rect.top + ((1 - this.v.y) / 2) * rect.height}px`;
    }
    // the nearest prompt in reach
    const me = this.d.playerPos();
    let best: number | null = null;
    let bd = Infinity;
    for (const [id, p] of this.prompts) {
      if (!p.enabled) continue;
      const pos = this.d.partPos(p.target);
      if (!pos) continue;
      const dd = pos.distanceTo(me);
      if (dd <= p.dist && dd < bd) {
        best = id;
        bd = dd;
      }
    }
    this.nearPrompt = best;
    if (best === null) {
      this.promptEl.style.display = 'none';
      return;
    }
    const p = this.prompts.get(best)!;
    const pos = this.d.partPos(p.target)!;
    const behindP = this.behind(pos);
    this.v.copy(pos).project(cam);
    if (behindP || this.v.z > 1) {
      this.promptEl.style.display = 'none';
      return;
    }
    this.promptEl.style.display = '';
    this.promptEl.style.left = `${rect.left + ((this.v.x + 1) / 2) * rect.width}px`;
    this.promptEl.style.top = `${rect.top + ((1 - this.v.y) / 2) * rect.height}px`;
    const key = document.createElement('span');
    key.className = 'key';
    key.textContent = p.key.replace(/^Key/, '');
    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.textContent = p.object ? `${p.action}  ${p.object}` : p.action;
    this.promptEl.replaceChildren(key, txt);
  }
}
