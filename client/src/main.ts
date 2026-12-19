/**
 * Octabrix M1: single-player builder.
 *
 * URL parameters (used by scripts/screenshot.mjs):
 *   cam=x,y,z,yawDeg,pitchDeg  look=0|1  lowres=1  studs=0  pp=1  vfog=1  dither=1
 *   fresh=1  (ignore the autosave and start from the test world; also set by cam=)
 *   skiptitle=1  (no title screen; cam= and fresh=1 skip it too)  join=CODE (title > Play Online)
 *   tool=place|move|...  type=brick|plate|slope|wheel|ball
 */
import { loadOptions, onOptions } from './menu/options';
import { announcePresence, feedLines } from './ui/feed';
import { confirmBox } from './menu/ui';
import { installWindowDrag } from './ui/windowDrag';
import '@fontsource/comic-neue/400.css';
import '@fontsource/comic-neue/700.css';
import './ui/style.css';
import * as THREE from 'three';
import { createFFMaterial, createSharedUniforms, FFLight, FogMode } from './render/ffMaterial';
import { createSurfaceTexture } from './render/surfaces';
import { NearStuds, STUD_DISTANCES, StudReach, shaderStudRadius } from './render/studs3d';
import { createSky } from './render/sky';
import { ENVIRONMENTS, Environment } from './render/environments';
import { FAMILY_LABELS, SkyFamily, cubeEnvironments, cubeSkyInfo, loadCubeTexture, loadSkyIndex } from './render/cubeSkies';
import { SunShadows, SHADOW_LAYER } from './render/shadows';
import { applyLook, LOOKS } from './render/lookPresets';
import { ChunkRenderer } from './render/chunkRenderer';
import { JOINT_STRIDE, STUD_STRIDE } from './render/chunkMesher';
import { FlyCam, isTyping } from './edit/flyCam';
import { pickGrid } from './edit/picking';
import { EditSession } from './edit/session';
import { BuildState } from './edit/buildState';
import { TOOL_ORDER, ToolId, ToolManager } from './edit/tools';
import { buildTestWorld } from './world/testWorld';
import { TEMPLATES, lastBuildStats } from './world/templates';
import { World } from './world/world';
import { BrickType, PLATE_HEIGHT, defaultSurfaces, footprint } from './world/brick';
import { Col } from './world/palette';
import { fromBase64, fromJSON, loadBinary, saveBinary, toBase64, toJSON } from './world/levelFormat';
import { EditorUI, MenuAction, MenuItem } from './ui/editorUI';
import { CharacterEditor } from './ui/characterEditor';
import { Character } from './character/character';
import { CharacterSpec, defaultSpec, loadSpec } from './character/spec';
import { ACCESSORIES, FACES, PRINTS, accessoryById } from './character/registry';
import { GAME_TYPE_LABELS } from './play/gameTypes';
import { renderToolIcon } from './character/iconRenderer';
import { itemsFor, setGuest, weaponItems } from './play/hotbar';
import { Projectiles } from './play/projectiles';
import { HealthBar, applyCursors, setCursor, cursorImage, CURSOR_KEYS, DamageFlash } from './ui/hud';
import { SILK_ICONS, silkURL } from './ui/silk';
import { play as sound, preload as preloadSounds, soundLog, clearSoundLog, hurtSound } from './audio/sounds';
import { installGameSounds } from './audio/gameSounds';
import { installCombatFx } from './play/melee';
import { PlayMode } from './play/controller';
import { CamView } from './play/camView';
import * as menuEntry from './menu/entry';
import { initSpecials } from './play/specials';
import { CtfFigure, CtfGame } from './play/ctf';
import { ctfActive } from './net/settings';
import { SpecialFx } from './play/specialFx';
import { GameRules } from './play/gameRules';
import { initInput } from './input';
import { bestMatch, key1, keysLabel, keysOf, matchesKey, matchesMouse, onBindings, usesCode } from './input/actions';
import { ChatBubbles, SafeChatMenu } from './ui/safeChatUi';

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
import { initPhysics } from './physics/physics';
import { initNpcs } from './play/npcs';
import { scores, combatantKey } from './play/scores';
import { activeSettings } from './play/teams';
import { Scoreboard } from './ui/scoreboard';
import { portraitStats, portraitCacheSize } from './character/portrait';
import { flagUrl, localCountry, localeCountry, setOnlineCountry } from './net/country';
import { NetGame } from './netplay/netGame';
import { message } from './menu/ui';
import { optionsScreen } from './menu/optionsScreen';


const params = new URLSearchParams(location.search);
const scripted = params.has('cam');
const fresh = scripted || params.get('fresh') === '1';
// gamepad and touch (input/): started before the title so its menus work with a controller
const input = initInput();
// title screen first (menu/), unless a script drives the page; it resolves with the chosen level
installWindowDrag(); // every window can be dragged by its title bar
const skyIndex = loadSkyIndex(); // cube-map sky metadata (render/cubeSkies.ts), small
const entry = await menuEntry.titleEntry(params);
const storedGfx = menuEntry.storedGraphics(scripted);
await skyIndex;
/** Every sky: the procedural environments first (their View menu indices stay put), then the cube-map skies. */
const ENVS: Environment[] = [...ENVIRONMENTS, ...cubeEnvironments()];

const canvas = document.getElementById('view') as HTMLCanvasElement;
document.getElementById('hud')?.remove();

// 2008 clients had no anti-aliasing; it is a reload-time preference (View menu).
const AA_KEY = 'octabrix.antialias';
const antialias = params.has('aa') ? params.get('aa') === '1' : localStorage.getItem(AA_KEY) === '1';
const renderer = new THREE.WebGLRenderer({ canvas, antialias, preserveDrawingBuffer: scripted });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // gamma-space maths, passed straight through
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 2000);

// ---- materials -------------------------------------------------------------
const shared = createSharedUniforms(createSurfaceTexture());
const opaqueMat = createFFMaterial(shared);
const alphaMat = createFFMaterial({ ...shared, uStudNear: { value: new THREE.Vector4(0, 0, 0, 0) } }, { transparent: true });
const ghostMat = createFFMaterial(
  {
    ...shared,
    uStudNear: { value: new THREE.Vector4(0, 0, 0, 0) },
    uTint: { value: new THREE.Vector4(0.3, 1, 0.35, 0.25) },
    uAlphaMul: { value: 0.55 },
  },
  { transparent: true },
);
ghostMat.depthTest = true;
ghostMat.uniforms.uShadowOn = { value: 0 };

// ---- lights ----------------------------------------------------------------
// set from the active environment by applyLook (shared with the sky and the shadow maps)
const sunDir = new THREE.Vector3(0.7, 0.643, 0.3).normalize();
const lamp: FFLight = {
  vec: new THREE.Vector3(6.5, 6.2, -5.5),
  directional: false,
  diffuse: new THREE.Color(1.0, 0.75, 0.35),
  specular: new THREE.Color(1, 0.9, 0.7),
  atten: [1, 0.0, 0.05, 22],
};
const sceneLights = { sunDir, points: [lamp] };

// ---- sky -------------------------------------------------------------------
const sky = createSky(sunDir);
// The procedural sky is costly per pixel (cloud noise), so it is baked into a cube map once per
// environment change and drawn as the scene background.
const skyScene = new THREE.Scene();
skyScene.add(sky.mesh);
const skyTarget = new THREE.WebGLCubeRenderTarget(512, { generateMipmaps: false });
skyTarget.texture.colorSpace = THREE.NoColorSpace;
const skyCam = new THREE.CubeCamera(0.1, 100, skyTarget);
let skyDirty = true;
/** Cube-map sky wanted by the environment (null = procedural), and its faces once loaded. */
let cubeWanted: string | null = null;
let cubeShown: THREE.CubeTexture | null = null;
function bakeSky() {
  skyDirty = false;
  if (cubeWanted && cubeShown) {
    scene.background = cubeShown;
    return;
  }
  // the procedural sky, or a cube sky's plain gradient while its faces load
  sky.mesh.position.set(0, 0, 0);
  skyCam.update(renderer, skyScene);
  scene.background = skyTarget.texture;
}
/** Show a cube-map sky (fetched on first use) or go back to the procedural sky. */
function setCubeSky(id: string | null) {
  if (id === cubeWanted) return;
  cubeWanted = id;
  cubeShown = null;
  if (!id) return;
  loadCubeTexture(id)
    .then((t) => {
      if (cubeWanted !== id) return;
      cubeShown = t;
      skyDirty = true;
    })
    .catch(() => ui?.status(`Sky ${id} could not be loaded.`));
}
const shadowNear = new SunShadows(renderer, 20, 2048);
const shadowFar = new SunShadows(renderer, 96, 4096);
shared.uShadowMapNear.value = shadowNear.depthTexture;
shared.uShadowMapFar.value = shadowFar.depthTexture;

// ---- world, renderer, session -----------------------------------------------
const world = new World();
const chunks = new ChunkRenderer(world, opaqueMat, alphaMat);
scene.add(chunks.group);
const session = new EditSession(world, chunks);

// ---- the player's figure (static until play mode, M2) -------------------------
const player = new Character(shared, loadSpec());
player.root.position.set(-6, 0.4, 4);
scene.add(player.root);
/** Stand the figure on whatever is under it (its footprint is about 4 x 2 studs with arms). */
function groundPlayer() {
  const p = player.root.position;
  const x = Math.floor(p.x);
  const z = Math.floor(p.z);
  p.y = world.groundHeight(x - 2, z - 1, x + 1, z, 400);
}
/** Extra figures for screenshots and the editor preview (test hook). */
const lineup: Character[] = [];

