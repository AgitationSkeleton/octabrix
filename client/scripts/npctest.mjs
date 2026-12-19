// Headless test of the NPC presets (zombie, skeleton, bot, NPC), their Configure settings, save and
// load, the AI in play mode, the building tools on NPCs, special bricks acting on them, healing,
// sounds and the scoreboard rule, through the window.__octabrix hooks and the panels' DOM (no
// desktop input). Saves review renders to review/renders/npcs/.
//
//   npx vite build --outDir dist-npc && OCTABRIX_DIST=dist-npc node scripts/npctest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/npcs');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5601);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
// a real gamepad may be plugged in: the tests see none
await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [null, null, null, null] }));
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
// the wave 4 fixes' review images go next to the others, in their own folder
const fixDir = resolve(outDir, '..', 'npcfix');
mkdirSync(fixDir, { recursive: true });
const shotFix = async (name) => {
  await frames(3);
  await page.screenshot({ path: `${fixDir}/${name}.png` });
};

const out = [];
const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
const ev = (fn, arg) => page.evaluate(fn, arg);
const G = 0.4; // ground top of the reset level (one plate)
/** Point the camera at the middle of some NPC figures (all if no ids), from offset (dx, dy, dz). */
const lookAtNpcs = (ids, off = [6, 7, 18]) =>
  ev(({ ids, off }) => {
    const o = window.__octabrix;
    const list = o.npcList().filter((n) => n.alive && (!ids || ids.includes(n.id)));
    if (!list.length) return;
    const c = [0, 1, 2].map((i) => list.reduce((a, n) => a + n.pos[i], 0) / list.length);
    c[1] += 2.6;
    const from = c.map((v, i) => v + off[i]);
    const d = c.map((v, i) => v - from[i]);
    const yaw = (Math.atan2(-d[0], -d[2]) * 180) / Math.PI;
    const pitch = (Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI;
    o.setCam(from[0], from[1], from[2], yaw, pitch);
  }, { ids, off });

try {
await page.goto(`${base}?cam=0,60,0,0,-89.9&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

// ---- 1. place each NPC preset from the Placer panel ------------------------------------------
const placed = await ev(async () => {
  const o = window.__octabrix;
  o.resetLevel();
  o.setCam(0, 60, 0, 0, -89.9);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = { buttons: {}, bricks: {} };
  const at = { 'npc-zombie': [400, 260], 'npc-skeleton': [560, 260], 'npc-bot': [720, 260], 'npc-npc': [880, 260], 'npc-waypoint': [640, 460] };
  for (const [id, xy] of Object.entries(at)) {
    const btn = document.querySelector(`[data-preset="${id}"]`);
    r.buttons[id] = !!btn && btn.disabled === false;
    btn?.click();
    o.setTool('place');
    const maxId = Math.max(0, ...o.world.bricks.keys());
    o.click(...xy);
    const fresh = [...o.world.bricks.values()].filter((b) => b.id > maxId);
    r.bricks[id] = fresh.map((b) => ({ id: b.id, kind: b.kind, props: b.props, solid: b.solid, sx: b.sx, sz: b.sz }));
  }
  r.list = o.npcList();
  r.player = o.player.spec;
  return r;
});
for (const id of ['npc-zombie', 'npc-skeleton', 'npc-bot', 'npc-npc', 'npc-waypoint']) {
  const b = placed.bricks[id];
  check(`place preset ${id}`, placed.buttons[id] && b.length === 1 && b[0].kind === (id === 'npc-waypoint' ? 'waypoint' : 'npc') && b[0].solid === false, JSON.stringify(b?.[0]?.props ?? {}).slice(0, 90));
}
const ids = Object.fromEntries(Object.entries(placed.bricks).map(([k, v]) => [k.slice(4), v[0]?.id]));
const fig = (id) => placed.list.find((n) => n.id === id);
const z0 = fig(ids.zombie);
const s0 = fig(ids.skeleton);
const b0 = fig(ids.bot);
const n0 = fig(ids.npc);
check('every spawner stands a figure in edit mode', placed.list.length === 4 && placed.list.every((n) => n.visible && n.alive));
check('zombie: green head and arms, brown body, skull face, enemy, no weapon',
  z0 && z0.colors.head[1] > z0.colors.head[0] && z0.colors.leftArm[1] > z0.colors.leftArm[0] && z0.colors.torso[0] > z0.colors.torso[1] && z0.colors.leftLeg[0] > z0.colors.leftLeg[2] && z0.face === 'skull-fiend' && z0.align === 'enemy' && z0.tool === null,
  JSON.stringify(z0?.colors));
check('skeleton: skeleton body variants, skull face, cutlass, enemy',
  s0 && s0.variants?.torso === 'skeleton' && s0.variants?.leftLeg === 'skeleton' && s0.face === 'skull-grin' && s0.tool === 'tool-cutlass' && s0.align === 'enemy', JSON.stringify(s0?.variants));
check("bot starts with the player's look and a weapon", b0 && JSON.stringify(b0.colors) === JSON.stringify(placed.player.colors) && b0.face === placed.player.face && !!b0.tool, `${b0?.tool}`);
check('NPC is friendly / neutral and targets nobody by default', n0 && n0.align === 'neutral' && placed.bricks['npc-npc'][0].props.target === 'none');
await lookAtNpcs(null, [4, 9, 26]);
await shot('edit-spawners');
await ev(() => window.__octabrix.setCam(0, 60, 0, 0, -89.9));
await frames(2);

// ---- 2. Configure: per-NPC settings, outfit maker with save / load ---------------------------
const cfg = await ev(async () => {
  const o = window.__octabrix;
  const r = {};
  const setVal = (el, v, evs = ['input', 'change']) => {
    el.value = String(v);
    evs.forEach((e) => el.dispatchEvent(new Event(e)));
  };
  const choose = (dlg, key, value) => {
    const sel = dlg.querySelector(`[data-prop="${key}"]`);
    const opt = [...sel.options].find((op) => op.dataset.value === String(value));
    setVal(sel, opt.value, ['change']);
  };
  o.setTool('configure');
  o.click(400, 260);
  let dlg = document.querySelector('.config-dialog');
  r.opened = !!dlg;
  r.title = dlg?.querySelector('.dialog-title')?.textContent;
  const id = Number(dlg?.dataset.brick);
  r.id = id;
  r.fields = [...dlg.querySelectorAll('[data-prop]')].map((e) => e.dataset.prop);
  setVal(dlg.querySelector('[data-prop="health"]'), 60);
  setVal(dlg.querySelector('[data-prop="speed"]'), 9);
  setVal(dlg.querySelector('[data-prop="damage"]'), 25);
  setVal(dlg.querySelector('[data-prop="respawnDelay"]'), 2);
  const rs = dlg.querySelector('[data-prop="respawn"]');
  rs.checked = true;
  rs.dispatchEvent(new Event('change'));
  choose(dlg, 'patrol', 'stand');
  dlg.querySelector('[data-action="ok"]').click();
  r.props = { ...o.world.bricks.get(id).props };
  o.session.undo();
  r.undone = o.world.bricks.get(id).props.health;
  o.session.redo();
  r.redone = o.world.bricks.get(id).props.health;

  // the bot: outfit maker, load a player outfit, save it as a bot outfit, weapon choice
  localStorage.setItem('octabrix.outfits.v1', JSON.stringify([{ name: 'Pirate', spec: { ...o.player.spec, colors: { ...o.player.spec.colors, torso: [196, 40, 28] } }, saved: Date.now() }]));
  o.click(720, 260);
  dlg = document.querySelector('.config-dialog');
  r.botId = Number(dlg?.dataset.brick);
  choose(dlg, 'weapon', 'tool-rocket-launcher');
  dlg.querySelector('[data-action="outfit-edit"]').click();
  await new Promise((res) => requestAnimationFrame(res));
  const sel = document.querySelector('[data-field="npc-outfit"]');
  r.editorOpen = !!sel && dlg.style.display === 'none';
  r.groups = sel ? [...sel.querySelectorAll('optgroup')].map((g) => g.label) : [];
  const opt = sel && [...sel.options].find((op) => op.value === 'me:Pirate');
  if (opt) {
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change'));
  }
  const nm = document.querySelector('[data-field="npc-outfit-name"]');
  if (nm) {
    nm.value = 'Red Knight';
    document.querySelector('[data-action="npc-outfit-save"]').click();
  }
  r.botSaved = JSON.parse(localStorage.getItem('octabrix.botOutfits.v1') ?? '[]').map((x) => x.name);
  r.previewTorso = o.npcState(r.botId)?.colors.torso;
  // close the outfit maker (its x): back to the property sheet
  const x = [...document.querySelectorAll('.dialog-title button')].find((b) => b.textContent === 'x' && !b.closest('.config-dialog'));
  x?.click();
  dlg = document.querySelector('.config-dialog');
  r.backToSheet = !!dlg && dlg.style.display !== 'none';
  dlg?.querySelector('[data-action="ok"]').click();
  const bb = o.world.bricks.get(r.botId);
  r.botWeapon = bb.props.weapon;
  r.botOutfitTorso = bb.props.outfit ? JSON.parse(bb.props.outfit).colors.torso : null;
  r.botFig = o.npcState(r.botId);
  return r;
});
check('Configure opens the NPC sheet with every setting', cfg.opened && cfg.id === ids.zombie && ['type', 'health', 'align', 'team', 'target', 'range', 'patrol', 'radius', 'speed', 'damage', 'respawn', 'respawnDelay', 'weapon'].every((k) => cfg.fields.includes(k)), `${cfg.title}: ${cfg.fields.join(',')}`);
check('Configure sets health, speed, damage, respawn, patrol', cfg.props.health === 60 && cfg.props.speed === 9 && cfg.props.damage === 25 && cfg.props.respawn === true && cfg.props.respawnDelay === 2 && cfg.props.patrol === 'stand', JSON.stringify(cfg.props).slice(0, 160));
check('NPC settings undo and redo', cfg.undone === 100 && cfg.redone === 60, `${cfg.undone} / ${cfg.redone}`);
check('outfit maker opens with bot and player outfits', cfg.editorOpen && cfg.groups.includes('My outfits'), cfg.groups.join(','));
check('outfit maker saves a bot outfit', cfg.botSaved.includes('Red Knight') && cfg.backToSheet, cfg.botSaved.join(','));
check('loading a player outfit dresses the bot', JSON.stringify(cfg.botOutfitTorso) === '[196,40,28]' && JSON.stringify(cfg.botFig?.colors.torso) === '[196,40,28]', JSON.stringify(cfg.botOutfitTorso));
check('bot weapon choice', cfg.botWeapon === 'tool-rocket-launcher' && cfg.botFig?.tool === 'tool-rocket-launcher', cfg.botWeapon);
await lookAtNpcs([cfg.botId], [3, 3, 10]);
await shot('edit-configured');

// ---- 3. save and load: exact round trip, No Target saved with the level ----------------------
const rt = await ev(async () => {
  const o = window.__octabrix;
  const r = {};
  r.off = await o.npcRoundTrip();
  o.setNoTarget(true);
  r.on = await o.npcRoundTrip();
  r.reload = await o.reloadBinary();
  r.after = o.world.npcSettings.noTarget;
  r.list = o.npcList().length;
  const z = [...o.world.specials.values()].find((b) => b.kind === 'npc' && b.props.type === 'zombie');
  r.zprops = z?.props;
  o.setNoTarget(false);
  return r;
});
check('NPC settings: binary and JSON round trip', rt.off.binaryOk && rt.off.jsonOk && rt.on.binaryOk && rt.on.jsonOk && rt.off.spawners === 4, JSON.stringify(rt.on));
check('No Target is saved with the level and reloads', rt.on.noTarget === true && rt.after === true && rt.list === 4 && rt.zprops?.health === 60);

// ---- 4. a zombie chases and damages the player; No Target stops it --------------------------
// arena: zombie at (0, 0), the player at z = 16 on a one-brick step the zombie has to walk up
const chase = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  const zp = { type: 'zombie', weapon: '', align: 'enemy', target: 'players', patrol: 'stand', speed: 8, damage: 10, health: 60, respawn: true, respawnDelay: 2, range: 40, dir: 0 };
  const z = o.placeBrick({ type: 'plate', x: -2, y: 1, z: -2, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', props: zp, solid: false });
  o.placeBrick({ type: 'brick', x: -6, y: 1, z: 6, sx: 12, sy: 3, sz: 14, rot: 0, color: 5, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false });
  o.play(true);
  o.freeze(true);
  o.teleport(0, G + 1.2, 16, Math.PI);
  o.setPlayCam(0, -0.35, 22);
  const r = { id: z.id };
  r.start = o.npcState(z.id);
  o.npcAdvance(3.2); // spawn protection runs out
  r.h0 = o.life().health;
  for (let k = 0; k < 50; k++) {
    o.teleport(0, G + 1.2, 16, Math.PI);
    o.npcAdvance(0.1);
    if (o.life().health < r.h0 - 15) break;
  }
  r.mid = o.npcState(z.id);
  r.h1 = o.life().health;
  r.events = o.npcEvents().filter((e) => e.startsWith('target') || e.startsWith('hit')).slice(0, 6);
  r.locos = r.mid.loco;
  return r;
}, { G });
check('zombie spawns on its marker in play', chase.start && chase.start.alive && Math.abs(chase.start.pos[2]) < 0.5, JSON.stringify(chase.start?.pos));
check('zombie spots and chases the player', chase.events.some((e) => e === `target ${chase.id} -> player`) && chase.mid.pos[2] > 8, JSON.stringify(chase.mid.pos));
check('zombie walks up a one-brick ledge', chase.mid.pos[1] > G + 1.1, `y=${chase.mid.pos[1]}`);
check('zombie damages the player', chase.h1 < chase.h0 - 5 && chase.events.some((e) => e.startsWith(`hit player ${chase.id}`)), `${chase.h0} -> ${chase.h1}`);
await lookAtNpcs([chase.id], [10, 5, 9]);
await shot('play-zombie-attack');
const walk = await ev(({ id }) => {
  const o = window.__octabrix;
  o.npcTeleport(id, 0, 0.4, -14, 0);
  o.npcAdvance(0.6);
  return o.npcState(id).loco;
}, { id: chase.id });
check('zombie shambles with its arms out', walk === 'shamble', walk);

const nt = await ev(({ id }) => {
  const o = window.__octabrix;
  o.setNoTarget(true);
  o.npcAdvance(0.4);
  const h0 = o.life().health;
  const n0 = o.npcEvents().filter((e) => e.startsWith(`hit player ${id}`)).length;
  for (let k = 0; k < 40; k++) {
    o.teleport(0, 1.6, 16, Math.PI);
    o.npcAdvance(0.1);
  }
  return { h0, h1: o.life().health, target: o.npcState(id).target, hits: o.npcEvents().filter((e) => e.startsWith(`hit player ${id}`)).length - n0 };
}, { id: chase.id });
check('No Target: the zombie stops targeting and hurting the player', nt.target === null && nt.hits === 0 && nt.h1 >= nt.h0, JSON.stringify(nt));

// ---- 5. the player's sword kills the zombie; it falls apart and respawns ---------------------
const kill = await ev(({ id }) => {
  const o = window.__octabrix;
  const r = {};
  o.selectSlot('w:tool-sword');
  const p = [0, 0.4, 0];
  o.npcAdvance(0.1);
  let swings = 0;
  for (let k = 0; k < 16 && o.npcState(id).alive; k++) {
    o.npcTeleport(id, p[0], p[1], p[2], 0);
    o.teleport(p[0], p[1], p[2] + 3.4, Math.PI);
    o.setPlayCam(0, -0.25, 12);
    o.setInput({ attack: true });
    o.npcAdvance(0.05);
    o.setInput({ attack: false });
    o.npcAdvance(0.7);
    swings++;
  }
  r.swings = swings;
  r.blade = o.npcEvents().filter((e) => e.startsWith(`player blade ${id}`)).length;
  r.dead = o.npcState(id);
  r.ragdoll = !!o.npcs.npcs.get(id).ragdoll;
  return r;
}, { id: chase.id });
await ev(() => window.__octabrix.setCam(8, 6, 10, 40, -25));
await shot('play-ragdoll');
const back = await ev(({ id }) => {
  const o = window.__octabrix;
  o.npcAdvance(2.5);
  o.selectSlot('none');
  return o.npcState(id);
}, { id: chase.id });
check("player's sword hits the zombie", kill.blade >= 1, `${kill.blade} hits in ${kill.swings} swings`);
check('zombie dies with the ragdoll', kill.dead.alive === false && kill.dead.visible === false && kill.ragdoll && kill.dead.stats.deaths === 1, JSON.stringify(kill.dead.stats));
check('zombie respawns on its marker with full health', back.alive && back.health === 60 && back.stats.respawns === 1 && Math.hypot(back.pos[0], back.pos[2]) < 1, JSON.stringify(back.pos));

// ---- 6. player bolts and rockets hurt NPCs ---------------------------------------------------
const shots = await ev(({ id }) => {
  const o = window.__octabrix;
  const T = o.THREE;
  o.npcTeleport(id, 0, 0.4, 0, 0);
  const n = o.npcState(id);
  const h0 = n.health;
  const p = n.pos;
  o.projectiles.fire('bolt', new T.Vector3(p[0], p[1] + 2.6, p[2] + 8), new T.Vector3(0, 0, -1), [255, 60, 40]);
  for (let k = 0; k < 20; k++) o.projectiles.update(1 / 60);
  const h1 = o.npcState(id).health;
  o.projectiles.explode(new T.Vector3(p[0] + 1, p[1] + 1, p[2]));
  const h2 = o.npcState(id);
  return { h0, h1, h2: h2.health, alive: h2.alive };
}, { id: chase.id });
check("player's bolt damages an NPC", shots.h1 < shots.h0, `${shots.h0} -> ${shots.h1}`);
check('an explosion damages an NPC', shots.h2 < shots.h1 || !shots.alive, `${shots.h1} -> ${shots.h2}`);

// ---- 7. a player-aligned bot fights a zombie -------------------------------------------------
const ally = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.play(false);
  o.resetLevel();
  const mk = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', props, solid: false });
  const spec = JSON.stringify({ ...o.player.spec, tool: null });
  const bot = mk(-2, 10, { type: 'bot', outfit: spec, weapon: 'tool-sword', align: 'player', target: 'enemies', patrol: 'stand', speed: 12, damage: 30, health: 200, range: 40, dir: 2 });
  const zom = mk(-2, -10, { type: 'zombie', weapon: '', align: 'enemy', target: 'players', patrol: 'stand', speed: 6, damage: 10, health: 90, range: 40, dir: 0 });
  o.setNoTarget(true); // the zombie leaves the player alone; it still fights the player's allies
  o.play(true);
  o.freeze(true);
  o.teleport(24, G, 24, 0);
  const r = { bot: bot.id, zom: zom.id };
  let shotTaken = false;
  for (let k = 0; k < 80; k++) {
    o.npcAdvance(0.1);
    if (!shotTaken && o.npcEvents().some((e) => e.startsWith(`hit npc ${bot.id}->`))) shotTaken = true;
    if (!o.npcState(zom.id).alive) break;
  }
  r.events = o.npcEvents().filter((e) => e.startsWith('target') || e.startsWith('hit npc') || e.startsWith('die')).slice(0, 12);
  r.zomS = o.npcState(zom.id);
  r.botS = o.npcState(bot.id);
  // look at them for the render
  const b = r.botS.pos;
  o.teleport(b[0] + 6, G, b[2] + 10, Math.PI);
  o.setPlayCam(0.5, -0.3, 16);
  o.npcAdvance(0.05);
  return r;
}, { G });
check('player-aligned bot targets the zombie', ally.bot && ally.events.some((e) => e === `target ${ally.bot} -> ${ally.zom}`), `bot ${ally.bot} zombie ${ally.zom}: ` + ally.events.join(' | '));
check('player-aligned bot hits the zombie', ally.events.some((e) => e.startsWith(`hit npc ${ally.bot}->${ally.zom}`)) && (ally.zomS.health < 90 || !ally.zomS.alive), `zombie ${ally.zomS.health}`);
check('the zombie fights back against the bot (not the player: No Target)', ally.events.some((e) => e === `target ${ally.zom} -> ${ally.bot}`));
await lookAtNpcs(null, [10, 6, 12]);
await shot('play-bot-vs-zombie');

// ---- 8. teams: uniform and weapon colour, friendly fire ---------------------------------------
const teams = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.play(false);
  o.setNoTarget(false);
  o.resetLevel();
  o.settings.setLevel({ teams: 2, autoTeams: true, friendlyFire: false });
  const mk = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', props, solid: false });
  const spec = JSON.stringify({ ...o.player.spec, tool: null });
  const red = mk(-10, 0, { type: 'bot', outfit: spec, weapon: 'tool-megaphone-blaster', align: 'player', team: 'red', target: 'enemies', patrol: 'stand', health: 100, dir: 1 });
  const blue = mk(8, 0, { type: 'bot', outfit: spec, weapon: 'tool-beam-saber', align: 'player', team: 'blue', target: 'enemies', patrol: 'stand', health: 100, dir: 3 });
  o.play(true);
  o.freeze(true);
  const r = { team: o.settings.team() };
  const colors = o.settings.effective().teamColors;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  r.red = o.npcState(red.id);
  r.blue = o.npcState(blue.id);
  r.redRGB = rgb(colors[0]);
  r.blueRGB = rgb(colors[1]);
  // keep the bots apart while the friendly-fire checks run
  const mine = r.team === 0 ? red : blue;
  const other = r.team === 0 ? blue : red;
  const T = o.THREE;
  o.teleport(0, G, 40, Math.PI);
  o.npcAdvance(0.1);
  const park = () => {
    o.npcTeleport(mine.id, -30, G, -30, 0);
    o.npcTeleport(other.id, 30, G, -30, 0);
  };
  park();
  const shoot = () => {
    park();
    o.projectiles.fire('bolt', new T.Vector3(-30, G + 2.6, -24), new T.Vector3(0, 0, -1), [255, 60, 40]);
    for (let k = 0; k < 12; k++) o.projectiles.update(1 / 60);
  };
  const h0 = o.npcState(mine.id).health;
  shoot();
  r.ffOff = [h0, o.npcState(mine.id).health];
  // a team-mate bot's bolt does not hurt the player either
  o.npcAdvance(3.2); // the player's spawn protection runs out
  park();
  const mateNpc = o.npcs.npcs.get(mine.id);
  const pp = o.playState().pos;
  const ph0 = o.life().health;
  o.projectiles.fire('bolt', new T.Vector3(pp[0], pp[1] + 2.6, pp[2] - 6), new T.Vector3(0, 0, 1), [0, 0, 255], mateNpc);
  for (let k = 0; k < 12; k++) o.projectiles.update(1 / 60);
  r.mateShot = [ph0, o.life().health];
  o.settings.setLevel({ friendlyFire: true });
  const h1 = o.npcState(mine.id).health;
  shoot();
  r.ffOn = [h1, o.npcState(mine.id).health];
  // the two bots are on different teams: they fight
  o.settings.setLevel({ friendlyFire: false });
  o.npcTeleport(red.id, -8, G, 0, Math.PI / 2);
  o.npcTeleport(blue.id, 6, G, 0, -Math.PI / 2);
  for (let k = 0; k < 20; k++) o.npcAdvance(0.1);
  r.events = o.npcEvents().filter((e) => e.startsWith('target')).slice(0, 6);
  r.ids = { red: red.id, blue: blue.id };
  o.teleport(0, G, 22, Math.PI);
  o.setPlayCam(0, -0.3, 14);
  o.npcAdvance(0.05);
  return r;
}, { G });
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
check('team bots wear the team colour', eq(teams.red.torsoShown, teams.redRGB) && eq(teams.blue.torsoShown, teams.blueRGB), JSON.stringify([teams.red.torsoShown, teams.blue.torsoShown]));
check('team bots use the team colour for blades and bolts', eq(teams.red.weaponColor, teams.redRGB) && eq(teams.blue.weaponColor, teams.blueRGB), JSON.stringify([teams.red.weaponColor, teams.blue.weaponColor]));
check('friendly fire off: the player cannot hurt a team-mate bot', teams.ffOff[0] === teams.ffOff[1], JSON.stringify(teams.ffOff));
check("friendly fire off: a team-mate bot's shot cannot hurt the player", teams.mateShot[0] === teams.mateShot[1], JSON.stringify(teams.mateShot));
check('friendly fire on: the player can hurt a team-mate bot', teams.ffOn[1] < teams.ffOn[0], JSON.stringify(teams.ffOn));
check('bots of different teams fight each other', teams.events.some((e) => e === `target ${teams.ids.red} -> ${teams.ids.blue}` || e === `target ${teams.ids.blue} -> ${teams.ids.red}`), teams.events.join(' | '));

// ---- 9. nameplates show NPCs (host setting All / Players / NPCs / None) ------------------------
await lookAtNpcs(null, [0, 6, 20]);
const plates = {};
for (const mode of ['npcs', 'players', 'none', 'all']) {
  await ev((mode) => window.__octabrix.settings.setLevel({ nameplates: mode }), mode);
  await frames(3);
  plates[mode] = await ev(() => window.__octabrix.settings.nameplates().filter((p) => p.kind === 'npc'));
}
check('nameplates list the NPCs with their health', plates.all.length >= 2 && plates.all.some((p) => p.name === 'Bot' && p.fill > 0), JSON.stringify(plates.all.slice(0, 2)));
check('nameplates All / NPCs show NPCs', plates.all.some((p) => p.shown) && plates.npcs.some((p) => p.shown), JSON.stringify(plates.npcs.map((p) => p.shown)));
check('nameplates Players / None hide NPCs', plates.players.every((p) => !p.shown) && plates.none.every((p) => !p.shown));
await lookAtNpcs(null, [0, 6, 20]);
await shot('play-teams-nameplates');

// ---- 10. leaving play resets the NPCs; room-filling bots (host setting) ----------------------
const reset = await ev(() => {
  const o = window.__octabrix;
  const r = {};
  const ids = o.npcList().map((n) => n.id);
  o.settings.setLevel({ friendlyFire: true });
  r.dmg = o.npcDamage(ids[0], 1000);
  r.deadInPlay = !o.npcState(ids[0]).alive;
  o.play(false);
  r.after = o.npcList().map((n) => ({ alive: n.alive, visible: n.visible, pos: n.pos }));
  o.settings.setLevel({ teams: 0 });
  o.settings.setHost({ bots: { enabled: true, quota: 4 } });
  o.play(true);
  o.freeze(true);
  r.fillers = o.npcList().filter((n) => n.id < 0).map((n) => n.label);
  o.npcAdvance(1);
  r.fillerAlive = o.npcList().filter((n) => n.id < 0 && n.alive).length;
  o.play(false);
  r.fillersAfter = o.npcList().filter((n) => n.id < 0).length;
  o.settings.setHost({ bots: { enabled: false, quota: 0 } });
  return r;
});
check('leaving play restores every NPC (dead ones too) at its spawner', reset.deadInPlay && reset.after.every((n) => n.alive && n.visible), JSON.stringify(reset.after));
check('host bots setting fills the room with bots while playing', reset.fillers.length === 3 && reset.fillerAlive === 3 && reset.fillersAfter === 0, reset.fillers.join(','));

// ---- 10b. collision: NPCs and the player cannot walk through each other ----------------------
const coll = await ev(({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  o.settings.setLevel({ teams: 0, friendlyFire: false });
  o.setNoTarget(false);
  const S = [0, 0, 0, 0, 0, 0];
  const mk = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: S, locked: false, kind: 'npc', props, solid: false }).id;
  // a neutral NPC standing still in the player's way
  const post = mk(-2, -2, { type: 'npc', align: 'neutral', target: 'none', patrol: 'stand', speed: 5, health: 100, line: '' });
  // a corridor three studs wide: a standing zombie blocks it for a second zombie chasing the player
  o.placeBrick({ type: 'brick', x: 18, y: 1, z: -20, sx: 2, sy: 15, sz: 40, rot: 0, color: 5, opacity: 1, surfaces: S, locked: false });
  o.placeBrick({ type: 'brick', x: 23, y: 1, z: -20, sx: 2, sy: 15, sz: 40, rot: 0, color: 5, opacity: 1, surfaces: S, locked: false });
  // (small markers: the corridor is narrower than the usual 4 x 4 one)
  const small = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 2, sy: 1, sz: 2, rot: 0, color: 2, opacity: 0.6, surfaces: S, locked: false, kind: 'npc', props, solid: false }).id;
  const plug = small(20.5, 3, { type: 'zombie', align: 'enemy', target: 'none', patrol: 'stand', speed: 6, health: 500 });
  const chaser = small(20.5, -13, { type: 'zombie', align: 'enemy', target: 'players', patrol: 'stand', speed: 9, health: 500, range: 60 });

  o.play(true);
  o.freeze(true);
  o.npcAdvance(0.2);
  // the player walks at the standing NPC from 8 studs away
  o.teleport(0, G, -8, 0);
  o.setPlayCam(Math.PI, -0.3, 16); // the camera looks along +z, so forward walks at the NPC
  o.setInput({ forward: true });
  let minPost = 99;
  for (let k = 0; k < 30; k++) {
    o.npcAdvance(0.05);
    const p = o.playState().pos;
    const n = o.npcState(post);
    minPost = Math.min(minPost, Math.hypot(p[0] - n.pos[0], p[2] - n.pos[2]));
  }
  o.setInput({ forward: false });
  const r = { minPost, playerZ: o.playState().pos[2], postZ: o.npcState(post).pos[2] };
  // the player stands at the far end of the corridor: the chaser runs into the standing zombie
  o.teleport(21, G, 14, Math.PI);
  let minZ = 99;
  let minPlayer = 99;
  for (let k = 0; k < 80; k++) {
    o.teleport(21, G, 14, Math.PI);
    o.npcAdvance(0.05);
    const a = o.npcState(plug);
    const b = o.npcState(chaser);
    minZ = Math.min(minZ, Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]));
    minPlayer = Math.min(minPlayer, Math.hypot(b.pos[0] - 21, b.pos[2] - 14));
  }
  r.npcGap = minZ;
  r.chaserTarget = o.npcState(chaser).target;
  r.chaserZ = o.npcState(chaser).pos[2];
  o.play(false);
  return r;
}, { G });
check('the player cannot walk through an NPC', coll.minPost >= 1.7 && coll.playerZ < coll.postZ, JSON.stringify(coll));
check('an NPC cannot walk through another NPC (blocked in a corridor)', coll.npcGap >= 1.7 && coll.chaserTarget === 'player' && coll.chaserZ < 2.4, `gap ${coll.npcGap.toFixed(2)}, chaser z ${coll.chaserZ.toFixed(1)}`);

// ---- 10c. path finding: around a wall, and up a staircase at the side of a high platform ------
const nav = await ev(({ G }) => {
  const o = window.__octabrix;
  const S = [0, 0, 0, 0, 0, 0];
  const r = {};
  const run = (build, from, wp, secs) => {
    o.resetLevel();
    build();
    o.placeBrick({ type: 'plate', x: wp[0] - 1, y: wp[1], z: wp[2] - 1, sx: 2, sy: 1, sz: 2, rot: 0, color: 3, opacity: 0.6, surfaces: S, locked: false, kind: 'waypoint', props: { route: 7, wait: 0 }, solid: false });
    const id = o.placeBrick({ type: 'plate', x: from[0] - 2, y: 1, z: from[1] - 2, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: S, locked: false, kind: 'npc', props: { type: 'zombie', align: 'enemy', target: 'none', patrol: 'route', route: 7, speed: 10, health: 100 }, solid: false }).id;
    o.play(true);
    o.freeze(true);
    o.teleport(-40, G, -40, 0);
    const s0 = o.npcs.pathStats.searches;
    const goal = [wp[0], wp[1] * 0.4, wp[2]];
    let maxX = -99;
    let reached = -1;
    const steps = Math.round(secs / 0.1);
    for (let k = 0; k < steps; k++) {
      o.npcAdvance(0.1);
      const n = o.npcState(id);
      maxX = Math.max(maxX, n.pos[0]);
      if (Math.hypot(n.pos[0] - goal[0], n.pos[2] - goal[2]) < 1.5 && Math.abs(n.pos[1] - goal[1]) < 0.5) {
        reached = (k + 1) * 0.1;
        break;
      }
    }
    const n = o.npcState(id);
    const out = { reached, maxX: +maxX.toFixed(1), end: n.pos.map((v) => +v.toFixed(1)), searches: o.npcs.pathStats.searches - s0, jumps: n.stats.jumps };
    o.play(false);
    return out;
  };
  // a wall four bricks high (too high to jump) from x = -24 to 12 between the zombie and its waypoint
  r.wall = run(() => o.placeBrick({ type: 'brick', x: -24, y: 1, z: 8, sx: 36, sy: 12, sz: 2, rot: 0, color: 5, opacity: 1, surfaces: S, locked: false }), [0, 0], [0, 1, 20], 14);
  // a platform 7.2 studs high (no jumping up), with one-brick steps up its front at x 12..16
  r.stairs = run(() => {
    o.placeBrick({ type: 'brick', x: -10, y: 1, z: 20, sx: 26, sy: 18, sz: 12, rot: 0, color: 5, opacity: 1, surfaces: S, locked: false });
    for (let k = 0; k < 6; k++) o.placeBrick({ type: 'brick', x: 12, y: 1 + 3 * k, z: 8 + 2 * k, sx: 4, sy: 3, sz: 12 - 2 * k, rot: 0, color: 6, opacity: 1, surfaces: S, locked: false });
  }, [0, 0], [0, 19, 26], 16);
  return r;
}, { G });
check('path finding: the zombie walks round a wall to its waypoint', nav.wall.reached > 0 && nav.wall.maxX > 12 && nav.wall.searches > 0, JSON.stringify(nav.wall));
check('path finding: the zombie climbs the stairs at the side of a high platform', nav.stairs.reached > 0 && nav.stairs.maxX > 11 && nav.stairs.searches > 0, JSON.stringify(nav.stairs));

// ---- 10d. factions: hostile figures of different factions fight; the same faction does not ----
const fac = await ev(({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  o.setNoTarget(true); // the player is left out of it
  const S = [0, 0, 0, 0, 0, 0];
  const mk = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: S, locked: false, kind: 'npc', props, solid: false }).id;
  const zom = mk(-2, -2, { type: 'zombie', align: 'enemy', target: 'players', patrol: 'stand', speed: 8, damage: 10, health: 300, range: 40 });
  const zom2 = mk(-12, -2, { type: 'zombie', align: 'enemy', target: 'players', patrol: 'stand', speed: 8, damage: 10, health: 300, range: 40 });
  const bot = mk(8, -2, { type: 'bot', weapon: 'tool-sword', align: 'enemy', target: 'players', patrol: 'stand', speed: 10, damage: 15, health: 300, range: 40 });
  o.play(true);
  o.freeze(true);
  o.teleport(0, G, 40, 0);
  o.npcAdvance(5);
  const ev = o.npcEvents();
  const r = {
    zomVsBot: ev.some((e) => e === `target ${zom} -> ${bot}`) || ev.some((e) => e === `target ${bot} -> ${zom}`),
    hit: ev.some((e) => e.startsWith(`hit npc ${bot}->${zom}`) || e.startsWith(`hit npc ${zom}->${bot}`)),
    zomVsZom: ev.some((e) => e === `target ${zom} -> ${zom2}` || e === `target ${zom2} -> ${zom}`),
    events: ev.filter((e) => e.startsWith('target') || e.startsWith('hit')).slice(0, 6),
  };
  o.play(false);
  o.setNoTarget(false);
  return r;
}, { G });
check('factions: zombies and bots (both enemies) fight each other', fac.zomVsBot && fac.hit, fac.events.join(' | '));
check('factions: two zombies (same faction) leave each other alone', !fac.zomVsZom);

// ---- 10e. the Esc menu pauses offline play ----------------------------------------------------
const pause = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  const S = [0, 0, 0, 0, 0, 0];
  const id = o.placeBrick({ type: 'plate', x: -2, y: 1, z: -2, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: S, locked: false, kind: 'npc', props: { type: 'zombie', align: 'enemy', target: 'players', patrol: 'stand', speed: 6, health: 100, range: 60 } , solid: false }).id;
  o.play(true);
  o.freeze(false);
  o.teleport(0, G, 30, 0);
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  await wait(3000);
  const z0 = o.npcState(id).pos[2];
  await wait(1200);
  const z1 = o.npcState(id).pos[2];

  o.pressKey('Escape');
  await wait(50);
  const r = { movingBefore: z1 - z0, open: !!document.querySelector('#game-menu'), title: document.querySelector('#game-menu .dialog-title')?.firstChild?.textContent, items: [...document.querySelectorAll('#game-menu [data-item]')].map((b) => b.dataset.item) };
  const p0 = o.npcState(id).pos[2];
  await wait(900);
  r.pausedMove = Math.abs(o.npcState(id).pos[2] - p0);
  r.frozen = o.playState && o.npcs ? true : false;
  o.pressKey('Escape');
  await wait(50);
  r.closed = !document.querySelector('#game-menu');
  const p1 = o.npcState(id).pos[2];
  await wait(900);
  r.after = o.npcState(id).pos[2] - p1;
  o.play(false);
  return r;
}, { G });
check('Esc opens the game menu, titled Paused, with the pause menu items', pause.open && pause.title === 'Paused' && ['resume', 'players', 'character', 'options', 'controls', 'title'].every((i) => pause.items.includes(i)), `${pause.title}: ${pause.items.join(',')}`);
check('offline the menu pauses the game (the zombie stands still), Esc resumes', pause.movingBefore > 0.5 && pause.pausedMove < 0.01 && pause.closed && pause.after > 0.5, JSON.stringify(pause));

// ---- 10f. wave 4 fixes (review images in review/renders/npcfix/) ------------------------------
// every building tool on NPCs (their figures stand for their spawners)
// (the level settings are put back afterwards: the horde below is timed with the earlier ones)
const savedLevelSettings = await ev(() => window.__octabrix.settings.level());
const tl = await ev(async ({ G }) => {
  const o = window.__octabrix;
  const status = () => document.getElementById('statusbar')?.textContent ?? '';
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const P = (type, extra = {}) => ({ type, weapon: type === 'skeleton' ? 'tool-cutlass' : '', align: 'enemy', target: 'players', patrol: 'stand', speed: 6, damage: 15, health: 100, ...extra });
  o.resetLevel();
  const npc = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 8, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', solid: false, props });
  const Z = npc(-2, -2, P('zombie'));
  const S = npc(8, -2, P('skeleton'));
  const W = o.placeBrick({ type: 'plate', x: -11, y: 1, z: -1, sx: 2, sy: 1, sz: 2, rot: 0, color: 5, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'waypoint', solid: false, props: { route: 1, wait: 0 } });
  o.setCam(0, 5, 16, 0, -8);
  await raf();
  const r = { Z: Z.id, S: S.id, W: W.id };
  const scr = (x, y, z) => o.toScreen(x, y, z);
  const at = { zHead: scr(0, G + 4.9, 0), zLeg: scr(0.45, G + 1.0, 0), sHead: scr(10, G + 4.9, 0), flag: scr(-10, G + 3.8, 0), wFlag: scr(-9, G + 3.6, 0), ground: scr(0, G, 8), far: scr(-4, G, 6) };
  r.flags = o.npcWaypointFlags();
  // what is under the cursor along the camera ray
  r.pickHead = o.npcPick([0, 5, 16], [0, G + 4.9 - 5, -16]);
  r.pickFlag = o.npcPick([0, 5, 16], [-10, G + 3.8 - 5, -16]);
  // ---- Configure: click the figure
  o.setTool('configure');
  o.click(...at.zLeg);
  let dlg = document.querySelector('.config-dialog');
  r.cfgOpen = !!dlg && Number(dlg.dataset.brick) === Z.id;
  r.cfgFields = dlg ? [...dlg.querySelectorAll('[data-prop]')].map((e) => e.dataset.prop) : [];
  r.cfgGroup = dlg?.querySelector('.prop-checks')?.dataset.group ?? null;
  if (dlg) {
    const cb = dlg.querySelector('[data-prop="fxLava"]');
    cb.checked = false;
    cb.dispatchEvent(new Event('change'));
    const sel = dlg.querySelector('[data-prop="regen"]');
    sel.value = [...sel.options].find((op) => op.dataset.value === 'on').value;
    sel.dispatchEvent(new Event('change'));
    const rate = dlg.querySelector('[data-prop="regenRate"]');
    rate.value = '5';
    rate.dispatchEvent(new Event('input'));
    rate.dispatchEvent(new Event('change'));
  }
  r.cfgShotReady = true;
  return r;
}, { G });
check('waypoints show a flag in edit mode', tl.flags.length === 1 && tl.flags[0].visible && tl.flags[0].id === tl.W, JSON.stringify(tl.flags));
check('the tools pick an NPC figure (the body part) and a waypoint flag', tl.pickHead?.id === tl.Z && tl.pickHead.part === 'head' && tl.pickFlag?.id === tl.W, JSON.stringify([tl.pickHead, tl.pickFlag]));
check('Configure: clicking the NPC figure opens its settings', tl.cfgOpen, JSON.stringify(tl.cfgFields.slice(0, 4)));
check('Configure has the special brick checkboxes and healing settings', ['fxLava', 'fxWater', 'fxHeal', 'fxTele', 'fxJump', 'fxMove', 'fxPickup', 'regen', 'regenRate'].every((k) => tl.cfgFields.includes(k)) && !!tl.cfgGroup, tl.cfgGroup);
await ev(() => {
  const b = document.querySelector('.config-dialog > .dialog-body');
  if (b) b.scrollTop = b.scrollHeight;
});
await shotFix('configure-npc-sheet');
const tl2 = await ev(async ({ G, Z, S, W }) => {
  const o = window.__octabrix;
  const status = () => document.getElementById('statusbar')?.textContent ?? '';
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const scr = (x, y, z) => o.toScreen(x, y, z);
  const r = {};
  const dlg = document.querySelector('.config-dialog');
  r.buttonsShown = (() => {
    const b = dlg?.querySelector('[data-action="ok"]')?.getBoundingClientRect();
    return !!b && b.bottom <= innerHeight && b.top > 0;
  })();
  dlg?.querySelector('[data-action="ok"]').click();
  const props = () => ({ ...o.world.bricks.get(Z).props });
  r.applied = props();
  o.session.undo();
  r.undone = props();
  o.session.redo();
  r.redone = props();
  r.cfg = o.npcCfg(Z);
  // ---- Painter: the head under the cursor turns red; undo / redo
  o.setTool('paint');
  o.build.set({ color: 4 });
  o.click(...scr(0, G + 4.9, 0));
  r.paintOutfit = o.world.bricks.get(Z).props.outfit;
  r.paintHead = o.npcState(Z).colors.head;
  r.paintMarker = o.world.bricks.get(Z).color;
  o.session.undo();
  r.paintUndo = o.world.bricks.get(Z).props.outfit;
  o.session.redo();
  r.paintRedo = o.npcState(Z).colors.head;
  // Shift: pick the skeleton's bone colour up
  o.click(...scr(10, G + 4.9, 0), true);
  r.picked = o.build.color;
  // ---- Lock
  o.setTool('lock');
  o.click(...scr(0, G + 2.9, 0));
  r.locked = o.world.bricks.get(Z).locked;
  o.session.undo();
  r.unlocked = o.world.bricks.get(Z).locked;
  // ---- Stretcher and Surface: they say they do not apply
  const before = JSON.stringify(o.world.bricks.get(Z));
  o.setTool('stretch');
  o.click(...scr(0, G + 2.9, 0));
  r.stretchMsg = status();
  o.setTool('surface');
  o.click(...scr(0, G + 2.9, 0));
  r.surfaceMsg = status();
  o.setTool('stretch');
  o.click(...scr(-9.7, G + 3.6, 0));
  r.stretchWpMsg = status();
  r.unchanged = JSON.stringify(o.world.bricks.get(Z)) === before;
  // ---- Copier: copies the NPC into the Placer, which shows it at the cursor and places it
  o.setTool('copy');
  o.click(...scr(10, G + 4.9, 0));
  r.copyTool = o.tools.current;
  r.copyMsg = status();
  o.hover(...scr(-4, G, 7));
  await raf();
  r.copyGhost = o.npcGhosts();
  const n0 = o.npcList().length;
  o.click(...scr(-4, G, 7));
  r.copied = o.npcList().length - n0;
  r.copiedType = o.npcList().map((n) => n.type);
  o.session.undo();
  r.copyUndo = o.npcList().length - n0;
  // ---- Mover: drag the zombie by its figure
  o.setTool('move');
  const z0 = o.world.bricks.get(Z);
  const from = [z0.x, z0.z];
  o.drag(...scr(0, G + 2.9, 0), ...scr(5, G, 7));
  const z1 = o.world.bricks.get(Z);
  r.moved = [z1.x - from[0], z1.z - from[1]];
  r.movedFig = o.npcState(Z).pos;
  o.session.undo();
  const z2 = o.world.bricks.get(Z);
  r.moveUndo = [z2.x - from[0], z2.z - from[1]];
  // ---- Deleter: the skeleton's figure
  o.setTool('delete');
  o.click(...scr(10, G + 4.9, 0));
  r.deleted = !o.world.bricks.has(S) && !o.npcList().some((n) => n.id === S);
  o.session.undo();
  r.restored = o.world.bricks.has(S) && o.npcList().some((n) => n.id === S);
  // ---- the waypoint flag: Configure opens the waypoint
  o.setTool('configure');
  o.click(...scr(-9.7, G + 3.6, 0));
  r.wpCfg = Number(document.querySelector('.config-dialog')?.dataset.brick);
  document.querySelector('.config-dialog [data-action="cancel"]')?.click();
  return r;
}, { G, Z: tl.Z, S: tl.S, W: tl.W });
check('Configure: OK / Cancel stay in view (the long NPC sheet scrolls)', tl2.buttonsShown);
check('Configure on the NPC: special brick switch and healing applied, undo, redo', tl2.applied.fxLava === false && tl2.applied.regen === 'on' && tl2.applied.regenRate === 5 && tl2.undone.fxLava !== false && tl2.undone.regen !== 'on' && tl2.redone.fxLava === false && tl2.cfg.fx.lava === false && tl2.cfg.fx.water === true && tl2.cfg.regen === 'on', JSON.stringify(tl2.cfg?.fx));
check('Painter: the body part under the cursor takes the colour (undo / redo)', JSON.stringify(tl2.paintHead) === '[196,40,28]' && JSON.parse(tl2.paintOutfit || '{}').colors?.head?.[0] === 196 && !tl2.paintUndo && JSON.stringify(tl2.paintRedo) === '[196,40,28]' && tl2.paintMarker === 8, JSON.stringify(tl2.paintHead));
check("Painter: Shift picks a figure's colour up", tl2.picked === 0, String(tl2.picked));
check('Lock: locks the NPC by its figure (undo)', tl2.locked === true && tl2.unlocked === false);
check('Stretcher / Surface on an NPC or waypoint say they do not apply and change nothing', /cannot be stretched/.test(tl2.stretchMsg) && /no surfaces/.test(tl2.surfaceMsg) && /cannot be stretched/.test(tl2.stretchWpMsg) && tl2.unchanged, `${tl2.stretchMsg} | ${tl2.surfaceMsg}`);
check('Copier: copies the NPC; the Placer shows its figure and places it (undo)', tl2.copyTool === 'place' && /NPC/.test(tl2.copyMsg) && tl2.copyGhost.figures.length === 1 && tl2.copied === 1 && tl2.copiedType.filter((t) => t === 'skeleton').length === 2 && tl2.copyUndo === 0, JSON.stringify(tl2.copyGhost));
check('Mover: drags the NPC by its figure (undo)', (tl2.moved[0] !== 0 || tl2.moved[1] !== 0) && tl2.moveUndo[0] === 0 && tl2.moveUndo[1] === 0, JSON.stringify(tl2.moved));
check('Deleter: removes the NPC by its figure (undo brings it back)', tl2.deleted && tl2.restored);
check('Configure: clicking a waypoint flag opens the waypoint', tl2.wpCfg === tl.W, String(tl2.wpCfg));
// ---- the Placer shows a preview of every preset at the cursor -------------------------------
const gh = await ev(async ({ G }) => {
  const o = window.__octabrix;
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  o.resetLevel();
  o.setCam(0, 9, 18, 0, -22);
  await raf();
  const r = { presets: {}, missing: [] };
  for (const btn of document.querySelectorAll('[data-preset]')) {
    if (btn.disabled) continue;
    const id = btn.dataset.preset;
    btn.click();
    o.setTool('place');
    o.hover(...o.toScreen(0, G, 2));
    const g = o.npcGhosts();
    r.presets[id] = { brick: o.tools.ghostShown(), figures: g.figures.length, flags: g.waypoints.length };
    if (!o.tools.ghostShown()) r.missing.push(id);
  }
  return r;
}, { G });
const gp = gh.presets;
check('Placer: every preset shows its preview at the cursor', Object.keys(gp).length >= 20 && gh.missing.length === 0, `${Object.keys(gp).length} presets; missing ${gh.missing.join(',')}`);
check('Placer: characters show a see-through figure, the waypoint its flag', ['npc-zombie', 'npc-skeleton', 'npc-bot', 'npc-npc'].every((id) => gp[id]?.figures === 1) && gp['npc-waypoint']?.flags === 1 && gp.brick.figures === 0 && gp.brick.flags === 0, JSON.stringify([gp['npc-zombie'], gp['npc-waypoint']]));
for (const [id, name] of [['npc-zombie', 'placer-ghost-zombie'], ['npc-waypoint', 'placer-ghost-waypoint']]) {
  await ev(async ({ G, id }) => {
    const o = window.__octabrix;
    document.querySelector(`[data-preset="${id}"]`).click();
    o.setTool('place');
    o.setCam(3, 6, 12, 15, -20);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    o.hover(...o.toScreen(0, G, 0));
  }, { G, id });
  await shotFix(name);
}

// ---- waypoint flags: shown in the editor, hidden in play unless the debug view is on --------
const wf = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  o.setTool('configure');
  const wp = (x, z, route) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 2, sy: 1, sz: 2, rot: 0, color: 5, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'waypoint', solid: false, props: { route, wait: 0 } });
  o.placeBrick({ type: 'plate', x: -2, y: 1, z: -2, sx: 4, sy: 1, sz: 4, rot: 0, color: 8, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', solid: false, props: { type: 'zombie', patrol: 'route', route: 1 } });
  for (const [x, z] of [[-13, -9], [-1, -13], [11, -7]]) wp(x, z, 1);
  for (const [x, z] of [[-9, 7], [7, 9]]) wp(x, z, 2);
  o.setCam(0, 14, 24, 0, -28);
  o.hover(5, 5);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return { edit: o.npcWaypointFlags() };
}, { G });
await shotFix('waypoint-flags');
const wf2 = await ev(() => {
  const o = window.__octabrix;
  o.play(true);
  o.freeze(true);
  const play = o.npcWaypointFlags();
  o.menu('npc:waypoints');
  const debug = o.npcWaypointFlags();
  o.menu('npc:waypoints');
  o.play(false);
  return { play, debug, back: o.npcWaypointFlags() };
});
check('waypoint flags in the editor (one per waypoint)', wf.edit.length === 5 && wf.edit.every((f) => f.visible), JSON.stringify(wf.edit.map((f) => f.pos)));
check('waypoint flags hide in play, show with View > NPC waypoints in play (debug)', wf2.play.every((f) => !f.visible) && wf2.debug.every((f) => f.visible) && wf2.back.every((f) => f.visible));
// ---- the scoreboard lists players and bots that play like them, not monsters ----------------
const sbd = await ev(async ({ G }) => {
  const o = window.__octabrix;
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  o.resetLevel();
  const npc = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 8, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', solid: false, props: { patrol: 'stand', target: 'none', ...props } });
  const ids = {
    zombie: npc(-12, -20, { type: 'zombie' }).id,
    skeleton: npc(-4, -20, { type: 'skeleton', weapon: 'tool-cutlass' }).id,
    npc: npc(4, -20, { type: 'npc', align: 'neutral' }).id,
    bot: npc(12, -20, { type: 'bot', weapon: 'tool-sword' }).id,
    teamBot: npc(20, -20, { type: 'bot', weapon: 'tool-sword', align: 'player', team: 'red' }).id,
  };
  o.settings.setLevel({ teams: 0, damageMode: 'normal', spawnProtection: 0, nameplates: 'all' });
  o.settings.setHost({ bots: { enabled: true, quota: 3 } });
  o.play(true);
  o.freeze(true);
  o.npcAdvance(0.2);
  o.scoreboard.refresh();
  const ffa = o.scoreboard.describe();
  const all = o.scoreboard.scores ? null : null;
  // with two teams: the level bot on the red team plays like a player
  o.play(false);
  o.settings.setLevel({ teams: 2, autoTeams: true });
  o.play(true);
  o.freeze(true);
  o.npcAdvance(0.2);
  o.scoreboard.refresh();
  const team = o.scoreboard.describe();
  o.setPlayCam(0, -0.3, 24);
  await raf();
  return { ids, ffa: ffa.rows.map((r) => ({ key: r.key, name: r.name, tag: r.tag })), team: team.rows.map((r) => ({ key: r.key, name: r.name, tag: r.tag })), list: o.npcList().map((n) => ({ id: n.id, type: n.type, listed: n.listed })) };
}, { G });
await shotFix('scoreboard-no-monsters');
const keys = (rows) => rows.map((r) => r.key);
const k = (id) => `npc:${id}`;
check('scoreboard: no zombies, skeletons, level NPCs or team-less level bots', [sbd.ids.zombie, sbd.ids.skeleton, sbd.ids.npc, sbd.ids.bot].every((id) => !keys(sbd.ffa).includes(k(id)) && !keys(sbd.team).includes(k(id))), sbd.ffa.map((r) => r.name).join(', '));
check('scoreboard: the player and the room-filling bots (quota 3: two besides the player) are listed', keys(sbd.ffa).includes('local') && sbd.ffa.filter((r) => r.key.startsWith('npc:-')).length === 2 && sbd.ffa.length === 3, sbd.ffa.map((r) => `${r.name}[${r.tag}]`).join(', '));
check('scoreboard: a level bot playing for a team is listed in a team game', keys(sbd.team).includes(k(sbd.ids.teamBot)) && !keys(sbd.ffa).includes(k(sbd.ids.teamBot)), sbd.team.map((r) => r.name).join(', '));
await ev(() => {
  const o = window.__octabrix;
  o.play(false);
  o.settings.setHost({ bots: { enabled: false, quota: 0 } });
  o.settings.setLevel({ teams: 0 });
});

// ---- special bricks act on NPCs as on players (each switchable per NPC) ----------------------
const sp = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  o.fx.clearSoundLog();
  const S0 = [0, 0, 0, 0, 0, 0];
  let nx = -60;
  const npc = (props) => {
    nx += 6;
    return o.placeBrick({ type: 'plate', x: nx, y: 1, z: -50, sx: 4, sy: 1, sz: 4, rot: 0, color: 8, opacity: 0.6, surfaces: S0, locked: false, kind: 'npc', solid: false, props: { type: 'zombie', patrol: 'stand', target: 'none', speed: 1, ...props } }).id;
  };
  const brick = (b) => o.placeBrick({ rot: 0, opacity: 1, surfaces: S0, locked: false, color: 4, ...b });
  const lava = brick({ type: 'brick', x: 20, y: 1, z: -2, sx: 4, sy: 3, sz: 4, kind: 'lava', props: { damage: 60, undulo: 0, glow: 1, instakill: false } });
  const kill = brick({ type: 'brick', x: 20, y: 1, z: 10, sx: 4, sy: 3, sz: 4, kind: 'lava', props: { damage: 60, undulo: 0, glow: 1, instakill: true } });
  const water = brick({ type: 'brick', x: 30, y: 1, z: -4, sx: 8, sy: 6, sz: 8, kind: 'water', solid: false, opacity: 0.5, props: { undulo: 0, swim: 0.5 } });
  const pad = brick({ type: 'plate', x: 40, y: 1, z: -2, sx: 4, sy: 1, sz: 4, kind: 'healpad', props: { heal: 50, cooldown: 10 } });
  const jump = brick({ type: 'plate', x: 50, y: 1, z: -2, sx: 4, sy: 1, sz: 4, kind: 'jumppad', props: { force: 110 } });
  const tin = brick({ type: 'plate', x: 60, y: 1, z: -2, sx: 4, sy: 1, sz: 4, kind: 'teleporter', solid: false, props: { role: 'entrance', channel: 7 } });
  const tout = brick({ type: 'plate', x: 60, y: 1, z: 30, sx: 4, sy: 1, sz: 4, kind: 'teleporter', solid: false, props: { role: 'exit', channel: 7 } });
  const pick = brick({ type: 'plate', x: 70, y: 1, z: -1, sx: 2, sy: 1, sz: 2, kind: 'pickup', props: { item: 'tool-rocket-launcher', respawn: 15 } });
  const ids = {
    lavaOn: npc({}), lavaOff: npc({ fxLava: false }), killZ: npc({ respawn: false }), killS: npc({ type: 'skeleton', weapon: 'tool-cutlass' }),
    water: npc({}), waterOff: npc({ fxWater: false }), heal: npc({}), heal2: npc({}), healOff: npc({ fxHeal: false }),
    jump: npc({}), jumpOff: npc({ fxJump: false }), tele: npc({}), teleOff: npc({ fxTele: false }),
    bot: npc({ type: 'bot', weapon: 'tool-sword' }), botOff: npc({ type: 'bot', weapon: 'tool-sword', fxPickup: false }), zPick: npc({}),
    regenOn: npc({ regen: 'on', regenRate: 10 }), regenOff: npc({ regen: 'off' }), regenLevel: npc({}),
  };
  o.settings.setLevel({ teams: 0, damageMode: 'normal', spawnProtection: 0, healthRegen: 1 });
  o.play(true);
  o.freeze(true);
  o.setNoTarget(true);
  o.teleport(0, G, 40, 0);
  o.npcAdvance(0.1);
  const st = (id) => o.npcState(id);
  const put = (id, x, y, z) => o.npcTeleport(id, x, y, z, 0);
  const r = { ids };
  // lava (on / switched off), instant-kill lava (zombie, skeleton)
  o.fx.clearSoundLog();
  put(ids.lavaOn, 22, 1.61, 0);
  put(ids.lavaOff, 22.1, 1.61, 0.1);
  o.npcAdvance(0.5);
  r.lavaOn = st(ids.lavaOn).health;
  r.lavaOff = st(ids.lavaOff).health;
  put(ids.killZ, 22, 1.61, 12);
  o.npcAdvance(0.1);
  await new Promise((res) => setTimeout(res, 120)); // (the scream cue's gap is in real time)
  put(ids.killS, 21, 1.61, 11);
  o.npcAdvance(0.1);
  r.killZ = st(ids.killZ);
  r.killS = st(ids.killS);
  r.sounds = o.fx.soundLog().map((s) => ({ name: s.name, rate: +s.rate.toFixed(3), dropped: !!s.dropped }));
  r.cause = o.scoreboard.log().filter((e) => e.victim === `npc:${ids.killZ}`).map((e) => e.cause);
  // water
  put(ids.water, 34, G, 0);
  put(ids.waterOff, 36, G, 2);
  o.npcAdvance(0.2);
  r.swim = st(ids.water).swim;
  r.swimOff = st(ids.waterOff).swim;
  // health pad: heals once, then recharges (shared with players); switched off: no heal
  for (const id of [ids.heal, ids.heal2, ids.healOff]) o.npcSetHealth(id, 30);
  put(ids.heal, 42, 0.81, 0);
  o.npcAdvance(0.1);
  r.healed = st(ids.heal).health;
  r.padCd = o.specialState().pads[pad.id] ?? 0;
  put(ids.heal2, 41.5, 0.81, 0.5);
  put(ids.healOff, 42.5, 0.81, -0.5);
  o.npcAdvance(0.1);
  r.heal2 = st(ids.heal2).health;
  r.healOff = st(ids.healOff).health;
  // jump pad
  put(ids.jump, 52, 0.81, 0);
  put(ids.jumpOff, 52.3, 0.81, 0.4);
  o.npcAdvance(0.15);
  r.jumpY = st(ids.jump).pos[1];
  r.jumpOffY = st(ids.jumpOff).pos[1];
  r.jumpStats = st(ids.jump).stats.pads;
  // teleporter
  put(ids.tele, 62, G, 0);
  o.npcAdvance(0.1);
  r.telePos = st(ids.tele).pos;
  put(ids.teleOff, 62, G, 0);
  o.npcAdvance(0.1);
  r.teleOffPos = st(ids.teleOff).pos;
  // pickups: a bot takes the weapon; switched off, or a zombie, leaves it
  put(ids.botOff, 71, 0.81, 0);
  put(ids.zPick, 71, 0.81, 0);
  o.npcAdvance(0.1);
  r.pickBefore = o.specialState().pickups[pick.id] ?? 0;
  r.botOffTool = st(ids.botOff).tool;
  r.zPickTool = st(ids.zPick).tool;
  put(ids.botOff, -40, G, -40);
  put(ids.zPick, -36, G, -40);
  put(ids.bot, 71, 0.81, 0);
  o.npcAdvance(0.1);
  r.botTool = st(ids.bot).tool;
  r.pickAfter = o.specialState().pickups[pick.id] ?? 0;
  // passive healing: own rate, never, like players (the level's 1 / s)
  for (const id of [ids.regenOn, ids.regenOff, ids.regenLevel]) o.npcSetHealth(id, 50);
  o.npcAdvance(1);
  r.regen = [ids.regenOn, ids.regenOff, ids.regenLevel].map((id) => +st(id).health.toFixed(1));
  r.events = o.specialState().events;
  // the player's own hurt sound
  o.fx.clearSoundLog();
  o.clearProtect();
  o.damage(5);
  r.playerHurt = o.fx.soundLog().map((s) => s.name);
  o.setNoTarget(false);
  o.play(false);
  return r;
}, { G });
const near = (a, b, e = 0.6) => Math.abs(a - b) <= e;
check('lava hurts an NPC; switched off it does not', sp.lavaOn < 90 && sp.lavaOn > 50 && sp.lavaOff === 100, `${sp.lavaOn} / ${sp.lavaOff}`);
check('instant-kill lava kills NPCs (a lava death on the scoreboard)', !sp.killZ.alive && !sp.killS.alive && sp.cause.includes('lava'), JSON.stringify(sp.cause));
const screams = sp.sounds.filter((s) => s.name === 'npc/scream' && !s.dropped);
check('zombie and skeleton deaths: the scream played lower, each a different pitch', screams.length === 2 && screams[0].rate >= 0.6 && screams[0].rate <= 0.72 && screams[1].rate >= 0.72 && screams[1].rate <= 0.85, JSON.stringify(screams));
check('NPCs hurt make the hurt sound (no old pain sound)', sp.sounds.some((s) => s.name === 'player/hurt') && !sp.sounds.some((s) => /death_ow/.test(s.name)), sp.sounds.map((s) => s.name).join(','));
check('water: NPCs swim; switched off they walk the bottom', sp.swim === 0.5 && sp.swimOff === 0, `${sp.swim} / ${sp.swimOff}`);
check('health pad heals an NPC, then recharges for everyone; switched off: no heal', near(sp.healed, 80, 1) && sp.padCd > 9 && near(sp.heal2, 30, 1) && near(sp.healOff, 30, 1), `${sp.healed} ${sp.padCd} ${sp.heal2} ${sp.healOff}`);
check('jump pad throws an NPC up; switched off it does not', sp.jumpY > 5 && sp.jumpStats === 1 && sp.jumpOffY < 1.5, `${sp.jumpY} / ${sp.jumpOffY}`);
check('teleporter sends an NPC to the exit; switched off it stays', sp.telePos[2] > 28 && sp.teleOffPos[2] < 3, `${sp.telePos} / ${sp.teleOffPos}`);
check('a bot takes a weapon pickup (it regenerates); zombies and bots switched off leave it', sp.botTool === 'tool-rocket-launcher' && sp.pickAfter > 10 && sp.pickBefore === 0 && sp.botOffTool === 'tool-sword' && sp.zPickTool === null, `${sp.botTool} ${sp.pickAfter}`);
check('passive healing: own rate, never, like players (level setting)', near(sp.regen[0], 60, 0.5) && sp.regen[1] === 50 && near(sp.regen[2], 51, 0.3), JSON.stringify(sp.regen));
check("the player's hurt sound is the Character Setup flinch", sp.playerHurt.includes('player/hurt'), sp.playerHurt.join(','));
// ---- path finding with special bricks: around lava, through teleporters, up by jump pads ----
const pf = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  const S0 = [0, 0, 0, 0, 0, 0];
  const brick = (b) => o.placeBrick({ rot: 0, opacity: 1, surfaces: S0, locked: false, color: 2, ...b });
  const npc = (x, z, props) => o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 8, opacity: 0.6, surfaces: S0, locked: false, kind: 'npc', solid: false, props: { type: 'zombie', target: 'none', speed: 8, ...props } }).id;
  const wp = (x, y, z, route) => o.placeBrick({ type: 'plate', x, y, z, sx: 2, sy: 1, sz: 2, rot: 0, color: 5, opacity: 0.6, surfaces: S0, locked: false, kind: 'waypoint', solid: false, props: { route, wait: 30 } });
  // 1. a lava pool between a zombie and its waypoint
  brick({ type: 'brick', x: -36, y: 1, z: 8, sx: 14, sy: 3, sz: 4, kind: 'lava', color: 5, props: { damage: 60, undulo: 0, glow: 1, instakill: false } });
  const zl = npc(-31, -2, { patrol: 'route', route: 1 });
  const zIgnore = npc(-41, -2, { patrol: 'stand', fxLava: false });
  wp(-30, 1, 20, 1);
  // 2. a tower too high to climb, with a teleporter exit on top and the entrance on the ground
  brick({ type: 'brick', x: 0, y: 1, z: 30, sx: 10, sy: 30, sz: 10 });
  const towerTop = 1 + 30; // plates
  brick({ type: 'plate', x: 3, y: towerTop, z: 33, sx: 4, sy: 1, sz: 4, kind: 'teleporter', solid: false, color: 12, props: { role: 'exit', channel: 3 } });
  brick({ type: 'plate', x: 3, y: 1, z: 12, sx: 4, sy: 1, sz: 4, kind: 'teleporter', solid: false, color: 12, props: { role: 'entrance', channel: 3 } });
  const zt = npc(-2, 0, { patrol: 'route', route: 2 });
  wp(7, towerTop, 37, 2);
  // 3. a ledge eight bricks up with a jump pad below it
  brick({ type: 'brick', x: 40, y: 1, z: -5, sx: 10, sy: 24, sz: 10 });
  const ledgeTop = 1 + 24;
  brick({ type: 'plate', x: 36, y: 1, z: -2, sx: 4, sy: 1, sz: 4, kind: 'jumppad', color: 6, props: { force: 110 } });
  const zj = npc(28, -2, { patrol: 'route', route: 3 });
  wp(44, ledgeTop, -1, 3);
  o.play(true);
  o.freeze(true);
  o.teleport(-60, G, -60, 0);
  o.npcAdvance(0.1);
  const r = { ids: { zl, zIgnore, zt, zj } };
  const P = (id, to) => o.npcHazardPath(id, to);
  r.lavaPath = P(zl, [-29, G, 21]);
  r.lavaPathIgnore = P(zIgnore, [-29, G, 21]);
  r.telePath = P(zt, [8, towerTop * 0.4, 38]);
  r.jumpPath = P(zj, [45, ledgeTop * 0.4, 0]);
  // walk them: each heads for its waypoint
  let t = 0;
  for (; t < 40; t += 0.5) {
    o.npcAdvance(0.5);
    const a = o.npcState(zl).pos;
    const b = o.npcState(zt).pos;
    const c = o.npcState(zj).pos;
    if (Math.hypot(a[0] + 29, a[2] - 21) < 2 && b[1] > towerTop * 0.4 - 0.5 && c[1] > ledgeTop * 0.4 - 0.5) break;
  }
  r.t = t;
  r.zl = o.npcState(zl);
  r.zt = o.npcState(zt);
  r.zj = o.npcState(zj);
  r.events = o.npcEvents().filter((e) => /^(pad|teleport)/.test(e));
  o.play(false);
  return r;
}, { G });
const inPool = (p) => p[0] > -37 && p[0] < -21 && p[2] > 7 && p[2] < 13;
check('path finding keeps out of lava (unless the NPC ignores lava)', pf.lavaPath.lava === 1 && pf.lavaPath.path.complete && !pf.lavaPath.path.points.some(inPool) && pf.lavaPathIgnore.lava === 0, `${pf.lavaPath.path.points.length} points`);
check('path finding uses a teleporter to reach a tower top', pf.telePath.teleports === 1 && pf.telePath.path.complete && pf.telePath.path.via.includes('tele'), pf.telePath.path.via.join(','));
check('path finding uses a jump pad to reach a high ledge', pf.jumpPath.pads === 1 && pf.jumpPath.path.complete && pf.jumpPath.path.via.includes('pad'), pf.jumpPath.path.via.join(','));
check('a zombie walks round the lava to its waypoint, unhurt', Math.hypot(pf.zl.pos[0] + 29, pf.zl.pos[2] - 21) < 2 && pf.zl.health === 100 && pf.zl.alive, `${pf.zl.pos} hp ${pf.zl.health} after ${pf.t} s`);
check('a zombie takes the teleporter up the tower', pf.zt.pos[1] > 12 && pf.zt.stats.teleports >= 1, `${pf.zt.pos}`);
check('a zombie takes the jump pad onto the ledge', pf.zj.pos[1] > 9.5 && pf.zj.stats.pads >= 1, `${pf.zj.pos} pads ${pf.zj.stats.pads}`);
// ---- in play mode the building tools reach the NPCs where they walk ---------------------------
const pm = await ev(async ({ G }) => {
  const o = window.__octabrix;
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  o.resetLevel();
  const id = o.placeBrick({ type: 'plate', x: -2, y: 1, z: -2, sx: 4, sy: 1, sz: 4, rot: 0, color: 8, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', solid: false, props: { type: 'npc', align: 'neutral', target: 'none', patrol: 'stand' } }).id;
  o.play(true);
  o.freeze(true);
  o.teleport(0, G, 14, Math.PI);
  o.setPlayCam(0, -0.2, 12);
  o.npcAdvance(0.2);
  o.npcTeleport(id, 4, G, 4, 0); // it walked off its spawner
  o.npcAdvance(0.05);
  await raf();
  const p = o.npcState(id).pos;
  o.setTool('configure');
  o.click(...o.toScreen(p[0], p[1] + 2.9, p[2]));
  const dlg = document.querySelector('.config-dialog');
  const r = { cfg: Number(dlg?.dataset.brick) === id };
  dlg?.querySelector('[data-action="cancel"]')?.click();
  o.setTool('delete');
  o.click(...o.toScreen(p[0], p[1] + 2.9, p[2]));
  r.deleted = !o.world.bricks.has(id);
  o.session.undo();
  r.back = o.world.bricks.has(id);
  o.play(false);
  return r;
}, { G });
check('play mode: Configure and Deleter reach an NPC where it walks (undo)', pm.cfg && pm.deleted && pm.back, JSON.stringify(pm));
await ev((st) => window.__octabrix.settings.setLevel(st), savedLevelSettings);

// ---- 10g. wave 4 physics fixes: NPCs push loose bricks and climb out of water --------------
const npcFix = await ev(async ({ G }) => {
  const o = window.__octabrix;
  const r = {};
  o.resetLevel();
  o.setNoTarget(false);
  const S = [0, 0, 0, 0, 0, 0];
  const mk = (x, z, props, y = 1) => o.placeBrick({ type: 'plate', x, y, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: S, locked: false, kind: 'npc', props, solid: false }).id;
  const P = (d) => o.placeBrick({ type: 'brick', rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...d });
  // a zombie, a loose 2 x 4 on the studs between it and the player
  const z1 = mk(-2, -2, { type: 'zombie', align: 'enemy', target: 'players', patrol: 'stand', speed: 6, health: 100, respawn: false });
  const loose = P({ x: -1, y: 1, z: 8, sx: 2, sy: 3, sz: 4, anchored: false, color: 21 });
  // deep water (top 8.0) with a bank a brick above it (9.2); a zombie down in the water (its marker under it)
  const z2 = mk(24, -38, { type: 'zombie', align: 'enemy', target: 'players', patrol: 'stand', speed: 6, health: 100, respawn: false });
  P({ x: 20, y: 2, z: -40, sx: 16, sy: 18, sz: 8, kind: 'water', props: { undulo: 0, swim: 0.55 }, solid: false, opacity: 0.5, color: 23, surfaces: S });
  P({ x: 36, y: 1, z: -40, sx: 8, sy: 22, sz: 8, color: 2 });
  o.play(true);
  o.freeze(true);
  await new Promise((res) => { const f = () => (o.phys.ready() ? res() : setTimeout(f, 50)); f(); });
  o.clearProtect();
  // 1. the zombie walks at the player through the loose brick: it pushes it along
  o.teleport(0, G, 26, Math.PI);
  const b0 = o.phys.brickPos(loose.id);
  // (NPCs and physics in lockstep, a 1/60 s step each, as the game runs them)
  for (let i = 0; i < 300; i++) {
    o.npcAdvance(1 / 60);
    o.phys.simulate(1 / 60);
    if (i % 30 === 0) {
      o.clearProtect();
      o.setHealth(100);
    }
    if (o.phys.brickPos(loose.id)?.moving && o.phys.brickPos(loose.id).pos[2] > b0.pos[2] + 3) break;
  }
  const b1 = o.phys.brickPos(loose.id);
  r.push = { held: !b0.moving, moving: b1.moving, dz: +(b1.pos[2] - b0.pos[2]).toFixed(2), zombie: o.npcState(z1).pos };
  // 2. the path from the water up onto the bank is a move, and the zombie in the water climbs out
  const path = o.npcHazardPath(z2, [40, 9.2, -36]);
  r.path = { water: path?.water, complete: path?.path?.complete, last: path?.path?.points.at(-1) };
  o.teleport(40, 9.2, -36, 0);
  let st = null;
  for (let i = 0; i < 50; i++) {
    st = o.npcAdvance(0.2).find((n) => n.id === z2);
    o.clearProtect();
    o.setHealth(100);
    if (st.pos[1] > 9.1 && st.pos[0] > 35) break;
  }
  r.climb = { pos: st.pos, events: o.npcEvents().filter((e) => e.startsWith('climb')).length };
  o.freeze(false);
  o.play(false);
  return r;
}, { G });
check('an NPC walking into a loose brick pushes it along', npcFix.push.held && npcFix.push.moving && npcFix.push.dz > 2, JSON.stringify(npcFix.push));
check('path finding: from the water up onto a bank a brick above it is a move', npcFix.path.water >= 1 && npcFix.path.complete, JSON.stringify(npcFix.path));
check('an NPC in deep water climbs out onto the bank', npcFix.climb.pos[1] > 9.1 && npcFix.climb.pos[0] > 35 && npcFix.climb.events >= 1, JSON.stringify(npcFix.climb));

// ---- 11. performance: a horde of 48 NPCs -----------------------------------------------------

const baseFps = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  o.play(true);
  o.teleport(0, G, 30, Math.PI);
  o.setPlayCam(0, -0.5, 40);
  await new Promise((r) => setTimeout(r, 500));
  const t0 = performance.now();
  const f0 = o.frames;
  await new Promise((r) => setTimeout(r, 2000));
  const fps = ((o.frames - f0) * 1000) / (performance.now() - t0);
  o.play(false);
  return fps;
}, { G });
const perf = await ev(async ({ G }) => {
  const o = window.__octabrix;
  o.resetLevel();
  const kinds = ['zombie', 'skeleton', 'zombie', 'npc'];
  for (let i = 0; i < 48; i++) {
    const type = kinds[i % 4];
    const x = -30 + (i % 8) * 8;
    const z = -40 + Math.floor(i / 8) * 8;
    o.placeBrick({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, rot: 0, color: 2, opacity: 0.6, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'npc', solid: false, props: { type, weapon: type === 'skeleton' ? 'tool-cutlass' : '', align: type === 'npc' ? 'neutral' : 'enemy', target: type === 'npc' ? 'none' : 'players', patrol: 'wander', radius: 10, speed: 6, health: 100 } });
  }
  o.play(true);
  o.freeze(true);
  o.teleport(0, G, 30, Math.PI);
  o.setPlayCam(0, -0.5, 40);
  o.npcAdvance(0.5);
  const t0 = performance.now();
  o.npcAdvance(3);
  const ms = performance.now() - t0;
  return { figures: o.npcList().length, msPerStep: ms / 180, pool: o.npcPool(), chasing: o.npcList().filter((n) => n.target === 'player').length };
}, { G });
check('48 NPCs: AI + movement + animation under 3 ms per 1/60 s step', perf.figures === 48 && perf.msPerStep < 3, `${perf.msPerStep.toFixed(2)} ms/step, ${perf.chasing} chasing`);
check('NPC crowd shares materials (decal pairs per look, not per figure)', perf.pool.decals <= 6, JSON.stringify(perf.pool));
await lookAtNpcs(null, [0, 22, 48]);
await shot('play-horde');
const fps = await ev(async () => {
  const o = window.__octabrix;
  o.freeze(false);
  await new Promise((r) => setTimeout(r, 500));
  const t0 = performance.now();
  const f0 = o.frames;
  await new Promise((r) => setTimeout(r, 2000));
  const fps = ((o.frames - f0) * 1000) / (performance.now() - t0);
  o.freeze(true);
  o.play(false);
  return fps;
});
check('the horde plays in real time (software GL: within a few times the empty level)', fps > baseFps / 5, `${fps.toFixed(1)} fps with 48 NPCs, ${baseFps.toFixed(1)} fps empty`);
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
