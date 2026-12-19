/**
 * Title screen and menu flow. Shown first; resolves with what the player chose (a level for the
 * editor, or one to play) and tears its renderer down so main.ts can start the game.
 *
 *  - The OCTABRIX logo, built from bricks (logo.ts), falls into place bottom row first.
 *  - Clicking anywhere that is not a button fires a rocket from the middle of the screen toward the
 *    click (the game's own rocket and explosion, play/projectiles.ts); blasted logo bricks come back.
 *  - The sky floats and turns slowly while the time of day drifts (backdrop.ts); music loops.
 *  - Menus: Play Online, Browse Levels, Build a Level, Character Setup, Options.
 *
 * Test hooks: window.__octabrixMenu (see `hooks` below).
 */
import * as THREE from 'three';
import './menu.css';
import { createFFMaterial, createSharedUniforms } from '../render/ffMaterial';
import { createSurfaceTexture } from '../render/surfaces';
import { SunShadows } from '../render/shadows';
import { Projectiles } from '../play/projectiles';
import { pickGrid } from '../edit/picking';
import { loadSpec } from '../character/spec';
import { music } from '../audio/music';
import { preload, setVolume as setSoundVolume } from '../audio/sounds';
import { Backdrop } from './backdrop';
import { Logo } from './logo';
import { CharacterSetup } from './characterSetup';
import { loadOptions, onOptions } from './options';
import { onlineAdapter } from './onlineAdapter';
import { defaultPlayerName, storedPlayerName } from './names';
import { MenuContext, MenuResult, button, el } from './ui';
import { playOnlineScreen } from './playOnline';
import { browseLevelsScreen } from './browseLevels';
import { buildLevelScreen } from './buildLevel';
import { optionsScreen } from './optionsScreen';

type Screen = 'main' | 'online' | 'browse' | 'build' | 'character' | 'options';

/** Seconds between rockets (the launcher's 0.9 s would make clearing the logo a chore). */
const ROCKET_REFIRE = 0.3;
/** Narrow-ish lens for the logo, so the letters at the sides are not stretched. */
const TITLE_FOV = 34;

export interface TitleOptions {
  /** Open Play Online with this room code (from a ?join= link). */
  join?: string;
}

