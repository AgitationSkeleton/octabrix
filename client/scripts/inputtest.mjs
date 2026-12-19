// Headless test of gamepad and touch input (client/src/input/). Everything happens inside a
// headless browser page: the gamepad is a stub of navigator.getGamepads that the test sets, and
// touch comes from a touch-enabled browser context (CDP touch events, as a touch screen sends them).
// No desktop input is used. Prints PASS/FAIL per check and saves review renders.
//
//   npx vite build --outDir dist-in && OCTABRIX_DIST=dist-in OCTABRIX_PORT=6001 node scripts/inputtest.mjs [renderDir]
//   (default render folder: ../review/renders/input)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/input');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 6001);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
};
const errors = [];

/** In-page gamepad stub: window.__pad holds the state the test sets. */
const PAD_STUB = () => {
  window.__pad = { connected: false, axes: [0, 0, 0, 0], buttons: new Array(17).fill(0) };
  Object.defineProperty(Navigator.prototype, 'getGamepads', {
    configurable: true,
    value: function () {
      const p = window.__pad;
      if (!p.connected) return [null, null, null, null];
      const pad = {
        id: p.id || 'Test Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)',
        index: 0,
        connected: true,
        mapping: p.mapping ?? 'standard',
        timestamp: performance.now(),
        axes: p.axes.slice(),
        buttons: p.buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })),
      };
      return [pad, null, null, null];
    },
  });
};

const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, L3: 10, R3: 11, Up: 12, Down: 13, Left: 14, Right: 15 };

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(PAD_STUB);
  // (upright phones here play upright on purpose: past the 'turn your phone sideways' screen)
  await page.addInitScript(() => localStorage.setItem('octabrix.allowPortrait.v1', '1'));
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
  const setPad = (fn) => page.evaluate(fn);
  const btn = async (b, v) => page.evaluate(([b, v]) => (window.__pad.buttons[b] = v), [b, v]);
  const axes = async (a) => page.evaluate((a) => (window.__pad.axes = a), a);
  const press = async (b, hold = 2) => {
    await btn(b, 1);
    await frames(hold);
    await btn(b, 0);
    await frames(3);
  };
  const shot = async (name) => {
    await frames(4);
    await page.screenshot({ path: `${outDir}/${name}.png`, timeout: 120000 });
  };
  /** Watch the play state every frame (up to n frames) until `cond` holds; returns that state or the last. */
  const watch = (cond, n = 90) =>
    page.evaluate(
      ([src, n]) =>
        new Promise((r) => {
          const cond = new Function('s', `return (${src})`);
          let k = 0;
          const f = () => {
            const s = window.__octabrix.playState();
            if (cond(s) || ++k >= n) r(s);
            else requestAnimationFrame(f);
          };
          f();
        }),
      [cond, n],
    );
  return { ctx, page, ev, frames, setPad, btn, axes, press, shot, watch };
}

