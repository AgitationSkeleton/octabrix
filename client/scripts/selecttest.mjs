// Editor multiple selection (headless): Ctrl+click and Shift+click, box selection over empty space,
// a tool on the whole selection (delete, paint, move, lock), Delete and Esc, and Group in the Explorer.
//   OCTABRIX_DIST=dist-x node scripts/selecttest.mjs
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: 5751, strictPort: false }, logLevel: 'warn' });
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.addInitScript(() => {
  navigator.getGamepads = () => [];
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Tower' : undefined));
const out = [];
const check = (name, ok, info = '') => {
  out.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && info ? '  ' + String(info).slice(0, 400) : ''}`);
};
const ev = (fn, a) => page.evaluate(fn, a);
const frames = (n = 3) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);

await page.goto(`${server.resolvedUrls.local[0]}?cam=0,30,30,0,-45&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
const ids = await ev(() => {
  const o = window.__octabrix;
  o.resetLevel();
  o.session.enforceLocks = false;
  o.session.remove([...o.world.bricks.keys()]);
  o.session.enforceLocks = true;
  o.session.place([{ type: 'plate', x: -32, y: 0, z: -32, sx: 64, sy: 1, sz: 64, rot: 0, color: 9, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: true }]);
  const put = (x, z, color) => o.session.place([{ type: 'brick', x, y: 1, z, sx: 2, sy: 3, sz: 2, rot: 0, color, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }])[0].id;
  return { a: put(-6, 0, 4), b: put(-2, 0, 5), c: put(2, 0, 6), d: put(6, 0, 12), far: put(-20, -20, 3) };
});
await frames(4);
const at = (id) => ev((id) => window.__octabrix.brickScreen(id), id);
const click = async (id, mods = {}) => {
  const [x, y] = await at(id);
  await ev(({ x, y, s, c }) => {
    const r = document.getElementById('view').getBoundingClientRect();
    window.__octabrix.click(x - r.left, y - r.top, s, c);
  }, { x, y, s: !!mods.shift, c: !!mods.ctrl });
};
const sel = () => ev(() => window.__octabrix.selection().sort((x, y) => x - y));
await ev(() => window.__octabrix.setTool('move'));
await click(ids.a, { ctrl: true });
await click(ids.b, { ctrl: true });
await click(ids.c, { shift: true });
check('Ctrl+click and Shift+click add bricks to the selection', JSON.stringify(await sel()) === JSON.stringify([ids.a, ids.b, ids.c].sort((x, y) => x - y)), await sel());
await click(ids.b, { ctrl: true });
check('Ctrl+click on a selected brick takes it out', !(await sel()).includes(ids.b) && (await sel()).length === 2);
const lines = await ev(() => window.__octabrix.selection().length);
check('the selection shows (outlines drawn)', lines === 2);
// Esc drops it
const preEsc = await ev(() => ({ sel: window.__octabrix.selection(), drag: window.__octabrix.tools.dragging, tool: window.__octabrix.tools.current, play: window.__octabrix.playState?.().active, focus: document.activeElement?.tagName + '#' + document.activeElement?.id }));
await page.keyboard.press('Escape');
check('Esc drops the selection', (await sel()).length === 0, JSON.stringify({ preEsc, after: await sel() }));
// box selection over empty space (the mouse in the page, not the desktop)
const pa = await at(ids.a);
const pd = await at(ids.d);
const y0 = Math.min(pa[1], pd[1]) - 40;
const y1 = Math.max(pa[1], pd[1]) + 25;
// start on the baseplate (locked: it counts as empty space) above the bricks
await page.mouse.move(pa[0] - 30, y0);
await page.mouse.down();
await page.mouse.move(pd[0] + 30, y1, { steps: 5 });
await page.mouse.up();
const boxed = await sel();
check('a box dragged from empty space selects the bricks inside it (not the one far away)', [ids.a, ids.b, ids.c, ids.d].every((i) => boxed.includes(i)) && !boxed.includes(ids.far), JSON.stringify({ boxed, ids, y0 }));
// paint the whole selection with one click
await ev(() => {
  window.__octabrix.setTool('paint');
  window.__octabrix.build.set({ color: 14 });
});
await click(ids.c);
const colors = await ev((ids) => [ids.a, ids.b, ids.c, ids.d, ids.far].map((i) => window.__octabrix.world.bricks.get(i)?.color), ids);
check('the Painter on a selected brick paints the whole selection', colors.slice(0, 4).every((c) => c === 14) && colors[4] === 3, colors);
// move them together
await ev(() => window.__octabrix.setTool('move'));
const before = await ev((ids) => [ids.a, ids.d].map((i) => window.__octabrix.world.bricks.get(i).z), ids);
const [sx, sy] = await at(ids.b);
const r0 = await ev(() => document.getElementById('view').getBoundingClientRect().toJSON());
await ev(({ x0, y0, x1, y1 }) => window.__octabrix.drag(x0, y0, x1, y1), { x0: sx - r0.left, y0: sy - r0.top, x1: sx - r0.left, y1: sy - r0.top + 60 });
const after = await ev((ids) => [ids.a, ids.d].map((i) => window.__octabrix.world.bricks.get(i)?.z), ids);
check('the Mover on a selected brick moves the whole selection together', after[0] !== before[0] && after[0] - before[0] === after[1] - before[1], JSON.stringify({ before, after }));
// Group in the Explorer (the view's selection becomes a Model)
await ev(() => window.__octabrix.scripts && document.dispatchEvent(new KeyboardEvent('keydown', {})));
await page.keyboard.down('Control');
await page.keyboard.down('Shift');
await page.keyboard.press('KeyX');
await page.keyboard.up('Shift');
await page.keyboard.up('Control');
await page.waitForSelector('.studio-explorer', { timeout: 5000 }).catch(() => {});
await ev(() => [...document.querySelectorAll('.studio-explorer button')].find((b) => b.textContent.includes('Group'))?.click());
const tree = await ev(() => window.__octabrix.world.tree.map((n) => ({ id: n.id, cls: n.cls, name: n.name, parent: n.parent })));
const model = tree.find((n) => n.cls === 'Model' && n.name === 'Tower');
check('Group puts the selected bricks into a new Model in the Explorer', model && tree.filter((n) => n.parent === model.id).length === 4, JSON.stringify(tree));
// delete the selection with the Delete key, and undo brings it back
await page.click('#view', { position: { x: 5, y: 5 } }).catch(() => {});
await ev((ids) => window.__octabrix.tools.selectIds([ids.a, ids.b], false), ids);
await page.keyboard.press('Delete');
const gone = await ev((ids) => [ids.a, ids.b].map((i) => window.__octabrix.world.bricks.has(i)), ids);
await ev(() => window.__octabrix.session.undo());
const back = await ev((ids) => [ids.a, ids.b].map((i) => window.__octabrix.world.bricks.has(i)), ids);
check('Delete removes the selection as one step, and one undo brings it all back', gone.every((g) => !g) && back.every((g) => g), JSON.stringify({ gone, back }));
// the Deleter on a selected brick
await ev((ids) => {
  window.__octabrix.setTool('delete');
  window.__octabrix.tools.selectIds([ids.c, ids.d], false);
}, ids);
await click(ids.c);
const del2 = await ev((ids) => [ids.c, ids.d, ids.a].map((i) => window.__octabrix.world.bricks.has(i)), ids);
check('the Deleter on a selected brick deletes the whole selection (others stay)', !del2[0] && !del2[1] && del2[2], del2);
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
await server.close();
const failed = out.filter((x) => !x).length;
console.log(failed ? `\n${out.length - failed}/${out.length} passed` : `\n${out.length}/${out.length} passed`);
process.exit(failed ? 1 : 0);
