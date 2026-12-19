// Headless test of the game settings (level and host), teams and nameplates, through the
// window.__octabrix hooks and the settings dialog's DOM (no desktop input). Saves review renders.
//
//   npx vite build --outDir dist-set && OCTABRIX_DIST=dist-set node scripts/settingstest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/settings');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5901);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 680 } });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const idle = () => page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
const shot = async (name) => {
  await idle();
  await frames(3);
  await page.screenshot({ path: `${outDir}/${name}.png` });
};
const out = [];
const check = (name, ok, info = '') => {
  out.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
};
const ev = (fn, arg) => page.evaluate(fn, arg);

await page.goto(`${base}?cam=0,30,40,0,-40&fresh=1`);
await idle();

// a flat test level: baseplate, red / blue / neutral spawns
const setup = await ev(() => {
  const o = window.__octabrix;
  o.resetLevel();
  const S = [0, 0, 1, 2, 0, 0];
  const spawn = (x, z, team) => o.placeBrick({ type: 'brick', x, y: 1, z, sx: 6, sy: 3, sz: 6, rot: 0, color: 6, opacity: 1, surfaces: S, locked: false, kind: 'spawn', props: { team } });
  const red = spawn(-30, -3, 'red');
  const blue = spawn(30, -3, 'blue');
  const neutral = spawn(-3, 20, 'neutral');
  return { red: { x: red.x, z: red.z }, blue: { x: blue.x, z: blue.z }, neutral: { x: neutral.x, z: neutral.z } };
});
const inSpawn = (pos, sp) => pos[0] > sp.x && pos[0] < sp.x + 6 && pos[2] > sp.z && pos[2] < sp.z + 6;

// ---- defaults and the save / load round trip ------------------------------------------------
const d0 = await ev(() => window.__octabrix.settings.level());
check('new level has default settings', d0.sky === 'day' && d0.gravity === 196.2 && d0.allowedItems === null && d0.teams === 0 && d0.spawnProtection === 3 && d0.nameplates === 'all', JSON.stringify(d0).slice(0, 120));

const rt = await ev(async () => {
  const o = window.__octabrix;
  const custom = {
    sky: 'sunset', timeOfDay: { mode: 'cycle', hour: 18.5, minutesPerDay: 7 }, allowedItems: ['tool-sword', 'place'], gravity: 123.4, gameType: 'obstacle',
    saberAcrobatics: false, damageMode: 'pvp-off', maxPlayers: 12, privacy: 'invite', teams: 3, friendlyFire: true, autoTeams: false,
    bots: { enabled: true, quota: 5 }, spawnProtection: 4.5, nameplates: 'npcs',
  };
  o.settings.setLevel(custom);
  const before = JSON.stringify(o.settings.level());
  const r = await o.roundTrip();
  const re = await o.reloadBinary();
  const after = JSON.stringify(o.settings.level());
  return { r, re, same: before === after, before, after };
});
check('settings: binary and JSON round trip', rt.r.binaryOk && rt.r.jsonOk, JSON.stringify(rt.r));
check('settings: exact after save + reload', rt.same, rt.same ? '' : `${rt.before} vs ${rt.after}`);

