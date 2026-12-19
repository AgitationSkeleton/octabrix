/**
 * Autosave slots: the editor keeps the level it is working on in one slot; Build a Level lists
 * them (name, date, brick count, thumbnail) so earlier levels can be picked up again.
 *
 *   octabrix.autosaves.v1           index: AutosaveSlot[] (no level data)
 *   octabrix.autosave.slot.<id>     base64 .octb data of one slot
 *
 * The older single autosave (octabrix.autosave.v1) is imported once as a slot named
 * "Earlier session" and otherwise left as it is.
 */
import { cleanName } from './names';

export interface AutosaveSlot {
  id: string;
  name: string;
  /** ms since the epoch. */
  updated: number;
  bricks: number;
  /** Small JPEG data URL, or null. */
  thumb: string | null;
}

export const LEGACY_AUTOSAVE_KEY = 'octabrix.autosave.v1';
const INDEX_KEY = 'octabrix.autosaves.v1';
const MIGRATED_KEY = 'octabrix.autosaves.legacyImported';
const dataKey = (id: string) => `octabrix.autosave.slot.${id}`;
export const MAX_SLOTS = 8;
export const LEVEL_NAME_MAX = 32;

function readIndex(): AutosaveSlot[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    const list = raw ? (JSON.parse(raw) as AutosaveSlot[]) : [];
    return Array.isArray(list) ? list.filter((s) => s && typeof s.id === 'string') : [];
  } catch {
    return [];
  }
}

function writeIndex(list: AutosaveSlot[]) {
  localStorage.setItem(INDEX_KEY, JSON.stringify(list));
}

function importLegacy() {
  if (localStorage.getItem(MIGRATED_KEY)) return;
  const data = localStorage.getItem(LEGACY_AUTOSAVE_KEY);
  localStorage.setItem(MIGRATED_KEY, '1');
  if (!data) return;
  try {
    const id = newId();
    localStorage.setItem(dataKey(id), data);
    const list = readIndex();
    list.push({ id, name: 'Earlier session', updated: Date.now() - 1, bricks: 0, thumb: null });
    writeIndex(list);
  } catch {
    /* storage full: leave the old autosave where it is */
  }
}

function newId() {
  return Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
}

/** All slots, newest first. */
export function listSlots(): AutosaveSlot[] {
  importLegacy();
  return readIndex().sort((a, b) => b.updated - a.updated);
}

export function slotData(id: string): string | null {
  return localStorage.getItem(dataKey(id));
}

/** The newest slot's id (what the editor reopens when the title screen is skipped). */
export function latestSlot(): AutosaveSlot | null {
  return listSlots()[0] ?? null;
}

export function deleteSlot(id: string) {
  localStorage.removeItem(dataKey(id));
  writeIndex(readIndex().filter((s) => s.id !== id));
  if (current?.id === id) current = null;
}

export function renameSlot(id: string, name: string) {
  const n = cleanName(name, LEVEL_NAME_MAX);
  if (!n) return;
  const list = readIndex();
  const s = list.find((x) => x.id === id);
  if (s) s.name = n;
  writeIndex(list);
  if (current?.id === id) current.name = n;
}

/** The slot the editor writes into; null until the first autosave makes one. */
let current: { id: string | null; name: string } | null = null;

/** Continue an existing slot. */
export function useSlot(id: string) {
  const s = readIndex().find((x) => x.id === id);
  current = { id, name: s?.name ?? 'Untitled level' };
}

/** The next autosave starts a new slot with this name. */
export function startNewSlot(name: string) {
  current = { id: null, name: cleanName(name, LEVEL_NAME_MAX) || 'Untitled level' };
}

export function currentSlotName(): string | null {
  return current?.name ?? null;
}

/**
 * Write the editor's level into the current slot (making one if needed). Drops the oldest
 * slots past MAX_SLOTS, and again when browser storage is full. Throws if it still does not fit.
 */
export function writeAutosave(data: string, bricks: number, thumb: string | null) {
  importLegacy();
  if (!current) current = { id: null, name: 'Untitled level' };
  let list = readIndex();
  if (!current.id || !list.some((s) => s.id === current!.id)) {
    current.id = newId();
    list.push({ id: current.id, name: current.name, updated: Date.now(), bricks, thumb });
  }
  const slot = list.find((s) => s.id === current!.id)!;
  slot.updated = Date.now();
  slot.bricks = bricks;
  slot.name = current.name;
  if (thumb) slot.thumb = thumb;
  // keep the newest MAX_SLOTS (the current one always stays)
  const drop = (n: number) => {
    const others = list.filter((s) => s.id !== current!.id).sort((a, b) => a.updated - b.updated);
    for (const s of others.slice(0, n)) {
      localStorage.removeItem(dataKey(s.id));
      list = list.filter((x) => x.id !== s.id);
    }
  };
  if (list.length > MAX_SLOTS) drop(list.length - MAX_SLOTS);
  for (;;) {
    try {
      localStorage.setItem(dataKey(current.id!), data);
      writeIndex(list);
      return;
    } catch (e) {
      if (list.length <= 1) throw e;
      drop(1);
    }
  }
}

/** A small JPEG of a canvas that has just been drawn (call in the same task as the render). */
export function thumbnailOf(src: HTMLCanvasElement, w = 160, h = 90): string | null {
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const sa = src.width / src.height;
    const da = w / h;
    let sw = src.width;
    let sh = src.height;
    if (sa > da) sw = sh * da;
    else sh = sw / da;
    g.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.7);
  } catch {
    return null;
  }
}

/** "12 Dec 2026, 14:05" in the browser's locale. */
export function formatDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
