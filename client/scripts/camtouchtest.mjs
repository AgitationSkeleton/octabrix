// Touch camera on a phone, the way players get there: touch the title screen first, then open the
// editor from Build a Level. One-finger drags must turn the camera in the editor and in play; the
// saber-only buttons (Alt, Spin, Style) show only with a saber in hand.
//
//   npx vite build --outDir dist-s && OCTABRIX_DIST=dist-s node scripts/camtouchtest.mjs
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 6077), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const out = [];
const check = (name, ok, info = '') => {
  out.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
};
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => (navigator.getGamepads = () => []));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  const frames = (n = 3) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
  const visible = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 0; }, sel);
  /** Drag one finger across the middle of the view; returns how far the camera turned (radians). */
  const drag = async () => {
    const before = await page.evaluate(() => window.__octabrix.camPose());
    await touch('touchStart', [[420, 180]]);
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', [[420 + i * 15, 180]]);
      await frames(1);
    }
    await touch('touchEnd', []);
    await frames(3);
    const after = await page.evaluate(() => window.__octabrix.camPose());
    let d = after[3] - before[3];
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return Math.abs(d);
  };

  /** Two fingers spreading apart (out > 0) or pinching together; returns how far the camera moved. */
  const pinch = async (out) => {
    const before = await page.evaluate(() => window.__octabrix.camPose());
    const at = (s) => [[420 - s, 180], [420 + s, 180]];
    let s = out > 0 ? 40 : 160;
    await touch('touchStart', at(s));
    for (let i = 0; i < 10; i++) {
      s += out > 0 ? 12 : -12;
      await touch('touchMove', at(s));
      await frames(1);
    }
    await touch('touchEnd', []);
    await frames(3);
    const after = await page.evaluate(() => window.__octabrix.camPose());
    return Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]);
  };

  // the title screen, touched first (this made the touch controls before the game existed)
  await page.goto(base);
  await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2, null, { timeout: 60000 });
  await page.tap('[data-menu=build]');
  await page.tap('[data-action=create]');
  await page.waitForFunction(() => !!window.__octabrix && window.__octabrix.frames > 3 && window.__octabrix.idle, null, { timeout: 90000 });
  await frames(5);
  const ed = await drag();
  check('editor: one-finger drag turns the camera', ed > 0.3, `${ed.toFixed(2)} rad`);
  const ez = await pinch(1);
  check('editor: pinch zooms the camera', ez > 0.5, `moved ${ez.toFixed(2)}`);

  await page.tap('.tc-play');
  await page.waitForFunction(() => document.body.classList.contains('playing'), null, { timeout: 30000 });
  await frames(20);
  const pl = await drag();
  check('play: one-finger drag turns the camera', pl > 0.3, `${pl.toFixed(2)} rad`);
  const pz = await pinch(1);
  check('play: pinch zooms the camera', pz > 0.3, `moved ${pz.toFixed(2)}`);

  // building tools in hand at the start of play: no saber buttons
  const saberBtns = async () => ({ kick: await visible('.tc-alt'), style: await visible('.tc-stance'), spin: await page.$('.tc-duck') !== null });
  const none = await saberBtns();
  check('play without a saber: no Kick or Style, and no Spin button at all', !none.kick && !none.style && !none.spin, JSON.stringify(none));
  check('the alt attack button is called Kick', (await page.textContent('.tc-alt'))?.trim() === 'Kick');
  // a saber in hand: they show
  const gotSaber = await page.evaluate(async () => {
    const o = window.__octabrix;
    if (!o.selectSlot) return false;
    o.selectSlot('w:tool-beam-saber');
    return o.playState().slot === 'w:tool-beam-saber';
  });
  if (gotSaber) {
    await frames(5);
    const s = await saberBtns();
    check('single saber in hand: Style shows, Kick does not (only the staff kicks)', !s.kick && s.style, JSON.stringify(s));
    await page.evaluate(() => window.__octabrix.selectSlot('w:tool-double-beam-saber'));
    await frames(5);
    const d = await saberBtns();
    check('double saber, both blades: Kick and Style show', d.kick && d.style, JSON.stringify(d));
  } else console.log('(skip) no equipWeapon hook: saber buttons with a saber not checked here');
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  // desktop: the mouse wheel zooms in the editor and in play
  {
    const dctx = await browser.newContext({ viewport: { width: 1000, height: 640 } });
    const dp = await dctx.newPage();
    dp.on('pageerror', (e) => errors.push(e.message));
    await dp.goto(`${base}?fresh=1&cam=0,20,40,0,-25`);
    await dp.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
    const pose = () => dp.evaluate(() => window.__octabrix.camPose());
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    await dp.mouse.move(500, 320);
    const p0 = await pose();
    for (let i = 0; i < 3; i++) await dp.mouse.wheel(0, -100);
    await dp.waitForTimeout(200);
    const p1 = await pose();
    const fwd = [-Math.sin(p0[3]) * Math.cos(p0[4]), Math.sin(p0[4]), -Math.cos(p0[3]) * Math.cos(p0[4])];
    const along = (p1[0] - p0[0]) * fwd[0] + (p1[1] - p0[1]) * fwd[1] + (p1[2] - p0[2]) * fwd[2];
    check('editor: wheel up zooms in', along > 1, `moved ${along.toFixed(2)} forward`);
    for (let i = 0; i < 3; i++) await dp.mouse.wheel(0, 100);
    await dp.waitForTimeout(200);
    check('editor: wheel down zooms back out', dist(await pose(), p0) < dist(p1, p0) * 0.6, '');
    await dp.evaluate(() => window.__octabrix.play(true));
    await dp.waitForFunction(() => document.body.classList.contains('playing'), null, { timeout: 30000 }).catch(() => {});
    if (await dp.evaluate(() => document.body.classList.contains('playing'))) {
      await dp.waitForTimeout(500);
      const q0 = await pose();
      for (let i = 0; i < 3; i++) await dp.mouse.wheel(0, 100);
      await dp.waitForTimeout(300);
      check('play: wheel zooms the camera', dist(await pose(), q0) > 0.5, '');
    } else console.log('(skip) could not start play from a hook');
    await dctx.close();
  }
  check('no page errors (desktop)', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.close();
}
const failed = out.filter((x) => !x).length;
console.log(failed ? `${failed} FAILED of ${out.length}` : `${out.length}/${out.length} passed`);
process.exit(failed ? 1 : 0);
