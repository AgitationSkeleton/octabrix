/**
 * The editor's script windows: Explorer (the level's instance tree, docs/research/scripting.md),
 * Properties, the script editor and Output (with a command bar while playing).
 *
 * The tree is world.tree (world/scriptTree.ts). Bricks are the level's own; a brick the Configure
 * tool picked shows under the Workspace so it can be named, given children (a ClickDetector, a
 * script...) and grouped into a Model.
 */
import type { World } from '../world/world';
import type { Brick } from '../world/brick';
import { SERVICES, TREE_ID_BASE, nextTreeId, type ScriptNode, type WireValue } from '../world/scriptTree';
import { silkIcon, type SilkIcon } from '../ui/silk';
import type { OutputLine, ScriptHost } from './host';

export interface StudioDeps {
  world: World;
  host: ScriptHost;
  /** The level changed (autosave, title star). */
  touched(): void;
  status(msg: string): void;
  playing(): boolean;
  /** The brick picked last with the Configure tool (or null). */
  picked(): Brick | null;
  /** Bricks selected in the 3D view (Ctrl / Shift+click, box). */
  selectedBricks(): Brick[];
}

const SERVICE_ICON: Record<string, SilkIcon> = {
  Workspace: 'bricks',
  ReplicatedStorage: 'arrow_branch',
  ReplicatedFirst: 'arrow_branch',
  ServerScriptService: 'server',
  ServerStorage: 'database',
  StarterGui: 'monitor',
  StarterPack: 'box',
  StarterPlayerScripts: 'user',
  StarterCharacterScripts: 'user',
  Lighting: 'lightbulb',
  Teams: 'group',
  SoundService: 'sound',
};
const CLASS_ICON: Record<string, SilkIcon> = {
  Script: 'script',
  LocalScript: 'script_gear',
  ModuleScript: 'script_edit',
  Folder: 'folder',
  Model: 'package',
  Part: 'brick_add',
  IntValue: 'tag_blue',
  NumberValue: 'tag_blue',
  StringValue: 'tag_blue',
  BoolValue: 'tag_blue',
  RemoteEvent: 'transmit',
  RemoteFunction: 'transmit',
  BindableEvent: 'connect',
  BindableFunction: 'connect',
  ClickDetector: 'cursor',
  ProximityPrompt: 'keyboard',
  Tool: 'wrench',
  Sound: 'sound',
  ScreenGui: 'monitor',
  BillboardGui: 'monitor',
  Frame: 'picture',
  TextLabel: 'font',
  TextButton: 'font',
  TextBox: 'textfield',
  UIListLayout: 'table_gear',
  UICorner: 'table_gear',
  UIPadding: 'table_gear',
  UIStroke: 'table_gear',
  Configuration: 'cog',
  Message: 'page_white_text',
  Hint: 'page_white_text',
  Team: 'group',
};

/** What Insert offers, grouped. */
const INSERT: { group: string; classes: string[] }[] = [
  { group: 'Scripts', classes: ['Script', 'LocalScript', 'ModuleScript'] },
  { group: 'Grouping', classes: ['Model', 'Folder', 'Configuration'] },
  { group: 'Values', classes: ['IntValue', 'NumberValue', 'StringValue', 'BoolValue'] },
  { group: 'Events', classes: ['RemoteEvent', 'RemoteFunction', 'BindableEvent', 'BindableFunction'] },
  { group: 'Interaction', classes: ['ClickDetector', 'ProximityPrompt', 'Tool', 'Sound'] },
  { group: 'Screen', classes: ['ScreenGui', 'BillboardGui', 'Frame', 'TextLabel', 'TextButton', 'TextBox', 'UIListLayout', 'UICorner', 'UIPadding', 'UIStroke', 'Hint', 'Message'] },
  { group: 'Teams', classes: ['Team'] },
];

