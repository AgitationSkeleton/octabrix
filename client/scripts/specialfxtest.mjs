// Headless test of the special bricks' sounds and effects (play/specialFx.ts) and of the anchoring
// defaults for special bricks, driven through window.__octabrix (no desktop input). Checks the sound
// request log (o.fx.soundLog()), the lava sizzle loop, the ambient water / lava loops, the teleport
// flash and particles with their per-teleporter switches, and that special presets place anchored.
//
//   npx vite build --outDir dist-sfx && OCTABRIX_DIST=dist-sfx node scripts/specialfxtest.mjs [outDir]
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
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const idle = () => page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 60000 });

await page.goto(`${base}?cam=0,60,0,0,-89&fresh=1`);
await idle();

// ---- anchoring defaults: Placer, Copier, Configure ----
const anchorResults = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  try {
    o.resetLevel();
    o.setCam(0, 60, 0, 0, -89.9);
    await frames(2);
    const newest = (maxId) => [...o.world.bricks.values()].filter((b) => b.id > maxId);
    const placeAt = (preset, x, y) => {
      document.querySelector(`[data-preset="${preset}"]`)?.click();
      o.setTool('place');
      const maxId = Math.max(0, ...o.world.bricks.keys());
      o.click(x, y);
      return newest(maxId);
    };
    const kinds = ['spawn', 'lava', 'water', 'seat', 'pickup', 'teleporter', 'jumppad', 'healpad'];
    const pts = [[200, 120], [500, 120], [780, 120], [1080, 120], [200, 290], [500, 290], [780, 290], [1080, 290]];
    const placed = {};
    kinds.forEach((k, i) => (placed[k] = placeAt(k, ...pts[i])));
    for (const k of kinds) {
      const b = placed[k][0];
      check(`Placer: ${k} places anchored`, b && b.kind === k && b.anchored !== false, b ? `anchored=${b.anchored}` : 'nothing placed');
    }
    const car = placeAt('car', 200, 450);
    check('Placer: the car template stays loose', car.length === 6 && car.every((b) => b.anchored === false));

    // Copier: a loose lava brick copies as anchored
    const lava = placed.lava[0];
    o.session.update(lava.id, (d) => { d.anchored = false; });
    check('setup: lava made loose', o.world.bricks.get(lava.id).anchored === false);
    o.setTool('copy');
    o.click(...pts[1]);
    let maxId = Math.max(0, ...o.world.bricks.keys());
    o.click(500, 450);
    let fresh = newest(maxId);
    check('Copier: a loose lava brick is stamped anchored', fresh.length === 1 && fresh[0].kind === 'lava' && fresh[0].anchored !== false, fresh.map((b) => `${b.kind}:${b.anchored}`).join());
    // Copier, Shift = connected group: a loose car keeps every brick loose (its seat included)
    o.setTool('copy');
    o.click(200, 450, true);
    maxId = Math.max(0, ...o.world.bricks.keys());
    o.click(780, 450);
    fresh = newest(maxId);
    check('Copier: a copied loose car stays loose, seat included', fresh.length === 6 && fresh.every((b) => b.anchored === false), fresh.map((b) => `${b.kind ?? b.type}:${b.anchored}`).join());

    // Configure: turning a loose plain brick into water anchors it; Loose shows unticked
    o.build.set({ type: 'brick', sx: 2, sy: 3, sz: 2, color: 4, opacity: 1 });
    const plain = placeAt('brick', 1080, 450)[0];
    o.session.update(plain.id, (d) => { d.anchored = false; });
    o.setTool('configure');
    o.click(1080, 450);
    let dlg = document.querySelector('.config-dialog');
    const kindSel = dlg?.querySelector('[data-field="kind"]');
    kindSel.value = 'water';
    kindSel.dispatchEvent(new Event('change'));
    const looseBox = dlg.querySelector('[data-field="loose"]');
    check('Configure: picking Water unticks Loose', looseBox.checked === false);
    dlg.querySelector('[data-action="ok"]').click();
    let pb = o.world.bricks.get(plain.id);
    check('Configure: the loose brick turned into water is anchored', pb.kind === 'water' && pb.anchored !== false, `anchored=${pb.anchored}`);
    // ...but a seat on a loose brick keeps it loose (it belongs to a loose build)
    o.session.update(plain.id, (d) => { delete d.kind; delete d.props; delete d.solid; d.anchored = false; });
    o.click(1080, 450);
    dlg = document.querySelector('.config-dialog');
    const ks = dlg.querySelector('[data-field="kind"]');
    ks.value = 'seat';
    ks.dispatchEvent(new Event('change'));
    dlg.querySelector('[data-action="ok"]').click();
    pb = o.world.bricks.get(plain.id);
    check('Configure: a seat on a loose brick stays loose', pb.kind === 'seat' && pb.anchored === false, `anchored=${pb.anchored}`);

    // Configure shows the teleporter's flash / particles switches, on by default
    o.click(...pts[5]);
    dlg = document.querySelector('.config-dialog');
    const fl = dlg?.querySelector('[data-prop="flash"]');
    const pa = dlg?.querySelector('[data-prop="particles"]');
    check('Configure: teleporter has Flash and Particles, both on', fl?.checked === true && pa?.checked === true);
    fl.checked = false;
    fl.dispatchEvent(new Event('change'));
    dlg.querySelector('[data-action="ok"]').click();
    const tp = o.world.bricks.get(placed.teleporter[0].id);
    check('Configure: switching the flash off is saved', tp.props.flash === false && tp.props.particles === true, JSON.stringify(tp.props));
    // Configure shows lava's Instant kill switch, off by default
    o.click(...pts[1]);
    dlg = document.querySelector('.config-dialog');
    const ik = dlg?.querySelector('[data-prop="instakill"]');
    check('Configure: lava has Instant kill, off by default', ik && ik.checked === false && o.world.bricks.get(lava.id).props.instakill === false);
    ik.checked = true;
    ik.dispatchEvent(new Event('change'));
    dlg.querySelector('[data-action="ok"]').click();
    check('Configure: switching Instant kill on is saved', o.world.bricks.get(lava.id).props.instakill === true);
    const rt = await o.roundTrip();
    check('round trip keeps the teleporter switches', rt.binaryOk && rt.jsonOk);
  } catch (e) {
    check('anchoring checks ran to the end', false, String(e.stack ?? e).slice(0, 300));
  }
  return out;
});