// 3D studs reach far: most of what's in view gets real studs (texture studs beyond)
/** How far 3D studs reach (Options > Graphics > 3D stud distance, live). */
let studReach: StudReach = STUD_DISTANCES[loadOptions().graphics.studDistance ?? 'normal'] ?? STUD_DISTANCES.normal;
const nearStuds = new NearStuds(opaqueMat, studReach.radius, 160000);
nearStuds.setReach(studReach);
onOptions((o) => {
  const r = STUD_DISTANCES[o.graphics.studDistance ?? 'normal'] ?? STUD_DISTANCES.normal;
  if (r === studReach) return;
  studReach = r;
  nearStuds.setReach(r);
});
nearStuds.enableLayer(SHADOW_LAYER);
scene.add(nearStuds.mesh);

function emptyWorld(): World {
  const w = new World();
  for (let x = -64; x < 64; x += 32)
    for (let z = -64; z < 64; z += 32)
      w.add({ type: 'plate', x, y: 0, z, sx: 32, sy: 1, sz: 32, rot: 0, color: Col.Grass, opacity: 1, surfaces: defaultSurfaces(), locked: true });
  return w;
}

// ---- view state ------------------------------------------------------------
const envParam = ENVS.findIndex((e) => e.id === params.get('env'));
const view = {
  look: Number(params.get('look') ?? storedGfx.look ?? 0) % LOOKS.length,
  env: envParam >= 0 ? envParam : (storedGfx.env ?? 0) % ENVS.length,
  studs3d: params.get('studs') !== '0', // 3D studs on by default
  shadows: params.get('shadows') !== '0',
  bevels: true,
  lowres: params.get('lowres') === '1',
};
/** Switch look and take its defaults for studs, shadows and edges. */
function setLook(i: number) {
  view.look = i;
  const l = LOOKS[i];
  view.studs3d = l.studs3d;
  view.shadows = l.shadows;
  view.bevels = l.bevels;
}
shared.uPerPixel.value = params.get('pp') === '1' ? 1 : 0;
shared.uVertexFog.value = params.get('vfog') === '1' ? 1 : 0;
shared.uDither16.value = params.get('dither') === '1' ? 1 : 0;

/** Play mode's sky and light from the game settings (play/gameRules.ts); null = the View menu's. */
let envOverride: Environment | null = null;
function applyEnvironment() {
  const env = envOverride ?? ENVS[view.env];
  applyLook(shared, LOOKS[view.look], env, sceneLights);
  sky.setStyle(env.sky);
  setCubeSky(env.cube ?? null);
  skyDirty = true;
  shared.uShadowOn.value = view.shadows && env.shadows ? 1 : 0;
}
function applyView() {
  applyEnvironment();
  shared.uBevel.value = view.bevels ? 0.07 : 0;
  const accOpts = { studs3d: view.studs3d, bevels: view.bevels };
  player.setOptions(accOpts);
  for (const c of lineup) c.setOptions(accOpts);
  nearStuds.mesh.visible = view.studs3d;
  canvas.classList.toggle('lowres', view.lowres);
  resize();
  if (!scripted) menuEntry.rememberGraphics(view, shared);
}

// ---- tools & UI ------------------------------------------------------------
const build = new BuildState();
let ui: EditorUI;
/** Networked play (netplay/netGame.ts), when the title handed over a connected room. */
let net: NetGame | null = null;
/** The outfit changed since it was last sent to the room. */
let outfitDirty = false;

const tools = new ToolManager({
  session,
  world,
  scene,
  state: build,
  ghostMaterial: ghostMat,
  status: (m) => ui.status(m),
  setTool: (id) => setTool(id),
  onDeleted: (b, frame) => {
    const [fx, fy, fz] = footprint(b);
    const at = new THREE.Vector3(b.x + fx / 2, (b.y + fy / 2) * PLATE_HEIGHT, b.z + fz / 2);
    if (frame) at.applyMatrix4(frame); // a brick of a moving body: where it is drawn
    projectiles.poof(at, Math.max(fx, fz, fy * PLATE_HEIGHT));
  },
});

function setTool(id: ToolId) {
  tools.setTool(id);
  ui.setTool(id);
}

const fogModes = [FogMode.Linear, FogMode.Exp, FogMode.Exp2, FogMode.None];
const menus: Record<string, MenuItem[]> = {
  File: [
    { label: 'New (empty baseplate)', action: 'new-empty', icon: 'page_white' },
    { label: 'New (test world)', action: 'new-test', icon: 'page_white_world' },
    { sep: true, label: '' },
    { label: 'Open...', action: 'open', key: 'Ctrl+O', icon: 'folder' },
    { label: 'Save...', action: 'save', key: 'Ctrl+S', icon: 'disk' },
    { label: 'Export JSON...', action: 'export-json', icon: 'page_white_code' },
    { sep: true, label: '' },
    { label: 'Back to Title Screen', action: 'title', icon: 'door_out' },
  ],
  Edit: [
    // key labels follow the bindings (the menu is rebuilt each time it opens)
    {
      label: 'Undo',
      action: 'undo',
      get key() {
        return key1('edit.undo');
      },
      icon: 'arrow_undo',
    },
    {
      label: 'Redo',
      action: 'redo',
      get key() {
        return key1('edit.redo');
      },
      icon: 'arrow_redo',
    },
    { sep: true, label: '' },
    { label: 'Level Settings...', action: 'level-rules', icon: 'cog' },
  ],
  View: [
    ...LOOKS.map((l, i) => ({ label: `Look: ${l.name}`, action: `view:look${i}` as MenuAction, check: () => view.look === i })),
    { sep: true, label: '' },
    ...ENVIRONMENTS.map((e, i) => ({ label: `Sky: ${e.name}`, action: `view:env${i}` as MenuAction, check: () => gameRules.sky === e.id })),
    // cube-map skies (render/cubeSkies.ts), one submenu per family
    ...(Object.keys(FAMILY_LABELS) as SkyFamily[])
      .map((f) => ({
        label: FAMILY_LABELS[f],
        children: ENVS.flatMap((e, i) => (e.cube && cubeSkyInfo(e.cube)?.family === f ? [{ label: e.name, action: `view:env${i}` as MenuAction, check: () => gameRules.sky === e.id }] : [])),
      }))
      .filter((m) => m.children.length > 0),
    { sep: true, label: '' },
    { label: 'Fog: cycle linear / exp / exp2 / off', action: 'view:fog' },
    { label: 'Vertex fog', action: 'view:vfog', check: () => shared.uVertexFog.value === 1 },
    { label: 'Per-pixel lighting', action: 'view:pp', check: () => shared.uPerPixel.value === 1 },
    { label: 'Shadows', action: 'view:shadows', check: () => view.shadows },
    { label: '3D studs near the camera', action: 'view:studs', check: () => view.studs3d },
    { label: 'Soft bevels', action: 'view:bevels', check: () => view.bevels },
    { label: '16-bit dither', action: 'view:dither', check: () => shared.uDither16.value === 1 },
    { label: '640 pixel mode', action: 'view:lowres', check: () => view.lowres },
    { label: 'Anti-aliasing (after reload)', action: 'view:aa', check: () => antialias },
  ],
  Character: [
    { label: 'Customize...', action: 'character', icon: 'user_edit' },
    { label: 'Reset Character', action: 'reset-character', icon: 'cross' },
  ],
  Play: [
    {
      label: 'Play / Edit',
      action: 'play',
      get key() {
        return key1('edit.toggle');
      },
      icon: 'control_play_blue',
    },
    { label: 'Host Settings...', action: 'room-rules', icon: 'world' },
    { label: 'Use My Settings (host)', action: 'host-source', check: () => gameRules.host.source === 'host' },
    { label: 'Choose Team...', action: 'team', icon: 'group' },
  ],
  Help: [
    { label: 'Controls', action: 'help', icon: 'keyboard' },
    { label: 'Controller and Touch...', action: 'input-help', icon: 'controller' },
    { label: 'Customize Controls...', action: 'controls', icon: 'cog' },
    { sep: true, label: '' },
    { label: 'About Octabrix...', action: 'about', icon: 'information' },
  ],
};

