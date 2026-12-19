/**
 * The NPC spawner's Appearance row in the Configure panel (field type 'outfit'), and the outfit
 * maker it opens: the full character editor (every option the player has), editing the spawner's
 * figure live where it stands, with the camera framing it.
 *
 * Outfits save to a bot store of their own (OutfitStore 'octabrix.botOutfits.v1', menu/outfits.ts)
 * and load from it or from the player's saved outfits. The result goes into the panel's draft as
 * CharacterSpec JSON, so OK / Apply make it one undoable change like any other property.
 */
import { CharacterEditor } from './characterEditor';
import { FIELD_WIDGETS, FieldWidgetCtx } from './configPanel';
import type { CharacterSpec } from '../character/spec';
import { OUTFIT_NAME_MAX, OutfitStore, outfits as playerOutfits } from '../menu/outfits';
import { NPC_WEAPONS } from '../world/npcSpec';

export const botOutfits = new OutfitStore('octabrix.botOutfits.v1');

export interface NpcPanelDeps {
  /** Show `spec` on the spawner's figure while editing (null = back to its stored look). */
  preview(brickId: number, spec: CharacterSpec | null): void;
  /** Point the camera at the spawner's figure / put it back. */
  frame(brickId: number): void;
  restoreCam(): void;
  /** The look a spawner with this outfit / type / weapon has. */
  currentSpec(brickId: number, outfit: string, type: string, weapon: string): CharacterSpec;
  typeSpec(type: string): CharacterSpec;
  playerSpec(): CharacterSpec;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const CSS = `
.config-dialog .dialog-body { max-height: calc(100vh - 90px); overflow-y: auto; }
.config-dialog .outfit-buttons { display: flex; gap: 4px; flex-wrap: wrap; }
.config-dialog .outfit-buttons button { font-size: 11px; padding: 1px 6px; }
.config-dialog .outfit-note { font-size: 11px; color: #404040; margin: -2px 0 4px 118px; }
.char-editor .npc-outfits select { width: 100%; font-family: var(--font); font-size: 12px; }
.char-editor .npc-outfits .row { display: flex; gap: 4px; margin: 3px 0; }
.char-editor .npc-outfits input { flex: 1; min-width: 0; font-family: var(--font); font-size: 12px; }
.npc-bubbles { position: fixed; inset: 0; pointer-events: none; z-index: 5; }
.npc-bubble {
  position: fixed; transform: translate(-50%, -100%); max-width: 220px; padding: 3px 8px;
  background: #fff; color: #000; border: 2px solid #000; border-radius: 9px;
  font: bold 13px var(--font, 'Comic Neue', sans-serif); white-space: nowrap;
}
.npc-bubble::after {
  content: ''; position: absolute; left: 50%; bottom: -9px; margin-left: -6px;
  border: 6px solid transparent; border-top: 7px solid #000;
}
`;

export function installNpcPanel(d: NpcPanelDeps) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  FIELD_WIDGETS.outfit = (c) => outfitRow(c, d);
}

function outfitRow(c: FieldWidgetCtx, d: NpcPanelDeps): HTMLElement {
  const wrap = el('div');
  const row = el('div', 'prop-row');
  row.append(el('label', '', c.field.label));
  const buttons = el('div', 'outfit-buttons');
  const note = el('div', 'outfit-note');
  const syncNote = () => (note.textContent = String(c.props.outfit ?? '') ? 'Custom look.' : 'The built-in look of its type.');
  syncNote();
  const btn = (label: string, action: string, fn: () => void) => {
    const b = el('button', '', label);
    b.dataset.action = action;
    b.addEventListener('click', fn);
    buttons.append(b);
  };
  const id = c.brick.id;
  const str = (k: string) => String(c.props[k] ?? '');
  const look = () => d.currentSpec(id, str('outfit'), str('type'), str('weapon'));
  const setOutfit = (s: CharacterSpec | null) => {
    c.set(s ? JSON.stringify({ ...s, tool: null }) : '');
    d.preview(id, s ? d.currentSpec(id, JSON.stringify(s), str('type'), str('weapon')) : d.currentSpec(id, '', str('type'), str('weapon')));
    syncNote();
  };
  btn('Edit...', 'outfit-edit', () => openOutfitEditor(c, d, look(), (s, toolChanged) => {
    if (toolChanged) {
      // the editor's Tool section picks the weapon too
      const w = NPC_WEAPONS.find((x) => x.value === (s.tool ?? '')) ? (s.tool ?? '') : null;
      if (w !== null) {
        c.props.weapon = w;
        const sel = c.dialog.querySelector<HTMLSelectElement>('[data-prop="weapon"]');
        if (sel) {
          const opt = [...sel.options].find((o) => o.dataset.value === w);
          if (opt) sel.value = opt.value;
        }
      }
    }
    setOutfit(s);
  }));
  btn('My look', 'outfit-mine', () => setOutfit(d.playerSpec()));
  btn('Type default', 'outfit-default', () => setOutfit(null));
  row.append(buttons);
  wrap.append(row, note);
  return wrap;
}

function openOutfitEditor(c: FieldWidgetCtx, d: NpcPanelDeps, start: CharacterSpec, done: (s: CharacterSpec, toolChanged: boolean) => void) {
  const id = c.brick.id;
  let cur = structuredClone(start);
  const startTool = start.tool;
  c.dialog.style.display = 'none';
  const ed: CharacterEditor = new CharacterEditor(
    () => cur,
    (s) => {
      cur = structuredClone(s);
      d.preview(id, cur);
    },
    () => d.frame(id),
    () => {
      d.restoreCam();
      c.dialog.style.display = '';
      done(cur, cur.tool !== startTool);
    },
    { persist: false, title: 'NPC Appearance', extra: (body) => outfitSlots(body, ed) },
  );
  ed.open();
  d.preview(id, cur);
}

/** Saved outfits at the top of the editor: load a bot or player outfit, save as a bot outfit. */
function outfitSlots(body: HTMLElement, ed: CharacterEditor) {
  const fs = el('fieldset', 'npc-outfits');
  fs.append(el('legend', '', 'Outfits'));
  const sel = el('select');
  sel.dataset.field = 'npc-outfit';
  sel.append(new Option('Load an outfit...', ''));
  const group = (label: string, store: OutfitStore, prefix: string) => {
    const list = store.list();
    if (!list.length) return;
    const g = el('optgroup');
    g.label = label;
    for (const o of list) g.append(new Option(o.name, `${prefix}:${o.name}`));
    sel.append(g);
  };
  group('Bot outfits', botOutfits, 'bot');
  group('My outfits', playerOutfits, 'me');
  sel.addEventListener('change', () => {
    const v = sel.value;
    if (!v) return;
    const [prefix, ...rest] = v.split(':');
    const s = (prefix === 'bot' ? botOutfits : playerOutfits).load(rest.join(':'));
    if (s) ed.setSpec({ ...s, tool: ed.current.tool }); // an outfit is the look; the weapon stays the spawner's
  });
  const row = el('div', 'row');
  const name = el('input');
  name.maxLength = OUTFIT_NAME_MAX;
  name.placeholder = 'Outfit name';
  name.dataset.field = 'npc-outfit-name';
  const save = el('button', '', 'Save');
  save.dataset.action = 'npc-outfit-save';
  save.addEventListener('click', () => {
    const n = botOutfits.save(name.value, ed.current);
    if (n) ed.setSpec(ed.current); // redraw: the new slot shows in the list
    else name.placeholder = 'Letters, digits, spaces';
  });
  row.append(name, save);
  fs.append(sel, row);
  body.append(fs);
}
