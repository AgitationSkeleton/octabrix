/** Options: the View menu's graphics toggles, camera (field of view, first person), music and sound volume, mouse sensitivity, controls. */
import { LOOKS } from '../render/lookPresets';
import { music } from '../audio/music';
import { setVolume as setSoundVolume, play as sound } from '../audio/sounds';
import { GraphicsOptions, VIEWMODEL_FOV_RANGE, VIEW_FOV_RANGE, cameraOptions, loadOptions, saveOptions, setGraphics } from './options';
import { MenuContext, button, checkbox, el, panel, row, select, slider } from './ui';
import { PadType, padTypeSetting, setPadTypeSetting } from '../input/gamepad';
import { openControls } from '../input/controlsScreen';
import { customizeTouchControls } from '../input';
import { STUD_DISTANCES, STUD_DISTANCE_ORDER, StudDistance } from '../render/studs3d';
import { detectTier, tierGraphics } from '../render/machineTier';

export function optionsScreen(ctx: MenuContext) {
  const { root, body, foot } = panel('Options', () => ctx.back(), 'm-options');
  root.dataset.screen = 'options';
  ctx.host.append(root);
  const o = loadOptions();
  const g = o.graphics;
  const cols = el('div', 'm-cols');
  body.append(cols);

  // ---- graphics
  const gfx = el('fieldset', 'm-col');
  gfx.append(el('legend', '', 'Graphics'));
  gfx.append(row('Look', select(LOOKS.map((l, i) => [i, l.name] as [number, string]), g.look ?? 0, (v) => setLook(v))));
  // defaults follow the chosen look (main.ts setLook) unless set here
  const look = LOOKS[g.look ?? 0];
  const toggles: [keyof GraphicsOptions, string, boolean][] = [
    ['shadows', 'Shadows', g.shadows ?? look.shadows],
    ['studs3d', '3D studs near the camera', g.studs3d ?? look.studs3d],
    ['bevels', 'Soft bevels', g.bevels ?? look.bevels],
    ['perPixel', 'Per-pixel lighting', g.perPixel ?? false],
    ['vertexFog', 'Vertex fog', g.vertexFog ?? false],
    ['dither', '16-bit dither', g.dither ?? false],
    ['lowres', '640 pixel mode', g.lowres ?? false],
    ['antialias', 'Anti-aliasing (after reload)', g.antialias ?? false],
  ];
  const checks = el('div', 'm-checks');
  for (const [k, label, v] of toggles) {
    const c = checkbox(label, v, (on) => setGraphics({ [k]: on }));
    c.dataset.option = k;
    checks.append(c);
  }
  gfx.append(checks);
  // how far 3D studs reach (applies at once; Unlimited draws every stud in full detail)
  const dist = select<StudDistance>(
    STUD_DISTANCE_ORDER.map((k) => [k, STUD_DISTANCES[k].label] as [StudDistance, string]),
    g.studDistance ?? 'normal',
    (v) => setGraphics({ studDistance: v }),
  );
  dist.dataset.option = 'studDistance';
  dist.title = 'How far from the camera studs are drawn as 3D studs. Unlimited draws every stud in full detail and can be slow on big levels.';
  gfx.append(row('3D stud distance', dist));
  // back to the settings the game picks for this machine (render/machineTier.ts)
  const suit = button('Suit this computer', () => {
    const { look: li, env, vertexFog, dither, lowres } = loadOptions().graphics;
    const L = LOOKS[li ?? 0];
    const ng: GraphicsOptions = { look: li, env, vertexFog, dither, lowres, shadows: L.shadows, studs3d: L.studs3d, bevels: L.bevels, perPixel: false, studDistance: 'normal', ...tierGraphics(detectTier()) };
    saveOptions({ graphics: ng });
    // show the new values here (the in-game overlay cannot reopen the screen)
    for (const [k] of toggles) {
      const box = root.querySelector<HTMLInputElement>(`[data-option="${k}"] input, input[data-option="${k}"]`);
      if (box) box.checked = !!ng[k];
    }
    dist.value = ng.studDistance ?? 'normal';
  });
  suit.dataset.option = 'suitMachine';
  suit.title = 'Pick graphics settings to match this computer. Anti-aliasing changes after a reload.';
  gfx.append(row('', suit));

  // ---- camera: fields of view and the first-person arm (play/camView.ts reads them)
  const camOpts = cameraOptions(o);
  const cam = el('fieldset');
  cam.append(el('legend', '', 'Camera'));
  const fovVal = el('span', 'm-val', `${camOpts.viewFov}°`);
  const fov = slider(VIEW_FOV_RANGE[0], VIEW_FOV_RANGE[1], 1, camOpts.viewFov, (v) => {
    fovVal.textContent = `${v}°`;
    saveOptions({ viewFov: v });
  });
  fov.dataset.option = 'viewFov';
  cam.append(row('View FOV', fov, fovVal));
  const vmVal = el('span', 'm-val', `${camOpts.viewmodelFov}°`);
  const vm = slider(VIEWMODEL_FOV_RANGE[0], VIEWMODEL_FOV_RANGE[1], 1, camOpts.viewmodelFov, (v) => {
    vmVal.textContent = `${v}°`;
    saveOptions({ viewmodelFov: v });
  });
  vm.dataset.option = 'viewmodelFov';
  cam.append(row('Viewmodel FOV', vm, vmVal));
  const arm = checkbox('Show arm in first person', camOpts.showArm, (v) => saveOptions({ showArm: v }));
  arm.dataset.option = 'showArm';
  cam.append(arm);
  gfx.append(cam);
  const setLook = (i: number) => {
    // a new look brings its own defaults for studs, shadows and bevels, as in the View menu
    const { shadows: _s, studs3d: _t, bevels: _b, ...rest } = loadOptions().graphics;
    saveOptions({ graphics: { ...rest, look: i } });
    ctx.open('options');
  };
  cols.append(gfx);

  // ---- audio and mouse
  const snd = el('fieldset', 'm-col');
  snd.append(el('legend', '', 'Sound'));
  const mv = slider(0, 1, 0.05, o.musicVolume, (v) => {
    music.setVolume(v);
    saveOptions({ musicVolume: v });
  });
  mv.dataset.option = 'musicVolume';
  snd.append(row('Music', mv));
  const mute = checkbox('Mute music', o.musicMuted, (m) => {
    music.setMuted(m);
    saveOptions({ musicMuted: m });
  });
  mute.dataset.option = 'musicMuted';
  snd.append(mute);
  const sv = slider(0, 1, 0.05, o.soundVolume, (v) => {
    setSoundVolume(v);
    saveOptions({ soundVolume: v });
  });
  sv.addEventListener('change', () => sound('ui/button_click', 0.6, 0));
  sv.dataset.option = 'soundVolume';
  snd.append(row('Sounds', sv));
  const now = el('div', 'm-note', `Now playing: ${music.track}`);
  const nextBtn = button('Next track', () => {
    if (!music.playing && !loadOptions().musicMuted) music.start();
    else music.next();
    now.textContent = `Now playing: ${music.track}`;
  });
  // in the game the music only plays when chosen here; on the title screen it always does
  const inGame = () => !document.body.classList.contains('title-screen');
  const showNext = () => {
    const on = !inGame() || !!loadOptions().musicInGame;
    nextBtn.disabled = !on;
    now.style.display = on ? '' : 'none';
  };
  const inGameMusic = checkbox('Play music during gameplay', !!o.musicInGame, (on) => {
    saveOptions({ musicInGame: on });
    if (inGame()) {
      if (on && !loadOptions().musicMuted) music.start();
      else if (!on) music.fadeOut(600);
    }
    showNext();
  });
  inGameMusic.dataset.option = 'musicInGame';
  snd.append(inGameMusic, row('', nextBtn), now);
  showNext();

  const mouse = el('fieldset');
  mouse.append(el('legend', '', 'Mouse'));
  const sensVal = el('span', 'm-val', `${o.mouseSensitivity.toFixed(2)}x`);
  const sens = slider(0.25, 3, 0.05, o.mouseSensitivity, (v) => {
    sensVal.textContent = `${v.toFixed(2)}x`;
    saveOptions({ mouseSensitivity: v });
  });
  sens.dataset.option = 'mouseSensitivity';
  mouse.append(row('Look speed', sens, sensVal));
  snd.append(mouse);

  const pad = el('fieldset');
  pad.append(el('legend', '', 'Controller'));
  const layout = select<PadType>(
    [
      ['auto', 'Automatic'],
      ['standard', 'Standard (A bottom)'],
      ['nintendo', 'Nintendo-style (A right)'],
    ],
    padTypeSetting(),
    (v) => setPadTypeSetting(v),
  );
  layout.dataset.option = 'padType';
  pad.append(row('Button layout', layout));
  const ctl = button('Controls...', () => openControls());
  ctl.dataset.option = 'controls';
  ctl.title = 'Change the keys, mouse buttons and gamepad buttons';
  pad.append(row('Rebind', ctl));
  const touchCtl = button('Touch Controls...', () => customizeTouchControls());
  touchCtl.dataset.option = 'touchLayout';
  touchCtl.title = 'Move, hide and resize the on-screen controls; left-handed layout';
  pad.append(row('Touch', touchCtl));
  const inv = checkbox('Invert the flight stick (stick forward points the plane down)', o.invertFlight ?? true, (v) => saveOptions({ invertFlight: v }));
  inv.dataset.option = 'invertFlight';
  pad.append(inv);
  snd.append(pad);
  cols.append(snd);

  foot.append(button('Done', () => ctx.back(), 'm-primary'));
}