async function onMenu(a: MenuAction) {
  switch (a) {
    case 'new-empty':
      session.loadFrom(emptyWorld());
      ui.status('New empty level.');
      break;
    case 'new-test':
      session.loadFrom(buildTestWorld());
      ui.status('Loaded the test world.');
      break;
    case 'open':
      ui.fileInput.value = '';
      ui.fileInput.click();
      break;
    case 'save':
      download(new Blob([(await saveBinary(world)) as BlobPart], { type: 'application/octet-stream' }), 'level.octb');
      ui.status(`Saved ${world.bricks.size} bricks.`);
      break;
    case 'export-json':
      download(new Blob([toJSON(world)], { type: 'application/json' }), 'level.json');
      break;
    case 'undo':
      if (!session.undo()) ui.status('Nothing to undo.');
      break;
    case 'redo':
      if (!session.redo()) ui.status('Nothing to redo.');
      break;
    case 'character':
      // while playing, Character Setup pauses the game (online: holds the player's input) instead of
      // ending the play test: no level reset, no keep / discard question, and play goes on after
      if (play.active && !charPause) {
        charPause = { frozen: play.frozen, locked: play.inputLocked };
        if (!net) play.frozen = true;
        play.inputLocked = true;
        play.input = { forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false, alt: false, duck: false, moveX: 0, moveY: 0 };
        play.setFirstPerson(false);
        play.shoulder = false;
      }
      charEditor.open();
      break;
    case 'reset-character':
      if (play.active) play.resetSelf();
      else ui.status('Reset Character works while playing.');
      break;
    case 'level-rules':
      gameRules.openLevelDialog();
      break;
    case 'room-rules':
      gameRules.openHostDialog();
      break;
    case 'host-source':
      gameRules.toggleSource();
      break;
    case 'team':
      if (!play.active || !gameRules.settings.teams) ui.status('Teams are off (or not playing).');
      else gameRules.openPicker();
      break;
    case 'play':
      togglePlay();
      break;
    case 'title':
      if (net) net.leave();
      else await autosave();
      menuEntry.goToTitle();
      break;
    case 'input-help':
      input.openHelp();
      break;
    case 'about':
      ui.dialog(
        'About Octabrix',
        `<p><b>Octabrix</b>: build with bricks, then play in what you built.</p>
        <p><b>Credits</b></p>
        <ul class="credits">
          <li>Icons: <b>Silk</b> icon set 1.3 by Mark James,
            <a href="http://www.famfamfam.com/lab/icons/silk/" target="_blank" rel="noopener">famfamfam.com/lab/icons/silk</a>,
            licensed under <a href="https://creativecommons.org/licenses/by/2.5/" target="_blank" rel="noopener">Creative Commons Attribution 2.5</a>.</li>
          <li>Font: Comic Neue (SIL Open Font License), used where Comic Sans MS is missing.</li>
          <li>Sounds and music: see the credits files shipped with the game (sounds/CREDITS.md, music/curated/CREDITS.md).</li>
          <li>Cursors, bricks, figures and tools: drawn and modelled for Octabrix.</li>
        </ul>`,
      );
      break;
    case 'help': {
      // the current bindings (Options > Controls), not fixed key names
      const k = (id: string) => escHtml(keysLabel(id));
      const k4 = (p: string) => ['forward', 'left', 'back', 'right'].map((d) => escHtml(key1(`${p}.${d}`))).join(' ');
      const toolKeys = (pre: string, n: number) => {
        const ks = Array.from({ length: n }, (_, i) => key1(`${pre}${i + 1}`));
        return ks.every((x, i) => x === String(i + 1)) ? `1 - ${n}` : escHtml(ks.join(' '));
      };
      ui.dialog(
        'Controls',
        `<table>
          <tr><td><b>Right mouse (hold)</b></td><td>look around</td></tr>
          <tr><td><b>${k('edit.turnLeft')} / ${k('edit.turnRight')}</b></td><td>turn the camera left / right</td></tr>
          <tr><td><b>${k4('edit')}</b></td><td>fly; ${k('edit.up')} up, ${k('edit.down')} down, ${k('edit.fast')} faster, wheel = speed</td></tr>
          <tr><td><b>${k('edit.use')}</b></td><td>use the tool</td></tr>
          <tr><td><b>${toolKeys('edit.tool', 9)}</b></td><td>${TOOL_ORDER.map((t) => t.label).join(', ')}</td></tr>
          <tr><td><b>${k('edit.rotate')} / ${k('edit.rotateBack')}</b></td><td>turn the brick being placed or moved; otherwise change the tool's option (surface, Lock / Anchor, Stretcher and Mover mode, paint colour)</td></tr>
          <tr><td><b>${k('edit.tip')} / ${k('edit.tipBack')}</b></td><td>tip the brick being placed or moved onto its side (either way); ${k('edit.flip')} flips it upside down</td></tr>
          <tr><td><b>Alt (hold)</b></td><td>Stretcher and Axis Pull move in 0.2-stud steps</td></tr>
          <tr><td><b>${k('edit.cancel')}</b></td><td>cancel a drag, or drop the selected brick (Axis Stretch, Axis Pull)</td></tr>
          <tr><td><b>${k('edit.undo')} / ${k('edit.redo')}</b></td><td>undo / redo</td></tr>
          <tr><td><b>Ctrl+S / Ctrl+O</b></td><td>save / open a level file</td></tr>
          <tr><td><b>${k('edit.swap')}</b></td><td>building tools / weapons</td></tr>
          <tr><td colspan="2"><b>Play mode</b> (${k('edit.toggle')})</td></tr>
          <tr><td><b>${k4('play')}, ${k('play.jump')}</b></td><td>move, jump (hold ${k('play.jump')} with a saber to jump higher; jump while moving to flip)</td></tr>
          <tr><td><b>${k('play.walk')}</b></td><td>walk</td></tr>
          <tr><td><b>${k('play.turnLeft')} / ${k('play.turnRight')}</b></td><td>turn the camera left / right</td></tr>
          <tr><td><b>Wheel, ${k('play.zoomIn')} / ${k('play.zoomOut')}</b></td><td>zoom; all the way in is first person (click to capture the mouse, Esc lets it go); ${k('play.view')} switches first / third person</td></tr>
          <tr><td><b>${k('play.attack')}</b></td><td>attack, or use the building tool in hand</td></tr>
          <tr><td><b>${k('play.alt')} / ${k('play.duck')}</b></td><td>alt attack / duck</td></tr>
          <tr><td><b>${toolKeys('play.slot', 10).replace('1 - 10', '1 - 8, 9, 0')}</b></td><td>building tools, your weapon, empty hands</td></tr>
          <tr><td><b>${k('play.stance')}</b></td><td>saber stance: fast / medium / strong</td></tr>
          <tr><td><b>${escHtml(keysLabel('play.scoreboard', true))}</b></td><td>scoreboard: tap to show or hide, hold to peek</td></tr>
        </table>
        <p>Change any of these in Help &gt; Customize Controls (or Options &gt; Controls on the title screen).</p>
        <p>Your level is also kept automatically in this browser.</p>`,
      );
      break;
    }
    case 'controls':
      input.openControls();
      break;
    default:
      if (a === 'ctf:apply') {
        if (play.active) ui.status('Go back to the editor first.');
        else ui.status(ctf.applyToLevel(session));
      } else if (a.startsWith('npc:')) npcs.onMenu(a);
      else if (a.startsWith('view:')) {
        const v = a.slice(5);
        if (v.startsWith('look')) setLook(Number(v.slice(4)));
        else if (v.startsWith('env')) {
          // the View menu's sky is the level's sky (Level Settings shows the same choice)
          view.env = Number(v.slice(3));
          gameRules.setLevel({ sky: ENVS[view.env].id });
        }
        else if (v === 'fog') {
          const cur = fogModes.indexOf(shared.uFog.value.w as FogMode);
          const next = fogModes[(cur + 1) % fogModes.length];
          if (next === FogMode.Linear) shared.uFog.value.set(120, 420, 0.006, next);
          else shared.uFog.value.set(0, 0, next === FogMode.Exp ? 0.006 : 0.0062, next);
          ui.status(`Fog: ${['off', 'linear', 'exp', 'exp2'][next]}`);
          return;
        } else if (v === 'vfog') shared.uVertexFog.value ^= 1;
        else if (v === 'pp') shared.uPerPixel.value ^= 1;
        else if (v === 'bevels') view.bevels = !view.bevels;
        else if (v === 'dither') shared.uDither16.value ^= 1;
        else if (v === 'studs') view.studs3d = !view.studs3d;
        else if (v === 'shadows') view.shadows = !view.shadows;
        else if (v === 'aa') {
          localStorage.setItem(AA_KEY, antialias ? '0' : '1');
          ui.dialog('Anti-aliasing', `Anti-aliasing will be <b>${antialias ? 'off' : 'on'}</b> after you reload the page.`);
          return;
        }
        else if (v === 'lowres') view.lowres = !view.lowres;
        applyView();
      }
  }
}

ui = new EditorUI(build, () => world.palette, menus, setTool, onMenu);
ui.onWeapon = (id) => equipWeaponInEdit(id);
// the tool bar shows the Editor's tool keys (Options > Controls)
const applyToolKeys = () => ui.setToolKeys((i) => (keysOf(`edit.tool${i + 1}`).length ? key1(`edit.tool${i + 1}`) : ''));
applyToolKeys();
onBindings(applyToolKeys);

