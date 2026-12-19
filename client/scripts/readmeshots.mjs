// The README's pictures, rendered on purpose (not test renders): real levels, framed shots, no test
// markers, the interface only where it is the point. One headless browser; no desktop input.
//
//   npx vite build --outDir dist-r && OCTABRIX_DIST=dist-r node scripts/readmeshots.mjs [outDir]
//   (default ../docs/media; the sky tiles go to outDir/skies/ for tools/release/skysheet.py)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../docs/media');
mkdirSync(`${outDir}/skies`, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5831), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.addInitScript(() => (navigator.getGamepads = () => []));
const ev = (fn, arg) => page.evaluate(fn, arg);
const settle = (ms = 2500) => page.waitForTimeout(ms);

async function boot() {
  await page.goto(`${base}?fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 180000 });
  // the 3D studs look better in pictures; no anti-aliasing in the period look, so a light touch only
  await ev(() => window.__octabrix.menu('view:studs'));
}
/** Build a template into the level. */
const level = (id, seed = 1) =>
  ev(
    ([id, seed]) => {
      const o = window.__octabrix;
      const t = o.templates.list.find((x) => x.id === id);
      o.session.loadFrom(t.build({ size: 128, color: 9, seed }));
    },
    [id, seed],
  );
/** A sky by id; waits for its cube faces. */
async function sky(id) {
  await ev((id) => window.__octabrix.menu('view:env' + window.__octabrix.skyIndex(id)), id);
  await page.waitForFunction(() => window.__octabrix.skyState().loaded, null, { timeout: 60000 }).catch(() => {});
}
/** Every piece of UI hidden (only the view), or shown again. */
const ui = (on) =>
  ev((on) => {
    let s = document.getElementById('shots-hide-ui');
    if (!on && !s) {
      s = document.createElement('style');
      s.id = 'shots-hide-ui';
      s.textContent = 'body > *:not(#view) { visibility: hidden !important; } #fp-crosshair { display: none !important; }';
      document.head.append(s);
    } else if (on && s) s.remove();
  }, on);
/** Play mode, standing, a weapon in hand, the camera at (yaw from the figure's facing, pitch, distance). */
async function playShot({ weapon = 'tool-beam-saber', yaw = Math.PI, pitch = -0.22, dist = 13, fwd = 0, between = 0 } = {}) {
  await ev(() => {
    const o = window.__octabrix;
    o.play(true);
    o.clearProtect?.();
  });
  await page.waitForFunction(() => window.__octabrix.phys.ready(), null, { timeout: 60000 }).catch(() => {});
  await ev(
    ([weapon, yaw, pitch, dist, fwd, between]) => {
      const o = window.__octabrix;
      o.freeze(true);
      if (weapon) o.selectSlot('w:' + weapon);
      if (between) {
        // stand part way from the first flag stand toward the second, facing it
        const st = [...o.world.specials.values()].filter((b) => b.kind === 'flagstand').map((b) => o.phys.brickPos(b.id)?.pos).filter(Boolean);
        if (st.length >= 2) {
          const [a, b] = st;
          const x = a[0] + (b[0] - a[0]) * between;
          const z = a[2] + (b[2] - a[2]) * between;
          o.teleport(x, Math.max(a[1], b[1]) + 6, z, Math.atan2(b[0] - a[0], b[2] - a[2]));
        }
      }
      o.phys.simulate(1.0);
      if (fwd) {
        o.setInput({ forward: true });
        o.phys.simulate(fwd);
        o.setInput({ forward: false });
        o.phys.simulate(0.5);
      }
      const f = o.playState().facing ?? 0;
      o.setPlayCam(f + yaw, pitch, dist);
      o.advance?.(1 / 60);
      o.updateCamera?.();
    },
    [weapon, yaw, pitch, dist, fwd, between],
  );
  await settle();
}
const leavePlay = () => ev(() => window.__octabrix.play(false));

try {
  await boot();

  // ---- Capture the Flag: Twin Forts from above one corner, both bases and their flags in view
  await level('twin-forts');
  await sky('bryce-noon');
  await ui(false);
  await ev(() => window.__octabrix.setCam(0, 66, 92, 0, -35));
  await settle(3500);
  await page.screenshot({ path: `${outDir}/ctf.png` });
  console.log('ctf');

  // ---- Building: the Castle in the editor, its tools showing (the stats line hidden)
  await level('castle');
  await sky('bryce-golden');
  await ui(true);
  await ev(() => {
    const s = document.createElement('style');
    s.id = 'shots-hide-stats';
    s.textContent = '#statusbar .right, .status-right, #status-right { visibility: hidden !important; }';
    document.head.append(s);
    const o = window.__octabrix;
    o.setTool('place');
    o.setCam(-52, 38, 70, -38, -24);
  });
  await settle(3500);
  await page.screenshot({ path: `${outDir}/build.png` });
  console.log('build');

  // ---- Exploring: the Tropical Island at sunset, third person
  await level('tropical-island');
  await sky('bryce-sunset');
  await ui(false);
  await playShot({ yaw: Math.PI - 0.5, pitch: -0.06, dist: 9 });
  await page.screenshot({ path: `${outDir}/explore.png` });
  await leavePlay();
  console.log('explore');

  // ---- Skies: the castle courtyard under six skies (tiles for the sheet)
  await level('castle');
  await ui(false);
  const SKIES = ['bryce-noon', 'bryce-sunset', 'bryce-night', 'wire-ice', 'wire-police', 'grad-castle'];
  await ev(() => window.__octabrix.setCam(-34, 15, 40, -40, -2));
  for (const id of SKIES) {
    await sky(id);
    await settle(2000);
    await page.screenshot({ path: `${outDir}/skies/${id}.png` });
  }
  console.log('skies');
} finally {
  await browser.close();
  await server.httpServer.close();
}