// ---- play mode: sounds, lava sizzle, ambient loops, teleport effect ----
const playResults = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  const log = () => o.fx.soundLog().filter((s) => !s.dropped);
  const asked = (name) => log().filter((s) => s.name === name && !s.stop);
  const stopped = (name) => log().some((s) => s.name === name && s.stop);
  const fx = () => o.specialFxState();
  try {
    o.resetLevel();
    const S = (top) => [0, 0, top, 2, 0, 0];
    const put = (d) => o.placeBrick({ rot: 0, opacity: 1, locked: false, surfaces: S(0), color: 6, ...d });
    const tp = (x, z, props) => put({ type: 'plate', x, y: 1, z, sx: 4, sy: 1, sz: 4, kind: 'teleporter', props: { show: false, ...props }, solid: false, opacity: 0.6 });
    const sp = put({ type: 'brick', x: 40, y: 1, z: 40, sx: 6, sy: 3, sz: 6, kind: 'spawn', props: { team: 'neutral', destructible: false }, surfaces: [3, 3, 0, 3, 3, 3] });
    const jp = put({ type: 'plate', x: -50, y: 1, z: 48, sx: 4, sy: 1, sz: 4, kind: 'jumppad', props: { force: 110 } });
    const hp = put({ type: 'plate', x: -40, y: 1, z: 48, sx: 4, sy: 1, sz: 4, kind: 'healpad', props: { heal: 50, cooldown: 1 } });
    const ta = tp(-30, 48, { role: 'entrance', channel: 7 });
    const tb = tp(30, 48, { role: 'exit', channel: 7 });
    const tc = tp(-30, 20, { role: 'entrance', channel: 8, flash: false, particles: true });
    const td = tp(30, 20, { role: 'exit', channel: 8, flash: true, particles: false });
    const lv = put({ type: 'brick', x: -20, y: 1, z: 48, sx: 4, sy: 3, sz: 4, kind: 'lava', props: { damage: 20, undulo: 0.5, glow: 1 } });
    const lk = put({ type: 'brick', x: -20, y: 1, z: 30, sx: 4, sy: 3, sz: 4, kind: 'lava', props: { damage: 20, undulo: 0.5, glow: 1, instakill: true } });
    const pu = put({ type: 'plate', x: -10, y: 1, z: 48, sx: 2, sy: 1, sz: 2, kind: 'pickup', props: { item: 'tool-sword', respawn: 1 } });
    const wa = put({ type: 'brick', x: 0, y: 1, z: 44, sx: 8, sy: 15, sz: 8, kind: 'water', props: { undulo: 0.35, swim: 0.55 }, solid: false, opacity: 0.5 });
    // a second water brick touching the first: the same body
    put({ type: 'brick', x: 8, y: 1, z: 44, sx: 4, sy: 3, sz: 8, kind: 'water', props: {}, solid: false, opacity: 0.5 });
    const se = put({ type: 'brick', x: 12, y: 1, z: 56, sx: 2, sy: 2, sz: 2, kind: 'seat', props: { mode: 'car', dir: 1 } });
    // four separate small ponds round (42, -32), for the loop cap
    for (const [x, z] of [[30, -42], [50, -42], [30, -24], [50, -24]]) put({ type: 'brick', x, y: 1, z, sx: 4, sy: 3, sz: 4, kind: 'water', props: {}, solid: false, opacity: 0.5 });
    check('special fx bricks placed', [sp, jp, hp, ta, tb, tc, td, lv, lk, pu, wa, se].every(Boolean));

    o.fx.clearSoundLog();
    o.play(true);
    o.freeze(true);
    check('spawning on a spawn brick plays the spawn sound', asked('special/spawn').length >= 1);
    o.clearProtect();

    // jump pad
    o.teleport(-48, 0.8, 50);
    o.advance(0.25);
    check('jump pad: boing', asked('special/jumppad').length === 1);

    // health pad: chime when it heals, click when it is ready again
    o.setHealth(40);
    o.teleport(-38, 0.8, 50);
    o.advance(0.05);
    check('health pad: heal chime', asked('special/heal').length === 1 && o.life().health > 80);
    o.teleport(-38, 0.4, 58);
    o.advance(1.2);
    check('health pad: ready click after the cooldown', asked('special/heal_ready').length === 1);

    // teleporter with flash and particles on (the defaults)
    const t0 = fx().teleport.emitted;
    o.teleport(-28, 0.4, 50);
    o.advance(0.05);
    let st = o.playState();
    check('teleporter still moves the player', Math.abs(st.pos[0] - 32) < 0.5, st.pos.map((v) => v.toFixed(1)).join());
    check('teleporter: a whoosh at both ends', asked('special/teleport').length === 2, `${asked('special/teleport').length} whooshes`);
    const tw = asked('special/teleport');
    check('teleporter: the entrance whoosh is positional (quieter than the exit one)', tw[0].volume < tw[1].volume + 1e-9, tw.map((s) => s.volume.toFixed(3)).join(' / '));
    let t1 = fx().teleport.emitted;
    check('teleporter: a flash at both ends', t1.flashes - t0.flashes === 2, `${t1.flashes - t0.flashes}`);
    check('teleporter: a particle burst at both ends', t1.particles - t0.particles === 44, `${t1.particles - t0.particles}`);
    await frames(2);
    let ts = fx().teleport;
    check('teleport effect is drawn (live flashes and particles)', ts.liveFlashes === 2 && ts.liveParticles > 0, JSON.stringify(ts));
    // the frame step is capped at 0.1 s, so count frames rather than wall time on a slow headless GPU
    for (let i = 0; i < 200 && (fx().teleport.liveFlashes || fx().teleport.liveParticles); i++) await frames(1);
    ts = fx().teleport;
    check('teleport effect is short-lived (gone within a second of frames)', ts.liveFlashes === 0 && ts.liveParticles === 0, JSON.stringify(ts));

    // teleporter pair with the switches: entrance no flash, exit no particles
    o.teleport(0, 0.4, 20); // step off the exit pad first (teleporters re-arm off a pad)
    o.advance(0.05);
    const t2 = fx().teleport.emitted;
    o.teleport(-28, 0.4, 22);
    o.advance(0.05);
    const t3 = fx().teleport.emitted;
    check('teleporter switches: flash only where on (exit)', t3.flashes - t2.flashes === 1, `${t3.flashes - t2.flashes}`);
    check('teleporter switches: particles only where on (entrance)', t3.particles - t2.particles === 22, `${t3.particles - t2.particles}`);
    await frames(2);
    o.advance(0.3);

    // lava: sizzle loop while touching, stops when contact ends
    o.setHealth(100);
    o.teleport(-18, 1.6, 50);
    o.advance(0.1);
    await frames(2);
    check('lava contact: sizzle loop starts', fx().lavaBurn && log().some((s) => s.name === 'special/lava_burn' && s.loop));
    check('lava contact: still damages', o.life().health < 99, `health=${o.life().health.toFixed(1)}`);
    o.advance(0.2);
    await frames(2);
    check('lava contact: sizzle keeps going while touching', fx().lavaBurn && asked('special/lava_burn').length === 1);
    o.teleport(-18, 0.4, 58);
    o.advance(0.05);
    await frames(2);
    check('lava contact: sizzle stops when contact ends', !fx().lavaBurn && stopped('special/lava_burn'));

    // lava damage per second (instant kill off, the default) vs instant kill
    check('lava: instant kill is off unless set', !o.world.bricks.get(lv.id).props.instakill && o.world.bricks.get(lk.id).props.instakill === true);
    o.setHealth(100);
    o.teleport(-18, 1.6, 50);
    o.advance(0.5);
    let life = o.life();
    check('lava, instant kill off: damage per second (20/s for 0.5 s)', life.dead <= 0 && life.health > 85 && life.health < 95, `health=${life.health.toFixed(1)}`);
    o.teleport(-18, 0.4, 58);
    o.advance(0.05);
    o.setHealth(100);
    o.teleport(-18, 1.6, 32);
    o.advance(0.02);
    life = o.life();
    check('lava, instant kill on: dies at once (normal death)', life.dead > 0 && life.health <= 0, `health=${life.health} dead=${life.dead.toFixed(2)}`);
    check('lava, instant kill on: death sound', asked('player/death').length >= 1);
    o.advance(3.2); // ragdoll, then respawn with spawn protection
    life = o.life();
    check('lava, instant kill: respawns', life.dead <= 0 && life.health === 100, JSON.stringify(life));
    if (life.protect > 0) {
      o.teleport(-18, 1.6, 32);
      o.advance(0.02);
      check('lava, instant kill: spawn protection still protects', o.life().dead <= 0 && o.life().health === 100, JSON.stringify(o.life()));
    } else check('lava, instant kill: spawn protection still protects', false, 'no spawn protection after respawn');
    o.teleport(-18, 0.4, 24);
    o.advance(0.05);
    o.clearProtect();
    o.settings.setLevel({ damageMode: 'none' });
    o.teleport(-18, 1.6, 32);
    o.advance(0.1);
    check('lava, instant kill: invincible damage mode still protects', o.life().dead <= 0 && o.life().health === 100, JSON.stringify(o.life()));
    o.settings.setLevel({ damageMode: 'normal' });
    o.teleport(-18, 0.4, 24);
    o.advance(0.05);
    o.setHealth(100);

    // item pickup: taken, then back again
    o.teleport(-9, 0.8, 49);
    o.advance(0.05);
    check('pickup: take sound', asked('special/pickup').length === 1 && o.playState().slot === 'w:tool-sword');
    o.teleport(-9, 0.4, 58);
    o.advance(1.2);
    check('pickup: comes-back sound', asked('special/pickup_return').length === 1);

    // vehicle seat: sit down and get up
    o.teleport(13, 1.2, 57);
    o.advance(0.05);
    check('seat: sit-down sound', o.specialState().seated === se.id && asked('special/sit').length === 1);
    o.setInput({ jump: true });
    o.advance(0.05);
    o.setInput({ jump: false });
    o.advance(0.3);
    check('seat: get-up sound', o.specialState().seated === null && asked('special/stand').length === 1);

    // ambient loops
    o.teleport(-60, 0.4, -60);
    o.advance(0.05);
    o.specialFxTick();
    let a = fx().ambient;
    check('ambient: silent far from water and lava', a.length === 0, JSON.stringify(a));
    check('ambient: water and lava are grouped into bodies', fx().bodies.filter((b) => b.kind === 'water').length === 5 && fx().bodies.filter((b) => b.kind === 'lava').length === 2, JSON.stringify(fx().bodies));
    o.teleport(4, 0.4, 34);
    o.advance(0.05);
    o.specialFxTick();
    a = fx().ambient;
    const w = a.find((s) => s.kind === 'water');
    const l = a.find((s) => s.kind === 'lava');
    check('ambient: water loop near water', !!w && w.dist < 15 && log().some((s) => s.name === 'ambient/water' && s.loop), JSON.stringify(a));
    check('ambient: lava loop near lava', !!l && l.dist < 40, JSON.stringify(a));
    check('ambient: louder close by', !!w && !!l && w.vol > l.vol, `water ${w?.vol.toFixed(2)} (${w?.dist.toFixed(1)}) lava ${l?.vol.toFixed(2)} (${l?.dist.toFixed(1)})`);
    const wPos = w?.pos;
    o.teleport(10, 0.4, 34);
    o.advance(0.05);
    o.specialFxTick();
    const w2 = fx().ambient.find((s) => s.kind === 'water');
    check('ambient: the loop follows the nearest point of the body', !!w2 && w2.key === w.key && w2.pos[0] !== wPos[0], `${wPos} -> ${w2?.pos}`);
    o.teleport(42, 0.4, -31);
    o.advance(0.05);
    o.specialFxTick();
    a = fx().ambient;
    check('ambient: at most two water loops among four ponds', a.filter((s) => s.kind === 'water').length === 2, JSON.stringify(a.map((s) => s.key)));
    o.teleport(-60, 0.4, -60);
    o.advance(0.05);
    o.specialFxTick();
    check('ambient: loops stop when walking away', fx().ambient.length === 0 && stopped('ambient/water'));
    o.teleport(4, 0.4, 34);
    o.advance(0.05);
    o.specialFxTick();
    await frames(20); // and the throttled update runs by itself
    check('ambient: loops back near water', fx().ambient.length >= 1);

    // a teleport just before leaving play: everything clears
    o.teleport(-28, 0.4, 44);
    o.advance(0.05);
    o.teleport(-28, 0.4, 50);
    o.advance(0.05);
    o.teleport(-18, 1.6, 50);
    o.advance(0.1);
    await frames(2);
    check('setup: loops and effect running before leaving play', fx().lavaBurn && fx().ambient.length > 0 && fx().teleport.liveFlashes > 0);
    const nStops = log().filter((s) => s.stop).length;
    o.play(false);
    await frames(3);
    const f = fx();
    check('leaving play stops the lava sizzle and the ambient loops', !f.lavaBurn && f.ambient.length === 0 && log().filter((s) => s.stop).length >= nStops + 2, JSON.stringify(f.ambient));
    check('leaving play clears the teleport flashes and particles', f.teleport.liveFlashes === 0 && f.teleport.liveParticles === 0 && f.teleport.visible === 0, JSON.stringify(f.teleport));
    await frames(20);
    check('no ambient loops in the editor', fx().ambient.length === 0);
  } catch (e) {
    check('play checks ran to the end', false, String(e.stack ?? e).slice(0, 300));
  }
  return out;
});

