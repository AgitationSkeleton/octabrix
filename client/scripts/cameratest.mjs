// Headless test of the play camera's views (play/camView.ts, play/viewmodel.ts, play/controller.ts):
// the own figure fading when the camera is close (decals, tool and hat too; a wall pushing the
// camera in), first person on full zoom with the viewmodel (arm on / off), the FOV options (live and
// saved, and their Options screen controls), WASD and mouse look in first person, the arrow keys
// turning the camera (play and editor), building at the crosshair in first person, the view key and
// the pad's view button, and back to third person. The gamepad is stubbed (a real pad plugged into
// the machine must not steer the test). Page-level events only, no desktop input. Prints PASS/FAIL
// per check and saves review renders.
//
//   npx vite build --outDir dist-c && OCTABRIX_DIST=dist-c OCTABRIX_PORT=6701 node scripts/cameratest.mjs [renderDir]
//   (default render folder: ../review/renders/camera)
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(process.argv[2] ?? '../review/renders/camera');
mkdirSync(outDir, { recursive: true });
const executablePath = [
  process.env.OCTABRIX_BROWSER,
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const port = Number(process.env.OCTABRIX_PORT ?? 6701);
const server = await preview({ build: { outDir: process.env.OCTABRIX_DIST ?? 'dist' }, preview: { port, strictPort: false }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
};
const errors = [];

/** Gamepad stub: no pad unless the test connects one (the real pad on this machine is hidden). */
const PAD_STUB = () => {
  window.__pad = { connected: false, axes: [0, 0, 0, 0], buttons: new Array(17).fill(0) };
  Object.defineProperty(Navigator.prototype, 'getGamepads', {
    configurable: true,
    value: function () {
      const p = window.__pad;
      if (!p.connected) return [null, null, null, null];
      return [{ id: 'Test Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: p.axes.slice(), buttons: p.buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })) }, null, null, null];
    },
  });
};

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.route(/octabrixserver\.viosarcade\.xyz/, (r) => r.abort());
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.addInitScript(PAD_STUB);
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const shot = async (name) => {
  await frames(4);
  await page.screenshot({ path: `${outDir}/${name}.png`, timeout: 120000 });
};
const cam = () => ev(() => window.__octabrix.camView.state());

// =============================================================================================
// 1. The Options screen's camera controls (title screen) and saved options
// =============================================================================================
await page.goto(`${base}?menutest=1`);
await page.waitForFunction(() => (window.__octabrixMenu?.frames ?? 0) > 2, null, { timeout: 90000 });
await page.click('[data-menu=options]');
await page.waitForSelector('[data-screen=options]');
const optUi = await ev(() => {
  const q = (k) => document.querySelector(`[data-screen=options] [data-option=${k}]`);
  const arm = q('showArm');
  return { fov: q('viewFov')?.value, vm: q('viewmodelFov')?.value, fovMin: q('viewFov')?.min, fovMax: q('viewFov')?.max, vmMin: q('viewmodelFov')?.min, vmMax: q('viewmodelFov')?.max, arm: (arm?.querySelector('input') ?? arm)?.checked };
});
check('options: View FOV (60-110, default 70), Viewmodel FOV (50-90, default 65), Show arm (on)', optUi.fov === '70' && optUi.vm === '65' && optUi.fovMin === '60' && optUi.fovMax === '110' && optUi.vmMin === '50' && optUi.vmMax === '90' && optUi.arm === true, JSON.stringify(optUi));
await shot('options-camera');
await ev(() => {
  const set = (k, v) => {
    const s = document.querySelector(`[data-screen=options] [data-option=${k}]`);
    s.value = String(v);
    s.dispatchEvent(new Event('input'));
  };
  set('viewFov', 95);
  set('viewmodelFov', 55);
  const arm = document.querySelector('[data-screen=options] [data-option=showArm]');
  (arm.querySelector('input') ?? arm).click();
});
const saved = await ev(() => JSON.parse(localStorage.getItem('octabrix.options.v1') ?? '{}'));
check('options: the sliders and the box save', saved.viewFov === 95 && saved.viewmodelFov === 55 && saved.showArm === false, JSON.stringify({ viewFov: saved.viewFov, viewmodelFov: saved.viewmodelFov, showArm: saved.showArm }));

// the game picks the saved options up
await page.goto(`${base}?fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
const fromSaved = await cam();
check('options: saved FOVs and arm setting apply in the game', fromSaved.fov === 95 && fromSaved.opts.viewmodelFov === 55 && fromSaved.opts.showArm === false, JSON.stringify(fromSaved.opts));
// back to the defaults
await ev(() => localStorage.removeItem('octabrix.options.v1'));
await page.goto(`${base}?fresh=1`);
await page.waitForFunction(() => window.__octabrix?.idle && window.__octabrix.frames > 3, null, { timeout: 90000 });
const defaults = await cam();
check('defaults: camera FOV 70 as before, viewmodel 65, arm shown, third person', defaults.fov === 70 && defaults.opts.viewmodelFov === 65 && defaults.opts.showArm && !defaults.firstPerson && !defaults.crosshair, JSON.stringify(defaults));

// =============================================================================================
// 2. Fade when close (third person)
// =============================================================================================
const YAW = 2.356; // looking from (40, -40) toward the test world's middle
const setup = await ev((YAW) => {
  const o = window.__octabrix;
  o.play(true);
  o.freeze(true);
  const gy = o.world.groundHeight(38, -42, 42, -38);
  o.teleport(40, gy, -40, YAW + Math.PI);
  o.advance(3.5); // spawn protection (the rainbow glow) runs out
  o.selectSlot('w:tool-beam-saber');
  o.advance(0.1);
  // a figure that is not the player: never faded
  o.lineup([o.player.spec], 50, gy, -46);
  return { gy };
}, YAW);
const place = async (yaw, pitch, dist) => {
  await ev(([yaw, pitch, dist]) => {
    const o = window.__octabrix;
    o.setPlayCam(yaw, pitch, dist);
    o.advance(1 / 60);
    o.updateCamera();
  }, [yaw, pitch, dist]);
  await frames(3);
  return cam();
};
const far = await place(YAW, -0.3, 16);
check('fade: solid with the camera far away (16 studs)', far.fade === 1 && far.playerFade === 1, `dist ${far.dist.toFixed(2)}, fade ${far.fade}`);
await shot('third-person-far');

/** Every mesh of the player's figure: its alpha uniform, transparency, main-view and shadow layers. */
const figure = () =>
  ev(() => {
    const p = window.__octabrix.player;
    const out = { meshes: 0, alphaOk: 0, transparent: 0, inView: 0, inShadow: 0, decals: [], tool: 0, prepass: 0 };
    const fade = p.fade;
    p.body.traverse((o) => {
      if (!o.isMesh || o.userData.glow) return;
      if (o.userData.prepass) {
        if (o.visible) out.prepass++;
        return;
      }
      out.meshes++;
      const u = o.material.uniforms?.uAlphaMul?.value;
      if (Math.abs(u - fade) < 1e-6) out.alphaOk++;
      if (o.material.transparent && o.material.depthWrite) out.transparent++; // see-through for the fade (the blade's own glass material never writes depth)
      if (o.layers.mask & 1) out.inView++;
      if (o.layers.mask & 2) out.inShadow++;
      if (o.material.uniforms?.uHasDecal?.value === 1) out.decals.push(u);
      let h = o.parent;
      while (h && h !== p.hand) h = h.parent;
      if (h) out.tool++;
    });
    return { fade, ...out };
  });
const mid = await place(YAW, -0.2, 2.6);
const figMid = await figure();
const others = await ev(() => {
  // every other mesh with the fixed-function look (world, the lineup figure): alpha untouched
  const o = window.__octabrix;
  const p = o.player;
  let n = 0;
  let faded = 0;
  let figures = 0;
  p.root.parent.traverse((m) => {
    if (!m.isMesh || !m.material?.uniforms?.uAlphaMul) return;
    for (let h = m; h; h = h.parent) if (h === p.root) return;
    n++;
    if (m.material.uniforms.uAlphaMul.value !== 1 && !m.material.uniforms.uTint?.value?.w) faded++;
    if (m.material.uniforms.uHasDecal?.value === 1) figures++;
  });
  return { n, faded, figures };
});
check('fade: other figures and the world are never faded', others.n > 10 && others.faded === 0 && others.figures >= 1, JSON.stringify(others));
check('fade: part-faded at 2.6 studs (between 1.5 and 4)', mid.fade > 0.05 && mid.fade < 0.95, `dist ${mid.dist.toFixed(2)}, fade ${mid.fade.toFixed(3)}`);
check('fade: every part, decal and the held tool share the fade and draw see-through', figMid.meshes > 7 && figMid.alphaOk === figMid.meshes && figMid.transparent >= figMid.meshes - 3 && figMid.decals.length >= 1 && figMid.tool > 0 && figMid.prepass > 0, JSON.stringify(figMid));
await shot('faded-close');
const near = await place(YAW, -0.2, 1.2);
const figNear = await figure();
check('fade: gone from view inside 1.5 studs, shadow kept', near.fade === 0 && figNear.inView === 0 && figNear.inShadow === figNear.meshes, `fade ${near.fade}, in view ${figNear.inView}, casting ${figNear.inShadow}/${figNear.meshes}`);
const back = await place(YAW, -0.3, 16);
const figBack = await figure();
check('fade: solid and opaque again when the camera moves away', back.fade === 1 && figBack.transparent === 0 && figBack.inView === figBack.meshes && figBack.prepass === 0, JSON.stringify(figBack));
// a wall behind the player pushes the camera in: the fade follows the real distance
const wall = await ev((gy) => {
  const o = window.__octabrix;
  const id = o.session.place([{ type: 'brick', x: 42, y: Math.round(gy / 0.4), z: -50, sx: 1, sy: 18, sz: 12, rot: 0, color: 1, opacity: 1, surfaces: [0, 0, 1, 2, 0, 0], locked: false }])?.[0]?.id;
  return id ?? null;
}, setup.gy);
// with YAW the camera sits toward +x / -z of the player: the wall at x = 42 is in the way
const walled = await place(YAW, -0.15, 16);
check('fade: a wall pushing the camera in fades the figure (real distance)', wall !== null && walled.dist < 4 && walled.fade < 1, `wall ${wall}, dist ${walled.dist.toFixed(2)}, fade ${walled.fade.toFixed(3)}`);
await shot('faded-wall');
await ev((id) => {
  const o = window.__octabrix;
  o.session.remove([id]);
  o.selectSlot('w:tool-beam-saber'); // a level edit re-applies the rules, which empties the hand
  o.advance(0.1);
}, wall);
await frames(3);
await place(YAW, -0.3, 16);

// =============================================================================================
// 3. First person: full zoom in, viewmodel, arm option, FOV options
// =============================================================================================
await ev(() => window.__octabrix.setPlayCam(2.356, -0.1, 3));
let fpState = null;
for (let i = 0; i < 3 && !(fpState?.firstPerson); i++) {
  await ev(() => {
    const o = window.__octabrix;
    o.zoomBy(0.89);
    o.updateCamera();
  });
  await frames(3);
  fpState = await cam();
}
const ps = await ev(() => window.__octabrix.playState());
check('first person: zooming in past the nearest distance switches to first person', fpState.firstPerson && ps.firstPerson, JSON.stringify({ fp: fpState.firstPerson, camDist: ps.camDist }));
check('first person: figure hidden, viewmodel with arm, crosshair', fpState.playerFade === 0 && fpState.viewmodel && fpState.arm && fpState.crosshair, JSON.stringify(fpState));
const fpCam = await ev(() => {
  const o = window.__octabrix;
  // the canvas pixel of a point 10 studs straight ahead of the eyes is the middle of the view
  const s = o.playState();
  const yaw = s.yaw;
  const pitch = s.pitch;
  const e = [s.pos[0], s.pos[1] + o.camView.state().eyeHeight, s.pos[2]];
  const d = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  return o.project(e[0] + d[0] * 10, e[1] + d[1] * 10, e[2] + d[2] * 10);
});
check('first person: the camera is at the eyes', Math.abs(fpCam[0] - 640) < 4 && Math.abs(fpCam[1] - 360) < 4, `straight ahead projects to ${fpCam.map((x) => x.toFixed(1))}`);
await shot('first-person-saber');
// mid-swing
await ev(() => {
  const o = window.__octabrix;
  o.setInput({ attack: true });
  o.advance(0.12);
  o.setInput({ attack: false });
  o.updateCamera();
});
await shot('first-person-saber-swing');
await ev(() => {
  const o = window.__octabrix;
  o.advance(1.2);
  o.selectSlot('w:tool-megaphone-blaster');
  o.advance(0.1);
  o.updateCamera();
});
await shot('first-person-blaster');
const blaster = await cam();
check('first person: the viewmodel follows the tool in hand (blaster)', blaster.viewmodel && blaster.arm, JSON.stringify({ vm: blaster.viewmodel }));
await ev(() => {
  const o = window.__octabrix;
  o.selectSlot('w:tool-double-beam-saber');
  o.advance(0.1);
  o.updateCamera();
});
await shot('first-person-double-saber');
await ev(() => {
  const o = window.__octabrix;
  o.selectSlot('place');
  o.advance(0.1);
  o.setPlayCam(2.356, -0.55);
  o.updateCamera();
});
await shot('first-person-placer');
await ev(() => window.__octabrix.camView.setOptions({ showArm: false }));
await frames(3);
const noArm = await cam();
check('first person: "Show arm" off leaves the tool alone', noArm.viewmodel && !noArm.arm, JSON.stringify({ vm: noArm.viewmodel, arm: noArm.arm }));
await shot('first-person-arm-off');
await ev(() => window.__octabrix.camView.setOptions({ showArm: true }));
await ev(() => {
  const o = window.__octabrix;
  o.selectSlot('none');
  o.advance(0.1);
});
await frames(3);
const empty = await cam();
check('first person: empty hands show no viewmodel', !empty.viewmodel && empty.firstPerson, JSON.stringify({ vm: empty.viewmodel }));
await ev(() => window.__octabrix.camView.setOptions({ viewFov: 90, viewmodelFov: 55 }));
await frames(3);
await ev(() => {
  const o = window.__octabrix;
  o.selectSlot('w:tool-beam-saber');
  o.advance(0.1);
});
await frames(3);
const fovs = await cam();
check('options: View FOV and Viewmodel FOV apply live', fovs.fov === 90 && fovs.vmFov === 55, `view ${fovs.fov}, viewmodel ${fovs.vmFov}`);
await shot('first-person-fov90');
await ev(() => window.__octabrix.camView.setOptions({ viewFov: 70, viewmodelFov: 65 }));

// =============================================================================================
// 4. Moving and looking in first person (real keys, unfrozen)
// =============================================================================================
const keyMove = async (code, n = 30) => {
  const p0 = await ev(() => window.__octabrix.playState().pos);
  await page.keyboard.down(code);
  await frames(n);
  await page.keyboard.up(code);
  await frames(20);
  const s = await ev(() => window.__octabrix.playState());
  return { d: [s.pos[0] - p0[0], s.pos[2] - p0[2]], s };
};
await ev(() => {
  const o = window.__octabrix;
  o.teleport(40, o.world.groundHeight(38, -42, 42, -38), -40, 0);
  o.setPlayCam(-0.785, -0.1); // heading out into open grass
  o.freeze(false);
});
await frames(10);
const w = await keyMove('KeyW', 12);
const fwdDir = [-Math.sin(-0.785), -Math.cos(-0.785)];
const wLen = Math.hypot(...w.d);
const wDot = (w.d[0] * fwdDir[0] + w.d[1] * fwdDir[1]) / (wLen || 1);
check('first person: W walks where the view looks', w.s.firstPerson && wLen > 2 && wDot > 0.97, `moved ${wLen.toFixed(1)}, along view ${wDot.toFixed(3)}`);
await ev(() => {
  const o = window.__octabrix;
  o.teleport(40, o.world.groundHeight(38, -42, 42, -38), -40, 0); // back from the W run (toward the edge)
  o.setPlayCam(0.7, -0.1);
});
await frames(10);
const dKey = await keyMove('KeyD', 12);
const rightDir = [Math.cos(0.7), -Math.sin(0.7)];
const dLen = Math.hypot(...dKey.d);
const dDot = (dKey.d[0] * rightDir[0] + dKey.d[1] * rightDir[1]) / (dLen || 1);
check('first person: D strafes right of the view', dLen > 2 && dDot > 0.97, `moved ${dLen.toFixed(1)}, along right ${dDot.toFixed(3)}`);
const facing = await ev(() => window.__octabrix.playState().facing);
check('first person: the figure faces the view', Math.abs(Math.atan2(Math.sin(facing - (0.7 + Math.PI)), Math.cos(facing - (0.7 + Math.PI)))) < 0.05, `facing ${facing.toFixed(3)}`);

// arrow keys turn the camera (both views), and no longer strafe
const turn = async (code, n = 30) => {
  const s0 = await ev(() => window.__octabrix.playState());
  await page.keyboard.down(code);
  await frames(n);
  await page.keyboard.up(code);
  await frames(15);
  const s1 = await ev(() => window.__octabrix.playState());
  return { dyaw: s1.yaw - s0.yaw, moved: Math.hypot(s1.pos[0] - s0.pos[0], s1.pos[2] - s0.pos[2]) };
};
const tl = await turn('ArrowLeft');
const tr = await turn('ArrowRight');
check('arrows (first person): Left turns the camera left, Right turns it right, no strafing', tl.dyaw > 0.3 && tr.dyaw < -0.3 && tl.moved < 0.3 && tr.moved < 0.3, `left ${tl.dyaw.toFixed(2)} rad, right ${tr.dyaw.toFixed(2)} rad, moved ${tl.moved.toFixed(2)} / ${tr.moved.toFixed(2)}`);

// =============================================================================================
// 5. Building in first person: the click places at the crosshair, not under the cursor
// =============================================================================================
await ev(() => {
  const o = window.__octabrix;
  o.selectSlot('place');
  o.teleport(40, o.world.groundHeight(38, -42, 42, -38), -40, 0);
  o.setPlayCam(0.7, -0.75);
});
await frames(10);
const aim = await ev(() => {
  const o = window.__octabrix;
  const s = o.playState();
  const e = [s.pos[0] - Math.sin(s.yaw) * 0.25, s.pos[1] + o.camView.state().eyeHeight, s.pos[2] - Math.cos(s.yaw) * 0.25];
  const d = [-Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch)];
  const t = (e[1] - s.pos[1]) / -d[1];
  return { x: e[0] + d[0] * t, z: e[2] + d[2] * t, n: o.world.bricks.size };
});
const aimLocked = await ev(() => window.__octabrix.camView.state().locked);
const clickAt = [260, 640]; // far from the middle: in first person the cursor's place does not matter
await page.mouse.click(...clickAt);
await frames(6);
const afterFirst = await ev(() => ({ n: window.__octabrix.world.bricks.size, ...window.__octabrix.camView.state() }));
let placedN = afterFirst.n;
if (placedN === aim.n) {
  // that click captured the mouse (or tried to): the next one builds
  await page.mouse.click(...clickAt);
  await frames(6);
  placedN = await ev(() => window.__octabrix.world.bricks.size);
}
// the mouse is captured as first person starts (no extra click); where the browser wants a gesture
// first, the first click only captures it
check('first person: the mouse is captured at once (or the first click only captures it)', (aimLocked && afterFirst.captureClicks === 0 && afterFirst.n === aim.n + 1) || (!aimLocked && afterFirst.captureClicks === 1 && afterFirst.n === aim.n), `locked at start ${aimLocked}, captured ${afterFirst.captureClicks}, bricks ${aim.n} -> ${afterFirst.n}`);
const newest = await ev(() => {
  const b = [...window.__octabrix.world.bricks.values()].at(-1);
  return { x: b.x + b.sx / 2, z: b.z + b.sz / 2 };
});
const off = Math.hypot(newest.x - aim.x, newest.z - aim.z);
check('first person: the placer builds a brick at the crosshair', placedN === aim.n + 1 && off < 3, `bricks ${aim.n} -> ${placedN}, brick centre ${newest.x.toFixed(1)},${newest.z.toFixed(1)} vs crosshair ground ${aim.x.toFixed(1)},${aim.z.toFixed(1)} (${off.toFixed(2)} off)`);
await page.keyboard.press('Escape');
await frames(5);
const esc = await cam();
check('first person: Esc lets the mouse go', !esc.locked, `locked ${esc.locked}`);

// =============================================================================================
// 6. Back to third person: zoom out, the view key, the zoom keys and the pad's view button
// =============================================================================================
await ev(() => window.__octabrix.zoomBy(1.12));
await frames(3);
const out1 = await ev(() => window.__octabrix.playState());
check('third person: zooming out leaves first person at the nearest distance', !out1.firstPerson && Math.abs(out1.camDist - 3) < 0.01, `fp ${out1.firstPerson}, camDist ${out1.camDist.toFixed(2)}`);
const outCam = await cam();
check('third person: the figure shows again (part-faded that close), no viewmodel or crosshair', outCam.playerFade > 0 && !outCam.viewmodel && !outCam.crosshair, JSON.stringify({ fade: outCam.playerFade, vm: outCam.viewmodel }));
await page.keyboard.press('KeyV');
await frames(3);
const v1 = await ev(() => window.__octabrix.playState().firstPerson);
await page.keyboard.press('KeyV');
await frames(3);
const v2 = await ev(() => window.__octabrix.playState());
check('view key (V): first person and back to third person', v1 && !v2.firstPerson && v2.camDist >= 8, `${v1} -> ${v2.firstPerson}, camDist ${v2.camDist.toFixed(1)}`);
await ev(() => window.__octabrix.setPlayCam(window.__octabrix.playState().yaw, -0.3, 3));
await page.keyboard.press('Equal');
await frames(3);
const zin = await ev(() => window.__octabrix.playState().firstPerson);
await page.keyboard.press('Minus');
await frames(3);
const zout = await ev(() => window.__octabrix.playState().firstPerson);
check('zoom keys (= / -): in to first person, out to third', zin && !zout, `${zin} / ${zout}`);
await ev(() => (window.__pad.connected = true));
await frames(4);
const padPress = async (b) => {
  await ev((b) => (window.__pad.buttons[b] = 1), b);
  await frames(3);
  await ev((b) => (window.__pad.buttons[b] = 0), b);
  await frames(3);
};
await padPress(13); // D-pad down
const p1 = await ev(() => window.__octabrix.playState().firstPerson);
await padPress(13);
const p2 = await ev(() => window.__octabrix.playState().firstPerson);
check('pad: D-pad down switches first / third person', p1 && !p2, `${p1} -> ${p2}`);
await ev(() => (window.__pad.connected = false));
await frames(4);

// third person: arrows turn too
await ev(() => window.__octabrix.setPlayCam(window.__octabrix.playState().yaw, -0.3, 16));
const t3 = await turn('ArrowLeft');
check('arrows (third person): Left turns the camera, the figure stays put', t3.dyaw > 0.3 && t3.moved < 0.3, `yaw ${t3.dyaw.toFixed(2)}, moved ${t3.moved.toFixed(2)}`);

// editor: arrows turn the fly camera
await ev(() => window.__octabrix.play(false));
await frames(5);
const y0 = await ev(() => window.__octabrixInput.flyYaw());
await page.keyboard.down('ArrowRight');
await frames(30);
await page.keyboard.up('ArrowRight');
await frames(3);
const y1 = await ev(() => window.__octabrixInput.flyYaw());
check('arrows (editor): Right turns the fly camera', y0 - y1 > 0.3, `yaw ${y0.toFixed(2)} -> ${y1.toFixed(2)}`);
const editFade = await cam();
check('editor: the figure is solid and nothing first-person is left', editFade.playerFade === 1 && !editFade.viewmodel && !editFade.crosshair && !editFade.firstPerson, JSON.stringify(editFade));

// help and tips name the new bindings
const help = await ev(() => {
  window.__octabrix.menu('help');
  const t = document.querySelector('.dialog')?.textContent ?? '';
  document.querySelectorAll('.dialog').forEach((d) => d.remove());
  return t;
});
check('help: Controls lists the camera turn keys, zoom and first person', /Left Arrow \/ Right Arrow/.test(help) && /first person/.test(help) && /V/.test(help), help.slice(0, 120));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
