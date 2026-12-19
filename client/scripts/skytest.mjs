// Headless test of the cube-map skies (public/skies, made by tools/skygen): the index matches the
// sky ids the settings accept, every sky loads in the editor from the View menu without GL errors,
// lights the scene from its metadata, and level settings can pick one (unknown ids fall back).
// Saves a review render per sky (plus an upward corner view, where three faces meet, for seams),
// a contact sheet, and a title-screen render with a cube sky.
//
//   npx vite build --outDir dist-sky && OCTABRIX_DIST=dist-sky node scripts/skytest.mjs [renderDir]
//   SKIES=bryce-noon,wire-ice  only these skies
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/skies');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const out = [];
const check = (name, ok, info = '') => {
  out.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
};

// ---- files: index.json against net/settings.ts CUBE_SKIES, faces present, total size
const skyDir = resolve('public/skies');
const index = JSON.parse(readFileSync(`${skyDir}/index.json`, 'utf8'));
const settingsSrc = readFileSync('src/net/settings.ts', 'utf8');
const listed = [...(settingsSrc.match(/CUBE_SKIES = \[([\s\S]*?)\] as const/)?.[1] ?? '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
const ids = index.skies.map((s) => s.id);
check('index.json skies = CUBE_SKIES in net/settings.ts', JSON.stringify(ids) === JSON.stringify(listed), `${ids.length} in index, ${listed.length} in settings`);
let total = 0;
const missing = [];
for (const id of ids) for (const f of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
  const p = `${skyDir}/${id}/${f}.jpg`;
  if (existsSync(p)) total += statSync(p).size;
  else missing.push(`${id}/${f}`);
}
check('every sky has six faces', missing.length === 0, missing.slice(0, 4).join(' '));
check('all skies together under 25 MB', total < 25e6, `${(total / 1e6).toFixed(1)} MB`);
const families = new Set(index.skies.map((s) => s.family));
check('three families (bryce, wire, gradient)', ['bryce', 'wire', 'gradient'].every((f) => families.has(f)), [...families].join(','));
const stray = readdirSync(skyDir).filter((d) => statSync(`${skyDir}/${d}`).isDirectory() && !ids.includes(d));
check('no stray sky folders', stray.length === 0, stray.join(' '));

// ---- in the editor
const port = Number(process.env.OCTABRIX_PORT ?? 5931);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
let glErrors = [];
page.on('console', (m) => {
  if (/Mismatch|INVALID/.test(m.text())) glErrors.push(m.text().slice(0, 100));
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
// outside requests (lobby server, flags) may fail offline; anything from the game's own server may not
page.on('requestfailed', (r) => { if (r.url().startsWith(base)) errors.push(`request failed: ${r.url()}`); });
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = (n = 2) => ev((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const idle = () => page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const MAIN = [36, 7, 22, 58, -4]; // buildings, ground shadows and the horizon (screenshot.mjs env view)
const CORNER = [36, 7, 22, 45, 35]; // looking up between faces: seams show here
await page.goto(`${base}?cam=${MAIN.join(',')}&fresh=1`);
await idle();

const only = process.env.SKIES?.split(',');
const shots = [];
for (const s of index.skies) {
  if (only && !only.includes(s.id)) continue;
  glErrors = [];
  const r = await ev(async ([id, main]) => {
    const o = window.__octabrix;
    o.setCam(...main);
    o.menu('view:env' + o.skyIndex(id));
    const t0 = performance.now();
    while (!(o.skyState().cube === id && o.skyState().loaded) && performance.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 50));
    return { state: o.skyState(), level: o.settings.level().sky, env: o.settings.env() };
  }, [s.id, MAIN]);
  await idle();
  await frames(4);
  await page.screenshot({ path: `${outDir}/${s.id}.png` });
  await ev((c) => window.__octabrix.setCam(...c), CORNER);
  await frames(4);
  await page.screenshot({ path: `${outDir}/${s.id}_up.png` });
  shots.push(s);
  const lit = r.env && r.env.id === s.id && Math.abs(r.env.elevation - s.sun.elevation) < 1e-6 && Math.abs(r.env.azimuth - s.sun.azimuth) < 1e-6;
  check(`${s.id}: shows from the View menu, lit from its metadata, no GL errors`, r.state.loaded && r.state.cube === s.id && r.level === s.id && lit && glErrors.length === 0,
    `loaded ${r.state.loaded}, level ${r.level}, sun ${r.env?.elevation}/${r.env?.azimuth}, ${glErrors.length} GL errors ${glErrors[0] ?? ''}`);
}

// ---- level settings: pick a cube sky; an unknown id falls back to the default; back to procedural
const lv = await ev(async () => {
  const o = window.__octabrix;
  o.settings.setLevel({ sky: 'wire-police', timeOfDay: { mode: 'cycle', hour: 9, minutesPerDay: 1 } });
  const a = { level: o.settings.level().sky, env: o.settings.env()?.id };
  o.settings.passTime(30);
  const b = o.settings.env();
  o.settings.setLevel({ sky: 'no-such-sky' });
  const c = { level: o.settings.level().sky };
  o.settings.setLevel({ sky: 'day', timeOfDay: { mode: 'static', hour: 14 } });
  await new Promise((r) => setTimeout(r, 200));
  return { a, b: { id: b?.id, el: b?.elevation }, c, d: o.skyState() };
});
check('Level Settings can pick a cube sky; it stays put while time cycles', lv.a.level === 'wire-police' && lv.a.env === 'wire-police' && lv.b.id === 'wire-police', JSON.stringify(lv.a) + JSON.stringify(lv.b));
check("an unknown sky id keeps a valid sky (validation fallback)", lv.c.level === 'wire-police', JSON.stringify(lv.c));
check('back to a procedural sky', lv.d.id === 'day' && lv.d.cube === null, JSON.stringify(lv.d));
const dialog = await ev(() => {
  window.__octabrix.settings.openLevelDialog();
  const sel = document.querySelector('.settings-dialog select[data-key=sky]');
  const groups = sel ? [...sel.querySelectorAll('optgroup')].map((g) => `${g.label}:${g.children.length}`) : [];
  document.querySelector('.settings-dialog [data-action=cancel]')?.click();
  return { options: sel?.options.length ?? 0, groups };
});
check('Level Settings sky list has the cube skies in family groups', dialog.options === 6 + ids.length && dialog.groups.length === 3, JSON.stringify(dialog));

// ---- View menu: the family submenus (page events in the headless page, no desktop input)
const viewTitle = page.locator('#menubar .menu-title', { hasText: 'View' });
await viewTitle.dispatchEvent('mousedown');
const subRow = page.locator('#menubar .menu-drop.open .menu-item.has-sub').first();
await subRow.hover();
await frames(2);
const sub = await ev(() => [...document.querySelectorAll('#menubar .menu-drop.open .menu-item.has-sub')].map((r) => `${r.querySelector('.label').textContent}:${r.querySelectorAll('.menu-sub .menu-item').length}`));
await page.screenshot({ path: `${outDir}/view_menu.png` });
await ev(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); // closes the menu
check('View menu has a submenu per sky family', sub.length === 3 && sub.every((x) => !x.endsWith(':0')), sub.join(' '));

// ---- title screen: a cube sky fades in over the procedural one
glErrors = [];
await page.goto(`${base}?menutest=1`);
await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 4, null, { timeout: 90000 });
const title = await ev(async () => {
  const b = window.__octabrixMenu.backdrop;
  b.showCubeSky(1);
  const t0 = performance.now();
  while (b.cubeMix < 1 && performance.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 100));
  return { id: b.cubeId, mix: b.cubeMix };
});
await frames(6);
await page.screenshot({ path: `${outDir}/title_cube_sky.png` });
check('title screen shows a cube sky in turn', title.mix >= 1 && !!title.id && glErrors.length === 0, JSON.stringify(title));

// ---- contact sheet (one tile per sky, name under it)
const tiles = shots.map((s) => ({ name: `${s.name} (${s.id})`, src: `data:image/png;base64,${readFileSync(`${outDir}/${s.id}.png`).toString('base64')}` }));
const cols = 4;
const sheet = await browser.newPage({ viewport: { width: cols * 330, height: 100 } });
await sheet.setContent(`<body style="margin:0;background:#202020;font:12px sans-serif;color:#ddd">
  <div style="display:grid;grid-template-columns:repeat(${cols},320px);gap:10px;padding:10px">
  ${tiles.map((t) => `<div><img src="${t.src}" style="width:320px;height:180px;display:block"><div style="padding:2px 0">${t.name}</div></div>`).join('')}
  </div></body>`);
await sheet.waitForFunction(() => [...document.images].every((i) => i.complete));
await sheet.screenshot({ path: `${outDir}/contact_sheet.png`, fullPage: true });
writeFileSync(`${outDir}/README.txt`, `Review renders from scripts/skytest.mjs: <id>.png (editor view), <id>_up.png (looking up where faces meet), contact_sheet.png, title_cube_sky.png.\n`);

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
const failed = out.filter((c) => !c.ok);
console.log(failed.length ? `${failed.length} FAILED` : `all ${out.length} passed`);
process.exit(failed.length ? 1 : 0);
