// Headless test of hinges and motors (physics/connect.ts, physics/physics.ts, render/chunkMesher.ts
// stubs, the Surface tool's motor speed), through the window.__octabrix hooks (no desktop input):
//  - the Surface tool's panel sets a motor speed and direction, painting a motor face stores it, the
//    status bar tip shows it, and it saves and loads exactly (old levels: default speed);
//  - one stub per hinge / motor face, centred on it, wheels on their outer hubs; stubs ride on moving
//    bodies in play;
//  - a motor turns a loose windmill on an anchored post about the face centre, at the set speed and
//    direction; a clockwise turntable; a motor between two loose parts;
//  - a hinged pendulum swings freely; a hinged door swings when pushed;
//  - the car template still drives; leaving play restores the level.
// Saves review renders to review/renders/joints/.
//
//   npx vite build --outDir dist-j && OCTABRIX_DIST=dist-j node scripts/jointtest.mjs [renderDir]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/joints');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 5711);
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
const idle = () => page.waitForFunction(() => window.__octabrix.idle, null, { timeout: 30000 });

await page.goto(`${base}?cam=0,60,0,0,-89&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const out = [];
const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const f2 = (v) => (Array.isArray(v) ? v.map((x) => x.toFixed(2)).join(',') : Number(v).toFixed(2));
const S = { smooth: 0, studs: 1, inlet: 2, weld: 3, hinge: 4, motor: 5 };
const F = { PX: 0, NX: 1, PY: 2, NY: 3, PZ: 4, NZ: 5 };

// ---- the level: baseplate, the windmill post, the turntable base, a test cube --------------------
const ids = await ev(() => {
  const o = window.__octabrix;
  o.resetLevel();
  o.session.enforceLocks = false;
  o.session.remove([...o.world.bricks.keys()]);
  o.session.enforceLocks = true;
  const put = (d) => {
    const r = o.session.place([{ type: 'brick', rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...d }]);
    if (!r) throw new Error('blocked: ' + JSON.stringify(d));
    return r[0].id;
  };
  for (let x = -64; x < 64; x += 64) for (let z = -64; z < 64; z += 64) put({ type: 'plate', x, y: 0, z, sx: 64, sy: 1, sz: 64, color: 2, locked: true });
  return {
    post: put({ x: 0, y: 1, z: 0, sx: 2, sy: 29, sz: 2, color: 17, surfaces: [0, 0, 0, 2, 0, 0] }),
    table: put({ x: 20, y: 1, z: 0, sx: 4, sy: 3, sz: 4, color: 1, surfaces: [0, 0, 0, 2, 0, 0] }),
  };
});

// ---- the Surface tool sets a motor speed: panel buttons, then click the face ----------------------
const tool = await ev(async () => {
  const o = window.__octabrix;
  const q = (s) => document.querySelector(s);
  o.setTool('surface');
  o.build.set({ surface: 3 });
  const hiddenBefore = getComputedStyle(q('#panel .motor-speed')).display === 'none';
  // R cycles: Weld -> Hinge -> Motor
  o.pressKey('KeyR');
  o.pressKey('KeyR');
  const label = o.tools.optionLabel();
  const status = q('#statusbar .left').textContent;
  const shown = getComputedStyle(q('#panel .motor-speed')).display !== 'none';
  const def = o.build.motorSpeed;
  q('#panel [data-motor="minus"]').click(); // 4 -> 3.5
  q('#panel [data-motor="minus"]').click(); // 3
  q('#panel [data-motordir="1"]').click();
  const val = q('#panel .motor-val').textContent;
  const hint = o.tools.hintFor('surface');
  return { hiddenBefore, label, shown, def, speed: o.build.motorSpeed, val, hint, status };
});
check('R cycles the Surface tool to Motor (Weld, Hinge, Motor)', tool.label === 'Motor', tool.label);
check('the motor speed setting shows only with Motor chosen', tool.hiddenBefore && tool.shown);
check('the panel sets the speed (default 4, two steps down = 3, counter-clockwise)', tool.def === 4 && tool.speed === 3 && tool.val === '3.0', JSON.stringify({ def: tool.def, speed: tool.speed, val: tool.val }));
check('R to Motor names the speed in the status bar', /Surface: Motor \(4 rad\/s counter-clockwise\)/.test(tool.status), tool.status);
check('the status bar tip shows the motor speed set', /Surface \[Motor\].*3 rad\/s counter-clockwise/.test(tool.hint), tool.hint);

const paint = async (id, face, point, cam) => {
  return ev(
    ({ id, face, point, cam }) => {
      const o = window.__octabrix;
      o.setCam(...cam);
      const [x, y] = o.project(...point);
      o.click(x, y);
      const b = o.world.bricks.get(id);
      return { surf: b.surfaces[face], motor: b.motor ? [...b.motor] : null, status: document.querySelector('#statusbar .left').textContent };
    },
    { id, face, point, cam },
  );
};
// the post's +Z face, seen from the front (camera at +Z looking toward -Z)
const p1 = await paint(ids.post, F.PZ, [1.3, 6.0, 2], [1, 6.2, 22, 0, 0]);
check('clicking the face paints a Motor and stores the speed on that face', p1.surf === S.motor && p1.motor && p1.motor[F.PZ] === 3 && /Motor: 3 rad\/s counter-clockwise/.test(p1.status), JSON.stringify(p1));
// clockwise 2.5 for the turntable's top
await ev(() => {
  const o = window.__octabrix;
  const q = (s) => document.querySelector(s);
  q('#panel [data-motordir="-1"]').click();
  q('#panel [data-motor="minus"]').click(); // 3 -> 2.5
});
const p2 = await paint(ids.table, F.PY, [21.5, 1.6, 1.5], [22, 14, 9, 0, -55]);
check('a clockwise motor face (-2.5) on the turntable top', p2.surf === S.motor && p2.motor && p2.motor[F.PY] === -2.5, JSON.stringify(p2));
const pick = await ev((id) => {
  const o = window.__octabrix;
  o.build.set({ surface: 4, motorSpeed: 7 });
  o.setCam(1, 6.2, 22, 0, 0);
  const [x, y] = o.project(1.3, 6.0, 2);
  o.click(x, y, true); // Shift+click: pick the surface up
  return { surface: o.build.surface, speed: o.build.motorSpeed, still: o.world.bricks.get(id).motor[4] };
}, ids.post);
check('Shift+click with the Surface tool picks up a motor face and its speed', pick.surface === S.motor && pick.speed === 3 && pick.still === 3, JSON.stringify(pick));

// ---- the moving parts ----------------------------------------------------------------------------
Object.assign(
  ids,
  await ev(() => {
    const o = window.__octabrix;
    const put = (d) => {
      const r = o.session.place([{ type: 'brick', rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, ...d }]);
      if (!r) throw new Error('blocked: ' + JSON.stringify(d));
      return r[0].id;
    };
    const r = {};
    // windmill: a welded cross of loose bricks on the post's motor face (hub centre = face centre)
    const W = [0, 0, 3, 3, 0, 0];
    r.blade = put({ x: -4, y: 14, z: 2, sx: 10, sy: 3, sz: 1, color: 0, anchored: false, surfaces: W });
    r.bladeUp = put({ x: 0, y: 17, z: 2, sx: 2, sy: 12, sz: 1, color: 4, anchored: false, surfaces: [0, 0, 0, 3, 0, 0] });
    r.bladeDown = put({ x: 0, y: 2, z: 2, sx: 2, sy: 12, sz: 1, color: 4, anchored: false, surfaces: [0, 0, 3, 0, 0, 0] });
    // turntable: a loose bar lying on the motor face, centred on it
    r.bar = put({ type: 'plate', x: 18, y: 4, z: 1, sx: 8, sy: 1, sz: 2, color: 12, anchored: false, surfaces: [0, 0, 1, 0, 0, 0] });
    // two loose parts: a box with a motor on top (old-style: no speed stored = default) and a loose plate on it
    r.box = put({ x: 40, y: 1, z: 20, sx: 6, sy: 3, sz: 6, color: 5, anchored: false, surfaces: [0, 0, 5, 0, 0, 0] });
    r.prop = put({ type: 'plate', x: 39, y: 4, z: 22, sx: 8, sy: 1, sz: 2, color: 1, anchored: false, surfaces: [0, 0, 1, 0, 0, 0] });
    // pendulum: an anchored post with a hinge face and a loose bar hinged at one end
    r.ppost = put({ x: 40, y: 1, z: 0, sx: 2, sy: 29, sz: 2, color: 17, surfaces: [0, 0, 0, 2, 4, 0] });
    r.pend = put({ x: 41, y: 14, z: 2, sx: 5, sy: 3, sz: 1, color: 4, anchored: false, surfaces: [0, 0, 0, 0, 0, 0] });
    // door: an anchored lintel (hinge underneath) with a loose door hung from it by its corner, clear of the floor
    r.lintel = put({ x: -30, y: 16, z: -1, sx: 1, sy: 2, sz: 1, color: 17, surfaces: [0, 0, 0, 4, 0, 0] });
    r.door = put({ x: -30, y: 2, z: -1, sx: 1, sy: 14, sz: 6, color: 1, anchored: false, surfaces: [0, 0, 0, 0, 0, 0] });
    // a loose brick in the air with an exposed motor face and hinge face (stubs ride with it)
    r.faller = put({ x: -20, y: 40, z: 30, sx: 2, sy: 3, sz: 4, color: 4, anchored: false, surfaces: [5, 4, 0, 0, 0, 0] });
    // an anchored cube with all six faces jointed (stubs one per face, centred)
    r.cube = put({ x: -12, y: 10, z: -20, sx: 4, sy: 6, sz: 2, color: 15, surfaces: [4, 5, 4, 5, 4, 5] });
    // a car from the Placer template
    const car = o.session.place(o.phys.template('car').map((b) => ({ ...b, x: b.x - 30, y: b.y + 1, z: b.z + 20 })));
    r.car = car.map((b) => b.id);
    r.carSeat = car.find((b) => b.kind === 'seat').id;
    r.wheels = car.filter((b) => b.type === 'wheel').map((b) => b.id);
    return r;
  }),
);

// ---- stubs in edit mode: one per hinge / motor face, centred ------------------------------------
await idle();
await frames(3);
await idle();
const expected = await ev(() => {
  const o = window.__octabrix;
  // every box hinge / motor face, centred; faces a wheel touches leave it to the wheel's outer hub
  const list = [];
  const round = (b) => b && (b.type === 'wheel' || b.type === 'ball');
  for (const b of o.world.bricks.values()) {
    if (b.type !== 'brick' && b.type !== 'plate') continue;
    const fy = b.sy * 0.4;
    const c = [b.x + b.sx / 2, b.y * 0.4 + fy / 2, b.z + b.sz / 2];
    const half = [b.sx / 2, fy / 2, b.sz / 2];
    b.surfaces.forEach((s, f) => {
      if (s !== 4 && s !== 5) return;
      const ax = f >> 1;
      const sg = f & 1 ? -1 : 1;
      const p = [...c];
      p[ax] += sg * half[ax];
      // any wheel touching this face?
      let wheel = false;
      for (const w of o.world.bricks.values()) {
        if (!round(w)) continue;
        const lo = [w.x, w.y * 0.4, w.z];
        const hi = [w.x + w.sx, (w.y + w.sy) * 0.4, w.z + w.sz];
        const blo = [b.x, b.y * 0.4, b.z];
        const bhi = [b.x + b.sx, b.y * 0.4 + fy, b.z + b.sz];
        const touch = [0, 1, 2].every((k) => (k === ax ? Math.abs((sg > 0 ? lo[k] : hi[k]) - p[k]) < 1e-6 : lo[k] < bhi[k] - 1e-6 && hi[k] > blo[k] + 1e-6));
        if (touch) wheel = true;
      }
      if (!wheel) list.push({ brick: b.id, pos: p, kind: s === 5 ? 'motor' : 'hinge', n: [ax === 0 ? sg : 0, ax === 1 ? sg : 0, ax === 2 ? sg : 0] });
    });
  }
  return list;
});
const stubsEdit = await ev(() => window.__octabrix.jointStubs());
const matchStubs = (exp, got) => {
  const used = new Set();
  const miss = [];
  for (const e of exp) {
    const i = got.findIndex((g, k) => !used.has(k) && dist(g.pos, e.pos) < 1e-3 && g.kind === e.kind && dist(g.n, e.n) < 1e-3);
    if (i < 0) miss.push(e);
    else used.add(i);
  }
  return { miss, extra: got.filter((_, k) => !used.has(k)) };
};
const em = matchStubs(expected, stubsEdit);
const wheelStubs = em.extra;
check('one stub per hinge / motor face, centred on it, with its kind', em.miss.length === 0, `expected ${expected.length}, got ${stubsEdit.length}, missing ${JSON.stringify(em.miss.slice(0, 3))}`);
check('the six-sided test cube shows six stubs, one on each face', expected.filter((e) => e.brick === ids.cube).length === 6 && stubsEdit.filter((s) => Math.abs(s.pos[0] + 10) <= 2.001 && Math.abs(s.pos[2] + 19) <= 1.001 && s.pos[1] > 3.9 && s.pos[1] < 6.5).length === 6);
const wheelInfo = await ev((wheels) => wheels.map((id) => { const b = window.__octabrix.world.bricks.get(id); return { x: b.x, y: b.y, z: b.z, sx: b.sx, sz: b.sz }; }), ids.wheels);
// the car's wheels: the chassis's hinge faces leave the stub to each wheel's outer hub, on its axle
const wheelOk = wheelInfo.every((w) => wheelStubs.some((s) => {
  const outer = w.x < -27 ? w.x : w.x + w.sx; // chassis from x = -29 to -25
  return Math.abs(s.pos[0] - outer) < 1e-3 && Math.abs(s.pos[1] - (w.y * 0.4 + w.sz / 2)) < 1e-3 && Math.abs(s.pos[2] - (w.z + w.sz / 2)) < 1e-3 && s.kind === 'hinge';
}));
check('car wheels show an axle stub on the outer hub (4), nothing else extra', wheelOk && wheelStubs.length === 4, JSON.stringify(wheelStubs.map((s) => f2(s.pos))));
const facesCount = expected.length + 4;
check('stub count matches hinge / motor faces exactly', stubsEdit.length === facesCount, `${stubsEdit.length} vs ${facesCount}`);

// stub geometry close-up (edit mode)
await ev(() => window.__octabrix.setCam(-4, 6.5, -11, 30, -12));
await shot('stubs-closeup');
await ev(() => window.__octabrix.setCam(-41, 4.5, 25, -90, -10));
await shot('stubs-car-wheels');

// ---- save and load: exact speeds; old levels load with the default ------------------------------
const rt = await ev(() => window.__octabrix.roundTrip());
check('binary and JSON round trips keep every brick field (motor speeds too)', rt.binaryOk && rt.jsonOk, JSON.stringify(rt));
const levelKey = () => ev(() => [...window.__octabrix.world.bricks.values()].map((b) => JSON.stringify({ ...b, id: 0 })).sort().join('\n'));
const k0 = await levelKey();
await ev(() => window.__octabrix.reloadLevel());
await idle();
const reload = await ev(() => {
  const o = window.__octabrix;
  const at = (x, y, z) => o.world.brickAt(x, y, z);
  return { post: at(0, 5, 0)?.motor ?? null, table: at(20, 1, 0)?.motor ?? null, box: at(40, 1, 20)?.motor ?? null };
});
const k1 = await levelKey();
check('saved and opened again: the level is exactly the same', k0 === k1);
check('saved and opened again: speeds exact (3 on the post, -2.5 on the turntable)', reload.post?.[F.PZ] === 3 && reload.table?.[F.PY] === -2.5, JSON.stringify(reload));
check('a motor face with no stored speed (older levels) has no motor record', reload.box === null);
// ids changed with the reload: find the bricks again by place
Object.assign(
  ids,
  await ev(() => {
    const o = window.__octabrix;
    const at = (x, y, z) => o.world.brickAt(x, y, z).id;
    const car = [...o.world.bricks.values()].filter((b) => b.x >= -31 && b.x <= -24 && b.z >= 20 && b.z <= 30 && b.y <= 8 && b.y >= 1 && b.type !== 'plate');
    return {
      post: at(0, 5, 0), table: at(20, 1, 0), blade: at(-3, 15, 2), bladeUp: at(0, 20, 2), bladeDown: at(0, 5, 2), bar: at(18, 4, 1), box: at(40, 1, 20), prop: at(39, 4, 22),
      ppost: at(40, 5, 0), pend: at(44, 15, 2), lintel: at(-30, 16, -1), door: at(-30, 5, 2), faller: at(-20, 41, 30), cube: at(-12, 12, -20),
      carSeat: car.find((b) => b.kind === 'seat').id, wheels: car.filter((b) => b.type === 'wheel').map((b) => b.id),
    };
  }),
);
await idle();
await frames(3);
await idle();
const stubsEdit2 = await ev(() => window.__octabrix.jointStubs());
const before = await levelKey();

// ---- play ---------------------------------------------------------------------------------------
await ev(() => {
  const o = window.__octabrix;
  o.play(true);
  o.freeze(true);
  o.teleport(10, 0.4, 40);
});
await page.waitForFunction(() => window.__octabrix.phys.ready(), null, { timeout: 30000 });
const j0 = await ev((ids) => {
  const o = window.__octabrix;
  const B = (id) => o.phys.body(id);
  return { joints: o.phys.joints(), blade: B(ids.blade), up: B(ids.bladeUp), bar: B(ids.bar), box: B(ids.box), prop: B(ids.prop), pend: B(ids.pend), door: B(ids.door), stats: o.phys.stats() };
}, ids);
const jm = j0.joints.find((j) => (j.a === ids.post || j.b === ids.post) && (j.a === ids.blade || j.b === ids.blade));
check('windmill: one moving body joined to the post by a motor', j0.blade && j0.up && j0.blade.asm === j0.up.asm && jm?.kind === 'motor', JSON.stringify(j0.stats));
check('the motor joint pivots at the motor face centre, about its normal', jm && dist(jm.anchor, [1, 6.2, 2]) < 1e-6 && Math.abs(Math.abs(jm.axis[2]) - 1) < 1e-9 && jm.speed === 3, JSON.stringify(jm));
const jb = j0.joints.find((j) => (j.a === ids.box || j.b === ids.box) && (j.a === ids.prop || j.b === ids.prop));
check('a motor face with no stored speed runs at the default (4 rad/s)', jb?.kind === 'motor' && jb.speed === 4, JSON.stringify(jb));
const jp = j0.joints.find((j) => j.a === ids.pend || j.b === ids.pend);
check('the pendulum hinges at the hinge face centre', jp?.kind === 'hinge' && dist(jp.anchor, [41, 6.2, 2]) < 1e-6, JSON.stringify(jp));

// windmill spin: angular velocity about +Z (counter-clockwise seen facing the motor face) ~ 3 rad/s
const hub = [1, 6.2, 2.5];
const tipLocal = [1, 10.6, 2.5]; // the upper blade's middle in the edited level
const spin = await ev(({ ids, hub, tipLocal }) => {
  const o = window.__octabrix;
  o.phys.simulate(1.0);
  const w1 = o.phys.body(ids.blade).angvel;
  const hub1 = o.phys.carried(ids.blade, hub);
  const tip1 = o.phys.carried(ids.blade, tipLocal);
  const q1 = o.phys.body(ids.blade).quat;
  const ws = [];
  const hubs = [];
  const radii = [];
  const tips = [];
  for (let k = 0; k < 10; k++) {
    o.phys.simulate(0.1);
    ws.push(o.phys.body(ids.blade).angvel[2]);
    hubs.push(o.phys.carried(ids.blade, hub));
    const t = o.phys.carried(ids.blade, tipLocal);
    const h = hubs[hubs.length - 1];
    radii.push(Math.hypot(t[0] - h[0], t[1] - h[1]));
    tips.push(t);
  }
  const tip2 = o.phys.carried(ids.blade, tipLocal);
  return { w1, ws, hub1, hubs, radii, tips, tip1, tip2, q1, bar: o.phys.body(ids.bar), box: o.phys.body(ids.box), prop: o.phys.body(ids.prop) };
}, { ids, hub, tipLocal });
const wAvg = spin.ws.reduce((a, b) => a + b, 0) / spin.ws.length;
const hubDrift = Math.max(...spin.hubs.map((h) => dist(h, hub)));
const angle = (p, c) => Math.atan2(p[1] - c[1], p[0] - c[0]);
// unwrapped angle swept by the blade tip, step by step (0.1 s steps turn well under half a turn)
let swept = 0;
[spin.tip1, ...spin.tips].reduce((p, c) => {
  let d = angle(c, hub) - angle(p, hub);
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
  swept += d;
  return c;
});
check('the motor spins the loose windmill counter-clockwise at about 3 rad/s', Math.abs(wAvg - 3) < 0.45 && spin.ws.every((w) => w > 2), `w_z avg ${wAvg.toFixed(2)} [${spin.ws.map((w) => w.toFixed(2)).join(' ')}]`);
check('...about the motor face centre (the hub stays put, the blades keep their radius)', hubDrift < 0.15 && Math.max(...spin.radii) - Math.min(...spin.radii) < 0.15, `hub drift ${hubDrift.toFixed(3)}, radius ${Math.min(...spin.radii).toFixed(2)}..${Math.max(...spin.radii).toFixed(2)}`);
check('...and it turned the right way (about 3 rad in 1 s, counter-clockwise)', swept > 2.3 && swept < 3.7, `swept ${swept.toFixed(2)} rad`);
check('the clockwise turntable turns its bar at about -2.5 rad/s (seen from above)', Math.abs(spin.bar.angvel[1] + 2.5) < 0.4, `w_y ${spin.bar.angvel[1].toFixed(2)}`);
const rel = spin.prop.angvel[1] - spin.box.angvel[1];
check('a motor between two loose parts turns one against the other at its speed (4)', Math.abs(rel - 4) < 0.6, `relative w_y ${rel.toFixed(2)} (prop ${spin.prop.angvel[1].toFixed(2)}, box ${spin.box.angvel[1].toFixed(2)})`);
await ev(() => window.__octabrix.setCam(1, 7, 24, 0, -4));
await shot('windmill-spinning');
await ev(() => window.__octabrix.phys.simulate(0.35));
await shot('windmill-spinning-2');

// pendulum: swings down by gravity, then back
const swing = await ev(({ ids }) => {
  const o = window.__octabrix;
  const pivot = [41, 6.2, 2.5];
  const ws = [];
  const pivots = [];
  let minTipY = Infinity;
  for (let k = 0; k < 40; k++) {
    o.phys.simulate(0.05);
    const b = o.phys.body(ids.pend);
    ws.push(b.angvel[2]);
    pivots.push(o.phys.carried(ids.pend, pivot));
    minTipY = Math.min(minTipY, o.phys.carried(ids.pend, [46, 6.2, 2.5])[1]);
  }
  return { ws, pivots, minTipY, axis: o.phys.body(ids.pend).angvel };
}, { ids });
const neg = swing.ws.some((w) => w < -1);
const pos = swing.ws.some((w) => w > 1);
const pivDrift = Math.max(...swing.pivots.map((p) => dist(p, [41, 6.2, 2.5])));
check('a hinge swings freely: the pendulum falls, swings through and back', neg && pos && swing.minTipY < 2.0, `w_z range ${Math.min(...swing.ws).toFixed(2)}..${Math.max(...swing.ws).toFixed(2)}, lowest tip y ${swing.minTipY.toFixed(2)}`);
check('...about the hinge face centre (the pivot stays put)', pivDrift < 0.15, `pivot drift ${pivDrift.toFixed(3)}`);

// door: hangs from the lintel, swings about a vertical axis when pushed
const door = await ev(({ ids }) => {
  const o = window.__octabrix;
  const hinge = [-29.5, 6.4, -0.5];
  const far0 = o.phys.carried(ids.door, [-29.5, 3, 4.5]);
  o.phys.simulate(0.3);
  const rest = o.phys.carried(ids.door, [-29.5, 3, 4.5]);
  o.phys.kick(ids.door, [6, 0, 0]);
  const ys = [];
  for (let k = 0; k < 10; k++) {
    o.phys.simulate(0.1);
    ys.push(o.phys.body(ids.door).angvel[1]);
  }
  return { far0, rest, far1: o.phys.carried(ids.door, [-29.5, 3, 4.5]), hinge1: o.phys.carried(ids.door, hinge), ys };
}, { ids });
const doorTurn = Math.atan2(door.far1[0] - -29.5, door.far1[2] - -0.5);
check('a hinged door hangs still until pushed', dist(door.far0, door.rest) < 0.2, `moved ${dist(door.far0, door.rest).toFixed(3)}`);
check('pushed, the door swings about its hinge (vertical axis at the hinge face centre)', Math.abs(doorTurn) > 0.3 && dist(door.hinge1, [-29.5, 6.4, -0.5]) < 0.15 && Math.abs(door.far1[1] - 3) < 0.3, `turned ${doorTurn.toFixed(2)} rad, hinge drift ${dist(door.hinge1, [-29.5, 6.4, -0.5]).toFixed(3)}`);
await ev(() => window.__octabrix.setCam(-14, 8, 14, 50, -14));
await shot('door-swinging');

// stubs ride on moving bodies
const ride = await ev(({ ids }) => {
  const o = window.__octabrix;
  const find = (asm) => o.phys.stubs().filter((s) => s.asm === asm);
  // a loose brick with an exposed motor (+X) and hinge (-X) face, built in the air during play: it falls
  const placed = o.session.place([{ type: 'brick', x: -20, y: 40, z: 40, sx: 2, sy: 3, sz: 4, rot: 0, color: 4, opacity: 1, surfaces: [5, 4, 0, 0, 0, 0], locked: false, anchored: false }]);
  const id = placed[0].id;
  const fb = o.phys.body(id);
  const s0 = find(fb.asm);
  o.phys.kick(id, [3, 0, 0]);
  o.phys.simulate(0.35);
  const s1 = find(fb.asm);
  const motorWorld = o.phys.carried(id, [-18, 16.6, 42]);
  const hingeWorld = o.phys.carried(id, [-20, 16.6, 42]);
  return { s0, s1, motorWorld, hingeWorld, blade: find(o.phys.body(ids.blade).asm), car: find(o.phys.body(ids.carSeat).asm) };
}, { ids });
const sm = ride.s1.find((s) => s.kind === 'motor');
const sh = ride.s1.find((s) => s.kind === 'hinge');
check('a falling loose brick carries its two stubs (motor +X, hinge -X)', ride.s0.length === 2 && ride.s1.length === 2 && sm && sh, JSON.stringify(ride.s1.map((s) => s.kind)));
check('...and they move with it, still at their face centres', sm && sh && dist(sm.pos, ride.motorWorld) < 1e-3 && dist(sh.pos, ride.hingeWorld) < 1e-3 && ride.s0[0].pos[1] - sm.pos[1] > 3, sm && `motor stub ${f2(sm.pos)} vs face ${f2(ride.motorWorld)}, fell ${(ride.s0[0].pos[1] - sm.pos[1]).toFixed(2)}`);
check('the turning windmill draws no stub of its own (the post holds the motor face)', ride.blade.length === 0);
check('the car body carries its four wheel axle stubs in play', ride.car.length === 4, `${ride.car.length}`);

// ---- the car template still drives -------------------------------------------------------------
const sat = await ev((seat) => {
  const o = window.__octabrix;
  o.phys.simulate(0.5);
  const t = o.phys.seatTop(seat);
  o.setInput({ forward: false, back: false, left: false, right: false, jump: false });
  o.teleport(t[0], t[1] + 0.05, t[2]);
  o.phys.simulate(0.1);
  return o.phys.seated();
}, ids.carSeat);
const car = await ev((ids) => {
  const o = window.__octabrix;
  const b0 = o.phys.body(ids.carSeat);
  o.setInput({ forward: true });
  o.phys.simulate(1.5);
  const b1 = o.phys.body(ids.carSeat);
  o.setInput({ forward: false });
  const st = o.phys.stubs().filter((s) => s.asm === b1.asm);
  // wheel axle stubs: each still on a wheel's axle, at its outer hub
  const wheels = ids.wheels.map((id) => o.phys.brickPos(id).pos);
  return { b0, b1, st, wheels };
}, ids);
check('sitting on the car seat', sat === ids.carSeat, `seated=${sat}`);
check('the car still drives forward', car.b1.pos[2] - car.b0.pos[2] > 15, `dz=${(car.b1.pos[2] - car.b0.pos[2]).toFixed(1)}`);
const axleOk = car.st.every((s) => car.wheels.some((w) => Math.abs(dist(s.pos, w) - 0.5) < 0.6));
check('the wheel stubs stay on the wheels while driving', car.st.length === 4 && axleOk, JSON.stringify(car.st.map((s) => f2(s.pos))));
await ev((ids) => {
  const o = window.__octabrix;
  const p = o.phys.body(ids.carSeat).pos;
  o.setCam(p[0] - 12, p[1] + 5, p[2] + 6, -110, -15);
}, ids);
await shot('car-wheel-stubs');
await ev(() => {
  const o = window.__octabrix;
  o.setInput({ jump: true });
  o.phys.simulate(0.05);
  o.setInput({ jump: false });
  o.phys.simulate(0.2);
});

// ---- leaving play restores everything -----------------------------------------------------------
await ev(() => {
  const o = window.__octabrix;
  o.freeze(false);
  o.play(false);
});
await frames(3);
await idle();
await frames(3);
await idle();
const after = await levelKey();
check('leaving play restores the level as edited', after === before, `${before.split('\n').length} -> ${after.split('\n').length}`);
const stubsAfter = await ev(() => window.__octabrix.jointStubs());
const back = matchStubs(stubsEdit2, stubsAfter);
check('leaving play restores the stubs (same list as before play)', back.miss.length === 0 && back.extra.length === 0, `${stubsEdit2.length} -> ${stubsAfter.length}`);
const idleAfter = await ev(() => ({ busy: window.__octabrix.physics.busy, ready: window.__octabrix.phys.ready() }));
check('physics is off in edit mode', !idleAfter.busy && !idleAfter.ready, JSON.stringify(idleAfter));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
const failed = out.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : `all ${out.length} passed`);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
