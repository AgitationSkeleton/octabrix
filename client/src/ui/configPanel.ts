/**
 * Configure tool: a period property sheet for one brick. General settings (behaviour, solid,
 * opacity, loose) apply to every brick; a second group shows the settings of the special kind.
 *
 * Edits go to a draft; OK / Apply hand it to the caller as one EditSession update, so each Apply
 * is one undo step. Changing the behaviour resets the special settings to that kind's defaults and
 * anchors the brick (special bricks are anchored by default; see anchorsByDefault).
 */
import { Brick, BrickData, cloneBrickData } from '../world/brick';
import { KIND_FIELDS, KIND_LABEL, PropField, SPECIAL_KINDS, SpecialKind, anchorsByDefault, defaultProps, defaultSolid } from '../world/specials';
import { weaponItems } from '../play/hotbar';

export interface ConfigTarget {
  brick: Brick;
  /** Apply the draft as one undoable change; false if the brick could not be changed. */
  apply(fn: (d: BrickData) => void): boolean;
  status(msg: string): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Widgets for field types this panel does not draw itself (e.g. 'outfit', ui/npcPanel.ts). Each gets
 * the field, the brick, the draft's property bag and a setter; it returns the row to show.
 */
export interface FieldWidgetCtx {
  field: PropField;
  brick: Brick;
  props: Record<string, number | string | boolean>;
  set(v: number | string | boolean): void;
  /** The whole panel (a widget may hide it while a bigger editor is open). */
  dialog: HTMLElement;
}
export const FIELD_WIDGETS: Partial<Record<PropField['type'], (c: FieldWidgetCtx) => HTMLElement>> = {};

const TYPE_NAME: Record<string, string> = { brick: 'Brick', plate: 'Plate', slope: 'Slope', wheel: 'Wheel', ball: 'Ball' };

export function closeConfigPanel() {
  document.querySelector('.config-dialog')?.remove();
}

export function openConfigPanel(t: ConfigTarget) {
  document.querySelector('.dialog')?.remove();
  const draft = cloneBrickData(t.brick);
  const id = t.brick.id;

  const d = el('div', 'dialog config-dialog');
  d.dataset.brick = String(id);
  const title = el('div', 'dialog-title');
  const titleText = el('span');
  const x = el('button', 'small', 'x');
  x.addEventListener('click', () => d.remove());
  title.append(titleText, x);
  const body = el('div', 'dialog-body');
  const setTitle = () => (titleText.textContent = `Properties: ${draft.kind ? KIND_LABEL[draft.kind] : TYPE_NAME[draft.type]} #${id}`);

  const row = (label: string, ...inputs: HTMLElement[]) => {
    const r = el('div', 'prop-row');
    r.append(el('label', '', label), ...inputs);
    return r;
  };

  // ---- general
  const general = el('fieldset');
  general.append(el('legend', '', 'General'));
  const kindSel = el('select');
  kindSel.dataset.field = 'kind';
  kindSel.append(new Option('Plain brick', ''));
  for (const k of SPECIAL_KINDS) kindSel.append(new Option(KIND_LABEL[k], k));
  kindSel.value = draft.kind ?? '';
  general.append(row('Behaviour', kindSel));

  const solid = el('input');
  solid.type = 'checkbox';
  solid.dataset.field = 'solid';
  solid.checked = draft.solid !== false;
  general.append(row('Solid', solid, el('span', 'unit', 'players collide with it')));

  const opacity = el('input');
  opacity.type = 'range';
  opacity.min = '0';
  opacity.max = '100';
  opacity.step = '5';
  opacity.dataset.field = 'opacity';
  opacity.value = String(Math.round(draft.opacity * 100));
  const opVal = el('span', 'unit');
  const syncOp = () => (opVal.textContent = `${opacity.value}%`);
  syncOp();
  opacity.addEventListener('input', () => {
    draft.opacity = Number(opacity.value) / 100;
    syncOp();
  });
  general.append(row('Opacity', opacity, opVal));

  const loose = el('input');
  loose.type = 'checkbox';
  loose.dataset.field = 'loose';
  loose.checked = draft.anchored === false;
  general.append(row('Loose', loose, el('span', 'unit', 'not anchored')));

  solid.addEventListener('change', () => {
    if (solid.checked) delete draft.solid;
    else draft.solid = false;
  });
  loose.addEventListener('change', () => {
    if (loose.checked) draft.anchored = false;
    else delete draft.anchored;
  });

  // ---- special settings
  const special = el('fieldset');
  const buildSpecial = () => {
    special.replaceChildren();
    if (!draft.kind) {
      special.style.display = 'none';
      return;
    }
    special.style.display = '';
    special.append(el('legend', '', `${KIND_LABEL[draft.kind]} settings`));
    let grid: HTMLElement | null = null;
    let gridName = '';
    for (const f of KIND_FIELDS[draft.kind]) {
      if (f.group && f.type === 'bool') {
        // a group of checkboxes: one heading, then the boxes side by side
        if (!grid || gridName !== f.group) {
          gridName = f.group;
          grid = el('div', 'prop-checks');
          grid.dataset.group = f.group;
          special.append(el('div', 'prop-group', f.group), grid);
        }
        grid.append(checkLabel(f));
        continue;
      }
      grid = null;
      special.append(fieldRow(f));
      if (f.hint) special.append(el('div', 'prop-hint', f.hint));
    }
  };

  /** A checkbox with its label after it (grouped checkboxes). */
  const checkLabel = (f: PropField): HTMLElement => {
    const props = (draft.props ??= {});
    const lab = el('label', 'prop-check');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.dataset.prop = f.key;
    cb.checked = (props[f.key] ?? f.default) === true;
    cb.addEventListener('change', () => (props[f.key] = cb.checked));
    lab.append(cb, document.createTextNode(` ${f.label}`));
    return lab;
  };

  const fieldRow = (f: PropField): HTMLElement => {
    const props = (draft.props ??= {});
    const cur = props[f.key] ?? f.default;
    const set = (v: number | string | boolean) => (props[f.key] = v);
    const widget = FIELD_WIDGETS[f.type];
    if (widget) return widget({ field: f, brick: t.brick, props, set, dialog: d });
    if (f.type === 'bool') {
      const cb = el('input');
      cb.type = 'checkbox';
      cb.dataset.prop = f.key;
      cb.checked = cur === true;
      cb.addEventListener('change', () => set(cb.checked));
      return row(f.label, cb);
    }
    if (f.type === 'choice' || f.type === 'item') {
      const sel = el('select');
      sel.dataset.prop = f.key;
      const opts = f.type === 'item' ? weaponItems().map((w) => ({ value: w.slot.slice(2), label: w.label })) : f.options ?? [];
      opts.forEach((o, i) => {
        const op = new Option(o.label, String(i));
        op.dataset.value = String(o.value);
        sel.append(op);
      });
      const idx = opts.findIndex((o) => o.value === cur);
      sel.value = String(Math.max(0, idx));
      sel.addEventListener('change', () => set(opts[Number(sel.value)].value));
      return row(f.label, sel);
    }
    // numbers: a slider for 0..1 amounts, a number box otherwise
    const n = el('input');
    n.dataset.prop = f.key;
    n.min = String(f.min ?? 0);
    n.max = String(f.max ?? 1000);
    n.step = String(f.step ?? 1);
    n.value = String(cur);
    const extra: HTMLElement[] = [];
    if ((f.max ?? 1000) <= 1) {
      n.type = 'range';
      const v = el('span', 'unit', Number(cur).toFixed(2));
      n.addEventListener('input', () => (v.textContent = Number(n.value).toFixed(2)));
      extra.push(v);
    } else {
      n.type = 'number';
      if (f.unit) extra.push(el('span', 'unit', f.unit));
    }
    const commit = () => {
      let v = Number(n.value);
      if (!Number.isFinite(v)) v = Number(f.default);
      v = Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, v));
      set(v);
    };
    n.addEventListener('input', commit);
    n.addEventListener('change', () => {
      commit();
      n.value = String(props[f.key]);
    });
    return row(f.label, n, ...extra);
  };

  kindSel.addEventListener('change', () => {
    const k = (kindSel.value || undefined) as SpecialKind | undefined;
    if (k) {
      draft.kind = k;
      draft.props = defaultProps(k);
    } else {
      delete draft.kind;
      delete draft.props;
    }
    if (defaultSolid(k)) delete draft.solid;
    else draft.solid = false;
    solid.checked = draft.solid !== false;
    // special bricks default to anchored; a seat on a brick that is already loose stays loose (it is
    // part of a loose build, which the seat should drive)
    if (anchorsByDefault(k) && !(k === 'seat' && t.brick.anchored === false)) delete draft.anchored;
    loose.checked = draft.anchored === false;
    setTitle();
    buildSpecial();
  });

  setTitle();
  buildSpecial();

  // ---- buttons
  const apply = () => {
    const ok = t.apply((b) => {
      b.opacity = draft.opacity;
      if (draft.kind) {
        b.kind = draft.kind;
        b.props = { ...(draft.props ?? {}) };
      } else {
        delete b.kind;
        delete b.props;
      }
      if (draft.solid === false) b.solid = false;
      else delete b.solid;
      if (draft.anchored === false) b.anchored = false;
      else delete b.anchored;
    });
    t.status(ok ? 'Brick properties applied.' : 'Could not change that brick.');
    return ok;
  };
  const buttons = el('div', 'buttons');
  const ok = el('button', '', 'OK');
  ok.dataset.action = 'ok';
  ok.addEventListener('click', () => {
    if (apply()) d.remove();
  });
  const ap = el('button', '', 'Apply');
  ap.dataset.action = 'apply';
  ap.addEventListener('click', () => void apply());
  const cancel = el('button', '', 'Cancel');
  cancel.dataset.action = 'cancel';
  cancel.addEventListener('click', () => d.remove());
  buttons.append(ok, ap, cancel);

  body.append(general, special);
  // the buttons stay in view below the settings, which scroll when there are many (NPCs)
  d.append(title, body, buttons);
  // keep clicks in the panel from reaching the 3D view
  d.addEventListener('mousedown', (e) => e.stopPropagation());
  document.body.append(d);
  return d;
}
