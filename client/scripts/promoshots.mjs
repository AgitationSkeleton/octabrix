// Pictures for the README, the release page and the app icons, driven through the game's test
// hooks in one headless browser (no desktop input):
//   logo.png          the title screen's brick OCTABRIX logo (red), cropped, on the title sky
//   title.png         the title screen
//   char-setup.png    Character Setup
//   (the gameplay pictures come from the review renders the test suites write)
//
//   npx vite build --outDir dist-p && OCTABRIX_DIST=dist-p node scripts/promoshots.mjs [outDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../docs/media');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5821), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  // no real gamepad (its "connected" notice would cover the logo); the first random number picks
  // the logo's colour: the smallest one is red
  await page.addInitScript(() => {
    navigator.getGamepads = () => [];
    let first = true;
    const r = Math.random;
    Math.random = () => (first ? ((first = false), 0.001) : r());
  });
  await page.goto(`${base}?mock=1`);
  // the logo falls in row by row; wait until it has landed and the menu is up
  await page.waitForSelector('button.title-btn', { timeout: 180000 });
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${outDir}/title.png` });
  // the logo sits in the upper part of the view: crop round its bricks
  const box = await page.evaluate(() => {
    const m = document.querySelector('.title-menu')?.getBoundingClientRect();
    return { top: 70, bottom: m ? Math.max(200, m.top - 40) : 330 };
  });
  await page.screenshot({ path: `${outDir}/logo.png`, clip: { x: 200, y: box.top, width: 1200, height: box.bottom - box.top } });
  console.log('title, logo');
  // Character Setup
  const cs = await page.$('button.title-btn:has-text("Character Setup")');
  if (cs) {
    await cs.click();
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${outDir}/char-setup.png` });
    console.log('char-setup');
  }
  // the arcade icon: a square play shot, the player's figure in the middle, in the castle, no UI
  const sq = await browser.newPage({ viewport: { width: 720, height: 720 } });
  await sq.addInitScript(() => (navigator.getGamepads = () => []));
  await sq.goto(`${base}?fresh=1`);
  await sq.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 180000 });
  await sq.evaluate(() => {
    const o = window.__octabrix;
    const t = o.templates.list.find((x) => x.id === 'castle');
    o.session.loadFrom(t.build({ size: 128, color: 9, seed: 1 }));
    o.play(true);
    o.clearProtect?.();
  });
  await sq.waitForFunction(() => window.__octabrix.phys.ready(), null, { timeout: 60000 }).catch(() => {});
  await sq.evaluate(() => {
    const o = window.__octabrix;
    o.freeze(true);
    o.phys.simulate(1.0); // stand
    // hide every piece of UI: only the view
    const s = document.createElement('style');
    s.textContent = 'body > *:not(#view) { visibility: hidden !important; }';
    document.head.append(s);
    // the camera in front of the figure, a little above, looking at its face (it stays centred)
    const f = o.playState().facing ?? 0;
    o.setPlayCam(f + 0.45, -0.16, 8.5); // (the camera's yaw = the figure's facing: in front of it)
    o.advance?.(1 / 60);
    o.updateCamera?.();
  });
  await sq.waitForTimeout(2500);
  await sq.screenshot({ path: `${outDir}/arcade-square.png` });
  console.log('arcade-square');
} finally {
  await browser.close();
  await server.httpServer.close();
}
