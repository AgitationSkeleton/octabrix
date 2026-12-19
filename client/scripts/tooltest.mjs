// Headless functional test of the building tools, driven through window.__octabrix test hooks
// inside a headless browser (no desktop input). Prints PASS/FAIL per check and saves screenshots.
//
//   npm run build && node scripts/tooltest.mjs [outDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? 'shots');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: Number(process.env.OCTABRIX_PORT ?? 5182), strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
const missing = [];
page.on('response', (r) => {
  if (r.status() >= 400) missing.push(`${r.status()} ${r.url()}`);
});
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

const idle = () => page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 60000 });
const shot = async (name) => {
  await idle();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: `${outDir}/${name}.png` });
};

// top-down view over empty grass at (40, -40)
await page.goto(`${base}?cam=40,20,-40,0,-89&fresh=1`);
await idle();

const results = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const C = [640, 360];
  const top = () => [...o.world.bricks.values()].sort((a, b) => b.id - a.id)[0];
  const n0 = o.world.bricks.size;

  // Placer: two clicks stack
  o.setTool('place');
  o.build.set({ type: 'brick', sx: 2, sy: 3, sz: 4, color: 4, opacity: 1 });
  o.click(...C);
  const b1 = top();
  check('place on ground', o.world.bricks.size === n0 + 1 && b1.y === 1, `y=${b1?.y}`);
  o.click(...C);
  const b2 = top();
  check('place stacks on top', o.world.bricks.size === n0 + 2 && b2.y === b1.y + 3, `y=${b2.y}`);

  // undo / redo
  o.session.undo();
  check('undo', o.world.bricks.size === n0 + 1);
  o.session.redo();
  check('redo', o.world.bricks.size === n0 + 2);

  // Painter
  o.setTool('paint');
  o.build.set({ color: 12, opacity: 0.5 });
  o.click(...C);
  let t = o.world.bricks.get(b2.id);
  check('paint colour + opacity', t.color === 12 && t.opacity === 0.5, `color=${t.color} op=${t.opacity}`);
  o.build.set({ color: 4, opacity: 1 });
  o.click(...C);

  // Surface painter on the top face
  o.setTool('surface');
  o.build.set({ surface: 4 });
  o.click(...C);
  t = o.world.bricks.get(b2.id);
  check('surface paint top face = hinge', t.surfaces[2] === 4, `surfaces=${t.surfaces}`);

  // Lock blocks deletion
  o.setTool('lock');
  o.click(...C);
  check('lock', o.world.bricks.get(b2.id).locked === true);
  o.setTool('delete');
  o.click(...C);
  check('locked brick survives delete (edit mode too)', o.world.bricks.has(b2.id));
  const base = [...o.world.bricks.values()].find((x) => x.y === 0 && x.sx >= 16);
  check('baseplates start locked and refuse delete', !!base && base.locked === true && o.session.remove([base.id]) === false && o.world.bricks.has(base.id));
  o.setGuest(true);
  const guestSlots = o.buildSlots();
  o.setGuest(false);
  check('lobby guests get no Lock tool, the host does', !guestSlots.includes('lock') && o.buildSlots().includes('lock'), guestSlots.join(','));
  // Anchor mode toggles the gravity anchor, not the lock (allowed on a locked brick)
  o.build.set({ lockMode: 'anchor' });
  o.setTool('lock');
  o.click(...C);
  t = o.world.bricks.get(b2.id);
  check('anchor toggle makes it loose', t.anchored === false && t.locked === true);
  o.click(...C);
  check('anchor toggle back', o.world.bricks.get(b2.id).anchored === undefined);
  o.build.set({ lockMode: 'lock' });
  o.setTool('lock');
  o.click(...C);
  o.setTool('delete');
  o.click(...C);
  check('unlock + delete', !o.world.bricks.has(b2.id) && o.world.bricks.size === n0 + 1);
  check('deleting makes an explosion puff (no blast)', o.projectiles.group.children.length > 0 && o.world.bricks.size === n0 + 1, `fx=${o.projectiles.group.children.length}`);
  // a baseplate that something already overlaps (sunk scenery in a template or an old level) still
  // unlocks, and then deletes; undo puts it back locked
  {
    const sunk = o.world.add({ type: 'brick', x: base.x + 2, y: 0, z: base.z + 2, sx: 2, sy: 3, sz: 2, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false });
    const unlocked = o.session.update(base.id, (d) => { d.locked = false; });
    check('a baseplate overlapped by sunk scenery unlocks', unlocked && o.world.bricks.get(base.id).locked === false);
    check('the unlocked baseplate deletes', o.session.remove([base.id]) === true && !o.world.bricks.has(base.id));
    o.session.undo();
    o.session.undo();
    o.world.remove(sunk.id);
    check('undo brings the baseplate back, locked', o.world.bricks.get(base.id)?.locked === true);
  }

  // Mover: drag b1 to another spot, then undo
  o.setTool('move');
  const before = { ...o.world.bricks.get(b1.id) };
  o.drag(640, 360, 900, 360);
  const after = o.world.bricks.get(b1.id);
  check('move', after && (after.x !== before.x || after.z !== before.z), `from ${before.x},${before.z} to ${after?.x},${after?.z}`);
  o.session.undo();
  const back = o.world.bricks.get(b1.id);
  check('undo move', back.x === before.x && back.z === before.z);

  // Copier then place
  o.setTool('copy');
  o.click(...C);
  o.click(900, 360); // now the Placer with the copied brick
  check('copy + place', o.world.bricks.size === n0 + 2);

  // other types
  for (const [type, x] of [['slope', 400], ['wheel', 300], ['ball', 1000], ['plate', 1100]]) {
    o.setTool('place');
    o.build.set({ type, sx: type === 'ball' ? 4 : 2, sy: type === 'plate' ? 1 : 3, sz: type === 'wheel' ? 4 : 3 });
    const n = o.world.bricks.size;
    o.click(x, 200);
    const b = top();
    check(`place ${type}`, o.world.bricks.size === n + 1 && b.type === type, `${b.type} ${b.sx}x${b.sy}x${b.sz}`);
  }

  // Stretcher: side view of a 2x3x2 brick at (46, 1, -60), drag its +X face to the right
  const placed = o.session.place([{ type: 'brick', x: 46, y: 1, z: -60, sx: 2, sy: 3, sz: 2, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  const sb = placed[0];
  o.setCam(52, 1.0, -53, 33.69, 0);
  o.setTool('stretch');
  o.hover(640, 360);
  o.drag(640, 360, 820, 360);
  const st = o.world.bricks.get(sb.id);
  check('stretch +X face', st.sx > 2 && st.x === 46, `sx=${st.sx} x=${st.x}`);

  // save / load round trip (bricks and level rules)
  o.session.update(sb.id, (d) => { d.anchored = false; }); // the loose flag must survive saving
  o.world.rules = { allowed: ['place', 'tool-sword'] };
  const rt = await o.roundTrip();
  check('binary round trip', rt.binaryOk, `${rt.bricks} bricks, ${rt.bytes} bytes`);
  check('JSON round trip', rt.jsonOk);
  o.setCam(40, 20, -40, 0, -89);
  return out;
});

await shot('m1_topdown');
await page.evaluate(() => window.__octabrix.setCam(30, 7, 30, 20, -20));
await shot('m1_car_slopes');
await page.evaluate(() => window.__octabrix.setCam(-12, 5, 26, -10, -15));
await shot('m1_balls');
await page.evaluate(() => {
  const o = window.__octabrix;
  o.setCam(40, 6, -30, 0, -35);
  o.setTool('place');
  o.build.set({ type: 'slope', sx: 4, sy: 6, sz: 4, color: 13 });
  o.hover(640, 400);
});
await shot('m1_ghost');

// ---- special bricks and entities: presets, Configure panel, save/load, play-mode effects ----
const entityResults = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  try {
  o.resetLevel();
  o.setCam(0, 60, 0, 0, -89.9);
  await frames(2);

  // Placer presets: each one from the panel list, placed on a grid of screen points
  const expect = {
    brick: [1], plate: [1], slope: [1], wheel: [1], ball: [1], spawn: [1, 'spawn'], lava: [1, 'lava'], water: [1, 'water'],
    seat: [1, 'seat'], car: [6], plane: [6], boat: [5], pickup: [1, 'pickup'], teleporter: [1, 'teleporter'], jumppad: [1, 'jumppad'], healpad: [1, 'healpad'],
  };
  const xs = [200, 500, 780, 1080];
  const ys = [120, 290, 450, 610];
  const at = {};
  const placed = {};
  Object.keys(expect).forEach((id, i) => (at[id] = [xs[i % 4], ys[Math.floor(i / 4)]]));
  check('preset list shows the NPC presets (enabled)', ['npc-zombie', 'npc-skeleton', 'npc-bot', 'npc-npc', 'npc-waypoint'].every((id) => document.querySelector(`[data-preset="${id}"]`)?.disabled === false));
  for (const [id, [count, kind]] of Object.entries(expect)) {
    const btn = document.querySelector(`[data-preset="${id}"]`);
    btn?.click();
    o.setTool('place');
    const maxId = Math.max(0, ...o.world.bricks.keys());
    o.click(...at[id]);
    const fresh = [...o.world.bricks.values()].filter((b) => b.id > maxId);
    placed[id] = fresh;
    let ok = !!btn && fresh.length === count && (!kind || fresh[0].kind === kind);
    let info = `${fresh.length} bricks${fresh[0]?.kind ? ' ' + fresh[0].kind : ''}`;
    if (count > 1) {
      ok = ok && fresh.every((b) => b.anchored === false) && fresh.some((b) => b.kind === 'seat' && b.props.mode === id);
      info += fresh.every((b) => b.anchored === false) ? ', all loose' : ', NOT loose';
    }
    check(`place preset ${id}`, ok, info);
  }
  let sp = placed.spawn[0];
  check('spawn defaults: 6x6, one brick, smooth top, welded sides + bottom, neutral, indestructible',
    sp.sx === 6 && sp.sz === 6 && sp.sy === 3 && sp.surfaces.join() === '3,3,0,3,3,3' && sp.props.team === 'neutral' && sp.props.destructible === false, sp.surfaces.join());
  check('water defaults: walk-through, translucent', placed.water[0].solid === false && placed.water[0].opacity < 1);
  check('car has four wheels', placed.car.filter((b) => b.type === 'wheel').length === 4);

  // Configure tool: panel edits go through the session (undo/redo)
  const lava = placed.lava[0];
  o.setTool('configure');
  o.click(...at.lava);
  let dlg = document.querySelector('.config-dialog');
  check('configure opens the property panel', dlg && Number(dlg.dataset.brick) === lava.id, dlg?.querySelector('.dialog-title')?.textContent);
  const setVal = (el, v, ev = ['input', 'change']) => { el.value = String(v); ev.forEach((e) => el.dispatchEvent(new Event(e))); };
  setVal(dlg.querySelector('[data-prop="damage"]'), 250);
  setVal(dlg.querySelector('[data-prop="undulo"]'), 1);
  setVal(dlg.querySelector('[data-prop="glow"]'), 0.6);
  dlg.querySelector('[data-action="ok"]').click();
  let lv = o.world.bricks.get(lava.id);
  check('configure lava damage / undulation / glow', lv.props.damage === 250 && lv.props.undulo === 1 && lv.props.glow === 0.6 && !document.querySelector('.config-dialog'), JSON.stringify(lv.props));
  o.session.undo();
  check('undo configure', o.world.bricks.get(lava.id).props.damage === 60);
  o.session.redo();
  check('redo configure', o.world.bricks.get(lava.id).props.damage === 250);

  const plain = placed.brick[0];
  o.click(...at.brick);
  dlg = document.querySelector('.config-dialog');
  const solid = dlg.querySelector('[data-field="solid"]');
  solid.checked = false;
  solid.dispatchEvent(new Event('change'));
  setVal(dlg.querySelector('[data-field="opacity"]'), 40, ['input']);
  dlg.querySelector('[data-action="ok"]').click();
  let pb = o.world.bricks.get(plain.id);
  check('configure solidity + opacity on a plain brick', pb.solid === false && Math.abs(pb.opacity - 0.4) < 1e-6, `solid=${pb.solid} op=${pb.opacity}`);

  const plate = placed.plate[0];
  o.click(...at.plate);
  dlg = document.querySelector('.config-dialog');
  setVal(dlg.querySelector('[data-field="kind"]'), 'healpad', ['change']);
  setVal(dlg.querySelector('[data-prop="heal"]'), 30);
  dlg.querySelector('[data-action="ok"]').click();
  pb = o.world.bricks.get(plate.id);
  check('configure turns a plain plate into a health pad', pb.kind === 'healpad' && pb.props.heal === 30 && pb.props.cooldown === 10, JSON.stringify(pb.props));

  const pick = placed.pickup[0];
  o.click(...at.pickup);
  dlg = document.querySelector('.config-dialog');
  const sel = dlg.querySelector('[data-prop="item"]');
  const opt = [...sel.options].find((op) => op.dataset.value === 'tool-rocket-launcher');
  setVal(sel, opt.value, ['change']);
  setVal(dlg.querySelector('[data-prop="respawn"]'), 5);
  dlg.querySelector('[data-action="ok"]').click();
  pb = o.world.bricks.get(pick.id);
  check('configure pickup item + regen time', pb.props.item === 'tool-rocket-launcher' && pb.props.respawn === 5, JSON.stringify(pb.props));

  // Spawn: team via the panel
  o.click(...at.spawn);
  dlg = document.querySelector('.config-dialog');
  const team = dlg.querySelector('[data-prop="team"]');
  setVal(team, [...team.options].find((op) => op.dataset.value === 'blue').value, ['change']);
  dlg.querySelector('[data-action="apply"]').click();
  check('configure spawn team (Apply keeps the panel open)', o.world.bricks.get(sp.id).props.team === 'blue' && !!document.querySelector('.config-dialog'));
  setVal(team, [...team.options].find((op) => op.dataset.value === 'neutral').value, ['change']);
  dlg.querySelector('[data-action="ok"]').click();

  // gameplay bricks at known places for the play-mode checks (z 44..60, clear of the preset grid)
  const S = (top) => [0, 0, top, 2, 0, 0];
  const put = (d) => o.placeBrick({ rot: 0, opacity: 1, locked: false, surfaces: S(0), color: 6, ...d });
  let jp = put({ type: 'plate', x: -50, y: 1, z: 48, sx: 4, sy: 1, sz: 4, kind: 'jumppad', props: { force: 110 } });
  let hp = put({ type: 'plate', x: -40, y: 1, z: 48, sx: 4, sy: 1, sz: 4, kind: 'healpad', props: { heal: 50, cooldown: 4 } });
  let tin = put({ type: 'plate', x: -30, y: 1, z: 48, sx: 4, sy: 1, sz: 4, kind: 'teleporter', props: { role: 'entrance', channel: 7, show: false }, solid: false, opacity: 0.6 });
  let tout = put({ type: 'plate', x: 30, y: 1, z: 48, sx: 4, sy: 1, sz: 4, kind: 'teleporter', props: { role: 'exit', channel: 7, show: false }, solid: false, opacity: 0.6 });
  let lv2 = put({ type: 'brick', x: -20, y: 1, z: 48, sx: 4, sy: 3, sz: 4, kind: 'lava', props: { damage: 60, undulo: 0.5, glow: 1 } });
  let pu = put({ type: 'plate', x: -10, y: 1, z: 48, sx: 2, sy: 1, sz: 2, kind: 'pickup', props: { item: 'tool-rocket-launcher', respawn: 3 } });
  let wa = put({ type: 'brick', x: 0, y: 1, z: 44, sx: 8, sy: 15, sz: 8, kind: 'water', props: { undulo: 0.35, swim: 0.55 }, solid: false, opacity: 0.5 });
  let se = put({ type: 'brick', x: 12, y: 1, z: 48, sx: 2, sy: 2, sz: 2, kind: 'seat', props: { mode: 'car', dir: 1 } });
  check('gameplay bricks placed', [jp, hp, tin, tout, lv2, pu, wa, se].every(Boolean));
  // NPC spawners and a waypoint ride along in the same special-brick records (scripts/npctest.mjs tests them in depth),
  // with their healing and special brick switches
  const npcProps = { type: 'bot', outfit: JSON.stringify({ ...o.player.spec, tool: null }), weapon: 'tool-rocket-launcher', health: 250, align: 'player', target: 'enemies', range: 55, patrol: 'route', radius: 9, route: 4, dir: 3, speed: 11, damage: 33, respawn: true, respawnDelay: 7, line: 'greet.hi', regen: 'on', regenRate: 4.5, fxLava: false, fxWater: true, fxHeal: false, fxTele: true, fxJump: false, fxMove: true, fxPickup: false };
  let ns = put({ type: 'plate', x: 40, y: 1, z: 56, sx: 4, sy: 1, sz: 4, kind: 'npc', props: npcProps, solid: false, opacity: 0.6 });
  let wp = put({ type: 'plate', x: 46, y: 1, z: 56, sx: 2, sy: 1, sz: 2, kind: 'waypoint', props: { route: 4, wait: 1.5 }, solid: false, opacity: 0.6 });
  check('NPC spawner and waypoint placed', !!ns && !!wp && ns.kind === 'npc' && wp.kind === 'waypoint');

  // save / load with special bricks
  const rt = await o.roundTrip();
  check('binary round trip with specials', rt.binaryOk, `${rt.bricks} bricks, ${rt.bytes} bytes`);
  check('JSON round trip with specials', rt.jsonOk);
  const nSpecial = o.world.specials.size;
  const re = await o.reloadBinary();
  // loading renumbers bricks: find them again by position
  const find = (b0) => [...o.world.bricks.values()].find((b) => b.x === b0.x && b.y === b0.y && b.z === b0.z && b.type === b0.type);
  const lvR = find(lava);
  check('reload .octb keeps kinds, props and solidity', re.specials === nSpecial && lvR?.props.damage === 250 && find(plain)?.solid === false && find(wa)?.solid === false && find(wa)?.kind === 'water', `${re.specials}/${nSpecial} specials`);
  [jp, hp, tin, tout, lv2, pu, wa, se, sp, ns, wp] = [jp, hp, tin, tout, lv2, pu, wa, se, sp, ns, wp].map(find);
  check('reload .octb keeps NPC spawner settings exactly (healing, special brick switches)', ns?.kind === 'npc' && JSON.stringify(ns.props) === JSON.stringify(Object.fromEntries(Object.entries(npcProps).sort(([a], [b]) => (a < b ? -1 : 1)))) && wp?.props.route === 4 && wp?.props.wait === 1.5 && ns.solid === false, JSON.stringify(ns?.props).slice(0, 120));

  // play mode
  o.play(true);
  o.freeze(true);
  let st = o.playState();
  const spB = o.world.bricks.get(sp.id);
  check('play starts on the spawn point', st.pos[0] > spB.x && st.pos[0] < spB.x + 6 && st.pos[2] > spB.z && st.pos[2] < spB.z + 6 && Math.abs(st.pos[1] - (spB.y + 3) * 0.4) < 0.01, st.pos.map((v) => v.toFixed(2)).join(','));
  o.clearProtect();

  // walking into a one-brick ledge steps up onto it (a two-brick wall would block)
  {
    const gx = 58, gz = -60;
    const gp = Math.round(o.world.groundHeight(gx - 3, gz, gx + 3, gz + 8) / 0.4);
    o.session.place([{ type: 'brick', x: gx - 3, y: gp, z: gz + 4, sx: 7, sy: 3, sz: 3, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
    o.setPlayCam(Math.PI, -0.3);
    o.teleport(gx + 0.5, gp * 0.4, gz + 0.5, 0);
    o.advance(0.1);
    o.setInput({ forward: true });
    o.advance(0.5);
    o.setInput({ forward: false });
    const sb = o.playState();
    check('walks up a one-brick ledge', sb.grounded && Math.abs(sb.pos[1] - (gp + 3) * 0.4) < 0.01, `y=${sb.pos[1].toFixed(2)} ground=${(gp * 0.4).toFixed(2)}`);
  }

  o.teleport(-48, 0.8, 50);
  o.advance(0.25);
  st = o.playState();
  check('jump pad launches', st.pos[1] > 10, `y=${st.pos[1].toFixed(2)} vy=${st.vel[1].toFixed(1)}`);

  o.damage(10);
  check('taking damage flashes the screen edge red', o.damageFlash() > 0.3, `flash=${o.damageFlash().toFixed(2)}`);
  o.setHealth(40);
  o.teleport(-38, 0.8, 50);
  o.advance(0.05);
  let life = o.life();
  check('health pad heals', life.health >= 89 && life.health <= 91, `health=${life.health.toFixed(1)}`);
  await frames(3);
  let deco = o.specialState().decos.find((d) => d.id === hp.id);
  check('health pad goes red during cooldown', deco && deco.color !== '33f24d' && o.specialState().pads[hp.id] > 0, `color=${deco?.color}`);
  o.setHealth(40);
  o.advance(0.05);
  check('health pad does not heal while red', o.life().health < 41);
  o.teleport(-38, 0.4, 56); // step off
  o.advance(4.2);
  await frames(3);
  deco = o.specialState().decos.find((d) => d.id === hp.id);
  check('health pad green again after cooldown', deco?.color === '33f24d' && !(hp.id in o.specialState().pads), `color=${deco?.color}`);

  o.teleport(-28, 0.4, 50);
  o.advance(0.05);
  st = o.playState();
  check('teleporter moves the player to the exit', Math.abs(st.pos[0] - 32) < 0.5 && Math.abs(st.pos[2] - 50) < 0.5, st.pos.map((v) => v.toFixed(2)).join(','));
  o.advance(0.3);
  st = o.playState();
  check('exit-only teleporter does not send back', Math.abs(st.pos[0] - 32) < 1);

  o.clearProtect();
  o.setHealth(100);
  o.teleport(-18, 1.6, 50);
  o.advance(0.5);
  life = o.life();
  check('lava damages', life.health < 80 && life.health > 50, `health=${life.health.toFixed(1)}`);
  o.setHealth(100);

  o.teleport(-9, 0.8, 49);
  o.advance(0.05);
  st = o.playState();
  check('pickup gives the item (in hand, on the hotbar)', st.slot === 'w:tool-rocket-launcher' && [...document.querySelectorAll('#hotbar .slot')].length > 0, `slot=${st.slot}`);
  await frames(3);
  deco = o.specialState().decos.find((d) => d.id === pu.id);
  check('pickup hides while it regenerates', deco && deco.visible === false);
  o.teleport(-9, 0.4, 56);
  o.advance(3.2);
  await frames(3);
  check('pickup regenerates', o.specialState().decos.find((d) => d.id === pu.id)?.visible === true);

  o.teleport(4, 4, 48);
  o.advance(0.3);
  st = o.playState();
  check('water: swimming slows the fall', o.specialState().swimming && st.vel[1] > -30 && st.pos[1] > 0.4, `vy=${st.vel[1].toFixed(1)} y=${st.pos[1].toFixed(2)}`);
  const yIn = o.playState().pos[1];
  o.setInput({ jump: true });
  o.advance(0.3);
  o.setInput({ jump: false });
  check('water: hold jump to swim up', o.playState().pos[1] > yIn + 1, `y ${yIn.toFixed(2)} -> ${o.playState().pos[1].toFixed(2)}`);

  o.teleport(13, 1.2, 49);
  o.advance(0.05);
  let ss = o.specialState();
  st = o.playState();
  check('vehicle seat: sit down', ss.seated === se.id && Math.abs(st.facing - Math.PI / 2) < 1e-3, `seated=${ss.seated} facing=${st.facing.toFixed(2)}`);
  o.setInput({ forward: true });
  o.advance(0.3);
  o.setInput({ forward: false });
  check('vehicle seat: stays seated while keys are held', o.specialState().seated === se.id);
  o.setInput({ jump: true });
  o.advance(0.05);
  o.setInput({ jump: false });
  check('vehicle seat: jump to get up', o.specialState().seated === null);

  // explosions: indestructible spawn and walk-through water survive, loose bricks go
  const loose = put({ type: 'brick', x: spB.x + 6, y: 1, z: spB.z, sx: 2, sy: 3, sz: 2, anchored: false });
  o.projectiles.explode(new o.THREE.Vector3(spB.x + 4, 1.6, spB.z + 2));
  check('explosion spares the indestructible spawn', o.world.bricks.has(sp.id));
  check('explosion blasts the loose brick', !o.world.bricks.has(loose.id));
  o.projectiles.explode(new o.THREE.Vector3(4, 2, 48));
  check('explosion spares walk-through water', o.world.bricks.has(wa.id));
  check('picked-up item is granted', o.specialState().granted.includes('tool-rocket-launcher'));
  o.play(false);
  await frames(2);
  check('leaving play mode clears picked-up items', o.specialState().granted.length === 0);
  } catch (e) {
    check('entity checks ran to the end', false, String(e.stack ?? e).slice(0, 300));
  }
  return out;
});
results.push(...entityResults);
await shot('ent_presets');

// ---- editor tools: R cycles options, Axis Stretch / Axis Pull handles, cursors, Silk icons ----
const etDir = resolve(process.env.OCTABRIX_ET_DIR ?? '../review/renders/editortools');
mkdirSync(etDir, { recursive: true });
const etShot = async (name) => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: `${etDir}/${name}.png` });
};
const toolResults = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  const status = () => document.querySelector('#statusbar .left')?.textContent ?? '';
  const active = (sel) => document.querySelector(`#panel ${sel}.active`);
  try {
    o.resetLevel();
    o.setCam(40, 20, -40, 0, -89);
    await frames(2);

    // ---- R cycles the open tool's option (and Shift+R goes back) ----
    o.setTool('surface');
    o.build.set({ surface: 3 }); // Weld
    const seen = [];
    for (let i = 0; i < 6; i++) {
      o.pressKey('KeyR');
      seen.push(o.tools.optionLabel());
    }
    check('R cycles the Surface type through all six and back', seen.join(',') === 'Hinge,Motor,Studs,Inlet,Flat,Weld' && o.build.surface === 3, seen.join(','));
    o.pressKey('KeyR');
    check('Surface: status bar and panel show the new type', /Surface: Hinge/.test(status()) && active('[data-surface="4"]'), status());
    o.pressKey('KeyR', true);
    check('Shift+R steps the Surface type back', o.build.surface === 3 && active('[data-surface="3"]'));

    o.setTool('lock');
    o.build.set({ lockMode: 'lock' });
    o.pressKey('KeyR');
    check('R switches the Lock tool to Anchor (status + panel)', o.build.lockMode === 'anchor' && /Lock: Anchor/.test(status()) && active('[data-lockmode="anchor"]'), status());
    o.pressKey('KeyR');
    check('R switches it back to Lock', o.build.lockMode === 'lock' && active('[data-lockmode="lock"]'));

    o.setTool('stretch');
    o.build.set({ stretchMode: 'pull' });
    const stretchGroup = getComputedStyle(document.querySelector('#panel .stretch-group')).display !== 'none';
    o.pressKey('KeyR');
    check('R switches the Stretcher to Axis Stretch (status + panel group)', o.build.stretchMode === 'axis' && /Stretcher: Axis Stretch/.test(status()) && active('[data-stretchmode="axis"]') && stretchGroup, status());
    check('status bar tip names the Stretcher mode', /Stretcher \[Axis Stretch\]/.test(o.tools.hintFor('stretch')), o.tools.hintFor('stretch'));
    o.pressKey('KeyR');
    check('R switches it back to Pull Surface', o.build.stretchMode === 'pull');

    o.setTool('move');
    o.build.set({ moveMode: 'drag' });
    o.pressKey('KeyR');
    check('R switches the Mover to Axis Pull (status + panel)', o.build.moveMode === 'axis' && /Mover: Axis Pull/.test(status()) && active('[data-movemode="axis"]'), status());
    o.pressKey('KeyR');
    check('R switches it back to Drag', o.build.moveMode === 'drag');

    o.setTool('paint');
    o.build.set({ color: 4 });
    o.pressKey('KeyR');
    const c1 = o.build.color;
    const name1 = o.world.palette[c1].name;
    o.pressKey('KeyR', true);
    check('R picks the next palette colour, Shift+R the previous (status + swatch)', c1 === 5 && o.build.color === 4 && active('[data-color="4"]') && /Painter: /.test(status()), `${c1} ${name1} -> ${o.build.color}`);
    o.pressKey('KeyR', true);
    check('Shift+R wraps the colour', o.build.color === 3);

    // ---- R still turns a brick being placed or moved ----
    o.setTool('place');
    o.build.set({ preset: 'brick', type: 'brick', sx: 2, sy: 3, sz: 4, color: 4 });
    const newest = () => [...o.world.bricks.values()].sort((a, b) => b.id - a.id)[0];
    o.click(400, 360);
    const p1 = newest();
    o.pressKey('KeyR');
    o.click(900, 360);
    const p2 = newest();
    check('R turns the brick being placed (Placer)', p1.sx === 2 && p1.sz === 4 && p2.sx === 4 && p2.sz === 2 && p2.id !== p1.id, `${p1.sx}x${p1.sz} then ${p2.sx}x${p2.sz}`);
    o.setTool('move');
    o.build.set({ moveMode: 'drag' });
    const [mx, mz] = o.project(p1.x + 1, 1.6, p1.z + 2);
    o.pointerDown(mx, mz);
    const dragging = o.tools.dragging;
    o.pressKey('KeyR');
    o.pointerTo(640, 200);
    o.pointerUp();
    const m1 = o.world.bricks.get(p1.id);
    check('R turns the brick being moved (Mover drag), mode unchanged', dragging && m1.sx === 4 && m1.sz === 2 && (m1.x !== p1.x || m1.z !== p1.z) && o.build.moveMode === 'drag', `${m1.sx}x${m1.sz} at ${m1.x},${m1.z}`);
    o.session.undo();
    o.session.undo(); // second placed brick
    o.session.undo(); // first placed brick

    // ---- Axis Stretch: a floating 2x3x2 brick, six ball handles ----
    const B0 = { type: 'brick', x: 10, y: 10, z: 10, sx: 2, sy: 3, sz: 2, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false };
    const sb = o.session.place([B0])[0];
    const cx = 11, cy = (10 + 1.5) * 0.4, cz = 11;
    o.setCam(cx + 7, cy + 5.5, cz + 7, 45, -30);
    o.hover(5, 400); // pointer away from the brick
    o.setTool('stretch');
    o.build.set({ stretchMode: 'axis' });
    const [bx, by] = o.project(cx, cy, cz);
    o.click(bx, by);
    await frames(2);
    let gi = o.tools.gizmoInfo();
    check('Axis Stretch: clicking a brick selects it and shows six blue balls', gi.selected === sb.id && gi.visible && gi.kind === 'balls' && gi.count === 6 && gi.colors.every((c) => c === gi.colors[0]) && /^2a6cff$/.test(gi.colors[0]), JSON.stringify({ sel: gi.selected, kind: gi.kind, n: gi.count, c: gi.colors[0] }));
    check('handles draw on top of everything (depthTest off, late render order)', gi.depthTest && gi.renderOrder >= 5000);
    const spd = gi.scalePerDist;
    check('handles keep a constant screen size (scale grows with distance)', spd.every((v) => Math.abs(v / spd[0] - 1) < 0.01), spd.map((v) => v.toFixed(4)).join(','));
    o.setCam(cx + 14, cy + 11, cz + 14, 45, -30);
    await frames(2);
    const spd2 = o.tools.gizmoInfo().scalePerDist;
    check('... at another camera distance too', Math.abs(spd2[0] / spd[0] - 1) < 0.01, `${spd[0].toFixed(4)} vs ${spd2[0].toFixed(4)}`);
    o.setCam(cx + 7, cy + 5.5, cz + 7, 45, -30);
    await frames(2);

    const HANDLES = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
    const cellSize = (axis) => (axis === 1 ? 0.4 : 1);
    /** Drag handle i (ball: from its centre; arrow: from mid-shaft) by `cells` grid cells outward. */
    const dragHandle = (i, cells) => {
      const g = o.tools.gizmoInfo();
      const [axis, sign] = HANDLES[i];
      const a = g.positions[i];
      const grab = [...a];
      if (g.kind === 'arrows') grab[axis] += sign * 3.4 * spd[0] * Math.hypot(a[0] - (cx + 7), a[1] - (cy + 5.5), a[2] - (cz + 7));
      const to = [...grab];
      to[axis] += sign * cells * cellSize(axis);
      o.pointerDown(...o.project(...grab));
      const grabbed = o.tools.dragging;
      o.pointerTo(...o.project(...to));
      o.pointerUp();
      return grabbed;
    };
    const fp = (b) => [b.sx, b.sy, b.sz];
    const names = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'];
    for (let i = 0; i < 6; i++) {
      const [axis, sign] = HANDLES[i];
      const grabbed = dragHandle(i, 2);
      const b = o.world.bricks.get(sb.id);
      const want = fp(B0);
      want[axis] += 2;
      const pos = [b.x, b.y, b.z];
      const wantPos = [B0.x, B0.y, B0.z];
      if (sign < 0) wantPos[axis] -= 2;
      const okStretch = grabbed && fp(b).join() === want.join() && pos.join() === wantPos.join();
      o.session.undo();
      const u = o.world.bricks.get(sb.id);
      check(`Axis Stretch ${names[i]} ball extends the brick, undo restores it`, okStretch && fp(u).join() === fp(B0).join() && u.x === B0.x && u.y === B0.y && u.z === B0.z, `${fp(b).join('x')} at ${pos.join(',')}`);
      o.session.redo();
      const r = o.world.bricks.get(sb.id);
      if (i === 0) check('redo re-applies the stretch', fp(r).join() === want.join());
      o.session.undo();
    }
    dragHandle(0, -1);
    check('Axis Stretch can shrink the brick (+X ball inward)', o.world.bricks.get(sb.id).sx === 1, `sx=${o.world.bricks.get(sb.id).sx}`);
    o.session.undo();
    // overlap is refused
    const blocker = o.session.place([{ ...B0, x: 13, y: 10, z: 10 }])[0];
    dragHandle(0, 3);
    check('Axis Stretch refuses to overlap another brick', o.world.bricks.get(sb.id).sx === 2 && /in the way/.test(status()), `sx=${o.world.bricks.get(sb.id).sx} "${status()}"`);
    o.session.remove([blocker.id]);

    // handles show through a wall: a wall between the camera and the brick, then read the pixels
    const wall = o.session.place([{ type: 'brick', x: 6, y: 1, z: 13, sx: 12, sy: 40, sz: 1, rot: 0, color: 1, opacity: 1, surfaces: [0, 0, 0, 0, 0, 0], locked: false }])[0];
    o.setCam(cx + 4, cy + 1, cz + 9, 25, -8);
    o.hover(5, 700);
    await frames(3);
    gi = o.tools.gizmoInfo();
    const cv = document.getElementById('view');
    const tmp = document.createElement('canvas');
    tmp.width = cv.width;
    tmp.height = cv.height;
    const g2 = tmp.getContext('2d');
    g2.drawImage(cv, 0, 0);
    const k = cv.width / cv.getBoundingClientRect().width;
    const blueAt = gi.positions.map((p) => {
      const [sx, sy] = o.project(...p);
      const d = g2.getImageData(Math.round(sx * k), Math.round(sy * k), 1, 1).data;
      return d[2] > d[0] + 60 && d[2] > d[1] + 20;
    });
    const behind = (() => {
      // the brick centre is hidden behind the wall (a ray from the camera hits the wall first)
      const ray = new o.THREE.Ray(new o.THREE.Vector3(cx + 4, cy + 1, cz + 9), new o.THREE.Vector3(cx - (cx + 4), 0, cz - (cz + 9)).normalize());
      return ray.intersectsBox(new o.THREE.Box3(new o.THREE.Vector3(6, 0.4, 13), new o.THREE.Vector3(18, 16.4, 14)));
    })();
    check('blue ball handles are visible through a wall', behind && blueAt.filter(Boolean).length >= 4, blueAt.join(','));
    window.__etWall = wall.id;
  } catch (e) {
    check('editor tool checks (stretch) ran to the end', false, String(e.stack ?? e).slice(0, 400));
  }
  return out;
});
await etShot('handles_through_wall');
const toolResults2 = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  const status = () => document.querySelector('#statusbar .left')?.textContent ?? '';
  try {
    o.session.remove([window.__etWall]);
    const sb = [...o.world.bricks.values()].find((b) => b.x === 10 && b.y === 10 && b.z === 10);
    const B0 = { x: 10, y: 10, z: 10 };
    const cx = 11, cy = (10 + 1.5) * 0.4, cz = 11;
    const cam = [cx + 7, cy + 5.5, cz + 7];
    o.setCam(...cam, 45, -30);
    o.hover(5, 400);
    await frames(2);

    // Esc and an empty click deselect
    const [bx, by] = o.project(cx, cy, cz);
    o.click(bx, by);
    const selA = o.tools.gizmoInfo().selected;
    o.pressKey('Escape');
    const selB = o.tools.gizmoInfo().selected;
    o.click(bx, by);
    o.click(60, 700); // the ground near the camera (the locked baseplate)
    const selC = o.tools.gizmoInfo();
    check('Esc and clicking empty space deselect', selA === sb.id && selB === null && selC.selected === null && !selC.visible, `${selA} ${selB} ${selC.selected}`);
    o.setTool('stretch');
    o.build.set({ stretchMode: 'axis' });
    o.click(bx, by);
    await frames(2);
  } catch (e) {
    check('editor tool checks (deselect) ran to the end', false, String(e.stack ?? e).slice(0, 400));
  }
  return out;
});
await etShot('axis_stretch_balls');
const toolResults3 = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  const status = () => document.querySelector('#statusbar .left')?.textContent ?? '';
  try {
    const sb = [...o.world.bricks.values()].find((b) => b.x === 10 && b.y === 10 && b.z === 10);
    const B0 = { x: 10, y: 10, z: 10 };
    const cx = 11, cy = (10 + 1.5) * 0.4, cz = 11;
    const cam = [cx + 7, cy + 5.5, cz + 7];
    o.setCam(...cam, 45, -30);
    o.hover(5, 400);

    // ---- Axis Pull: arrows ----
    o.setTool('move');
    o.build.set({ moveMode: 'axis' });
    const [bx, by] = o.project(cx, cy, cz);
    o.click(bx, by);
    await frames(2);
    let gi = o.tools.gizmoInfo();
    check('Axis Pull: clicking a brick shows six arrows, red X, green Y, blue Z', gi.selected === sb.id && gi.kind === 'arrows' && gi.count === 6 && gi.colors.join() === 'e02020,e02020,20b020,20b020,2050f0,2050f0' && gi.depthTest, gi.colors.join());
    const HANDLES = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
    const cellSize = (axis) => (axis === 1 ? 0.4 : 1);
    const dragArrow = (i, cells) => {
      const g = o.tools.gizmoInfo();
      const [axis, sign] = HANDLES[i];
      const a = g.positions[i];
      const u = g.scalePerDist[i] * Math.hypot(a[0] - cam[0], a[1] - cam[1], a[2] - cam[2]);
      const grab = [...a];
      grab[axis] += sign * 3.4 * u; // mid-shaft
      const to = [...grab];
      to[axis] += sign * cells * cellSize(axis);
      o.pointerDown(...o.project(...grab));
      const grabbed = o.tools.dragging;
      o.pointerTo(...o.project(...to));
      o.pointerUp();
      return grabbed;
    };
    const names = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'];
    for (const i of [0, 3, 4, 1]) {
      const [axis, sign] = HANDLES[i];
      const grabbed = dragArrow(i, 3);
      const b = o.world.bricks.get(sb.id);
      const want = [B0.x, B0.y, B0.z];
      want[axis] += sign * 3;
      const ok = grabbed && [b.x, b.y, b.z].join() === want.join() && b.sx === 2 && b.sy === 3 && b.sz === 2;
      o.session.undo();
      const u = o.world.bricks.get(sb.id);
      check(`Axis Pull ${names[i]} arrow moves the brick 3 cells along ${'XYZ'[axis]}, undo restores it`, ok && u.x === B0.x && u.y === B0.y && u.z === B0.z, `${b.x},${b.y},${b.z}`);
    }
    // collision refusal
    const blocker = o.session.place([{ type: 'brick', x: 13, y: 10, z: 10, sx: 2, sy: 3, sz: 2, rot: 0, color: 1, opacity: 1, surfaces: [0, 0, 0, 0, 0, 0], locked: false }])[0];
    dragArrow(0, 2);
    const nb = o.world.bricks.get(sb.id);
    check('Axis Pull refuses to move into another brick', nb.x === B0.x && /in the way/.test(status()), `x=${nb.x} "${status()}"`);
    o.session.remove([blocker.id]);
    o.click(bx, by);
    await frames(2);
  } catch (e) {
    check('editor tool checks (pull) ran to the end', false, String(e.stack ?? e).slice(0, 400));
  }
  return out;
});
await etShot('axis_pull_arrows');
const toolResults4 = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  const status = () => document.querySelector('#statusbar .left')?.textContent ?? '';
  try {
    const sb = [...o.world.bricks.values()].find((b) => b.x === 10 && b.y === 10 && b.z === 10);
    const cx = 11, cy = (10 + 1.5) * 0.4, cz = 11;
    o.setCam(cx + 7, cy + 5.5, cz + 7, 45, -30);
    const [bx, by] = o.project(cx, cy, cz);
    // locked bricks refuse
    o.pressKey('Escape');
    o.session.update(sb.id, (d) => { d.locked = true; });
    o.setTool('move');
    o.click(bx, by);
    check('a locked brick refuses the axis handles', o.tools.gizmoInfo().selected === null && /locked/.test(status()), status());
    o.session.update(sb.id, (d) => { d.locked = false; });

    // play mode: R with a building tool in hand cycles its option; the play panel shows the mode
    o.play(true);
    o.freeze(true);
    o.selectSlot('stretch');
    await frames(2);
    o.build.set({ stretchMode: 'pull' });
    o.pressKey('KeyR');
    const grp = getComputedStyle(document.querySelector('#panel .stretch-group')).display;
    const pnl = getComputedStyle(document.getElementById('panel')).display;
    check('play mode: R cycles the Stretcher mode, the tool panel shows it', o.build.stretchMode === 'axis' && document.body.dataset.held === 'stretch' && grp !== 'none' && pnl !== 'none', `${o.build.stretchMode} held=${document.body.dataset.held} panel=${pnl} group=${grp}`);
    check('play mode: building tool cursor', o.cursor() === 'tool-stretch', o.cursor());
    o.selectSlot('move');
    await frames(2);
    o.build.set({ moveMode: 'drag' });
    o.pressKey('KeyR');
    check('play mode: R cycles the Mover mode', o.build.moveMode === 'axis');
    o.build.set({ moveMode: 'drag', stretchMode: 'pull' });

    // cursors per weapon
    const weapons = ['tool-sword', 'tool-cutlass', 'tool-beam-saber', 'tool-double-beam-saber', 'tool-megaphone-blaster', 'tool-rocket-launcher'];
    const urls = new Set();
    const got = [];
    for (const w of weapons) {
      o.selectSlot(`w:${w}`);
      await frames(2);
      got.push(o.cursor());
      urls.add(getComputedStyle(document.getElementById('view')).cursor);
    }
    check('each weapon has its own cursor', got.every((c, i) => c === `w-${weapons[i]}` || c.startsWith('reload-')) && urls.size === weapons.length, got.join(','));
    // the rocket launcher is in hand (last in the list; picking it again would put it away)
    o.fireHeld();
    o.updateCursor(); // straight away: a slow headless frame can outlast the 0.9 s reload
    const rc = o.cursor();
    check('the reload ring shows after a rocket shot', rc.startsWith('reload-'), rc);
    o.selectSlot('none');
    await frames(2);
    check('play mode with empty hands: the arrow pointer, no crosshair', o.cursor() === 'arrow' && /url\(/.test(getComputedStyle(document.getElementById('view')).cursor), o.cursor());
    o.play(false);
    await frames(2);

    // cursors per building tool in the editor
    const toolIds = ['move', 'copy', 'delete', 'place', 'paint', 'stretch', 'surface', 'lock', 'configure'];
    const tUrls = new Set();
    const tGot = [];
    for (const id of toolIds) {
      o.setTool(id);
      await frames(2);
      tGot.push(o.cursor());
      tUrls.add(getComputedStyle(document.getElementById('view')).cursor);
    }
    check('each building tool has its own cursor (arrow + badge)', tGot.every((c, i) => c === `tool-${toolIds[i]}`) && tUrls.size === toolIds.length, tGot.join(','));

    // Silk icons: every icon loads, toolbar and menus show them, About credits them
    const icons = o.silkIcons();
    const loads = await Promise.all(icons.map((u) => new Promise((r) => { const im = new Image(); im.onload = () => r(im.naturalWidth === 16); im.onerror = () => r(false); im.src = u; })));
    check('all Silk icons load (16 x 16)', loads.every(Boolean), icons.filter((_, i) => !loads[i]).join(','));
    const tb = document.querySelectorAll('#toolbar .tool img.silk').length;
    const file = [...document.querySelectorAll('#menubar .menu-title')].find((t) => t.textContent === 'File');
    file.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const menuIcons = document.querySelectorAll('.menu-drop.open img.silk').length;
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    check('Silk icons beside the tool names and in the menus', tb === 9 && menuIcons >= 6, `toolbar ${tb}, File menu ${menuIcons}`);
    o.menu('about');
    await frames(1);
    const about = [...document.querySelectorAll('.dialog')].pop();
    check('Help > About credits the Silk icons (author, licence, link)', /Mark James/.test(about?.textContent ?? '') && /Attribution 2\.5/.test(about?.textContent ?? '') && !!about?.querySelector('a[href*="famfamfam.com"]') && !!about?.querySelector('.ok img.silk'));
  } catch (e) {
    check('editor tool checks (cursors, icons) ran to the end', false, String(e.stack ?? e).slice(0, 400));
  }
  return out;
});
await etShot('about_icons');
// review sheet of every cursor, drawn large and at real size on the period grey
await page.evaluate(() => {
  const o = window.__octabrix;
  document.querySelector('.dialog')?.remove();
  const sheet = document.createElement('div');
  sheet.id = 'cursor-sheet';
  Object.assign(sheet.style, { position: 'fixed', inset: '30px 10px 30px 10px', background: '#c0c0c0', zIndex: 99, display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px', alignContent: 'flex-start', font: '12px "Comic Sans MS", "Comic Neue", cursive' });
  for (const k of o.cursorKeys) {
    const c = o.cursorImage(k);
    const cell = document.createElement('div');
    Object.assign(cell.style, { width: '128px', textAlign: 'center' });
    const big = document.createElement('img');
    big.src = c.url;
    Object.assign(big.style, { width: '96px', height: '96px', imageRendering: 'pixelated', background: '#7a9a6a', border: '1px solid #808080' });
    const small = document.createElement('img');
    small.src = c.url;
    small.style.background = '#5a7aa8';
    cell.append(big, document.createElement('br'), small, document.createElement('br'), document.createTextNode(`${k} (${c.x},${c.y})`));
    sheet.append(cell);
  }
  document.body.append(sheet);
});
await etShot('cursors');
await page.evaluate(() => document.getElementById('cursor-sheet')?.remove());
await page.click('#menubar .menu-title:text-is("File")');
await etShot('menu_icons_file');
await page.click('#menubar .menu-title:text-is("File")');

// ---- wave 4 fixes: every brick of a vehicle is a tool target (also while it moves in play), and
// placing onto slopes and edges (docs/STATUS.md "Placement rules") ----------------------------
const fixDir = resolve('../review/renders/physfix');
mkdirSync(fixDir, { recursive: true });
const toolResults5 = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  try {
    o.resetLevel();
    o.setCam(0, 60, 0, 0, -89.9);
    await frames(2);
    // a car from the Placer (as the panel builds it: no turns left over from the checks above)
    document.querySelector('[data-preset="car"]').click();
    o.setTool('place');
    o.tools.resetTurn();
    const n0 = o.world.nextId;
    o.click(...o.toScreen(0, 0.4, 0));
    const ids = [];
    for (let id = n0; id < o.world.nextId; id++) ids.push(id);
    const rec = (id) => o.session.record(id);
    const seat = ids.find((id) => rec(id)?.kind === 'seat');
    const chassis = ids.find((id) => rec(id)?.type === 'brick' && !rec(id).kind);
    const wheels = ids.filter((id) => rec(id)?.type === 'wheel');
    check('car placed for the tool checks', ids.length === 6 && seat && chassis && wheels.length === 4, JSON.stringify(ids));
    // edit mode: each brick of the loose car is picked on its own (the Painter paints that one only)
    const centre = (id) => {
      const p = o.phys.brickPos(id);
      return p.pos;
    };
    o.setTool('paint');
    let solo = true;
    const soloInfo = [];
    for (const id of ids) {
      const before = ids.map((i) => rec(i).color);
      const c = centre(id);
      const r = rec(id);
      const top = r.type === 'wheel' ? c[1] : (r.y + (r.type === 'brick' ? r.sy : 1)) * 0.4;
      // the chassis where the seat does not cover it
      if (id === chassis) c[2] = r.z + 1;
      o.build.set({ color: rec(id).color === 14 ? 15 : 14 });
      o.setCam(c[0] + 0.01, 40, c[2] + 0.01, 0, -89.9);
      await frames(1);
      o.click(...o.toScreen(c[0], top, c[2]));
      const after = ids.map((i) => rec(i).color);
      const changed = ids.filter((i, k) => before[k] !== after[k]);
      if (changed.length !== 1 || changed[0] !== id) {
        solo = false;
        soloInfo.push(`${id}:${changed}`);
      }
      o.session.undo();
    }
    check('edit mode: every brick of a placed car (seat and wheels too) is picked on its own', solo, soloInfo.join(' '));

    // play: the car is a moving body, pushed off its grid place and turned
    o.play(true);
    o.freeze(true);
    await new Promise((r) => { const f = () => (o.phys.ready() ? r() : setTimeout(f, 50)); f(); });
    o.teleport(30, 0.4, 30);
    o.phys.simulate(0.5);
    o.phys.kick(chassis, [6, 0, 10]);
    o.phys.simulate(1.5);
    const body0 = o.phys.body(chassis);
    check('play: the car is a moving body off its grid place', body0 && o.session.inBody(seat) && Math.hypot(body0.pos[0] - 1, body0.pos[2] - 5) > 2, JSON.stringify(body0 && body0.pos));
    // aim at a brick where it is drawn: its record's centre carried by the body
    const at = (id, dy = 0) => {
      const r = rec(id);
      const fx = r.rot % 2 ? r.sz : r.sx;
      const fz = r.rot % 2 ? r.sx : r.sz;
      const top = (r.y + r.sy) * 0.4;
      return o.phys.carried(id, [r.x + fx / 2, r.type === 'wheel' ? (r.y + r.sy / 2) * 0.4 + dy : top + dy, r.z + fz / 2]);
    };
    const look = (id) => {
      const p = at(id);
      o.setCam(p[0] + 0.01, p[1] + 30, p[2] + 0.01, 0, -89.9);
    };
    const click = async (id, shift = false, dy = -0.01) => {
      look(id);
      await frames(2);
      o.click(...o.toScreen(...at(id, dy)), shift);
    };
    // Painter
    o.setTool('paint');
    o.build.set({ color: 5 });
    const colors0 = ids.map((i) => rec(i).color);
    await click(seat);
    const colors1 = ids.map((i) => rec(i).color);
    check('play: the Painter paints one brick of the moving car (the seat)', rec(seat).color === 5 && ids.every((i, k) => i === seat || colors1[k] === colors0[k]) && o.session.inBody(seat), JSON.stringify(colors1));
    o.session.undo();
    check('play: undo puts its colour back', rec(seat).color === colors0[ids.indexOf(seat)], `${rec(seat).color}`);
    // Surface on the chassis top (the free part, not under the seat)
    // (Flat: the seat's weld still holds; a hinge here would let the seat go as its own body)
    o.setTool('surface');
    o.build.set({ surface: 0 });
    const r0 = rec(chassis);
    const cp = o.phys.carried(chassis, [r0.x + 0.5, (r0.y + r0.sy) * 0.4 - 0.01, r0.z + 0.5]);
    o.setCam(cp[0] + 0.01, cp[1] + 30, cp[2] + 0.01, 0, -89.9);
    await frames(2);
    o.click(...o.toScreen(...cp));
    check('play: the Surface tool sets a face of a moving brick', rec(chassis).surfaces[2] === 0 && o.session.inBody(chassis) && o.phys.body(seat)?.bricks.length === 6, `${rec(chassis).surfaces}`);
    o.session.undo();
    // Configure opens the brick it was used on
    const orig = o.tools.onConfigure;
    let configured = null;
    o.tools.onConfigure = (b) => (configured = b.id);
    o.setTool('configure');
    await click(seat);
    o.tools.onConfigure = orig;
    check('play: Configure acts on the moving seat', configured === seat, `${configured}`);
    // Lock, then Anchor: an anchored brick holds its body still; loose again it moves on
    o.setTool('lock');
    o.build.set({ lockMode: 'lock' });
    await click(wheels[0]);
    const lockedOk = rec(wheels[0]).locked === true;
    o.session.enforceLocks = false;
    await click(wheels[0]);
    o.session.enforceLocks = true;
    check('play: Lock toggles one brick of the moving car', lockedOk && rec(wheels[0]).locked === false);
    o.build.set({ lockMode: 'anchor' });
    await click(seat);
    const frozen = o.phys.body(seat)?.frozen;
    await click(seat);
    const thawed = o.phys.body(seat) && !o.phys.body(seat).frozen;
    check('play: Anchor holds the moving car still, Loose lets it go again', frozen === true && thawed && rec(seat).anchored === false, JSON.stringify({ frozen, thawed }));
    // Stretcher (Pull Surface) on the chassis's free back face (-Z), in the body's frame
    o.setTool('stretch');
    o.build.set({ stretchMode: 'pull' });
    const r1 = rec(chassis);
    const ym = (r1.y + r1.sy / 2) * 0.4;
    const side0 = o.phys.carried(chassis, [r1.x + r1.sx / 2, ym, r1.z]);
    const side1 = o.phys.carried(chassis, [r1.x + r1.sx / 2, ym, r1.z - 2]);
    const away = o.phys.carried(chassis, [r1.x + r1.sx / 2, ym, r1.z - 12]);
    const cam = [away[0], away[1] + 6, away[2]];
    const d = side0.map((v, k) => v - cam[k]);
    o.setCam(...cam, (Math.atan2(-d[0], -d[2]) * 180) / Math.PI, (Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI);
    await frames(2);
    const sz0 = rec(chassis).sz;
    o.drag(...o.toScreen(...side0), ...o.toScreen(...side1));
    const sz1 = rec(chassis).sz;
    check('play: the Stretcher stretches a brick of the moving car in its own frame', sz1 > sz0 && o.session.inBody(chassis), `${sz0} -> ${sz1}`);
    if (sz1 !== sz0) o.session.undo();
    // Copier: Shift copies the whole connected car
    o.setTool('copy');
    look(seat);
    await frames(2);
    o.hover(...o.toScreen(...at(seat, -0.01)));
    const copyHit = { hit: o.tools.lastHit?.brick?.id, body: o.tools.lastBody?.bricks.size ?? null, bodyOf: o.phys.body(seat)?.bricks };
    await click(seat, true);
    check('play: Shift+Copier on a moving brick copies its connected group (the car)', o.tools.stamp?.bricks.length === 6, `${o.tools.stamp?.bricks.length} ${JSON.stringify(copyHit)}`);
    o.tools.panelChanged();
    // Mover: drag the seat off the car onto the ground: it goes into the grid there
    o.setTool('move');
    o.build.set({ moveMode: 'drag' });
    look(seat);
    await frames(2);
    const sp = at(seat);
    o.drag(...o.toScreen(...sp), ...o.toScreen(sp[0] + 8, 0.4, sp[2]));
    const moved = o.world.bricks.get(seat);
    check('play: the Mover picks the seat off the moving car and puts it down in the grid', !!moved && !o.session.inBody(seat) && Math.abs(moved.x + 1 - sp[0] - 8) < 3, JSON.stringify(moved && [moved.x, moved.y, moved.z]));
    // Deleter: a wheel goes; undo brings it back
    o.setTool('delete');
    await click(wheels[1], false, 0.5);
    const gone = !rec(wheels[1]);
    o.session.undo();
    check('play: the Deleter removes one wheel of the moving car; undo brings it back', gone && !!rec(wheels[1]), `${gone}`);
    o.freeze(false);
    o.play(false);
    await frames(3);
    check('leaving play puts the car back as it was', ids.every((i) => o.world.bricks.has(i) && o.world.bricks.get(i).color === colors0[ids.indexOf(i)]), '');

    // ---- placement onto slopes and edges
    o.resetLevel();
    const P = (d) => o.session.place([{ type: 'brick', rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...d }])[0];
    P({ type: 'slope', x: 0, y: 1, z: 0, sx: 2, sy: 3, sz: 2 });
    const placeAt = async (preset, wx, wy, wz, cam, setup) => {
      document.querySelector('[data-preset="' + preset + '"]').click();
      o.setTool('place');
      o.tools.resetTurn();
      setup?.();
      o.setCam(...cam);
      await frames(2);
      const n1 = o.world.nextId;
      o.click(...o.toScreen(wx, wy, wz));
      return n1 < o.world.nextId ? o.world.bricks.get(n1) : null;
    };
    o.build.set({ sx: 2, sy: 3, sz: 2 });
    const s1 = await placeAt('slope', 1, 0.4 + 0.75, 1.5, [1, 6, 8, 0, -35]);
    check('slope on a slope\'s sloped face: it sits on the strip, front edge flush with the strip\'s', s1 && s1.type === 'slope' && s1.y === 4 && s1.z === -1, JSON.stringify(s1 && [s1.x, s1.y, s1.z]));
    const s2 = await placeAt('slope', 1, 0.4 + 1.2 + 0.75, 0.5, [1, 8, 7, 0, -40]);
    check('and the next one on that one: a staircase of slopes', s2 && s2.y === 7 && s2.z === -2, JSON.stringify(s2 && [s2.x, s2.y, s2.z]));
    P({ x: 10, y: 1, z: 0, sx: 2, sy: 3, sz: 4 });
    const e1 = await placeAt('brick', 11, 1.6 - 0.08, 4.001, [11, 6, 9, 0, -30], () => o.build.set({ type: 'brick', sx: 2, sy: 3, sz: 2 }));
    check('aiming just under a top edge from above places on the top (overhang allowed)', e1 && e1.y === 4 && e1.z >= 2, JSON.stringify(e1 && [e1.x, e1.y, e1.z]));
    P({ x: 20, y: 1, z: 0, sx: 2, sy: 3, sz: 2 });
    P({ x: 22, y: 1, z: -4, sx: 1, sy: 12, sz: 10 });
    const w1 = await placeAt('brick', 21.5, 1.6, 1, [21, 10, 6, 0, -60], () => o.build.set({ type: 'brick', sx: 4, sy: 3, sz: 2 }));
    check('a brick that would run into a wall slides along the face to where it fits (on its target)', w1 && w1.y === 4 && w1.x + 4 <= 22 && w1.x + 4 > 20, JSON.stringify(w1 && [w1.x, w1.y, w1.z]));
    P({ type: 'slope', x: 30, y: 1, z: 0, sx: 2, sy: 3, sz: 1 });
    const b1 = await placeAt('brick', 31, 1.0, 0.6, [31, 6, 6, 0, -35], () => o.build.set({ type: 'brick', sx: 2, sy: 3, sz: 2 }));
    check('a slope one stud deep: the part goes behind it, at its foot', b1 && b1.y === 1 && b1.z === -2, JSON.stringify(b1 && [b1.x, b1.y, b1.z]));
    // the Mover drops a brick onto a slope the same way
    const loose = P({ x: 40, y: 1, z: 10, sx: 2, sy: 3, sz: 2, color: 9 });
    P({ type: 'slope', x: 40, y: 1, z: 0, sx: 2, sy: 3, sz: 2 });
    o.setTool('move');
    o.build.set({ moveMode: 'drag' });
    o.setCam(41, 8, 10, 0, -40);
    await frames(2);
    o.drag(...o.toScreen(41, 1.6, 11), ...o.toScreen(41, 0.4 + 0.75, 1.5));
    const lm = o.world.bricks.get(loose.id);
    check('the Mover drops a brick on a slope\'s sloped face onto the strip, flush', lm && lm.y === 4 && lm.z === -1, JSON.stringify(lm && [lm.x, lm.y, lm.z]));
    o.setCam(-4, 9, 9, -25, -30);
    o.setTool('place');
    document.querySelector('[data-preset="slope"]').click();
    o.build.set({ sx: 2, sy: 3, sz: 2 });
    o.hover(...o.toScreen(1, 4.4, 0.0));
    await frames(3);
  } catch (e) {
    check('wave 4 tool checks ran', false, e.message + ' ' + e.stack);
  }
  return out;
});
await page.screenshot({ path: `${fixDir}/slope-on-slope.png` });
results.push(...toolResults, ...toolResults2, ...toolResults3, ...toolResults4, ...toolResults5);
const silk404 = missing.filter((m) => m.includes('/icons/'));
results.push({ name: 'no 404s for Silk icons', ok: silk404.length === 0, info: silk404.join(' ') });

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? '  (' + r.info + ')' : ''}`);
}
await browser.close();
await server.close();
if (errors.length) console.log('--- console errors ---\n' + [...new Set(errors)].join('\n'));
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