// character editor: the camera orbits the player's figure where it stands while open.
// Drag with either mouse button to turn around it, wheel to zoom.
let savedPose: { pos: THREE.Vector3; yaw: number; pitch: number } | null = null;
let orbit: { yaw: number; pitch: number; dist: number; dragging: boolean } | null = null;
function applyOrbit() {
  if (!orbit) return;
  const p = player.root.position;
  const { yaw, pitch, dist } = orbit;
  const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  // aim a little to the figure's side so the editor panel on the right does not cover it
  const target = new THREE.Vector3(p.x, p.y + 2.6, p.z).addScaledVector(right, 0.2 * dist);
  fly.setPose(target.addScaledVector(dir, -dist), yaw, pitch);
}
canvas.addEventListener('mousedown', (e) => {
  if (orbit && (e.button === 0 || e.button === 2)) orbit.dragging = true;
});
window.addEventListener('mouseup', () => {
  if (orbit) orbit.dragging = false;
});
document.addEventListener('mousemove', (e) => {
  if (!orbit?.dragging) return;
  orbit.yaw -= e.movementX * 0.008;
  orbit.pitch = THREE.MathUtils.clamp(orbit.pitch - e.movementY * 0.006, -1.2, 1.2);
});
canvas.addEventListener('wheel', (e) => {
  if (orbit) orbit.dist = THREE.MathUtils.clamp(orbit.dist * (e.deltaY > 0 ? 1.12 : 0.89), 4, 30);
});
const charEditor = new CharacterEditor(
  () => player.spec,
  (spec) => {
    player.setSpec(spec);
    shadowVersion = -1; // the figure changed: redraw its shadow
    outfitDirty = true;
  },
  () => {
    savedPose = { pos: camera.position.clone(), yaw: fly.yaw, pitch: fly.pitch };
    if (!play.active) groundPlayer(); // paused play keeps the figure where it stands
    orbit = { yaw: player.root.rotation.y, pitch: -0.12, dist: 9, dragging: false }; // start facing the figure
    applyOrbit();
    tools.cancelDrag();
    tools.hidePreviews();
    document.body.classList.add('editing-character');
  },
  () => {
    orbit = null;
    if (savedPose) fly.setPose(savedPose.pos, savedPose.yaw, savedPose.pitch);
    document.body.classList.remove('editing-character');
    if (charPause) {
      // back to the paused play test, as it was
      if (!net) play.frozen = charPause.frozen;
      play.inputLocked = charPause.locked;
      charPause = null;
    }
    if (resumeAfterCharacter) {
      resumeAfterCharacter = false;
      if (!play.active) togglePlay();
    }
  },
);
/** Character Setup opened while playing: what to put back when it closes (see onMenu 'character'). */
let charPause: { frozen: boolean; locked: boolean } | null = null;
build.listen(() => tools.panelChanged());

ui.fileInput.addEventListener('change', async () => {
  const f = ui.fileInput.files?.[0];
  if (!f) return;
  try {
    const w = f.name.toLowerCase().endsWith('.json') ? fromJSON(await f.text()) : await loadBinary(new Uint8Array(await f.arrayBuffer()));
    session.loadFrom(w);
    ui.status(`Opened ${f.name}: ${w.bricks.size} bricks.`);
  } catch (err) {
    // (escaped: a parser's message can quote the file's own bytes, which must never become markup)
    ui.dialog('Could not open level', escHtml(String((err as Error).message ?? err)));
  }
});

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---- camera & pointer ----------------------------------------------------------
const fly = new FlyCam(camera, canvas);
fly.sensitivity = menuEntry.mouseSensitivity();
const camParam = params.get('cam')?.split(',').map(Number);
if (camParam && camParam.length >= 5) {
  fly.setPose(new THREE.Vector3(camParam[0], camParam[1], camParam[2]), THREE.MathUtils.degToRad(camParam[3]), THREE.MathUtils.degToRad(camParam[4]));
} else {
  fly.setPose(new THREE.Vector3(22, 14, 30), THREE.MathUtils.degToRad(25), THREE.MathUtils.degToRad(-18));
}

// ---- weapons: projectiles, explosions, health ---------------------------------------
applyCursors();
const healthBar = new HealthBar();
const projectiles = new Projectiles(
  world,
  opaqueMat,
  (removed, restored) => {
    for (const b of removed) {
      const gone = world.remove(b.id);
      if (gone) chunks.removed(gone);
    }
    for (const b of restored) {
      world.insert(b);
      chunks.inserted(b);
    }
  },
  // NPC rockets hurt the player under the damage rules; the player's own hurt half (play/npcs.ts)
  (at, radius, damage, push, owner) => play.applyExplosion(at, radius, damage, push, npcs.ownerCombatant(owner)),
);
scene.add(projectiles.group);
preloadSounds(['weapon/blaster_fire', 'weapon/rocket_fire', 'weapon/explosion', 'brick/clatter', 'player/footstep', 'player/scream']);
/** Where the cursor points (play mode aims at it, period style). */
const aimNDC = new THREE.Vector2(0, 0);
/** Health regained per second in play mode. */
const lastShot = new Map<string, number>();
const REFIRE: Record<string, number> = { 'tool-megaphone-blaster': 0.35, 'tool-rocket-launcher': 0.9 };
/** 0 just fired .. 1 ready (weapons without a reload are always ready). */
function reloadFraction(toolId: string | null | undefined): number {
  const r = toolId ? REFIRE[toolId] : undefined;
  if (!r) return 1;
  return Math.min(1, (performance.now() / 1000 - (lastShot.get(toolId!) ?? -10)) / r);
}
function fireWeapon(toolId: string | null) {
  if (!toolId) return;
  if (toolId.includes('saber')) return sound('weapon/saber_swing', { at: player.root.position });
  if (toolId === 'tool-sword' || toolId === 'tool-cutlass') return sound('weapon/sword_swing', { at: player.root.position });
  const kind = toolId === 'tool-megaphone-blaster' ? 'bolt' : toolId === 'tool-rocket-launcher' ? 'rocket' : null;
  if (!kind) return;
  if (reloadFraction(toolId) < 1) return;
  lastShot.set(toolId, performance.now() / 1000);
  // muzzle: in front of the raised weapon hand
  const f = player.root.rotation.y;
  const fwd = new THREE.Vector3(Math.sin(f), 0, Math.cos(f));
  const side = new THREE.Vector3(fwd.z, 0, -fwd.x).multiplyScalar(player.spec.handedness === 'left' ? 1 : -1);
  const muzzle = player.root.position.clone().add(new THREE.Vector3(0, 4.1, 0)).addScaledVector(fwd, 2.6).addScaledVector(side, 1.5);
  // aim at whatever is under the cursor (or far along the cursor ray)
  raycaster.setFromCamera(aimNDC, camera);
  const hit = pickGrid(world, raycaster.ray, 400);
  const target = hit ? hit.point : raycaster.ray.at(300, new THREE.Vector3());
  const dir = target.clone().sub(muzzle);
  if (dir.lengthSq() < 0.01) dir.copy(fwd);
  projectiles.fire(kind, muzzle, dir, (player.weaponColor() ?? [255, 60, 40]) as [number, number, number]);
}

// ---- special bricks (play/specials.ts): Configure panel, decorations, play-mode effects ----
const specials = initSpecials({ world, session, tools, scene, shared, opaqueMat, alphaMat, player, status: (m) => ui.status(m) });

// ---- brick physics and vehicles (physics/physics.ts) ----------------------------------
const physics = initPhysics({ world, session, chunks, scene, opaqueMat, alphaMat, player, fly });
// planes fly where the pilot points: the mouse cursor while the mouse is the input (else the middle of
// the view, pushed by the stick / keys), as a world direction through the camera (physics/vehicles.ts)
physics.pointerAim = () => (input.kind === 'kbm' ? { x: aimNDC.x, y: aimNDC.y } : null);
const planeRay = new THREE.Raycaster();
physics.screenAim = (x, y) => {
  planeRay.setFromCamera(new THREE.Vector2(x, y), camera);
  return planeRay.ray.direction.clone();
};
projectiles.blastHandler = (at, r) => physics.blast(at, r);
projectiles.extraHit = (ray, max) => physics.raycast(ray, max);
projectiles.brickHit = (id, p, dir, imp) => void physics.hitBrick(id, p, dir, imp);