// an old file: version 1, no GSET entry (only RULE), loaded through File > Open's file input
function oldFile() {
  const palette = Buffer.from([0]); // no palette entries: keep the default
  const count = Buffer.alloc(4);
  count.writeUInt32LE(1);
  const brick = Buffer.alloc(17);
  brick[0] = 1; // plate
  brick.writeInt16LE(0, 1);
  brick.writeInt16LE(0, 3);
  brick.writeInt16LE(0, 5);
  brick[7] = 16; brick[8] = 1; brick[9] = 16; brick[10] = 0; brick[11] = 3; brick[12] = 255;
  brick[13] = 0x00; brick[14] = 0x21; brick[15] = 0; brick[16] = 1;
  const rule = Buffer.from(JSON.stringify({ allowed: ['tool-sword'] }));
  const ext = Buffer.alloc(6 + 8 + rule.length);
  ext.write('EXT1', 0, 'latin1');
  ext.writeUInt16LE(1, 4);
  ext.write('RULE', 6, 'latin1');
  ext.writeUInt32LE(rule.length, 10);
  rule.copy(ext, 14);
  const head = Buffer.from([0x4f, 0x43, 0x54, 0x42, 1, 0, 0]); // OCTB, version 1, uncompressed
  return Buffer.concat([head, palette, count, brick, ext]);
}
await page.setInputFiles('input[type=file]', { name: 'old.octb', mimeType: 'application/octet-stream', buffer: oldFile() });
await page.waitForFunction(() => window.__octabrix.world.bricks.size === 1, null, { timeout: 10000 });
const old = await ev(() => window.__octabrix.settings.level());
check('old file loads with default settings (and its RULE items)', old.sky === 'day' && old.gravity === 196.2 && old.teams === 0 && old.damageMode === 'normal' && old.timeOfDay.mode === 'static' && JSON.stringify(old.allowedItems) === '["tool-sword"]', JSON.stringify(old).slice(0, 140));

// back to the test level
await ev((setup) => {
  const o = window.__octabrix;
  o.resetLevel();
  const S = [0, 0, 1, 2, 0, 0];
  for (const [k, team] of [['red', 'red'], ['blue', 'blue'], ['neutral', 'neutral']])
    o.placeBrick({ type: 'brick', x: setup[k].x, y: 1, z: setup[k].z, sx: 6, sy: 3, sz: 6, rot: 0, color: 6, opacity: 1, surfaces: S, locked: false, kind: 'spawn', props: { team } });
  o.settings.setLevel({ ...o.settings.level(), allowedItems: null });
}, setup);
const fresh = await ev(() => window.__octabrix.settings.level());
check('a reset level starts from default settings', fresh.gameType === 'build' && fresh.teams === 0 && fresh.gravity === 196.2);

// ---- gravity ----------------------------------------------------------------------------
async function jumpRise(gravity) {
  return ev((g) => {
    const o = window.__octabrix;
    o.settings.setLevel({ gravity: g });
    o.play(true);
    o.freeze(true);
    o.selectSlot('none');
    o.teleport(0, 0.4, 0, 0);
    o.advance(0.3);
    const y0 = o.playState().pos[1];
    o.setInput({ jump: true });
    o.advance(1 / 120);
    o.setInput({ jump: false });
    let top = y0;
    for (let i = 0; i < 400; i++) {
      const s = o.advance(1 / 120);
      top = Math.max(top, s.pos[1]);
      if (s.grounded) break;
    }
    o.freeze(false);
    o.play(false);
    return top - y0;
  }, gravity);
}
const riseNormal = await jumpRise(196.2);
const riseLow = await jumpRise(98.1);
check('gravity: normal jump about 6.4 studs', Math.abs(riseNormal - 6.37) < 0.2, riseNormal.toFixed(2));
check('gravity: half gravity doubles the jump', Math.abs(riseLow / riseNormal - 2) < 0.1, `${riseLow.toFixed(2)} vs ${riseNormal.toFixed(2)}`);
await ev(() => window.__octabrix.settings.setLevel({ gravity: 196.2 }));

// ---- allowed items ------------------------------------------------------------------------
const hotbarState = () =>
  ev(() => {
    const h = document.getElementById('hotbar');
    return { shown: !!h && h.style.display !== 'none', titles: [...(h?.querySelectorAll('.slot') ?? [])].map((b) => b.title) };
  });
await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ allowedItems: [] });
  o.play(true);
});
const noItems = await hotbarState();
check('no items allowed: the hotbar is hidden', !noItems.shown, JSON.stringify(noItems));
await shot('play_no_items_no_hotbar');
await ev(() => window.__octabrix.play(false));