// =============================================================================================
// 1. Gamepad: editor and play mode
// =============================================================================================
{
  const { ctx, page, ev, frames, btn, axes, press, shot, watch } = await newPage();
  await page.goto(`${base}?fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3 && window.__octabrixInput, null, { timeout: 90000 });

  await ev(() => (window.__pad.connected = true));
  await frames(4);
  const ind = await ev(() => {
    const e = document.getElementById('pad-indicator');
    return { shown: !!e && e.style.display !== 'none', text: e?.textContent ?? '', toast: document.getElementById('input-toast')?.textContent ?? '' };
  });
  check('pad: connected controller is shown', ind.shown && /Test Pad/.test(ind.text) && /connected/i.test(ind.toast), `${ind.text.trim()} | ${ind.toast}`);

  // ---- editor: fly, look, place with the centre cursor
  await ev(() => {
    const o = window.__octabrix;
    o.setTool('place');
    o.setCam(40, 22, -40, 0, -89); // straight down at open grass
  });
  await press(B.Down); // any button switches to the gamepad (Down = cancel drag: harmless)
  const kind = await ev(() => ({ kind: window.__octabrixInput.kind, cls: document.body.className, cursor: getComputedStyle(document.getElementById('pad-cursor')).display }));
  check('pad: input switches to gamepad, centre cursor shows in the editor', kind.kind === 'gamepad' && /input-gamepad/.test(kind.cls) && kind.cursor === 'block', JSON.stringify(kind));
  await shot('pad-editor-cursor');
  const n0 = await ev(() => window.__octabrix.world.bricks.size);
  await press(B.RT);
  const n1 = await ev(() => window.__octabrix.world.bricks.size);
  check('pad: RT places a brick at the centre cursor', n1 === n0 + 1, `${n0} -> ${n1}`);
  await press(B.Left); // undo
  const n2 = await ev(() => window.__octabrix.world.bricks.size);
  check('pad: D-pad left undoes', n2 === n0, `${n1} -> ${n2}`);

  // the tools' pick ray starts at the camera: it moves with the fly camera
  await frames(2);
  const before = await ev(() => window.__octabrix.tools.lastRay?.origin?.toArray?.() ?? null);
  await axes([0, -1, 0, 0]);
  await frames(30);
  await axes([0, 0, 0, 0]);
  await frames(3);
  const after = await ev(() => window.__octabrix.tools.lastRay?.origin?.toArray?.() ?? null);
  const flew = before && after ? Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]) : 0;
  check('pad: left stick flies the editor camera', flew > 2, `moved ${flew.toFixed(2)} studs`);

  const yawBefore = await ev(() => window.__octabrixInput.flyYaw());
  await axes([0, 0, 0.7, 0]);
  await frames(3);
  await axes([0, 0, 0, 0]);
  await frames(3);
  const yawAfter = await ev(() => window.__octabrixInput.flyYaw());
  const turned = yawBefore - yawAfter;
  check('pad: right stick turns the camera', turned > 0.05, `yaw ${yawBefore.toFixed(2)} -> ${yawAfter.toFixed(2)}`);

  const t0 = await ev(() => window.__octabrix.tools.current);
  await press(B.RB);
  const t1 = await ev(() => window.__octabrix.tools.current);
  await press(B.LB);
  const t2 = await ev(() => window.__octabrix.tools.current);
  check('pad: bumpers cycle the editor tools', t1 !== t0 && t2 === t0, `${t0} -> ${t1} -> ${t2}`);

  // Mover drag with RT held: lift a brick at the cursor and drop it elsewhere
  await ev(() => {
    const o = window.__octabrix;
    o.setCam(40, 22, -40, 0, -89);
  });
  await frames(2);
  await press(B.RT); // place one to move (tool is place again)
  const placed = await ev(() => [...window.__octabrix.world.bricks.values()].at(-1));
  await ev(() => window.__octabrix.setTool('move'));
  await btn(B.RT, 1);
  await frames(3);
  const dragging = await ev(() => window.__octabrix.tools.dragging);
  await axes([1, 0, 0, 0]);
  await frames(14);
  await axes([0, 0, 0, 0]);
  await btn(B.RT, 0);
  await frames(3);
  const moved = await ev((id) => {
    const b = window.__octabrix.world.bricks.get(id);
    return b ? [b.x, b.z] : null;
  }, placed.id);
  check('pad: hold RT drags a brick with the Mover', dragging && moved && (moved[0] !== placed.x || moved[1] !== placed.z), `drag ${dragging}, ${placed.x},${placed.z} -> ${moved}`);

  // the turn-brick button changes the open tool's option when there is no brick to turn
  await ev(() => {
    const o = window.__octabrix;
    o.setTool('surface');
    o.build.set({ surface: 3 }); // Weld
  });
  await press(B.Up);
  const surf = await ev(() => window.__octabrix.build.surface);
  check('pad: the turn button (Up) cycles the Surface type in the editor', surf === 4, `surface ${surf}`);
  await ev(() => window.__octabrix.setTool('place'));

  // ---- play mode
  await ev(() => {
    const o = window.__octabrix;
    o.setTool('place');
    o.play(true);
    o.teleport(40, o.world.groundHeight(38, -42, 42, -38), -40, 0);
  });
  await frames(10);
  // Y (turn brick) with a building tool in hand and nothing to turn: the tool's option changes
  const slotBefore = await ev(() => window.__octabrix.playState().slot);
  await ev(() => {
    const o = window.__octabrix;
    o.selectSlot('lock');
    o.build.set({ lockMode: 'lock' });
  });
  await frames(3);
  await press(B.Y);
  const lockMode = await ev(() => window.__octabrix.build.lockMode);
  check('pad: Y cycles the Lock tool to Anchor in play mode', lockMode === 'anchor', `lockMode ${lockMode}`);
  await ev((s) => {
    const o = window.__octabrix;
    o.build.set({ lockMode: 'lock' });
    o.selectSlot(s);
  }, slotBefore);
  await frames(3);
  const speed = async (ay, n = 12) => {
    await ev(() => {
      const o = window.__octabrix;
      o.teleport(40, o.world.groundHeight(38, -42, 42, -38), -40, 0);
    });
    await axes([0, ay, 0, 0]);
    await frames(n);
    const s = await ev(() => window.__octabrix.playState());
    await axes([0, 0, 0, 0]);
    await frames(20);
    return { hs: Math.hypot(s.vel[0], s.vel[2]), pos: s.pos };
  };
  const p0 = await ev(() => window.__octabrix.playState().pos);
  const full = await speed(-1);
  const dist = Math.hypot(full.pos[0] - p0[0], full.pos[2] - p0[2]);
  check('pad: left stick moves the player', dist > 3, `moved ${dist.toFixed(1)} studs, speed ${full.hs.toFixed(1)}`);
  const half = await speed(-0.6);
  check('pad: analog movement is scaled (half push ~ half speed)', full.hs > 12 && half.hs > 4 && half.hs < full.hs * 0.7, `full ${full.hs.toFixed(1)}, half ${half.hs.toFixed(1)}`);

  await frames(30);
  await btn(B.A, 1);
  const jumped = await watch('!s.grounded && s.vel[1] > 0');
  await btn(B.A, 0);
  await frames(60);
  check('pad: A jumps', !jumped.grounded && jumped.vel[1] > 0, `vy ${jumped.vel[1].toFixed(1)}`);

  // a Nintendo-style pad is read by label: its A is the right button (index 1), B the bottom one
  await ev(() => (window.__pad.id = 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)'));
  await frames(10);
  await btn(B.B, 1); // position 1 = the button labelled A on a Nintendo pad
  const ninJump = await watch('!s.grounded && s.vel[1] > 0');
  await btn(B.B, 0);
  await frames(60);
  check('pad: on a Nintendo-style pad the A label (right button) jumps', !ninJump.grounded && ninJump.vel[1] > 0, `vy ${ninJump.vel[1].toFixed(1)}`);
  // a Nintendo pad without the standard mapping (native order Y B A X): its A is raw button 2
  await ev(() => { window.__pad.id = 'Core (TM) Wired Controller (Vendor: 20d6 Product: a711)'; window.__pad.mapping = ''; });
  await frames(10);
  await btn(2, 1);
  const natJump = await watch('!s.grounded && s.vel[1] > 0');
  await btn(2, 0);
  await frames(60);
  check('pad: a native-order Nintendo pad jumps with its A (raw button 2)', !natJump.grounded && natJump.vel[1] > 0, `vy ${natJump.vel[1].toFixed(1)}`);
  await ev(() => { window.__pad.mapping = undefined; });
  await ev(() => (window.__pad.id = ''));
  await frames(10);

  const s0 = await ev(() => window.__octabrix.playState().slot);
  await press(B.RB);
  const s1 = await ev(() => window.__octabrix.playState().slot);
  await press(B.RB);
  const s2 = await ev(() => window.__octabrix.playState().slot);
  await press(B.LB);
  await press(B.LB);
  const s3 = await ev(() => window.__octabrix.playState().slot);
  check('pad: bumpers cycle the hotbar', s0 === 'none' && s1 !== 'none' && s2 !== s1 && s3 === 'none', `${s0} -> ${s1} -> ${s2} -> ${s3}`);

  await press(B.Up);
  const set = await ev(() => document.querySelector('#hotbar .set-label')?.textContent);
  check('pad: D-pad up swaps to the weapons bar', set === 'Weapons', set);
  // pick the sword (melee: no reload)
  await ev(() => window.__octabrix.selectSlot('w:tool-sword'));
  await frames(3);
  await btn(B.RT, 1);
  const atk = (await watch('!!s.action')).action;
  await btn(B.RT, 0);
  await frames(40);
  check('pad: RT attacks', !!atk, `action ${atk}`);
  await press(B.Right);
  const next = await ev(() => window.__octabrix.playState().slot);
  await press(B.Left);
  const back = await ev(() => window.__octabrix.playState().slot);
  check('pad: D-pad right / left walk the hotbar', next !== 'w:tool-sword' && back === 'w:tool-sword', `${next} / ${back}`);

  // Start: game menu (paused), D-pad moves the highlight, A presses
  await press(B.Start);
  const m = await ev(() => ({ open: window.__octabrixInput.menuOpen, frozen: !!window.__octabrix.frozen, focus: window.__octabrixInput.focused }));
  const frozen = await ev(() => document.body.classList.contains('playing'));
  await shot('pad-game-menu');
  await press(B.Down);
  const f2 = await ev(() => window.__octabrixInput.focused);
  await press(B.Up);
  const f3 = await ev(() => window.__octabrixInput.focused);
  await press(B.A); // Resume
  const closed = await ev(() => !window.__octabrixInput.menuOpen);
  const jumpAfter = await ev(() => window.__octabrix.playState().vel[1]);
  check('pad: Start opens the game menu with Resume highlighted', m.open && m.focus === 'Resume' && frozen, JSON.stringify(m));
  check('pad: D-pad moves the menu highlight, A presses Resume', f2 !== 'Resume' && f3 === 'Resume' && closed, `${f2} / ${f3} / closed ${closed}`);
  check('pad: the A that closed the menu does not jump', jumpAfter <= 0.01, `vy ${jumpAfter}`);

  await press(B.Back);
  const playing = await ev(() => document.body.classList.contains('playing'));
  check('pad: Back toggles play / edit', !playing);

  // controller help (review render)
  await ev(() => window.__octabrixInput.openHelp('pad'));
  await shot('controller-help');
  await ev(() => document.querySelector('.input-help [data-sub="edit"]').click());
  await shot('controller-help-editor');
  await press(B.B);
  const helpClosed = await ev(() => !document.querySelector('.input-help'));
  check('pad: B closes the controls help', helpClosed);
  await ctx.close();
}

// =============================================================================================
// 2. Gamepad on the title screen menus
// =============================================================================================
{
  const { ctx, page, ev, frames, press, shot } = await newPage();
  await page.goto(`${base}?menutest=1`);
  await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2 && window.__octabrixInput, null, { timeout: 90000 });
  await ev(() => (window.__pad.connected = true));
  await frames(3);
  await press(B.Down); // first press: highlight the first button and move down one
  const f1 = await ev(() => window.__octabrixInput.focused);
  await press(B.Down);
  const f2 = await ev(() => window.__octabrixInput.focused);
  check('menus: D-pad moves the title menu highlight', f1 === 'Browse Levels' && f2 === 'Build a Level', `${f1} / ${f2}`);
  await shot('title-pad-focus');
  await press(B.A);
  const scr = await ev(() => window.__octabrixMenu.screen);
  check('menus: A opens the highlighted menu', scr === 'build', scr);
  await frames(5);
  const f3 = await ev(() => window.__octabrixInput.focused);
  await press(B.Down);
  const f4 = await ev(() => window.__octabrixInput.focused);
  check('menus: focus moves inside a menu window', !!f3 && f4 !== null && f4 !== f3, `${f3} -> ${f4}`);
  await press(B.B);
  const scr2 = await ev(() => window.__octabrixMenu.screen);
  check('menus: B goes back', scr2 === 'main', scr2);
  // Options: the highlighted slider changes with left / right
  await ev(() => window.__octabrixMenu.setScreen('options'));
  await frames(5);
  const vol0 = await ev(() => document.querySelector('.m-options input[type=range]')?.value);
  // the highlight starts on the window's main button (at the bottom); the sliders are in the right
  // column: walk right where that moves the highlight, else up (right on a drop-down changes it)
  const seen = [];
  const focusDesc = () => ev(() => {
    const e = document.querySelector('.pad-focus');
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return `${e.type ?? e.tagName}@${Math.round(r.x)},${Math.round(r.y)}`;
  });
  await press(B.Up);
  for (let k = 0; k < 24; k++) {
    const d0 = await focusDesc();
    seen.push(d0);
    if (d0?.startsWith('range')) break;
    if (!d0?.startsWith('select')) await press(B.Right);
    if ((await focusDesc()) === d0) await press(B.Up);
  }
  console.log('  options focus path:', seen.join(' > '));
  const volA = await ev(() => document.querySelector('.pad-focus')?.value);
  await press(B.Right);
  await press(B.Right);
  const vol1 = await ev(() => document.querySelector('.pad-focus')?.type === 'range' ? document.querySelector('.pad-focus').value : null);
  check('menus: left / right change a highlighted slider', vol1 !== null && vol1 !== volA, `${vol0}: ${volA} -> ${vol1}`);
  await press(B.Start);
  const help = await ev(() => !!document.querySelector('.input-help'));
  check('menus: Start opens the controls on the title', help);
  await press(B.Start);
  await ctx.close();
}

// =============================================================================================
// 3. Touch: phone in portrait, then landscape
// =============================================================================================
{
  const { ctx, page, ev, frames, shot, watch } = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  // (this phone stays upright on purpose: past the 'turn your phone sideways' screen, as Play anyway does)
  await ctx.addInitScript(() => localStorage.setItem('octabrix.allowPortrait.v1', '1'));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  const centreOf = (sel) =>
    ev((sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }, sel);

  await page.goto(`${base}?fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3 && window.__octabrixInput, null, { timeout: 90000 });
  const hidden = await ev(() => getComputedStyle(document.getElementById('touch-ui')).display);
  await ev(() => {
    const o = window.__octabrix;
    o.setTool('place');
    o.setCam(40, 22, -40, 0, -89);
  });
  await frames(3);
  const n0 = await ev(() => window.__octabrix.world.bricks.size);
  await page.touchscreen.tap(195, 500);
  await frames(4);
  const n1 = await ev(() => window.__octabrix.world.bricks.size);
  const shown = await ev(() => ({ kind: window.__octabrixInput.kind, display: getComputedStyle(document.getElementById('touch-ui')).display }));
  check('touch: controls stay hidden until the first touch', hidden === 'none' && shown.kind === 'touch' && shown.display === 'block', `${hidden} -> ${JSON.stringify(shown)}`);
  check('touch: tap places a brick with the Placer', n1 === n0 + 1, `${n0} -> ${n1}`);
  await ev(() => window.__octabrix.setTool('delete'));
  await page.touchscreen.tap(195, 500);
  await frames(3);
  const n2 = await ev(() => window.__octabrix.world.bricks.size);
  check('touch: tap uses the current tool (Deleter)', n2 === n0, `${n1} -> ${n2}`);

  // two fingers pan, pinch zooms (editor)
  await ev(() => window.__octabrix.setCam(40, 22, -40, 0, -30));
  await frames(2);
  const ray0 = await ev(() => window.__octabrix.tools.lastRay.origin.toArray());
  await touch('touchStart', [[150, 400], [250, 400]]);
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[150 - k * 10, 400 + k * 12], [250 + k * 10, 400 + k * 12]]);
  await touch('touchEnd', []);
  await frames(3);
  await ev(() => window.__octabrixInput && window.__octabrix.hover(195, 422));
  const ray1 = await ev(() => window.__octabrix.tools.lastRay.origin.toArray());
  const panned = Math.hypot(ray1[0] - ray0[0], ray1[1] - ray0[1], ray1[2] - ray0[2]);
  const under = await ev(() => [[150, 400], [250, 400]].map(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.id ? '#' + e.id : e.tagName + '.' + e.className) : null; }).join(' / '));
  check('touch: two fingers pan / pinch the editor camera', panned > 0.5, `moved ${panned.toFixed(2)}; under the fingers: ${under}`);
  await ev(() => {
    window.__octabrix.setTool('place');
    window.__octabrix.setCam(22, 14, 30, 25, -18);
  });
  await shot('touch-phone-editor');
  const panelBtn = await centreOf('.tc-panel');
  await page.touchscreen.tap(...panelBtn);
  await frames(3);
  const panelOpen = await ev(() => getComputedStyle(document.getElementById('panel')).display);
  check('touch: Brick button shows the brick panel', panelOpen === 'block', panelOpen);
  await shot('touch-phone-editor-panel');
  await page.touchscreen.tap(...panelBtn);

  // ---- play mode
  await ev(() => {
    const o = window.__octabrix;
    o.play(true);
    o.teleport(40, o.world.groundHeight(38, -42, 42, -38), -40, 0);
  });
  await frames(10);
  await shot('touch-phone-play');
  const stick = await centreOf('.tc-stick');
  const p0 = await ev(() => window.__octabrix.playState().pos);
  await touch('touchStart', [stick]);
  await touch('touchMove', [[stick[0], stick[1] - 70]]);
  await frames(40);
  const mid = await ev(() => window.__octabrix.playState());
  await shot('touch-phone-play-moving');
  await touch('touchEnd', []);
  await frames(20);
  const moved = Math.hypot(mid.pos[0] - p0[0], mid.pos[2] - p0[2]);
  check('touch: the left stick moves the player', moved > 3, `moved ${moved.toFixed(1)} studs, speed ${Math.hypot(mid.vel[0], mid.vel[2]).toFixed(1)}`);

  const jb = await centreOf('.tc-jump');
  await touch('touchStart', [jb]);
  const j = await watch('!s.grounded && s.vel[1] > 0');
  await touch('touchEnd', []);
  await frames(60);
  check('touch: Jump button jumps', !j.grounded && j.vel[1] > 0, `vy ${j.vel[1].toFixed(1)}`);

  // hotbar: tap the set button for weapons, then a slot
  await page.touchscreen.tap(...(await centreOf('.tc-swap')));
  await frames(3);
  const slotPos = await ev(() => {
    const items = [...document.querySelectorAll('#hotbar .slot')];
    const b = items.find((x) => x.title === 'Sword') ?? items[0];
    const r = b.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2, b.title];
  });
  await page.touchscreen.tap(slotPos[0], slotPos[1]);
  await frames(3);
  const slot = await ev(() => window.__octabrix.playState().slot);
  check('touch: hotbar slots are tappable', slot.startsWith('w:'), `${slotPos[2]} -> ${slot}`);
  await shot('touch-phone-play-weapon');
  const ab = await centreOf('.tc-attack');
  await touch('touchStart', [ab]);
  const atk = (await watch('!!s.action')).action;
  await touch('touchEnd', []);
  await frames(40);
  check('touch: Attack button attacks', !!atk, `action ${atk}`);

  // pinch zooms the play camera
  const zoom0 = await ev(() => window.__octabrixInput.playCamDist());
  await touch('touchStart', [[150, 300], [240, 300]]);
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[150 - k * 12, 300 - k * 4], [240 + k * 12, 300 + k * 4]]);
  await touch('touchEnd', []);
  await frames(3);
  const zoom1 = await ev(() => window.__octabrixInput.playCamDist());
  check('touch: pinch zooms the play camera', zoom1 < zoom0 - 1, `${zoom0.toFixed(1)} -> ${zoom1.toFixed(1)}`);

  // landscape phone
  await page.setViewportSize({ width: 844, height: 390 });
  await frames(6);
  await shot('touch-landscape-play');
  await ev(() => window.__octabrix.play(false));
  await frames(6);
  await shot('touch-landscape-editor');
  // tablet portrait
  await page.setViewportSize({ width: 768, height: 1024 });
  await frames(6);
  await shot('touch-tablet-editor');
  // help on a phone
  await page.setViewportSize({ width: 390, height: 844 });
  await ev(() => window.__octabrixInput.openHelp('touch'));
  await shot('touch-help-phone');
  await ev(() => document.querySelector('.input-help')?.remove());
  // game menu from the touch bar
  await page.touchscreen.tap(...(await centreOf('.tc-menu')));
  await frames(3);
  const gm = await ev(() => window.__octabrixInput.menuOpen);
  check('touch: Menu button opens the game menu', gm);
  await shot('touch-phone-game-menu');
  await ctx.close();
}

// ---- touch on the title (phone): menus usable
{
  const { ctx, page, ev, frames, shot } = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  await page.goto(`${base}?menutest=1`);
  await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2, null, { timeout: 90000 });
  await page.waitForFunction(() => window.__octabrixMenu.logo.state === 'ready', null, { timeout: 60000 }).catch(() => {});
  await shot('touch-phone-title');
  const b = await ev(() => {
    const e = document.querySelector('[data-menu="options"]');
    const r = e.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2, r.height];
  });
  await page.touchscreen.tap(b[0], b[1]);
  await frames(4);
  const scr = await ev(() => window.__octabrixMenu.screen);
  check('touch: title menu buttons work by tap (big targets)', scr === 'options' && b[2] >= 34, `${scr}, button ${b[2].toFixed(0)} px high`);
  await shot('touch-phone-options');
  await ctx.close();
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
