// Headless test of the 0.2-stud fine grid (docs/research/fine-grid.md), through the window.__octabrix
// hooks in a headless browser (no desktop input; the gamepad API is stubbed out):
//  - T tips a 2x4 brick onto its side: it places exactly on the grid, 1.2 x 5 plates x 4, studs on
//    its side; Shift+T the other way; four presses come back upright;
//  - studs (the chunk stud lists and the 3D studs near the camera) stand on tipped faces;
//  - a tipped brick snaps stud to inlet against an upright brick's studded side, also when that
//    brick sits off the whole-stud grid, and the two connect (rigid);
//  - Y flips a slope upside down: it renders and the player stands on its flat top (once its bottom);
//  - every existing test world converts from level format v1 to v2 exactly (binary and JSON);
//  - v2 saves and loads fine-grid levels exactly;
//  - physics: a tipped loose brick falls, and holds when welded or stud-joined by its side;
//  - performance numbers: the Castle template and a 400-brick loose wall (aligned and offset).
// Writes review renders to review/renders/grid/.
//
//   npx vite build --outDir dist-g && OCTABRIX_DIST=dist-g OCTABRIX_PORT=6601 node scripts/gridtest.mjs [renderDir]
//   OCTABRIX_PERF_ONLY=1 runs only the performance part (it also runs against builds without the fine grid).
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/grid');
mkdirSync(outDir, { recursive: true });
const perfOnly = process.env.OCTABRIX_PERF_ONLY === '1';
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 6601);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
// a real gamepad may be plugged into this machine: the page sees none
await page.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [null, null, null, null] });
});
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const shot = async (name) => {
  await idle();
  await frames(6);
  await page.screenshot({ path: `${outDir}/${name}.png` });
};
const ev = (fn, arg) => page.evaluate(fn, arg);
const idle = () => page.waitForFunction(() => window.__octabrix.idle, null, { timeout: 60000 });

