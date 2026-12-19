// Animation review: renders contact sheets of every clip (stills posed through the
// window.__octabrix hooks in a headless browser, composited on an in-page canvas), runs the
// play-mode controller for the saber acrobatics, draws a jump-height chart (saber force jump vs
// the base jump) and prints controller checks. No desktop input is sent.
//
//   npm run build && node scripts/export-anim.mjs [outDir]   (default ../review/renders/animation)
//   OCTABRIX_DIST=dist-anim to serve another build folder.
//   OCTABRIX_ANIM_ONLY=staff renders only the double saber (staff) sheets and checks.
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/animation');
const ONLY = process.env.OCTABRIX_ANIM_ONLY ?? '';
const ALL = !ONLY;
mkdirSync(outDir, { recursive: true });
const executablePath = [process.env.OCTABRIX_BROWSER, 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port: 5186, strictPort: false }, logLevel: 'warn' });
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const CW = 240;
const CH = 300;
const page = await browser.newPage({ viewport: { width: CW, height: CH } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(`${server.resolvedUrls.local[0]}?cam=40,10,-30,0,-20&fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });

// helpers inside the page: camera framing and a spot of empty grass
await page.evaluate(() => {
  const o = window.__octabrix;
  const gx = 40;
  const gz = -44;
  const gy = o.world.groundHeight(gx - 3, gz - 3, gx + 3, gz + 3);
  window.__anim = {
    gx,
    gy,
    gz,
    /** Camera at azimuth az (0 = in front of a figure facing +Z, 90 = its +X side), elevation el. */
    view(tx, ty, tz, az, el, dist) {
      const r = Math.PI / 180;
      const cx = tx + dist * Math.sin(az * r) * Math.cos(el * r);
      const cy = ty + dist * Math.sin(el * r);
      const cz = tz + dist * Math.cos(az * r) * Math.cos(el * r);
      const dx = tx - cx;
      const dy = ty - cy;
      const dz = tz - cz;
      const yaw = Math.atan2(-dx, -dz) / r;
      const pitch = Math.asin(dy / Math.hypot(dx, dy, dz)) / r;
      o.setCam(cx, cy, cz, yaw, pitch);
    },
  };
});

const grab = async () => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
};

/** Pose a still and grab it. f = { clip, t, tool, stance, loco, locoT, dir, blades, az, el, dist, lift } */
async function still(f) {
  await page.evaluate((f) => {
    const o = window.__octabrix;
    const A = window.__anim;
    o.poseAt(f.clip, f.t, { tool: f.tool ?? null, stance: f.stance, loco: f.loco, locoT: f.locoT, dir: f.dir, blades: f.blades, at: [A.gx + 0.5, A.gy + (f.lift ?? 0), A.gz + 0.5, 0] });
    A.view(A.gx + 0.5, A.gy + (f.lift ?? 0) + 2.8, A.gz + 0.5, -(f.az ?? 40), // negative az = the figure's right (tool) side
      f.el ?? 12, f.dist ?? 9);
  }, f);
  return grab();
}

/** Labelled grid of frames: rows = [{ title, cells: [{ url, label }] }]. */
async function sheet(name, title, rows) {
  const url = await page.evaluate(
    async ({ title, rows, CW, CH }) => {
      const load = (src) => new Promise((r) => Object.assign(new Image(), { onload: function () { r(this); }, src }));
      const cols = Math.max(...rows.map((r) => r.cells.length));
      const head = 30;
      const rowTitle = 20;
      const lab = 18;
      const c = Object.assign(document.createElement('canvas'), { width: cols * CW, height: head + rows.length * (rowTitle + CH + lab) });
      const g = c.getContext('2d');
      g.fillStyle = '#c0c0c0';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#000';
      g.font = 'bold 17px "Comic Neue", "Comic Sans MS", cursive';
      g.fillText(title, 8, 21);
      let y = head;
      for (const row of rows) {
        g.font = 'bold 14px "Comic Neue", "Comic Sans MS", cursive';
        g.fillText(row.title ?? '', 8, y + 15);
        y += rowTitle;
        for (let i = 0; i < row.cells.length; i++) {
          const img = await load(row.cells[i].url);
          g.drawImage(img, i * CW, y, CW, CH);
          g.strokeStyle = '#808080';
          g.strokeRect(i * CW + 0.5, y + 0.5, CW - 1, CH - 1);
          g.fillStyle = '#000';
          g.font = '13px "Comic Neue", "Comic Sans MS", cursive';
          g.fillText(row.cells[i].label, i * CW + 6, y + CH + 13);
        }
        y += CH + lab;
      }
      return c.toDataURL('image/png');
    },
    { title, rows, CW, CH },
  );
  writeFileSync(`${outDir}/${name}`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(`wrote ${name}`);
}

const duration = (clip, opts = {}) => page.evaluate(({ clip, opts }) => window.__octabrix.poseAt(clip, 0, opts), { clip, opts });
/** n frames evenly over a clip (end included for one-shots, excluded for loops). */
async function clipRow(title, clip, opts, n = 8, loop = false) {
  const d = await duration(clip, { tool: opts.tool ?? null, stance: opts.stance });
  const cells = [];
  for (let i = 0; i < n; i++) {
    const t = loop ? (d * i) / n : (d * i) / (n - 1);
    cells.push({ url: await still({ ...opts, clip, t }), label: `${clip} ${(t * 1000).toFixed(0)} ms` });
  }
  return { title, cells };
}

// ---------------------------------------------------------------- posed clips
if (ALL) {
await sheet('sheet_idle.png', 'Idle (4.8 s loop), no tool and with sword', [
  await clipRow('no tool', 'idle', { az: 30 }, 8, true),
  await clipRow('sword hold', 'idle', { az: 30, tool: 'tool-sword' }, 8, true),
]);
await sheet('sheet_walk.png', 'Walk cycle (8 studs/s nominal)', [await clipRow('side', 'walk', { az: 90 }, 8, true), await clipRow('three-quarter', 'walk', { az: 35 }, 8, true)]);
await sheet('sheet_run.png', 'Run cycle (16 studs/s nominal)', [await clipRow('side', 'run', { az: 90 }, 8, true), await clipRow('with cutlass', 'run', { az: 35, tool: 'tool-cutlass' }, 8, true)]);
{
  const frames = [
    ['jump', 0], ['jump', 0.06], ['jump', 0.12], ['jump', 0.3], ['fall', 0.1], ['fall', 0.5], ['land', 0], ['land', 0.12],
  ];
  const cells = [];
  for (const [clip, t] of frames) cells.push({ url: await still({ clip, t, az: 60, lift: clip === 'land' ? 0 : 1 }), label: `${clip} ${(t * 1000).toFixed(0)} ms` });
  await sheet('sheet_jump.png', 'Jump: rise, fall, land', [{ title: 'base jump pose sequence', cells }]);
}
{
  const holds = [
    ['tool-sword', 'medium'], ['tool-cutlass', 'medium'], ['tool-hammer', 'medium'], ['tool-wrench', 'medium'],
    ['tool-beam-saber', 'fast'], ['tool-beam-saber', 'medium'], ['tool-beam-saber', 'strong'], ['tool-double-beam-saber', 'medium'],
    ['tool-megaphone-blaster', 'medium'], ['tool-rocket-launcher', 'medium'], ['build-place', 'medium'], ['build-delete', 'medium'],
  ];
  const cells = [];
  for (const [tool, stance] of holds) cells.push({ url: await still({ clip: 'idle', t: 0, tool, stance, az: 40 }), label: `${tool.replace(/^(tool|build)-/, '')}${tool === 'tool-beam-saber' ? ' ' + stance : ''}` });
  await sheet('sheet_holds.png', 'Tool holds per tool class', [{ title: 'melee / heavy / saber stances / double saber', cells: cells.slice(0, 8) }, { title: 'ranged / building tools', cells: cells.slice(8) }]);
}
for (const stance of ['fast', 'medium', 'strong']) {
  const o = { tool: 'tool-beam-saber', stance, az: 25, el: 14, dist: 10 };
  await sheet(`sheet_saber_stance_${stance}.png`, `Beam saber, ${stance} stance`, [
    // clip names are in the animation authoring frame (tool arm on +X), which is mirrored for a
    // right-handed figure, so strafe right picks the R_L clip and plays as a left-to-right sweep
    await clipRow('strafe right + attack: sweep left to right (clip saber-R_L)', 'saber-R_L', o),
    await clipRow('attack: overhead, top to bottom (clip saber-T_B)', 'saber-T_B', o),
    await clipRow('right + forward + attack: top left to bottom right (clip saber-TR_BL)', 'saber-TR_BL', o),
  ]);
}
await sheet('sheet_saber_spin.png', 'Beam saber jump attack: spinning slash', [
  await clipRow('three-quarter from above', 'saber-spin', { tool: 'tool-beam-saber', loco: 'fall', locoT: 0.2, az: 30, el: 35, dist: 10, lift: 1 }),
]);
for (const [clip, label] of [['slash', 'horizontal slash'], ['overhead', 'overhead chop'], ['lunge', 'thrust / lunge']]) {
  await sheet(`sheet_sword_${clip}.png`, `Melee: ${label}`, [
    await clipRow('sword', clip, { tool: 'tool-sword', az: 30, el: 12, dist: 10 }),
    await clipRow('hammer (heavy: 1.3x slower)', clip, { tool: 'tool-hammer', az: 70, el: 12, dist: 10 }),
  ]);
}
await sheet('sheet_blaster_recoil.png', 'Ranged recoil', [
  await clipRow('megaphone blaster', 'recoil', { tool: 'tool-megaphone-blaster', az: 70, el: 8 }),
  await clipRow('rocket launcher (bigger kick)', 'recoil', { tool: 'tool-rocket-launcher', az: 70, el: 8 }),
]);
await sheet('sheet_build_use.png', 'Building tool "use" gesture (play mode)', [
  await clipRow('trowel (Placer)', 'use', { tool: 'build-place', az: 60 }),
  await clipRow('paint roller (Painter)', 'use', { tool: 'build-paint', az: 60 }),
]);
}

// ---------------------------------------------------------------- simulated acrobatics
await page.evaluate(() => {
  const o = window.__octabrix;
  o.play(true);
  o.freeze(true);
});

/** Run the controller: hold `keys` and tap jump (or hold it), record until landed + `after` s. */
async function simulate(keys, holdJump, tool, after = 0.25) {
  return page.evaluate(
    ({ keys, holdJump, tool, after }) => {
      const o = window.__octabrix;
      const A = window.__anim;
      o.player.setHeldTool(tool);
      o.setPlayCam(Math.PI, -0.3); // camera behind a figure facing +Z
      o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0);
      o.setInput({ forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false });
      o.advance(0.1);
      o.setInput({ ...keys, jump: true });
      const out = [{ t: 0, y: 0, grounded: true, loco: 'idle' }];
      let t = 0;
      let landedAt = -1;
      for (let k = 0; k < 600; k++) {
        const s = o.advance(1 / 120);
        t += 1 / 120;
        if (!holdJump && k === 0) o.setInput({ jump: false });
        out.push({ t, y: s.pos[1] - A.gy, grounded: s.grounded, loco: s.loco });
        if (s.grounded && t > 0.05 && landedAt < 0) landedAt = t;
        if (landedAt >= 0 && t > landedAt + after) break;
      }
      o.setInput({ forward: false, back: false, left: false, right: false, jump: false });
      return { out, landedAt };
    },
    { keys, holdJump, tool, after },
  );
}

/** Re-run a jump and grab n frames spread over the flight, camera following the figure. */
async function acroRow(title, keys, az, n = 8) {
  const { landedAt } = await simulate(keys, false, 'tool-beam-saber');
  const total = landedAt + 0.2;
  await page.evaluate(
    ({ keys }) => {
      const o = window.__octabrix;
      const A = window.__anim;
      o.player.setHeldTool('tool-beam-saber');
      o.setPlayCam(Math.PI, -0.3);
      o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0);
      o.setInput({ forward: false, back: false, left: false, right: false, jump: false });
      o.advance(0.1);
      o.setInput({ ...keys, jump: true });
      o.advance(1 / 120);
      o.setInput({ jump: false });
      window.__acroT = 1 / 120;
    },
    { keys },
  );
  const cells = [];
  for (let i = 0; i < n; i++) {
    const target = (total * i) / (n - 1);
    const s = await page.evaluate(
      ({ target, az }) => {
        const o = window.__octabrix;
        const A = window.__anim;
        let s = o.playState();
        while (window.__acroT < target - 1e-6) {
          s = o.advance(1 / 120);
          window.__acroT += 1 / 120;
        }
        A.view(s.pos[0], A.gy + 2.8 + Math.max(0, s.pos[1] - A.gy) * 0.6, s.pos[2], az, 10, 15);
        return s;
      },
      { target, az },
    );
    cells.push({ url: await grab(), label: `${(target * 1000).toFixed(0)} ms h=${(s.pos[1] - (await page.evaluate(() => window.__anim.gy))).toFixed(1)} ${s.loco}` });
  }
  return { title, cells };
}

if (ALL) {
await sheet('sheet_saber_frontflip.png', 'Saber front flip (forward + jump tap), simulated', [await acroRow('side view', { forward: true }, 90)]);
await sheet('sheet_saber_backflip.png', 'Saber back flip (back + jump tap), simulated', [await acroRow('side view', { back: true }, 90)]);
await sheet('sheet_saber_cartwheel.png', 'Saber cartwheel (strafe right + jump tap), simulated', [await acroRow('from behind', { right: true }, 180), await acroRow('strafe left, from behind', { left: true }, 180)]);
}

// ---------------------------------------------------------------- jump chart + checks
if (ALL) {
const runs = {
  saberHold: await simulate({}, true, 'tool-beam-saber', 0),
  saberTap: await simulate({}, false, 'tool-beam-saber', 0),
  swordHold: await simulate({}, true, 'tool-sword', 0),
  swordTap: await simulate({}, false, 'tool-sword', 0),
};
const peak = (r) => Math.max(...r.out.map((p) => p.y));
const summary = Object.fromEntries(Object.entries(runs).map(([k, r]) => [k, { apex: +peak(r).toFixed(2), airtime: +r.landedAt.toFixed(3) }]));
console.log('jumps:', JSON.stringify(summary));

const chart = await page.evaluate(
  ({ runs, summary }) => {
    const W = 960;
    const Hh = 560;
    const c = Object.assign(document.createElement('canvas'), { width: W, height: Hh });
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, Hh);
    const L = 70;
    const R = 220;
    const T = 50;
    const B = 60;
    const tMax = Math.ceil(Math.max(...Object.values(runs).map((r) => r.landedAt)) * 4) / 4;
    const yMax = 18;
    const X = (t) => L + (t / tMax) * (W - L - R);
    const Y = (y) => Hh - B - (y / yMax) * (Hh - T - B);
    g.font = 'bold 18px "Comic Neue", "Comic Sans MS", cursive';
    g.fillStyle = '#191919';
    g.fillText('Jump height over time: beam saber (force jump) vs sword (base jump)', L, 30);
    // grid
    g.strokeStyle = '#e6e6e6';
    g.lineWidth = 1;
    g.font = '13px "Comic Neue", "Comic Sans MS", cursive';
    g.fillStyle = '#666666';
    for (let y = 0; y <= yMax; y += 3) {
      g.beginPath();
      g.moveTo(L, Y(y) + 0.5);
      g.lineTo(W - R, Y(y) + 0.5);
      g.stroke();
      g.fillText(`${y}`, L - 26, Y(y) + 4);
    }
    for (let t = 0; t <= tMax + 1e-6; t += 0.25) {
      g.fillText(t.toFixed(2), X(t) - 12, Hh - B + 18);
    }
    g.fillText('time since take-off (s)', L + (W - L - R) / 2 - 60, Hh - 18);
    g.save();
    g.translate(20, T + (Hh - T - B) / 2 + 60);
    g.rotate(-Math.PI / 2);
    g.fillText('height above take-off (studs)', 0, 0);
    g.restore();
    g.strokeStyle = '#999999';
    g.beginPath();
    g.moveTo(L, Y(0) + 0.5);
    g.lineTo(W - R, Y(0) + 0.5);
    g.stroke();
    const series = [
      ['saberHold', '#257de0', [], 'saber, jump held'],
      ['saberTap', '#257de0', [7, 5], 'saber, jump tapped'],
      ['swordHold', '#f47230', [], 'sword, jump held'],
      ['swordTap', '#f47230', [7, 5], 'sword, jump tapped'],
    ];
    for (const [key, col, dash] of series) {
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.setLineDash(dash);
      g.beginPath();
      runs[key].out.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.y)) : g.moveTo(X(p.t), Y(p.y))));
      g.stroke();
    }
    g.setLineDash([]);
    // legend with values
    let ly = T + 10;
    for (const [key, col, dash, label] of series) {
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.setLineDash(dash);
      g.beginPath();
      g.moveTo(W - R + 16, ly);
      g.lineTo(W - R + 46, ly);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#191919';
      g.font = '14px "Comic Neue", "Comic Sans MS", cursive';
      g.fillText(label, W - R + 52, ly + 4);
      g.fillStyle = '#666666';
      g.font = '12px "Comic Neue", "Comic Sans MS", cursive';
      g.fillText(`apex ${summary[key].apex} studs, ${summary[key].airtime} s`, W - R + 52, ly + 20);
      ly += 46;
    }
    g.fillStyle = '#666666';
    g.font = '12px "Comic Neue", "Comic Sans MS", cursive';
    g.fillText('Figure height: 5.17 studs.', W - R + 16, ly + 10);
    g.fillText('Sword: held and tapped are the', W - R + 16, ly + 28);
    g.fillText('same curve (no float).', W - R + 16, ly + 44);
    return c.toDataURL('image/png');
  },
  { runs, summary },
);
writeFileSync(`${outDir}/chart_jump_height.png`, Buffer.from(chart.split(',')[1], 'base64'));
console.log('wrote chart_jump_height.png');
}

// controller checks: walking, step-up, walls, flips land upright
const checks = !ALL ? [] : await page.evaluate(() => {
  const o = window.__octabrix;
  const A = window.__anim;
  const out = [];
  const check = (name, ok, info = '') => out.push({ name, ok: !!ok, info });
  const reset = (tool = null) => {
    o.player.setHeldTool(tool);
    o.setPlayCam(Math.PI, -0.3);
    o.setInput({ forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false });
    o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0);
    o.advance(0.1);
  };
  reset();
  o.setInput({ forward: true });
  let s = o.advance(1);
  check('walk forward 1 s', s.grounded && Math.abs(s.pos[2] - (A.gz + 0.5) - 16) < 1.5 && s.loco === 'run', `dz=${(s.pos[2] - A.gz - 0.5).toFixed(2)} loco=${s.loco}`);
  check('faces the move direction', Math.abs(s.facing) < 0.05, `facing=${s.facing.toFixed(3)}`);
  // a plate ahead: step up; a 2-brick wall: blocked
  const py = Math.round(A.gy / 0.4);
  o.session.place([
    { type: 'plate', x: A.gx - 3, y: py, z: A.gz + 4, sx: 7, sy: 1, sz: 4, rot: 0, color: 4, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false },
    { type: 'brick', x: A.gx - 3, y: py, z: A.gz + 12, sx: 7, sy: 6, sz: 1, rot: 0, color: 6, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false },
  ]);
  reset();
  o.setInput({ forward: true });
  s = o.advance(0.35);
  check('steps up one plate', s.grounded && Math.abs(s.pos[1] - (A.gy + 0.4)) < 1e-3, `y-ground=${(s.pos[1] - A.gy).toFixed(3)}`);
  s = o.advance(0.3);
  check('walks back down off the plate', s.grounded && Math.abs(s.pos[1] - A.gy) < 1e-3, `y-ground=${(s.pos[1] - A.gy).toFixed(3)} z=${(s.pos[2] - A.gz).toFixed(2)}`);
  s = o.advance(1.0);
  check('wall blocks', Math.abs(s.pos[2] + 0.95 - (A.gz + 12)) < 0.01, `front=${(s.pos[2] + 0.95 - A.gz).toFixed(3)} wall at 12`);
  o.session.undo();
  // flips land upright
  for (const [name, keys] of [['frontflip', { forward: true }], ['backflip', { back: true }], ['cartwheel', { right: true }]]) {
    reset('tool-beam-saber');
    o.setInput({ ...keys, jump: true });
    o.advance(1 / 120);
    o.setInput({ jump: false });
    let sawFlip = false;
    for (let k = 0; k < 240; k++) {
      s = o.advance(1 / 120);
      if (s.loco === name) sawFlip = true;
      if (s.grounded && k > 5) break;
    }
    o.setInput({ forward: false, back: false, left: false, right: false });
    s = o.advance(0.4);
    const q = o.player.body.quaternion;
    check(`${name} plays and lands upright`, sawFlip && Math.abs(q.w) > 0.999 && s.grounded, `sawFlip=${sawFlip} body q.w=${q.w.toFixed(4)}`);
  }
  // attacks start the right clips
  reset('tool-beam-saber');
  o.setStance('strong');
  o.setInput({ right: true, attack: true });
  s = o.advance(1 / 60);
  // right-handed figures are the mirrored authoring frame: strafe right = clip R_L (sweeps left to right)
  check('saber strafe-right attack = R_L clip', s.action === 'saber-R_L', s.action);
  o.setInput({ right: false, attack: false });
  o.advance(1.2);
  o.setInput({ jump: true });
  o.advance(0.2);
  o.setInput({ attack: true });
  s = o.advance(1 / 60);
  check('saber jump attack = spin', s.action === 'saber-spin', s.action);
  o.setInput({ attack: false, jump: false });
  o.setStance('medium');
  o.advance(1.5);
  reset('tool-megaphone-blaster');
  o.setInput({ attack: true });
  s = o.advance(1 / 60);
  check('blaster fires recoil', s.action === 'recoil', s.action);
  o.setInput({ attack: false });
  return out;
});
await staffSection();

// a play-mode view with the hotbar, a building tool in hand
if (ALL) {
await page.setViewportSize({ width: 1024, height: 640 });
await page.evaluate(() => {
  const o = window.__octabrix;
  const A = window.__anim;
  o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0.6);
  o.selectSlot('place');
  o.setPlayCam(Math.PI + 0.9, -0.25, 16);
  o.freeze(false);
});
await page.evaluate(() => new Promise((r) => setTimeout(r, 600)));
await page.screenshot({ path: `${outDir}/play_mode_hotbar.png` });
console.log('wrote play_mode_hotbar.png');
}

let failed = 0;
for (const r of checks) {
  if (!r.ok) failed++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? '  (' + r.info + ')' : ''}`);
}
if (errors.length) console.log('--- console errors ---\n' + [...new Set(errors)].join('\n'));
await browser.close();
await server.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);