// a look at the teleport effect, for review
await page.evaluate(async () => {
  const o = window.__octabrix;
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  o.play(true);
  o.freeze(true);
  // let the follow camera settle beside the entrance, then step on it with the camera held there
  o.teleport(-24, 0.4, 42);
  o.setPlayCam(Math.PI * 0.85, -0.35);
  o.freeze(false);
  await frames(20);
  o.freeze(true);
  o.teleport(-28, 0.4, 50);
  o.advance(0.02);
  await frames(3);
});
await page.screenshot({ path: `${outDir}/specialfx_teleport.png` });
await page.evaluate(() => window.__octabrix.play(false));


await page.exposeFunction('__physfixShot', () => page.screenshot({ path: `${resolve('../review/renders/physfix')}/climb-out-of-water.png` }));
// ---- wave 4 fixes: liquids take no weapon marks, harmless lava is silent, climbing out of water ----
const fixDir = resolve('../review/renders/physfix');
mkdirSync(fixDir, { recursive: true });
const fixResults = await page.evaluate(async () => {
  const o = window.__octabrix;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const frames = (n) => new Promise((r) => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });
  const log = () => o.fx.soundLog().filter((s) => !s.dropped);
  const fx = () => o.specialFxState();
  try {
    o.resetLevel();
    const put = (d) => o.placeBrick({ rot: 0, opacity: 1, locked: false, surfaces: [0, 0, 1, 2, 0, 0], color: 6, ...d });
    const L = (x, props) => put({ type: 'brick', x, y: 1, z: 0, sx: 4, sy: 3, sz: 4, kind: 'lava', props: { undulo: 0, glow: 1, ...props }, surfaces: [0, 0, 0, 0, 0, 0] });
    const harmless = L(-40, { damage: 0, instakill: false });
    const hurts = L(-30, { damage: 5, instakill: false });
    // weapon mark walls: lava, water and a plain brick
    const lavaWall = put({ type: 'brick', x: 0, y: 1, z: -37, sx: 12, sy: 15, sz: 1, kind: 'lava', props: { damage: 0, undulo: 0 }, surfaces: [0, 0, 0, 0, 0, 0] });
    const waterWall = put({ type: 'brick', x: 20, y: 1, z: -37, sx: 12, sy: 15, sz: 1, kind: 'water', props: { undulo: 0 }, solid: false, opacity: 0.5, surfaces: [0, 0, 0, 0, 0, 0] });
    const plain = put({ type: 'brick', x: 40, y: 1, z: -37, sx: 12, sy: 15, sz: 1, color: 1 });
    // deep water with a bank one brick above its surface, and one two bricks above
    for (const [z, sy] of [[30, 21], [50, 24]]) {
      put({ type: 'brick', x: 0, y: 1, z, sx: 16, sy: 18, sz: 8, kind: 'water', props: { undulo: 0, swim: 0.55 }, solid: false, opacity: 0.5, color: 23, surfaces: [0, 0, 0, 0, 0, 0] });
      put({ type: 'brick', x: 16, y: 1, z, sx: 8, sy, sz: 8, color: 2 });
    }
    check('wave 4 special brick setup placed', [harmless, hurts, lavaWall, waterWall, plain].every(Boolean));
    o.play(true);
    o.freeze(true);
    o.advance(3.5); // past spawn protection
    o.clearProtect();

    // harmless lava: no touch sizzle; harmful lava sizzles
    o.fx.clearSoundLog();
    o.setHealth(100);
    o.teleport(-38, 1.6, 2);
    o.advance(0.3);
    await frames(2);
    const quiet = !fx().lavaBurn && !log().some((s) => s.name === 'special/lava_burn' && !s.stop);
    check('lava with 0 damage and no instant kill: no touch sizzle', quiet && o.life().health >= 99.9, `burn=${fx().lavaBurn} health=${o.life().health.toFixed(1)}`);
    o.teleport(-28, 1.6, 2);
    o.advance(0.2);
    await frames(2);
    check('harmful lava still sizzles on touch', fx().lavaBurn && log().some((s) => s.name === 'special/lava_burn' && s.loop), `burn=${fx().lavaBurn}`);
    o.teleport(-28, 0.4, 12);
    o.advance(0.1);
    await frames(2);

    // weapon marks: never on liquids (any mark: the burn marks are the weapon marks there are)
    const n0 = { lava: o.fx.testMark(lavaWall.id, [0, 0, -1], [2, 2, -37.01], [4, 3, -37.01]), water: o.fx.testMark(waterWall.id, [0, 0, -1], [22, 2, -37.01], [24, 3, -37.01]), plain: o.fx.testMark(plain.id, [0, 0, -1], [42, 2, -37.01], [44, 3, -37.01]) };
    check('burn marks are refused on lava and water, taken by a plain brick', !n0.lava && !n0.water && n0.plain, JSON.stringify(n0));
    const swing = (x) => {
      o.selectSlot('w:tool-beam-saber');
      o.setPlayCam(Math.PI, -0.25, 12);
      o.teleport(x, 0.4, -39.3, 0);
      o.advance(0.3);
      o.setInput({ attack: true, right: true, forward: true });
      for (let i = 0; i < 70; i++) (o.teleport(x, 0.4, -39.3, 0), o.advance(1 / 60));
      o.setInput({ attack: false, right: false, forward: false });
      o.advance(0.05);
      return o.fx.marks.owners();
    };
    const ownersLava = swing(6);
    const ownersWater = swing(26);
    const ownersPlain = swing(46);
    check('a saber swung into lava and water leaves no marks on them', !ownersLava.includes(lavaWall.id) && !ownersWater.includes(waterWall.id), JSON.stringify({ ownersLava, ownersWater }));
    check('the same swing into a plain brick still burns it', ownersPlain.includes(plain.id), JSON.stringify(ownersPlain));
    o.selectSlot('none');

    // climbing out of water: hold jump at the surface next to a bank a brick above the water
    const climb = async (z, shotAt) => {
      o.setPlayCam(-Math.PI / 2, -0.2, 12); // forward = +X, toward the bank
      o.teleport(14.2, 5.2, z, Math.PI / 2);
      o.advance(0.4);
      o.setInput({ jump: true });
      let top = -Infinity;
      for (let i = 0; i < 14; i++) {
        o.advance(0.05);
        top = Math.max(top, o.playState().pos[1]);
        if (shotAt && i === 5) {
          o.setCam(8, 12, z - 16, 200, -18);
          await frames(4);
          await shotAt();
        }
      }
      o.setInput({ jump: false });
      o.advance(0.6);
      return { pos: o.playState().pos.map((v) => +v.toFixed(2)), top: +top.toFixed(2) };
    };
    const low = await climb(34, window.__physfixShot);
    check('holding jump at the surface climbs out onto a bank one brick above the water', low.pos[0] > 15 && Math.abs(low.pos[1] - 8.8) < 0.05, JSON.stringify(low));
    const high = await climb(54);
    check('a bank two bricks above the water is too high to climb out onto', high.pos[1] < 8, JSON.stringify(high));
    o.freeze(false);
    o.play(false);
  } catch (e) {
    check('wave 4 special brick checks ran', false, String(e.stack ?? e).slice(0, 400));
  }
  return out;
});
const results = [...anchorResults, ...playResults, ...fixResults];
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