// ---- play mode (play/controller.ts) -----------------------------------------------
/** Red edge flash when hurt, deep red while dead (ui/hud.ts). */
const damageFlash = new DamageFlash();
const play = new PlayMode({
  world,
  player,
  camera,
  fly,
  canvas,
  setBuildTool: (id) => setTool(id),
  onAttack: (id) => fireWeapon(id),
  canAttack: (id) => reloadFraction(id) >= 1,
  onHeldBuildTool: (id) => {
    if (id) document.body.dataset.held = id;
    else delete document.body.dataset.held;
  },
  onDeath: (from) => {
    // online the host keeps the scores (a member's own falls and lava deaths are reported to it)
    if (!net || net.isHost) scores.kill(gameRules.localCombatant(), from, from.kind === 'world' && (from.id === 'lava' || from.id === 'fall') ? from.id : 'weapon');
    net?.localDied(from);
    sound('player/death', { at: play.pos });
    sound('player/scream', { at: play.pos }); // random pitch 0.85-1.2 (audio/sounds.ts)
  },
  onRespawn: () => sound('player/respawn', { at: play.pos }),
  onDamaged: (n) => {
    damageFlash.hit(n);
    hurtSound('local', play.pos);
  },
  specials: specials.playHooks,
  physics: physics.playHooks,
  onToggle: (on) => {
    healthBar.show(on);
    tools.cancelDrag();
    tools.hidePreviews();
    document.body.classList.toggle('playing', on);
    gameRules.onToggle(on);
    if (on && !net) scores.reset(); // a fresh scoreboard each time play starts (online: the room's game goes on)
    if (net) {
      // online the level is shared: no snapshot to go back to, and only the host simulates bricks
      if (net.isHost) void physics.setActive(on);
      if (!on) {
        projectiles.clearAll();
        combatFx.marks.clearAll();
        specialFx.clearAll();
        net.simStopped();
      }
    } else if (on) {
      session.beginPlay();
      void physics.setActive(true); // after the snapshot: physics lifts loose bricks out of the grid
    } else {
      // back to the editor: moving bodies put back, no shots, debris or burn marks; blasted bricks always come back
      void physics.setActive(false);
      projectiles.restoreAll();
      projectiles.clearAll();
      combatFx.marks.clearAll();
      specialFx.clearAll(); // ambient / lava loops, teleport flashes and sparks
      // bricks built, moved or destroyed while playing: ask whether to keep them (scripts discard)
      if (!session.playChanged()) session.endPlay();
      else if (fresh) session.endPlay();
      else
        void confirmBox('Back to the editor', 'Keep the changes made to the level while playing?', 'Keep', 'Discard').then((keep) => {
          if (keep) session.keepPlay();
          else session.endPlay();
          ui.status(keep ? 'Kept the changes made while playing.' : 'Discarded the changes made while playing.');
        });
    }
    ui.status(on ? 'Play mode.' : 'Edit mode.');
  },
});
specials.attach(play);
physics.attach(play);
// the building tools reach bricks of moving bodies: the host's (and offline) physics, or on an online
// member the bodies netplay draws for the host
tools.bodyPick = {
  pick: (ray, max) => (net && !net.isHost ? net.bodies.picker.pick(ray, max) : physics.picker.pick(ray, max)),
  frameOf: (id) => (net && !net.isHost ? net.bodies.picker.frameOf(id) : physics.picker.frameOf(id)),
  worldOf: (id) => (net && !net.isHost ? net.bodies.picker.worldOf(id) : physics.picker.worldOf(id)),
};
// ---- special brick sounds, ambient water / lava loops, teleport effect (play/specialFx.ts) ----
const specialFx = new SpecialFx({ scene, world, specials, play, physics });
// ---- combat feel and sound: blade contact, burn marks, impacts, every game sound -------------
const combatFx = installCombatFx({
  scene,
  world,
  player,
  play,
  chunks,
  viewHeight: () => renderer.domElement.height,
  // blades hit moving bodies too, and push what they hit (online members report it to the host)
  bricks: {
    ray: (ray, len) => {
      const h = tools.bodyPick?.pick(ray, len);
      return h?.hit.brick ? { t: h.hit.t, point: ray.at(h.hit.t, new THREE.Vector3()), brick: h.hit.brick } : null;
    },
    hit: (id, p, dir, imp) => void physics.hitBrick(id, p, dir, imp),
  },
});
installGameSounds({ session, tools, ui, play, camera, reload: () => reloadFraction(player.heldTool) });
// ---- NPCs (play/npcs.ts): spawner figures in edit mode, AI in play mode; Edit menu: No Target ----
// ---- own figure fade when close, first person and its viewmodel, camera options (play/camView.ts) ----
const camView = new CamView({ play, player, camera, fly, canvas, shared });
// ---- Safe Chat (ui/safeChatUi.ts): pick a phrase, a bubble over the speaker; online the room relays it ----
const chatBubbles = new ChatBubbles(camera);
const chatMenu = new SafeChatMenu((id) => {
  if (!play.active) return;
  chatBubbles.say('local', { pos: play.pos, alive: () => play.active }, id);
  net?.say(id);
});
const npcs = initNpcs({
  world,
  session,
  scene,
  shared,
  player,
  play,
  projectiles,
  fly,
  camera,
  physics,
  playerCombatant: () => gameRules.localCombatant(),
  status: (m) => ui.status(m),
  spawnFor: (team) => specials.spawnSpot(team, 'random'),
  specials,
  tools,
});
menus.Edit.push(...npcs.menuItems());
menus.View.push({ sep: true, label: '' }, { label: 'NPC waypoints in play (debug)', action: 'npc:waypoints' as MenuAction, check: () => npcs.showWaypointsInPlay });
function togglePlay() {
  if (!play.active) {
    if (document.body.classList.contains('editing-character')) charEditor.close();
    groundPlayer();
  } else if (net && !net.canEdit()) {
    ui.status('Building is off in this room: the host has not allowed building tools.');
    return;
  }
  play.setActive(!play.active);
}
// ---- game settings: the level's, or the host's (play/gameRules.ts) -------------------------
const gameRules = new GameRules({
  world,
  play,
  specials,
  player,
  camera,
  setEnvironment: (env) => {
    envOverride = env;
    applyEnvironment();
  },
  levelEdited: () => session.touch(),
  previewSky: (id) => {
    const i = ENVS.findIndex((e) => e.id === id);
    if (i >= 0 && !params.has('env')) {
      view.env = i;
      applyView();
    }
  },
  status: (m) => ui.status(m),
});
function applyRules() {
  gameRules.apply();
}

// ---- team games: auto setup (team spawns, flag stands) and Capture the Flag (play/ctf.ts) ----
const ctf = new CtfGame({
  world,
  scene,
  mat: opaqueMat,
  play,
  specials,
  figures: () => {
    const out: CtfFigure[] = [];
    if (play.active)
      out.push({ key: combatantKey(gameRules.localCombatant()), name: gameRules.playerName(), team: gameRules.team, pos: play.pos, alive: play.dead <= 0, body: player.body, local: true });
    for (const n of npcs.npcs.values())
      out.push({ key: `npc:${n.brickId}`, name: n.label, team: npcs.teamOf(n), pos: n.pos, alive: n.alive && !n.gone, body: n.ch.body, npc: { id: n.brickId, bot: n.cfg.type === 'bot' && n.cfg.align === 'player' } });
    if (net) out.push(...net.ctfFigures());
    return out;
  },
  restartLocal: () => play.respawnNow(),
  restartNpcs: () => npcs.respawnAll(),
  status: (m) => ui.status(m),
  firstPerson: () => play.viewFirstPerson,
});
npcs.objective = (n) => ctf.objectiveFor(n.brickId);
menus.Edit.push({ sep: true, label: '' }, { label: 'Apply Team Setup to Level', action: 'ctf:apply' });

// ---- scoreboard / player list (ui/scoreboard.ts, play/scores.ts): top-right in play -------------
scores.addSource(() =>
  play.active
    ? [
        {
          key: combatantKey(gameRules.localCombatant()),
          name: gameRules.playerName(),
          kind: 'player',
          local: true,
          team: gameRules.team,
          color: player.weaponColor(),
          look: { spec: player.spec, override: player.override },
          ping: net?.myPing() ?? null, // "-" offline
          country: localCountry(),
          dead: play.dead > 0,
        },
      ]
    : [],
);
const scoreboard = new Scoreboard(() => play.active);

/** Which set the editor's tool bar shows; Tab swaps it (shared with the play-mode hotbar). */
let editSet: 'build' | 'weapons' = 'build';
/** The editor pointer works in edit mode on the build set, or in play mode with a building tool in hand. */
const editorPointer = () => (orbit ? false : play.active ? play.buildTool !== null : editSet === 'build');
function swapSet() {
  editSet = editSet === 'build' ? 'weapons' : 'build';
  play.setSet(editSet);
  if (!play.active) {
    tools.cancelDrag();
    tools.hidePreviews();
    ui.setToolbarSet(editSet, player.heldTool ?? null);
    if (editSet === 'build') tools.refresh();
    ui.status(editSet === 'build' ? 'Building tools.' : 'Weapons.');
  }
}
function equipWeaponInEdit(id: string | null) {
  const cur = player.heldTool ?? null;
  player.setHeldTool(cur === id ? null : id);
  ui.setToolbarSet('weapons', player.heldTool ?? null);
}

const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2(0, 0);
let mouseSeen = false; // no ghost until the mouse has been over the view
function updateRay() {
  if (!mouseSeen) return;
  raycaster.setFromCamera(mouse, camera);
  tools.pointerMove(raycaster.ray);
}
/** First person: the building tools and weapons aim at the middle of the view (the crosshair). */
function centrePointer() {
  aimNDC.set(0, 0);
  if (!editorPointer()) return;
  mouseSeen = true;
  mouse.set(0, 0);
}
function setMouse(clientX: number, clientY: number) {
  mouseSeen = true;
  const r = canvas.getBoundingClientRect();
  mouse.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
}
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  if (play.centreAim) return; // first person, the shoulder view and a pad aim at the crosshair (the middle of the view)
  aimNDC.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  if (fly.isLooking || !editorPointer()) return;
  tools.fineSnap = e.altKey;
  setMouse(e.clientX, e.clientY);
  updateRay();
});
/** The binding that uses the tool: attack in play mode (a building tool in hand), Use in the editor. */
const useAction = () => (play.active ? 'play.attack' : 'edit.use');
canvas.addEventListener('mousedown', (e) => {
  if (!matchesMouse(useAction(), e.button) || !editorPointer()) return;
  if (play.centreAim) centrePointer();
  else setMouse(e.clientX, e.clientY);
  updateRay();
  tools.pointerDown(e.shiftKey);
});
window.addEventListener('mouseup', (e) => {
  const m = `Mouse${e.button}`;
  if ((usesCode('edit.use', m) || usesCode('play.attack', m)) && tools.dragging) tools.pointerUp();
});

