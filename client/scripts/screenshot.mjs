// Headless render check: serves dist/ with `vite preview`, opens views in a headless Chromium-based
// browser (no window, no desktop input), and saves screenshots.
//
//   node scripts/screenshot.mjs [outDir]
//   OCTABRIX_BROWSER=path\to\chrome.exe  (default: Brave, then Chrome, then Edge)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/env');
mkdirSync(outDir, { recursive: true });

const candidates = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) throw new Error('No Chromium-based browser found; set OCTABRIX_BROWSER');

// name -> query string
const views = {
  overview: 'cam=22,14,30,25,-18',
  ground_level: 'cam=-4,2.6,8,10,-10',
  house: 'cam=0,6,-14,0,-12',
  car_shadows: 'cam=30,6,26,20,-22',
  studs_close: 'cam=-2,2.2,6,0,-35',
  studs3d_close: 'cam=-2,2.2,6,0,-35&studs=1',
  balls: 'cam=-13,4,24,-15,-18',
  bevels_close: 'cam=31,3.2,19,15,-20',
  bevels_off: 'cam=31,3.2,19,15,-20&bevels=0',
  torque05: 'cam=22,14,30,25,-18&look=1',
  noshadow: 'cam=22,14,30,25,-18&shadows=0',
  lowres_dither: 'cam=22,14,30,25,-18&lowres=1&dither=1',
};
// one framing per environment: buildings, ground shadows and sky in one shot
for (const env of ['day', 'morning', 'sunset', 'night', 'overcast', 'space']) views[`env_${env}`] = `cam=36,7,22,58,-9&env=${env}`;
if (process.env.SHOTS) for (const k of Object.keys(views)) if (!new RegExp(process.env.SHOTS).test(k)) delete views[k];

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: 5181, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

for (const [name, q] of Object.entries(views)) {
  await page.goto(`${base}?${q}`);
  await page.waitForFunction(() => (window.__octabrix?.frames ?? 0) > 5 && window.__octabrix.idle, null, { timeout: 90000 });
  await page.screenshot({ path: `${outDir}/${name}.png` });
  console.log('shot', name);
}
await browser.close();
await server.close();
if (errors.length) {
  console.log('--- console ---');
  for (const e of [...new Set(errors)]) console.log(e);
}
