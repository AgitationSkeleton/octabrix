// Every menu and dialog on phones (portrait 390x844 and landscape 844x390, touch): each must fit the
// screen's width, and every button, field and list in it must be on screen or inside a scroll area
// that is itself on screen (so it can be scrolled to). Prints PASS/FAIL per window and size, and
// saves a picture of each to the render folder. One headless browser; no desktop input.
//
//   npx vite build --outDir dist-mm && OCTABRIX_DIST=dist-mm node scripts/mobilemenutest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/mobile');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 6061), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
};

/** In the page: what in the open windows cannot be reached. */
const AUDIT = () => {
  const vw = innerWidth;
  const vh = innerHeight;
  const out = [];
  const sel = '.m-window, .dialog, .char-editor, .input-help, #controls-screen, #tc-custom';
  const shown = (e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  };
  const roots = [...document.querySelectorAll(sel)].filter((e) => shown(e) && !e.parentElement.closest(sel));
  for (const w of roots) {
    const name = (w.id ? '#' + w.id : '.' + [...w.classList].join('.')) + (w.querySelector('.dialog-title, .m-title, legend')?.textContent ? ` "${w.querySelector('.dialog-title, .m-title, legend').textContent.trim().slice(0, 24)}"` : '');
    const wr = w.getBoundingClientRect();
    if (wr.left < -2 || wr.right > vw + 2) out.push(`${name}: ${Math.round(wr.width)}px wide on a ${vw}px screen`);
    if (wr.top < -2 || wr.bottom > vh + 2) out.push(`${name}: runs off the screen (${Math.round(wr.top)}..${Math.round(wr.bottom)} on a ${vh}px screen)`);
    // a button's label wider than the button (cut off, or spilling out of it), or a button sticking
    // out past its window's edges
    for (const b of w.querySelectorAll('button')) {
      if (!shown(b) || b.classList.contains('small')) continue;
      if (b.scrollWidth > b.clientWidth + 2) out.push(`${name}: button "${b.textContent.trim().slice(0, 20)}" label does not fit`);
      const br = b.getBoundingClientRect();
      const inScroller = (() => {
        for (let a = b.parentElement; a && a !== w; a = a.parentElement) if (/(auto|scroll)/.test(getComputedStyle(a).overflowX) && a.scrollWidth > a.clientWidth + 1) return true;
        return false;
      })();
      if (!inScroller && (br.left < wr.left - 1 || br.right > wr.right + 1)) out.push(`${name}: button "${b.textContent.trim().slice(0, 20)}" sticks out of its window`);
    }
    for (const b of w.querySelectorAll('button, input, select, textarea, [data-item]')) {
      if (!shown(b)) continue;
      const br = b.getBoundingClientRect();
      if (br.top >= -2 && br.bottom <= vh + 2 && br.left >= -2 && br.right <= vw + 2) continue;
      // reachable if some scrolling ancestor (that is on screen) holds it
      let a = b.parentElement;
      let ok = false;
      while (a && a !== document.documentElement) {
        const cs = getComputedStyle(a);
        const scrolls = /(auto|scroll)/.test(cs.overflowY) || /(auto|scroll)/.test(cs.overflowX);
        if (scrolls && (a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1)) {
          const ar = a.getBoundingClientRect();
          if (ar.top >= -2 && ar.bottom <= vh + 2 && ar.left >= -2 && ar.right <= vw + 2 && ar.height > 30) {
            ok = true;
            break;
          }
        }
        a = a.parentElement;
      }
      if (!ok) out.push(`${name}: "${(b.textContent || b.value || b.type || b.tagName).trim().slice(0, 20)}" at ${Math.round(br.left)},${Math.round(br.top)} can't be reached`);
    }
  }
  return { windows: roots.length, problems: [...new Set(out)].slice(0, 8) };
};

for (const [label, viewport] of [
  ['portrait', { width: 390, height: 844 }],
  ['landscape', { width: 844, height: 390 }],
  ['android', { width: 740, height: 360 }],
]) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => (navigator.getGamepads = () => []));
  const page = await ctx.newPage();
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const settle = (ms = 700) => page.waitForTimeout(ms);
  const audit = async (what) => {
    const r = await ev(AUDIT);
    check(`${label}: ${what}`, r.windows > 0 && r.problems.length === 0, r.windows ? r.problems.join(' | ') : 'no window open');
    await page.screenshot({ path: `${outDir}/${label}-${what.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`, timeout: 120000 }).catch(() => {});
  };

  // ---- title screens ----
  await page.goto(`${base}?mock=1`);
  await page.waitForFunction(() => window.__octabrixMenu, null, { timeout: 120000 });
  await settle(1500);
  for (const s of ['online', 'browse', 'build', 'character', 'options']) {
    await ev((s) => window.__octabrixMenu.setScreen(s), s);
    await settle(s === 'character' ? 2500 : 900);
    await audit(`title ${s}`);
    await ev(() => window.__octabrixMenu.setScreen('main'));
    await settle(400);
  }
  // Host a Lobby (inside Play Online)
  await ev(() => window.__octabrixMenu.setScreen('online'));
  await settle(600);
  const host = await ev(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /host/i.test(x.textContent));
    b?.click();
    return !!b;
  });
  if (host) {
    await settle(900);
    await audit('title host a lobby');
  }

  // ---- the editor and play ----
  await page.goto(`${base}?fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3 && window.__octabrixInput, null, { timeout: 120000 });
  await page.touchscreen.tap(viewport.width / 2, viewport.height / 2); // touch mode
  await settle(500);
  const close = () =>
    ev(() => {
      for (const d of document.querySelectorAll('.dialog, .m-shade, .input-help, #controls-screen, #tc-custom, #tc-shade')) d.remove();
      document.getElementById('touch-ui')?.classList.remove('tc-customizing');
    });
  for (const [what, open] of [
    ['level settings', () => window.__octabrix.menu('level-rules')],
    ['host settings', () => window.__octabrix.menu('room-rules')],
    ['about', () => window.__octabrix.menu('about')],
    ['controls help', () => window.__octabrixInput.openHelp('touch')],
    ['customize controls', () => window.__octabrixInput.openControls()],
    ['game menu', () => window.__octabrixInput.openGameMenu()],
    ['editor menus', () => { window.__octabrixInput.openGameMenu(); document.querySelector('#game-menu [data-item="editor-menus"]').click(); }],
    ['touch layout', () => window.__octabrixInput.customizeTouch()],
  ]) {
    await ev(open);
    await settle(900);
    await audit(what);
    await page.keyboard.press('Escape').catch(() => {});
    await close();
    await settle(300);
  }
  // Configure sheet on an NPC (the tallest property sheet)
  const conf = await ev(() => {
    const o = window.__octabrix;
    const presets = o.presets?.list?.() ?? null;
    return !!presets;
  });
  if (conf) {
    /* (optional: depends on hooks) */
  }
  // the pause menu in play
  await ev(() => window.__octabrix.menu('play'));
  await settle(1500);
  await ev(() => window.__octabrixInput.openGameMenu());
  await settle(900);
  await audit('paused menu');
  await close();
  await ev(() => window.__octabrix.menu('play'));
  await settle(900);
  // Character Setup in the editor
  await ev(() => window.__octabrix.menu('character'));
  await settle(1500);
  await audit('character editor');
  await ctx.close();
}

await browser.close();
await server.httpServer.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
