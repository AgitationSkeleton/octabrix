import { preview } from 'vite';
// WebGL error check: loads several look/shadow configurations headlessly and counts GL errors.
//   node scripts/glcheck.mjs   (exit code 1 if any configuration logs a GL error)
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
let total = 0;
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5183), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const q of ['cam=0,5,10,0,-10&shadows=0', 'cam=0,5,10,0,-10&shadows=1', 'cam=0,5,10,0,-10&shadows=1&studs=1', 'cam=0,5,10,0,-10&look=1', 'cam=0,5,10,0,-10&shadows=1&specials=1']) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errs = [];
  page.on('console', (m) => { if (/Mismatch|INVALID/.test(m.text())) errs.push(m.text().slice(0, 90)); });
  await page.goto(`${base}?${q}`);
  await page.waitForFunction(() => (window.__octabrix?.frames ?? 0) > 8 && window.__octabrix.idle, null, { timeout: 90000 });
  if (q.includes('specials')) {
    // special bricks (aFx attribute, liquids, decorations), edit and play mode
    await page.evaluate(async () => {
      const o = window.__octabrix;
      const base = { rot: 0, opacity: 1, locked: false, surfaces: [0, 0, 0, 2, 0, 0], color: 5 };
      const kinds = [['lava', 'brick', 3, {}], ['water', 'brick', 3, {}], ['teleporter', 'plate', 1, {}], ['jumppad', 'plate', 1, {}], ['spawn', 'brick', 3, {}], ['healpad', 'plate', 1, {}], ['pickup', 'plate', 1, { item: 'tool-sword' }], ['seat', 'brick', 2, {}]];
      kinds.forEach(([kind, type, sy, props], i) => o.placeBrick({ ...base, type, x: -16 + i * 5, y: 1, z: -2, sx: 4, sy, sz: 4, kind, props, ...(kind === 'water' ? { opacity: 0.5, solid: false } : {}) }));
      await new Promise((r) => setTimeout(r, 1500));
      o.play(true);
      await new Promise((r) => setTimeout(r, 1000));
      o.play(false);
    });
    await page.waitForFunction(() => window.__octabrix.idle, null, { timeout: 60000 });
  }
  console.log(q, '->', errs.length, errs[0] ?? '');
  total += errs.length;
  await page.close();
}
// the title screen (its own renderer) and the Character Setup screen
for (const screen of ['main', 'character']) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errs = [];
  page.on('console', (m) => { if (/Mismatch|INVALID/.test(m.text())) errs.push(m.text().slice(0, 90)); });
  await page.goto(`${base}?menutest=1`);
  await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 4, null, { timeout: 90000 });
  if (screen !== 'main') await page.evaluate((s) => window.__octabrixMenu.setScreen(s), screen);
  const f0 = await page.evaluate(() => window.__octabrixMenu.frames);
  await page.waitForFunction((f) => window.__octabrixMenu.frames > f + 6, f0, { timeout: 90000 });
  console.log(`title:${screen}`, '->', errs.length, errs[0] ?? '');
  total += errs.length;
  await page.close();
}
await browser.close(); await server.close();
console.log(total ? `${total} GL errors` : 'no GL errors');
process.exit(total ? 1 : 0);