// Swords Only through the Level Settings dialog (Edit > Level Settings)
const setVal = (sel, value) =>
  ev(
    ({ sel, value }) => {
      const e = document.querySelector(sel);
      if (!e) return false;
      if (e.type === 'checkbox' || e.type === 'radio') e.checked = value;
      else e.value = String(value);
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    { sel, value },
  );
const clickSel = (sel) => ev((sel) => { const e = document.querySelector(sel); e?.click(); return !!e; }, sel);
await ev(() => window.__octabrix.settings.openLevelDialog());
check('Level Settings dialog opens', await ev(() => !!document.querySelector('.settings-dialog[data-mode=level]')));
await shot('dialog_level_general');
await setVal('.settings-dialog [data-key=gameType]', 'swordfight');
await clickSel('.settings-dialog [data-tab=items]');
await shot('dialog_level_items_swords_only');
await clickSel('.settings-dialog [data-action=ok]');
const sw = await ev(() => window.__octabrix.settings.level());
const SWORDS = ['tool-cutlass', 'tool-beam-saber', 'tool-double-beam-saber', 'tool-sword'];
check('Swords Only sets the sword items', sw.gameType === 'swordfight' && sw.allowedItems.length === SWORDS.length && SWORDS.every((s) => sw.allowedItems.includes(s)), JSON.stringify(sw.allowedItems));
await ev(() => window.__octabrix.play(true));
const swh = await hotbarState();
check('Swords Only: the hotbar offers only swords', swh.shown && swh.titles.length === 4 && swh.titles.every((t) => /Sword|Saber|Cutlass/.test(t)), swh.titles.join(', '));
await shot('play_swords_only_hotbar');
await ev(() => window.__octabrix.play(false));

// ---- damage modes ---------------------------------------------------------------------------
const hurt = (mode, from) =>
  ev(
    ({ mode, from }) => {
      const o = window.__octabrix;
      o.settings.setLevel({ damageMode: mode });
      o.play(true);
      o.freeze(true);
      o.clearProtect();
      o.damage(30, from ?? undefined);
      const h = o.life().health;
      o.freeze(false);
      o.play(false);
      return h;
    },
    { mode, from },
  );
check('damage All: the level hurts', (await hurt('normal')) === 70);
check('damage All: another player hurts', (await hurt('normal', { kind: 'player', id: 'p2' })) === 70);
check('Invincible blocks damage', (await hurt('none')) === 100 && (await hurt('none', { kind: 'npc', alignment: 'hostile' })) === 100);
check('PvP off: players cannot hurt, the level still can', (await hurt('pvp-off', { kind: 'player', id: 'p2' })) === 100 && (await hurt('pvp-off')) === 70);
await ev(() => window.__octabrix.settings.setLevel({ damageMode: 'normal' }));

// ---- spawn protection -------------------------------------------------------------------------
const protect = (sec) =>
  ev((sec) => {
    const o = window.__octabrix;
    o.settings.setLevel({ spawnProtection: sec });
    o.play(true);
    o.freeze(true);
    const p = o.life().protect;
    o.damage(25);
    const h = o.life().health;
    o.freeze(false);
    o.play(false);
    return { p, h };
  }, sec);
const pOn = await protect(3);
const pOff = await protect(0);
check('spawn protection on by default (3 s, no damage)', pOn.p === 3 && pOn.h === 100, JSON.stringify(pOn));
check('spawn protection off: hurt right away', pOff.p === 0 && pOff.h === 75, JSON.stringify(pOff));
await ev(() => window.__octabrix.settings.setLevel({ spawnProtection: 3 }));

// ---- saber acrobatics ------------------------------------------------------------------------
const acro = await ev(() => {
  const o = window.__octabrix;
  const prof = (on) => {
    o.settings.setLevel({ saberAcrobatics: on, allowedItems: null });
    o.play(true);
    o.freeze(true);
    o.selectSlot('w:tool-beam-saber');
    const p = o.playState().profile;
    o.freeze(false);
    o.play(false);
    return p;
  };
  return { on: prof(true), off: prof(false) };
});
check('saber acrobatics on/off picks the force-jump profile', acro.on === 'saber' && acro.off === 'base', JSON.stringify(acro));
await ev(() => window.__octabrix.settings.setLevel({ saberAcrobatics: true }));

// ---- teams ----------------------------------------------------------------------------------
const teams = await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ teams: 2, autoTeams: true, friendlyFire: false });
  const saved = JSON.stringify(o.player.spec.colors);
  o.play(true);
  o.freeze(true);
  const r = {
    team: o.settings.team(),
    pos: o.playState().pos,
    torso: o.player.partColor('torso'),
    arm: o.player.partColor('leftArm'),
    leg: o.player.partColor('rightLeg'),
    hips: o.player.partColor('hips'),
    head: o.player.partColor('head'),
    weapon: o.player.weaponColor(),
    specSame: JSON.stringify(o.player.spec.colors) === saved,
  };
  o.settings.setTeam(1);
  r.blueTeam = o.settings.team();
  r.bluePos = o.playState().pos;
  r.blueTorso = o.player.partColor('torso');
  r.blueWeapon = o.player.weaponColor();
  // friendly fire off: a teammate cannot hurt, the other team can
  o.clearProtect();
  o.damage(20, { kind: 'player', id: 'mate', team: 1 });
  r.afterMate = o.life().health;
  o.damage(20, { kind: 'player', id: 'foe', team: 0 });
  r.afterFoe = o.life().health;
  o.damage(20, { kind: 'npc', alignment: 'player', team: 1 });
  r.afterAllyNpc = o.life().health;
  o.freeze(false);
  return r;
});
check('auto teams: joins the first (smallest) team', teams.team === 0);
check('team spawns: red player starts on the red spawn', inSpawn(teams.pos, setup.red), teams.pos.map((v) => v.toFixed(1)).join(','));
check('team uniform: red torso, black arms / legs / hips, own head', JSON.stringify(teams.torso) === '[196,40,28]' && JSON.stringify(teams.arm) === '[27,42,53]' && JSON.stringify(teams.leg) === '[27,42,53]' && JSON.stringify(teams.hips) === '[27,42,53]' && JSON.stringify(teams.head) === '[245,205,48]', JSON.stringify(teams));
check('team uniform leaves the saved outfit alone', teams.specSame);
check('team weapon colour: red on red, blue on blue', JSON.stringify(teams.weapon) === '[196,40,28]' && JSON.stringify(teams.blueWeapon) === '[13,105,172]', JSON.stringify([teams.weapon, teams.blueWeapon]));
check('switching to blue: blue torso, blue spawn', teams.blueTeam === 1 && JSON.stringify(teams.blueTorso) === '[13,105,172]' && inSpawn(teams.bluePos, setup.blue), teams.bluePos.map((v) => v.toFixed(1)).join(','));
check('friendly fire off: teammates and allied NPCs do not hurt, the other team does', teams.afterMate === 100 && teams.afterFoe === 80 && teams.afterAllyNpc === 80, JSON.stringify([teams.afterMate, teams.afterFoe, teams.afterAllyNpc]));
await ev(() => {
  const o = window.__octabrix;
  const p = o.playState().pos;
  o.freeze(true);
  o.setPlayCam(-2.3, -0.15, 11);
  o.advance(0.05);
  o.freeze(false);
});
await shot('play_team_blue_nameplate');
const ff = await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ friendlyFire: true });
  o.freeze(true);
  o.clearProtect();
  o.damage(20, { kind: 'player', id: 'mate', team: o.settings.team() });
  const h = o.life().health;
  o.freeze(false);
  o.play(false);
  return { h, colorsAfter: o.player.partColor('torso'), spec: o.player.spec.colors.torso };
});
check('friendly fire on: teammates hurt', ff.h < 80, String(ff.h));
check('leaving play restores the outfit', JSON.stringify(ff.colorsAfter) === JSON.stringify(ff.spec));