export function runTitle(opts: TitleOptions = {}): Promise<MenuResult> {
  return new Promise((resolve) => {
    const options = loadOptions();
    music.setVolume(options.musicVolume);
    music.setMuted(options.musicMuted);
    setSoundVolume(options.soundVolume);
    preload(['weapons/rocket_launch', 'weapons/explosion_1', 'weapons/explosion_2', 'weapons/explosion_3', 'physics/brick_clatter_1', 'physics/brick_click_1', 'ui/button_click']);

    // ---- renderer: its own canvas on top of the game's, removed when the title closes
    const canvas = el('canvas', 'menu-view');
    canvas.id = 'menu-view';
    document.body.append(canvas);
    document.body.classList.add('title-screen');
    const params = new URLSearchParams(location.search);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: options.graphics.antialias ?? false, preserveDrawingBuffer: params.has('menutest') });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    const camera = new THREE.PerspectiveCamera(TITLE_FOV, 1, 0.1, 2000);

    const shared = createSharedUniforms(createSurfaceTexture());
    const material = createFFMaterial(shared);
    const applyGraphics = () => {
      const g = loadOptions().graphics;
      shared.uBevel.value = (g.bevels ?? true) ? 0.07 : 0;
      shared.uPerPixel.value = g.perPixel ? 1 : 0;
      shared.uDither16.value = g.dither ? 1 : 0;
      backdrop.look = g.look ?? 0;
      backdrop.bake();
    };
    // the brick shader samples the shadow maps even with shadows off, so give it real (empty) ones
    const shadowA = new SunShadows(renderer, 8, 64);
    const shadowB = new SunShadows(renderer, 8, 64);
    shared.uShadowMapNear.value = shadowA.depthTexture;
    shared.uShadowMapFar.value = shadowB.depthTexture;
    shared.uShadowOn.value = 0;
    const backdrop = new Backdrop(renderer, shared, options.graphics.look ?? 0);
    applyGraphics();
    {
      const empty = new THREE.Scene();
      shadowA.render(renderer, empty, backdrop.sunDir, new THREE.Vector3());
      shadowB.render(renderer, empty, backdrop.sunDir, new THREE.Vector3());
    }

    // ---- title scene: logo + rockets
    const titleScene = new THREE.Scene();
    const logo = new Logo(material);
    // the 3D studs and bevels options apply to the title too, live (Options screen)
    const stopOptions = onOptions((o) => {
      logo.refreshStuds();
      charSetup?.character.setOptions({ studs3d: o.graphics.studs3d ?? true, bevels: o.graphics.bevels ?? true });
    });
    titleScene.add(logo.group);
    const projectiles = new Projectiles(
      logo.world,
      material,
      (removed) => logo.blasted(removed), // blasted bricks come back through the logo, falling in
      () => {},
    );
    titleScene.add(projectiles.group);
    let lastRocket = -Infinity;
    let clock = 0;
    let rocketsFired = 0;

    function fireAt(clientX: number, clientY: number): boolean {
      if (clock - lastRocket < ROCKET_REFIRE) return false;
      lastRocket = clock;
      const r = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      const hit = pickGrid(logo.world, ray.ray, 400);
      const target = hit && hit.brick ? hit.point : ray.ray.at(camDist * 2, new THREE.Vector3());
      // from the middle of the screen (not the lens axis: the view is shifted), just in front of the camera
      ray.setFromCamera(new THREE.Vector2(0, 0), camera);
      const from = ray.ray.at(6, new THREE.Vector3());
      const spec = loadSpec();
      projectiles.fire('rocket', from, target.clone().sub(from), (spec.weaponColor ?? [196, 40, 28]) as [number, number, number]);
      rocketsFired++;
      return true;
    }

    // ---- character setup scene
    let screen: Screen = 'main';
    const charSetup = new CharacterSetup(shared, canvas, camera, () => setScreen('main'));

    // ---- DOM
    const ui = el('div', 'title-ui');
    ui.id = 'title-ui';
    const mainMenu = el('div', 'title-menu');
    mainMenu.dataset.screen = 'main';
    const items: [string, Screen][] = [
      ['Play Online', 'online'],
      ['Browse Levels', 'browse'],
      ['Build a Level', 'build'],
      ['Character Setup', 'character'],
      ['Options', 'options'],
    ];
    for (const [label, s] of items) {
      const b = button(label, () => setScreen(s), 'title-btn');
      b.dataset.menu = s;
      mainMenu.append(b);
    }
    const host = el('div', 'title-host');
    // (no music button here: Options has the music volume and mute)
    ui.append(mainMenu, host); // the sky-click rocket is an unlabelled easter egg
    document.body.append(ui);

    let finished = false;
    const ctx: MenuContext = {
      host,
      back: () => setScreen('main'),
      open: (s) => setScreen(s),
      finish: (r) => finish(r),
      playerName: async () => storedPlayerName() ?? defaultPlayerName(await onlineAdapter().playerNumber()),
    };

    function setScreen(s: Screen) {
      if (charSetup.isOpen && s !== 'character') {
        screen = s; // exit() calls back into setScreen('main'); avoid recursing into the old screen
        charSetup.exit();
      }
      host.innerHTML = '';
      screen = s;
      document.body.dataset.titleScreen = s;
      setLens();
      mainMenu.style.display = s === 'main' ? '' : 'none';
      if (s === 'online') playOnlineScreen(ctx, joinOnce());
      else if (s === 'browse') browseLevelsScreen(ctx);
      else if (s === 'build') buildLevelScreen(ctx);
      else if (s === 'options') {
        optionsScreen(ctx);
      } else if (s === 'character') charSetup.open(host);
      if (s === 'main') applyGraphics();
    }
    let joinCode = opts.join ?? '';
    const joinOnce = () => {
      const c = joinCode;
      joinCode = '';
      return c;
    };

    // ---- input: rockets on the title (not on Character Setup), music on the first gesture
    // Try at once (browsers that allow it play straight away), then on every click, key or tap
    // until it is playing: capture phase, so no other handler can swallow the first gesture.
    const startMusic = () => {
      if (!music.playing && !loadOptions().musicMuted) music.start();
    };
    const GESTURES = ['pointerdown', 'keydown', 'touchend'] as const;
    for (const ev of GESTURES) window.addEventListener(ev, startMusic, { capture: true });
    startMusic();
    const onCanvasDown = (e: PointerEvent) => {
      if (e.button !== 0 || screen === 'character') return;
      fireAt(e.clientX, e.clientY);
    };
    canvas.addEventListener('pointerdown', onCanvasDown);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // ---- sizing and framing
    let camDist = 40;
    /** Lens shift that lifts the logo into the top part of the frame (fraction of the height). */
    const LIFT = 0.27;
    function resize() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const tanV = Math.tan(THREE.MathUtils.degToRad(TITLE_FOV / 2));
      // the logo spans about 70% of the width (less on very wide screens, where height limits it)
      camDist = Math.max(logo.width / (2 * tanV * camera.aspect * 0.7), logo.height / (2 * tanV * 0.22));
      setLens();
    }
    function setLens() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (screen === 'character') {
        camera.fov = 50;
        camera.clearViewOffset();
      } else {
        camera.fov = TITLE_FOV;
        camera.setViewOffset(w, h, 0, LIFT * h, w, h);
      }
      camera.updateProjectionMatrix();
    }
    window.addEventListener('resize', resize);
    resize();

    function frameTitle() {
      const c = logo.center;
      // a little above the logo, looking slightly down so the studs show; a gentle float
      const bob = Math.sin(clock * 0.6) * 0.2;
      const sway = Math.sin(clock * 0.23) * 0.04;
      camera.position.set(c.x + Math.sin(sway) * camDist * 0.3, c.y + camDist * 0.2 + bob, c.z + camDist);
      camera.lookAt(c.x, c.y + bob * 0.5, c.z);
    }

    // ---- loop
    const timer = new THREE.Timer();
    let raf = 0;
    const hooks = {
      frames: 0,
      get screen() {
        return screen;
      },
      logo,
      projectiles,
      backdrop,
      charSetup,
      music,
      get rocketsFired() {
        return rocketsFired;
      },
      /** Multiplies the title's clock (logo, rockets, regeneration, sky). */
      timeScale: 1,
      fireAt,
      setScreen,
      /** Screen position (client px) of a logo brick's front face, for clicking it. */
      brickScreenPos(i = 0) {
        const bricks = [...logo.world.bricks.values()];
        const b = bricks[i % Math.max(1, bricks.length)];
        if (!b) return null;
        const p = logo.brickCenter(b).setZ(b.z + b.sz);
        p.project(camera);
        const r = canvas.getBoundingClientRect();
        return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
      },
      /** Blast every remaining logo brick (tests the full-destroy rebuild). */
      destroyAll() {
        const all = [...logo.world.bricks.values()];
        logo.blasted(all);
      },
    };
    (window as unknown as { __octabrixMenu: typeof hooks }).__octabrixMenu = hooks;

    function frame(t?: number) {
      if (finished) return;
      timer.update(t);
      const dt = Math.max(0, Math.min(timer.getDelta(), 0.1)) * hooks.timeScale;
      clock += dt;
      backdrop.update(dt);
      let scene: THREE.Scene;
      if (screen === 'character') {
        charSetup.update(dt);
        scene = charSetup.scene;
      } else {
        logo.update(dt);
        projectiles.update(dt);
        frameTitle();
        scene = titleScene;
      }
      backdrop.applyTo(scene);
      const viewDir = camera.getWorldDirection(new THREE.Vector3());
      shared.uViewDir.value.copy(viewDir).negate();
      renderer.render(scene, camera);
      hooks.frames++;
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    function finish(r: MenuResult) {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      if (!loadOptions().musicInGame) music.fadeOut(900); // Options: 'Play music during gameplay'
      window.removeEventListener('resize', resize);
      for (const ev of GESTURES) window.removeEventListener(ev, startMusic, { capture: true });
      stopOptions();
      if (charSetup.isOpen) charSetup.exit();
      charSetup.character.dispose();
      ui.remove();
      logo.dispose();
      backdrop.dispose();
      shadowA.target.dispose();
      shadowB.target.dispose();
      material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      document.body.classList.remove('title-screen');
      delete document.body.dataset.titleScreen;
      delete (window as unknown as { __octabrixMenu?: unknown }).__octabrixMenu;
      resolve(r);
    }

    setScreen(opts.join ? 'online' : 'main');
  });
}
