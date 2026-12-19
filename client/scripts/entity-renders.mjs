// Review renders of the Placer presets and special bricks (headless, window.__octabrix hooks; no
// desktop input). Writes PNGs to review/renders/entities/.
//
//   npx vite build --outDir dist-x && OCTABRIX_DIST=dist-x node scripts/entity-renders.mjs
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/entities');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5302), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

await page.goto(`${base}?cam=0,20,20,0,-30&fresh=1&shadows=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const idle = () => page.waitForFunction(() => window.__octabrix.idle, null, { timeout: 60000 });
const shot = async (name) => {
  await idle();
  await page.evaluate(() => new Promise((r) => { let n = 6; const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); }));
  await page.screenshot({ path: `${outDir}/${name}.png` });
  console.log('wrote', name);
};
const chrome = (on) =>
  page.evaluate((on) => {
    let st = document.getElementById('render-hide-chrome');
    if (!st) {
      st = document.createElement('style');
      st.id = 'render-hide-chrome';
      st.textContent = '#panel,#toolbar,#statusbar{display:none !important}';
      document.head.append(st);
    }
    st.disabled = on;
  }, on);

/** Reset, place a preset at the origin through the panel and the Placer, frame it at 3/4 view. */
async function presetShot(id, opts = {}) {
  await page.evaluate(async ({ id, opts }) => {
    const o = window.__octabrix;
    o.resetLevel();
    document.querySelector(`[data-preset="${id}"]`).click();
    o.setTool('place');
    o.setCam(0, 40, 0, 0, -89.9);
    o.click(480, 300);
    o.setTool('configure'); // no ghost in the picture
    o.hover(5, 5);
    const bs = [...o.world.bricks.values()].filter((b) => !b.locked);
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, y1 = 0;
    for (const b of bs) {
      const fx = b.rot % 2 ? b.sz : b.sx, fz = b.rot % 2 ? b.sx : b.sz;
      x0 = Math.min(x0, b.x); z0 = Math.min(z0, b.z); x1 = Math.max(x1, b.x + fx); z1 = Math.max(z1, b.z + fz); y1 = Math.max(y1, (b.y + b.sy) * 0.4);
    }
    const t = [(x0 + x1) / 2, y1 * 0.45, (z0 + z1) / 2];
    const size = Math.max(x1 - x0, z1 - z0, y1);
    const yaw = ((opts.yaw ?? 35) * Math.PI) / 180, pitch = ((opts.pitch ?? -28) * Math.PI) / 180;
    const dist = (opts.dist ?? 1.6) * size + 6;
    const dir = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    o.setCam(t[0] - dir[0] * dist, t[1] - dir[1] * dist, t[2] - dir[2] * dist, (yaw * 180) / Math.PI, (pitch * 180) / Math.PI);
    o.tools.hidePreviews();
  }, { id, opts });
}

await chrome(false);
for (const id of ['brick', 'plate', 'slope', 'wheel', 'ball', 'spawn', 'lava', 'water', 'seat', 'car', 'plane', 'boat', 'pickup', 'teleporter', 'jumppad', 'healpad']) {
  await presetShot(id);
  await shot(`preset_${id}`);
}

// lava: close-up of the heaving, glowing surface at two moments
await page.evaluate(() => {
  const o = window.__octabrix;
  o.resetLevel();
  for (let i = 0; i < 4; i++)
    for (let k = 0; k < 3; k++)
      o.placeBrick({ type: 'brick', x: -8 + i * 4, y: 1, z: -6 + k * 4, sx: 4, sy: 3, sz: 4, rot: 0, color: 5, opacity: 1, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'lava', props: { damage: 60, undulo: 1, glow: 1 } });
  for (let x = -10; x < 10; x += 2) o.placeBrick({ type: 'brick', x, y: 1, z: -8, sx: 2, sy: 6, sz: 2, rot: 0, color: 2, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false });
  o.setCam(0, 7, 14, 0, -24);
  o.tools.hidePreviews();
});
await shot('lava_pool_a');
await page.waitForTimeout(1500);
await shot('lava_pool_b');

// water: a pool with a brick and a figure inside (translucency, ripples)
await page.evaluate(() => {
  const o = window.__octabrix;
  o.resetLevel();
  const wall = (x, z, sx, sz) => o.placeBrick({ type: 'brick', x, y: 1, z, sx, sy: 6, sz, rot: 0, color: 1, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false });
  wall(-10, -10, 20, 2); wall(-10, 8, 20, 2); wall(-10, -8, 2, 16); wall(8, -8, 2, 16);
  o.placeBrick({ type: 'brick', x: -8, y: 1, z: -8, sx: 16, sy: 5, sz: 16, rot: 0, color: 12, opacity: 0.5, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'water', props: { undulo: 0.5, swim: 0.55 }, solid: false });
  o.player.root.position.set(-2, 0.4, 0);
  o.setCam(0, 9, 16, 0, -32);
});
await shot('water_pool');

// spawns in each team colour
await page.evaluate(() => {
  const o = window.__octabrix;
  o.resetLevel();
  ['neutral', 'red', 'blue', 'green', 'yellow'].forEach((team, i) =>
    o.placeBrick({ type: 'brick', x: -17 + i * 7, y: 1, z: -3, sx: 6, sy: 3, sz: 6, rot: 0, color: 1, opacity: 1, surfaces: [3, 3, 0, 3, 3, 3], locked: false, kind: 'spawn', props: { team, destructible: false } }),
  );
  o.setCam(0, 14, 16, 0, -38);
});
await shot('spawn_teams');

// teleporter pair: edit mode, then play mode (faint), with one set visible in play
await page.evaluate(() => {
  const o = window.__octabrix;
  o.resetLevel();
  const tp = (x, role, color, show) => o.placeBrick({ type: 'plate', x, y: 1, z: -2, sx: 4, sy: 1, sz: 4, rot: 0, color, opacity: 0.6, surfaces: [0, 0, 0, 2, 0, 0], locked: false, kind: 'teleporter', props: { role, channel: 1, show }, solid: false });
  tp(-10, 'entrance', 13, false); tp(-4, 'exit', 5, false); tp(4, 'both', 14, true);
  o.setCam(-1, 8, 12, 0, -32);
});
await shot('teleporters_edit');
await page.evaluate(() => {
  const o = window.__octabrix;
  o.play(true);
  o.freeze(true);
  o.teleport(0, 0.4, 6, Math.PI);
  o.setCam(-1, 8, 12, 0, -32);
});
await shot('teleporters_play');
await page.evaluate(() => window.__octabrix.play(false));

// sitting in the car seat (play mode)
await presetShot('car', { yaw: 50, pitch: -18, dist: 1.2 });
await page.evaluate(() => {
  const o = window.__octabrix;
  const seat = [...o.world.bricks.values()].find((b) => b.kind === 'seat');
  o.play(true);
  o.freeze(true);
  o.teleport(seat.x + 1, (seat.y + seat.sy) * 0.4, seat.z + 1);
  o.advance(0.05);
});
await page.evaluate(() => {
  const o = window.__octabrix;
  const seat = [...o.world.bricks.values()].find((b) => b.kind === 'seat');
  const t = [seat.x + 1, 2.2, seat.z + 1];
  const yaw = (75 * Math.PI) / 180, pitch = (-12 * Math.PI) / 180, dist = 15;
  const dir = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  o.clearProtect();
  o.setCam(t[0] - dir[0] * dist, t[1] - dir[1] * dist, t[2] - dir[2] * dist, 75, -12);
});
await shot('car_seated');
await page.evaluate(() => window.__octabrix.play(false));

// health pads: ready and recharging, jump pad, pickup (play mode state)
await page.evaluate(() => {
  const o = window.__octabrix;
  o.resetLevel();
  const p = (x, kind, props, color) => o.placeBrick({ type: 'plate', x, y: 1, z: -2, sx: 4, sy: 1, sz: 4, rot: 0, color, opacity: 1, surfaces: [0, 0, 0, 2, 0, 0], locked: false, kind, props });
  p(-12, 'healpad', { heal: 50, cooldown: 30 }, 0);
  p(-6, 'healpad', { heal: 50, cooldown: 30 }, 0);
  p(0, 'jumppad', { force: 110 }, 6);
  o.placeBrick({ type: 'plate', x: 7, y: 1, z: -1, sx: 2, sy: 1, sz: 2, rot: 0, color: 1, opacity: 1, surfaces: [0, 0, 0, 2, 0, 0], locked: false, kind: 'pickup', props: { item: 'tool-double-beam-saber', respawn: 15 } });
  o.play(true);
  o.freeze(true);
  o.teleport(-4, 0.8, 0);
  o.advance(0.05);
  o.teleport(-20, 0.4, 4, Math.PI / 2);
  o.clearProtect();
  o.setCam(-2, 9, 14, 0, -30);
});
await shot('pads_play');
await page.evaluate(() => window.__octabrix.play(false));

// UI: the preset list and the Configure panel on a lava brick
await chrome(true);
await page.evaluate(() => {
  const o = window.__octabrix;
  o.resetLevel();
  document.querySelector('[data-preset="lava"]').click();
  o.setTool('place');
  o.setCam(0, 40, 0, 0, -89.9);
  o.click(480, 300);
  o.setTool('configure');
  o.click(480, 300);
  o.setCam(-6, 10, 12, -25, -35);
  o.tools.hidePreviews();
  document.querySelector('#panel .preset-list').scrollTop = 120;
});
await shot('ui_configure_lava');

await browser.close();
await server.close();
if (errors.length) console.log('--- page errors ---\n' + [...new Set(errors)].join('\n'));