// team picker when auto assignment is off
await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ teams: 4, autoTeams: false, friendlyFire: false });
  o.play(true);
});
const picker = await ev(() => ({
  open: window.__octabrix.settings.pickerOpen(),
  buttons: [...document.querySelectorAll('.team-picker .team-button')].map((b) => b.textContent),
  team: window.__octabrix.settings.team(),
}));
check('team picker appears when auto assignment is off (four teams)', picker.open && picker.buttons.length === 4 && picker.team === null, picker.buttons.join(' | '));
await shot('team_picker');
await page.click('.team-picker .team-button[data-team="2"]');
const picked = await ev(() => ({ team: window.__octabrix.settings.team(), open: window.__octabrix.settings.pickerOpen(), torso: window.__octabrix.player.partColor('torso') }));
check('picking green joins green and closes the picker', picked.team === 2 && !picked.open && JSON.stringify(picked.torso) === '[40,127,71]', JSON.stringify(picked));
await ev(() => {
  const o = window.__octabrix;
  o.play(false);
  o.settings.setLevel({ teams: 0, autoTeams: true });
});

// ---- time of day ----------------------------------------------------------------------------
const tod = await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ sky: 'day', timeOfDay: { mode: 'cycle', hour: 14, minutesPerDay: 1 } });
  o.play(true);
  const a = o.settings.env();
  const h0 = o.settings.hour();
  const h1 = o.settings.passTime(20); // a third of a one-minute day: 8 hours later
  const b = o.settings.env();
  return { a, b, h0, h1 };
});
check('cycling time: the day starts at its hour with the day sky', tod.h0 === 14 && tod.a.id === 'day', JSON.stringify(tod.a));
check('cycling time: the sky changes as time passes', Math.abs(tod.h1 - 22) < 0.01 && tod.b.id === 'night' && tod.b.zenith[2] < tod.a.zenith[2] - 0.3, `${tod.h1.toFixed(2)} h ${JSON.stringify(tod.b.zenith)}`);
await ev(() => {
  const o = window.__octabrix;
  o.freeze(true);
  o.setPlayCam(0.6, 0.25, 16);
  o.advance(0.05);
  o.freeze(false);
});
await shot('play_cycle_night_22h');
const real = await ev(async () => {
  const o = window.__octabrix;
  const h = o.settings.hour();
  await new Promise((r) => setTimeout(r, 1500));
  return { before: h, after: o.settings.hour() };
});
check('cycling time runs in real time', real.after > real.before, `${real.before.toFixed(3)} -> ${real.after.toFixed(3)}`);
const stat = await ev(() => {
  const o = window.__octabrix;
  o.play(false);
  o.settings.setLevel({ sky: 'sunset', timeOfDay: { mode: 'static', hour: 18.5 } });
  o.play(true);
  const a = o.settings.env();
  o.settings.passTime(30);
  const b = o.settings.env();
  o.play(false);
  return { a, b, hour: o.settings.hour() };
});
check('static time: the sky stays put', stat.a.id === 'sunset' && JSON.stringify(stat.a) === JSON.stringify(stat.b), JSON.stringify(stat.a).slice(0, 80));
await ev(() => window.__octabrix.settings.setLevel({ sky: 'day', timeOfDay: { mode: 'static', hour: 14 } }));

