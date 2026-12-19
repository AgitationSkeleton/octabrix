// Headless test of brick physics and vehicles (physics/physics.ts), through the window.__octabrix
// hooks (no desktop input): a loose brick falls, a loose stack topples, a welded loose tower moves as
// one, deleting a base drops the welded bricks above as one piece, an explosion scatters loose
// bricks (they come back after the level's brickRegen seconds, or stay out with 0), leaving play restores the level, the car
// template drives and turns, the boat floats and moves on water, the plane takes off.
// Saves review renders to review/renders/physics/.
//
//   npx vite build --outDir dist-phys && OCTABRIX_DIST=dist-phys node scripts/physicstest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/physics');
mkdirSync(outDir, { recursive: true });
// review images of the wave 4 physics fixes (vehicles placed with the Placer, pushed bricks, studs)
const fixDir = resolve(process.argv[3] ?? '../review/renders/physfix');
mkdirSync(fixDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5701);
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
  await frames(4);
  await page.screenshot({ path: `${outDir}/${name}.png` });
};
const ev = (fn, arg) => page.evaluate(fn, arg);
const fixShot = async (name) => {
  await frames(4);
  await page.screenshot({ path: `${fixDir}/${name}.png` });
};

await page.goto(`${base}?cam=0,60,0,0,-89&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const out = [];
const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });

// ---- build the test level: a 256 x 256 anchored baseplate and the test pieces --------------
const ids = await ev(() => {
  const o = window.__octabrix;
  o.resetLevel();
  o.session.enforceLocks = false;
  o.session.remove([...o.world.bricks.keys()]);
  o.session.enforceLocks = true;
  o.settings.setLevel({ brickRegen: 8 });
  const S = { smooth: 0, studs: 1, inlet: 2, weld: 3 };
  const plain = (x, y, z, sx, sy, sz, extra = {}) => ({ type: 'brick', x, y, z, sx, sy, sz, rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...extra });
  for (let x = -128; x < 128; x += 64)
    for (let z = -128; z < 128; z += 64) o.session.place([{ type: 'plate', x, y: 0, z, sx: 64, sy: 1, sz: 64, rot: 0, color: 2, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: true }]);
  const put = (d) => {
    const r = o.session.place([d]);
    if (!r) throw new Error('blocked: ' + JSON.stringify(d) + ' bricks=' + o.world.bricks.size);
    return r[0];
  };
  const r = {};
  // 1. a loose brick in the air
  r.faller = put(plain(-100, 25, -100, 2, 3, 2, { anchored: false, color: 21 })).id;
  // 2. a leaning stack of separate loose bricks (smooth tops and bottoms: no joints)
  r.stack = [0, 1, 2, 3, 4].map((k) => put(plain(-90 + k, 1 + 3 * k, -100, 2, 3, 2, { anchored: false, color: 1 + k, surfaces: [0, 0, 0, 0, 0, 0] })).id);
  // 3. a leaning tower of welded loose bricks (one piece)
  const weld = [S.smooth, S.smooth, S.weld, S.weld, S.smooth, S.smooth];
  r.tower = [0, 1, 2, 3, 4].map((k) => put(plain(-75 + k, 1 + 3 * k, -100, 2, 3, 2, { anchored: false, color: 23, surfaces: k === 0 ? [0, 0, S.weld, 0, 0, 0] : weld })).id);
  // 4. an anchored base up in the air with three loose bricks welded on top
  r.base = put(plain(-60, 12, -100, 2, 3, 2, { color: 26, surfaces: [0, 0, S.weld, 0, 0, 0] })).id;
  r.onBase = [0, 1, 2].map((k) => put(plain(-60, 15 + 3 * k, -100, 2, 3, 2, { anchored: false, color: 24, surfaces: weld })).id);
  // 5. a pile of loose bricks on the studs (held), for the explosion
  r.pile = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) r.pile.push(put(plain(-40 + i * 2, 1 + j * 3, -100, 2, 3, 2, { anchored: false, color: 5 + i })).id);
  // a second pile, for the explosion with restore off
  r.pile2 = [];
  for (let i = 0; i < 3; i++) r.pile2.push(put(plain(-20 + i * 2, 1, -100, 2, 3, 2, { anchored: false, color: 9 })).id);
  // 6. vehicles from the Placer templates
  const place = (id, ox, oy, oz) => {
    const r = o.session.place(o.phys.template(id).map((b) => ({ ...b, x: b.x + ox, y: b.y + oy, z: b.z + oz })));
    if (!r) throw new Error('template blocked: ' + id);
    return r;
  };
  const car = place('car', -30, 1, -60);
  r.car = car.map((b) => b.id);
  r.carSeat = car.find((b) => b.kind === 'seat').id;
  // a second car whose only seat is a passenger seat: sitting there must not drive it
  const pcar = place('car', 20, 1, -60);
  r.pcarSeat = pcar.find((b) => b.kind === 'seat').id;
  o.session.update(r.pcarSeat, (d) => { d.props = { ...(d.props ?? {}), mode: 'none' }; });
  const plane = place('plane', 60, 1, -110);
  r.planeSeat = plane.find((b) => b.kind === 'seat').id;
  // a pool of water 9 plates deep, and the boat put down on its surface (water fills its cells)
  for (let x = 0; x < 56; x += 8) for (let z = 40; z < 112; z += 8) put({ type: 'brick', x, y: 1, z, sx: 8, sy: 9, sz: 8, rot: 0, color: 23, opacity: 0.5, surfaces: [0, 0, 0, 0, 0, 0], locked: false, kind: 'water', props: { undulo: 0.2, swim: 0.55 }, solid: false });
  const boat = place('boat', 22, 10, 44);
  r.boat = boat.map((b) => b.id);
  r.boatSeat = boat.find((b) => b.kind === 'seat').id;
  return r;
});
check('test level built', ids.carSeat && ids.planeSeat && ids.boatSeat, JSON.stringify({ car: ids.car.length }));

// vehicle templates placed with the Placer tool itself (the panel's preset, a click on the ground)
const placerClick = (id, x, z) =>
  ev(
    async ({ id, x, z }) => {
      const o = window.__octabrix;
      document.querySelector(`[data-preset="${id}"]`).click();
      o.setTool('place');
      o.setCam(x, 60, z, 0, -89.9);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // (new ids: in play the bricks may already be out of the grid as a moving body)
      const n0 = o.world.nextId;
      o.click(...o.toScreen(x, 0.4, z));
      const ids = [];
      for (let id = n0; id < o.world.nextId; id++) if (o.session.record(id)) ids.push(id);
      return ids;
    },
    { id, x, z },
  );
const editPlaced = { car: await placerClick('car', -110, 10), plane: await placerClick('plane', -90, 10), boat: await placerClick('boat', -70, 10) };
check('the Placer places the car, plane and boat templates (6, 6, 5 bricks)', editPlaced.car.length === 6 && editPlaced.plane.length === 6 && editPlaced.boat.length === 5, JSON.stringify(editPlaced));

// snapshot of the edited level, to compare after play
const levelKey = () =>
  ev(() =>
    [...window.__octabrix.world.bricks.values()]
      .map((b) => JSON.stringify(b))
      .sort()
      .join('\n'),
  );
const before = await levelKey();

// ---- play: physics starts ------------------------------------------------------------------
await ev(() => {
  const o = window.__octabrix;
  o.play(true);
  o.freeze(true);
  o.teleport(0, 0.4, -20);
});
await page.waitForFunction(() => window.__octabrix.phys.ready(), null, { timeout: 30000 });
const start = await ev((ids) => {
  const o = window.__octabrix;
  const P = (id) => o.phys.brickPos(id);
  return { stats: o.phys.stats(), faller: P(ids.faller), stackTop: P(ids.stack[4]), towerTop: P(ids.tower[4]), towerBot: P(ids.tower[0]), onBase: ids.onBase.map(P), pile: ids.pile.map(P), car: o.phys.body(ids.carSeat) };
}, ids);
check('loose unsupported bricks become moving bodies', start.faller?.moving && start.stackTop?.moving && start.towerTop?.moving, JSON.stringify(start.stats));
check('loose bricks welded to an anchored base are held (static)', start.onBase.every((p) => p && !p.moving));
check('loose bricks on studs are held (static)', start.pile.every((p) => p && !p.moving));
check('car is one moving body with its four wheels', start.car && start.car.mode === 'car' && start.car.wheels === 4 && start.car.bricks.length === 6, JSON.stringify(start.car && { mode: start.car.mode, wheels: start.car.wheels, n: start.car.bricks.length }));
// review image: the templates placed with the Placer in edit mode, intact as play starts
await ev(() => window.__octabrix.setCam(-90, 26, 38, 0, -38));
await fixShot('vehicles-placed-in-edit');

// 1-3: fall and topple
const t1 = await ev((ids) => {
  const o = window.__octabrix;
  o.phys.simulate(2.5);
  const P = (id) => o.phys.brickPos(id);
  const tw = ids.tower.map((id) => o.phys.body(id)?.asm);
  return { faller: P(ids.faller), stack: ids.stack.map(P), tower: ids.tower.map(P), towerAsm: tw };
}, ids);
check('a loose brick falls to the ground', t1.faller.pos[1] < 2 && t1.faller.pos[1] > 0.4, `y=${t1.faller.pos[1].toFixed(2)} (from ${start.faller.pos[1].toFixed(2)})`);
const stackDrop = start.stackTop.pos[1] - t1.stack[4].pos[1];
const stackAsms = new Set(t1.stack.map((p) => p.asm));
check('a loose stack topples and comes apart', stackDrop > 2 && stackAsms.size === 5, `top dropped ${stackDrop.toFixed(2)}, ${stackAsms.size} bodies`);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const towerSame = new Set(t1.towerAsm).size === 1;
const towerLen0 = dist(start.towerTop.pos, start.towerBot.pos);
const towerLen1 = dist(t1.tower[4].pos, t1.tower[0].pos);
const towerMoved = dist(start.towerTop.pos, t1.tower[4].pos);
check('a welded loose tower moves as one piece', towerSame && Math.abs(towerLen0 - towerLen1) < 0.05 && towerMoved > 2, `same=${towerSame} len ${towerLen0.toFixed(2)}->${towerLen1.toFixed(2)} moved ${towerMoved.toFixed(2)}`);
await ev(() => window.__octabrix.setCam(-78, 10, -80, 200, -25));
await shot('topple');

// 4: delete the base
const t4 = await ev((ids) => {
  const o = window.__octabrix;
  const P = (id) => o.phys.brickPos(id);
  const a0 = ids.onBase.map(P);
  o.session.remove([ids.base]);
  const a1 = ids.onBase.map(P);
  o.phys.simulate(1.0);
  const a2 = ids.onBase.map(P);
  return { a0, a1, a2 };
}, ids);
const baseOne = new Set(t4.a1.map((p) => p?.asm)).size === 1 && t4.a1.every((p) => p?.moving);
const kept = Math.abs(dist(t4.a2[0].pos, t4.a2[2].pos) - dist(t4.a0[0].pos, t4.a0[2].pos)) < 0.05;
check('deleting the base drops the welded bricks above as one piece', baseOne && kept && t4.a2[0].pos[1] < t4.a0[0].pos[1] - 2, `one=${baseOne} kept=${kept} y ${t4.a0[0].pos[1].toFixed(2)} -> ${t4.a2[0].pos[1].toFixed(2)}`);

// 5: explosion scatters the pile; restore brings it back
const t5 = await ev(async (ids) => {
  const o = window.__octabrix;
  const P = (id) => o.phys.brickPos(id);
  o.fx.clearSoundLog();
  const c = new o.THREE.Vector3(-37, 1.0, -99);
  o.projectiles.explode(c);
  const now = ids.pile.map(P);
  o.phys.simulate(0.35);
  const mid = ids.pile.map(P);
  return { now, mid, sounds: [...new Set(o.fx.soundLog().map((s) => s.name))], stats: o.phys.stats() };
}, ids);
const spread0 = start.pile.reduce((s, p) => s + Math.hypot(p.pos[0] + 37, p.pos[2] + 99), 0) / start.pile.length;
const spread1 = t5.mid.reduce((s, p) => s + Math.hypot(p.pos[0] + 37, p.pos[2] + 99), 0) / t5.mid.length;
check('an explosion knocks loose bricks out as moving bodies', t5.now.every((p) => p?.moving) && new Set(t5.now.map((p) => p.asm)).size === ids.pile.length, JSON.stringify(t5.stats));
check('an explosion scatters them outward and up', spread1 > spread0 + 3 && t5.mid.some((p) => p.pos[1] > 3), `spread ${spread0.toFixed(1)} -> ${spread1.toFixed(1)}`);
check('explosion sounds (blast, clatter)', t5.sounds.includes('weapon/explosion') && t5.sounds.includes('brick/clatter'), t5.sounds.join(','));
await ev(() => window.__octabrix.setCam(-37, 14, -78, 180, -30));
await shot('explosion');
const t5b = await ev((ids) => {
  const o = window.__octabrix;
  o.fx.clearSoundLog();
  o.phys.simulate(2);
  const landed = o.fx.soundLog().some((s) => s.name === 'brick/debris_land');
  // restore off for the second pile
  o.settings.setLevel({ brickRegen: 0 }); // the level setting: blasted bricks stay out while playing
  o.projectiles.explode(new o.THREE.Vector3(-18, 1.0, -99));
  o.phys.simulate(11);
  return { landed, pile: ids.pile.map((id) => o.world.bricks.has(id)), pile2: ids.pile2.map((id) => o.world.bricks.has(id)), stats: o.phys.stats() };
}, ids);
check('blasted bricks clatter when they land', t5b.landed);
check('with brickRegen 8, blasted bricks come back after the delay', t5b.pile.every(Boolean), JSON.stringify(t5b.pile));
check('with brickRegen 0, blasted bricks stay out', t5b.pile2.every((x) => !x), JSON.stringify(t5b.pile2));

// 7: the car drives and turns
const sit = (seat) =>
  ev((seat) => {
    const o = window.__octabrix;
    o.phys.simulate(0.5); // let it settle
    const t = o.phys.seatTop(seat);
    o.setInput({ forward: false, back: false, left: false, right: false, jump: false });
    o.teleport(t[0], t[1] + 0.05, t[2]);
    o.phys.simulate(0.1);
    return o.phys.seated();
  }, seat);
const pSat = await sit(ids.pcarSeat);
const pcar = await ev((ids) => {
  const o = window.__octabrix;
  const b0 = o.phys.body(ids.pcarSeat);
  o.setInput({ forward: true });
  o.phys.simulate(1.0);
  const b1 = o.phys.body(ids.pcarSeat); // a driven car would be ~15 studs on by now
  o.setInput({ forward: false, jump: true });
  o.phys.simulate(0.3);
  o.setInput({ jump: false });
  o.phys.simulate(0.5);
  return { moved: Math.hypot(b1.pos[0] - b0.pos[0], b1.pos[2] - b0.pos[2]), seated: o.phys.seated() };
}, ids);
check('a passenger seat can be sat in but does not drive', pSat === ids.pcarSeat && pcar.moved < 5 && pcar.seated === null, JSON.stringify({ pSat, ...pcar }));
const carSat = await sit(ids.carSeat);
check('sitting on the car seat takes the wheel', carSat === ids.carSeat, `seated=${carSat}`);
const car = await ev((ids) => {
  const o = window.__octabrix;
  const b0 = o.phys.body(ids.carSeat);
  o.setInput({ forward: true });
  o.phys.simulate(1.5);
  const b1 = o.phys.body(ids.carSeat);
  o.setInput({ forward: true, right: true });
  o.phys.simulate(1.5);
  const b2 = o.phys.body(ids.carSeat);
  o.setInput({ forward: false, right: false });
  const st = o.playState();
  return { b0, b1, b2, player: st.pos };
}, ids);
const carFwd = car.b1.pos[2] - car.b0.pos[2];
let turn = car.b2.heading - car.b1.heading;
turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
check('the car drives forward', carFwd > 15 && Math.abs(car.b1.pos[0] - car.b0.pos[0]) < 5, `dz=${carFwd.toFixed(1)} dx=${(car.b1.pos[0] - car.b0.pos[0]).toFixed(1)}`);
check('the car turns right (A/D steer)', turn < -0.5 && car.b2.up[1] > 0.8, `turn=${turn.toFixed(2)} up=${car.b2.up[1].toFixed(2)}`);
check('the figure rides along in the seat', dist(car.player, car.b2.pos) < 6, `d=${dist(car.player, car.b2.pos).toFixed(2)}`);
await ev((ids) => {
  const o = window.__octabrix;
  const p = o.phys.body(ids.carSeat).pos;
  o.setCam(p[0] - 14, p[1] + 9, p[2] - 14, 225, -22);
}, ids);
await shot('car');
const leave = await ev(() => {
  const o = window.__octabrix;
  o.setInput({ jump: true });
  o.phys.simulate(0.05);
  o.setInput({ jump: false });
  o.phys.simulate(0.3);
  return o.phys.seated();
});
check('jump leaves the seat', leave === null);

// 8: the boat floats and moves
const boat0 = await ev((ids) => {
  const o = window.__octabrix;
  o.phys.simulate(2.5);
  return o.phys.body(ids.boatSeat);
}, ids);
check('the boat floats on the water', boat0 && boat0.wet > 0.05 && boat0.pos[1] > 3.0 && boat0.pos[1] < 5.5 && boat0.up[1] > 0.9, boat0 && `y=${boat0.pos[1].toFixed(2)} wet=${boat0.wet.toFixed(2)} up=${boat0.up[1].toFixed(2)}`);
const boatSat = await sit(ids.boatSeat);
check('sitting on the boat seat', boatSat === ids.boatSeat, `seated=${boatSat}`);
const boat = await ev((ids) => {
  const o = window.__octabrix;
  const b0 = o.phys.body(ids.boatSeat);
  o.setInput({ forward: true });
  o.phys.simulate(2.0);
  const b1 = o.phys.body(ids.boatSeat);
  o.setInput({ forward: true, left: true });
  o.phys.simulate(1.5);
  const b2 = o.phys.body(ids.boatSeat);
  o.setInput({ forward: false, left: false });
  return { b0, b1, b2 };
}, ids);
let bturn = boat.b2.heading - boat.b1.heading;
bturn -= 2 * Math.PI * Math.round(bturn / (2 * Math.PI));
check('the boat moves on the water', dist(boat.b1.pos, boat.b0.pos) > 8 && boat.b1.pos[1] > 3.0, `moved ${dist(boat.b1.pos, boat.b0.pos).toFixed(1)} y=${boat.b1.pos[1].toFixed(2)}`);
check('the boat turns left', bturn > 0.4, `turn=${bturn.toFixed(2)}`);
await ev((ids) => {
  const o = window.__octabrix;
  const p = o.phys.body(ids.boatSeat).pos;
  o.setCam(p[0] + 12, p[1] + 9, p[2] - 12, 135, -25);
}, ids);
await shot('boat');
await ev(() => {
  const o = window.__octabrix;
  o.setInput({ jump: true });
  o.phys.simulate(0.05);
  o.setInput({ jump: false });
  o.phys.simulate(0.2);
});

// 9: the plane: a ship while piloted (physics/vehicles.ts): no gravity, it flies at the aim while
// Attack / W is held, hovers when let go
const planeSat = await sit(ids.planeSeat);
check('sitting on the plane seat', planeSat === ids.planeSeat, `seated=${planeSat}`);
const plane = await ev((ids) => {
  const o = window.__octabrix;
  const b = () => o.phys.body(ids.planeSeat);
  const p0 = b();
  // nothing held: it hovers where it is (no gravity while piloted)
  o.phys.planeAim([0, 0.35, 1]);
  o.phys.simulate(1.0);
  const idle = b();
  // W held, aimed ahead and up: it goes there
  o.setInput({ forward: true });
  o.phys.simulate(2.0);
  const p1 = b();
  o.setInput({ forward: false });
  return { p0, idle, p1 };
}, ids);
check('piloted and idle, the ship does not fall', plane.idle.pos[1] >= plane.p0.pos[1] - 0.5, `${plane.p0.pos[1].toFixed(1)} -> ${plane.idle.pos[1].toFixed(1)}`);
check('W held: it flies at the aim (ahead and up)', plane.p1.pos[1] - plane.p0.pos[1] > 15 && plane.p1.pos[2] - plane.p0.pos[2] > 40, `rise ${(plane.p1.pos[1] - plane.p0.pos[1]).toFixed(1)} run ${(plane.p1.pos[2] - plane.p0.pos[2]).toFixed(1)}`);
const flight = await ev((ids) => {
  const o = window.__octabrix;
  const b = () => o.phys.body(ids.planeSeat);
  const speed = () => Math.hypot(...b().vel);
  // Attack held (mouse 1), aimed to the right: the plane faces +z, so its right is -x
  o.setInput({ attack: true });
  o.phys.planeAim([-1, 0, 0.25]);
  let minUpX = 1;
  for (let k = 0; k < 6; k++) {
    o.phys.simulate(0.2);
    // the plane's right side is fwd x up; banking right puts the right wing down
    const f = b().fwd, u = b().up;
    const right = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    minUpX = Math.min(minUpX, right[1]);
  }
  o.phys.simulate(0.8);
  const turned = b();
  const fast = speed();
  // let go: it slows to a hover, holding its height
  o.setInput({ attack: false });
  const y0 = b().pos[1];
  o.phys.simulate(3.0);
  const slow = speed();
  const y1 = b().pos[1];
  // aimed up: the nose comes up even standing still
  const n0 = b().fwd[1];
  o.phys.planeAim([-1, 0.8, 0]);
  o.phys.simulate(0.8);
  const n1 = b().fwd[1];
  o.phys.planeAim(null);
  return { headingAfter: turned.fwd, velAfter: turned.vel, rightWingY: minUpX, fast, slow, y0, y1, n0, n1 };
}, ids);
check('aimed to the right with Attack held, it turns and flies right', flight.headingAfter[0] < -0.5 && flight.velAfter[0] < -20, JSON.stringify(flight.headingAfter.map((v) => +v.toFixed(2))));
check('and banks into the turn (right wing down)', flight.rightWingY < -0.15, `right wing y ${flight.rightWingY.toFixed(2)}`);
check('let go: it slows to a hover without falling', flight.fast > 40 && flight.slow < 5 && flight.y1 > flight.y0 - 1, `fast ${flight.fast.toFixed(1)}, slow ${flight.slow.toFixed(1)}, height ${flight.y0.toFixed(1)} -> ${flight.y1.toFixed(1)}`);
check('aimed up, the nose comes up', flight.n1 > flight.n0 + 0.3, `${flight.n0.toFixed(2)} -> ${flight.n1.toFixed(2)}`);
// the real aim (no test override): it flies at the crosshair, the camera's middle ray
const crosshair = await ev((ids) => {
  const o = window.__octabrix;
  const b = () => o.phys.body(ids.planeSeat);
  const { pos } = b();
  o.phys.planeAim(null);
  // a view looking along +x and a little up
  o.setCam(pos[0] - 12, pos[1] + 3, pos[2], -90, 15);
  o.setInput({ attack: true });
  o.phys.simulate(1.5);
  o.setInput({ attack: false });
  const v = b().vel;
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}, ids);
check('with the real aim it flies at the crosshair (along the view)', crosshair[0] > 0.8 && crosshair[1] > 0.1, JSON.stringify(crosshair.map((v) => +v.toFixed(2))));await ev((ids) => {
  const o = window.__octabrix;
  const p = o.phys.body(ids.planeSeat).pos;
  o.setCam(p[0] + 22, p[1] + 4, p[2] - 18, 130, -6);
}, ids);
await shot('plane');
// jump out of the pilot's seat
const jumped = await ev(() => {
  const o = window.__octabrix;
  const ev0 = o.phys.events().length;
  o.setInput({ jump: true });
  o.phys.simulate(0.05);
  const mid = o.phys.seated();
  o.setInput({ jump: false });
  o.phys.simulate(1.5);
  return { mid, end: o.phys.seated(), log: o.phys.events().slice(ev0 - 60 > 0 ? -12 : -12) };
});
check('jump leaves the ship, and it does not take you back as you land', jumped.mid === null && jumped.end === null, JSON.stringify(jumped));

// performance: an unsupported 400-brick loose wall comes down without stalling
const perf = await ev(() => {
  const o = window.__octabrix;
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) o.session.place([{ type: 'brick', x: 80 + i * 2, y: 1 + j * 3, z: 60, sx: 2, sy: 3, sz: 1, rot: 0, color: (i + j) % 8, opacity: 1, surfaces: [0, 0, 0, 0, 0, 0], locked: false, anchored: false }]);
  const tPlace = performance.now() - t0;
  const t1 = performance.now();
  o.phys.simulate(1.0);
  const tSim = performance.now() - t1;
  return { tPlace, tSim, stats: o.phys.stats() };
});
check('400 loose bricks: placing and one second of simulation stay workable', perf.tSim < 60000, `place ${perf.tPlace.toFixed(0)} ms, 60 steps ${perf.tSim.toFixed(0)} ms, ${JSON.stringify(perf.stats)}`);
await ev(() => window.__octabrix.setCam(100, 25, 25, 180, -25));
await shot('wall');

// 9b: a loose brick dropped off the edge of the world despawns, and with brickRegen it is queued to come back
const fell = await ev(() => {
  const o = window.__octabrix;
  o.settings.setLevel({ brickRegen: 8 });
  const placed = o.session.place([{ type: 'brick', x: 400, y: 20, z: 400, sx: 2, sy: 3, sz: 2, rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, anchored: false }]);
  const id = placed?.[0]?.id;
  o.phys.simulate(0.2);
  const falling = !!o.phys.body(id);
  o.phys.simulate(5);
  const st = o.phys.stats();
  return { id, falling, gone: !o.phys.body(id) && !o.world.bricks.has(id), restoring: st.restoring };
});
check('a piece that falls off the world despawns', fell.falling && fell.gone, JSON.stringify(fell));
check('with brickRegen it is queued to come back', fell.restoring >= 1, JSON.stringify(fell));


// ---- wave 4 physics fixes ------------------------------------------------------------------

// 11. vehicle templates hold together: placed with the Placer in edit mode, and placed during play
// (they used to come apart brick by brick: each brick was checked before the next one was in)
const vEdit = await ev((ep) => {
  const o = window.__octabrix;
  const one = (list) => {
    const asm = list.map((id) => o.phys.brickPos(id)?.asm);
    return asm.every((a) => a !== null && a !== undefined && a === asm[0]);
  };
  return { car: one(ep.car), plane: one(ep.plane), boat: one(ep.boat), carBody: o.phys.body(ep.car[0]) };
}, editPlaced);
check('Placer templates from edit mode are one moving body each in play (car, plane, boat)', vEdit.car && vEdit.plane && vEdit.boat, JSON.stringify({ ...vEdit, carBody: vEdit.carBody && vEdit.carBody.bricks.length }));
const playPlaced = { car: await placerClick('car', -110, 40), plane: await placerClick('plane', -90, 40), boat: await placerClick('boat', -70, 40) };
const vPlay = await ev((pp) => {
  const o = window.__octabrix;
  const seatOf = (list) => list.find((id) => o.session.record(id)?.kind === 'seat');
  const res = {};
  for (const [k, list] of Object.entries(pp)) {
    const asm0 = list.map((id) => o.phys.brickPos(id)?.asm);
    res[k] = { n: list.length, asm0 };
  }
  o.phys.simulate(2);
  for (const [k, list] of Object.entries(pp)) {
    const asm = list.map((id) => o.phys.brickPos(id)?.asm);
    const seat = seatOf(list);
    const body = o.phys.body(seat);
    // the seat rides on top: still in the same body, above the template's first brick (chassis, hull, plank)
    res[k].one = asm.every((a) => a !== null && a !== undefined && a === asm[0]) && res[k].asm0.every((a) => a === res[k].asm0[0]);
    res[k].seatUp = !!body && o.phys.brickPos(seat).pos[1] > o.phys.brickPos(list[0]).pos[1] + 0.3;
    res[k].bricks = body?.bricks.length ?? 0;
  }
  return res;
}, playPlaced);
for (const k of ['car', 'plane', 'boat'])
  check(`${k} template placed during play holds together, seat on`, vPlay[k].n >= 5 && vPlay[k].one && vPlay[k].seatUp && vPlay[k].bricks === vPlay[k].n, JSON.stringify(vPlay[k]));
await ev(() => window.__octabrix.setCam(-90, 26, 68, 0, -38));
await fixShot('vehicles-placed-in-play');
const pDrive = await ev((pp) => {
  const o = window.__octabrix;
  const seat = pp.car.find((id) => o.session.record(id)?.kind === 'seat');
  const t = o.phys.seatTop(seat);
  if (!t) return { sat: false, moved: 0, seat, rec: o.session.record(seat), pos: o.phys.brickPos(seat) };
  const before = o.phys.seated();
  o.teleport(t[0], t[1] + 0.05, t[2]);
  o.phys.simulate(0.3);
  const sat = o.phys.seated();
  const b0 = o.phys.body(seat).pos;
  o.setInput({ forward: true });
  o.phys.simulate(2);
  o.setInput({ forward: false, jump: true });
  const b1 = o.phys.body(seat).pos;
  o.phys.simulate(0.1);
  o.setInput({ jump: false });
  o.phys.simulate(0.3);
  return { sat: sat === seat, moved: Math.hypot(b1[0] - b0[0], b1[2] - b0[2]), before, after: sat, seat };
}, playPlaced);
check('a car placed during play drives', pDrive.sat && pDrive.moved > 10, JSON.stringify(pDrive));

// 12. walking into loose bricks pushes them; weapon hits knock them (heavy builds barely move)
const push = await ev(() => {
  const o = window.__octabrix;
  const P = (d) => o.session.place([{ type: 'brick', rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...d }])[0];
  // a loose 2 x 4 on the baseplate's studs (held), a smooth slab with a loose brick on it (a body), and a heavy block
  const onStuds = P({ x: -116, y: 1, z: 84, sx: 2, sy: 3, sz: 4, anchored: false, color: 21 });
  P({ type: 'plate', x: -106, y: 1, z: 74, sx: 12, sy: 1, sz: 30, surfaces: [0, 0, 0, 2, 0, 0] });
  const onSlab = P({ x: -101, y: 2, z: 84, sx: 2, sy: 3, sz: 4, anchored: false, surfaces: [0, 0, 1, 0, 0, 0], color: 22 });
  P({ type: 'plate', x: -92, y: 1, z: 74, sx: 16, sy: 1, sz: 30, surfaces: [0, 0, 0, 2, 0, 0] });
  const heavy = P({ x: -89, y: 2, z: 84, sx: 10, sy: 6, sz: 10, anchored: false, surfaces: [0, 0, 1, 0, 0, 0], color: 23 });
  const column = P({ x: -71, y: 1, z: 84, sx: 2, sy: 9, sz: 2, anchored: false, color: 24 });
  const target = P({ x: -61, y: 1, z: 84, sx: 2, sy: 3, sz: 4, anchored: false, color: 25 });
  o.phys.simulate(0.2);
  const pos = (id) => o.phys.brickPos(id);
  const r = { held0: !pos(onStuds.id).moving };
  o.setPlayCam(Math.PI, -0.25, 12); // forward = +Z
  const walk = (x, y, z, sec) => {
    o.teleport(x, y, z, 0);
    o.setInput({ forward: true });
    o.phys.simulate(sec);
    o.setInput({ forward: false });
    return o.playState().pos;
  };
  const z0 = (id) => pos(id).pos[2];
  let a = z0(onStuds.id);
  const pa = walk(-115, 0.4, 78, 1.5);
  r.studs = { dz: z0(onStuds.id) - a, moving: pos(onStuds.id).moving, player: pa[2] };
  a = z0(onSlab.id);
  const pb = walk(-100, 0.8, 78, 1.5);
  r.slab = { dz: z0(onSlab.id) - a, player: pb[2], feet: pb[1] };
  a = pos(heavy.id).pos;
  walk(-84, 0.8, 78, 1.5);
  const hb = pos(heavy.id).pos;
  r.heavy = Math.hypot(hb[0] - a[0], hb[2] - a[2]);
  // a sword swing knocks the loose column out and away
  o.advance(0.1);
  o.selectSlot('w:tool-sword');
  o.setPlayCam(Math.PI, -0.25, 12);
  o.setInput({ attack: true });
  for (let i = 0; i < 50; i++) {
    o.teleport(-70, 0.4, 81.6, 0);
    o.phys.simulate(1 / 60);
  }
  o.setInput({ attack: false });
  o.phys.simulate(1);
  const cp = pos(column.id);
  r.sword = { moving: cp.moving, moved: Math.hypot(cp.pos[0] + 70, cp.pos[2] - 85) };
  o.selectSlot('none');
  // a blaster bolt knocks the loose brick back
  const t0 = pos(target.id).pos;
  o.projectiles.fire('bolt', new o.THREE.Vector3(-60, 1.0, 76), new o.THREE.Vector3(0, 0, 1), [255, 0, 0]);
  for (let i = 0; i < 30; i++) {
    o.projectiles.update(1 / 60);
    o.phys.simulate(1 / 60);
  }
  o.phys.simulate(0.5);
  const t1 = pos(target.id);
  r.bolt = { moving: t1.moving, dz: t1.pos[2] - t0[2] };
  r.ids = [onStuds.id, onSlab.id, heavy.id, column.id, target.id];
  return r;
});
check('a loose brick on studs is held until walked into', push.held0, JSON.stringify(push));
check('walking into a loose brick on studs pushes it off and along', push.studs.moving && push.studs.dz > 4, JSON.stringify(push.studs));
check('walking into a loose body on a smooth floor pushes it along (no climbing onto it)', push.slab.dz > 4 && push.slab.feet < 1.5, JSON.stringify(push.slab));
check('a heavy loose build barely moves when walked into', push.heavy < 1, `moved ${push.heavy.toFixed(2)}`);
check('a sword swing knocks a loose brick out of the grid and away', push.sword.moving && push.sword.moved > 1, JSON.stringify(push.sword));
check('a blaster bolt knocks a loose brick back', push.bolt.moving && push.bolt.dz > 0.5, JSON.stringify(push.bolt));
await ev(() => window.__octabrix.setCam(-90, 18, 60, 180, -35));
await fixShot('pushed-bricks');

// 13. death pieces keep their physics: they roll and slide on, and a blast later knocks them again
const rag = await ev(() => {
  const o = window.__octabrix;
  o.session.place([{ type: 'slope', x: -56, y: 1, z: 100, sx: 12, sy: 12, sz: 12, rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }]);
  o.teleport(-50, 6, 103, 0);
  o.clearProtect();
  o.phys.simulate(0.2);
  o.damage(500);
  const snap = () => o.phys.props().map((p) => ({ pos: p.pos, speed: p.speed, sleeping: p.sleeping }));
  const at = [];
  for (let k = 0; k < 8; k++) {
    o.phys.simulate(0.25);
    at.push(snap());
  }
  const n = at[0].length;
  const movedBetween = (i, j) => at[i].filter((p, k) => Math.hypot(p.pos[0] - at[j][k].pos[0], p.pos[2] - at[j][k].pos[2]) > 0.3).length;
  const late = movedBetween(5, 3); // between 1.0 s and 1.5 s after death
  const before = snap();
  const c = before[0].pos;
  o.physics.blast(new o.THREE.Vector3(c[0] + 1, c[1], c[2]), 8);
  o.phys.simulate(0.3);
  const after = snap();
  const knocked = after.filter((p, k) => Math.hypot(p.pos[0] - before[k].pos[0], p.pos[2] - before[k].pos[2]) > 0.5).length;
  o.phys.simulate(1.5); // respawn
  return { n, late, knocked, dead: o.life().dead };
});
check('death pieces are physics props', rag.n >= 6, JSON.stringify(rag));
check('death pieces still roll and slide a second after death (no freezing)', rag.late >= 1, JSON.stringify(rag));
check('settled death pieces are knocked about by a later blast', rag.knocked >= 1, JSON.stringify(rag));

// 14. blasted bricks keep their 3D studs (bodies carry their own), and follow the 3D stud option
const studPile = await ev(() => {
  const o = window.__octabrix;
  if (!o.studs3dOn()) o.menu('view:studs');
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.session.place([{ type: 'brick', x: -100 + i * 2, y: 1 + j * 3, z: 120, sx: 2, sy: 3, sz: 4, rot: 0, color: 4 + i, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, anchored: false }]);
  o.phys.simulate(0.1);
  o.physics.blast(new o.THREE.Vector3(-97, 1, 122), 8);
  o.phys.simulate(1.2);
  o.setCam(-97, 12, 106, 180, -35);
  return o.phys.bodyStuds().length;
});
await frames(4);
const studs3d = await ev(() => {
  const o = window.__octabrix;
  const list = o.phys.bodyStuds();
  const on = { bodies: list.length, drawn: list.reduce((s, b) => s + b.drawn.reduce((a, c) => a + c, 0), 0), studs: list.reduce((s, b) => s + b.studs, 0), visible: list.every((b) => b.visible) };
  return on;
});
check('blasted bricks (moving bodies) carry 3D studs, drawn near the camera', studPile > 0 && studs3d.drawn > 0 && studs3d.visible && studs3d.drawn <= studs3d.studs, JSON.stringify(studs3d));
await fixShot('blasted-bricks-3d-studs');
await ev(() => window.__octabrix.menu('view:studs'));
await frames(3);
const studsOff = await ev(() => window.__octabrix.phys.bodyStuds().every((b) => !b.visible));
check('with 3D studs off the bodies show none (the texture studs)', studsOff);
await ev(() => window.__octabrix.menu('view:studs'));

// 10: leaving play restores the level exactly
await ev(() => {
  const o = window.__octabrix;
  o.freeze(false);
  o.play(false);
});
await frames(3);
const after = await levelKey();
// everything changed while playing (deleted base, blasted piles, the 400-brick wall) is undone
check('leaving play restores the level as edited', after === before, `${before.split('\n').length} -> ${after.split('\n').length}`);
const idleAfter = await ev(() => ({ busy: window.__octabrix.physics.busy, ready: window.__octabrix.phys.ready() }));
check('physics is off in edit mode', !idleAfter.busy && !idleAfter.ready, JSON.stringify(idleAfter));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
const failed = out.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : `all ${out.length} passed`);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
