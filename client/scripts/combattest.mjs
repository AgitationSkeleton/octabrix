// Headless test of combat feel and sound, through the window.__octabrix hooks (no desktop input):
// a beam saber swung at a wall leaves burn marks that go away with the brick, a sword hitting a
// wall makes the figure stumble, and the game asks for the right sounds (the sound player logs
// every request). Saves review renders of burn streaks and impacts.
//
//   npx vite build --outDir dist-fx && OCTABRIX_DIST=dist-fx node scripts/combattest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/combat');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5401);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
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

await page.goto(`${base}?cam=40,20,-40,0,-89&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const out = [];
const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
const ev = (fn, arg) => page.evaluate(fn, arg);

// ---- set up: a wall in front of the player on open grass ---------------------------------
const setup = await ev(() => {
  const o = window.__octabrix;
  const gy = Math.round(o.world.groundHeight(36, -44, 48, -30) / 0.4);
  const wall = o.session.place([{ type: 'brick', x: 36, y: gy, z: -37, sx: 12, sy: 15, sz: 1, rot: 0, color: 1, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  o.play(true);
  o.freeze(true);
  o.advance(3.5); // let spawn protection (the rainbow glow) run out
  return { gy, wallId: wall?.[0]?.id ?? null };
});
check('wall placed', setup.wallId !== null, JSON.stringify(setup));
const gyW = setup.gy * 0.4;

async function stand(tool, z = -39.3) {
  await ev(
    ({ tool, gyW, z }) => {
      const o = window.__octabrix;
      o.setInput({ forward: false, back: false, left: false, right: false, attack: false, jump: false, alt: false, duck: false, walk: false });
      if (o.playState().slot !== tool) o.selectSlot(tool);
      o.setPlayCam(Math.PI, -0.25, 12); // camera looks along +Z, so a saber figure faces +Z
      o.teleport(42, gyW, z, 0);
      o.stepFrames(30);
      o.fx.clearSoundLog();
    },
    { tool, gyW, z },
  );
}
const camBehind = (dz = -8, dy = 5, side = 3.5) =>
  ev(({ gyW, dz, dy, side }) => {
    const o = window.__octabrix;
    const p = o.playState().pos;
    const cam = [p[0] + side, gyW + dy, p[2] + dz];
    const look = [p[0] - 0.5, gyW + 2.6, -37];
    const d = look.map((v, i) => v - cam[i]);
    const yaw = Math.atan2(-d[0], -d[2]);
    const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
    o.setCam(...cam, (yaw * 180) / Math.PI, (pitch * 180) / Math.PI);
    return { p, marks: o.fx.marks.count };
  }, { gyW, dz, dy, side });

// ---- 1. beam saber against the wall: marks, sparks, sizzle ----------------------------------
await stand('w:tool-beam-saber');
const blades = await ev(() => window.__octabrix.fx.blades());
check('saber blade segment computed', blades.length === 1 && blades[0].length === 2, JSON.stringify(blades[0]?.map((p) => p.map((v) => +v.toFixed(2)))));
let saber = await ev(() => {
  const o = window.__octabrix;
  const m0 = o.fx.marks.count;
  // diagonal swings into the wall (forward + strafe + attack), chained, both ways
  // the keys pick the swing direction; the figure is held in place so it doesn't walk round the wall
  const p0 = o.playState().pos;
  const hold = () => o.teleport(p0[0], p0[1], p0[2], 0);
  o.setInput({ attack: true, right: true, forward: true });
  for (let i = 0; i < 70; i++) (hold(), o.stepFrames(1));
  o.setInput({ right: false, left: true, forward: true });
  for (let i = 0; i < 50; i++) (hold(), o.stepFrames(1));
  o.setInput({ attack: false, left: false, forward: false });
  o.stepFrames(1);
  const names = o.fx.soundLog().map((s) => s.name);
  return { m0, marks: o.fx.marks.count, owners: o.fx.marks.owners(), stats: o.fx.melee.stats, sparks: o.fx.fx.emitted, names: [...new Set(names)] };
});
check('saber swing leaves burn marks', saber.marks > saber.m0 + 3, `marks ${saber.m0} -> ${saber.marks}, stats ${JSON.stringify(saber.stats)}`);
check('marks sit on the wall brick', saber.owners.includes(setup.wallId), `owners ${saber.owners}`);
check('saber sparks + glow emitted', saber.sparks.sparks > 0 && saber.sparks.glows > 0, JSON.stringify(saber.sparks));
check('saber burn sound requested', saber.names.includes('melee/saber_burn'), saber.names.join(','));
check('saber swing sound requested', saber.names.includes('weapon/saber_swing'), '');
console.log('saber view', JSON.stringify(await camBehind(-4.5, 4, 7)));
await shot('saber-burn-glow');
await ev(() => window.__octabrix.fx.ageFx(1.2));
await shot('saber-burn-cooling');
await ev(() => window.__octabrix.fx.ageFx(4));
await shot('saber-burn-scorch');
// a close-up streak laid directly (review of the strip itself)
await ev(({ id, gyW }) => {
  const o = window.__octabrix;
  o.player.root.visible = false; // the figure would stand in the way
  o.fx.testMark(id, [0, 0, -1], [39, gyW + 1.5, -37], [41.5, gyW + 3.2, -37]);
  o.fx.testMark(id, [0, 0, -1], [41.5, gyW + 3.2, -37], [44, gyW + 2.4, -37]);
  o.setCam(41.8, gyW + 2.6, -41.5, 180, -4);
}, { id: setup.wallId, gyW });
await shot('saber-streak-closeup-hot');
await ev(() => window.__octabrix.fx.ageFx(3));
await shot('saber-streak-closeup-scorch');
await ev(() => (window.__octabrix.player.root.visible = true));

// marks are cleared when the brick goes
const cleared = await ev((id) => {
  const o = window.__octabrix;
  o.session.remove([id]);
  const r = { owners: o.fx.marks.owners(), count: o.fx.marks.count };
  o.session.undo(); // put the wall back for the sword test
  return r;
}, setup.wallId);
check('marks cleared with their brick', !cleared.owners.includes(setup.wallId) && cleared.count === 0, JSON.stringify(cleared));

// ---- 2. sword against the wall: stumble ----------------------------------------------------
await stand('w:tool-sword', -39.6);
const sword = await ev(() => {
  const o = window.__octabrix;
  o.setPlayCam(Math.PI, -0.25, 12);
  const z0 = o.playState().pos[2];
  o.setInput({ attack: true });
  let hitAt = -1;
  let st = null;
  for (let i = 0; i < 90 && hitAt < 0; i++) {
    st = o.stepFrames(1);
    if (o.fx.melee.stats.stumbles > 0) hitAt = i;
  }
  o.setInput({ attack: false });
  const atHit = st;
  for (let i = 0; i < 20; i++) o.stepFrames(1);
  const after = o.playState();
  return { hitAt, atHit, z0, z1: after.pos[2], names: [...new Set(o.fx.soundLog().map((s) => s.name))], chips: o.fx.fx.emitted.chips };
});
check('sword hit on a brick causes a stumble', sword.hitAt >= 0, `frame ${sword.hitAt}`);
check('stumble: stagger pose + stun', sword.atHit?.action === 'stagger' && sword.atHit?.stun > 0, `action ${sword.atHit?.action} stun ${sword.atHit?.stun?.toFixed?.(2)}`);
check('stumble: knocked back away from the wall', sword.z1 < sword.z0 - 0.3, `z ${sword.z0.toFixed(2)} -> ${sword.z1.toFixed(2)}`);
check('sword hit sounds + chips', sword.names.includes('melee/sword_brick') && sword.chips > 0, sword.names.join(','));
// review render of the sword impact (replay to the moment of contact)
await stand('w:tool-sword', -39.6);
await ev(() => {
  const o = window.__octabrix;
  o.setInput({ attack: true });
  for (let i = 0; i < 90 && o.fx.melee.stats.stumbles < 2; i++) o.stepFrames(1);
  o.setInput({ attack: false });
  o.stepFrames(4); // into the stagger, sparks and chips flying
});
await camBehind(-3.5, 3.5, 7);
await shot('sword-stumble-impact');

// ---- 3. movement and life sounds ------------------------------------------------------------
const moves = await ev(({ gyW }) => {
  const o = window.__octabrix;
  o.selectSlot('none');
  o.teleport(54, gyW, -60, 0);
  o.stepFrames(10);
  o.fx.clearSoundLog();
  o.setPlayCam(Math.PI, -0.25, 12);
  o.setInput({ forward: true });
  for (let i = 0; i < 90; i++) o.stepFrames(1);
  o.setInput({ forward: false });
  for (let i = 0; i < 20; i++) o.stepFrames(1);
  const steps = o.fx.soundLog().filter((s) => s.name === 'player/footstep').length;
  o.setInput({ jump: true });
  o.stepFrames(2);
  o.setInput({ jump: false });
  for (let i = 0; i < 90; i++) o.stepFrames(1);
  const names = o.fx.soundLog().map((s) => s.name);
  return { steps, jump: names.includes('player/jump'), land: names.includes('player/land') };
}, { gyW });
check('footsteps on the run cycle', moves.steps >= 4 && moves.steps <= 16, `${moves.steps} in 1.5 s`);
check('jump and landing sounds', moves.jump && moves.land, JSON.stringify(moves));

const life = await ev(async () => {
  const o = window.__octabrix;
  o.fx.clearSoundLog();
  o.setInput({ forward: false });
  for (let i = 0; i < 300 && o.life().protect > 0; i++) o.stepFrames(1); // let spawn protection run out
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  o.damage(500);
  const scream = o.fx.soundLog().filter((s) => s.name === 'player/scream');
  o.advance(3.2);
  o.stepFrames(2);
  for (let i = 0; i < 400 && o.life().protect > 0; i++) o.stepFrames(1);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const names = o.fx.soundLog().map((s) => s.name);
  return { scream: scream.map((s) => +s.rate.toFixed(3)), death: names.includes('player/death'), respawn: names.includes('player/respawn'), protectEnd: names.includes('player/protect_end') };
});
check('death scream at a varied pitch (0.85-1.2)', life.scream.length === 1 && life.scream[0] >= 0.85 && life.scream[0] <= 1.2, JSON.stringify(life.scream));
check('death break-apart + respawn sounds', life.death && life.respawn, JSON.stringify(life));
check('spawn protection ending sound', life.protectEnd, '');

// ---- 4. hotbar, weapons, rockets, debris ----------------------------------------------------
const weapons = await ev(async ({ gyW }) => {
  const o = window.__octabrix;
  o.fx.clearSoundLog();
  o.selectSlot('w:tool-double-beam-saber');
  o.stepFrames(2);
  o.selectSlot('w:tool-megaphone-blaster');
  o.stepFrames(2);
  o.selectSlot('place');
  o.stepFrames(2);
  // a rocket into a pile of loose bricks
  const n0 = o.world.bricks.size;
  for (let i = 0; i < 4; i++) o.session.place([{ type: 'brick', x: 30 + i * 2, y: Math.round(gyW / 0.4), z: -52, sx: 2, sy: 3, sz: 2, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  o.freeze(false);
  o.projectiles.fire('rocket', new o.THREE.Vector3(33, gyW + 4, -40), new o.THREE.Vector3(0, -0.3, -1), [255, 60, 40]);
  for (let i = 0; i < 100 && !o.fx.soundLog().some((s) => s.name === 'brick/debris_land'); i++) await new Promise((r) => setTimeout(r, 100));
  o.freeze(true);
  return [...new Set(o.fx.soundLog().map((s) => s.name)), `n0=${n0}`, `n=${o.world.bricks.size}`, `busy=${o.projectiles.busy}`, `active=${o.life().health}`];
}, { gyW });
check('hotbar sounds (ignite, equip, tool)', ['weapon/saber_ignite', 'weapon/equip', 'ui/hotbar'].every((n) => weapons.includes(n)), weapons.join(','));
check('rocket fire, flight loop, explosion', ['weapon/rocket_fire', 'weapon/rocket_flight', 'weapon/explosion'].every((n) => weapons.includes(n)), '');
check('blasted bricks clatter and land', weapons.includes('brick/clatter') && weapons.includes('brick/debris_land'), weapons.join(','));

// ---- 5. building tools and UI in the editor ------------------------------------------------
const build = await ev(async () => {
  const o = window.__octabrix;
  o.freeze(false);
  o.play(false);
  o.setCam(40, 20, -40, 0, -89);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  o.fx.clearSoundLog();
  const C = [480, 300];
  o.setTool('place');
  o.build.set({ type: 'brick', sx: 2, sy: 3, sz: 2, color: 4, opacity: 1 });
  o.click(...C);
  o.click(...C);
  o.setTool('paint');
  o.build.set({ color: 12 });
  o.click(...C);
  o.setTool('lock');
  o.click(...C);
  o.click(...C);
  o.setTool('delete');
  o.click(...C);
  o.session.undo();
  o.setTool('move');
  o.drag(C[0], C[1], C[0] + 60, C[1]);
  document.querySelector('#toolbar button')?.click();
  return [...new Set(o.fx.soundLog().map((s) => s.name))];
});
for (const n of ['build/place', 'build/paint', 'build/lock', 'build/unlock', 'build/delete', 'build/undo', 'build/move_pickup', 'ui/click']) check(`sound: ${n}`, build.includes(n), '');
check('move ends with a drop sound', build.includes('build/move_drop') || build.includes('build/move_cancel'), build.join(','));

// ---- frame cost: pooled effects add one draw each, no per-hit allocation -------------------
const cost = await ev(() => {
  const o = window.__octabrix;
  return { marksDraw: o.fx.marks.mesh.geometry.index.count / 6, pools: o.fx.fx.group.children.length };
});
check('marks capped, effects pooled', cost.marksDraw <= 320 && cost.pools === 2, JSON.stringify(cost));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
const failed = out.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : `all ${out.length} passed`);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