// ---- nameplates -----------------------------------------------------------------------------
const plates = await ev(async () => {
  const o = window.__octabrix;
  const r = {};
  const wait = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  for (const mode of ['all', 'players', 'npcs', 'none']) {
    o.settings.setLevel({ nameplates: mode });
    if (!o.playState || !o.life) break;
    o.play(true);
    await wait();
    const me = o.settings.nameplates().find((p) => p.kind === 'player');
    r[mode] = me ? me.shown : null;
    r[mode + 'Name'] = me?.name;
    r[mode + 'Drawn'] = me?.drawn;
    o.play(false);
  }
  await wait();
  r.edit = o.settings.nameplates().find((p) => p.kind === 'player')?.shown;
  return r;
});
check('nameplates All / Players show the player', plates.all === true && plates.players === true, JSON.stringify(plates));
check('nameplates NPCs / None hide the player', plates.npcs === false && plates.none === false);
check('no nameplates in edit mode', plates.edit === false);
check('the local nameplate uses the player name', plates.allName === 'Player');
check('your own nameplate is never drawn on your screen', plates.allDrawn === false && plates.playersDrawn === false, JSON.stringify(plates));
await ev(() => window.__octabrix.settings.setLevel({ nameplates: 'all' }));

// ---- level / host settings ---------------------------------------------------------------------
const src = await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ gravity: 100, privacy: 'invite', sky: 'night', timeOfDay: { hour: 0 } });
  o.settings.setHost({ gravity: 300, privacy: 'public', maxPlayers: 6, sky: 'space' }, 'level');
  const a = o.settings.effective();
  o.settings.toggleSource();
  const b = o.settings.effective();
  const stored = JSON.parse(localStorage.getItem('octabrix.hostSettings.v1'));
  o.settings.toggleSource();
  const c = o.settings.effective();
  return { a, b, c, stored };
});
check("host follows the level's settings by default", src.a.gravity === 100 && src.a.sky === 'night');
check('privacy and max players always come from the host', src.a.privacy === 'public' && src.a.maxPlayers === 6);
check('one toggle switches to the host settings and back', src.b.gravity === 300 && src.b.sky === 'space' && src.stored.source === 'host' && src.c.gravity === 100, `${src.b.gravity} / ${src.c.gravity}`);