// every key goes through the bindings (input/actions.ts; Options > Controls)
const EDIT_TOOL_KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `edit.tool${n}`);
/** Alt held: the Stretcher and Axis Pull step 0.2 studs (fine grid). */
function setFineSnap(on: boolean) {
  if (tools.fineSnap === on) return;
  tools.fineSnap = on;
  if (tools.dragging) tools.refresh();
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'AltLeft' || e.code === 'AltRight') {
    setFineSnap(true);
    if (tools.dragging) e.preventDefault();
  }
  if (isTyping(e)) return;
  if (matchesKey(play.active ? 'play.swap' : 'edit.swap', e)) {
    e.preventDefault();
    swapSet();
    return;
  }
  if (matchesKey(play.active ? 'play.toggle' : 'edit.toggle', e)) {
    togglePlay();
    return;
  }
  if (play.active && !e.repeat && matchesKey('play.chat', e)) {
    e.preventDefault();
    if (play.inputLocked) return;
    chatMenu.toggle();
    return;
  }
  if (matchesKey(play.active ? 'play.menu' : 'edit.menu', e)) {
    e.preventDefault();
    input.openGameMenu();
    return;
  }
  // a key bound to the tool's use (instead of / as well as a mouse button)
  if (!e.repeat && matchesKey(useAction(), e) && editorPointer()) {
    updateRay();
    tools.pointerDown(e.shiftKey);
  }
  if (play.active) {
    // play mode handles its own keys, except those meant for the building tool in hand
    if (play.buildTool) {
      const a = bestMatch(e, ['play.turn', 'play.turnBack', 'play.tip', 'play.tipBack', 'play.flip', 'play.cancel']);
      if (a === 'play.turn') tools.rotate(1);
      else if (a === 'play.turnBack') tools.rotate(-1);
      else if (a === 'play.tip') tools.tip(1);
      else if (a === 'play.tipBack') tools.tip(-1);
      else if (a === 'play.flip') tools.flip();
      else if (a === 'play.cancel') {
        tools.cancelDrag();
        tools.refresh();
      }
    }
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  const a = bestMatch(e, ['edit.undo', 'edit.redo', 'edit.rotate', 'edit.rotateBack', 'edit.tip', 'edit.tipBack', 'edit.flip', 'edit.cancel', ...EDIT_TOOL_KEYS]);
  if (a === 'edit.undo') {
    e.preventDefault();
    session.undo();
  } else if (a === 'edit.redo') {
    e.preventDefault();
    session.redo();
  } else if (a === 'edit.rotate') {
    tools.rotate(1);
  } else if (a === 'edit.rotateBack') {
    tools.rotate(-1); // Shift+R turns the other way
  } else if (a === 'edit.tip') {
    tools.tip(1);
  } else if (a === 'edit.tipBack') {
    tools.tip(-1);
  } else if (a === 'edit.flip') {
    tools.flip();
  } else if (a === 'edit.cancel') {
    tools.cancelDrag();
    tools.refresh();
  } else if (a && EDIT_TOOL_KEYS.includes(a)) {
    const n = EDIT_TOOL_KEYS.indexOf(a) + 1;
    if (editSet === 'weapons') {
      const w = weaponItems()[n - 1];
      if (w) equipWeaponInEdit(w.slot.slice(2));
      return;
    }
    const t = TOOL_ORDER[n - 1];
    if (t) setTool(t.id);
  } else if (ctrl && e.code === 'KeyS') {
    e.preventDefault();
    void onMenu('save');
  } else if (ctrl && e.code === 'KeyO') {
    e.preventDefault();
    void onMenu('open');
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'AltLeft' || e.code === 'AltRight') setFineSnap(false);
  if (tools.dragging && (usesCode('edit.use', e.code) || usesCode('play.attack', e.code))) tools.pointerUp();
});

// ---- gamepad and touch (input/): the same actions as the keys and mouse above ----------------
input.attach({
  play,
  fly,
  world,
  canvas,
  tools,
  togglePlay,
  swapSet,
  setTool,
  scoreboardPeek: (on) => scoreboard.peek(on),
  scoreboardToggle: () => scoreboard.toggle(),
  editSet: () => editSet,
  equipWeapon: (id) => equipWeaponInEdit(id),
  heldTool: () => player.heldTool ?? null,
  pointAt: (x, y) => {
    aimNDC.set(x, y);
    if (!editorPointer()) return;
    mouseSeen = true;
    mouse.set(x, y);
    updateRay();
  },
  editorPointer,
  menu: (a) => void onMenu(a as MenuAction),
  status: (m) => ui.status(m),
  // the Esc menu (input/index.ts openGameMenu)
  online: () => (net ? { owner: () => net!.isHost, kick: (id, minutes) => net!.kick(id, minutes) } : null),
  players: () =>
    net
      ? net.players()
      : scores
          .roster()
          .filter((r) => r.kind === 'player' || r.bot)
          .map((r) => ({ id: r.key, name: r.name, team: r.team, ping: r.ping, you: !!r.local, bot: !!r.bot })),
  character: () => {
    resumeAfterCharacter = play.active;
    void onMenu('character');
  },
  options: () => openOptionsOverlay(),
  canEdit: () => !net || net.canEdit(),
  quit: () => void onMenu('title'),
  resetCharacter: () => play.resetSelf(),
});

/** Character Setup was opened from the game menu while playing: play resumes when it closes. */
let resumeAfterCharacter = false;
/** Options over the game (the title's Options screen); the graphics are applied when it closes. */
function openOptionsOverlay() {
  if (document.getElementById('options-overlay')) return;
  const host = document.createElement('div');
  host.className = 'm-shade';
  host.id = 'options-overlay';
  document.body.append(host);
  optionsScreen({
    host,
    back: () => {
      host.remove();
      menuEntry.applyStoredGraphics(menuEntry.storedGraphics(false), view, shared, params);
      fly.sensitivity = menuEntry.mouseSensitivity();
      applyView();
    },
    open: () => {},
    finish: () => {},
    playerName: async () => gameRules.playerName(),
  });
}

session.onChange = () => {
  tools.refresh();
  groundPlayer();
  applyRules();
};

// ---- sizing ----------------------------------------------------------------
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (view.lowres) {
    renderer.setPixelRatio(1);
    renderer.setSize(640, Math.round((640 * h) / w), false);
  } else {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h, false);
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ---- autosave --------------------------------------------------------------
let savedRevision = -1;
async function autosave() {
  if (scripted || session.revision === savedRevision || projectiles.busy || physics.busy) return;
  const rev = session.revision;
  try {
    menuEntry.autosaveLevel(toBase64(await saveBinary(world)), world.bricks.size, canvas, () => renderer.render(scene, camera));
    savedRevision = rev;
  } catch {
    ui.status('Autosave failed (browser storage is full?). Use File > Save.');
  }
}
setInterval(autosave, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void autosave();
});

async function initialWorld(): Promise<World> {
  const saved = fresh ? null : menuEntry.latestAutosave();
  if (saved) {
    try {
      return await loadBinary(fromBase64(saved));
    } catch {
      /* fall through to the test world */
    }
  }
  return buildTestWorld();
}

