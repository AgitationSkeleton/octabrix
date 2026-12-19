// Headless test of the level templates, driven through window.__octabrix / __octabrixMenu hooks in
// a headless browser (no desktop input). For every template: it generates (deterministically, no
// refused bricks), has a spawn, carries its level settings, round-trips through .octb and JSON
// (settings included), opens from Build a Level, and the player spawns, stands and walks in play
// mode (with brick physics running) without falling through; vehicles stay put and the scenery
// stays still. Writes an overview and a ground-level render of each template.
//
//   npx vite build --outDir dist-tpl && OCTABRIX_DIST=dist-tpl node scripts/templatetest.mjs [shotDir]
//   (default shot folder: ../review/renders/templates; OCTABRIX_PORT picks the port, default 5801)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/templates');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5801), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
};

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const idle = () => page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 180000, polling: 200 });
  // menu screenshots are extras: a slow software-GL frame must not abort the run
  const snap = (path) => page.screenshot({ path, timeout: 90000 }).catch((e) => console.log(`WARN  screenshot ${path} skipped: ${e.message.split('\n')[0]}`));
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));

  await page.goto(`${base}?fresh=1&cam=0,40,80,0,-30`);
  await idle();
  const ids = await page.evaluate(() => window.__octabrix.templates.list.map((t) => t.id));
  check('eleven templates registered', ids.length === 11, ids.join(','));
  const noSpawn = new Set(['baseplate', 'test-world']);
  const counts = {};
  const settingsOf = {};

  for (const id of ids) {
    // ---- generate, determinism, spawns, refused bricks, other variations
    const gen = await page.evaluate((id) => {
      const o = window.__octabrix;
      const t = o.templates.list.find((x) => x.id === id);
      const key = (w) => [...w.bricks.values()].map((b) => JSON.stringify({ ...b, id: 0 })).sort().join('\n');
      const t0 = performance.now();
      const w = t.build({ size: 128, color: 9, seed: 1 });
      const ms = performance.now() - t0;
      const rejected = o.templates.stats.rejected;
      const same = key(w) === key(t.build({ size: 128, color: 9, seed: 1 }));
      const spawns = [...w.specials.values()].filter((b) => b.kind === 'spawn').length;
      const kinds = {};
      for (const b of w.specials.values()) kinds[b.kind] = (kinds[b.kind] ?? 0) + 1;
      let other = { ok: true, info: 'n/a' };
      if (t.fields.includes('seed')) {
        const w2 = t.build({ size: 128, color: 9, seed: 2 });
        const s2 = [...w2.specials.values()].filter((b) => b.kind === 'spawn').length;
        other = { ok: o.templates.stats.rejected === 0 && s2 > 0, info: `seed 2: ${w2.bricks.size} bricks, ${s2} spawns, refused ${o.templates.stats.rejected}` };
      }
      const want = t.meta?.settings ?? null;
      const settingsOk = !want || Object.entries(want).every(([k, v]) => JSON.stringify(w.settings[k]) === JSON.stringify(v) || (k === 'gameType' && w.settings.gameType === v));
      const baseLocked = [...w.bricks.values()].filter((b) => b.y === 0 && b.type === 'plate' && b.sx >= 16).every((b) => b.locked);
      const loose = [...w.bricks.values()].filter((b) => b.anchored === false).length;
      const seats = [...w.specials.values()].filter((b) => b.kind === 'seat').map((b) => b.props.mode);
      o.session.loadFrom(w);
      return { bricks: w.bricks.size, ms, rejected, same, spawns, kinds, rules: w.rules, settings: { gameType: w.settings.gameType, teams: w.settings.teams, sky: w.settings.sky, hour: w.settings.timeOfDay.hour, items: w.settings.allowedItems?.length ?? 'all', damage: w.settings.damageMode }, settingsOk, baseLocked, loose, seats, other };
    }, id);
    counts[id] = gen.bricks;
    settingsOf[id] = gen.settings.gameType;
    check(`${id}: generates`, gen.bricks > 0 && gen.rejected === 0, `${gen.bricks} bricks in ${gen.ms.toFixed(0)} ms, refused ${gen.rejected}, ${JSON.stringify(gen.kinds)}, rules ${JSON.stringify(gen.rules)}`);
    check(`${id}: deterministic`, gen.same);
    check(`${id}: level settings set`, gen.settingsOk, JSON.stringify(gen.settings));
    check(`${id}: baseplates locked`, gen.baseLocked, `${gen.loose} loose bricks, seats ${gen.seats.join(',') || 'none'}`);
    if (!noSpawn.has(id)) check(`${id}: has a spawn`, gen.spawns > 0, `${gen.spawns} spawns`);
    if (!noSpawn.has(id)) check(`${id}: another variation builds`, gen.other.ok, gen.other.info);
    await idle();

    // ---- save / load
    const rt = await page.evaluate(() => window.__octabrix.roundTrip());
    check(`${id}: round-trips .octb and JSON`, rt.binaryOk && rt.jsonOk, `${rt.bytes} bytes`);

    // ---- renders: overview from above the south edge, ground level from the first spawn toward the middle
    const view = await page.evaluate(() => {
      const o = window.__octabrix;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
      for (const b of o.world.bricks.values()) {
        x0 = Math.min(x0, b.x); z0 = Math.min(z0, b.z);
        x1 = Math.max(x1, b.x + b.sx); z1 = Math.max(z1, b.z + b.sz); y1 = Math.max(y1, (b.y + b.sy) * 0.4);
      }
      const sp = [...o.world.specials.values()].filter((b) => b.kind === 'spawn').sort((a, b) => a.id - b.id)[0];
      return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, size: Math.max(x1 - x0, z1 - z0), y1, sp: sp ? { x: sp.x + 3, y: (sp.y + 3) * 0.4, z: sp.z + 3 } : null };
    });
    const d = view.size * 0.62;
    await page.evaluate(([x, y, z]) => window.__octabrix.setCam(x, y, z, 0, -38), [view.cx, Math.max(view.y1 * 0.5, 0) + d * 0.78, view.cz + d]);
    await idle();
    await settle();
    await page.screenshot({ path: `${outDir}/${id}_overview.png` });
    if (view.sp) {
      const dx = view.cx - view.sp.x;
      const dz = view.cz - view.sp.z;
      const far = Math.hypot(dx, dz) < 8;
      const yaw = far ? 180 : (Math.atan2(-dx, -dz) * 180) / Math.PI;
      // stand a few studs behind the spawn, at head height
      const back = 6;
      const len = Math.hypot(dx, dz) || 1;
      const bx = far ? view.sp.x : view.sp.x - (dx / len) * back;
      const bz = far ? view.sp.z - back : view.sp.z - (dz / len) * back;
      await page.evaluate(([x, y, z, yaw]) => window.__octabrix.setCam(x, y, z, yaw, -6), [bx, view.sp.y + 4.5, bz, yaw]);
      await idle();
      await settle();
      await page.screenshot({ path: `${outDir}/${id}_ground.png` });
    }

    // ---- play (brick physics running): spawn, stand, walk; vehicles and scenery stay put
    if (!noSpawn.has(id)) {
      const seatIds = await page.evaluate(() => {
        const o = window.__octabrix;
        const seats = [...o.world.specials.values()].filter((b) => b.kind === 'seat').map((b) => b.id);
        o.play(true);
        o.freeze(true);
        o.clearProtect();
        return seats;
      });
      const physOk = await page.waitForFunction(() => window.__octabrix.phys.ready(), null, { timeout: 60000 }).then(() => true, () => false);
      const play = await page.evaluate((seats) => {
        const o = window.__octabrix;
        const seatPos = () => seats.map((id) => o.phys.brickPos(id)?.pos ?? null);
        const start = o.playState().pos;
        const seats0 = seatPos();
        o.phys.simulate(1.0);
        const stood = o.playState();
        o.setInput({ forward: true });
        o.phys.simulate(0.35);
        o.setInput({ forward: false });
        o.phys.simulate(0.6);
        const walked = o.playState();
        o.phys.simulate(1.5);
        const stats = o.phys.stats();
        const seats1 = seatPos();
        const life = o.life();
        o.play(false);
        return { start, stood, walked, life, stats, seats0, seats1 };
      }, seatIds);
      const sp = play.start;
      const fell = play.stood.pos[1] < sp[1] - 0.05;
      check(`${id}: player spawns and stands on the spawn`, physOk && play.stood.grounded && !fell, `start y ${sp[1].toFixed(2)}, after 1 s y ${play.stood.pos[1].toFixed(2)}`);
      const moved = Math.hypot(play.walked.pos[0] - sp[0], play.walked.pos[2] - sp[2]);
      check(
        `${id}: player walks without falling through`,
        play.walked.grounded && moved > 2 && play.walked.pos[1] > sp[1] - 1.3 && !play.life.dead,
        `moved ${moved.toFixed(1)} studs, y ${play.walked.pos[1].toFixed(2)}, health ${play.life.health.toFixed(0)}`,
      );
      const drift = play.seats0.map((p, i) => (p && play.seats1[i] ? Math.hypot(p[0] - play.seats1[i][0], p[1] - play.seats1[i][1], p[2] - play.seats1[i][2]) : 99));
      check(
        `${id}: vehicles rest in place and the scenery stays still`,
        drift.every((d) => d < 2) && play.stats.awake <= play.seats0.length,
        `seat drift ${drift.map((d) => d.toFixed(2)).join(',') || 'none'}; ${JSON.stringify(play.stats)}`,
      );
    }
  }

  // ---- every template opens from Build a Level (title -> Build a Level -> pick -> Create)
  for (const id of ids) {
    await page.goto(base);
    const atTitle = await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2, null, { timeout: 60000 }).then(() => true, () => false);
    if (!atTitle) {
      check(`${id}: opens from Build a Level`, false, 'title did not load');
      continue;
    }
    await page.click('[data-menu=build]');
    await page.waitForSelector(`[data-template="${id}"]`, { timeout: 10000 });
    await page.click(`[data-template="${id}"]`);
    const hasSeed = (await page.$('[data-field=seed]')) !== null;
    await page.click('[data-action=create]');
    const opened = await page.waitForFunction(() => !!window.__octabrix && window.__octabrix.frames > 3 && !window.__octabrixMenu, null, { timeout: 120000 }).then(() => true, () => false);
    const n = opened ? await page.evaluate(() => window.__octabrix.world.bricks.size) : -1;
    const gt = opened ? await page.evaluate(() => window.__octabrix.world.settings.gameType) : '?';
    check(`${id}: opens from Build a Level`, opened && n === counts[id] && gt === settingsOf[id], `${n} bricks (expected ${counts[id]}), game type ${gt}${noSpawn.has(id) ? '' : hasSeed ? ', variation field shown' : ', NO variation field'}`);
    if (!noSpawn.has(id) && !hasSeed) check(`${id}: shows the variation option`, false);
    if (id === 'house') {
      await idle();
      await settle();
      await snap(`${outDir}/menu_create_house.png`);
    }
  }
  await page.goto(base);
  await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2, null, { timeout: 60000 });
  await page.click('[data-menu=build]');
  await page.click('[data-template="castle"]');
  await page.waitForTimeout(200);
  await snap(`${outDir}/menu_build_castle.png`);

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