// the host dialog's one-click toggle
await ev(() => window.__octabrix.settings.openHostDialog());
await shot('dialog_host_following_level');
const dlgFollow = await ev(() => document.querySelector('.settings-dialog [data-key=gravity]').disabled && !document.querySelector('.settings-dialog [data-key=gravity]').value.startsWith('300'));
await clickSel('.settings-dialog [data-source=host]');
const dlgMine = await ev(() => ({ disabled: document.querySelector('.settings-dialog [data-key=gravity]').disabled, value: document.querySelector('.settings-dialog [data-key=gravity]').value }));
await clickSel('.settings-dialog [data-tab=teams]');
await setVal('.settings-dialog [data-key=teams]', 4);
await shot('dialog_host_mine_teams');
await clickSel('.settings-dialog [data-action=ok]');
const afterDlg = await ev(() => ({ host: window.__octabrix.settings.host(), eff: window.__octabrix.settings.effective() }));
check("host dialog: level's settings shown greyed, mine editable", dlgFollow && !dlgMine.disabled && dlgMine.value === '300', JSON.stringify(dlgMine));
check('host dialog: OK saves my settings and the source', afterDlg.host.source === 'host' && afterDlg.host.settings.teams === 4 && afterDlg.eff.teams === 4);

// picking a new level: following the level means its settings take over
const newLevel = await ev(() => {
  const o = window.__octabrix;
  o.settings.setHost({}, 'level');
  o.settings.setLevel({ gameType: 'hangout', allowedItems: [], damageMode: 'none' });
  const a = o.settings.effective();
  o.resetLevel();
  const b = o.settings.effective();
  return { a, b };
});
check('a newly picked level brings its own settings', newLevel.a.gameType === 'hangout' && newLevel.b.gameType === 'build' && newLevel.b.allowedItems === null);

