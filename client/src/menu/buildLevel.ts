/**
 * Build a Level: start from a template (Baseplate with size and colour, or a generated level with a variation number), continue one
 * of the autosaved levels, or open a level file.
 */
import { World } from '../world/world';
import { DEFAULT_PALETTE } from '../world/palette';
import { fromBase64, fromJSON, loadBinary } from '../world/levelFormat';
import { BASEPLATE_COLORS, BASEPLATE_MAX, BASEPLATE_MIN, BASEPLATE_SIZES, TEMPLATES, LevelTemplate, paletteName } from './templates';
import { publishWindow } from './publish';
import { LEVEL_NAME_MAX, deleteSlot, formatDate, listSlots, renameSlot, slotData, startNewSlot, useSlot } from './autosaves';
import { cleanName, cleanTyping } from './names';
import { MenuContext, button, confirmBox, el, message, panel, promptBox, row, select, textInput } from './ui';

export function buildLevelScreen(ctx: MenuContext) {
  const { root, body, foot } = panel('Build a Level', () => ctx.back(), 'm-build');
  root.dataset.screen = 'build';
  ctx.host.append(root);

  const cols = el('div', 'm-cols');
  body.append(cols);

  // ---- templates
  const left = el('fieldset', 'm-col');
  left.append(el('legend', '', 'New level from a template'));
  const list = el('div', 'm-template-list');
  const opts = el('div', 'm-template-opts');
  left.append(list, opts);
  cols.append(left);

  let chosen: LevelTemplate = TEMPLATES.find((t) => t.available) ?? TEMPLATES[0];
  let size = 128;
  let color = BASEPLATE_COLORS[0];
  let seed = 1;
  const nameBox = textInput('', LEVEL_NAME_MAX, (s) => cleanTyping(s, LEVEL_NAME_MAX), 'Level name');
  const seedBox = textInput('1', 5, (s) => s.replace(/[^0-9]/g, '').slice(0, 5), 'Variation');
  seedBox.dataset.field = 'seed';
  seedBox.addEventListener('input', () => {
    seed = Math.max(1, Number(seedBox.value) || 1);
    nameBox.placeholder = defaultName();
  });
  const defaultName = () => (chosen.fields.includes('size') ? `${chosen.name} ${size}` : chosen.fields.includes('seed') && seed !== 1 ? `${chosen.name} ${seed}` : chosen.name);

  const drawTemplates = () => {
    list.innerHTML = '';
    for (const t of TEMPLATES) {
      const b = button(t.available ? t.name : `${t.name} (coming soon)`, () => {
        chosen = t;
        drawTemplates();
      }, 'm-pick' + (t === chosen ? ' active' : ''));
      b.disabled = !t.available;
      b.title = t.blurb;
      b.dataset.template = t.id;
      list.append(b);
    }
    opts.innerHTML = '';
    opts.append(el('p', 'm-note', chosen.blurb));
    if (chosen.fields.includes('seed')) {
      const again = button('New', () => {
        seed = 1 + Math.floor(Math.random() * 99999);
        seedBox.value = String(seed);
        nameBox.placeholder = defaultName();
      });
      again.title = 'Pick a random variation';
      opts.append(row('Variation', seedBox, again));
      opts.append(el('p', 'm-note', 'Variation 1 is the standard layout; other numbers shuffle the details.'));
    }
    if (chosen.fields.includes('size')) {
      // the usual sizes, or any size typed in (BASEPLATE_MIN..BASEPLATE_MAX studs each way)
      const custom = textInput(String(size), 3, (s) => s.replace(/[^0-9]/g, '').slice(0, 3), `${BASEPLATE_MIN}-${BASEPLATE_MAX}`);
      custom.dataset.field = 'size-custom';
      custom.style.width = '5em';
      const isCustom = () => !BASEPLATE_SIZES.includes(size);
      custom.style.display = isCustom() ? '' : 'none';
      custom.addEventListener('input', () => {
        const n = Number(custom.value);
        if (n >= BASEPLATE_MIN && n <= BASEPLATE_MAX) size = Math.round(n);
        nameBox.placeholder = defaultName();
      });
      const pick = select<number>([...BASEPLATE_SIZES.map((s) => [s, `${s} x ${s} studs`] as [number, string]), [0, 'Custom...']], isCustom() ? 0 : size, (v) => {
        if (v === 0) {
          custom.style.display = '';
          custom.focus();
        } else {
          size = v;
          custom.style.display = 'none';
          custom.value = String(v);
        }
        nameBox.placeholder = defaultName();
      });
      pick.dataset.field = 'size';
      opts.append(row('Size', pick, custom));
    }
    if (chosen.fields.includes('color')) {
      const sw = el('div', 'm-swatches');
      for (const c of BASEPLATE_COLORS) {
        const rgb = DEFAULT_PALETTE[c].rgb;
        const b = el('button', 'swatch' + (c === color ? ' active' : ''));
        b.style.background = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        b.title = paletteName(c);
        b.addEventListener('click', () => {
          color = c;
          drawTemplates();
        });
        sw.append(b);
      }
      opts.append(row('Colour', sw));
    }
    nameBox.placeholder = defaultName();
    opts.append(row('Name', nameBox));
    const create = button('Create', () => {
      if (!chosen.build) return;
      const world = chosen.build({ size, color, seed });
      const name = cleanName(nameBox.value, LEVEL_NAME_MAX) || defaultName();
      startNewSlot(name);
      ctx.finish({ world, play: false, note: `New level: ${name} (${world.bricks.size} bricks).` });
    }, 'm-primary');
    create.dataset.action = 'create';
    opts.append(create);
  };
  drawTemplates();

  // ---- autosaves
  const right = el('fieldset', 'm-col');
  right.append(el('legend', '', 'Continue a recent level'));
  const slots = el('div', 'm-slot-list');
  right.append(slots);
  cols.append(right);

  const open = async (id: string, name: string) => {
    const data = slotData(id);
    if (!data) return message('Could not open', 'That autosave is missing.');
    try {
      const world = await loadBinary(fromBase64(data));
      useSlot(id);
      ctx.finish({ world, play: false, note: `Opened ${name}.` });
    } catch (e) {
      void message('Could not open', String((e as Error).message ?? e));
    }
  };
  const drawSlots = () => {
    slots.innerHTML = '';
    const all = listSlots();
    if (!all.length) slots.append(el('p', 'm-note', 'No autosaved levels yet. Levels you build are saved here automatically.'));
    for (const s of all) {
      const item = el('div', 'm-slot');
      item.dataset.slot = s.id;
      const th = el('div', 'm-thumb');
      if (s.thumb) {
        const img = el('img');
        img.src = s.thumb;
        img.alt = '';
        th.append(img);
      }
      const info = el('div', 'm-slot-info');
      info.append(el('b', '', s.name), el('div', 'm-note', formatDate(s.updated) + (s.bricks ? ` - ${s.bricks} bricks` : '')));
      const btns = el('div', 'm-slot-btns');
      btns.append(
        button('Open', () => void open(s.id, s.name)),
        button('Publish', () => void publishWindow({ name: s.name, data: () => { const d = slotData(s.id); return d ? fromBase64(d) : null; }, thumb: s.thumb ?? null, author: () => ctx.playerName() })),
        button('Rename', async () => {
          const n = await promptBox('Rename level', 'Name', s.name, LEVEL_NAME_MAX, (v) => cleanTyping(v, LEVEL_NAME_MAX));
          if (n !== null && cleanName(n, LEVEL_NAME_MAX)) {
            renameSlot(s.id, n);
            drawSlots();
          }
        }),
        button('Delete', async () => {
          if (await confirmBox('Delete autosave', `Delete "${s.name}" from this browser? This cannot be undone.`, 'Delete')) {
            deleteSlot(s.id);
            drawSlots();
          }
        }),
      );
      info.append(btns);
      item.append(th, info);
      slots.append(item);
    }
  };
  drawSlots();

  // ---- file
  const file = el('input');
  file.type = 'file';
  file.accept = '.octb,.json';
  file.style.display = 'none';
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const world: World = f.name.toLowerCase().endsWith('.json') ? fromJSON(await f.text()) : await loadBinary(new Uint8Array(await f.arrayBuffer()));
      const name = cleanName(f.name.replace(/\.[^.]+$/, ''), LEVEL_NAME_MAX) || 'Opened level';
      startNewSlot(name);
      ctx.finish({ world, play: false, note: `Opened ${f.name}: ${world.bricks.size} bricks.` });
    } catch (e) {
      void message('Could not open level', String((e as Error).message ?? e));
    }
  });
  foot.append(button('Back', () => ctx.back()), button('Open a level file...', () => file.click()), file);
}
