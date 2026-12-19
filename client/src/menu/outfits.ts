/**
 * Named outfit slots (figure specs) kept in this browser. Shared by Character Setup and, later,
 * the bot/NPC outfit maker; anything that edits a CharacterSpec can save and load through here.
 *
 *   listOutfits()           newest first
 *   saveOutfit(name, spec)  overwrites a slot with the same name (case-insensitive)
 *   loadOutfit(name)        a copy of the spec, or null
 *   deleteOutfit(name), renameOutfit(from, to)
 */
import { CharacterSpec, defaultSpec } from '../character/spec';
import { cleanName } from './names';

export interface Outfit {
  name: string;
  spec: CharacterSpec;
  /** ms since the epoch. */
  saved: number;
}

export const OUTFIT_KEY = 'octabrix.outfits.v1';
export const MAX_OUTFITS = 40;
export const OUTFIT_NAME_MAX = 24;

function read(storeKey: string): Outfit[] {
  try {
    const raw = localStorage.getItem(storeKey);
    const list = raw ? (JSON.parse(raw) as Outfit[]) : [];
    return Array.isArray(list) ? list.filter((o) => o && typeof o.name === 'string' && o.spec?.colors) : [];
  } catch {
    return [];
  }
}

function write(storeKey: string, list: Outfit[]) {
  localStorage.setItem(storeKey, JSON.stringify(list));
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * One store of outfits. The default store is the player's; a bot maker can open its own with
 * another key (`new OutfitStore('octabrix.botOutfits.v1')`) and share the same UI code.
 */
export class OutfitStore {
  constructor(readonly key = OUTFIT_KEY) {}

  list(): Outfit[] {
    return read(this.key).sort((a, b) => b.saved - a.saved);
  }

  /** Returns the cleaned name it was saved under, or null if the name was empty after cleaning. */
  save(name: string, spec: CharacterSpec): string | null {
    const n = cleanName(name, OUTFIT_NAME_MAX);
    if (!n) return null;
    const list = read(this.key).filter((o) => !same(o.name, n));
    list.push({ name: n, spec: structuredClone(spec), saved: Date.now() });
    list.sort((a, b) => b.saved - a.saved);
    write(this.key, list.slice(0, MAX_OUTFITS));
    return n;
  }

  load(name: string): CharacterSpec | null {
    const o = read(this.key).find((x) => same(x.name, name));
    return o ? { ...defaultSpec(), ...structuredClone(o.spec) } : null;
  }

  delete(name: string) {
    write(this.key, read(this.key).filter((o) => !same(o.name, name)));
  }

  rename(from: string, to: string): string | null {
    const n = cleanName(to, OUTFIT_NAME_MAX);
    if (!n) return null;
    const list = read(this.key);
    const o = list.find((x) => same(x.name, from));
    if (!o) return null;
    const rest = list.filter((x) => x === o || !same(x.name, n));
    o.name = n;
    write(this.key, rest);
    return n;
  }
}

export const outfits = new OutfitStore();
export const listOutfits = () => outfits.list();
export const saveOutfit = (name: string, spec: CharacterSpec) => outfits.save(name, spec);
export const loadOutfit = (name: string) => outfits.load(name);
export const deleteOutfit = (name: string) => outfits.delete(name);
export const renameOutfit = (from: string, to: string) => outfits.rename(from, to);
