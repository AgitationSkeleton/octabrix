/**
 * Name keys: names without logins. The first time a player uses a chosen name online, the game
 * makes a random secret key (kept in localStorage) and sends it with the name; the server keeps
 * only its SHA-256 hash with the claimed name. Later, that name (or a look-alike of it) with a
 * different key is refused: "That name belongs to someone else". Claims lapse after 90 days
 * without use. Character Setup shows the key so a player can copy it to another device.
 */
import type { StorageLike } from './api';

export const NAME_KEY_STORAGE = 'octabrix.nameKey.v1';
export const NAME_KEY_RE = /^[0-9a-f]{32}$/;

export function isNameKey(s: unknown): s is string {
  return typeof s === 'string' && NAME_KEY_RE.test(s);
}

export function newNameKey(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** A pasted key, tidied (spaces, dashes and case are forgiven), or null if it is not one. */
export function parseNameKey(raw: string): string | null {
  const s = String(raw || '').toLowerCase().replace(/[\s-]+/g, '');
  return isNameKey(s) ? s : null;
}

/** The key as shown to people: four groups of eight. */
export function formatNameKey(k: string): string {
  return k.replace(/(.{8})(?=.)/g, '$1-');
}

function store(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

/** The stored key; with `create`, a new one is made and stored when there is none. */
export function getNameKey(create = false, storage?: StorageLike | null): string | null {
  const s = store(storage);
  let k: string | null = null;
  try {
    k = s?.getItem(NAME_KEY_STORAGE) ?? null;
  } catch {
    k = null;
  }
  if (isNameKey(k)) return k;
  if (!create) return null;
  const made = newNameKey();
  try {
    s?.setItem(NAME_KEY_STORAGE, made);
  } catch {
    /* private mode: the key lasts this session */
  }
  return made;
}

export function setNameKey(key: string, storage?: StorageLike | null): boolean {
  if (!isNameKey(key)) return false;
  try {
    store(storage)?.setItem(NAME_KEY_STORAGE, key);
    return true;
  } catch {
    return false;
  }
}
