// Headless test of kill tracking (play/scores.ts) and the scoreboard (ui/scoreboard.ts): a sword
// kill, an NPC killing the player, lava and falling deaths, rockets, streaks, friendly fire, the
// collapse toggle, team grouping with totals, PvP columns, cached portraits and the locale flag.
// Drives the game through window.__octabrix hooks and DOM events in the page (no desktop input).
// Saves review renders to review/renders/scoreboard/.
//
//   npx vite build --outDir dist-sb && OCTABRIX_DIST=dist-sb node scripts/scoreboardtest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/scoreboard');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5611);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
// an Austrian German browser: the offline flag comes from the locale's region
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'de-AT' });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const shot = async (name) => {
  await frames(3);
  await page.screenshot({ path: `${outDir}/${name}.png` });
};
const out = [];
const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
const ev = (fn, arg) => page.evaluate(fn, arg);
const G = 0.4;
const board = () => ev(() => (window.__octabrix.scoreboard.refresh(), window.__octabrix.scoreboard.describe()));
const sc = () => ev(() => window.__octabrix.scoreboard.scores());

try {
  await page.goto(`${base}?cam=0,60,0,0,-89.9&fresh=1`);
  await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

  // ---- arena: three zombies and an instant-kill lava pool ----------------------------------------
  const ids = await ev((G) => {
    const o = window.__octabrix;
    o.resetLevel();
    o.settings.setLevel({ teams: 0, damageMode: 'normal', friendlyFire: false, spawnProtection: 0, nameplates: 'all' });
    const mk = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', props, solid: false }).id;
    const zp = { type: 'zombie', weapon: '', align: 'enemy', patrol: 'stand', speed: 8, health: 60, respawn: true, respawnDelay: 2, range: 40, dir: 0 };
    const z1 = mk(-2, -2, { ...zp, target: 'players', damage: 200 });
    const z2 = mk(38, -2, { ...zp, target: 'none', damage: 10 });
    const z3 = mk(48, -2, { ...zp, target: 'none', damage: 10 });
    o.placeBrick({ type: 'brick', x: -20, y: 1, z: 30, sx: 4, sy: 3, sz: 4, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 0, 2, 0, 0], locked: false, kind: 'lava', props: { damage: 20, undulo: 0, glow: 1, instakill: true } });
    o.play(true);
    o.freeze(true);
    o.setNoTarget(true);
    o.teleport(0, G, 16, Math.PI);
    o.npcAdvance(0.2);
    return { z1, z2, z3 };
  }, G);
  const key = (id) => `npc:${id}`;

  let b = await board();
  const me = b.rows.find((r) => r.key === 'local');
  check('scoreboard shows in play, expanded, top-right', b.shown && !b.collapsed && b.bodyShown && b.head.x > 800 && b.head.y < 60, JSON.stringify(b.head));
  // zombies are part of the level, not players: known by name (kill lines), not listed
  const all = await ev(() => window.__octabrix.scoreboard.rosterAll());
  check('lists the player; zombies (level NPCs) are not listed', b.rows.length === 1 && !!me && [ids.z1, ids.z2, ids.z3].every((id) => !b.rows.some((r) => r.key === key(id))), b.count);
  check('unlisted NPCs keep numbered names for kill lines', [ids.z1, ids.z2, ids.z3].every((id) => all.some((r) => r.key === key(id) && r.unlisted)) && all.some((r) => r.name === 'Zombie 2') && me.tag === null, all.map((r) => `${r.name}${r.unlisted ? '(unlisted)' : ''}`).join(', '));
  check('ping is "-" for the local player and NPCs', b.rows.every((r) => r.ping === '-'));
  const cty = await ev(() => window.__octabrix.scoreboard.country());
  check('offline flag from the browser locale (de-AT -> at)', cty.locale === 'at' && me.flag?.endsWith('icons/flags/at.png'), JSON.stringify(cty));
  const flagImg = await ev(async () => {
    const img = document.querySelector('#scoreboard .sb-row.local .sb-flag');
    if (img && !img.complete) await new Promise((r) => img.addEventListener('load', r, { once: true }));
    return img ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  });
  check('the flag image loads (16 x 11)', flagImg?.w === 16 && flagImg?.h === 11, JSON.stringify(flagImg));
  check('NPCs and bots get no flag (no invented countries)', b.rows.filter((r) => r.key !== 'local').every((r) => r.flag === null));
  const sv = await ev(() => {
    const o = window.__octabrix.scoreboard;
    o.setOnlineCountry('JP');
    const a = o.country();
    o.setOnlineCountry(null); // online, server did not know: back to the locale
    const n = o.country();
    o.setOnlineCountry(undefined);
    return { a, n };
  });
  check("online: the server's country wins over the locale", sv.a.local === 'jp' && sv.a.flag.endsWith('/jp.png') && sv.n.local === 'at', JSON.stringify(sv));

  // ---- sword kill on an NPC ---------------------------------------------------------------------
  const kill = await ev(({ id }) => {
    const o = window.__octabrix;
    o.selectSlot('w:tool-sword');
    o.npcAdvance(0.1);
    let swings = 0;
    for (let k = 0; k < 16 && o.npcState(id).alive; k++) {
      o.npcTeleport(id, 0, 0.4, 0, 0);
      o.teleport(0, 0.4, 3.4, Math.PI);
      o.setPlayCam(0, -0.25, 12);
      o.setInput({ attack: true });
      o.npcAdvance(0.05);
      o.setInput({ attack: false });
      o.npcAdvance(0.7);
      swings++;
    }
    return { swings, blade: o.npcEvents().filter((e) => e.startsWith(`player blade ${id}`)).length, alive: o.npcState(id).alive };
  }, { id: ids.z1 });
  let s = await sc();
  check('sword kill: the player gets a frag, the NPC a death', !kill.alive && kill.blade >= 1 && s.local?.frags === 1 && s.local.score === 1 && s[key(ids.z1)]?.deaths === 1, `${kill.blade} hits; ${JSON.stringify(s.local)} / ${JSON.stringify(s[key(ids.z1)])}`);
  b = await board();
  check('the scoreboard row shows it (K 1)', b.rows.find((r) => r.key === 'local')?.k === '1');
  check("a level NPC's death counts without listing it", !b.rows.some((r) => r.key === key(ids.z1)) && s[key(ids.z1)]?.deaths === 1);

  // ---- an NPC kills the player ------------------------------------------------------------------
  const npcKill = await ev(({ id, G }) => {
    const o = window.__octabrix;
    o.selectSlot('none');
    o.npcAdvance(2.5); // the zombie respawns
    o.setNoTarget(false);
    let dead = false;
    for (let k = 0; k < 60 && !dead; k++) {
      o.teleport(0, G, 3, Math.PI);
      o.npcAdvance(0.1);
      dead = o.life().dead > 0;
    }
    o.setNoTarget(true);
    const r = { dead, log: o.scoreboard.log().slice(-1)[0] };
    o.npcAdvance(3.3); // respawn
    r.back = o.life();
    return r;
  }, { id: ids.z1, G });
  s = await sc();
  check('NPC kills the player: its frag, the player\'s death', npcKill.dead && s[key(ids.z1)]?.frags === 1 && s.local.deaths === 1 && npcKill.log?.killer === key(ids.z1) && npcKill.log.victim === 'local', JSON.stringify(npcKill.log));
  check('the player respawns after the death', npcKill.back.dead === 0 && npcKill.back.health === 100);

  // ---- lava and falling: deaths without a killer (suicides) ------------------------------------
  const lava = await ev(() => {
    const o = window.__octabrix;
    o.teleport(-18, 1.6, 32);
    o.npcAdvance(0.1);
    const r = { dead: o.life().dead > 0, log: o.scoreboard.log().slice(-1)[0] };
    o.npcAdvance(3.3);
    o.teleport(0, 0.4, 16, Math.PI);
    o.npcAdvance(0.1);
    return r;
  });
  s = await sc();
  check('lava death counted, no killer (suicide, -1 score)', lava.dead && lava.log?.cause === 'lava' && lava.log.killer === null && s.local.deaths === 2 && s.local.suicides === 1 && s.local.score === 0, JSON.stringify({ log: lava.log, local: s.local }));
  const fall = await ev(() => {
    const o = window.__octabrix;
    o.teleport(0, -65, 16, Math.PI);
    o.npcAdvance(0.05);
    const r = { log: o.scoreboard.log().slice(-1)[0], life: o.life(), y: o.playState().pos?.[1] ?? null };
    return r;
  });
  s = await sc();
  check('falling out of the world: a death without a killer, straight back to a spawn', fall.log?.cause === 'fall' && fall.log.killer === null && s.local.deaths === 3 && s.local.suicides === 2 && fall.life.dead === 0, JSON.stringify(fall));

  // ---- rockets: the shooter gets the frag -------------------------------------------------------
  const rockets = await ev(({ z2, z3, G }) => {
    const o = window.__octabrix;
    const T = o.THREE;
    const N = (id) => o.npcs.npcs.get(id);
    o.settings.setLevel({ damageMode: 'one-hit' });
    // an NPC's rocket kills the player
    o.teleport(0, G, 16, Math.PI);
    o.npcAdvance(0.05);
    o.projectiles.explode(new T.Vector3(0, G + 2, 16), N(z2));
    const a = o.scoreboard.log().slice(-1)[0];
    o.npcAdvance(3.3);
    // the player's own rocket kills an NPC
    o.npcTeleport(z3, 30, 0.4, 30, 0);
    o.projectiles.explode(new T.Vector3(30, 1.5, 30));
    const c = o.scoreboard.log().slice(-1)[0];
    o.settings.setLevel({ damageMode: 'normal' });
    return { a, c };
  }, { ...ids, G });
  s = await sc();
  check("an NPC's rocket kill goes to that NPC", rockets.a?.killer === key(ids.z2) && rockets.a.victim === 'local' && s[key(ids.z2)]?.frags === 1, JSON.stringify(rockets.a));
  check("the player's rocket kill goes to the player", rockets.c?.killer === 'local' && rockets.c.victim === key(ids.z3) && s.local.frags === 2, JSON.stringify(rockets.c));

  // ---- NPC weapons against other NPCs ----------------------------------------------------------
  const nn = await ev(({ z1, z2 }) => {
    const o = window.__octabrix;
    o.npcAdvance(2.5);
    const N = (id) => o.npcs.npcs.get(id);
    o.npcs.damageNpc(N(z1), 999, N(z2).pos, 5, o.npcs.combatant(N(z2)), N(z2));
    return o.scoreboard.log().slice(-1)[0];
  }, ids);
  s = await sc();
  check("one NPC's blow killing another is its frag", nn?.killer === key(ids.z2) && nn.victim === key(ids.z1) && s[key(ids.z2)].frags === 2, JSON.stringify(nn));

  // ---- streaks ----------------------------------------------------------------------------------
  const streak = await ev(({ z1, z2, z3 }) => {
    const o = window.__octabrix;
    // start from a fresh streak: fall out once, then everyone is back
    o.teleport(0, -65, 16, Math.PI);
    o.npcAdvance(0.05);
    o.npcAdvance(2.5);
    for (const id of [z1, z2, z3]) o.npcDamage(id, 999);
    const after3 = o.scoreboard.scores().local;
    o.teleport(0, -65, 16, Math.PI);
    o.npcAdvance(0.05);
    const afterDeath = o.scoreboard.scores().local;
    o.npcAdvance(2.5);
    o.npcDamage(z1, 999);
    return { after3, afterDeath, after1: o.scoreboard.scores().local };
  }, ids);
  check('three kills in a row: streak 3, best 3', streak.after3.streak === 3 && streak.after3.bestStreak === 3, JSON.stringify(streak.after3));
  check('a death ends the streak but keeps the best', streak.afterDeath.streak === 0 && streak.afterDeath.bestStreak === 3);
  check('the next kill starts a new streak', streak.after1.streak === 1 && streak.after1.bestStreak === 3, JSON.stringify(streak.after1));

  b = await board();
  s = await sc();
  const lr = b.rows.find((r) => r.key === 'local');
  check('row shows frags, deaths and best streak', lr.k === String(s.local.frags) && lr.d === String(s.local.deaths) && lr.best === '3' && lr.pvpShown, JSON.stringify(lr));
  const scoresInOrder = b.rows.map((r) => (r.key === 'local' ? s.local.score : s[r.key]?.score ?? 0));
  check('rows are ranked by score', scoresInOrder.every((v, i) => i === 0 || scoresInOrder[i - 1] >= v), JSON.stringify(b.rows.map((r, i) => `${r.name}:${scoresInOrder[i]}`)));
  check('the local player is first here (top score)', b.rows[0].key === 'local');

  // ---- portraits --------------------------------------------------------------------------------
  const p0 = await ev(() => window.__octabrix.scoreboard.portraits());
  check('portraits rendered for every row (PNG)', b.rows.every((r) => r.face === 'data:image/png;base64,' && r.faceLen > 400), b.rows.map((r) => r.faceLen).join(','));
  check('one render per look: the three zombies share one', p0.renders <= 2 && p0.cached <= 2, JSON.stringify(p0));
  for (let i = 0; i < 3; i++) await ev(() => window.__octabrix.scoreboard.refresh());
  await ev(async () => {
    const o = window.__octabrix;
    o.freeze(false);
    await new Promise((r) => setTimeout(r, 1200)); // the live scoreboard refreshes a few times a second
    o.freeze(true);
  });
  const p1 = await ev(() => window.__octabrix.scoreboard.portraits());
  check('portraits are cached (no new renders on refreshes)', p1.renders === p0.renders, `${p0.renders} -> ${p1.renders}`);
  const st = await ev(() => window.__octabrix.scoreboard.describe().stats);
  check('cheap updates: refreshes without changes do not rebuild', st.refreshes >= 5 && st.rebuilds < st.refreshes, JSON.stringify(st));
  const head = await ev(() => {
    const o = window.__octabrix;
    o.player.setColorOverride({ torso: [200, 30, 30] });
    o.scoreboard.refresh();
    const r = o.scoreboard.portraits();
    o.player.setColorOverride(null);
    o.scoreboard.refresh();
    return { r, again: o.scoreboard.portraits() };
  });
  check('a new outfit gets a new portrait, an old one comes from the cache', head.r.renders === p1.renders + 1 && head.again.renders === head.r.renders, JSON.stringify(head));
  await ev(({ z2, z3 }) => {
    const o = window.__octabrix;
    o.teleport(0, 0.4, 14, Math.PI);
    o.setCam(-6, 9, 30, -12, -14);
    o.npcTeleport(z2, 4, 0.4, 4, 0);
    o.npcTeleport(z3, -4, 0.4, 5, 0);
    o.npcAdvance(0.05);
  }, ids);
  await shot('scoreboard-ffa');

  // ---- the toggle -------------------------------------------------------------------------------
  const key1 = (type) => ev((type) => window.dispatchEvent(new KeyboardEvent(type, { code: 'Backquote', key: '`', bubbles: true })), type);
  const t0 = await ev(() => window.__octabrix.scoreboard.describe());
  await key1('keydown');
  await key1('keyup');
  const t1 = await ev(() => window.__octabrix.scoreboard.describe());
  check('tapping ` collapses the scoreboard to its header bar', t1.collapsed && !t1.bodyShown && t1.shown, JSON.stringify(t1.head));
  check('no layout jump: the header bar stays put', JSON.stringify(t1.head) === JSON.stringify(t0.head), `${JSON.stringify(t0.head)} -> ${JSON.stringify(t1.head)}`);
  await key1('keydown');
  const peek = await ev(() => window.__octabrix.scoreboard.describe());
  await page.waitForTimeout(450);
  await key1('keyup');
  const t2 = await ev(() => window.__octabrix.scoreboard.describe());
  check('holding ` peeks: open while held, collapsed again on release', !peek.collapsed && peek.bodyShown && t2.collapsed);
  await key1('keydown');
  await key1('keyup');
  const t3 = await ev(() => window.__octabrix.scoreboard.describe());
  check('tapping ` again expands it', !t3.collapsed && t3.bodyShown);
  const click = await ev(() => {
    const h = document.querySelector('#scoreboard .sb-head');
    h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    const a = window.__octabrix.scoreboard.describe().collapsed;
    h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    return { a, b: window.__octabrix.scoreboard.describe().collapsed };
  });
  check('clicking the header bar toggles it', click.a === true && click.b === false);
  const pk = await ev(() => {
    const o = window.__octabrix.scoreboard;
    o.toggle(); // collapsed
    o.peek(true); // controller Back held
    const a = o.describe();
    o.peek(false);
    const b = o.describe();
    o.toggle();
    return { a: a.collapsed, b: b.collapsed };
  });
  check('controller hold (peek) shows it and lets go', pk.a === false && pk.b === true);
  const help = await ev(() => {
    window.__octabrixInput.openHelp('keys');
    const k = document.querySelector('.input-help')?.textContent ?? '';
    window.__octabrixInput.openHelp('pad');
    const p = document.querySelector('.input-help')?.textContent ?? '';
    document.querySelector('.input-help')?.remove();
    return { k: /backtick/.test(k) && /scoreboard/i.test(k), p: /Hold: show the scoreboard/.test(p) };
  });
  check('the controls help lists ` and the Back hold', help.k && help.p, JSON.stringify(help));

  // ---- PvP off hides the frag columns ----------------------------------------------------------
  await ev(() => window.__octabrix.settings.setLevel({ damageMode: 'pvp-off' }));
  b = await board();
  check('PvP off: frags, deaths and streak columns hidden', b.noPvp && b.rows.every((r) => !r.pvpShown), `noPvp=${b.noPvp}`);
  await ev(() => window.__octabrix.settings.setLevel({ damageMode: 'none' }));
  b = await board();
  check('Invincible: columns hidden too', b.noPvp && b.rows.every((r) => !r.pvpShown));
  await ev(() => window.__octabrix.settings.setLevel({ damageMode: 'normal' }));
  b = await board();
  check('PvP on again: columns back', !b.noPvp && b.rows.every((r) => r.pvpShown));

  // ---- teams: grouped, team colours, totals; friendly fire counts negative ----------------------
  const teams = await ev(({ G }) => {
    const o = window.__octabrix;
    o.play(false);
    o.settings.setLevel({ teams: 2, autoTeams: true, friendlyFire: true });
    const mk = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', props, solid: false }).id;
    const bp = { type: 'bot', weapon: 'tool-sword', align: 'player', target: 'none', patrol: 'stand', speed: 8, health: 100, respawn: true, respawnDelay: 2, range: 40, dir: 2, damage: 10 };
    const red = mk(-12, 6, { ...bp, team: 'red' });
    const blue = mk(12, 6, { ...bp, team: 'blue' });
    o.play(true);
    o.freeze(true);
    o.setNoTarget(true);
    o.teleport(0, G, 16, Math.PI);
    o.npcAdvance(0.1);
    const fresh = o.scoreboard.scores();
    const myTeam = o.settings.team();
    o.npcDamage(blue, 999); // an enemy: +1
    o.npcDamage(red, 999); // a team mate (friendly fire on): -1
    const N = (id) => o.npcs.npcs.get(id);
    o.npcAdvance(2.5);
    // the blue bot kills a zombie
    const zid = [...o.npcs.npcs.values()].find((n) => n.cfg.type === 'zombie').brickId;
    o.npcs.damageNpc(N(zid), 999, null, 0, o.npcs.combatant(N(blue)), N(blue));
    return { red, blue, zid, fresh, myTeam, log: o.scoreboard.log().slice(-3) };
  }, { G });
  check('scores reset on entering play', Object.keys(teams.fresh).length === 0, JSON.stringify(teams.fresh));
  s = await sc();
  check('friendly-fire kill counts negative', teams.myTeam === 0 && teams.log[1]?.teamkill === true && s.local.frags === 0 && s.local.score === 0, JSON.stringify({ log: teams.log, local: s.local }));
  b = await board();
  const tRed = b.teams.find((t) => t.team === '0');
  const tBlue = b.teams.find((t) => t.team === '1');
  const tNone = b.teams.find((t) => t.team === 'none');
  check('teams on: grouped under Red and Blue (no "No team" group: zombies are not listed)', !!tRed && !!tBlue && !tNone && /^Red \(2\)/.test(tRed.name) && /^Blue \(1\)/.test(tBlue.name), b.teams.map((t) => t.name).join(' | '));
  check('team headers in the team colours', tRed.color === 'rgb(196, 40, 28)' && tBlue.color === 'rgb(13, 105, 172)', `${tRed.color} / ${tBlue.color}`);
  check('team totals: score, frags, deaths', tBlue.score === 'Score 1' && tBlue.k === '1' && tBlue.d === '1' && tRed.score === 'Score 0' && tRed.k === '0' && tRed.d === '1', JSON.stringify({ tRed, tBlue }));
  const ord = b.order;
  check('rows sit under their team, best team first', ord[0] === '#1' && ord.indexOf(key(teams.blue)) > ord.indexOf('#1') && ord.indexOf(key(teams.blue)) < ord.indexOf('#0') && ord.indexOf('local') > ord.indexOf('#0') && ord.indexOf(key(teams.red)) > ord.indexOf('#0') && !ord.includes('#none'), ord.join(' '));
  const lr2 = b.rows.find((r) => r.key === 'local');
  const br = b.rows.find((r) => r.key === key(teams.blue));
  check('names in the team colour on a team; bots tagged BOT', lr2.color === 'rgb(196, 40, 28)' && br.color === 'rgb(13, 105, 172)' && br.tag === 'BOT', `${lr2.color} / ${br.color} / ${br.tag}`);
  await ev(({ red, blue }) => {
    const o = window.__octabrix;
    o.npcAdvance(2.5);
    o.npcTeleport(red, -4, 0.4, 6, 0);
    o.npcTeleport(blue, 4, 0.4, 6, 0);
    o.teleport(0, 0.4, 14, Math.PI);
    o.npcAdvance(0.05);
    o.setCam(-6, 9, 30, -12, -14);
  }, teams);
  await shot('scoreboard-teams');
  await page.locator('#scoreboard').screenshot({ path: `${outDir}/scoreboard-panel.png` });
  await ev(() => {
    window.__octabrix.scoreboard.toggle();
  });
  await shot('scoreboard-collapsed');
  await ev(() => {
    const o = window.__octabrix;
    o.scoreboard.toggle();
    o.play(false);
  });
  const edit = await ev(() => window.__octabrix.scoreboard.describe());
  check('hidden in the editor', !edit.shown);
} catch (e) {
  check('test script ran to the end', false, String(e?.message ?? e).slice(0, 300));
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
const failed = out.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : `all ${out.length} passed`);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
