/**
 * Browse Levels: shared levels from the server, a page at a time (sort, search), each with Play
 * and Download; and Upload, from an autosave slot or a level file.
 */
import { fromBase64, fromJSON, loadBinary, saveBinary } from '../world/levelFormat';
import { LevelKind, LevelSort, SharedLevel, onlineAdapter } from './onlineAdapter';
import { formatDate, listSlots, slotData, startNewSlot, LEVEL_NAME_MAX } from './autosaves';
import { cleanName, cleanTyping, hasChosenName } from './names';
import { noticeOk } from './notice';
import { MenuContext, button, downloadBlob, el, message, panel, row, select, textInput } from './ui';

export function browseLevelsScreen(ctx: MenuContext) {
  const adapter = onlineAdapter();
  const { root, body, foot } = panel('Browse Levels', () => ctx.back(), 'm-browse');
  root.dataset.screen = 'browse';
  ctx.host.append(root);
  const title = root.querySelector('.dialog-title')!.firstChild!;
  const q = { search: '', sort: 'new' as LevelSort, page: 0, kind: 'all' as LevelKind };

  function showList() {
    title.textContent = 'Browse Levels';
    body.innerHTML = '';
    foot.innerHTML = '';
    const bar = el('div', 'm-toolbar');
    const sort = select<LevelSort>([['new', 'Newest'], ['plays', 'Most played'], ['likes', 'Most liked'], ['name', 'Name']], q.sort, (v) => {
      q.sort = v;
      q.page = 0;
      void load();
    });
    sort.dataset.field = 'sort';
    // Brick-Built levels (bricks only) and Scripted ones (with Lua scripts) apart
    const kind = select<LevelKind>([['all', 'All levels'], ['brick', 'Brick-Built'], ['scripted', 'Scripted']], q.kind, (v) => {
      q.kind = v;
      q.page = 0;
      void load();
    });
    kind.dataset.field = 'kind';
    kind.title = 'Brick-Built levels are made of bricks only; Scripted levels run Lua scripts (tycoons, custom weapons, minigames...).';
    const s = textInput(q.search, 32, (v) => v.replace(/[^A-Za-z0-9 ]/g, ''), 'Search names and authors');
    s.dataset.field = 'search';
    const go = button('Search', () => {
      q.search = s.value.trim();
      q.page = 0;
      void load();
    });
    go.dataset.action = 'search';
    s.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go.click();
    });
    const up = button('Upload a Level...', () => showUpload(), 'm-primary');
    up.dataset.action = 'upload';
    bar.append(kind, el('span', '', 'Sort'), sort, s, go, el('span', 'm-sep'), up);
    body.append(bar);
    const list = el('div', 'm-level-list');
    body.append(list);
    if (adapter.kind === 'mock') body.append(el('p', 'm-note', 'The level server is not connected yet: these levels are samples.'));
    const pager = el('div', 'm-pager');
    const prev = button('< Prev', () => {
      q.page = Math.max(0, q.page - 1);
      void load();
    });
    const next = button('Next >', () => {
      q.page++;
      void load();
    });
    const pageLbl = el('span', 'm-note');
    pager.append(prev, pageLbl, next);
    foot.append(button('Back', () => ctx.back()), pager);

    async function load() {
      list.innerHTML = '<p class="m-note">Loading...</p>';
      try {
        const r = await adapter.browseLevels(q);
        list.innerHTML = '';
        if (!r.levels.length) list.append(el('p', 'm-note', q.search ? 'No levels match.' : q.kind === 'scripted' ? 'No Scripted levels yet.' : q.kind === 'brick' ? 'No Brick-Built levels yet.' : 'No levels yet.'));
        for (const l of r.levels) list.append(card(l));
        prev.disabled = r.page === 0;
        next.disabled = !r.more;
        pageLbl.textContent = `Page ${r.page + 1}`;
      } catch (e) {
        list.innerHTML = '';
        list.append(el('p', 'm-note', `Could not get levels: ${(e as Error).message ?? e}`));
      }
    }
    void load();
  }

  function card(l: SharedLevel): HTMLElement {
    const c = el('div', 'm-level');
    c.dataset.level = l.id;
    const th = el('div', 'm-thumb');
    if (l.thumb) {
      const img = el('img');
      img.src = l.thumb;
      img.alt = '';
      th.append(img);
    } else th.append(el('span', 'm-thumb-none', l.name.slice(0, 1)));
    const info = el('div', 'm-level-info');
    const nameRow = el('div', 'm-level-name');
    nameRow.append(el('b', '', l.name), el('span', `m-kind ${l.scripted ? 'scripted' : 'brick'}`, l.scripted ? 'Scripted' : 'Brick-Built'));
    info.append(
      nameRow,
      el('div', 'm-note', `by ${l.author} - ${formatDate(l.uploaded)}`),
      el('div', 'm-desc', l.description),
      el('div', 'm-note', `Played ${l.plays} times - ${l.likes} likes${l.bricks ? ` - ${l.bricks} bricks` : ''}`),
    );
    const btns = el('div', 'm-level-btns');
    const playBtn = button('Play', () => void open(l, true), 'm-primary');
    playBtn.dataset.action = 'play';
    const editBtn = button('Edit a Copy', () => void open(l, false));
    const dl = button('Download', async () => {
      try {
        downloadBlob((await adapter.downloadLevel(l.id)) as BlobPart, `${cleanName(l.name, 32).replace(/ /g, '_') || 'level'}.octb`);
      } catch (e) {
        void message('Download failed', String((e as Error).message ?? e));
      }
    });
    btns.append(playBtn, editBtn, dl);
    c.append(th, info, btns);
    return c;
  }

  async function open(l: SharedLevel, play: boolean) {
    try {
      const world = await loadBinary(await adapter.downloadLevel(l.id));
      startNewSlot(l.name);
      ctx.finish({ world, play, note: `${play ? 'Playing' : 'Editing a copy of'} ${l.name} by ${l.author}.` });
    } catch (e) {
      void message('Could not open the level', String((e as Error).message ?? e));
    }
  }

  function showUpload() {
    title.textContent = 'Upload a Level';
    body.innerHTML = '';
    foot.innerHTML = '';
    const slots = listSlots();
    let source = slots[0]?.id ?? 'file';
    let fileData: Uint8Array | null = null;
    const file = el('input');
    file.type = 'file';
    file.accept = '.octb,.json';
    const fileRow = row('File', file);
    fileRow.style.display = source === 'file' ? '' : 'none';
    const name = textInput(slots[0]?.name ?? '', LEVEL_NAME_MAX, (v) => cleanTyping(v, LEVEL_NAME_MAX), 'Level name');
    name.dataset.field = 'level-name';
    const desc = el('textarea');
    desc.maxLength = 200;
    desc.rows = 3;
    desc.placeholder = 'A line or two about the level';
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const w = f.name.toLowerCase().endsWith('.json') ? fromJSON(await f.text()) : await loadBinary(new Uint8Array(await f.arrayBuffer()));
        fileData = await saveBinary(w);
        if (!name.value) name.value = cleanName(f.name.replace(/\.[^.]+$/, ''), LEVEL_NAME_MAX);
      } catch (e) {
        fileData = null;
        void message('Not a level', String((e as Error).message ?? e));
      }
    });
    body.append(
      row('Level', select<string>([...slots.map((s) => [s.id, `Autosave: ${s.name}`] as [string, string]), ['file', 'A level file...']], source, (v) => {
        source = v;
        fileRow.style.display = v === 'file' ? '' : 'none';
        const s = slots.find((x) => x.id === v);
        if (s) name.value = s.name;
      })),
      fileRow,
      row('Name', name),
      row('About', desc),
    );
    const go = button('Upload', async () => {
      const n = cleanName(name.value, LEVEL_NAME_MAX);
      if (!n) return message('Upload', 'Give the level a name (letters, digits and spaces).');
      let data: Uint8Array | null = fileData;
      let thumb: string | null = null;
      if (source !== 'file') {
        const d = slotData(source);
        data = d ? fromBase64(d) : null;
        thumb = slots.find((s) => s.id === source)?.thumb ?? null;
      }
      if (!data) return message('Upload', 'Choose a level to upload.');
      // uploading needs a name the player set (not the numbered default), and the notice once
      if (!hasChosenName()) return message('Upload', 'Pick a player name first: set one in Character Setup.');
      if (!(await noticeOk(adapter))) return;
      go.disabled = true;
      try {
        const r = await adapter.uploadLevel({ name: n, description: desc.value.replace(/[^\x20-\x7e]/g, '').slice(0, 200), author: await ctx.playerName(), data, thumb });
        await message('Uploaded', r.status === 'pending' ? `"${r.name}" was uploaded. It will appear in the list soon.` : `"${r.name}" is now shared.`);
        q.sort = 'new';
        q.page = 0;
        showList();
      } catch (e) {
        go.disabled = false;
        void message('Upload failed', String((e as Error).message ?? e));
      }
    }, 'm-primary');
    go.dataset.action = 'upload-go';
    foot.append(button('Cancel', () => showList()), go);
  }

  showList();
}