// ---------------------------------------------------------------- double saber (staff style)
/**
 * Staff sheets and checks: posed swings and specials (each frame is tested for blades passing
 * through the body: the blade cores are sampled and tested against every body part's box), the
 * jump specials run through the controller, one-blade mode, chaining, blade toggle and the
 * auto-block rule.
 */
async function staffSection() {
  const DS = 'tool-double-beam-saber';
  await page.setViewportSize({ width: CW, height: CH });
  await page.evaluate(() => {
    const o = window.__octabrix;
    /** Blade core points inside body part boxes for the current pose: { hits, parts }. */
    window.__bladeCheck = () => {
      const p = o.player;
      p.root.updateMatrixWorld(true);
      const V = p.root.position.constructor;
      const handMeshes = new Set();
      p.hand.traverse((m) => handMeshes.add(m));
      const lit = p.hand.children.filter((m) => m.visible);
      const pts = [];
      for (const sgn of [-1, 1]) {
        // the second blade (+X) only if it is lit
        if (sgn > 0 && !lit.some((m) => (m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox)).min.x > 0.9)) continue;
        for (let k = 0; k <= 10; k++) pts.push(new V(sgn * (0.72 + (2.6 - 0.72) * (k / 10)), 0, 0.4).applyMatrix4(p.hand.matrixWorld));
      }
      const jointOf = (m) => {
        for (let q = m; q; q = q.parent) for (const [k, j] of Object.entries(p.joints)) if (j === q) return k;
        return 'body';
      };
      const inv = new o.player.root.matrixWorld.constructor();
      const parts = new Set();
      let hits = 0;
      p.root.traverse((m) => {
        if (!m.isMesh || handMeshes.has(m) || !m.visible) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox.clone().expandByScalar(0.03); // blade core radius 0.055, minus a little for chamfers
        inv.copy(m.matrixWorld).invert();
        for (const w of pts) {
          if (b.containsPoint(w.clone().applyMatrix4(inv))) {
            hits++;
            parts.add(jointOf(m));
          }
        }
      });
      return { hits, parts: [...parts] };
    };
  });
  const clashes = [];
  /** Like clipRow, with the blade check on every frame (frames with blades in the body get a '!'). */
  async function staffRow(title, clip, opts, n = 8) {
    const d = await duration(clip, { tool: opts.tool ?? DS, stance: opts.stance, blades: opts.blades });
    const cells = [];
    for (let i = 0; i < n; i++) {
      const t = (d * i) / (n - 1);
      const url = await still({ tool: DS, ...opts, clip, t });
      const c = await page.evaluate(() => window.__bladeCheck());
      if (c.hits) clashes.push(`${clip}@${(t * 1000).toFixed(0)}ms:${c.parts.join('+')}(${c.hits})`);
      cells.push({ url, label: `${c.hits ? '! ' : ''}${clip.replace('dsaber-', '')} ${(t * 1000).toFixed(0)} ms` });
    }
    return { title, cells };
  }
  const sw = { az: 25, el: 14, dist: 10.5 };
  // clip names are in the authoring frame, mirrored for a right-handed figure (strafe right = R_L)
  await sheet('sheet_staff_swings_1.png', 'Double beam saber, staff style: directional swings (two-ended spins)', [
    await staffRow('attack, no keys: top to bottom (dsaber-T_B)', 'dsaber-T_B', sw),
    await staffRow('strafe right + attack: left to right (dsaber-R_L)', 'dsaber-R_L', sw),
    await staffRow('strafe left + attack: right to left (dsaber-L_R)', 'dsaber-L_R', sw),
    await staffRow('right + forward + attack: top left to bottom right (dsaber-TR_BL)', 'dsaber-TR_BL', sw),
  ]);
  await sheet('sheet_staff_swings_2.png', 'Double beam saber, staff style: directional swings (continued)', [
    await staffRow('left + forward + attack: top right to bottom left (dsaber-TL_BR)', 'dsaber-TL_BR', sw),
    await staffRow('right + back + attack: uppercut from bottom left (dsaber-BR_TL)', 'dsaber-BR_TL', sw),
    await staffRow('left + back + attack: uppercut from bottom right (dsaber-BL_TR)', 'dsaber-BL_TR', sw),
  ]);
  await sheet('sheet_staff_specials.png', 'Staff specials on the ground: spin attack (C + W + click) and kata (F + click, standing)', [
    await staffRow('spin attack, from the front', 'dsaber-spinatk', { az: 20, el: 25, dist: 11, loco: 'neutral' }, 10),
    await staffRow('kata ("soul cal"), three-quarter', 'dsaber-kata', { az: 40, el: 14, dist: 12, loco: 'neutral' }, 10),
    await staffRow('kata, side', 'dsaber-kata', { az: 90, el: 10, dist: 12, loco: 'neutral' }, 10),
  ]);
  await sheet('sheet_staff_kicks.png', 'Staff kicks (F + direction; the staff has no throw)', [
    await staffRow('F + W: front kick', 'dsaber-kick-F', { az: 80, loco: 'neutral' }, 6),
    await staffRow('F + S: back kick', 'dsaber-kick-B', { az: 80, loco: 'neutral' }, 6),
    await staffRow('F + D: side kick right (clip kick-L, mirrored)', 'dsaber-kick-L', { az: 175, loco: 'neutral' }, 6),
    await staffRow('F + A: side kick left (clip kick-R, mirrored)', 'dsaber-kick-R', { az: 175, loco: 'neutral' }, 6),
  ]);
  await sheet('sheet_staff_jump_specials.png', 'Staff jump specials, posed (in play they run through the controller, next sheet)', [
    await staffRow('butterfly (jump + strafe + click)', 'dsaber-butterfly', { az: 30, el: 20, dist: 11, loco: 'neutral', lift: 2 }, 8),
    await staffRow('forward jump attack (jump + W + click)', 'dsaber-jumpatk', { az: 80, el: 12, dist: 11, loco: 'neutral', lift: 1 }, 10),
    await staffRow('back flip attack (jump + S + click)', 'dsaber-backflip', { az: 85, el: 10, dist: 11, loco: 'neutral', lift: 2 }, 8),
  ]);
  await sheet('sheet_staff_one_blade.png', 'Double beam saber, one blade lit (L): plays like the single saber in the current stance', [
    {
      title: 'holds: staff (both blades), one blade in fast / medium / strong',
      cells: [
        { url: await still({ clip: 'idle', t: 0, tool: DS, az: 40 }), label: 'staff stance' },
        { url: await still({ clip: 'idle', t: 0, tool: DS, stance: 'fast', blades: 1, az: 40 }), label: 'one blade, fast' },
        { url: await still({ clip: 'idle', t: 0, tool: DS, stance: 'medium', blades: 1, az: 40 }), label: 'one blade, medium' },
        { url: await still({ clip: 'idle', t: 0, tool: DS, stance: 'strong', blades: 1, az: 40 }), label: 'one blade, strong' },
      ],
    },
    await staffRow('one blade, medium: strafe right + attack (saber-R_L)', 'saber-R_L', { ...sw, blades: 1 }),
    await staffRow('one blade, medium: attack (saber-T_B)', 'saber-T_B', { ...sw, blades: 1 }),
  ]);

  // the jump specials through the controller, camera following the figure
  async function specialRow(title, keys, az, n = 8) {
    const run = await page.evaluate(
      ({ keys, DS }) => {
        const o = window.__octabrix;
        const A = window.__anim;
        o.selectSlot('none');
        o.player.setHeldTool(DS);
        o.setPlayCam(Math.PI, -0.3);
        o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0);
        o.setInput({ forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false, alt: false, duck: false });
        o.advance(0.3);
        o.setInput({ ...keys, jump: true, attack: true });
        const frames = [];
        let t = 0;
        let landed = -1;
        let s = o.playState();
        for (let k = 0; k < 400; k++) {
          s = o.advance(1 / 120);
          t += 1 / 120;
          if (k === 2) o.setInput({ attack: false });
          if (k === 20) o.setInput({ jump: false });
          frames.push({ t, s });
          if (t > 0.3 && s.grounded && !s.special && landed < 0) landed = t;
          if (landed >= 0 && t > landed + 0.15) break;
        }
        o.setInput({ forward: false, back: false, left: false, right: false, jump: false, attack: false });
        return { landed, special: frames.find((f) => f.s.special)?.s.special ?? null, maxRise: Math.max(...frames.map((f) => f.s.pos[1] - A.gy)) };
      },
      { keys, DS },
    );
    const total = run.landed + 0.1;
    await page.evaluate(
      ({ keys, DS }) => {
        const o = window.__octabrix;
        const A = window.__anim;
        o.player.setHeldTool(DS);
        o.setPlayCam(Math.PI, -0.3);
        o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0);
        o.setInput({ forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false });
        o.advance(0.3);
        o.setInput({ ...keys, jump: true, attack: true });
        window.__acroT = 0;
        window.__acroK = 0;
      },
      { keys, DS },
    );
    const cells = [];
    for (let i = 0; i < n; i++) {
      const target = (total * i) / (n - 1);
      const s = await page.evaluate(
        ({ target, az }) => {
          const o = window.__octabrix;
          const A = window.__anim;
          let s = o.playState();
          while (window.__acroT < target - 1e-6) {
            s = o.advance(1 / 120);
            window.__acroT += 1 / 120;
            window.__acroK++;
            if (window.__acroK === 3) o.setInput({ attack: false });
            if (window.__acroK === 21) o.setInput({ jump: false });
          }
          A.view(s.pos[0], A.gy + 2.8 + Math.max(0, s.pos[1] - A.gy) * 0.6, s.pos[2], az, 10, 17);
          return s;
        },
        { target, az },
      );
      cells.push({ url: await grab(), label: `${(target * 1000).toFixed(0)} ms h=${(s.pos[1] - (await page.evaluate(() => window.__anim.gy))).toFixed(1)} ${s.special ?? s.loco}` });
    }
    await page.evaluate(() => window.__octabrix.setInput({ forward: false, back: false, left: false, right: false, jump: false, attack: false }));
    return { title: `${title}: ${run.special}, top ${run.maxRise.toFixed(1)} studs, down at ${(run.landed * 1000).toFixed(0)} ms`, cells };
  }
  await sheet('sheet_staff_jump_simulated.png', 'Staff jump specials through the controller (jump + direction + click on the same frame)', [
    await specialRow('butterfly right (from behind)', { right: true }, 180),
    await specialRow('forward jump attack (side)', { forward: true }, 90),
    await specialRow('back flip attack (side)', { back: true }, 90),
  ]);

  // ---- controller checks for the staff
  const out = await page.evaluate((DS) => {
    const o = window.__octabrix;
    const A = window.__anim;
    const res = [];
    const check = (name, ok, info = '') => res.push({ name, ok: !!ok, info });
    const none = { forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false, alt: false, duck: false };
    const reset = () => {
      o.selectSlot('none');
      o.player.setHeldTool(DS);
      o.setBlades(2);
      o.setPlayCam(Math.PI, -0.3);
      o.setInput(none);
      o.teleport(A.gx + 0.5, A.gy, A.gz + 0.5, 0);
      o.advance(0.6);
    };
    const key = (code) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    };
    const upright = () => Math.abs(o.player.body.quaternion.w) > 0.999;
    let s;
    // directional swings
    reset();
    o.setInput({ attack: true });
    s = o.advance(1 / 60);
    check('staff attack, no keys = dsaber-T_B', s.action === 'dsaber-T_B', s.action);
    o.setInput(none);
    o.advance(1);
    o.setInput({ right: true, attack: true });
    s = o.advance(1 / 60);
    check('staff strafe-right attack = dsaber-R_L (mirrored frame)', s.action === 'dsaber-R_L', s.action);
    // chaining: R_L ends at L; strafe left picks L_R, which starts at L: no wind-up
    o.setInput({ right: false, left: true, attack: true });
    let next = null;
    for (let k = 0; k < 120 && !next; k++) {
      s = o.advance(1 / 120);
      if (s.action === 'dsaber-L_R') next = s;
    }
    check('chain into the swing starting where the last ended skips the wind-up', next && next.actionT >= 0.11, next ? `actionT=${next.actionT.toFixed(3)}` : 'no chain');
    // holding attack keeps chaining (no kata limit)
    o.setInput({ left: false, attack: true });
    let starts = 0;
    let lastT = 1e9;
    let lastA = null;
    for (let k = 0; k < 480; k++) {
      s = o.advance(1 / 120);
      if (s.action && (s.action !== lastA || s.actionT < lastT)) starts++;
      lastA = s.action;
      lastT = s.actionT;
    }
    check('holding attack chains without a limit (4 s)', starts >= 7, `swings started=${starts}`);
    o.setInput(none);
    o.advance(1);
    // a click mid-swing is kept and played when the swing may chain
    reset();
    o.setInput({ attack: true });
    o.advance(1 / 60);
    o.setInput({ attack: false });
    o.advance(0.1);
    o.setInput({ attack: true, right: true });
    o.advance(1 / 120);
    o.setInput({ attack: false, right: false });
    let queued = false;
    for (let k = 0; k < 120; k++) {
      s = o.advance(1 / 120);
      if (s.action === 'dsaber-T_B' && s.actionT < 0.2 && k > 10) queued = true; // keys released: the kept click picks T_B again
      if (s.action && s.action !== 'dsaber-T_B') queued = true;
    }
    check('a click during a swing is kept for the chain', queued);
    // blade toggle (L), queued mid-swing
    reset();
    o.setInput({ attack: true });
    o.advance(1 / 60);
    o.setInput({ attack: false });
    key('KeyL');
    s = o.advance(1 / 60);
    const midSwing = s.blades;
    o.advance(1);
    s = o.playState();
    const lit = o.player.hand.children.filter((m) => m.visible).length;
    const all = o.player.hand.children.length;
    check('L toggles the second blade, waiting for the swing to end', midSwing === 2 && s.blades === 1 && lit < all, `mid-swing=${midSwing} after=${s.blades} meshes ${lit}/${all}`);
    o.setInput({ right: true, attack: true });
    s = o.advance(1 / 60);
    check('one blade: single saber moves (strafe right = saber-R_L)', s.action === 'saber-R_L', s.action);
    o.setInput(none);
    o.advance(1);
    key('KeyL');
    s = o.advance(1 / 60);
    check('L again lights both blades', s.blades === 2 && o.player.hand.children.every((m) => m.visible), `blades=${s.blades}`);
    // single saber: L still cycles the stance
    o.selectSlot('none');
    o.player.setHeldTool('tool-beam-saber');
    o.setStance('medium');
    key('KeyL');
    s = o.advance(1 / 60);
    check('single saber: L still cycles the stance', s.stance === 'strong', s.stance);
    o.setStance('medium');
    // specials
    const special = (keys, steps = 1) => {
      reset();
      o.setInput({ ...keys, attack: true });
      for (let k = 0; k < steps; k++) s = o.advance(1 / 120);
      return s;
    };
    const finish = () => {
      o.setInput({ attack: false, jump: false });
      let rise = 0;
      const x0 = o.playState().pos;
      for (let k = 0; k < 600; k++) {
        s = o.advance(1 / 120);
        rise = Math.max(rise, s.pos[1] - A.gy);
        if (!s.special && s.grounded && k > 30) break;
      }
      o.setInput(none);
      s = o.advance(0.4);
      return { rise, dx: s.pos[0] - x0[0], dz: s.pos[2] - x0[2] };
    };
    s = special({ jump: true, right: true }, 2);
    const bf = s.special;
    let r = finish();
    check('jump + strafe + click = butterfly, lands upright', bf === 'butterfly' && upright() && s.grounded && Math.abs(r.dx) > 2, `special=${bf} rise=${r.rise.toFixed(1)} dx=${r.dx.toFixed(1)} q.w=${o.player.body.quaternion.w.toFixed(4)}`);
    s = special({ jump: true, forward: true }, 2);
    const ja = s.special;
    r = finish();
    check('jump + forward + click = forward jump attack, lands upright', ja === 'jumpatk' && upright() && s.grounded && r.dz > 2, `special=${ja} rise=${r.rise.toFixed(1)} dz=${r.dz.toFixed(1)}`);
    s = special({ jump: true, back: true }, 2);
    const bk = s.special;
    r = finish();
    check('jump + back + click = back flip attack (about 12.6 studs), lands upright', bk === 'backflip' && upright() && s.grounded && r.rise > 11 && r.dz < -1, `special=${bk} rise=${r.rise.toFixed(1)} dz=${r.dz.toFixed(1)}`);
    s = special({ duck: true, forward: true }, 2);
    const sp = s.special;
    const z0 = s.pos[2];
    for (let k = 0; k < 90; k++) s = o.advance(1 / 120);
    check('C + forward + click = spin attack, movement locked', sp === 'spinatk' && Math.abs(s.pos[2] - z0) < 0.6, `special=${sp} moved=${(s.pos[2] - z0).toFixed(2)}`);
    finish();
    s = special({ alt: true }, 2);
    check('F + click standing still = kata', s.special === 'kata', String(s.special));
    finish();
    reset();
    o.setInput({ alt: true, right: true });
    s = o.advance(1 / 60);
    check('F + strafe right = side kick (clip kick-L, mirrored)', s.action === 'dsaber-kick-L', String(s.action));
    finish();
    reset();
    o.setInput({ attack: true, jump: false, forward: true });
    s = o.advance(1 / 60);
    check('forward + click without jump = plain swing', s.action === 'dsaber-T_B' && !s.special, String(s.action));
    o.setInput(none);
    o.advance(1);
    // auto-block rule (data only, no damage yet)
    reset();
    const P = o.playState().pos;
    const front = o.blockTest(P[0], P[1] + 4.0, P[2] + 3, false);
    const high = o.blockTest(P[0] - 1.5, P[1] + 6, P[2] + 3, false);
    const behind = o.blockTest(P[0], P[1] + 4.0, P[2] - 3, false);
    const a60 = [P[0] + 3 * Math.sin(Math.PI / 3), P[1] + 3, P[2] + 3 * Math.cos(Math.PI / 3)];
    const sab60 = o.blockTest(a60[0], a60[1], a60[2], false);
    const proj60 = o.blockTest(a60[0], a60[1], a60[2], true);
    o.setInput({ attack: true });
    const holding = o.blockTest(P[0], P[1] + 4.0, P[2] + 3, false);
    o.setInput(none);
    check('auto-block: in front yes, behind no, 60 deg off: saber yes / bolt no, not while attacking', front && high && !behind && sab60 && !proj60 && !holding, `front=${front} high=${high} behind=${behind} saber60=${sab60} bolt60=${proj60} holding=${holding}`);
    return res;
  }, DS);
  // dense blade check over every staff clip (41 samples each), not only the rendered frames
  const dense = await page.evaluate((DS) => {
    const o = window.__octabrix;
    const A = window.__anim;
    const out = [];
    for (const clip of o.clipNames().actions.filter((n) => n.startsWith('dsaber-'))) {
      const swing = /_/.test(clip);
      const opts = { tool: DS, blades: 2, loco: swing ? 'idle' : 'neutral', at: [A.gx + 0.5, A.gy + 3, A.gz + 0.5, 0] };
      const d = o.poseAt(clip, 0, opts);
      for (let k = 0; k <= 40; k++) {
        o.poseAt(clip, (d * k) / 40, opts);
        const c = window.__bladeCheck();
        if (c.hits) out.push(`${clip}@${((d * k) / 40 * 1000).toFixed(0)}ms:${c.parts.join('+')}(${c.hits})`);
      }
    }
    return out;
  }, DS);
  for (const c of dense) if (!clashes.includes(c)) clashes.push(c);
  check2('staff poses: blades clear of the body', clashes.length === 0, clashes.slice(0, 12).join(' ') + (clashes.length > 12 ? ` ... (${clashes.length})` : ''));
  checks.push(...out);
  function check2(name, ok, info) {
    checks.push({ name, ok: !!ok, info });
  }
}
