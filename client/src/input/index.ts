/**
 * Input layer: merges keyboard / mouse, gamepads and touch into the game's actions.
 *
 * Keyboard and mouse keep working exactly as before: play/controller.ts, edit/flyCam.ts and
 * main.ts still read their own events. This layer adds the other two devices on top:
 *
 *  - It polls the Gamepad API every animation frame (gamepad.ts) and runs the touch controls
 *    (touch.ts), and turns both into a "virtual" PlayInput. A field of the controller's input is
 *    only written when the virtual value changes, and a release keeps the keyboard's state (it
 *    tracks the same keys), so the devices can be mixed without fighting.
 *  - Analog movement goes into PlayInput.moveX / moveY (scaled speed); the editor fly camera gets
 *    FlyCam.analog. The right stick turns the camera.
 *  - Discrete actions (hotbar, set swap, rotate, play / edit, menu) call into main.ts through the
 *    GameBridge given to attach().
 *  - When a menu or dialog is showing, the pad drives focus navigation instead (menuNav.ts).
 *  - The active input type is detected from the last device used: body.input-kbm / input-gamepad /
 *    input-touch. Touch controls show only after a touch; a mouse move or a key hides them again.
 *
 * Test hooks: window.__octabrixInput.
 */
import './input.css';
import * as THREE from 'three';
import type { PlayMode, PlayInput } from '../play/controller';
import type { FlyCam } from '../edit/flyCam';
import { isTyping } from '../edit/flyCam';
import { TOOL_ORDER, ToolId, ToolManager } from '../edit/tools';
import type { World } from '../world/world';
import { itemsFor, weaponItems, Slot } from '../play/hotbar';
import { Btn, GamepadPoller, Repeater } from './gamepad';
import { MenuNav, NavDir, navRoot } from './menuNav';
import { TouchControls, TouchAction } from './touch';
import { initOrientation } from './orientation';
import { GameMenu, GameMenuItem } from './gameMenu';
import { PadIndicator, closeInputHelp, openInputHelp, setCustomizeHandler, setTouchCustomizeHandler, shortPadName } from './help';
import { HELD_FIELDS, HeldField, activeCapture, endCapture, fieldAction, keyHeld, padOf, bindableButton } from './actions';
import { closeControls, controlsOpen, openControls } from './controlsScreen';
import { onEscape } from './escape';
import { openEditorMenus } from './editorMenus';
import type { MenuItem } from '../ui/editorUI';

/** What the Turn key (R) does for a tool, as a touch button label; null: nothing. */
function turnLabel(tool: ToolId | null, carrying: boolean): string | null {
  if (carrying) return 'Turn';
  switch (tool) {
    case 'place':
      return 'Turn';
    case 'move':
    case 'stretch':
    case 'lock':
      return 'Mode';
    case 'surface':
      return 'Surface';
    case 'paint':
      return 'Colour';
    default:
      return null;
  }
}

/** The first-time gesture tip in the editor on a touch screen. */
const EDITOR_TOUCH_TIP = 'Tap to use the tool - drag to look around - pinch to move in or out - two fingers to slide the view - stick and Up / Down to fly';

export type InputKind = 'kbm' | 'gamepad' | 'touch';

/** What the input layer needs from the game (main.ts builds it). */
export interface GameBridge {
  play: PlayMode;
  fly: FlyCam;
  world: World;
  canvas: HTMLCanvasElement;
  tools: ToolManager;
  togglePlay(): void;
  /** Swap the building tools / weapons set (Tab). */
  swapSet(): void;
  setTool(id: ToolId): void;
  /** The editor's tool bar set. */
  editSet(): 'build' | 'weapons';
  /** Editor: hold (or put away) a weapon from the weapons set. */
  equipWeapon(id: string): void;
  heldTool(): string | null;
  /** Point the editor cursor and the play-mode aim at view position (x, y) in -1..1. */
  pointAt(x: number, y: number): void;
  /** True when the editor's pointer (tools) is live. */
  editorPointer(): boolean;
  /** Run an editor menu action ('undo', 'redo', 'save', 'character', 'title', 'help', ...). */
  menu(action: string): void;
  /** The editor's menu bar menus (the Editor Menus page offers them where the bar is hidden). */
  menus?(): Record<string, MenuItem[]>;
  status(msg: string): void;
  /** Show the scoreboard expanded while Back is held in play mode (false: back as it was). */
  scoreboardPeek?(on: boolean): void;
  /** Show / hide the scoreboard (a tap on a Scoreboard-only pad button). */
  scoreboardToggle?(): void;
  /** Online: never paused; the room's players and the owner's tools. Null offline. */
  online?(): OnlineMenu | null;
  /** The players' list rows (offline: you and the bots). */
  players?(): MenuPlayer[];
  /** Character Setup (back to play when it closes if play was on). */
  character?(): void;
  /** Options (graphics, camera, sound) over the game. */
  options?(): void;
  /** Whether Play / Edit may switch to the editor now (online rooms may not allow building). */
  canEdit?(): boolean;
  /** Leave the game for the title screen (online: leaves the room). */
  quit?(): void;
  /** Play mode: the player's own figure dies and respawns (Reset Character). */
  resetCharacter?(): void;
}