// ---- loop ------------------------------------------------------------------
const timer = new THREE.Timer();
const viewDir = new THREE.Vector3();
let fpsAcc = 0;
let fpsFrames = 0;
const hooks = {
  frames: 0,
  idle: false,
  world,
  session,
  tools,
  build,
  setTool,
  /** Simulate the left button at canvas pixel (x, y) for headless tests. */
  click(x: number, y: number, shift = false) {
    setMouse(x, y);
    updateRay();
    tools.pointerDown(shift);
    if (tools.dragging) tools.pointerUp();
  },
  drag(x0: number, y0: number, x1: number, y1: number) {
    setMouse(x0, y0);
    updateRay();
    tools.pointerDown(false);
    setMouse(x1, y1);
    updateRay();
    tools.pointerUp();
  },
  hover(x: number, y: number) {
    setMouse(x, y);
    updateRay();
  },
  /** Page (client) pixel of a world point in the current view, for click() / hover() (tests). */
  toScreen(x: number, y: number, z: number): [number, number] {
    camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(camera);
    const r = canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  player,
  charEditor,
  ...play.hooks(),
  ...specials.hooks(),
  ...gameRules.hooks(),
  ...physics.hooks(),
  ...specialFx.hooks(),
  ...npcs.hooks(),
  camView: camView.hooks(),
  ctf: {
    game: ctf,
    describe: () => ctf.describe(),
    /** Lockstep: the player, the NPCs and the flags in 1/60 s steps (play mode frozen). */
    advance: (sec: number) => {
      const n = Math.max(1, Math.round(sec * 60));
      for (let k = 0; k < n; k++) {
        npcs.advance(1 / 60);
        ctf.step(1 / 60);
      }
      return ctf.describe();
    },
    applyToLevel: () => ctf.applyToLevel(session),
    /** Review images: beacons over the stands and spawn places (not part of the game). */
    markers: (on: boolean) => ctf.showSetupMarkers(on),
  },
  scoreboard: {
    board: scoreboard,
    describe: () => scoreboard.describe(),
    refresh: () => scoreboard.refresh(true),
    toggle: () => scoreboard.toggle(),
    peek: (on: boolean) => scoreboard.peek(on),
    scores: () => scores.dump(),
    /** Everyone known by name, the unlisted level NPCs too (tests). */
    rosterAll: () => scores.roster(true).map((r) => ({ key: r.key, name: r.name, unlisted: !!r.unlisted, bot: !!r.bot })),
    log: () => scores.log.map((e) => ({ ...e })),
    /** Record a kill as if dealt (tests): victim / killer combatants. */
    kill: (victim: Parameters<typeof scores.kill>[0], killer: Parameters<typeof scores.kill>[1], cause?: Parameters<typeof scores.kill>[2]) => scores.kill(victim, killer, cause),
    portraits: () => ({ ...portraitStats, cached: portraitCacheSize() }),
    country: () => ({ local: localCountry(), locale: localeCountry(), flag: flagUrl(localCountry()) }),
    setOnlineCountry,
  },
  projectiles,
  /** Write the level into its autosave slot now (tests: host it from the title's Play Online). */
  async saveSlot() {
    savedRevision = -1;
    await autosave();
    return savedRevision === session.revision;
  },
  /** Level templates (tests build them in the page). */

  templates: { list: TEMPLATES, stats: lastBuildStats },
  fx: { ...combatFx, soundLog, clearSoundLog },
  THREE,
  catalog: { FACES, PRINTS, ACCESSORIES, defaultSpec },
  /** The sky on show: environment id, cube-map sky id (if any) and whether its faces are loaded (tests). */
  skyState: () => ({ id: (envOverride ?? ENVS[view.env]).id, cube: cubeWanted, loaded: !cubeWanted || (!!cubeShown && scene.background === cubeShown) }),
  /** View menu index of a sky id (tests: menu('view:env' + i)). */
  skyIndex: (id: string) => ENVS.findIndex((e) => e.id === id),
  /** Run an editor menu action, e.g. 'view:env3' (tests). */
  menu: (a: string) => void onMenu(a as MenuAction),
  /** Canvas pixel of a world point (tests aim at handles). */
  project(x: number, y: number, z: number): [number, number] {
    camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(camera);
    const r = canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Fire the weapon in hand once (tests: the reload cursor). */
  fireHeld: () => fireWeapon(player.heldTool ?? null),
  /** Pick the cursor now, as the frame loop does (tests). */
  updateCursor,
  /** Cursor key in use and every cursor's image (tests, review sheets). */
  cursor: () => document.body.dataset.cursor ?? '',
  cursorKey,
  cursorKeys: CURSOR_KEYS,
  cursorImage,
  /** Every Silk icon the UI uses, by URL (tests check they all load). */
  silkIcons: () => SILK_ICONS.map(silkURL),
  /** The status bar's resting tip now (tests: it names the current bindings). */
  hint: () => currentHint(),
  /** Press R / Shift+R through the real key handler (tests). */
  pressKey(code: string, shift = false) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code === 'Escape' ? 'Escape' : code.replace('Key', '').toLowerCase(), shiftKey: shift, bubbles: true }));
  },
  /** Mouse down / move / up at canvas pixels without releasing in between (handle drags). */
  pointerDown(x: number, y: number) {
    setMouse(x, y);
    updateRay();
    tools.pointerDown(false);
  },
  pointerTo(x: number, y: number) {
    setMouse(x, y);
    updateRay();
  },
  pointerUp() {
    tools.pointerUp();
  },
  /** Guest in someone else's lobby (no Lock tool), and the build items offered. */
  setGuest,
  /** Lines in the upper-left message feed (tests). */
  feedLines,
  /** Strength of the red damage flash 0..1 (tests). */
  damageFlash: () => damageFlash.strength,
  buildSlots: () => itemsFor('build').map((it) => it.slot),
  renderToolIcon,
  /** Stand a row of figures (left to right along +X) at (x, y, z); clears the previous row. */
  lineup(specs: CharacterSpec[], x: number, y: number, z: number, spacing = 4.5) {
    for (const c of lineup.splice(0)) c.dispose();
    specs.forEach((sp, i) => {
      const c = new Character(shared, sp);
      c.setOptions({ studs3d: view.studs3d, bevels: view.bevels });
      c.root.position.set(x + i * spacing, y, z);
      scene.add(c.root);
      lineup.push(c);
    });
  },
  /** Override accessory render options on the lineup figures (tests). */
  lineupOptions(o: { studs3d: boolean; bevels: boolean }) {
    for (const c of lineup) c.setOptions(o);
  },
  setCam(x: number, y: number, z: number, yawDeg: number, pitchDeg: number) {
    fly.setPose(new THREE.Vector3(x, y, z), THREE.MathUtils.degToRad(yawDeg), THREE.MathUtils.degToRad(pitchDeg));
    camera.updateMatrixWorld();
  },
  /** Hinge / motor stubs drawn in the chunk meshes (edit mode): face centre, outward normal, kind. */
  jointStubs() {
    const out: { pos: number[]; n: number[]; kind: string }[] = [];
    for (const l of chunks.jointLists())
      for (let i = 0; i < l.length; i += JOINT_STRIDE) out.push({ pos: [l[i], l[i + 1], l[i + 2]], n: [l[i + 3], l[i + 4], l[i + 5]], kind: l[i + 6] === 1 ? 'motor' : 'hinge' });
    return out;
  },
  /** The level file functions (tests: format v1 -> v2 conversion, exact round trips). */
  levelFormat: { saveBinary, loadBinary, toJSON, fromJSON },
  /** Every exposed stud in the chunk meshes: x, y, z (base centre) and the face it stands on (tests). */
  studEntries() {
    const out: number[][] = [];
    for (const l of chunks.studLists()) for (let i = 0; i < l.length; i += STUD_STRIDE) out.push([l[i], l[i + 1], l[i + 2], l[i + 6]]);
    return out;
  },
  /** 3D studs drawn near the camera now, per level of detail, with the first instance's up axis (tests). */
  nearStudsDrawn() {
    const m = new THREE.Matrix4();
    return nearStuds.mesh.children.map((c) => {
      const im = c as THREE.InstancedMesh;
      const ups: number[][] = [];
      for (let i = 0; i < Math.min(im.count, 4000); i++) {
        im.getMatrixAt(i, m);
        const e = m.elements;
        ups.push([e[4], e[5], e[6], e[12], e[13], e[14]]);
      }
      return { count: im.count, ups };
    });
  },
  /** 3D studs on (View menu / Options) right now (tests). */
  studs3dOn: () => view.studs3d,
  /** How far 3D studs reach now (Options > 3D stud distance) and the near-stud mesh slots (tests). */
  studReach: () => ({ radius: studReach.radius, lods: [...studReach.lods], shader: shared.uStudNear.value.w, caps: nearStuds.capacities() }),
  /** Fine-grid occupancy figures (tests): bricks, full cells, partial cells and entries. */
  gridStats: () => world.stats(),
  /** Save the level to a binary file and open that file again, as File > Open does (tests). */
  async reloadLevel() {
    const bin = await saveBinary(world);
    session.loadFrom(await loadBinary(bin));
    return bin.length;
  },
  /** Save to binary and JSON, load both back, and compare every brick field. */
  async roundTrip() {
    const key = (w: World) =>
      [...w.bricks.values()]
        .map((b) => JSON.stringify({ ...b, id: 0, opacity: Math.round(b.opacity * 255) }))
        .sort()
        .join('\n');
    const bin = await saveBinary(world);
    const a = await loadBinary(bin);
    const j = fromJSON(toJSON(world));
    const rk = (w: World) => JSON.stringify(w.rules) + JSON.stringify(w.settings);
    return { bytes: bin.length, bricks: world.bricks.size, binaryOk: key(a) === key(world) && rk(a) === rk(world), jsonOk: key(j) === key(world) && rk(j) === rk(world) };
  },
};
(window as unknown as { __octabrix: typeof hooks }).__octabrix = hooks;

let shadowsPrimed = false;
let shadowVersion = -1;
const lastSun = new THREE.Vector3();
const lastFocusNear = new THREE.Vector3(1e9, 0, 0);
const lastFocusFar = new THREE.Vector3(1e9, 0, 0);
// ---- status bar: a short tip for what is in hand, else what you are doing ---------------------
/** The tips name the current bindings (Options > Controls). "Click" while attack is the left button. */
const clickWord = () => (keysOf('play.attack')[0] === 'Mouse0' ? 'Click' : `Press ${key1('play.attack')}`);
function weaponTip(id: string): string | undefined {
  const c = clickWord();
  const tips: Record<string, string> = {
    'tool-sword': `${c} to swing.`,
    'tool-cutlass': `${c} to swing.`,
    'tool-beam-saber': `${c} to swing. ${key1('play.stance')} changes stance.`,
    'tool-double-beam-saber': `${c} to swing. ${key1('play.stance')} toggles the second blade.`,
    'tool-megaphone-blaster': `${c} to fire.`,
    'tool-rocket-launcher': `${c} to fire a rocket.`,
  };
  return tips[id];
}
/** A building tool's tip with "R" replaced by the turn key in use (play mode or editor). */
function toolTip(id: ToolId): string {
  const turn = key1(play.active ? 'play.turn' : 'edit.rotate');
  return tools.hintFor(id).replace(/\bR\b/g, turn);
}
/** How to drive what you sit in (status bar, when no weapon is in hand). */
function vehicleTip(mode: string): string {
  const k = key1;
  const out = `${k('play.jump')} gets out.`;
  switch (mode) {
    case 'car':
      return `Car: ${k('veh.accel')}/${k('veh.reverse')} drive and reverse, ${k('veh.left')}/${k('veh.right')} steer. ${out}`;
    case 'boat':
      return `Boat: ${k('veh.accel')}/${k('veh.reverse')} forward and back, ${k('veh.left')}/${k('veh.right')} turn. ${out}`;
    case 'plane': {
      const fwd = k('veh.pitchFwd');
      const back = k('veh.pitchBack');
      // (point-to-fly: physics/vehicles.ts; the stick or touch pad aims it the same way)
      return input.kind === 'kbm'
        ? `Plane: it flies toward the mouse. ${fwd}/${back} faster / slower, ${k('veh.left')}/${k('veh.right')} and ${k('veh.climb')}/${k('veh.slow')} turn and climb without the mouse. ${out}`
        : `Plane: the stick steers where it flies; ${fwd} / ${back} faster / slower. ${out}`;
    }
    default:
      return `Passenger seat. ${out}`;
  }
}

