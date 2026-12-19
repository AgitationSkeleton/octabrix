// Headless test of the touch controls on a phone in landscape (client/src/input/touch.ts,
// touchLayout.ts): the building row (Turn back, Tip, Flip, Group, Fine, Cancel), the play buttons
// (View, Aim, Scores), and customizing (drag, hide, size, left-handed, reset, kept after a reload).
// Touches are CDP touch events in a touch-enabled context; no desktop input. One browser.
//
//   npx vite build --outDir dist-t && OCTABRIX_DIST=dist-t node scripts/touchtest.mjs [renderDir]
//   (default render folder: ../review/renders/touch)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/touch');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 6041), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
};
const errors = [];

try {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  // no real gamepad: it would switch the input type away from touch
  await ctx.addInitScript(() => (navigator.getGamepads = () => []));
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
  const box = (sel) =>
    ev((sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, display: cs.display, visible: cs.display !== 'none' && r.width > 0 };
    }, sel);
  /** Visible boxes of the HUD pieces, the status bar, and whether a hotbar slot is in hand. */
  const layout = () =>
    ev(() => {
      const r = (s) => {
        const e = document.querySelector(s);
        if (!e || getComputedStyle(e).display === 'none') return null;
        const b = e.getBoundingClientRect();
        return b.width ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null;
      };
      const items = { hotbar: r('#hotbar'), health: r('#healthbar'), stick: r('.tc-stick'), top: r('.tc-top'), jump: r('.tc-jump'), attack: r('.tc-attack'), up: r('.tc-up'), down: r('.tc-down'), build: r('.tc-build'), panel: r('#panel'), toolbar: r('#toolbar') };
      for (const k of Object.keys(items)) if (!items[k]) delete items[k];
      return { items, status: r('#statusbar'), w: innerWidth, armed: !!document.querySelector('#hotbar .slot.active') };
    });
  const overlaps = (items) => {
    const out = [];
    const ks = Object.keys(items);
    for (let i = 0; i < ks.length; i++)
      for (let j = i + 1; j < ks.length; j++) {
        const a = items[ks[i]], b = items[ks[j]];
        if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) out.push(`${ks[i]}/${ks[j]}`);
      }
    return out;
  };
  const onStatus = (L) => Object.entries(L.items).filter(([, b]) => b.b > L.status.t + 0.5).map(([k]) => k);
  const tapSel = async (sel) => {
    const b = await box(sel);
    if (!b) throw new Error(`no ${sel}`);
    await page.touchscreen.tap(b.x, b.y);
    await frames(3);
  };
  const shot = async (name) => {
    await frames(4);
    await page.screenshot({ path: `${outDir}/${name}.png`, timeout: 120000 });
  };
  const boot = async () => {
    await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3 && window.__octabrixInput, null, { timeout: 120000 });
  };

  await page.goto(`${base}?fresh=1`);
  await boot();
  await ev(() => {
    localStorage.removeItem('octabrix.touchLayout.v1');
    const o = window.__octabrix;
    o.setTool('place');
    o.setCam(40, 22, -40, 0, -89);
  });
  await page.touchscreen.tap(420, 250); // the first touch shows the controls (and places a brick)
  await frames(4);

  // ---- editor: the building row ----
  const row = await box('.tc-build');
  check('editor, building set: the building row shows', row?.visible, JSON.stringify(row));
  const m0 = await ev(() => JSON.stringify(window.__octabrix.tools.placerM));
  await tapSel('.tc-tip');
  const m1 = await ev(() => JSON.stringify(window.__octabrix.tools.placerM));
  check('Tip turns the brick in hand onto its side', m1 !== m0);
  await tapSel('.tc-flip');
  const m2 = await ev(() => JSON.stringify(window.__octabrix.tools.placerM));
  check('Flip turns it upside down', m2 !== m1);
  await tapSel('.tc-tip');
  await tapSel('.tc-rotback');
  check('Turn < turns it the other way', (await ev(() => JSON.stringify(window.__octabrix.tools.placerM))) !== m2);
  // only what works for the tool shows: the Placer has no Fine; the Painter's Group is Pick
  const placeRow = await ev(() => ['.tc-fine', '.tc-group', '.tc-tip'].map((s) => getComputedStyle(document.querySelector(s)).display !== 'none'));
  await ev(() => window.__octabrix.setTool('paint'));
  await frames(3);
  const paintRow = await ev(() => ({ tip: getComputedStyle(document.querySelector('.tc-tip')).display !== 'none', group: document.querySelector('.tc-group').textContent }));
  check('building row: only the buttons that work for the tool (Placer: no Fine; Painter: Pick, no Tip)', !placeRow[0] && !placeRow[1] && placeRow[2] && !paintRow.tip && paintRow.group === 'Pick', JSON.stringify({ placeRow, paintRow }));
  await ev(() => window.__octabrix.setTool('stretch'));
  await frames(3);
  await tapSel('.tc-fine');
  const fine = await ev(() => ({ snap: window.__octabrix.tools.fineSnap, on: document.querySelector('.tc-fine').classList.contains('on') }));
  check('Fine latches 0.2-stud steps (like Alt)', fine.snap && fine.on, JSON.stringify(fine));
  await tapSel('.tc-fine');
  check('Fine again lets go', !(await ev(() => window.__octabrix.tools.fineSnap)));
  // Group: one-shot Shift. Copier on a two-brick stack: the copy holds both
  await ev(() => {
    const o = window.__octabrix;
    o.setTool('copy');
  });
  await frames(3);
  await tapSel('.tc-group');
  const groupOn = await ev(() => document.querySelector('.tc-group').classList.contains('on'));
  await page.touchscreen.tap(420, 250);
  await frames(4);
  const after = await ev(() => ({ on: document.querySelector('.tc-group').classList.contains('on'), stamp: window.__octabrix.tools.stamp ? window.__octabrix.tools.stamp.bricks?.length ?? 1 : 0 }));
  check('Group latches, then lets go after one use (like Shift + click)', groupOn && !after.on, JSON.stringify({ groupOn, ...after }));
  await shot('touch-editor-building-row');

  // the editor has only building tools: no Set button (weapons are for play mode)
  await ev(() => window.__octabrix.setTool('delete'));
  const swapE = await box('.tc-swap');
  check('editor: no Set button (weapons only in play)', !swapE?.visible, JSON.stringify(swapE));
  // every tool on the tool bar, on screen (none scrolled out of sight)
  const tb = await ev(() => [...document.querySelectorAll('#toolbar .tool')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => {
    const r = b.getBoundingClientRect();
    return { t: b.dataset.tool, in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
  }));
  check('editor: all 9 tools on the tool bar, all on screen', tb.length === 9 && tb.every((x) => x.in), JSON.stringify(tb.filter((x) => !x.in)));
  // the tool in use shows its options without the brick panel; Turn says what it does
  const opts = {};
  for (const [tool, group, label] of [['paint', '.color-group', 'Colour'], ['place', '.type-group', 'Turn'], ['stretch', '.stretch-group', 'Mode'], ['move', '.move-group', 'Mode'], ['surface', '.surface-group', 'Surface'], ['delete', null, null]]) {
    await ev((t) => window.__octabrix.setTool(t), tool);
    await frames(3);
    opts[tool] = await ev(([group]) => {
      const p = document.getElementById('panel');
      const shown = (e) => !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0;
      const rot = document.querySelector('.tc-rotate');
      return { box: shown(p) && (!group || shown(p.querySelector(group))), turn: shown(rot) ? rot.textContent.trim() : null };
    }, [group]);
    opts[tool].want = { box: !!group, turn: label };
  }
  const bad = Object.entries(opts).filter(([, v]) => v.box !== v.want.box || v.turn !== v.want.turn);
  check('editor: each tool shows its options box and a Turn label saying what it does', bad.length === 0, JSON.stringify(bad));
  await ev(() => window.__octabrix.setTool('paint'));
  await frames(3);
  await shot('touch-editor-paint');
  const LO = await layout();
  check('editor, Painter: its colour box clear of every control', onStatus(LO).length === 0 && overlaps(LO.items).length === 0, JSON.stringify({ onStatus: onStatus(LO), overlaps: overlaps(LO.items) }));
  // the menu bar's menus are reachable: Editor Menus in the game menu
  await ev(() => window.__octabrixInput.openGameMenu());
  await frames(3);
  const em = await ev(() => {
    document.querySelector('#game-menu [data-item="editor-menus"]')?.click();
    const acts = [...document.querySelectorAll('#editor-menus [data-action]')].map((b) => b.dataset.action);
    document.getElementById('editor-menus')?.remove();
    return acts;
  });
  check('editor: Editor Menus offers the menu bar (New, Save to My Levels, Publish, ...)', ['new', 'save-slot', 'publish', 'open', 'undo'].every((a) => em.includes(a)), `${em.length} actions`);
  await ev(() => window.__octabrix.setTool('delete'));
  await frames(3);
  // the editor camera is piloted first person: a one-finger drag turns it where it is, never orbits
  const c0 = await ev(() => window.__octabrix.camPose());
  await touch('touchStart', [[520, 200]]);
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[520 - k * 20, 200 + k * 4]]);
  await touch('touchEnd', []);
  await frames(3);
  const c1 = await ev(() => window.__octabrix.camPose());
  const moved = Math.hypot(c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]);
  check('editor: one-finger drag turns the camera in place (no orbit)', moved < 0.01 && Math.abs(c1[3] - c0[3]) > 0.2, `moved ${moved.toFixed(3)}, yaw ${c0[3].toFixed(2)} -> ${c1[3].toFixed(2)}`);
  const LE = await layout();
  check('editor: no control on the status bar, none overlapping', onStatus(LE).length === 0 && overlaps(LE.items).length === 0, JSON.stringify({ onStatus: onStatus(LE), overlaps: overlaps(LE.items) }));

  // ---- play mode: View, Aim, Scores ----
  await tapSel('.tc-play');
  await page.waitForFunction(() => document.body.classList.contains('playing'), null, { timeout: 30000 });
  await frames(6);
  const pv = { view: await box('.tc-view'), aim: await box('.tc-shoulder'), scores: await box('.tc-scores') };
  check('play: View, Aim and Scores buttons show', pv.view?.visible && pv.aim?.visible && pv.scores?.visible, JSON.stringify(Object.fromEntries(Object.entries(pv).map(([k, v]) => [k, v?.visible]))));
  await tapSel('.tc-view');
  await frames(4);
  const fp = await ev(() => window.__octabrix.playState().firstPerson);
  await tapSel('.tc-view');
  await frames(4);
  const tp = await ev(() => window.__octabrix.playState().firstPerson);
  check('View switches to first person and back', fp === true && tp === false, `${fp} -> ${tp}`);
  await tapSel('.tc-shoulder');
  await frames(6);
  const aimOn = await ev(() => document.body.classList.contains('centre-aim') && getComputedStyle(document.getElementById('fp-crosshair')).display !== 'none');
  await shot('touch-play-shoulder');
  await tapSel('.tc-shoulder');
  await frames(4);
  check('Aim: the over-the-shoulder view with a centre crosshair', aimOn);
  const sb0 = await ev(() => window.__octabrix.scoreboard.board.collapsed);
  await tapSel('.tc-scores');
  const sb1 = await ev(() => window.__octabrix.scoreboard.board.collapsed);
  await tapSel('.tc-scores');
  check('Scores shows / hides the scoreboard', sb0 !== sb1, `${sb0} -> ${sb1}`);
  // (on touch, Chat is a button in the top row; the floating one is hidden)
  const chat = await box('.tc-chat');
  const hot = await box('#hotbar');
  const overlap = chat && hot && Math.abs(chat.x - hot.x) < (chat.w + hot.w) / 2 && Math.abs(chat.y - hot.y) < (chat.h + hot.h) / 2;
  check('Chat button shows in the touch top row, clear of the hotbar', chat?.visible && !overlap, JSON.stringify({ chat, hot }));
  // ---- play HUD: hotbar centred along the bottom, health clear of it, nothing on the status bar
  const LP = await layout();
  const hb = LP.items.hotbar;
  check('play: the hotbar is centred along the bottom', hb && Math.abs((hb.l + hb.r) / 2 - LP.w / 2) < 3 && LP.status.t - hb.b < 16, JSON.stringify({ hb, status: LP.status.t }));
  check('play: no control on the status bar, none overlapping', onStatus(LP).length === 0 && overlaps(LP.items).length === 0, JSON.stringify({ onStatus: onStatus(LP), overlaps: overlaps(LP.items) }));
  check('play: no Attack button with empty hands', !LP.armed && !LP.items.attack, JSON.stringify({ armed: LP.armed, attack: LP.items.attack }));
  await tapSel('#hotbar .slot');
  await frames(3);
  const LA = await layout();
  check('play: Attack shows with something in hand', LA.armed && !!LA.items.attack, JSON.stringify({ armed: LA.armed, attack: !!LA.items.attack }));
  check('play, armed: still nothing overlapping', onStatus(LA).length === 0 && overlaps(LA.items).length === 0, JSON.stringify({ onStatus: onStatus(LA), overlaps: overlaps(LA.items) }));
  await shot('touch-play-armed');
  await tapSel('#hotbar .slot.active'); // put it away again
  await frames(3);
  // a building tool in hand in play: the building row is back
  await ev(() => window.__octabrix.selectSlot?.('place'));
  await frames(4);

  // ---- customizing ----
  await ev(() => window.__octabrixInput.customizeTouch());
  await frames(3);
  const panel = await box('#tc-custom');
  check('Customize opens the panel', panel?.visible);
  await shot('touch-customize');
  // controls do nothing while customizing: a touch on Jump moves it instead of jumping
  const jb = await box('.tc-jump');
  await tapSel('#tc-custom .tc-show'); // fold the panel away to reach the buttons
  await touch('touchStart', [[jb.x, jb.y]]);
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[jb.x - k * 40, jb.y - k * 20]]);
  const jumpHeld = await ev(() => window.__octabrixInput.touchState()?.jump);
  await touch('touchEnd', []);
  await frames(3);
  const jb2 = await box('.tc-jump');
  check('drag moves a control, and it does not act while customizing', Math.abs(jb2.x - (jb.x - 240)) < 6 && Math.abs(jb2.y - (jb.y - 120)) < 6 && !jumpHeld, `${Math.round(jb.x)},${Math.round(jb.y)} -> ${Math.round(jb2.x)},${Math.round(jb2.y)}, jump ${jumpHeld}`);
  await tapSel('#tc-custom .tc-show'); // the panel back
  // hide Duck, bigger, left-handed
  await ev(() => {
    const cb = document.querySelector('#tc-custom input[data-ctl="alt"]');
    cb.checked = false;
    cb.dispatchEvent(new Event('change'));
    const [size] = document.querySelectorAll('#tc-custom input[type=range]');
    size.value = '1.4';
    size.dispatchEvent(new Event('input'));
    const mirror = document.querySelector('#tc-custom input[type=checkbox]:not([data-ctl])');
    mirror.checked = true;
    mirror.dispatchEvent(new Event('change'));
  });
  await frames(3);
  await ev(() => [...document.querySelectorAll('#tc-custom button')].find((b) => b.textContent === 'Done').click());
  await frames(4);
  const after2 = { duck: await box('.tc-alt'), stick: await box('.tc-stick'), scale: await ev(() => getComputedStyle(document.getElementById('touch-ui')).getPropertyValue('--tc-scale').trim()) };
  check('hidden control stays hidden after Done', !after2.duck?.visible, JSON.stringify(after2.duck));
  check('left-handed: the stick moves to the right side', after2.stick.x > 844 / 2, `stick x ${Math.round(after2.stick.x)}`);
  check('size applies', after2.scale === '1.4', after2.scale);
  await shot('touch-customized-play');

  // kept after a reload
  await page.reload();
  await boot();
  await page.touchscreen.tap(420, 250);
  await frames(4);
  // (the editor: Jump and Duck are play buttons, so their placement is read from the elements' style)
  const kept = await ev(() => {
    const j = document.querySelector('.tc-jump');
    const s = document.querySelector('.tc-stick').getBoundingClientRect();
    return { placed: j.classList.contains('tc-placed'), left: parseFloat(j.style.left) / 100 * innerWidth, duckHidden: document.querySelector('.tc-alt').classList.contains('tc-hidden'), stick: s.left + s.width / 2 };
  });
  check('layout kept after a reload (moved Jump, hidden Kick, left-handed)', kept.placed && Math.abs(kept.left - jb2.x) < 6 && kept.duckHidden && kept.stick > 844 / 2, JSON.stringify(kept));
  // Reset
  await ev(() => window.__octabrixInput.customizeTouch());
  await frames(2);
  await ev(() => [...document.querySelectorAll('#tc-custom button')].find((b) => b.textContent === 'Reset').click());
  await ev(() => [...document.querySelectorAll('#tc-custom button')].find((b) => b.textContent === 'Done').click());
  await frames(3);
  const reset = { stick: await box('.tc-stick'), saved: await ev(() => JSON.parse(localStorage.getItem('octabrix.touchLayout.v1') || '{}')) };
  check('Reset puts everything back', reset.stick.x < 844 / 2 && Object.keys(reset.saved.pos ?? {}).length === 0 && !reset.saved.mirror, JSON.stringify({ x: Math.round(reset.stick.x), saved: reset.saved }));
  // the touch help offers it too
  await ev(() => window.__octabrixInput.openHelp('touch'));
  await frames(2);
  check('touch help has Customize Touch Controls', !!(await ev(() => document.querySelector('[data-action="customize-touch"]'))));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.httpServer.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