/** A row of the Esc menu's player list. */
export interface MenuPlayer {
  id: string;
  name: string;
  team: number | null;
  ping: number | null;
  host?: boolean;
  you?: boolean;
  bot?: boolean;
}

/** What the Esc menu needs from an online game (netplay/netGame.ts). */
export interface OnlineMenu {
  /** The room's owner (the host) gets Kick and Keep Out. */
  owner(): boolean;
  /** 0 = removed only, n = kept out for n minutes, -1 = for as long as the room lasts. */
  kick(id: string, minutes: number): void;
}

type Bools = HeldField;
const BOOLS: Bools[] = HELD_FIELDS;
type Virtual = Record<Bools, boolean> & { moveX: number; moveY: number };
const noVirtual = (): Virtual => ({ forward: false, back: false, left: false, right: false, jump: false, attack: false, walk: false, alt: false, duck: false, moveX: 0, moveY: 0 });

/** Stick direction booleans (swing directions, flips) switch on past this deflection. */
const DIR_THRESHOLD = 0.45;
/** Camera turn speed at full right-stick deflection, radians per second. */
const YAW_RATE = 2.8;
const PITCH_RATE = 1.9;
/** Ignore emulated mouse events this long after a touch. */
const TOUCH_MOUSE_GRACE = 900;
/** Play mode: Back held this long shows the scoreboard instead of switching to the editor. */
const BACK_HOLD = 0.4;

export class InputManager {
  kind: InputKind = 'kbm';
  readonly pad = new GamepadPoller();
  readonly nav = new MenuNav();
  readonly menu = new GameMenu();
  touch: TouchControls | null = null;
  private game: GameBridge | null = null;
  private indicator = new PadIndicator();
  private keys = new Set<string>();
  private mouseAttack = false;
  private lastTouch = -1e9;
  private lastV = noVirtual();
  private lastInputObj: PlayInput | null = null;
  /** Buttons held when a menu closed: ignored by the game until let go. */
  private suppressed = new Set<number>();
  private wasMenu = false;
  private navRepeat = new Repeater();
  private last = performance.now();
  private frozenBefore: boolean | null = null;
  /**
   * Play mode tap / hold buttons: seconds held (-1 = not held) and whether the hold opened the
   * scoreboard. `both`: Play / Edit + Scoreboard on one button (Back); `sb`: Scoreboard only.
   */
  private hold = { both: { t: -1, peek: false }, sb: { t: -1, peek: false } };
  private padCursor = document.createElement('div');
  /** Counters for tests. */
  readonly stats = { padActions: 0, menuMoves: 0 };

