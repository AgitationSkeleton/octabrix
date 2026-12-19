// Headless test of the 3D stud distance option (render/studs3d.ts STUD_DISTANCES, Options > Graphics >
// "3D stud distance"): the control on the Options screen (Near / Normal / Far / Unlimited, default
// Normal, Unlimited labelled as possibly slow), saved with the other options, picked up when the game
// starts, applied live from the in-game Options, and what each setting draws (more studs as the reach
// grows; Unlimited: every exposed stud, all at full detail, no hand-over to the texture). A gamepad
// is stubbed (none connected). Writes review/renders/physfix/stud-distance-*.png.
//
//   npx vite build --outDir dist-x && OCTABRIX_DIST=dist-x node scripts/studtest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/physfix');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5711);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
// no real gamepad: the machine running the tests may have one plugged in
await context.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'getGamepads', { value: () => [], configurable: true });
});
const page = await context.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = (n = 2) => ev((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const out = [];
const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });

try {
  // ---- 1. the Options screen's control (title screen), saved with the other options
  await page.goto(base);
  await page.waitForSelector('[data-menu=options]', { timeout: 90000 });
  await ev(() => localStorage.removeItem('octabrix.options.v1'));
  await page.click('[data-menu=options]');
  await page.waitForSelector('[data-screen=options]');
  const ui = await ev(() => {
    const s = document.querySelector('[data-screen=options] [data-option=studDistance]');
    return s && { value: s.value, options: [...s.options].map((o) => [o.value, o.textContent]), title: s.title };
  });
  check('Options > Graphics has "3D stud distance": Near / Normal / Far / Unlimited', ui && ui.options.map((o) => o[0]).join() === 'near,normal,far,unlimited', JSON.stringify(ui?.options));
  check('it starts at Normal (the old fixed distance)', ui?.value === 'normal');
  check('Unlimited is labelled as possibly slow', /slow/i.test(ui?.options.find((o) => o[0] === 'unlimited')?.[1] ?? '') && /slow/i.test(ui?.title ?? ''), JSON.stringify(ui?.options.at(-1)));
  await page.screenshot({ path: `${outDir}/stud-distance-options.png` });
  await page.selectOption('[data-screen=options] [data-option=studDistance]', 'far');
  const saved = await ev(() => JSON.parse(localStorage.getItem('octabrix.options.v1') ?? '{}').graphics?.studDistance);
  check('the choice is saved with the other options', saved === 'far', `${saved}`);

  // ---- 2. the game starts with the saved distance
  await page.goto(`${base}?fresh=1&studs=1&cam=0,40,60,180,-28`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
  await frames(4);
  const r0 = await ev(() => window.__octabrix.studReach());
  check('the game uses the saved distance (Far: 240 studs)', r0.radius === 240 && r0.shader === 240, JSON.stringify(r0));

  // ---- 3. live from the in-game Options (game menu > Options...), what each setting draws
  const drawnFor = async (v) => {
    await ev(() => window.__octabrixInput.openGameMenu());
    await ev(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Options...')?.click());
    await page.waitForSelector('[data-screen=options] [data-option=studDistance]');
    await page.selectOption('[data-screen=options] [data-option=studDistance]', v);
    await ev(() => [...document.querySelectorAll('[data-screen=options] button')].find((b) => b.textContent === 'Done')?.click());
    // back to the game (the game menu stays under the Options screen)
    await ev(() => {
      if (window.__octabrixInput.menuOpen) [...document.querySelectorAll('button')].find((b) => b.textContent === 'Resume')?.click();
    });
    await frames(4);
    return ev(() => {
      const o = window.__octabrix;
      const counts = o.nearStudsDrawn().map((l) => l.count);
      return { reach: o.studReach(), counts, total: counts.reduce((a, b) => a + b, 0), studs: o.studEntries().length };
    });
  };
  const near = await drawnFor('near');
  await page.screenshot({ path: `${outDir}/stud-distance-near.png` });
  const normal = await drawnFor('normal');
  const far = await drawnFor('far');
  // a big flat stretch far off (four 64 x 64 plates: 16 384 studs each), so Unlimited outgrows the
  // full-detail band's first 32 000 slots
  await ev(() => {
    const o = window.__octabrix;
    for (let i = 0; i < 4; i++) o.session.place([{ type: 'plate', x: -128 + i * 64, y: 30, z: -400, sx: 64, sy: 1, sz: 64, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  });
  await page.waitForFunction(() => window.__octabrix.idle, null, { timeout: 60000 });
  const unl = await drawnFor('unlimited');
  await page.screenshot({ path: `${outDir}/stud-distance-unlimited.png` });
  check('Near applies live: 60 studs', near.reach.radius === 60 && near.reach.shader === 60, JSON.stringify(near.reach));
  check('Normal is the old default: 120 studs, detail bands 0.27 / 0.6', normal.reach.radius === 120 && normal.reach.lods.join() === '0.27,0.6', JSON.stringify(normal.reach));
  check('Far applies live: 240 studs', far.reach.radius === 240, JSON.stringify(far.reach));
  check('more 3D studs as the reach grows (Near < Normal < Far)', near.total < normal.total && normal.total < far.total, `${near.total} < ${normal.total} < ${far.total}`);
  check('Unlimited: no cull, every exposed stud drawn in 3D', unl.reach.radius === Infinity && unl.total === unl.studs && unl.reach.shader > 1e6, `${unl.total} of ${unl.studs}, shader ${unl.reach.shader}`);
  check('Unlimited: every stud at full detail', unl.counts[1] === 0 && unl.counts[2] === 0 && unl.counts[0] === unl.total, JSON.stringify(unl.counts));
  check('the stud meshes grew to hold them all', unl.counts[0] > 32000 && unl.reach.caps[0] >= unl.counts[0], `${unl.counts[0]} in ${unl.reach.caps[0]} slots`);
  const saved2 = await ev(() => JSON.parse(localStorage.getItem('octabrix.options.v1') ?? '{}').graphics?.studDistance);
  check('the in-game choice is saved too', saved2 === 'unlimited', `${saved2}`);
  await drawnFor('normal');
} catch (e) {
  check('stud distance test ran to the end', false, String(e.stack ?? e).slice(0, 400));
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
const failed = out.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : `all ${out.length} passed`);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