// sky: the View menu and Level Settings are one setting, and changes show in the editor at once
const sky = await ev(() => {
  const o = window.__octabrix;
  if (o.life && o.play) o.play(false);
  o.resetLevel();
  o.settings.setHost({}, 'level');
  const envs = ['day', 'morning', 'sunset', 'night', 'overcast', 'space'];
  o.menu('view:env' + envs.indexOf('night'));
  const fromMenu = { level: o.settings.level().sky, shown: o.settings.env()?.id };
  o.settings.setLevel({ sky: 'sunset' });
  const fromSettings = { shown: o.settings.env()?.id };
  return { fromMenu, fromSettings };
});
check('View menu sky sets the level sky and shows it', sky.fromMenu.level === 'night' && sky.fromMenu.shown === 'night', JSON.stringify(sky.fromMenu));
check('Level Settings sky shows in the editor immediately', sky.fromSettings.shown === 'sunset', JSON.stringify(sky.fromSettings));

// joins: the team you are put on is announced in the upper-left feed
const feed = await ev(async () => {
  const o = window.__octabrix;
  o.play(false);
  o.resetLevel();
  o.settings.setHost({}, 'level');
  o.settings.setLevel({ teams: 2, autoTeams: true });
  o.play(true);
  await new Promise((r) => setTimeout(r, 300));
  const lines = o.feedLines();
  const box = document.getElementById('feed');
  const shown = !!box && getComputedStyle(box).display !== 'none';
  o.play(false);
  o.settings.setLevel({ teams: 0 });
  return { lines, shown };
});
check('joining a team is announced in the feed', feed.shown && feed.lines.some((l) => /joined team (Red|Blue)/.test(l)), JSON.stringify(feed));

// brick regeneration off: blasted bricks stay gone while playing, and all come back when play ends
const regen = await ev(async () => {
  const o = window.__octabrix;
  o.resetLevel();
  o.settings.setHost({}, 'level');
  o.settings.setLevel({ brickRegen: 0 });
  const g = o.world.groundHeight(10, 10, 11, 11) / 0.4;
  o.session.place([{ type: 'brick', x: 10, y: g, z: 10, sx: 2, sy: 3, sz: 2, rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  const n0 = o.world.bricks.size;
  const key = () => JSON.stringify([...o.world.bricks.values()].map((b) => [b.id, b.x, b.y, b.z, b.color]).sort());
  const k0 = key();
  o.play(true);
  o.projectiles.explode(new o.THREE.Vector3(11, g * 0.4 + 0.6, 11));
  // a brick built while playing, and a rocket still in flight when play ends
  o.session.place([{ type: 'brick', x: 20, y: g, z: 20, sx: 2, sy: 3, sz: 2, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  o.projectiles.fire('rocket', new o.THREE.Vector3(0, 30, 0), new o.THREE.Vector3(1, 0, 0), [255, 0, 0]);
  await new Promise((r) => setTimeout(r, 1500));
  const during = o.world.bricks.size;
  const busy = o.projectiles.busy;
  o.play(false);
  const after = o.world.bricks.size;
  const sameLevel = key() === k0;
  const leftovers = o.projectiles.group.children.length;
  o.settings.setLevel({ brickRegen: 8 });
  return { n0, during, busy, after, sameLevel, leftovers };
});
check('brick regen off: blasted bricks stay gone in play', regen.during < regen.n0 + 1 && regen.busy, JSON.stringify(regen));
check('leaving play restores the level exactly (blasted back, play-built brick gone)', regen.after === regen.n0 && regen.sameLevel, JSON.stringify(regen));
check('leaving play clears shots, explosions and debris', regen.leftovers === 0, JSON.stringify(regen));

// Players tab render
await ev(() => window.__octabrix.settings.openLevelDialog());
await clickSel('.settings-dialog [data-tab=players]');
await shot('dialog_level_players');
await clickSel('.settings-dialog [data-tab=combat]');
await shot('dialog_level_combat');
await clickSel('.settings-dialog [data-action=cancel]');

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
const failed = out.filter((c) => !c.ok);
console.log(failed.length ? `${failed.length} FAILED` : `all ${out.length} passed`);
process.exit(failed.length ? 1 : 0);