function currentHint(): string {
  const held = player.heldTool;
  const weapon = held && !held.startsWith('build-') ? held : null;
  if (play.active) {
    if (play.buildTool) return toolTip(play.buildTool);
    if (weapon) {
      let tip = weaponTip(weapon) ?? `${clickWord()} to use.`;
      // force jumps and staff kicks only when the level / host allows saber acrobatics
      if (play.acrobatics && weapon === 'tool-beam-saber') tip += ` Hold ${key1('play.jump')} to force-jump.`;
      if (play.acrobatics && weapon === 'tool-double-beam-saber') tip += ` ${key1('play.alt')} kicks. Hold ${key1('play.jump')} to force-jump.`;
      return `${accessoryById(weapon)?.name ?? 'Weapon'}: ${tip}`;
    }
    const seated = physics.seatedMode();
    if (seated) return vehicleTip(seated);
    if (play.viewFirstPerson) return `First person: the mouse looks around (click the view if it doesn't), Esc lets it go. ${key1('play.view')} or zoom out for third person; ${key1('play.turnLeft')} / ${key1('play.turnRight')} turn.`;
    if (play.viewShoulder) return `Shoulder view: aim with the crosshair. Tap ${key1('play.shoulder')} (Aim on touch) to leave it; Esc lets the mouse go.`;
    const type = GAME_TYPE_LABELS.find(([id]) => id === gameRules.gameType)?.[1] ?? '';
    const team = ctfActive(gameRules.settings) ? ' - Capture the Flag' : gameRules.settings.teams > 0 ? ' - Team Deathmatch' : '';
    return `Playing ${menuEntry.levelName()}${type ? ` - ${type}` : ''}${team}${npcs.hint()}`;
  }
  if (editSet === 'build') return toolTip(tools.current);
  if (weapon) return `${accessoryById(weapon)?.name ?? 'Weapon'}: ${weaponTip(weapon) ?? `${clickWord()} to use.`}`;
  return `Editing ${menuEntry.levelName()} - ${world.bricks.size} bricks`;
}

/** The view's cursor: the arrow, the building tool in use, or the weapon in hand (ui/hud.ts). */
function cursorKey(): string {
  if (orbit) return 'arrow';
  if (play.active) {
    if (play.buildTool) return `tool-${play.buildTool}`;
    const held = player.heldTool;
    if (held && !held.startsWith('build-')) return `w-${held}`;
    return 'arrow';
  }
  return editSet === 'build' ? `tool-${tools.current}` : 'arrow';
}

function updateCursor() {
  const ck = cursorKey();
  setCursor(ck, ck.startsWith('w-') ? reloadFraction(player.heldTool) : 1);
}

function frame(t?: number) {
  timer.update(t);
  // never negative (the first frames after load can report a time before the last one) nor huge
  const dt = Math.max(0, Math.min(timer.getDelta(), 0.1));
  const before = camera.position.clone();
  const beforeQ = camera.quaternion.clone();
  // the game menu pauses offline play (frozen); online it never pauses
  if (!play.frozen || !play.active) projectiles.update(dt); // also in the editor: the Deleter's puffs
  damageFlash.update(dt);
  ui.setHint(currentHint());
  updateCursor();
  if (play.active) {
    play.update(dt);
    if (!play.frozen) physics.update(dt);
    // slow passive regeneration, period style: the level setting healthRegen (default 1 health per second)
    // (online members get their health from the host)
    if (!play.frozen && (!net || net.isHost) && play.health > 0 && play.health < 100) play.health = Math.min(100, play.health + activeSettings().healthRegen * dt);
    healthBar.set(play.health);
    damageFlash.setDead(play.dead > 0);
    if (!play.buildTool) tools.hidePreviews();
  } else if (orbit) applyOrbit();
  else fly.update(dt);
  if (orbit && play.active) applyOrbit(); // Character Setup over a paused play test: its camera wins
  specials.frame(dt);
  specialFx.frame(dt);
  gameRules.frame(play.frozen && play.active ? 0 : dt); // time of day, nameplates
  scoreboard.frame(dt);
  chatBubbles.frame(dt);
  physics.frame(dt);
  net?.frame(dt); // online: snapshots / own state, other players, the host's bodies
  npcs.frame(dt);
  ctf.frame(dt); // team games: flags, carriers, captures, the CTF HUD
  camView.frame(dt); // after every camera move: fade the figure, first person, viewmodel
  if (play.centreAim) {
    centrePointer();
    if (editorPointer()) updateRay(); // the building ghost stays on the crosshair
  } else if (!fly.isLooking && editorPointer() && (!before.equals(camera.position) || !beforeQ.equals(camera.quaternion))) updateRay();
  tools.frame(camera); // handles keep their size on screen

  chunks.flush();
  camera.getWorldDirection(viewDir);
  shared.uViewDir.value.copy(viewDir).negate();
  shared.uStudNear.value.set(camera.position.x, camera.position.y, camera.position.z, view.studs3d ? shaderStudRadius(studReach) : 0);
  if (view.studs3d) nearStuds.update(camera.position, () => chunks.studLists(), chunks.studsVersion);
  // moving bodies carry their own 3D studs (the shader hands their texture studs over too)
  physics.updateStuds(camera.position, view.studs3d ? studReach : null);
  net?.bodies.updateStuds(camera.position, view.studs3d ? studReach : null);
  chunks.sortTransparent(camera.position);

  // The shadow samplers need initialised depth textures even when shadows are off, or WebGL
  // rejects the draws; so the maps are always rendered at least once.
  if (shared.uShadowOn.value === 1 || !shadowsPrimed) {
    // Shadow maps are only redrawn when something they show could have changed: the near one every
    // frame in play mode (the figure moves) or when the camera moves / the level changes; the far
    // one when the view has moved a few studs or the level changed.
    const changed = chunks.studsVersion !== shadowVersion || sunDir.equals(lastSun) === false;
    for (const [sh, m, near] of [
      [shadowNear, shared.uShadowMatrixNear.value, true],
      [shadowFar, shared.uShadowMatrixFar.value, false],
    ] as const) {
      const focus = camera.position.clone().addScaledVector(viewDir, sh.halfSize * 0.6);
      focus.y = Math.max(0, Math.min(focus.y, camera.position.y - 2));
      const last = near ? lastFocusNear : lastFocusFar;
      const moved = focus.distanceTo(last) > (near ? 0.25 : 4);
      const due = !shadowsPrimed || changed || moved || (near && (play.active || lineup.length > 0 || projectiles.busy));
      if (!due) continue;
      last.copy(focus);
      sh.render(renderer, scene, sunDir, focus);
      m.copy(sh.matrix);
    }
    shadowsPrimed = true;
    shadowVersion = chunks.studsVersion;
    lastSun.copy(sunDir);
  }
  if (skyDirty) bakeSky();
  renderer.render(scene, camera);
  camView.render(renderer); // first-person viewmodel: own camera and FOV, over a cleared depth

  hooks.frames++;
  hooks.idle = !chunks.busy;
  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc >= 0.5) {
    const fps = fpsFrames / fpsAcc;
    fpsAcc = 0;
    fpsFrames = 0;
    ui.stats(`${fps.toFixed(0)} fps | ${world.bricks.size} bricks | ${Math.round(chunks.triangles)} tris | ${renderer.info.render.calls} draws`);
  }
  requestAnimationFrame(frame);
}

setLook(view.look);
menuEntry.applyStoredGraphics(storedGfx, view, shared, params);
if (params.has('studs')) view.studs3d = params.get('studs') === '1';
if (params.has('shadows')) view.shadows = params.get('shadows') !== '0';
if (params.has('bevels')) view.bevels = params.get('bevels') === '1';
applyView();
setTool((params.get('tool') as ToolId) ?? 'place');
const typeParam = params.get('type') as BrickType | null;
if (typeParam) build.set({ type: typeParam, sy: typeParam === 'plate' ? 1 : build.sy });
session.loadFrom(entry?.world ?? (await initialWorld()));
if (envParam >= 0) gameRules.setLevel({ sky: ENVS[envParam].id }); // ?env= (screenshot scripts) sets the level's sky
if (entry?.guest) setGuest(true); // joined a lobby: no Lock tool
if (entry?.online) {
  // an online game: announce our arrival in the feed (other players' joins and leaves come from the room)
  announcePresence(menuEntry.playerName(), player.weaponColor() ?? [255, 60, 40], true);
}
if (entry?.room?.connection?.you) {
  // ---- networked play (netplay/): the room carries the game ----
  net = new NetGame({
    room: entry.room,
    world,
    session,
    chunks,
    scene,
    shared,
    opaqueMat,
    alphaMat,
    player,
    play,
    rules: gameRules,
    npcs,
    physics,
    projectiles,
    specials,
    ctf,
    camera,
    fly,
    status: (m) => ui.status(m),
    damageFlash: (n) => damageFlash.hit(n),
    playerName: () => gameRules.playerName(),
    loadWorld: (w) => session.loadFrom(w),
    closed: (reason) => void message('Online game', reason).then(() => menuEntry.goToTitle()),
  });
  Object.assign(hooks, net.hooks());
  net.onChat = (id, fig, phrase) => chatBubbles.say(id, { pos: fig.pos, alive: () => net?.remotes.get(id) === fig }, phrase);
  setInterval(() => {
    // outfit changes go out at most once a second
    if (outfitDirty && net) {
      outfitDirty = false;
      net.outfitChanged(player.spec);
    }
  }, 1000);
}

if (entry?.play) togglePlay();
if (entry?.note) ui.status(entry.note);
requestAnimationFrame(frame);
