// Headless test of rebindable controls (client/src/input/actions.ts, controlsScreen.ts): the
// defaults match the old fixed keys, the Controls window rebinds a play key, an editor key and a
// gamepad button (stubbed navigator.getGamepads, as inputtest does), flags and swaps conflicts,
// resets a category, keeps the bindings across a reload, and the help / status tips show the new
// keys. Everything happens inside the headless page (CDP keyboard / mouse events and DOM clicks);
// no desktop input. Prints PASS/FAIL per check and saves screenshots of the Controls window.
//
//   npx vite build --outDir dist-rb && OCTABRIX_DIST=dist-rb OCTABRIX_PORT=6501 node scripts/rebindtest.mjs [renderDir]
//   (default render folder: ../review/renders/controls)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/controls');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 6501);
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
        mapping: 'standard',
        timestamp: performance.now(),
        axes: p.axes.slice(),
        buttons: p.buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })),
      };
      return [pad, null, null, null];
    },
  });
};
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9 };

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.addInitScript(PAD_STUB);
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const btn = (b, v) => page.evaluate(([b, v]) => (window.__pad.buttons[b] = v), [b, v]);
const shot = async (name) => {
  await frames(3);
  await page.screenshot({ path: `${outDir}/${name}.png`, timeout: 120000 });
};
const ready = () => page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3 && window.__octabrixInput && window.__octabrixBindings, null, { timeout: 90000 });
const kb = (id) => ev((id) => window.__octabrixBindings.keysOf(id), id);
const pb = (id, layout = 'standard') => ev(([id, l]) => window.__octabrixBindings.padOf(id, l), [id, layout]);
const slotSel = (id, col, slot) => `.cb-slot[data-action="${id}"][data-col="${col}"][data-slot="${slot}"]`;
const slotText = (id, col, slot) => ev((s) => document.querySelector(s)?.textContent ?? null, slotSel(id, col, slot));
const clickSlot = (id, col, slot) => page.click(slotSel(id, col, slot));
const openControls = async () => {
  await ev(() => window.__octabrixInput.openControls());
  await page.waitForSelector('.cb-shade');
};
const tab = (cat) => page.click(`.cb-tab[data-cat="${cat}"]`);
const closeControls = async () => {
  await page.click('.m-controls .m-foot .m-primary');
  await frames(2);
};
/** Ground the frozen player, then hold a key / button for a few steps: the upward speed reached. */
const jumpWith = async (down, up) => {
  await ev(() => {
    const o = window.__octabrix;
    o.setInput({ jump: false, forward: false });
    o.stepFrames(90);
  });
  await down();
  await frames(3);
  const vy = await ev(() => {
    const o = window.__octabrix;
    let best = -1e9;
    for (let k = 0; k < 4; k++) {
      o.stepFrames(1);
      best = Math.max(best, o.playState().vel[1]);
    }
    return best;
  });
  await up();
  await frames(2);
  return vy;
};

