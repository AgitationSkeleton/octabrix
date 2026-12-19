/**
 * The play HUD on phones and tablets: on several screen sizes, with empty hands and with every
 * hotbar item in both sets (building tools and weapons) in hand, no HUD piece overlaps another and
 * none sits on the status bar; the hotbar stays centred along the bottom. Screenshots for a look.
 *
 *   OCTABRIX_DIST=dist-s node scripts/mobilehudtest.mjs <outDir>
 */
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? 'shots/mobilehud');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 6047), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

let pass = 0;
let fail = 0;
const check = (name, ok, info = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
};

const SIZES = [
  { name: 'phone-small', w: 667, h: 375 },
  { name: 'phone', w: 844, h: 390 },
  { name: 'phone-android', w: 740, h: 360 },
  { name: 'phone-large', w: 932, h: 430 },
  { name: 'tablet', w: 1180, h: 820 },
];

for (const size of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => (navigator.getGamepads = () => []));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = (n = 2) => ev((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
  const tapSel = async (sel, i = 0) => {
    const b = await ev(([sel, i]) => {
      const e = document.querySelectorAll(sel)[i];
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, [sel, i]);
    if (!b) throw new Error(`no ${sel}[${i}]`);
    await page.touchscreen.tap(b.x, b.y);
    await frames(3);
  };
  const layout = () =>
    ev(() => {
      const r = (s) => {
        const e = document.querySelector(s);
        if (!e || getComputedStyle(e).display === 'none' || getComputedStyle(e).visibility === 'hidden') return null;
        const b = e.getBoundingClientRect();
        return b.width && b.height ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null;
      };
      const items = {
        hotbar: r('#hotbar'), health: r('#healthbar'), stick: r('.tc-stick'), top: r('.tc-top'), scores: r('#scoreboard'),
        jump: r('.tc-jump'), attack: r('.tc-attack'), kick: r('.tc-alt'), style: r('.tc-stance'),
        build: r('.tc-build'), panel: r('#panel'),
      };
      for (const k of Object.keys(items)) if (!items[k]) delete items[k];
      const held = document.body.dataset.held ?? (document.querySelector('#hotbar .slot.active') ? 'weapon' : 'none');
      return { items, status: r('#statusbar'), w: innerWidth, h: innerHeight, held };
    });
  const problems = (L) => {
    const out = [];
    const ks = Object.keys(L.items);
    for (let i = 0; i < ks.length; i++)
      for (let j = i + 1; j < ks.length; j++) {
        const a = L.items[ks[i]], b = L.items[ks[j]];
        if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) out.push(`${ks[i]}/${ks[j]} overlap`);
      }
    for (const [k, b] of Object.entries(L.items)) {
      if (b.b > L.status.t + 0.5) out.push(`${k} on the status bar`);
      if (b.l < -0.5 || b.r > L.w + 0.5 || b.t < -0.5) out.push(`${k} off screen`);
    }
    const hb = L.items.hotbar;
    if (!hb) out.push('no hotbar');
    else if (Math.abs((hb.l + hb.r) / 2 - L.w / 2) > 3) out.push('hotbar not centred');
    return out;
  };

  await page.goto(`${base}?fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3 && window.__octabrixInput, null, { timeout: 120000 });
  await ev(() => {
    localStorage.removeItem('octabrix.touchLayout.v1');
    window.__octabrix.setTool('move');
  });
  await page.touchscreen.tap(size.w / 2, size.h / 2); // the first touch shows the controls
  await frames(3);
  await tapSel('.tc-play');
  await page.waitForFunction(() => document.body.classList.contains('playing'), null, { timeout: 30000 });
  await frames(8);

  const L0 = await layout();
  const p0 = problems(L0);
  check(`${size.name} ${size.w}x${size.h}: empty hands`, p0.length === 0 && !L0.items.attack, p0.join(', ') || (L0.items.attack ? 'Attack shown unarmed' : ''));
  await page.screenshot({ path: `${outDir}/${size.name}-unarmed.png` });

  let saberShot = false;
  let tallShot = false;
  for (const set of ['build', 'weapons']) {
    const n = await ev(() => document.querySelectorAll('#hotbar .slot').length);
    const bad = [];
    for (let i = 0; i < n; i++) {
      await tapSel('#hotbar .slot', i);
      await frames(3);
      const L = await layout();
      const p = problems(L);
      if (!L.items.attack) p.push('no Attack with an item in hand');
      if (p.length) bad.push(`#${i + 1} (${L.held}): ${p.join(', ')}`);
      if (!saberShot && L.items.kick) {
        saberShot = true;
        await page.screenshot({ path: `${outDir}/${size.name}-saber.png` });
      }
      if (!tallShot && L.held === 'place') {
        tallShot = true;
        await page.screenshot({ path: `${outDir}/${size.name}-placer.png` });
      }
      await tapSel('#hotbar .slot', i); // put it away
    }
    check(`${size.name}: every ${set} item in hand (${n})`, bad.length === 0, bad.join(' | '));
    if (set === 'build') await tapSel('.tc-swap');
  }
  // controls sized up (Customize > Size): the top row wraps; the scoreboard still sits under it
  await tapSel('#hotbar .slot', 0);
  await ev(() => document.getElementById('touch-ui').style.setProperty('--tc-scale', '1.6'));
  await frames(6);
  const LB = await layout();
  const sb = LB.items.scores, tr = LB.items.top;
  check(`${size.name}: controls at 1.6x, scoreboard under the top row`, !!sb && !!tr && sb.t >= tr.b && !(sb.l < tr.r && tr.l < sb.r && sb.t < tr.b), JSON.stringify({ top: tr, scores: sb }));
  if (size.name === 'phone') await page.screenshot({ path: `${outDir}/${size.name}-big-controls.png` });
  check(`${size.name}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

await browser.close();
await server.close();
console.log(fail ? `${fail} FAILED, ${pass} passed` : `all ${pass} passed`);
process.exit(fail ? 1 : 0);