type PropType = 'string' | 'number' | 'bool' | 'color' | 'udim2' | 'vector3' | 'choice' | 'text';
interface PropDef {
  name: string;
  type: PropType;
  options?: string[];
  def?: WireValue;
}
const FONTS = ['Legacy', 'Arial', 'ArialBold', 'SourceSans', 'SourceSansBold', 'Cartoon', 'Code', 'Fantasy', 'Antique', 'Arcade'];
const GUI_OBJECT: PropDef[] = [
  { name: 'Position', type: 'udim2', def: [0, 0, 0, 0] },
  { name: 'Size', type: 'udim2', def: [0, 100, 0, 100] },
  { name: 'BackgroundColor3', type: 'color', def: [0.64, 0.64, 0.65] },
  { name: 'BackgroundTransparency', type: 'number', def: 0 },
  { name: 'Visible', type: 'bool', def: true },
  { name: 'ZIndex', type: 'number', def: 1 },
];
const TEXT: PropDef[] = [
  { name: 'Text', type: 'string', def: 'Label' },
  { name: 'TextColor3', type: 'color', def: [0.11, 0.16, 0.21] },
  { name: 'TextSize', type: 'number', def: 14 },
  { name: 'TextScaled', type: 'bool', def: false },
  { name: 'TextWrapped', type: 'bool', def: false },
  { name: 'Font', type: 'choice', options: FONTS, def: 'Legacy' },
];
const PROPS: Record<string, PropDef[]> = {
  Script: [{ name: 'Enabled', type: 'bool', def: true }],
  LocalScript: [{ name: 'Enabled', type: 'bool', def: true }],
  IntValue: [{ name: 'Value', type: 'number', def: 0 }],
  NumberValue: [{ name: 'Value', type: 'number', def: 0 }],
  StringValue: [{ name: 'Value', type: 'string', def: '' }],
  BoolValue: [{ name: 'Value', type: 'bool', def: false }],
  ClickDetector: [{ name: 'MaxActivationDistance', type: 'number', def: 32 }],
  ProximityPrompt: [
    { name: 'ActionText', type: 'string', def: 'Interact' },
    { name: 'ObjectText', type: 'string', def: '' },
    { name: 'MaxActivationDistance', type: 'number', def: 10 },
    { name: 'KeyboardKeyCode', type: 'choice', options: ['E', 'F', 'R', 'Q', 'G', 'T'], def: 'E' },
  ],
  Tool: [
    { name: 'Look', type: 'choice', options: ['', 'sword', 'cutlass', 'saber', 'double-saber', 'blaster', 'rocket', 'wrench', 'hammer', 'paint', 'build'], def: '' },
    { name: 'ToolTip', type: 'string', def: '' },
    { name: 'Enabled', type: 'bool', def: true },
    { name: 'AutoFire', type: 'number', def: 0 },
  ],
  Sound: [
    { name: 'SoundId', type: 'string', def: '' },
    { name: 'Volume', type: 'number', def: 0.5 },
    { name: 'Looped', type: 'bool', def: false },
    { name: 'Playing', type: 'bool', def: false },
    { name: 'PlaybackSpeed', type: 'number', def: 1 },
  ],
  ScreenGui: [
    { name: 'Enabled', type: 'bool', def: true },
    { name: 'ResetOnSpawn', type: 'bool', def: true },
    { name: 'DisplayOrder', type: 'number', def: 0 },
  ],
  BillboardGui: [
    { name: 'Size', type: 'udim2', def: [0, 200, 0, 50] },
    { name: 'StudsOffset', type: 'vector3', def: [0, 3, 0] },
    { name: 'AlwaysOnTop', type: 'bool', def: false },
    { name: 'MaxDistance', type: 'number', def: 100 },
  ],
  Frame: GUI_OBJECT,
  TextLabel: [...GUI_OBJECT, ...TEXT],
  TextButton: [...GUI_OBJECT, ...TEXT.map((p) => (p.name === 'Text' ? { ...p, def: 'Button' } : p))],
  TextBox: [...GUI_OBJECT, ...TEXT.map((p) => (p.name === 'Text' ? { ...p, def: '' } : p)), { name: 'PlaceholderText', type: 'string', def: '' }],
  UIListLayout: [{ name: 'FillDirection', type: 'choice', options: ['Vertical', 'Horizontal'], def: 'Vertical' }],
  UICorner: [],
  Hint: [{ name: 'Text', type: 'string', def: '' }],
  Message: [{ name: 'Text', type: 'string', def: '' }],
  Team: [],
};