await page.goto(`${base}?cam=0,60,0,0,-89&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

const out = [];
const check = (name, ok, info = '') => {
  out.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
};
const S = { smooth: 0, studs: 1, inlet: 2, weld: 3 };
const F = { PX: 0, NX: 1, PY: 2, NY: 3, PZ: 4, NZ: 5 };

// in-page helpers: the newest brick, a clean level, the status bar
await ev(() => {
  // surface and face numbers, as in Node above (page functions see these)
  window.S = { smooth: 0, studs: 1, inlet: 2, weld: 3 };
  window.F = { PX: 0, NX: 1, PY: 2, NY: 3, PZ: 4, NZ: 5 };
  window.__g = {
    newest: () => {
      const o = window.__octabrix;
      const id = Math.max(...o.world.bricks.keys());
      const b = o.world.bricks.get(id);
      return { ...b, surfaces: [...b.surfaces] };
    },
    status: () => document.querySelector('#statusbar .left')?.textContent ?? '',
    onGrid: (b) => [b.x * 5, b.y * 2, b.z * 5, b.sx * 5, b.sy * 2, b.sz * 5].every((v) => Math.abs(v - Math.round(v)) < 1e-9),
    clickAt: (x, y, z) => {
      const o = window.__octabrix;
      const [px, py] = o.project(x, y, z);
      o.click(px, py);
    },
  };
});

if (!perfOnly) {
  // ---- v1 -> v2: every existing test world converts exactly ------------------------------------
  const conv = await ev(async () => {
    const o = window.__octabrix;
    const Fm = o.levelFormat;
    const World = o.world.constructor;
    const key = (w) =>
      [...w.bricks.values()]
        .map((b) => JSON.stringify({ ...b, id: 0, opacity: Math.round(b.opacity * 255) }))
        .sort()
        .join('\n');
    const rk = (w) => JSON.stringify(w.rules) + JSON.stringify(w.settings) + JSON.stringify(w.npcSettings) + JSON.stringify(w.palette);
    const v1json = (w) => JSON.stringify({ format: 'octabrix-level', version: 1, palette: w.palette, rules: w.rules, settings: w.settings, bricks: [...w.bricks.values()].map(({ id: _id, ...d }) => d) });
    const worlds = [['startup test world', o.world]];
    for (const t of o.templates.list) worlds.push([`template ${t.id}`, t.build({ size: 128, color: 9, seed: 1 })]);
    const veh = new World();
    let ox = 0;
    for (const id of ['car', 'plane', 'boat']) {
      for (const b of o.phys.template(id)) veh.add({ ...b, x: b.x + ox, y: b.y + 1, z: b.z });
      ox += 40;
    }
    worlds.push(['vehicle templates', veh]);
    o.resetLevel();
    worlds.push(['empty baseplate (resetLevel)', o.world]);
    const res = [];
    for (const [name, w] of worlds) {
      const k = key(w);
      const b1 = await Fm.saveBinary(w, 1);
      const w1 = await Fm.loadBinary(b1);
      const b2 = await Fm.saveBinary(w1);
      const w2 = await Fm.loadBinary(b2);
      const j1 = Fm.fromJSON(v1json(w));
      const j2 = Fm.fromJSON(Fm.toJSON(w1));
      res.push({
        name,
        n: w.bricks.size,
        ver: [b1[4], b2[4]],
        v1: key(w1) === k && rk(w1) === rk(w),
        v2: key(w2) === k && rk(w2) === rk(w),
        j1: key(j1) === k,
        j2: key(j2) === k && JSON.parse(Fm.toJSON(w1)).version === 2,
        bytes: [b1.length, b2.length],
      });
    }
    return res;
  });
  for (const r of conv)
    check(`v1 -> v2 converts exactly: ${r.name}`, r.ver[0] === 1 && r.ver[1] === 2 && r.v1 && r.v2 && r.j1 && r.j2 && r.n > 0, `${r.n} bricks, v1 ${r.bytes[0]} B -> v2 ${r.bytes[1]} B, bin ${r.v1}/${r.v2} json ${r.j1}/${r.j2}`);

  // ---- T tips a 2x4 brick onto its side --------------------------------------------------------
  await ev(() => window.__octabrix.resetLevel());
  await idle();
  const tip = await ev(() => {
    const o = window.__octabrix;
    const g = window.__g;
    o.setTool('place');
    o.build.set({ preset: 'brick', type: 'brick', sx: 2, sy: 3, sz: 4, color: 4 });
    o.tools.panelChanged();
    o.setCam(12, 9, 24, 0, -30);
    o.pressKey('KeyT');
    const status = g.status();
    g.clickAt(10.5, 0.4, 10.5);
    const a = g.newest();
    // Shift+T from upright: the other side
    o.pressKey('KeyT');
    o.pressKey('KeyT');
    o.pressKey('KeyT'); // four in all: upright again
    g.clickAt(20.5, 0.4, 10.5);
    const up = g.newest();
    o.pressKey('KeyT', true);
    g.clickAt(30.5, 0.4, 10.5);
    const back = g.newest();
    // a plate tipped and back again is a plate once more
    o.pressKey('KeyT'); // undo the Shift+T: upright
    o.build.set({ preset: 'plate', type: 'plate', sx: 2, sy: 1, sz: 4 });
    o.tools.panelChanged();
    o.pressKey('KeyT');
    g.clickAt(40.5, 0.4, 10.5);
    const plateTipped = g.newest();
    o.pressKey('KeyT', true);
    g.clickAt(50.5, 0.4, 10.5);
    const plateUp = g.newest();
    const free = (b) => o.world.fits({ x: b.x, y: b.y, z: b.z, fx: 0.2, fy: 0.5, fz: 0.2 }) === false;
    return { status, a, up, back, plateTipped, plateUp, onGrid: [a, back, plateTipped].map(g.onGrid), occupied: free(a), stats: o.gridStats() };
  });
  const a = tip.a;
  check('T tips the 2x4 brick onto its side (status names it)', /Tipped/.test(tip.status), tip.status);
  check('the tipped 2x4 is 1.2 x 5 plates x 4 studs, a box with no tilt', a.type === 'brick' && Math.abs(a.sx - 1.2) < 1e-9 && a.sy === 5 && a.sz === 4 && !a.tilt && a.rot === 0, `${a.sx} x ${a.sy} x ${a.sz} rot ${a.rot} tilt ${a.tilt}`);
  check('it sits exactly on the grid, on the baseplate', tip.onGrid[0] && a.y === 1 && Number.isInteger(a.x) && Number.isInteger(a.z) && tip.occupied, `at ${a.x},${a.y},${a.z}`);
  check('its studs moved to the -X side, inlets to +X, the rest smooth', a.surfaces[F.NX] === S.studs && a.surfaces[F.PX] === S.inlet && a.surfaces[F.PY] === S.smooth && a.surfaces[F.NY] === S.smooth, a.surfaces.join(','));
  check('four presses of T bring it back upright (2 x 3 x 4, studs on top)', tip.up.sx === 2 && tip.up.sy === 3 && tip.up.sz === 4 && tip.up.surfaces[F.PY] === S.studs && tip.up.surfaces[F.NY] === S.inlet, `${tip.up.sx}x${tip.up.sy}x${tip.up.sz} ${tip.up.surfaces}`);
  check('Shift+T tips the other way (studs to +X)', tip.back.surfaces[F.PX] === S.studs && tip.back.surfaces[F.NX] === S.inlet && Math.abs(tip.back.sx - 1.2) < 1e-9, tip.back.surfaces.join(','));
  check('a tipped plate becomes a brick 0.4 studs thick; upright again it is a plate', tip.plateTipped.type === 'brick' && Math.abs(tip.plateTipped.sx - 0.4) < 1e-9 && tip.plateTipped.sy === 5 && tip.plateUp.type === 'plate' && tip.plateUp.sy === 1, `${tip.plateTipped.type} ${tip.plateTipped.sx}x${tip.plateTipped.sy}x${tip.plateTipped.sz}, then ${tip.plateUp.type}`);
  check('the tipped pieces leave partly covered cells only along their thin sides', tip.stats.partialCells > 0 && tip.stats.partialCells <= 60, JSON.stringify(tip.stats));

  // ---- studs on tipped faces: the chunk stud lists and the 3D studs ---------------------------
  await frames(4);
  await idle();
  const studs = await ev((a) => {
    const o = window.__octabrix;
    const mine = o.studEntries().filter((s) => s[0] > a.x - 0.01 && s[0] < a.x + 1.21 && s[2] > a.z && s[2] < a.z + 4 && s[1] > 0.4 && s[1] < 2.4);
    return { n: mine.length, faces: [...new Set(mine.map((s) => s[3]))], xs: [...new Set(mine.map((s) => s[0].toFixed(2)))], ys: [...new Set(mine.map((s) => s[1].toFixed(2)))].sort() };
  }, a);
  check('the tipped brick lists 8 studs on its -X face (4 along, 2 up)', studs.n === 8 && studs.faces.length === 1 && studs.faces[0] === F.NX && studs.xs.length === 1 && Number(studs.xs[0]) === a.x, JSON.stringify(studs));
  check('its studs sit one stud apart up the side (0.9 and 1.9 above the ground)', studs.ys.join(',') === '0.90,1.90', studs.ys.join(','));
  await ev((a) => window.__octabrix.setCam(a.x - 3.2, 1.6, a.z + 2, 90, -5), a);
  await frames(8);
  const near = await ev((a) => {
    const o = window.__octabrix;
    const all = o.nearStudsDrawn().flatMap((l) => l.ups);
    const mine = all.filter((u) => Math.abs(u[3] - a.x) < 0.01 && u[5] > a.z && u[5] < a.z + 4);
    return { drawn: all.length, mine: mine.length, sideways: mine.filter((u) => u[0] < -0.99 && Math.abs(u[1]) < 0.01).length };
  }, a);
  check('3D studs near the camera stand on the tipped face, pointing -X', near.mine === 8 && near.sideways === 8, JSON.stringify(near));
  await shot('tipped_studs_closeup');

  // ---- stud to inlet: a tipped brick against an upright brick's studded side ---------------------
  const snap = await ev(() => {
    const o = window.__octabrix;
    const g = window.__g;
    const put = (d) => o.session.place([{ type: 'brick', rot: 0, color: 21, opacity: 1, locked: false, ...d }])[0];
    // upright 2 x 6 plates x 4, studs on top and on its +X side; one on the whole grid, one 0.4 off in z
    const A = put({ x: 10, y: 1, z: 30, sx: 2, sy: 6, sz: 4, surfaces: [S.studs, 0, S.studs, S.inlet, 0, 0] });
    const A2 = put({ x: 30, y: 1, z: 30.4, sx: 2, sy: 6, sz: 4, surfaces: [S.studs, 0, S.studs, S.inlet, 0, 0] });
    o.setTool('place');
    o.build.set({ preset: 'brick', type: 'brick', sx: 2, sy: 3, sz: 4, color: 1 });
    o.tools.panelChanged();
    o.pressKey('KeyT', true); // studs to +X, inlets to -X
    o.setCam(20, 3, 40, 40, -10);
    g.clickAt(12, 1.9, 31.7);
    const B = g.newest();
    o.setCam(40, 3, 40, 40, -10);
    g.clickAt(32, 1.9, 32.1);
    const B2 = g.newest();
    const edges = (id) => o.phys.edgesOf(id);
    o.pressKey('KeyT'); // upright again for later
    return { A, A2, B, B2, eA: edges(A.id), eA2: edges(A2.id) };
  }).catch((e) => ({ err: String(e) }));
  if (snap.err) check('stud-to-inlet setup ran', false, snap.err);
  else {
    const { A, A2, B, B2 } = snap;
    const lat = (b, ref) => ({ dy: (b.y - ref.y) / 2.5, dz: b.z - ref.z });
    const l1 = lat(B, A);
    const l2 = lat(B2, A2);
    check('a tipped brick (inlets to -X) placed on a studded side sits flush against it', B.id !== A.id && B.x === A.x + 2 && B.surfaces[F.NX] === S.inlet && Math.abs(B.sx - 1.2) < 1e-9, `B at ${B.x},${B.y},${B.z} ${B.surfaces}`);
    check('its inlets line up with the studs: whole studs up and along from the upright brick', Number.isInteger(Math.round(l1.dy * 1e6) / 1e6) && Number.isInteger(l1.dz), JSON.stringify(l1));
    check('the same against a brick 0.4 studs off the whole grid (snaps to that brick, not the world)', B2.x === A2.x + 2 && Math.abs(l2.dy - Math.round(l2.dy)) < 1e-9 && Math.abs(l2.dz - Math.round(l2.dz)) < 1e-9 && Math.abs(B2.z - Math.round(B2.z) - 0.4) < 1e-9, `B2 at ${B2.x},${B2.y},${B2.z}; ${JSON.stringify(l2)}`);
    check('stud and inlet across the side make a rigid connection', snap.eA.some((e) => e.b === B.id && e.kind === 'rigid') && snap.eA2.some((e) => e.b === B2.id && e.kind === 'rigid'), JSON.stringify(snap.eA.map((e) => [e.b, e.kind])));
    await ev(() => window.__octabrix.setCam(20, 5, 42, 35, -12));
    await shot('tipped_snap_to_side_studs');
  }

  // ---- Y flips a slope upside down: renders, the player stands on it ------------------------------
  const flip = await ev(() => {
    const o = window.__octabrix;
    const g = window.__g;
    o.setTool('place');
    o.build.set({ preset: 'slope', type: 'slope', sx: 4, sy: 6, sz: 4, color: 5 });
    o.tools.panelChanged();
    o.setCam(52, 10, -8, 0, -35);
    o.pressKey('KeyY');
    const status = g.status();
    g.clickAt(52.5, 0.4, -19.5);
    return { s: g.newest(), status };
  });
  const sl = flip.s;
  await frames(4);
  check('Y flips the slope upside down (tilt 2, high side still at the back)', sl.type === 'slope' && sl.tilt === 2 && sl.rot === 0 && /Flipped/.test(flip.status), `tilt ${sl.tilt} rot ${sl.rot} "${flip.status}"`);
  check('the inverted slope sits on the grid, 4 x 6 plates x 4', sl.y === 1 && sl.sx === 4 && sl.sy === 6 && sl.sz === 4 && Number.isInteger(sl.x), `${sl.x},${sl.y},${sl.z}`);
  await idle();
  // read the rendered colour of the top face from above: it is lit (not black), drawn with its paint
  const px = await ev(async (sl) => {
    const o = window.__octabrix;
    o.setCam(sl.x + 2, 8, sl.z + 7, 0, -38);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const cv = document.getElementById('view');
    const tmp = document.createElement('canvas');
    tmp.width = cv.width;
    tmp.height = cv.height;
    const g2 = tmp.getContext('2d');
    g2.drawImage(cv, 0, 0);
    const k = cv.width / cv.getBoundingClientRect().width;
    const at = (x, y, z) => {
      const [sx, sy] = o.project(x, y, z);
      return [...g2.getImageData(Math.round(sx * k), Math.round(sy * k), 1, 1).data].slice(0, 3);
    };
    // the top face centre
    return { top: at(sl.x + 2, 2.8, sl.z + 1.5), pal: o.world.palette[sl.color].rgb };
  }, sl);
  const lum = (c) => c[0] + c[1] + c[2];
  check('the inverted slope renders its flat top lit, in its paint', lum(px.top) > 120 && px.top[0] > px.top[2], `top rgb ${px.top} paint ${px.pal}`);
  await ev((sl) => {
    const o = window.__octabrix;
    o.setTool('move');
    o.tools.hidePreviews();
    o.setCam(sl.x + 10, 2.5, sl.z + 9, 50, -6);
  }, sl);
  await shot('inverted_slope');
  const stand = await ev(async (sl) => {
    const o = window.__octabrix;
    o.play(true);
    o.freeze(true);
    o.teleport(sl.x + 2, 6, sl.z + 2);
    o.stepFrames(90);
    const s1 = o.playState();
    o.play(false);
    return { pos: s1.pos, grounded: s1.grounded };
  }, sl);
  check('the player stands on the inverted slope\'s flat top (2.8 up)', stand.grounded && Math.abs(stand.pos[1] - 2.8) < 0.02, `y=${stand.pos[1].toFixed(3)} grounded=${stand.grounded}`);

  // ---- v2 saves and loads fine-grid levels exactly ----------------------------------------------
  const v2 = await ev(async () => {
    const o = window.__octabrix;
    const put = (d) => o.session.place([{ rot: 0, opacity: 1, locked: false, color: 3, surfaces: [0, 0, 1, 2, 0, 0], ...d }]);
    // every orientation of a slope and a wheel, odd sizes and positions, specials and motors
    for (let t = 0; t < 6; t++) for (let r = 0; r < 4; r++) if (!put({ type: 'slope', x: -60 + r * 6 + 0.2 * t, y: 1 + t * 10 + 0.5, z: -50 + 0.4 * r, sx: 2, sy: 3, sz: 3, rot: r, tilt: t || undefined })) throw new Error(`slope ${t} ${r} blocked`);
    for (let t = 0; t < 6; t++) if (!put({ type: 'wheel', x: -20 + t * 6, y: 1, z: -50, sx: 1, sy: 5, sz: 2, rot: 1, tilt: t || undefined })) throw new Error(`wheel ${t} blocked`);
    put({ type: 'brick', x: 0.2, y: 1.5, z: -40.6, sx: 1.2, sy: 2.5, sz: 3.4, surfaces: [1, 2, 0, 0, 3, 5], motor: [4, 4, 4, 4, 4, -2] });
    put({ type: 'brick', x: 3, y: 1, z: -40, sx: 2, sy: 3, sz: 2, kind: 'lava', props: { damage: 30 }, color: 7 });
    put({ type: 'ball', x: 8.4, y: 1, z: -40, sx: 2, sy: 5, sz: 2, rot: 2, tilt: 3 });
    const r = await o.roundTrip();
    const bin = await o.levelFormat.saveBinary(o.world);
    const tilted = [...o.world.bricks.values()].filter((b) => b.tilt).length;
    return { ...r, version: bin[4] | (bin[5] << 8), tilted };
  });
  check('v2 binary and JSON round trips of a fine-grid level are exact (24 slope and 6 wheel orientations, fifths, specials, motors)', v2.binaryOk && v2.jsonOk && v2.version === 2 && v2.tilted >= 26, JSON.stringify(v2));

  // ---- physics: a tipped brick falls, welds, holds by its side studs -------------------------------
  await ev(() => window.__octabrix.resetLevel());
  await idle();
  const ph = await ev(async () => {
    const o = window.__octabrix;
    const put = (d) => o.session.place([{ type: 'brick', rot: 0, opacity: 1, locked: false, color: 21, ...d }])[0];
    const ids = {};
    // a tipped 2x4 (studs to -X), loose, in the air
    ids.fall = put({ x: 0, y: 30, z: 0, sx: 1.2, sy: 5, sz: 4, surfaces: [S.inlet, S.studs, 0, 0, 0, 0], anchored: false }).id;
    // an anchored post with a weld face, a loose tipped brick welded to it by its side
    ids.post = put({ x: 10, y: 10, z: 0, sx: 2, sy: 6, sz: 2, surfaces: [S.weld, 0, 0, 0, 0, 0], color: 17 }).id;
    ids.welded = put({ x: 12, y: 10, z: 0, sx: 1.2, sy: 5, sz: 2, surfaces: [0, S.smooth, 0, 0, 0, 0], anchored: false }).id;
    // an anchored post with side studs, a loose tipped brick held by its inlets (0.4 above the post's bottom: off the whole grid)
    ids.post2 = put({ x: 20, y: 10, z: 0, sx: 2, sy: 6, sz: 2, surfaces: [S.studs, 0, 0, 0, 0, 0], color: 17 }).id;
    ids.studded = put({ x: 22, y: 10, z: 0, sx: 1.2, sy: 5, sz: 2, surfaces: [S.studs, S.inlet, 0, 0, 0, 0], anchored: false }).id;
    // and one with smooth faces against the same kind of post: no joint, it falls
    ids.post3 = put({ x: 30, y: 10, z: 0, sx: 2, sy: 6, sz: 2, surfaces: [S.smooth, 0, 0, 0, 0, 0], color: 17 }).id;
    ids.slides = put({ x: 32, y: 10, z: 0, sx: 1.2, sy: 5, sz: 2, surfaces: [0, 0, 0, 0, 0, 0], anchored: false }).id;
    const before = [...o.world.bricks.values()].map((b) => JSON.stringify(b)).sort().join('\n');
    o.play(true);
    o.freeze(true);
    o.teleport(-30, 0.4, -30);
    for (let i = 0; i < 300 && !o.phys.ready(); i++) await new Promise((r) => setTimeout(r, 50));
    const P = (id) => o.phys.brickPos(id);
    const start = { fall: P(ids.fall), welded: P(ids.welded), studded: P(ids.studded), slides: P(ids.slides) };
    o.phys.simulate(3);
    const end = { fall: P(ids.fall), welded: P(ids.welded), studded: P(ids.studded), slides: P(ids.slides) };
    o.play(false);
    const after = [...o.world.bricks.values()].map((b) => JSON.stringify(b)).sort().join('\n');
    return { start, end, restored: before === after };
  });
  check('a tipped loose brick becomes a moving body and falls to the ground', ph.start.fall?.moving && ph.end.fall.pos[1] < 3 && ph.end.fall.pos[1] > 0.5, `y ${ph.start.fall?.pos[1].toFixed(2)} -> ${ph.end.fall?.pos[1].toFixed(2)}`);
  check('a tipped loose brick welded by its side to an anchored post holds still', ph.start.welded && !ph.start.welded.moving && Math.abs(ph.end.welded.pos[1] - ph.start.welded.pos[1]) < 0.01, JSON.stringify(ph.end.welded));
  check('a tipped loose brick on a post\'s side studs (by its inlets) holds still', ph.start.studded && !ph.start.studded.moving && Math.abs(ph.end.studded.pos[1] - ph.start.studded.pos[1]) < 0.01, JSON.stringify(ph.end.studded));
  check('without a joint the same tipped brick drops', ph.start.slides?.moving && ph.end.slides.pos[1] < ph.start.slides.pos[1] - 2, `y ${ph.start.slides?.pos[1].toFixed(2)} -> ${ph.end.slides?.pos[1].toFixed(2)}`);
  check('leaving play restores the level exactly', ph.restored);

  // ---- review renders: tipped bricks, an inverted-slope arch, a sideways stud wall -----------------
  await ev(() => window.__octabrix.resetLevel());
  await ev(() => {
    const o = window.__octabrix;
    const put = (d) => o.session.place([{ rot: 0, opacity: 1, locked: false, ...d }]);
    const box = (x, y, z, sx, sy, sz, color, surfaces = [0, 0, 1, 2, 0, 0]) => put({ type: 'brick', x, y, z, sx, sy, sz, color, surfaces });
    // tipped bricks: on each side, upside down, a tipped plate, a sideways slope, a wheel on its back
    box(0, 1, 0, 1.2, 5, 4, 4, [2, 1, 0, 0, 0, 0]);
    box(3, 1, 0, 1.2, 5, 4, 23, [1, 2, 0, 0, 0, 0]);
    box(6, 1, 0, 2, 3, 4, 5, [0, 0, 2, 1, 0, 0]);
    box(10, 1, 0, 0.4, 5, 4, 1, [2, 1, 0, 0, 0, 0]);
    box(12, 1, 0, 4, 5, 1.2, 24, [0, 0, 0, 0, 1, 2]);
    put({ type: 'slope', x: 0, y: 1, z: 6, sx: 2, sy: 3, sz: 2, rot: 0, tilt: 1, color: 21, surfaces: [0, 0, 1, 2, 0, 0] });
    put({ type: 'slope', x: 4, y: 1, z: 6, sx: 2, sy: 3, sz: 2, rot: 0, tilt: 2, color: 5, surfaces: [0, 0, 1, 2, 0, 0] });
    put({ type: 'slope', x: 8, y: 1, z: 6, sx: 2, sy: 3, sz: 2, rot: 1, tilt: 4, color: 16, surfaces: [0, 0, 1, 2, 0, 0] });
    put({ type: 'wheel', x: 12, y: 1, z: 6, sx: 1, sy: 10, sz: 4, rot: 0, tilt: 1, color: 1, surfaces: [4, 4, 0, 0, 0, 0] });
    // arch: two pillars, inverted slopes against their inner sides, a lintel across
    box(-30, 1, 0, 2, 15, 4, 17);
    box(-20, 1, 0, 2, 15, 4, 17);
    put({ type: 'slope', x: -28, y: 10, z: 0, sx: 4, sy: 6, sz: 3, rot: 3, tilt: 2, color: 21, surfaces: [0, 0, 1, 2, 0, 0] });
    put({ type: 'slope', x: -25, y: 10, z: 0, sx: 4, sy: 6, sz: 3, rot: 1, tilt: 2, color: 21, surfaces: [0, 0, 1, 2, 0, 0] });
    box(-30, 16, 0, 12, 3, 4, 17);
    // a sideways stud wall: tipped 4-long bricks stacked with studs facing +Z, a tipped slope cap
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) box(-30 + i * 4, 1 + j * 5, 30, 4, 5, 1.2, [1, 4, 23, 24][(i + j) % 4], [0, 0, 0, 0, 1, 2]);
    put({ type: 'slope', x: -14, y: 1, z: 30, sx: 2, sy: 3, sz: 3, rot: 0, tilt: 4, color: 5, surfaces: [0, 0, 1, 2, 0, 0] });
    o.setTool('move');
    o.tools.hidePreviews();
  });
  await ev(() => window.__octabrix.setCam(8, 7, 18, 0, -18));
  await shot('tipped_bricks');
  await ev(() => window.__octabrix.setCam(-24, 5, 16, 0, 2));
  await shot('inverted_slope_arch');
  await ev(() => window.__octabrix.setCam(-20, 6, 44, 10, -10));
  await shot('sideways_stud_wall');
}

// ---- performance: the Castle template and a 400-brick loose wall --------------------------------
const perf = await ev(async () => {
  const o = window.__octabrix;
  const now = () => performance.now();
  const heap = () => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0);
  const waitIdle = async () => {
    for (let i = 0; i < 2000; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      if (o.idle) return;
    }
  };
  const waitReady = async () => {
    for (let i = 0; i < 600 && !o.phys.ready(); i++) await new Promise((r) => setTimeout(r, 20));
  };
  const rng = (() => {
    let s = 12345;
    return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  })();
  const stats = () => (o.gridStats ? o.gridStats() : null);
  const fitsBench = (n = 20000) => {
    const t0 = now();
    let free = 0;
    for (let i = 0; i < n; i++) if (o.world.fits({ x: Math.floor(rng() * 120 - 60), y: Math.floor(rng() * 40), z: Math.floor(rng() * 120 - 60), fx: 2, fy: 3, fz: 4 })) free++;
    return { ms: +(now() - t0).toFixed(1), free };
  };
  const pickBench = (n = 2000) => {
    const R = o.THREE;
    const t0 = now();
    let hits = 0;
    for (let i = 0; i < n; i++) {
      o.setCam(rng() * 100 - 50, 30 + rng() * 20, rng() * 100 - 50, rng() * 360, -20 - rng() * 50);
      o.hover(100 + rng() * 760, 100 + rng() * 400);
    }
    void R;
    return { ms: +(now() - t0).toFixed(1), perPick: +((now() - t0) / n).toFixed(3), hits };
  };
  const res = {};
  // warm up physics (WASM) once
  o.resetLevel();
  await waitIdle();
  o.play(true);
  o.freeze(true);
  await waitReady();
  o.play(false);

  // Castle
  const t = o.templates.list.find((x) => x.id === 'castle');
  const h0 = heap();
  let t0 = now();
  const cw = t.build({ size: 128, color: 9, seed: 1 });
  const build = now() - t0;
  t0 = now();
  o.session.loadFrom(cw);
  const load = now() - t0;
  t0 = now();
  await waitIdle();
  const mesh = now() - t0;
  const h1 = heap();
  o.setTool('place');
  const fits = fitsBench();
  const pick = pickBench();
  t0 = now();
  o.play(true);
  o.freeze(true);
  await waitReady();
  const physStart = now() - t0;
  t0 = now();
  o.phys.simulate(1);
  const sim = now() - t0;
  o.play(false);
  res.castle = { bricks: o.world.bricks.size, grid: stats(), buildMs: +build.toFixed(0), loadMs: +load.toFixed(0), meshMs: +mesh.toFixed(0), heapMB: +(h1 - h0).toFixed(1), fits, pick, physStartMs: +physStart.toFixed(0), sim1sMs: +sim.toFixed(0) };

  // 400-brick loose wall: aligned, then every brick tipped and 0.2 off the whole grid
  const wall = async (fine) => {
    o.resetLevel();
    await waitIdle();
    const datas = [];
    for (let i = 0; i < 20; i++)
      for (let j = 0; j < 20; j++) {
        if (!fine) datas.push({ type: 'brick', x: -40 + i * 4 + (j % 2) * 2, y: 1 + j * 3, z: 0, sx: 4, sy: 3, sz: 2, rot: 0, color: 1 + ((i + j) % 8), opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false, anchored: false });
        // tipped 2x4s (studs to +Z), 0.2 off the whole grid, joined row to row by top studs as the aligned wall
        else datas.push({ type: 'brick', x: -40.2 + i * 4 + (j % 2) * 2, y: 1 + j * 5, z: 0.2, sx: 4, sy: 5, sz: 1.2, rot: 0, color: 1 + ((i + j) % 8), opacity: 1, surfaces: [0, 0, 1, 2, 1, 2], locked: false, anchored: false });
      }
    const h0 = heap();
    let t0 = now();
    const placed = o.session.place(datas);
    const place = now() - t0;
    t0 = now();
    await waitIdle();
    const mesh = now() - t0;
    const fits = fitsBench();
    t0 = now();
    o.play(true);
    o.freeze(true);
    await waitReady();
    const physStart = now() - t0;
    t0 = now();
    o.phys.simulate(1);
    const sim = now() - t0;
    const st = o.phys.stats();
    o.play(false);
    return { placed: placed ? placed.length : 0, grid: stats(), placeMs: +place.toFixed(0), meshMs: +mesh.toFixed(0), heapMB: +(heap() - h0).toFixed(1), fits, physStartMs: +physStart.toFixed(0), sim1sMs: +sim.toFixed(0), bodies: st.bodies };
  };
  res.wall = await wall(false);
  if (o.gridStats) res.wallFine = await wall(true);
  return res;
});
console.log('PERF ' + JSON.stringify(perf));
if (!perfOnly) {
  check('performance: Castle builds, meshes and starts physics', perf.castle.bricks > 1000 && perf.castle.grid?.partialCells === 0, JSON.stringify(perf.castle));
  check('performance: 400-brick loose wall (whole grid)', perf.wall.placed === 400 && perf.wall.grid?.partialCells === 0, JSON.stringify(perf.wall));
  // occupancy per wall brick: the aligned 4 x 2 x 3-plate bricks fill 24 cells each; the tipped ones
  // (4 x 1.2 x 5 plates, 0.2 off the grid) reach into 50 coarse cells, against 1200 cells on a naive 0.2 grid
  const per = (w) => (w.grid.cells - 16384 + w.grid.partialEntries) / 400;
  check('performance: 400 tipped bricks 0.2 off the whole grid: coarse cells plus fine boxes, about 50 entries a brick (naive 0.2 cells: 1200)', perf.wallFine.placed === 400 && per(perf.wallFine) <= 60, `${per(perf.wall)} entries/brick aligned, ${per(perf.wallFine)} offset; ` + JSON.stringify(perf.wallFine));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
}

await browser.close();
await server.close();
const failed = out.filter((r) => !r.ok);
console.log(failed.length ? `${failed.length} FAILED` : 'ALL PASSED');
process.exit(failed.length ? 1 : 0);
