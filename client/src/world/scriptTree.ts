/**
 * A level's instance tree for scripts (docs/research/scripting.md): scripts with their source,
 * folders, models grouping bricks, values, remote events, tools, GUIs, parts kept out of the world
 * (in ServerStorage...). Bricks stay in the World; a node with `ref` points at one by id (renamed,
 * grouped in a Model, given children such as a ClickDetector).
 *
 * In the level file it is the "INST" block (levelFormat.ts): UTF-8 JSON
 *   { v: 1, nodes: [{ i, c, n, p, a?, s?, t?, at?, b?, part? }] }
 * i: the node's number in this file (1...); p: a service name ("Workspace", "ServerScriptService"...)
 * or another node's i; b: the brick index (bricks counted in file order from 0) for a ref node;
 * c: class; n: name; a: properties (wire values, as the runtime's RT.wire makes them); s: source
 * (scripts); t: tags; at: attributes; part: a brick record (BrickData) for a part kept out of the
 * world. Nodes come parents first.
 */
import type { BrickData } from './brick';
import { cloneBrickData } from './brick';

/** Runtime ids of tree nodes that are not bricks: 2^43 + n (brick ids stay far below). */
export const TREE_ID_BASE = 2 ** 43;

export type WireValue = null | boolean | number | string | number[] | { i: number } | { [k: string]: unknown };

export interface ScriptNode {
  /** Runtime id: a brick's id for a ref node, else TREE_ID_BASE + n. */
  id: number;
  /** A brick of the world (renamed / grouped), not a node of its own. */
  ref?: true;
  cls: string;
  name: string;
  /** A service name or another node's id (a brick id for a child of a ref node). */
  parent: string | number;
  props?: Record<string, WireValue>;
  source?: string;
  tags?: string[];
  attrs?: Record<string, WireValue>;
  /** A part kept out of the world (ServerStorage, ReplicatedStorage...). */
  part?: BrickData;
}

export const SERVICES = [
  'Workspace',
  'ReplicatedStorage',
  'ReplicatedFirst',
  'ServerScriptService',
  'ServerStorage',
  'StarterGui',
  'StarterPack',
  'StarterPlayerScripts',
  'StarterCharacterScripts',
  'Lighting',
  'Teams',
  'SoundService',
] as const;

/** Caps (the server checks them too: levelcheck.js). */
export const TREE_LIMITS = { nodes: 5000, sourceBytes: 200_000, totalBytes: 2_000_000, nameLength: 100 };

export const SCRIPT_CLASSES = new Set(['Script', 'LocalScript', 'ModuleScript']);

/** Does this tree make the level a scripted one (any script with code in it)? */
export function hasScripts(tree: readonly ScriptNode[]): boolean {
  return tree.some((n) => SCRIPT_CLASSES.has(n.cls) && (n.source ?? '').trim() !== '');
}

export function cloneNode(n: ScriptNode): ScriptNode {
  return JSON.parse(JSON.stringify(n)) as ScriptNode;
}

/**
 * The tree for the file: ref nodes by brick index (`index` maps brick id -> index; refs to bricks
 * that are gone are left out, with their children), others renumbered 1...
 */
export function encodeTree(tree: readonly ScriptNode[], index: Map<number, number>): string | null {
  if (!tree.length) return null;
  const num = new Map<number, number>();
  const nodes: Record<string, unknown>[] = [];
  let next = 1;
  const gone = new Set<number>();
  for (const n of tree) {
    const parentGone = typeof n.parent === 'number' && (gone.has(n.parent) || (!num.has(n.parent) && !index.has(n.parent)));
    if (parentGone || (n.ref && !index.has(n.id))) {
      gone.add(n.id);
      continue;
    }
    const i = next++;
    num.set(n.id, i);
    const out: Record<string, unknown> = { i, c: n.cls, n: n.name, p: typeof n.parent === 'string' ? n.parent : (num.get(n.parent) ?? { b: index.get(n.parent) }) };
    if (n.ref) out.b = index.get(n.id);
    if (n.props && Object.keys(n.props).length) out.a = n.props;
    if (n.source) out.s = n.source;
    if (n.tags?.length) out.t = n.tags;
    if (n.attrs && Object.keys(n.attrs).length) out.at = n.attrs;
    if (n.part) out.part = cloneBrickData(n.part);
    nodes.push(out);
  }
  return nodes.length ? JSON.stringify({ v: 1, nodes }) : null;
}

/**
 * The file's tree back, with runtime ids: `brickIds[i]` is the id brick index i got when loaded.
 * Unknown or broken entries are skipped (a file from a newer game, or a bad one).
 */
export function decodeTree(text: string, brickIds: readonly number[]): ScriptNode[] {
  let j: { nodes?: unknown };
  try {
    j = JSON.parse(text);
  } catch {
    return [];
  }
  if (!j || !Array.isArray(j.nodes)) return [];
  const ids = new Map<number, number>();
  const out: ScriptNode[] = [];
  let next = 1;
  for (const raw of j.nodes.slice(0, TREE_LIMITS.nodes)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const i = Number(r.i);
    if (!Number.isInteger(i)) continue;
    let parent: string | number | undefined;
    if (typeof r.p === 'string' && (SERVICES as readonly string[]).includes(r.p)) parent = r.p;
    else if (typeof r.p === 'number') parent = ids.get(r.p);
    else if (r.p && typeof r.p === 'object' && Number.isInteger((r.p as { b?: unknown }).b)) parent = brickIds[(r.p as { b: number }).b];
    if (parent === undefined) continue;
    const isRef = Number.isInteger(r.b);
    const id = isRef ? brickIds[r.b as number] : TREE_ID_BASE + next++;
    if (id === undefined) continue;
    ids.set(i, id);
    const n: ScriptNode = { id, cls: String(r.c ?? 'Folder').slice(0, 40), name: String(r.n ?? '').slice(0, TREE_LIMITS.nameLength), parent };
    if (isRef) n.ref = true;
    if (r.a && typeof r.a === 'object' && !Array.isArray(r.a)) n.props = r.a as Record<string, WireValue>;
    if (typeof r.s === 'string') n.source = r.s.slice(0, TREE_LIMITS.sourceBytes);
    if (Array.isArray(r.t)) n.tags = r.t.filter((x): x is string => typeof x === 'string').slice(0, 50);
    if (r.at && typeof r.at === 'object' && !Array.isArray(r.at)) n.attrs = r.at as Record<string, WireValue>;
    if (r.part && typeof r.part === 'object') {
      try {
        n.part = cloneBrickData(r.part as BrickData);
      } catch {
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

/** The next free tree id after the ones in use. */
export function nextTreeId(tree: readonly ScriptNode[]): number {
  let m = TREE_ID_BASE;
  for (const n of tree) if (!n.ref && n.id >= m) m = n.id + 1;
  return m;
}