const NEW_SOURCE: Record<string, string> = {
  Script: 'print("Hello world!")\n',
  LocalScript: '-- Runs on each player\'s own machine (their screen, keys, camera).\nlocal player = game.Players.LocalPlayer\n',
  ModuleScript: 'local module = {}\n\nreturn module\n',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function windowEl(cls: string, title: string, onClose: () => void): { root: HTMLDivElement; body: HTMLDivElement; titleText: HTMLSpanElement } {
  const root = el('div', `dialog studio-win ${cls}`);
  root.dataset.drag = '1';
  const bar = el('div', 'dialog-title');
  const titleText = el('span', '', title);
  const x = el('button', 'small', 'x');
  x.addEventListener('click', onClose);
  bar.append(titleText, x);
  const body = el('div', 'dialog-body');
  root.append(bar, body);
  // keys typed in these windows stay in them (the editor's shortcuts and the game's keys do not fire)
  for (const t of ['keydown', 'keyup'] as const) root.addEventListener(t, (e) => e.stopPropagation());
  root.addEventListener('mousedown', (e) => e.stopPropagation());
  root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  return { root, body, titleText };
}

export class ScriptStudio {
  private explorer: HTMLDivElement | null = null;
  private treeEl: HTMLDivElement | null = null;
  private propsEl: HTMLDivElement | null = null;
  private selected: number | string | null = null;
  /** More rows selected with Ctrl / Shift+click (with `selected`, the Explorer's selection). */
  private multi = new Set<number | string>();
  /** Bricks selected in the 3D view (their rows show selected too). */
  private brickSel = new Set<number>();
  private collapsed = new Set<string>();
  private editors = new Map<number, { root: HTMLDivElement; save(): void }>();
  private outputWin: { root: HTMLDivElement; list: HTMLDivElement } | null = null;

  constructor(private d: StudioDeps) {
    for (const s of ['ReplicatedFirst', 'Teams', 'SoundService', 'StarterCharacterScripts', 'Lighting']) this.collapsed.add(s);
    d.host.onOutput = (l) => this.appendOutput(l);
  }

  // ---------------------------------------------------------------- tree helpers
  private get tree(): ScriptNode[] {
    return this.d.world.tree;
  }
  private node(id: number | string | null): ScriptNode | undefined {
    return typeof id === 'number' ? this.tree.find((n) => n.id === id) : undefined;
  }
  private children(parent: number | string): ScriptNode[] {
    return this.tree.filter((n) => n.parent === parent);
  }
  private descendantsOf(id: number): Set<number> {
    const out = new Set<number>();
    const walk = (p: number) => {
      for (const n of this.tree) if (n.parent === p && !out.has(n.id)) {
        out.add(n.id);
        walk(n.id);
      }
    };
    walk(id);
    return out;
  }
  private changed() {
    this.d.touched();
    this.renderTree();
  }

  /** A path for messages: "Workspace.Tycoon.Dropper". */
  pathOf(id: number): string {
    const parts: string[] = [];
    let n = this.node(id);
    let guard = 0;
    while (n && guard++ < 100) {
      parts.unshift(n.name);
      if (typeof n.parent === 'string') {
        parts.unshift(n.parent);
        break;
      }
      n = this.node(n.parent) ?? (this.d.world.bricks.has(n.parent) ? { id: n.parent, cls: 'Part', name: `Part#${n.parent}`, parent: 'Workspace' } : undefined);
    }
    return parts.join('.');
  }

  /** Add a node under a parent (service name or node id); returns it. */
  insert(cls: string, parent: number | string, name?: string, props?: Record<string, WireValue>, source?: string): ScriptNode {
    const n: ScriptNode = { id: nextTreeId(this.tree), cls, name: name || cls, parent };
    const defs = PROPS[cls];
    if (defs || props) {
      n.props = {};
      for (const p of defs ?? []) if (p.def !== undefined) n.props[p.name] = p.def;
      Object.assign(n.props, props ?? {});
    }
    if (NEW_SOURCE[cls] !== undefined) n.source = source ?? NEW_SOURCE[cls];
    this.tree.push(n);
    this.changed();
    return n;
  }

  /** The tree node of a brick (made when first needed: the brick gets a name and a place in the tree). */
  refOf(b: Brick, name?: string): ScriptNode {
    let n = this.tree.find((x) => x.ref && x.id === b.id);
    if (!n) {
      n = { id: b.id, ref: true, cls: 'Part', name: name || (b.kind ? b.kind[0].toUpperCase() + b.kind.slice(1) : 'Part'), parent: 'Workspace' };
      this.tree.push(n);
      this.changed();
    }
    return n;
  }

  remove(id: number) {
    const gone = this.descendantsOf(id);
    gone.add(id);
    this.d.world.tree = this.tree.filter((n) => !gone.has(n.id));
    for (const g of gone) this.editors.get(g)?.root.remove();
    if (typeof this.selected === 'number' && gone.has(this.selected)) this.selected = null;
    this.changed();
  }

  /** Move a node under another parent (refused into its own subtree). */
  reparent(id: number, parent: number | string): boolean {
    if (parent === id || (typeof parent === 'number' && this.descendantsOf(id).has(parent))) return false;
    const n = this.node(id);
    if (!n) return false;
    // a brick under a node: the node must keep the tree ordered parents-first
    n.parent = parent;
    const i = this.tree.indexOf(n);
    this.tree.splice(i, 1);
    const sub = this.descendantsOf(id);
    const moved = this.tree.filter((x) => sub.has(x.id));
    this.d.world.tree = this.tree.filter((x) => !sub.has(x.id));
    this.tree.push(n, ...moved);
    this.changed();
    return true;
  }

  private duplicate(id: number) {
    const n = this.node(id);
    if (!n || n.ref) return;
    const map = new Map<number, number>();
    let next = nextTreeId(this.tree);
    const copy = (src: ScriptNode, parent: number | string) => {
      const c: ScriptNode = { ...JSON.parse(JSON.stringify(src)), id: next++, parent };
      map.set(src.id, c.id);
      this.tree.push(c);
      for (const ch of this.children(src.id).filter((x) => !x.ref)) copy(ch, c.id);
    };
    copy(n, n.parent);
    this.changed();
  }

  // ---------------------------------------------------------------- Explorer
  openExplorer() {
    if (this.explorer) {
      this.explorer.remove();
      this.explorer = null;
      return;
    }
    const { root, body } = windowEl('studio-explorer', 'Explorer', () => {
      root.remove();
      this.explorer = null;
    });
    const bar = el('div', 'studio-bar');
    const insert = el('select');
    insert.append(new Option('Insert...', ''));
    for (const g of INSERT) {
      const og = document.createElement('optgroup');
      og.label = g.group;
      for (const c of g.classes) og.append(new Option(c, c));
      insert.append(og);
    }
    insert.addEventListener('change', () => {
      const cls = insert.value;
      insert.value = '';
      if (cls) this.insertHere(cls);
    });
    const btn = (label: string, icon: SilkIcon, fn: () => void, title = '') => {
      const b = el('button', 'small');
      b.append(silkIcon(icon), document.createTextNode(label));
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    bar.append(
      insert,
      btn('Edit', 'script_edit', () => this.editSelected(), 'Open the selected script'),
      btn('Rename', 'textfield', () => this.renameSelected()),
      btn('Copy', 'page_copy', () => typeof this.selected === 'number' && this.duplicate(this.selected), 'Duplicate'),
      btn('Delete', 'cross', () => this.deleteSelected()),
      btn('Group', 'package', () => this.groupSelection(), 'Put the selected objects (and bricks selected in the view) into a new Model'),
    );
    this.treeEl = el('div', 'studio-tree');
    this.propsEl = el('div', 'studio-props');
    body.append(bar, this.treeEl, el('div', 'studio-sub', 'Properties'), this.propsEl);
    document.body.append(root);
    this.explorer = root;
    this.renderTree();
  }

  /** The view's selection changed: its bricks' rows show selected. */
  bricksSelected(ids: number[]) {
    this.brickSel = new Set(ids);
    if (this.explorer) this.renderTree();
  }

  /** Every selected node (Explorer rows and the view's named bricks). */
  private selectedNodes(): ScriptNode[] {
    const keys = new Set<number | string>([...this.multi, ...(this.selected !== null ? [this.selected] : [])]);
    const out: ScriptNode[] = [];
    for (const k of keys) {
      const n = this.node(k);
      if (n) out.push(n);
    }
    return out;
  }

  /** A new Model holding the selected objects and the view's selected bricks. */
  groupSelection() {
    const nodes = this.selectedNodes();
    for (const b of this.d.selectedBricks()) {
      const n = this.refOf(b);
      if (!nodes.includes(n)) nodes.push(n);
    }
    if (!nodes.length) return this.d.status('Select bricks (Ctrl+click or drag a box in the view) or objects here first.');
    const parents = new Set(nodes.map((n) => n.parent));
    const parent = parents.size === 1 ? [...parents][0] : 'Workspace';
    const name = prompt('Name of the new Model:', 'Model');
    if (name === null) return;
    const model = this.insert('Model', parent, name.trim().slice(0, 100) || 'Model');
    let moved = 0;
    for (const n of nodes) if (n.id !== model.id && this.reparent(n.id, model.id)) moved++;
    this.selected = model.id;
    this.multi.clear();
    this.collapsed.delete(String(model.id));
    this.changed();
    this.d.status(`Grouped ${moved} into ${model.name}.`);
  }

  /** The Configure tool picked a brick: show it in the Explorer. */
  brickPicked(b: Brick) {
    if (!this.explorer) return;
    this.selected = this.tree.some((n) => n.ref && n.id === b.id) ? b.id : `brick:${b.id}`;
    this.renderTree();
  }

  private insertHere(cls: string) {
    let parent: number | string = 'Workspace';
    if (typeof this.selected === 'number') parent = this.selected;
    else if (typeof this.selected === 'string' && this.selected.startsWith('svc:')) parent = this.selected.slice(4);
    else if (typeof this.selected === 'string' && this.selected.startsWith('brick:')) {
      const b = this.d.world.bricks.get(Number(this.selected.slice(6)));
      if (b) parent = this.refOf(b).id;
    }
    // where things usually go
    if (parent === 'Workspace' && (cls === 'Script' || cls === 'ModuleScript')) parent = cls === 'Script' ? 'ServerScriptService' : 'ReplicatedStorage';
    if (parent === 'Workspace' && cls === 'LocalScript') parent = 'StarterPlayerScripts';
    if (parent === 'Workspace' && (cls === 'RemoteEvent' || cls === 'RemoteFunction')) parent = 'ReplicatedStorage';
    if (parent === 'Workspace' && cls === 'ScreenGui') parent = 'StarterGui';
    if (parent === 'Workspace' && cls === 'Tool') parent = 'StarterPack';
    if (parent === 'Workspace' && cls === 'Team') parent = 'Teams';
    const n = this.insert(cls, parent);
    this.selected = n.id;
    this.renderTree();
    if (NEW_SOURCE[cls] !== undefined) this.openEditor(n.id);
  }

  private editSelected() {
    const n = this.node(this.selected);
    if (n && n.source !== undefined) this.openEditor(n.id);
    else this.d.status('Select a script to edit.');
  }

  private renameSelected() {
    let n = this.node(this.selected);
    if (!n && typeof this.selected === 'string' && this.selected.startsWith('brick:')) {
      const b = this.d.world.bricks.get(Number(this.selected.slice(6)));
      if (b) n = this.refOf(b);
    }
    if (!n) return;
    const name = prompt('Name:', n.name);
    if (name === null) return;
    const clean = name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100);
    if (!clean) return;
    n.name = clean;
    this.selected = n.id;
    this.changed();
  }

  private deleteSelected() {
    const nodes = this.selectedNodes();
    if (!nodes.length) return;
    const what = nodes.length > 1 ? `${nodes.length} objects and what is in them (named bricks only lose their names)` : nodes[0].ref ? `the name of brick #${nodes[0].id} (the brick stays)` : `${nodes[0].name} and what is in it`;
    if (!confirm(`Remove ${what}?`)) return;
    for (const n of nodes) if (this.node(n.id)) this.remove(n.id);
    this.multi.clear();
  }

  private renderTree() {
    const t = this.treeEl;
    if (!t) return;
    const scroll = t.scrollTop;
    t.replaceChildren();
    const row = (depth: number, key: number | string, label: string, icon: SilkIcon, cls: string, hasKids: boolean, collapseKey: string) => {
      const r = el('div', 'studio-row');
      r.style.paddingLeft = `${4 + depth * 14}px`;
      if (this.selected === key || this.multi.has(key) || (typeof key === 'number' && this.brickSel.has(key))) r.classList.add('sel');
      const tw = el('span', 'tw', hasKids ? (this.collapsed.has(collapseKey) ? '+' : '-') : '');
      tw.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.collapsed.has(collapseKey)) this.collapsed.delete(collapseKey);
        else this.collapsed.add(collapseKey);
        this.renderTree();
      });
      r.append(tw, silkIcon(icon), el('span', 'nm', label));
      if (cls) r.append(el('span', 'cls', cls));
      r.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey) {
          // Ctrl: add or take away
          if (this.selected === key) this.selected = null;
          else if (this.multi.has(key)) this.multi.delete(key);
          else if (this.selected === null) this.selected = key;
          else this.multi.add(key);
        } else if (e.shiftKey && this.selected !== null) {
          if (key !== this.selected) this.multi.add(key);
        } else {
          this.multi.clear();
          this.selected = key;
        }
        this.renderTree();
      });
      r.addEventListener('dblclick', () => {
        const n = this.node(key);
        if (n && n.source !== undefined) this.openEditor(n.id);
      });
      // drag a node onto another (or a service) to move it there
      if (typeof key === 'number') {
        r.draggable = true;
        r.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/plain', String(key)));
      }
      r.addEventListener('dragover', (e) => e.preventDefault());
      r.addEventListener('drop', (e) => {
        e.preventDefault();
        const id = Number(e.dataTransfer?.getData('text/plain'));
        if (!id) return;
        const target = typeof key === 'string' && key.startsWith('svc:') ? key.slice(4) : key;
        if (typeof target === 'number' || SERVICES.includes(target as never)) {
          // a selected row dragged: every selected row goes
          const ids = this.selected === id || this.multi.has(id) ? this.selectedNodes().map((n) => n.id) : [id];
          let failed = 0;
          for (const x of ids) if (!this.reparent(x, target as number | string)) failed++;
          if (failed) this.d.status(failed === ids.length ? 'Cannot move it there.' : `${failed} could not move there.`);
        }
      });
      t.append(r);
    };
    const walk = (parent: number | string, depth: number) => {
      for (const n of this.children(parent)) {
        const kids = this.children(n.id);
        const brick = n.ref ? this.d.world.bricks.get(n.id) : null;
        const label = n.ref && !brick ? `${n.name} (missing brick)` : n.name;
        row(depth, n.id, label, CLASS_ICON[n.cls] ?? 'page_white', n.ref ? 'Part' : n.cls, kids.length > 0, String(n.id));
        if (kids.length && !this.collapsed.has(String(n.id))) walk(n.id, depth + 1);
      }
    };
    for (const s of SERVICES) {
      const kids = this.children(s);
      row(0, `svc:${s}`, s, SERVICE_ICON[s] ?? 'folder', '', kids.length > 0 || s === 'Workspace', s);
      if (this.collapsed.has(s)) continue;
      if (s === 'Workspace') {
        const named = this.tree.filter((n) => n.ref).length;
        const r = el('div', 'studio-row note');
        r.style.paddingLeft = '18px';
        r.textContent = `${this.d.world.bricks.size - named} more bricks (pick one with Configure to name it)`;
        t.append(r);
        if (typeof this.selected === 'string' && this.selected.startsWith('brick:')) {
          const b = this.d.world.bricks.get(Number(this.selected.slice(6)));
          if (b) row(1, this.selected, `Part #${b.id} (picked)`, 'brick_add', 'Part', false, '');
        }
      }
      walk(s, 1);
    }
    t.scrollTop = scroll;
    this.renderProps();
  }

  // ---------------------------------------------------------------- Properties
  private renderProps() {
    const p = this.propsEl;
    if (!p) return;
    p.replaceChildren();
    const n = this.node(this.selected);
    if (!n) {
      p.append(el('div', 'note', typeof this.selected === 'string' && this.selected.startsWith('brick:') ? 'A brick: Rename gives it a name scripts can find (workspace.Name); Insert adds things inside it.' : 'Select something to see its properties.'));
      return;
    }
    const grid = el('div', 'studio-grid');
    const add = (label: string, input: HTMLElement) => grid.append(el('label', '', label), input);
    const name = el('input');
    name.value = n.name;
    name.addEventListener('change', () => {
      n.name = name.value.trim().slice(0, 100) || n.name;
      this.changed();
    });
    add('Name', name);
    add('Class', el('span', 'ro', n.ref ? `Part (brick #${n.id})` : n.cls));
    for (const def of PROPS[n.cls] ?? []) add(def.name, this.propInput(n, def));
    if (n.source !== undefined) {
      const b = el('button', 'small', 'Edit script...');
      b.addEventListener('click', () => this.openEditor(n.id));
      add('Source', b);
    }
    p.append(grid);
  }

  private propInput(n: ScriptNode, def: PropDef): HTMLElement {
    const props = (n.props ??= {});
    const cur = props[def.name] ?? def.def ?? null;
    const set = (v: WireValue) => {
      props[def.name] = v;
      this.d.touched();
    };
    if (def.type === 'bool') {
      const c = el('input');
      c.type = 'checkbox';
      c.checked = cur === true;
      c.addEventListener('change', () => set(c.checked));
      return c;
    }
    if (def.type === 'choice') {
      const s = el('select');
      for (const o of def.options ?? []) s.append(new Option(o || '(none)', o));
      s.value = String(cur ?? '');
      s.addEventListener('change', () => set(s.value));
      return s;
    }
    if (def.type === 'color') {
      const c = el('input');
      c.type = 'color';
      const a = Array.isArray(cur) ? (cur as number[]) : [1, 1, 1];
      c.value = '#' + a.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
      c.addEventListener('change', () => set([1, 3, 5].map((i) => parseInt(c.value.slice(i, i + 2), 16) / 255)));
      return c;
    }
    if (def.type === 'udim2' || def.type === 'vector3') {
      const k = def.type === 'udim2' ? 4 : 3;
      const wrap = el('span', 'multi');
      const a = Array.isArray(cur) ? [...(cur as number[])] : new Array(k).fill(0);
      for (let i = 0; i < k; i++) {
        const inp = el('input');
        inp.type = 'number';
        inp.step = def.type === 'udim2' && i % 2 === 0 ? '0.05' : '1';
        inp.value = String(a[i] ?? 0);
        inp.title = def.type === 'udim2' ? ['X scale', 'X offset', 'Y scale', 'Y offset'][i] : ['X', 'Y', 'Z'][i];
        inp.addEventListener('change', () => {
          a[i] = Number(inp.value) || 0;
          set([...a]);
        });
        wrap.append(inp);
      }
      return wrap;
    }
    const inp = el('input');
    if (def.type === 'number') inp.type = 'number';
    inp.value = String(cur ?? '');
    inp.addEventListener('change', () => set(def.type === 'number' ? Number(inp.value) || 0 : inp.value));
    return inp;
  }

  // ---------------------------------------------------------------- the script editor
  openEditor(id: number) {
    const n = this.node(id);
    if (!n || n.source === undefined) return;
    const open = this.editors.get(id);
    if (open) {
      document.body.append(open.root);
      return;
    }
    let dirty = false;
    const { root, body, titleText } = windowEl('studio-editor', '', () => {
      save();
      root.remove();
      this.editors.delete(id);
    });
    const title = () => (titleText.textContent = `${n.cls}: ${this.pathOf(id)}${dirty ? ' *' : ''}`);
    title();
    const wrap = el('div', 'code-wrap');
    const gutter = el('div', 'code-gutter');
    const hl = el('pre', 'code-hl');
    const ta = el('textarea', 'code-ta');
    ta.spellcheck = false;
    ta.value = n.source;
    ta.wrap = 'off';
    wrap.append(gutter, hl, ta);
    const foot = el('div', 'studio-bar');
    const saveBtn = el('button', 'small', 'Save (Ctrl+S)');
    const runNote = el('span', 'note', this.d.playing() ? 'Changes run the next time play starts.' : 'Scripts run while playing (Play / Edit).');
    foot.append(saveBtn, runNote);
    body.append(wrap, foot);
    const refresh = () => {
      const lines = ta.value.split('\n').length;
      gutter.textContent = Array.from({ length: lines }, (_, i) => String(i + 1)).join('\n');
      hl.innerHTML = highlight(ta.value) + '\n';
      hl.scrollTop = ta.scrollTop;
      hl.scrollLeft = ta.scrollLeft;
      gutter.scrollTop = ta.scrollTop;
    };
    const save = () => {
      if (!dirty) return;
      n.source = ta.value;
      dirty = false;
      title();
      this.d.touched();
    };
    ta.addEventListener('input', () => {
      dirty = true;
      title();
      refresh();
    });
    ta.addEventListener('scroll', () => {
      hl.scrollTop = ta.scrollTop;
      hl.scrollLeft = ta.scrollLeft;
      gutter.scrollTop = ta.scrollTop;
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = ta.selectionStart;
        const en = ta.selectionEnd;
        if (s === en && !e.shiftKey) {
          ta.setRangeText('  ', s, en, 'end');
        } else {
          // indent / outdent the selected lines
          const v = ta.value;
          const ls = v.lastIndexOf('\n', s - 1) + 1;
          const block = v.slice(ls, en);
          const out = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
          ta.setRangeText(out, ls, en, 'select');
        }
        dirty = true;
        title();
        refresh();
      } else if (e.key === 'Enter') {
        // keep the indent (one more after a line that opens a block)
        e.preventDefault();
        const v = ta.value;
        const s = ta.selectionStart;
        const ls = v.lastIndexOf('\n', s - 1) + 1;
        const line = v.slice(ls, s);
        let ind = /^\s*/.exec(line)![0];
        if (/\b(then|do|else|function\s*[\w.:]*\s*\([^)]*\)|repeat)\s*$/.test(line) || /[{(]\s*$/.test(line)) ind += '  ';
        ta.setRangeText('\n' + ind, s, ta.selectionEnd, 'end');
        dirty = true;
        title();
        refresh();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    });
    saveBtn.addEventListener('click', save);
    document.body.append(root);
    refresh();
    ta.focus();
    this.editors.set(id, { root, save });
  }

  /** Redraw the Explorer (the tree changed elsewhere: an agent, a template). */
  refresh() {
    this.renderTree();
  }

  /** An open editor shows a script's new source (changed elsewhere). */
  reloadEditor(id: number) {
    const e = this.editors.get(id);
    if (!e) return;
    e.root.remove();
    this.editors.delete(id);
    this.openEditor(id);
  }

  /** Save every open editor (before play starts, or a level save). */
  saveAll() {
    for (const e of this.editors.values()) e.save();
  }

  // ---------------------------------------------------------------- Output
  openOutput() {
    if (this.outputWin) {
      this.outputWin.root.remove();
      this.outputWin = null;
      return;
    }
    const { root, body } = windowEl('studio-output', 'Output', () => {
      root.remove();
      this.outputWin = null;
    });
    const list = el('div', 'out-list');
    const bar = el('div', 'studio-bar');
    const cmd = el('input', 'out-cmd');
    cmd.placeholder = 'Lua command (while playing): print(workspace.Baseplate.Name)';
    const history: string[] = [];
    let hi = 0;
    cmd.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && cmd.value.trim()) {
        const code = cmd.value;
        history.push(code);
        hi = history.length;
        cmd.value = '';
        this.appendOutput({ n: 0, kind: 'info', text: '> ' + code, source: '', from: 'game', t: 0 });
        if (!this.d.host.active) this.appendOutput({ n: 0, kind: 'warn', text: 'Commands run while playing a level with scripts.', source: '', from: 'game', t: 0 });
        else this.d.host.runLua(code);
      } else if (e.key === 'ArrowUp' && hi > 0) {
        cmd.value = history[--hi];
      } else if (e.key === 'ArrowDown' && hi < history.length) {
        cmd.value = history[++hi] ?? '';
      }
    });
    const clear = el('button', 'small', 'Clear');
    clear.addEventListener('click', () => list.replaceChildren());
    bar.append(cmd, clear);
    body.append(list, bar);
    document.body.append(root);
    this.outputWin = { root, list };
    for (const l of this.d.host.output.slice(-300)) this.appendOutput(l);
  }

  private appendOutput(l: OutputLine) {
    const w = this.outputWin;
    if (!w) return;
    const row = el('div', `out-line out-${l.kind}`);
    const time = new Date().toLocaleTimeString();
    row.textContent = `${time}  ${l.source && !l.text.startsWith(l.source) ? l.source + ': ' : ''}${l.text}`;
    const atEnd = w.list.scrollTop + w.list.clientHeight >= w.list.scrollHeight - 4;
    w.list.append(row);
    while (w.list.childElementCount > 500) w.list.firstElementChild?.remove();
    if (atEnd) w.list.scrollTop = w.list.scrollHeight;
    // errors bring the Output up
    if (l.kind === 'error' && !w.root.isConnected) document.body.append(w.root);
  }

  /** Every node of a class under a service, for menus (Examples, agents). */
  isTreeId(id: number) {
    return id >= TREE_ID_BASE;
  }
}