  constructor() {
    document.body.classList.add('input-kbm');
    if (matchMedia?.('(pointer: coarse)').matches) document.body.classList.add('big-targets');
    this.padCursor.id = 'pad-cursor';
    document.body.append(this.padCursor);
    setCustomizeHandler(() => this.openControls());
    setTouchCustomizeHandler(() => this.customizeTouch());
    this.pad.onConnect = (name, on) => {
      this.indicator.toast(on ? `Controller connected: ${shortPadName(name)}` : `Controller disconnected: ${shortPadName(name)}`);
      this.indicator.set(this.pad.names);
    };
    window.addEventListener(
      'keydown',
      (e) => {
        this.keys.add(e.code);
        if (!isTyping(e)) this.setKind('kbm');
      },
      true,
    );
    // Esc closes the game menu (and its player list) and goes no further
    onEscape(() => {
      const opts = document.querySelector<HTMLButtonElement>('#options-overlay .dialog-title button');
      if (opts) {
        opts.click();
        return true;
      }
      const sub = document.getElementById('players-dialog');
      if (sub) {
        sub.remove();
        return true;
      }
      if (this.menu.isOpen) {
        this.menu.close();
        return true;
      }
      return false;
    }, 50);
    // ... and opens it when nothing else wants the key: no dialog or window up, nothing being
    // dragged or selected in the editor (the first Esc in first person frees the mouse, at 100)
    onEscape(() => {
      const g = this.game;
      if (!g || !document.body.classList.contains('in-game')) return false;
      if (g.tools.dragging || g.tools.selected !== null || g.tools.selection.size > 0) return false;
      if (document.querySelector('.dialog:not(#game-menu), .m-window, .m-shade, .team-picker, #controls-screen') || document.body.classList.contains('editing-character')) return false;
      this.openGameMenu();
      return true;
    }, 10);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), true);
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseAttack = false;
    });
    const mouseish = (e: MouseEvent) => {
      if (performance.now() - this.lastTouch < TOUCH_MOUSE_GRACE) return;
      if (e.type === 'mousemove' && !e.movementX && !e.movementY) return;
      this.setKind('kbm');
    };
    window.addEventListener('mousemove', mouseish, true);
    window.addEventListener('mousedown', mouseish, true);
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseAttack = false;
    });
    window.addEventListener(
      'touchstart',
      () => {
        this.lastTouch = performance.now();
        document.body.classList.add('big-targets');
        this.ensureTouch();
        this.setKind('touch');
      },
      { capture: true, passive: true },
    );
    // no page pinch-zoom / double-tap zoom / pull-to-refresh over the game (Safari's own gesture events)
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    document.addEventListener(
      'touchmove',
      (e) => {
        const t = e.target as HTMLElement | null;
        if (e.touches.length > 1 || !t?.closest('.m-body, .preset-list, .char-body, .m-table-wrap, .m-outfit-list, .dialog-body, #panel, #hotbar, .gm-list')) e.preventDefault();
      },
      { passive: false },
    );
    const loop = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.tick(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private ensureTouch() {
    if (this.touch) return;
    this.touch = new TouchControls({ game: () => this.game, action: (a) => this.touchAction(a) });
    if (this.game) this.touch.bindCanvas(this.game.canvas);
  }

  setKind(k: InputKind) {
    if (k === this.kind) return;
    this.kind = k;
    const b = document.body.classList;
    b.remove('input-kbm', 'input-gamepad', 'input-touch');
    b.add(`input-${k}`);
    if (k !== 'gamepad') this.nav.clear();
    if (k !== 'touch') this.touch?.reset();
    if (k === 'gamepad' && this.game?.editorPointer()) this.game.pointAt(0, 0);
  }

  /** Hand the game over (main.ts, once the editor and play mode exist). */
  attach(g: GameBridge) {
    this.game = g;
    document.body.classList.add('in-game');
    g.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouseAttack = true;
    });
    // hidden until the first touch; binds the canvas gestures now (also when the controls were made
    // by a touch on the title screen, before there was a game to bind)
    this.ensureTouch();
    this.touch!.bindCanvas(g.canvas);
    this.menu.onClose = () => {
      if (this.frozenBefore !== null && this.game) this.game.play.frozen = this.frozenBefore;
      this.frozenBefore = null;
    };
  }

  // ---- the game menu ------------------------------------------------------------------------

  /**
   * The game menu (Esc, Start on a pad, Menu on the touch bar). Offline it pauses play while open;
   * online the game never pauses (the others play on).
   */
  openGameMenu() {
    const g = this.game;
    if (!g) return;
    const online = g.online?.() ?? null;
    if (g.play.active && !online && this.frozenBefore === null) {
      this.frozenBefore = g.play.frozen;
      g.play.frozen = true;
    }
    const items: GameMenuItem[] = [{ id: 'resume', label: 'Resume', run: () => {} }];
    if (g.players) items.push({ id: 'players', label: 'Players...', run: () => this.openPlayers(), stay: true, child: '#players-dialog' });
    if (g.play.active && g.resetCharacter) items.push({ id: 'reset', label: 'Reset Character', run: () => g.resetCharacter!() });
    items.push({ id: 'character', label: 'Character Setup...', run: () => (g.character ? g.character() : g.menu('character')) });
    if (g.options) items.push({ id: 'options', label: 'Options...', run: () => g.options!(), stay: true, child: '#options-overlay' });

    items.push(
      { id: 'controls', label: 'Controls...', run: () => this.openHelp() },
      { id: 'bindings', label: 'Customize Controls...', run: () => this.openControls() },
      ...(this.kind === 'touch' ? [{ id: 'touch-layout', label: 'Customize Touch Controls...', run: () => this.customizeTouch() }] : []),
    );
    if (!g.play.active || (g.canEdit?.() ?? true)) items.push({ id: 'play', label: g.play.active ? 'Back to the Editor' : 'Play This Level', run: () => g.togglePlay() });
    if (!g.play.active) {
      items.push(
        // (the menu bar is hidden on touch screens: what it offers for a level is here too)
        ...(g.menus ? [{ id: 'editor-menus', label: 'Editor Menus...', run: () => openEditorMenus(g.menus!(), (a) => g.menu(a)) }] : []),
        { id: 'level-rules', label: 'Level Settings...', run: () => g.menu('level-rules') },
        { id: 'undo', label: 'Undo', run: () => g.menu('undo'), stay: true },
        { id: 'redo', label: 'Redo', run: () => g.menu('redo'), stay: true },
        { id: 'save', label: 'Save Level File...', run: () => g.menu('save') },
      );
    }
    items.push({ id: 'title', label: online ? 'Quit to Menu (leave the game)' : 'Quit to Menu', run: () => void this.confirmQuit(!!online), stay: true, child: '.m-shade' });
    this.menu.open(g.play.active && !online ? 'Paused' : 'Game Menu', items);
    this.menu.root?.classList.toggle('gm-online', !!online);
  }

  private async confirmQuit(online: boolean) {
    const g = this.game;
    if (!g) return;
    const { confirmBox } = await import('../menu/ui');
    const ok = await confirmBox('Quit to Menu', online ? 'Leave this online game and go back to the title screen?' : 'Go back to the title screen? Your level is kept in this browser.', 'Quit', 'Cancel');
    if (!ok) return;
    this.menu.close();
    if (g.quit) g.quit();
    else g.menu('title');
  }

  /** The players' list: name, team, ping; the room owner gets Kick and a timed Keep Out per player. */
  openPlayers() {
    const g = this.game;
    if (!g?.players) return;
    document.getElementById('players-dialog')?.remove();
    const online = g.online?.() ?? null;
    const owner = !!online?.owner();
    const d = document.createElement('div');
    d.className = 'dialog';
    d.id = 'players-dialog';
    const title = document.createElement('div');
    title.className = 'dialog-title';
    title.textContent = 'Players';
    const x = document.createElement('button');
    x.className = 'small';
    x.textContent = 'x';
    x.addEventListener('click', () => d.remove());
    title.append(x);
    const body = document.createElement('div');
    body.className = 'dialog-body';
    const draw = () => {
      body.innerHTML = '';
      const t = document.createElement('table');
      t.className = 'players-table';
      const head = document.createElement('tr');
      for (const h of ['Name', 'Team', 'Ping', ...(owner ? [''] : [])]) {
        const th = document.createElement('th');
        th.textContent = h;
        head.append(th);
      }
      t.append(head);
      const TEAM = ['Red', 'Blue', 'Green', 'Yellow'];
      for (const p of g.players!()) {
        const tr = document.createElement('tr');
        tr.dataset.player = p.id;
        const cells = [p.name + (p.you ? ' (you)' : '') + (p.host ? ' [host]' : '') + (p.bot ? ' [bot]' : ''), p.team === null ? '-' : TEAM[p.team] ?? `Team ${p.team + 1}`, p.ping === null ? '-' : `${p.ping} ms`];
        for (const c of cells) {
          const td = document.createElement('td');
          td.textContent = c;
          tr.append(td);
        }
        if (owner) {
          const td = document.createElement('td');
          if (!p.you && !p.bot) {
            const kick = document.createElement('button');
            kick.textContent = 'Kick';
            kick.dataset.action = 'kick';
            kick.addEventListener('click', () => {
              online!.kick(p.id, 0);
              setTimeout(draw, 400);
            });
            const sel = document.createElement('select');
            sel.dataset.field = 'keep-out-time';
            for (const [v, label] of [
              [10, '10 minutes'],
              [60, '1 hour'],
              [1440, '1 day'],
              [-1, 'Permanent'],
            ] as const) {
              const o = document.createElement('option');
              o.value = String(v);
              o.textContent = label;
              sel.append(o);
            }
            const keepOut = document.createElement('button');
            keepOut.textContent = 'Keep Out';
            keepOut.dataset.action = 'keep-out';
            keepOut.addEventListener('click', () => {
              online!.kick(p.id, Number(sel.value));
              setTimeout(draw, 400);
            });
            td.append(kick, ' ', sel, ' ', keepOut);
          }
          tr.append(td);
        }
        t.append(tr);
      }
      body.append(t);
      if (owner) {
        const note = document.createElement('p');
        note.className = 'note';
        note.textContent = 'Kick removes a player (they may come back). Keep Out keeps them out of this room for the time chosen ("Permanent": for as long as the room is open).';
        body.append(note);
      }
      const foot = document.createElement('div');
      foot.className = 'dialog-buttons';
      const close = document.createElement('button');
      close.textContent = 'Close';
      close.className = 'ok';
      close.addEventListener('click', () => d.remove());
      foot.append(close);
      body.append(foot);
    };
    draw();
    // redrawn when someone comes or goes (not while a time is being picked)
    const sig = () => g.players!().map((p) => `${p.id}:${p.team}`).join(',');
    let last = sig();
    const timer = setInterval(() => {
      if (!d.isConnected) return clearInterval(timer);
      const s = sig();
      if (s !== last && !d.contains(document.activeElement)) {
        last = s;
        draw();
      }
    }, 1000);

    d.append(title, body);
    d.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.append(d);
  }


  /** Options > Controls (rebinding); play mode stays paused while it is open. */
  openControls() {
    const g = this.game;
    let restore: boolean | null = null;
    if (g?.play.active) {
      restore = g.play.frozen;
      g.play.frozen = true;
    }
    openControls({
      category: g && !g.play.active ? 'edit' : 'play',
      onClose: () => {
        if (restore !== null && this.game) this.game.play.frozen = restore;
      },
    });
  }

  /** Customize the touch controls (move, hide, size); play stays paused while it is open. */
  customizeTouch() {
    this.ensureTouch();
    const g = this.game;
    let restore: boolean | null = null;
    if (g?.play.active && !(g.online?.() ?? null)) {
      restore = g.play.frozen;
      g.play.frozen = true;
    }
    this.touch!.customize(() => {
      if (restore !== null && this.game) this.game.play.frozen = restore;
    });
  }

  openHelp() {
    openInputHelp(this.kind === 'touch' ? 'touch' : this.kind === 'kbm' && !this.pad.connected ? 'keys' : 'pad', this.pad.names[0] ?? '');
  }

  /** The editor's touch gesture tip went up this session. */
  private gestureTipShown = false;

  private touchAction(a: TouchAction) {
    const g = this.game;
    if (!g) return;
    switch (a) {
      case 'menu':
        if (this.menu.isOpen) this.menu.close();
        else this.openGameMenu();
        break;
      case 'play':
        g.togglePlay();
        break;
      case 'swap':
        g.swapSet();
        break;
      case 'rotate':
        g.tools.rotate();
        break;
      case 'stance':
        g.play.styleKey();
        break;
      case 'undo':
        g.menu('undo');
        break;
      case 'redo':
        g.menu('redo');
        break;
      case 'panel':
        document.body.classList.toggle('panel-open');
        break;
      case 'rotateBack':
        g.tools.rotate(-1);
        break;
      case 'tip':
        g.tools.tip(1);
        break;
      case 'flip':
        g.tools.flip();
        break;
      case 'cancel':
        g.tools.cancelDrag();
        g.tools.refresh();
        break;
      case 'view':
        g.play.toggleView();
        break;
      case 'shoulder':
        g.play.toggleShoulder();
        break;
      case 'scores':
        g.scoreboardToggle?.();
        break;
      case 'chat':
        // (the Chat button of ui/safeChatUi.ts, hidden on touch: the top row has this one)
        document.getElementById('chat-btn')?.click();
        break;
    }
  }

  // ---- per frame ----------------------------------------------------------------------------

  private tick(dt: number) {
    const pad = this.pad;
    pad.poll();
    if (pad.activity) this.setKind('gamepad');
    this.indicator.set(pad.names);
    const root = navRoot();
    const g = this.game;
    const menuUp = !!root;

    // buttons still held from the menu do nothing in the game until released
    if (this.wasMenu && !menuUp) pad.down.forEach((d, i) => d && this.suppressed.add(i));
    for (const i of [...this.suppressed]) if (!pad.down[i]) this.suppressed.delete(i);
    this.wasMenu = menuUp;
    const held = (b: number) => pad.down[b] && !this.suppressed.has(b);
    const press = (b: number) => pad.pressed(b as Btn) && !this.suppressed.has(b);
    // the buttons bound to an action (input/actions.ts, the layout of the pad in use)
    const heldA = (id: string | null) => !!id && padOf(id).some(held);
    const pressA = (id: string) => padOf(id).some(press);
    const releasedA = (id: string) => padOf(id).some((b) => pad.released(b as Btn));

    // Options > Controls is waiting for a button: Start cancels, anything else binds
    const cap = activeCapture();
    if (cap && pad.connected) {
      if (pad.pressed(Btn.Start)) endCapture(null);
      else if (cap.col === 'pad') {
        const b = pad.down.findIndex((d, i) => d && pad.pressed(i as Btn) && bindableButton(i));
        if (b >= 0) endCapture({ btn: b });
      }
      // keep the buttons used here from acting once the capture is over
      pad.down.forEach((d, i) => d && this.suppressed.add(i));
      this.navRepeat.update('', dt);
      return;
    }

    if (menuUp && pad.connected) this.menuPad(root!, dt);
    else if (!menuUp) this.navRepeat.update('', dt);

    if (!g) return;
    const play = g.play;
    const V = noVirtual();
    const usePad = pad.connected && !menuUp;
    const ts = this.touch?.state;
    if (this.touch && this.touch.attackPulse > 0) this.touch.attackPulse -= dt;

    // touch: the building row shows while a building tool is in use (editor build set, or in hand in play)
    this.touch?.sync(!!g && (g.play.active ? !!g.play.buildTool : g.editSet() === 'build'), !!g && g.play.active && g.play.saberInHand, !!g && g.play.active && g.play.slot !== 'none', !!g && g.play.active && g.play.staffInHand);
    // the Turn button says what R does for the tool in use (input/touch.ts setTurnLabel)
    if (this.touch && g) {
      const tool = g.play.active ? g.play.buildTool : g.editSet() === 'build' ? g.tools.current : null;
      this.touch.setTurnLabel(turnLabel(tool, g.tools.carrying));
      this.touch.setBuildTool(tool, g.tools.carrying);
    }
    // the first time in the editor with touch: how the gestures work (once per device)
    if (g && this.kind === 'touch' && !g.play.active && !this.gestureTipShown && !menuUp) {
      this.gestureTipShown = true;
      let seen = false;
      try {
        seen = localStorage.getItem('octabrix.touchTip.v1') === '1';
        localStorage.setItem('octabrix.touchTip.v1', '1');
      } catch {
        /* no storage */
      }
      if (!seen) this.indicator.toast(EDITOR_TOUCH_TIP, 9000);
    }
    // the editor's gesture tip is about the editor: gone as soon as play starts
    // (and while a window is open: it is about the game view, and would cover the window)
    if (g?.play.active || menuUp) this.indicator.hideToast(EDITOR_TOUCH_TIP);
    // while a pad is the input in use, weapons and tools aim at the middle of the view (crosshair)
    play.padAim = this.kind === 'gamepad';
    if (play.active) {
      // driving reads the Vehicles bindings into the same fields (fieldAction)
      const vm = play.vehicleMode?.() ?? null;
      let planeFwd = false;
      let planeBack = false;
      if (usePad) {
        const L = pad.left;
        const btnX = (heldA(fieldAction('right', vm)) ? 1 : 0) - (heldA(fieldAction('left', vm)) ? 1 : 0);
        // (a plane's speed buttons are not part of the stick: the stick aims it)
        const btnY = vm === 'plane' ? 0 : (heldA(fieldAction('forward', vm)) ? 1 : 0) - (heldA(fieldAction('back', vm)) ? 1 : 0);
        if (vm === 'plane') {
          planeFwd = heldA(fieldAction('forward', vm));
          planeBack = heldA(fieldAction('back', vm));
        }
        V.moveX = THREE.MathUtils.clamp(L.x + btnX, -1, 1);
        V.moveY = THREE.MathUtils.clamp(-L.y + btnY, -1, 1);
        V.jump = heldA(fieldAction('jump', vm));
        V.alt = heldA(fieldAction('alt', vm));
        V.duck = heldA(fieldAction('duck', vm));
        V.walk = heldA(fieldAction('walk', vm));
        if (this.kind === 'gamepad') g.pointAt(0, 0); // aim at the middle of the view
        if (play.buildTool) {
          if (pressA('play.attack')) {
            g.pointAt(0, 0);
            play.useGesture();
            g.tools.pointerDown(heldA('edit.shiftUse'));
            this.stats.padActions++;
          }
        } else V.attack = heldA('play.attack');
        if (releasedA('play.attack') && g.tools.dragging) g.tools.pointerUp();
        // camera
        const R = pad.right;
        if (R.x || R.y) {
          g.fly.yaw -= Math.sign(R.x) * R.x * R.x * YAW_RATE * g.fly.sensitivity * dt;
          // the controller clamps to what the view allows (third person looks up less than first)
          g.fly.pitch = THREE.MathUtils.clamp(g.fly.pitch - Math.sign(R.y) * R.y * R.y * PITCH_RATE * g.fly.sensitivity * dt, -1.5, 1.5);
        }
        // by default D-pad left / right (and the bumpers) walk the hotbar; up swaps the set, down
        // switches between first and third person
        if (pressA('play.view')) this.act(() => play.toggleView());
        if (pressA('play.zoomIn')) this.act(() => play.zoomBy(0.89));
        if (pressA('play.zoomOut')) this.act(() => play.zoomBy(1.12));
        if (pressA('play.next')) this.cycleSlot(1);
        if (pressA('play.prev')) this.cycleSlot(-1);
        if (pressA('play.swap')) this.act(() => g.swapSet());
        if (pressA('play.turn') && play.buildTool) this.act(() => g.tools.rotate());
        else if (pressA('play.turn') && play.saberInHand) this.act(() => play.styleKey()); // the turn button is a second stance key with a saber
        if (pressA('play.turnBack') && play.buildTool) this.act(() => g.tools.rotate(-1));
        if (pressA('play.tip') && play.buildTool) this.act(() => g.tools.tip(1));
        if (pressA('play.tipBack') && play.buildTool) this.act(() => g.tools.tip(-1));
        if (pressA('play.flip') && play.buildTool) this.act(() => g.tools.flip());
        if (pressA('play.cancel') && play.buildTool)
          this.act(() => {
            g.tools.cancelDrag();
            g.tools.refresh();
          });
        if (pressA('play.stance')) this.act(() => play.styleKey());
        for (let n = 1; n <= 10; n++)
          if (pressA(`play.slot${n}`)) {
            const item = itemsFor(play.set)[n - 1];
            if (item) this.act(() => play.selectSlot(item.slot));
          }
      }
      if (ts && this.kind === 'touch' && !menuUp) {
        const s = ts.stick;
        if (Math.hypot(s.x, s.y) > Math.hypot(V.moveX, V.moveY)) {
          // a small deadzone in the middle of the on-screen stick
          const m = Math.hypot(s.x, s.y);
          const k = m < 0.12 ? 0 : Math.min(1, (m - 0.12) / 0.8) / m;
          V.moveX = s.x * k;
          V.moveY = s.y * k;
        }
        V.jump ||= ts.jump;
        V.attack ||= (ts.attack && !play.buildTool) || (this.touch!.attackPulse > 0 && !play.buildTool);
        V.alt ||= ts.alt;
      }
      V.forward = V.moveY > DIR_THRESHOLD;
      V.back = V.moveY < -DIR_THRESHOLD;
      // a plane's speed comes from its own buttons, not from where the stick points
      if (vm === 'plane') {
        V.forward = planeFwd;
        V.back = planeBack;
      }
      V.right = V.moveX > DIR_THRESHOLD;
      V.left = V.moveX < -DIR_THRESHOLD;
      this.apply(V);
      g.fly.analog.set(0, 0, 0);
    } else {
      // editor
      this.lastInputObj = null;
      const a = g.fly.analog;
      a.set(0, 0, 0);
      g.fly.analogBoost = 1;
      if (usePad) {
        const bx = (heldA('edit.right') ? 1 : 0) - (heldA('edit.left') ? 1 : 0);
        const bz = (heldA('edit.forward') ? 1 : 0) - (heldA('edit.back') ? 1 : 0);
        a.set(THREE.MathUtils.clamp(pad.left.x + bx, -1, 1), (heldA('edit.up') ? 1 : 0) - (heldA('edit.down') ? 1 : 0), THREE.MathUtils.clamp(-pad.left.y + bz, -1, 1));
        // the faster button: an analog trigger counts a little before its press threshold
        const fast = padOf('edit.fast');
        g.fly.analogBoost = fast.some((b) => (b === Btn.LT ? pad.lt > 0.3 : b === Btn.RT ? pad.rt > 0.3 : held(b))) ? 3 : 1;
        const R = pad.right;
        if (R.x || R.y) {
          g.fly.yaw -= Math.sign(R.x) * R.x * R.x * YAW_RATE * g.fly.sensitivity * dt;
          g.fly.pitch = THREE.MathUtils.clamp(g.fly.pitch - Math.sign(R.y) * R.y * R.y * PITCH_RATE * g.fly.sensitivity * dt, -1.55, 1.55);
        }
        if (this.kind === 'gamepad' && g.editorPointer()) g.pointAt(0, 0);
        if (pressA('edit.use') && g.editorPointer()) {
          g.pointAt(0, 0);
          g.tools.pointerDown(heldA('edit.shiftUse'));
          this.stats.padActions++;
        }
        if (releasedA('edit.use') && g.tools.dragging) g.tools.pointerUp();
        if (pressA('edit.nextTool')) this.cycleTool(1);
        if (pressA('edit.prevTool')) this.cycleTool(-1);
        if (pressA('edit.swap')) this.act(() => g.swapSet());
        if (pressA('edit.rotate')) this.act(() => g.tools.rotate());
        if (pressA('edit.rotateBack')) this.act(() => g.tools.rotate(-1));
        if (pressA('edit.tip')) this.act(() => g.tools.tip(1));
        if (pressA('edit.tipBack')) this.act(() => g.tools.tip(-1));
        if (pressA('edit.flip')) this.act(() => g.tools.flip());
        if (pressA('edit.cancel'))
          this.act(() => {
            g.tools.cancelDrag();
            g.tools.refresh();
          });
        if (pressA('edit.undo')) this.act(() => g.menu('undo'));
        if (pressA('edit.redo')) this.act(() => g.menu('redo'));
        for (let n = 1; n <= 10; n++) if (pressA(`edit.tool${n}`)) this.act(() => this.pickTool(n));
      }
      if (ts && this.kind === 'touch' && !menuUp) {
        if (ts.stick.x || ts.stick.y) a.set(ts.stick.x, a.y, ts.stick.y);
        a.y += (ts.up ? 1 : 0) - (ts.down ? 1 : 0);
      }
    }
    if (usePad) {
      if (play.active && g.scoreboardPeek) {
        // play mode: a button that is both Play / Edit and Scoreboard (Back by default): tap =
        // play / edit (on release), hold = show the scoreboard. A Scoreboard-only button: tap
        // shows / hides it, hold peeks. A Play / Edit-only button switches at once.
        const tog = padOf('play.toggle');
        const sb = padOf('play.scoreboard');
        const both = tog.filter((b) => sb.includes(b));
        if (tog.some((b) => !both.includes(b) && press(b))) this.act(() => g.togglePlay());
        else {
          this.holdButton(this.hold.both, both, dt, () => g.togglePlay());
          this.holdButton(
            this.hold.sb,
            sb.filter((b) => !both.includes(b)),
            dt,
            () => (g.scoreboardToggle ? g.scoreboardToggle() : undefined),
          );
        }
      } else {
        this.endHolds();
        if (pressA(play.active ? 'play.toggle' : 'edit.toggle')) this.act(() => g.togglePlay());
      }
      if (press(Btn.Start)) this.act(() => this.openGameMenu());
    } else this.endHolds();
    // the centre cursor for building with a controller
    const showCursor = this.kind === 'gamepad' && !menuUp && g.editorPointer();
    this.padCursor.style.display = showCursor ? 'block' : 'none';
  }

  private act(fn: () => void) {
    this.stats.padActions++;
    fn();
  }

  /** A tap / hold button: held past BACK_HOLD shows the scoreboard until let go, a tap runs onTap. */
  private holdButton(h: { t: number; peek: boolean }, buttons: number[], dt: number, onTap: () => void) {
    const g = this.game!;
    const pad = this.pad;
    const isHeld = buttons.some((b) => pad.down[b] && !this.suppressed.has(b));
    const pressed = buttons.some((b) => pad.pressed(b as Btn) && !this.suppressed.has(b));
    if (pressed && h.t < 0) {
      h.t = 0;
      h.peek = false;
    } else if (h.t >= 0 && isHeld) {
      h.t += dt;
      if (!h.peek && h.t >= BACK_HOLD) {
        h.peek = true;
        g.scoreboardPeek?.(true);
        this.stats.padActions++;
      }
    } else if (h.t >= 0) {
      h.t = -1;
      if (h.peek) g.scoreboardPeek?.(false);
      else this.act(onTap);
      h.peek = false;
    }
  }

  private endHolds() {
    for (const h of [this.hold.both, this.hold.sb]) {
      if (h.peek) this.game?.scoreboardPeek?.(false);
      h.t = -1;
      h.peek = false;
    }
  }

  /** A tool / weapon key on the pad (editor): the n-th tool, or the n-th weapon on the weapons set. */
  private pickTool(n: number) {
    const g = this.game!;
    if (g.editSet() === 'weapons') {
      const w = weaponItems()[n - 1];
      if (w) g.equipWeapon(w.slot.slice(2));
      return;
    }
    const t = TOOL_ORDER[n - 1];
    if (t) g.setTool(t.id);
  }

  /** Write the virtual input into the controller's, field by field, only when it changes. */
  private apply(V: Virtual) {
    const play = this.game!.play;
    const inp = play.input;
    if (inp !== this.lastInputObj) {
      // play mode restarted or the player respawned: the controller made a fresh input object
      this.lastInputObj = inp;
      this.lastV = noVirtual();
    }
    for (const f of BOOLS) {
      if (V[f] === this.lastV[f]) continue;
      inp[f] = V[f] || this.keyHeld(f);
    }
    inp.moveX = V.moveX;
    inp.moveY = V.moveY;
    this.lastV = V;
  }

  /** Is the key bound to this field held (the vehicle binding while driving)? */
  private keyHeld(f: Bools): boolean {
    if (f === 'attack') return this.mouseAttack || keyHeld('play.attack');
    const id = fieldAction(f, this.game?.play.vehicleMode?.() ?? null);
    return !!id && keyHeld(id);
  }

  private pickSlot(s: Slot) {
    const play = this.game!.play;
    if (s === play.slot) return;
    if (s !== 'none' && !itemsFor(play.set).some((it) => it.slot === s)) return;
    play.selectSlot(s === 'none' ? play.slot : s); // picking the slot in hand puts it away
  }

  /** Bumpers in play mode: step through empty hands and the set's items. */
  cycleSlot(d: number) {
    const play = this.game!.play;
    const list: Slot[] = ['none', ...itemsFor(play.set).map((it) => it.slot)];
    const i = Math.max(0, list.indexOf(play.slot));
    const next = list[(i + d + list.length) % list.length];
    this.stats.padActions++;
    if (next === play.slot) return;
    this.pickSlot(next);
  }

  /** Bumpers in the editor: the next tool, or the next weapon on the weapons set. */
  cycleTool(d: number) {
    const g = this.game!;
    this.stats.padActions++;
    if (g.editSet() === 'weapons') {
      const ids = weaponItems().map((w) => w.slot.slice(2));
      if (!ids.length) return;
      const i = ids.indexOf(g.heldTool() ?? '');
      g.equipWeapon(ids[(i + d + ids.length) % ids.length]);
      return;
    }
    const i = TOOL_ORDER.findIndex((t) => t.id === g.tools.current);
    const t = TOOL_ORDER[(i + d + TOOL_ORDER.length) % TOOL_ORDER.length];
    g.setTool(t.id);
    g.status(`${t.label}: ${t.hint}`);
  }

  // ---- menus with the pad -------------------------------------------------------------------

  private menuPad(root: HTMLElement, dt: number) {
    const pad = this.pad;
    if (this.kind === 'gamepad') this.nav.sync(root);
    const L = pad.left;
    let dir: NavDir | '' = '';
    if (pad.down[Btn.Up] || L.y < -0.5) dir = 'up';
    else if (pad.down[Btn.Down] || L.y > 0.5) dir = 'down';
    else if (pad.down[Btn.Left] || L.x < -0.5) dir = 'left';
    else if (pad.down[Btn.Right] || L.x > 0.5) dir = 'right';
    const go = this.navRepeat.update(dir, dt) as NavDir | '';
    if (go && this.kind === 'gamepad') {
      this.nav.move(go);
      this.stats.menuMoves++;
    }
    if (padOf('menu.accept').some((b) => pad.pressed(b as Btn))) this.nav.activate();
    else if (padOf('menu.back').some((b) => pad.pressed(b as Btn))) {
      if (!this.nav.back() && this.menu.isOpen) this.menu.close();
    }
    if (pad.pressed(Btn.Start)) {
      if (this.menu.isOpen) this.menu.close();
      else if (controlsOpen()) closeControls();
      else if (closeInputHelp()) {
        /* closed */
      } else if (!this.game) this.openHelp();
    }
  }

  hooks() {
    return {
      get kind() {
        return mgr.kind;
      },
      pad: this.pad,
      stats: this.stats,
      get menuOpen() {
        return mgr.menu.isOpen;
      },
      get focused() {
        const c = mgr.nav.current;
        return c ? (c.textContent ?? '').trim() : null;
      },
      openGameMenu: () => this.openGameMenu(),
      openHelp: (page?: 'pad' | 'touch' | 'keys') => openInputHelp(page, this.pad.names[0] ?? ''),
      openControls: () => this.openControls(),
      customizeTouch: () => this.customizeTouch(),
      controlsOpen,
      touchState: () => this.touch?.state ?? null,
      playCamDist: () => this.game?.play.camDist ?? null,
      flyYaw: () => this.game?.fly.yaw ?? null,
    };
  }
}

let mgr: InputManager;

/** Start the input layer (once, before the title screen so menus work with a pad). */
export function initInput(): InputManager {
  if (!mgr) {
    initOrientation(); // phones play sideways (input/orientation.ts)
    mgr = new InputManager();
    (window as unknown as { __octabrixInput: unknown }).__octabrixInput = mgr.hooks();
  }
  return mgr;
}

export { openInputHelp };

/** Options > Controller: customize the touch controls (move, hide, size, left-handed). */
export function customizeTouchControls() {
  initInput().customizeTouch();
}
