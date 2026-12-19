/**
 * Play-mode hotbar with two sets: the eight building tools, or the weapons. Tab swaps the set;
 * a number key picks the item in that position, and pressing it again puts the item away.
 * Icons come from the accessory icon renderer.
 */
import { AUTHOR_ONLY_TOOLS, TOOL_ORDER, ToolId } from '../edit/tools';
import { accessoryIcon } from '../character/iconRenderer';
import { ACCESSORIES } from '../character/registry';

/** A building tool id, or `w:<weapon accessory id>`, or nothing in hand. */
export type Slot = 'none' | ToolId | `w:${string}` | `s:${string}`;
export type HotbarSet = 'build' | 'weapons';

export interface HotbarItem {
  slot: Slot;
  label: string;
  iconId: string;
}

/** Weapons offered on the hotbar: every held tool that is not a building-tool model. */
export function weaponItems(): HotbarItem[] {
  return ACCESSORIES.filter((a) => a.slot === 'tool' && !a.buildTool).map((a) => ({ slot: `w:${a.id}` as Slot, label: a.name, iconId: a.id }));
}

export function buildItems(): HotbarItem[] {
  return TOOL_ORDER.filter((t) => !AUTHOR_ONLY_TOOLS.includes(t.id)).map((t) => ({ slot: t.id as Slot, label: t.label, iconId: `build-${t.id}` }));
}

/** Item id used by allow-lists: the building tool id, or the weapon accessory id. */
export const itemId = (slot: Slot) => (slot.startsWith('w:') ? slot.slice(2) : slot);

let allowFn: (id: string) => boolean = () => true;
/** Items picked up in play mode (item pickups): on the hotbar even if the rules leave them out. */
const granted = new Set<string>();
export function grantItem(id: string) {
  granted.add(id);
}
export function clearGranted() {
  granted.clear();
}
/** Already carrying this item: picked up earlier (until death), or in the level's explicit spawn set. */
export function carrying(id: string): boolean {
  return granted.has(id) || (loadout !== null && loadout.includes(id));
}
let loadout: string[] | null = null;
/** The level's / host's spawn items (null = everything allowed, no fixed set). */
export function setLoadout(items: string[] | null) {
  loadout = items ? [...items] : null;
}
export function grantedItems(): string[] {
  return [...granted];
}
/** Set the play-mode allow rule (level rules or the room host's override). */
export function setAllowed(fn: (id: string) => boolean) {
  allowFn = fn;
}

/** Tools only the host (or the level's author, playing alone) gets: guests in a lobby never do. */
const HOST_ONLY_TOOLS = new Set(['lock', 'configure']);
let guest = false;
/** A player who joined someone else's lobby is a guest: no Lock (or Configure) tool, whatever the rules say. */
export function setGuest(on: boolean) {
  guest = on;
}
export function isGuest(): boolean {
  return guest;
}

const ORDER_KEY = 'octabrix.hotbarOrder.v1';
function loadOrder(): Record<HotbarSet, string[]> {
  try {
    const o = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '{}');
    return { build: Array.isArray(o.build) ? o.build : [], weapons: Array.isArray(o.weapons) ? o.weapons : [] };
  } catch {
    return { build: [], weapons: [] };
  }
}
let order = loadOrder();

