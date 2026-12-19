/**
 * Index tables for the wire: animation clips and held tools travel as one byte each. Every machine
 * builds the same tables from the same build (sorted names), the first time they are needed (after
 * every module has registered its clips).
 */
import { ACTION_CLIPS, LOCO_CLIPS } from '../character/animation';
import { ACCESSORIES } from '../character/registry';
import { TOOL_ORDER } from '../edit/tools';

let loco: string[] | null = null;
let action: string[] | null = null;
let tools: string[] | null = null;
const index = new Map<string[], Map<string, number>>();

function idx(list: string[], name: string | null | undefined): number {
  if (!name) return 255;
  let m = index.get(list);
  if (!m) index.set(list, (m = new Map(list.map((n, i) => [n, i]))));
  return m.get(name) ?? 255;
}

export function locoList(): string[] {
  return (loco ??= Object.keys(LOCO_CLIPS).sort().slice(0, 255));
}
export function actionList(): string[] {
  return (action ??= Object.keys(ACTION_CLIPS).sort().slice(0, 255));
}
export function toolList(): string[] {
  if (!tools) {
    const s = new Set<string>();
    for (const a of ACCESSORIES) if (a.slot === 'tool' || a.buildTool) s.add(a.id);
    for (const t of TOOL_ORDER) s.add(`build-${t.id}`);
    tools = [...s].sort().slice(0, 255);
  }
  return tools;
}

export const locoIndex = (n: string | null | undefined) => idx(locoList(), n);
export const actionIndex = (n: string | null | undefined) => idx(actionList(), n);
export const toolIndex = (n: string | null | undefined) => idx(toolList(), n);
export const locoName = (i: number) => (i < 255 ? locoList()[i] ?? null : null);
export const actionName = (i: number) => (i < 255 ? actionList()[i] ?? null : null);
export const toolName = (i: number) => (i < 255 ? toolList()[i] ?? null : null);