try {
  await page.goto(`${base}?fresh=1`);
  await ready();

  // =============================================================================================
  // 1. Defaults equal the old fixed keys and buttons
  // =============================================================================================
  const d = await ev(() => {
    const b = window.__octabrixBindings;
    const cats = ['play', 'vehicle', 'edit', 'menu'];
    const conf = [];
    for (const c of cats) for (const col of ['kbm', 'pad']) for (const l of ['standard', 'nintendo']) if (Object.keys(b.conflicts(c, col, l)).length) conf.push(`${c}/${col}/${l}: ${JSON.stringify(b.conflicts(c, col, l))}`);
    return {
      jump: b.keysOf('play.jump'),
      attack: b.keysOf('play.attack'),
      rotate: b.keysOf('edit.rotate'),
      rotateBack: b.keysOf('edit.rotateBack'),
      undo: b.keysOf('edit.undo'),
      redo: b.keysOf('edit.redo'),
      score: b.keysOf('play.scoreboard'),
      move: ['forward', 'back', 'left', 'right'].map((k) => b.keysOf(`play.${k}`).join('+')).join(' '),
      turn: ['play.turnLeft', 'play.turnRight', 'edit.turnLeft', 'edit.turnRight'].map((k) => b.keysOf(k).join('+')).join(' '),
      padJump: b.padOf('play.jump', 'standard'),
      padJumpN: b.padOf('play.jump', 'nintendo'),
      padAttack: b.padOf('play.attack', 'standard'),
      padUndo: b.padOf('edit.undo', 'standard'),
      padScore: b.padOf('play.scoreboard', 'standard'),
      padToggle: b.padOf('play.toggle', 'standard'),
      conf,
      stored: b.stored(),
    };
  });
  check('defaults: jump Space, attack left mouse', d.jump.join() === 'Space' && d.attack.join() === 'Mouse0', `${d.jump} / ${d.attack}`);
  check('defaults: rotate R, other way Shift+R', d.rotate.join() === 'KeyR' && d.rotateBack.join() === 'Shift+KeyR');
  check('defaults: undo Ctrl+Z, redo Ctrl+Y / Ctrl+Shift+Z', d.undo.join() === 'Ctrl+KeyZ' && d.redo.join() === 'Ctrl+KeyY,Ctrl+Shift+KeyZ');
  check('defaults: scoreboard backtick, move WASD + up / down arrows', d.score.join() === 'Backquote' && d.move === 'KeyW+ArrowUp KeyS+ArrowDown KeyA KeyD', d.move);
  check('defaults: left / right arrows turn the camera (play and editor)', d.turn === 'ArrowLeft ArrowRight ArrowLeft ArrowRight', d.turn);
  check('defaults: pad A jump (both layouts), RT attack, D-pad left undo, Back play / edit + scoreboard', d.padJump.join() === '0' && d.padJumpN.join() === '0' && d.padAttack.join() === '7' && d.padUndo.join() === '14' && d.padScore.join() === '8' && d.padToggle.join() === '8');
  check('defaults: no conflicts in any category, column or layout', d.conf.length === 0, d.conf.join(' | '));
  check('defaults: nothing stored', d.stored === null);

  // default behaviour through the real handlers
  const lockR = await ev(() => {
    const o = window.__octabrix;
    o.setTool('lock');
    o.build.set({ lockMode: 'lock' });
    return o.build.lockMode;
  });
  await page.keyboard.press('KeyR');
  const lockR2 = await ev(() => window.__octabrix.build.lockMode);
  check('default R changes the Lock tool option', lockR === 'lock' && lockR2 === 'anchor', `${lockR} -> ${lockR2}`);
  await page.keyboard.press('KeyR');
  const n0 = await ev(() => {
    const o = window.__octabrix;
    o.setTool('place');
    o.setCam(40, 22, -40, 0, -89);
    return o.world.bricks.size;
  });
  await ev(() => window.__octabrix.click(640, 360));
  const n1 = await ev(() => window.__octabrix.world.bricks.size);
  await page.keyboard.press('Control+KeyZ');
  const n2 = await ev(() => window.__octabrix.world.bricks.size);
  check('default Ctrl+Z undoes a placed brick', n1 === n0 + 1 && n2 === n0, `${n0} -> ${n1} -> ${n2}`);

  // play mode: Space jumps, left mouse swings, backtick toggles the scoreboard
  await ev(() => {
    const o = window.__octabrix;
    o.play(true);
    o.freeze(true);
    o.setPlayCam(0, -0.3, 14);
  });
  const vySpace = await jumpWith(() => page.keyboard.down('Space'), () => page.keyboard.up('Space'));
  check('default Space jumps', vySpace > 5, `vy ${vySpace.toFixed(1)}`);
  await ev(() => window.__octabrix.selectSlot('w:tool-sword'));
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await frames(2);
  const swing = await ev(() => {
    window.__octabrix.stepFrames(2);
    return window.__octabrix.playState().action;
  });
  await page.mouse.up();
  check('default left mouse attacks (sword swing)', !!swing, String(swing));
  await ev(() => {
    window.__octabrix.stepFrames(60);
    window.__octabrix.selectSlot('none');
  });
  const sb0 = await ev(() => window.__octabrix.scoreboard.describe().collapsed);
  await page.keyboard.press('Backquote');
  const sb1 = await ev(() => window.__octabrix.scoreboard.describe().collapsed);
  await page.keyboard.press('Backquote');
  check('default backtick toggles the scoreboard', sb0 !== sb1, `${sb0} -> ${sb1}`);

  // =============================================================================================
  // 2. Rebind a play key: jump to J (Controls window from play mode)
  // =============================================================================================
  await openControls();
  await tab('play');
  await shot('controls-play-defaults');
  await clickSlot('play.jump', 'kbm', 0);
  const capText = await slotText('play.jump', 'kbm', 0);
  await shot('controls-capture');
  await page.keyboard.press('KeyJ');
  const jumpNow = await kb('play.jump');
  const jText = await slotText('play.jump', 'kbm', 0);
  check('Controls: clicking a slot waits for a key', /Press a key/.test(capText ?? ''), capText);
  check('Controls: pressing J binds jump to J (slot shows J)', jumpNow.join() === 'KeyJ' && jText === 'J', `${jumpNow} / ${jText}`);
  // keys pressed while the window is open do not reach the game (P would leave play mode)
  await page.keyboard.press('KeyP');
  const stillPlaying = await ev(() => document.body.classList.contains('playing'));
  check('Controls: the window takes the keyboard (P does not leave play mode)', stillPlaying);
  await closeControls();
  const vyOldSpace = await jumpWith(() => page.keyboard.down('Space'), () => page.keyboard.up('Space'));
  const vyJ = await jumpWith(() => page.keyboard.down('KeyJ'), () => page.keyboard.up('KeyJ'));
  check('after rebinding: Space no longer jumps', vyOldSpace <= 0.01, `vy ${vyOldSpace.toFixed(2)}`);
  check('after rebinding: J jumps', vyJ > 5, `vy ${vyJ.toFixed(1)}`);

  // help and tips show J
  const helpJ = await ev(() => {
    window.__octabrixInput.openHelp('keys');
    const t = document.querySelector('.input-help')?.textContent ?? '';
    document.querySelector('.input-help')?.remove();
    return t;
  });
  check('help (keyboard page) shows J for jump', /J \/ Cjump/.test(helpJ) && !/Space \/ Cjump/.test(helpJ), helpJ.slice(0, 160));
  const sabTip = await ev(() => {
    const o = window.__octabrix;
    o.selectSlot('w:tool-beam-saber');
    const h = o.hint();
    o.selectSlot('none');
    return h;
  });
  check('status tip for the saber names J for the force jump', /Hold J to force-jump/.test(sabTip) && /L changes stance/.test(sabTip), sabTip);

  // =============================================================================================
  // 3. Rebind an editor key: rotate to Q (conflict with fly down, then Swap)
  // =============================================================================================
  await ev(() => window.__octabrix.play(false));
  await frames(3);
  await openControls();
  const editTab = await ev(() => document.querySelector('.cb-tab.active')?.dataset.cat);
  await clickSlot('edit.rotate', 'kbm', 0);
  await page.keyboard.press('KeyQ');
  const conf = await ev(() => window.__octabrixBindings.conflicts('edit', 'kbm'));
  const confUi = await ev(() => ({
    rot: document.querySelector('.cb-slot[data-action="edit.rotate"][data-col="kbm"][data-slot="0"]')?.classList.contains('cb-conflict'),
    down: document.querySelector('.cb-slot[data-action="edit.down"][data-col="kbm"][data-slot="0"]')?.classList.contains('cb-conflict'),
    note: document.querySelector('.cb-note')?.textContent ?? '',
    swap: !!document.querySelector('.cb-note .cb-swap'),
  }));
  check('Controls opens on the Editor tab in the editor', editTab === 'edit', editTab);
  check('conflict: Q on rotate and fly down is detected', Object.keys(conf).length === 2 && conf['edit.rotate']?.[0] === 'KeyQ' && conf['edit.down']?.[0] === 'KeyQ', JSON.stringify(conf));
  check('conflict: both slots highlighted, note offers Swap', confUi.rot && confUi.down && confUi.swap && /Fly down/.test(confUi.note), confUi.note);
  await shot('controls-editor-conflict');
  await page.click('.cb-note .cb-swap');
  const afterSwap = await ev(() => ({ rot: window.__octabrixBindings.keysOf('edit.rotate'), down: window.__octabrixBindings.keysOf('edit.down'), conf: Object.keys(window.__octabrixBindings.conflicts('edit', 'kbm')).length, hl: document.querySelectorAll('.cb-conflict').length }));
  check('Swap: rotate Q, fly down gets R, no conflict left', afterSwap.rot.join() === 'KeyQ' && afterSwap.down.join() === 'KeyR' && afterSwap.conf === 0 && afterSwap.hl === 0, JSON.stringify(afterSwap));
  await shot('controls-editor');
  // Esc cancels a capture, Backspace clears a slot
  await clickSlot('edit.up', 'kbm', 1);
  await page.keyboard.press('Escape');
  const upAfterEsc = await kb('edit.up');
  const stillOpen = await ev(() => !!document.querySelector('.cb-shade'));
  check('Esc cancels a capture (binding kept, window stays open)', upAfterEsc.join() === 'Space,KeyE' && stillOpen, upAfterEsc.join());
  await clickSlot('edit.up', 'kbm', 1);
  await page.keyboard.press('Backspace');
  const upAfterBs = await kb('edit.up');
  check('Backspace clears the slot', upAfterBs.join() === 'Space', upAfterBs.join());
  // a mouse button binds too
  await clickSlot('edit.use', 'kbm', 1);
  await page.mouse.move(640, 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.up({ button: 'middle' });
  const useKeys = await kb('edit.use');
  check('a mouse button binds (middle mouse on Use the tool)', useKeys.join() === 'Mouse0,Mouse1', useKeys.join());
  // modifiers: Shift+K
  await clickSlot('edit.rotateBack', 'kbm', 1);
  await page.keyboard.down('Shift');
  await page.keyboard.press('KeyK');
  await page.keyboard.up('Shift');
  const rb = await kb('edit.rotateBack');
  check('a key with a modifier binds as Shift+K', rb.join() === 'Shift+KeyR,Shift+KeyK', rb.join());
  await closeControls();
  // R no longer turns, Q does; the tool tip names Q
  const lock = await ev(() => {
    const o = window.__octabrix;
    o.setTool('lock');
    o.build.set({ lockMode: 'lock' });
    return o.build.lockMode;
  });
  await page.keyboard.press('KeyR');
  const lockAfterR = await ev(() => window.__octabrix.build.lockMode);
  await page.keyboard.press('KeyQ');
  const lockAfterQ = await ev(() => window.__octabrix.build.lockMode);
  check('after rebinding: R no longer changes the tool option, Q does', lock === 'lock' && lockAfterR === 'lock' && lockAfterQ === 'anchor', `${lock} / ${lockAfterR} / ${lockAfterQ}`);
  const tip = await ev(() => window.__octabrix.hint());
  check('status bar tip names Q instead of R', /\bQ\b/.test(tip) && !/\bR\b/.test(tip), tip);
  const editHelp = await ev(() => {
    window.__octabrix.menu('help');
    const t = [...document.querySelectorAll('.dialog')].map((e) => e.textContent).join(' ');
    document.querySelectorAll('.dialog').forEach((e) => /Controls/.test(e.textContent) && e.querySelector('button')?.click());
    return t;
  });
  check('editor Help > Controls lists Q / Shift+R and J', /Q \/ Shift\+R/.test(editHelp) && /hold J with a saber/.test(editHelp), editHelp.slice(0, 200));

  // =============================================================================================
  // 4. Rebind a gamepad button: jump to Y (swap with turn), then a Nintendo pad
  // =============================================================================================
  await ev(() => (window.__pad.connected = true));
  await frames(4);
  await ev(() => {
    const o = window.__octabrix;
    o.play(true);
    o.freeze(true);
  });
  await openControls();
  await tab('play');
  await clickSlot('play.jump', 'pad', 0);
  const padCap = await slotText('play.jump', 'pad', 0);
  await btn(B.Y, 1);
  await frames(3);
  await btn(B.Y, 0);
  await frames(3);
  const padJ = await pb('play.jump');
  const padConf = await ev(() => document.querySelector('.cb-note')?.textContent ?? '');
  check('pad: slot waits for a button, Y binds jump', /Press a button/.test(padCap ?? '') && padJ.join() === '3', `${padCap} -> ${padJ}`);
  check('pad: conflict with Turn shown', /Turn the brick/.test(padConf), padConf);
  await page.click('.cb-note .cb-swap');
  const turnPad = await pb('play.turn');
  check('pad: Swap gives Turn the A button', turnPad.join() === '0', turnPad.join());
  // Start cancels a pad capture
  await clickSlot('play.duck', 'pad', 1);
  await btn(B.Start, 1);
  await frames(3);
  await btn(B.Start, 0);
  await frames(3);
  const duckPad = await pb('play.duck');
  const openAfterStart = await ev(() => !!document.querySelector('.cb-shade'));
  check("pad: Start cancels a capture (window stays open)", duckPad.join() === '1' && openAfterStart, duckPad.join());
  await shot('controls-play-pad');
  await closeControls();
  await frames(4);
  const vyY = await jumpWith(() => btn(B.Y, 1), () => btn(B.Y, 0));
  const vyA = await jumpWith(() => btn(B.A, 1), () => btn(B.A, 0));
  check('pad: Y now jumps', vyY > 5, `vy ${vyY.toFixed(1)}`);
  check('pad: A no longer jumps', vyA <= 0.01, `vy ${vyA.toFixed(2)}`);
  const padHelp = await ev(() => {
    window.__octabrixInput.openHelp('pad');
    const rows = [...document.querySelectorAll('.input-help .bind-table tr')].map((tr) => `${tr.querySelector('svg')?.getAttribute('aria-label')}:${tr.textContent}`);
    document.querySelector('.input-help')?.remove();
    return rows;
  });
  check('help (controller page) shows Y for jump', padHelp.some((r) => /^Y:Y\s*Jump/.test(r)), padHelp.slice(0, 5).join(' | '));

  // a Nintendo-style pad: its own set and labels
  await ev(() => {
    window.__pad.id = 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)';
  });
  await frames(4);
  await openControls();
  await tab('play');
  const nin = await ev(() => ({
    layout: document.querySelector('.cb-layout')?.value,
    attack: document.querySelector('.cb-slot[data-action="play.attack"][data-col="pad"][data-slot="0"]')?.textContent,
    menu: document.querySelector('.cb-slot[data-action="play.menu"][data-col="pad"][data-slot="0"]')?.textContent,
    jump: document.querySelector('.cb-slot[data-action="play.jump"][data-col="pad"][data-slot="0"]')?.textContent,
  }));
  check('Nintendo pad: Nintendo layout shown, ZR / Plus labels, its own (default) set', nin.layout === 'nintendo' && nin.attack === 'ZR' && nin.menu === 'Plus' && nin.jump === 'A', JSON.stringify(nin));
  await shot('controls-play-nintendo');
  await tab('vehicle');
  const veh = await ev(() => ({ rows: document.querySelectorAll('.cb-table tbody tr').length, hl: document.querySelectorAll('.cb-conflict').length }));
  check('Vehicles tab: 10 actions, no conflicts (car and plane keys apart)', veh.rows === 10 && veh.hl === 0, JSON.stringify(veh));
  await shot('controls-vehicles');
  await tab('menu');
  await shot('controls-menus-nintendo');
  await closeControls();
  await ev(() => {
    window.__pad.id = '';
    window.__pad.connected = false;
    window.__octabrix.play(false);
  });
  await frames(4);

  // =============================================================================================
  // 5. Persistence across a reload
  // =============================================================================================
  await page.reload();
  await ready();
  const p = await ev(() => {
    const b = window.__octabrixBindings;
    return { jump: b.keysOf('play.jump'), rot: b.keysOf('edit.rotate'), down: b.keysOf('edit.down'), padJump: b.padOf('play.jump', 'standard'), padJumpN: b.padOf('play.jump', 'nintendo') };
  });
  check('reload: J jump, Q rotate, R fly down, pad Y jump (standard), Nintendo set untouched', p.jump.join() === 'KeyJ' && p.rot.join() === 'KeyQ' && p.down.join() === 'KeyR' && p.padJump.join() === '3' && p.padJumpN.join() === '0', JSON.stringify(p));
  await ev(() => {
    const o = window.__octabrix;
    o.setTool('lock');
    o.build.set({ lockMode: 'lock' });
  });
  await page.keyboard.press('KeyQ');
  const lockReload = await ev(() => window.__octabrix.build.lockMode);
  check('reload: Q still changes the tool option', lockReload === 'anchor', lockReload);
  const helpReload = await ev(() => {
    window.__octabrixInput.openHelp('keys');
    const t = document.querySelector('.input-help')?.textContent ?? '';
    document.querySelector('.input-help')?.remove();
    return t;
  });
  check('reload: help still shows J and Q', /J \/ Cjump/.test(helpReload) && /Q \/ Shift\+R/.test(helpReload), helpReload.slice(0, 200));

  // =============================================================================================
  // 6. Reset to defaults, per category
  // =============================================================================================
  await openControls();
  await tab('play');
  await page.click('.cb-reset');
  const afterPlayReset = await ev(() => ({ jump: window.__octabrixBindings.keysOf('play.jump'), pad: window.__octabrixBindings.padOf('play.jump', 'standard'), rot: window.__octabrixBindings.keysOf('edit.rotate') }));
  check('reset Play: jump back to Space and A; the Editor keys untouched', afterPlayReset.jump.join() === 'Space' && afterPlayReset.pad.join() === '0' && afterPlayReset.rot.join() === 'KeyQ', JSON.stringify(afterPlayReset));
  await tab('edit');
  await page.click('.cb-reset');
  const afterEditReset = await ev(() => {
    const b = window.__octabrixBindings;
    return { rot: b.keysOf('edit.rotate'), down: b.keysOf('edit.down'), up: b.keysOf('edit.up'), use: b.keysOf('edit.use'), back: b.keysOf('edit.rotateBack'), stored: b.stored() };
  });
  check('reset Editor: rotate R, fly down Q, everything default, nothing stored', afterEditReset.rot.join() === 'KeyR' && afterEditReset.down.join() === 'KeyQ' && afterEditReset.up.join() === 'Space,KeyE' && afterEditReset.use.join() === 'Mouse0' && afterEditReset.back.join() === 'Shift+KeyR' && afterEditReset.stored === null, JSON.stringify(afterEditReset));
  await closeControls();
  await page.keyboard.press('KeyR');
  const lockAfterReset = await ev(() => window.__octabrix.build.lockMode);
  check('after reset: R changes the tool option again', lockAfterReset === 'lock', lockAfterReset);

  // =============================================================================================
  // 7. Reachable from the game menu and the title screen's Options
  // =============================================================================================
  await ev(() => window.__octabrixInput.openGameMenu());
  const gmItem = await ev(() => !!document.querySelector('#game-menu [data-item="bindings"]'));
  await page.click('#game-menu [data-item="bindings"]');
  const fromMenu = await ev(() => !!document.querySelector('.cb-shade'));
  check('game menu: Customize Controls... opens the Controls window', gmItem && fromMenu);
  await closeControls();
} catch (e) {
  check('no exception', false, String(e?.stack ?? e));
}
await ctx.close();

// title screen > Options > Controls
{
  const c2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p2 = await c2.newPage();
  p2.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await p2.addInitScript(PAD_STUB); // never read a real controller on this machine
  try {
    await p2.goto(`${base}?menutest=1`);
    await p2.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2, null, { timeout: 90000 });
    await p2.evaluate(() => window.__octabrixMenu.setScreen('options'));
    await p2.waitForSelector('[data-option="controls"]');
    await p2.screenshot({ path: `${outDir}/title-options.png`, timeout: 120000 });
    await p2.click('[data-option="controls"]');
    const open = await p2.evaluate(() => !!document.querySelector('.cb-shade') && document.querySelectorAll('.cb-table tbody tr').length > 10);
    check('title Options: Controls... opens the Controls window', open);
    await p2.screenshot({ path: `${outDir}/title-controls.png`, timeout: 120000 });
  } catch (e) {
    check('title options (no exception)', false, String(e?.stack ?? e));
  }
  await c2.close();
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