/** Apply the player's preferred order (items not in it keep their default order, at the end). */
function ordered(items: HotbarItem[], set: HotbarSet): HotbarItem[] {
  const pref = order[set];
  const rank = (it: HotbarItem) => {
    const k = pref.indexOf(it.slot);
    return k < 0 ? 1000 + items.indexOf(it) : k;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

/** Move `slot` to just before `before` (or to the end) in this set's order, and remember it. */
export function reorder(set: HotbarSet, slot: Slot, before: Slot | null) {
  const cur = ordered(set === 'build' ? buildItems() : weaponItems(), set).map((it) => it.slot as string);
  const from = cur.indexOf(slot);
  if (from < 0) return;
  cur.splice(from, 1);
  const to = before ? cur.indexOf(before) : cur.length;
  cur.splice(to < 0 ? cur.length : to, 0, slot);
  order = { ...order, [set]: cur };
  localStorage.setItem(ORDER_KEY, JSON.stringify(order));
}

/** Tools level scripts gave the player (Backpack): first in the weapons set while there are any. */
let scriptItems: HotbarItem[] = [];
export function setScriptItems(items: HotbarItem[]) {
  scriptItems = items;
}
export function hasScriptItems(): boolean {
  return scriptItems.length > 0;
}

export function itemsFor(set: HotbarSet): HotbarItem[] {
  if (set === 'weapons' && scriptItems.length) return [...scriptItems, ...ordered(weaponItems(), set).filter((it) => allowFn(itemId(it.slot)) || granted.has(itemId(it.slot)))];
  return ordered(set === 'build' ? buildItems() : weaponItems(), set)
    .filter((it) => allowFn(itemId(it.slot)) || granted.has(itemId(it.slot)))
    .filter((it) => !(guest && HOST_ONLY_TOOLS.has(it.slot as string)));
}

/** True if play mode offers anything to hold (the hotbar is hidden otherwise). */
export function hasAnyItems(): boolean {
  return itemsFor('build').length > 0 || itemsFor('weapons').length > 0;
}

export class Hotbar {
  private el = document.createElement('div');
  private buttons = new Map<Slot, HTMLButtonElement>();

  constructor(private onPick: (s: Slot) => void) {
    this.el.id = 'hotbar';
    this.el.style.display = 'none';
    document.body.append(this.el);
  }

  private set: HotbarSet = 'build';
  private dragging: Slot | null = null;
  private current: Slot = 'none';

  show(set: HotbarSet) {
    this.set = set;
    this.el.replaceChildren();
    this.buttons.clear();
    // nothing allowed in either set (and nothing picked up): no hotbar at all
    if (!hasAnyItems()) {
      this.el.style.display = 'none';
      return;
    }
    const label = document.createElement('div');
    label.className = 'set-label';
    label.textContent = set === 'build' ? 'Build' : 'Weapons';
    this.el.append(label);
    itemsFor(set).forEach((it, i) => {
      const b = document.createElement('button');
      b.className = 'slot';
      b.title = it.label;
      const url = accessoryIcon(it.iconId, 48);
      if (url) {
        const img = document.createElement('img');
        img.src = url;
        img.width = 48;
        img.height = 48;
        b.append(img);
      }
      const k = document.createElement('span');
      k.className = 'k';
      k.textContent = String(i + 1);
      b.append(k);
      b.addEventListener('mousedown', (e) => e.stopPropagation());
      b.addEventListener('click', () => this.onPick(it.slot));
      // drag a slot along the bar to reorder (remembered per set)
      b.draggable = true;
      b.addEventListener('dragstart', (e) => {
        this.dragging = it.slot;
        e.dataTransfer?.setData('text/plain', it.slot);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        b.classList.add('dragging');
      });
      b.addEventListener('dragend', () => {
        this.dragging = null;
        b.classList.remove('dragging');
      });
      b.addEventListener('dragover', (e) => {
        if (!this.dragging) return;
        e.preventDefault();
        b.classList.add('drop-target');
      });
      b.addEventListener('dragleave', () => b.classList.remove('drop-target'));
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        b.classList.remove('drop-target');
        if (!this.dragging || this.dragging === it.slot) return;
        const rect = b.getBoundingClientRect();
        const items = itemsFor(this.set);
        const idx = items.findIndex((x) => x.slot === it.slot);
        const before = e.clientX < rect.left + rect.width / 2 ? it.slot : (items[idx + 1]?.slot ?? null);
        reorder(this.set, this.dragging, before);
        this.show(this.set);
        this.select(this.current);
      });
      this.el.append(b);
      this.buttons.set(it.slot, b);
    });
    this.el.style.display = '';
  }

  hide() {
    this.el.style.display = 'none';
  }

  select(s: Slot) {
    this.current = s;
    for (const [k, b] of this.buttons) b.classList.toggle('active', k === s);
  }
}