// ---------------------------------------------------------------- highlighting
const KW = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while', 'continue']);
const BUILTIN = new Set(['game', 'workspace', 'script', 'Instance', 'Vector3', 'CFrame', 'Color3', 'BrickColor', 'UDim2', 'Enum', 'task', 'wait', 'print', 'warn', 'require', 'pairs', 'ipairs', 'math', 'string', 'table', 'typeof', 'tostring', 'tonumber', 'TweenInfo', 'Random']);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Lua source as HTML with spans for keywords, strings, comments, numbers and built-ins. */
export function highlight(src: string): string {
  const out: string[] = [];
  const re = /(--\[(=*)\[[\s\S]*?\]\2\]|--[^\n]*)|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?|\[(=*)\[[\s\S]*?\]\5\])|(\b\d+(?:\.\d+)?(?:[eE][-+]?\d+)?\b|\b0x[\da-fA-F]+\b)|([A-Za-z_]\w*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    out.push(esc(src.slice(last, m.index)));
    const t = m[0];
    if (m[1]) out.push(`<span class="c">${esc(t)}</span>`);
    else if (m[3]) out.push(`<span class="s">${esc(t)}</span>`);
    else if (m[6]) out.push(`<span class="n">${esc(t)}</span>`);
    else if (KW.has(t)) out.push(`<span class="k">${t}</span>`);
    else if (BUILTIN.has(t)) out.push(`<span class="b">${t}</span>`);
    else out.push(esc(t));
    last = m.index + t.length;
  }
  out.push(esc(src.slice(last)));
  return out.join('');
}
