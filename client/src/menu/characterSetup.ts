/**
 * Character Setup: the player's figure floating in the sky. Drag to turn it (it keeps spinning
 * when let go); click it and it flinches; spin it too hard and it flails its arms and screams.
 * The outfit options are the editor's character panel (ui/characterEditor.ts); on the left are
 * the player name and the saved outfits (menu/outfits.ts).
 */
import * as THREE from 'three';
import { Character } from '../character/character';
import { SharedUniforms } from '../render/ffMaterial';
import { CharacterSpec, loadSpec, saveSpec } from '../character/spec';
import { CharacterEditor } from '../ui/characterEditor';
import { E, Pose, additive, applyPose, restPose } from '../character/animation';
import { play as sound, preload } from '../audio/sounds';
import { OUTFIT_NAME_MAX, deleteOutfit, listOutfits, loadOutfit, saveOutfit } from './outfits';
import { NAME_MAX, cleanTyping, defaultPlayerName, inOnlineSession, setPlayerName, storedPlayerName } from './names';
import { onlineAdapter } from './onlineAdapter';
import { button, el, confirmBox, message, promptBox, textInput } from './ui';
import { formatNameKey, getNameKey, parseNameKey, setNameKey } from '../net/nameKey';
import { formatDate } from './autosaves';
import { loadOptions } from './options';

/** Spin speed (rad/s) above which the figure starts getting dizzy. */
const DIZZY_SPEED = 7;
/** Accumulated fast spin (radians) that sets off the flailing: two turns. */
const DIZZY_LIMIT = 4 * Math.PI;
const FLAIL_TIME = 1.3; // seconds of flailing (halved from 2.6)
const FLINCH_TIME = 0.5;
const SCREAM_COOLDOWN = 5;
const DRAG_RAD_PER_PX = 0.012;

/** Which sound plays for the scream: the real one if it exists, else a death sound. */
let screamName: Promise<string> | null = null;
function screamSound(): Promise<string> {
  screamName ??= fetch(`${import.meta.env.BASE_URL}sounds/player/scream.ogg`, { method: 'HEAD' })
    .then((r) => (r.ok && /audio|ogg|octet/.test(r.headers.get('content-type') ?? '') ? 'player/scream' : 'player/death'))
    .catch(() => 'player/death');
  return screamName;
}

export class CharacterSetup {
  readonly scene = new THREE.Scene();
  readonly character: Character;
  private editor: CharacterEditor;
  private side: HTMLDivElement | null = null;
  private reopening = false;
  private active = false;
  yaw = 0;
  /** Spin speed in rad/s (positive = turning left as seen from the front). */
  vel = 0;
  dizzy = 0;
  flinchT = 0;
  flailT = 0;
  screams = 0;
  flinches = 0;
  private lastScream = -Infinity;
  private clock = 0;
  private drag: { x: number; y: number; moved: number; t: number } | null = null;
  private dragDx = 0;
  private raycaster = new THREE.Raycaster();

  constructor(
    shared: SharedUniforms,
    private canvas: HTMLCanvasElement,
    private camera: THREE.PerspectiveCamera,
    private onExit: () => void,
  ) {
    this.character = new Character(shared, loadSpec());
    const o = loadOptions().graphics;
    this.character.setOptions({ studs3d: o.studs3d ?? true, bevels: o.bevels ?? true }); // follow Options / View
    this.scene.add(this.character.root);
    this.editor = new CharacterEditor(
      () => this.character.spec,
      (s) => this.character.setSpec(s),
      () => {},
      () => {
        if (!this.reopening) this.exit();
      },
    );
    preload(['player/hurt']);
    void screamSound().then((n) => preload([n]));
  }

  get isOpen() {
    return this.active;
  }

  open(host: HTMLElement) {
    if (this.active) return;
    this.active = true;
    this.character.setSpec(loadSpec());
    this.yaw = 0;
    this.vel = 0;
    this.dizzy = 0;
    this.side = this.buildSide();
    this.side.dataset.screen = 'character';
    host.append(this.side);
    this.editor.open();
    document.body.classList.add('char-setup');
    this.canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
  }

  /** Leave the screen (Back, or the editor's Done / x). */
  exit() {
    if (!this.active) return;
    this.active = false;
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.side?.remove();
    this.side = null;
    document.body.classList.remove('char-setup');
    if (this.editor.isOpen) {
      this.reopening = true;
      this.editor.close();
      this.reopening = false;
    }
    this.onExit();
  }

  /** Apply a spec from outside the editor (outfit load) and refresh the panel. */
  private setSpec(spec: CharacterSpec) {
    saveSpec(spec);
    this.character.setSpec(spec);
    this.reopening = true;
    this.editor.close();
    this.editor.open();
    this.reopening = false;
  }

  // ---------------------------------------------------------------- left panel
  private buildSide(): HTMLDivElement {
    const side = el('div', 'm-window m-char-side');
    const bar = el('div', 'dialog-title', 'Player');
    side.append(bar);
    const body = el('div', 'm-body');
    side.append(body);

    const nameSet = el('fieldset');
    nameSet.append(el('legend', '', 'Name'));
    const name = textInput(storedPlayerName() ?? '', NAME_MAX, (s) => cleanTyping(s, NAME_MAX));
    name.dataset.field = 'player-name';
    void onlineAdapter()
      .playerNumber()
      .then((n) => (name.placeholder = defaultPlayerName(n)));
    const saveName = () => {
      if (name.value === (storedPlayerName() ?? '')) return; // (unchanged)
      setPlayerName(name.value);
      name.value = storedPlayerName() ?? '';
    };
    name.addEventListener('change', saveName);
    name.addEventListener('blur', saveName);
    const locked = inOnlineSession();
    name.disabled = locked;
    nameSet.append(name, el('div', 'm-note', locked ? 'You are in a lobby: leave it to change your name.' : 'Letters, digits and spaces. Leave it empty to use your number.'));
    body.append(nameSet);

    // the name key: what keeps the name this player's online (net/nameKey.ts); copy it to another
    // device, or paste one from there
    const keySet = el('fieldset', 'm-name-key');
    keySet.append(el('legend', '', 'Name key'));
    const keyBox = el('input');
    // hidden until asked for: it is a secret (anyone who reads it can take the name)
    keyBox.type = 'password';
    keyBox.autocomplete = 'off';
    keyBox.readOnly = true;
    keyBox.spellcheck = false;
    keyBox.dataset.field = 'name-key';
    const showKey = () => (keyBox.value = formatNameKey(getNameKey(true) ?? ''));
    showKey();
    const copyKey = button('Copy', () => {
      void navigator.clipboard?.writeText(keyBox.value).then(
        () => (copyKey.textContent = 'Copied'),
        () => keyBox.select(),
      );
    });
    copyKey.dataset.action = 'copy-key';
    const useKey = button('Use a key...', async () => {
      const raw = await promptBox('Name key', 'Paste your key', '', 40, (v) => v.replace(/[^0-9A-Fa-f -]/g, ''));
      if (raw === null) return;
      const k = parseNameKey(raw);
      if (!k) return void message('Name key', 'That is not a name key: it has 32 letters a-f and digits.');
      setNameKey(k);
      showKey();
      copyKey.textContent = 'Copy';
      void message('Name key', 'This device now uses that key: your name is yours here too the next time you go online.');
    });
    useKey.dataset.action = 'paste-key';
    const reveal = button('Show', () => {
      const shown = keyBox.type === 'text';
      keyBox.type = shown ? 'password' : 'text';
      reveal.textContent = shown ? 'Show' : 'Hide';
    });
    reveal.dataset.action = 'show-key';
    const keyRow = el('div', 'm-row');
    keyRow.append(reveal, copyKey, useKey);
    keySet.append(keyBox, keyRow, el('div', 'm-note', 'Keeps your name yours online (unused names are freed after 90 days). Keep it secret; to use your name on another device, copy it there with "Use a key...".'));
    body.append(keySet);

    const outfitSet = el('fieldset');
    outfitSet.append(el('legend', '', 'Outfits'));
    const row = el('div', 'm-row');
    const oname = textInput('', OUTFIT_NAME_MAX, (s) => cleanTyping(s, OUTFIT_NAME_MAX), 'Outfit name');
    oname.dataset.field = 'outfit-name';
    const list = el('div', 'm-outfit-list');
    const draw = () => {
      list.innerHTML = '';
      const all = listOutfits();
      if (!all.length) list.append(el('div', 'm-note', 'No saved outfits yet.'));
      for (const o of all) {
        const item = el('div', 'm-outfit');
        item.dataset.outfit = o.name;
        const lbl = el('span', 'm-outfit-name', o.name);
        lbl.title = `Saved ${formatDate(o.saved)}`;
        const load = button('Wear', () => {
          const s = loadOutfit(o.name);
          if (s) this.setSpec(s);
        });
        load.dataset.action = 'wear';
        const del = button('x', async () => {
          if (await confirmBox('Delete outfit', `Delete the outfit "${o.name}"?`, 'Delete')) {
            deleteOutfit(o.name);
            draw();
          }
        }, 'small');
        del.title = 'Delete';
        item.append(lbl, load, del);
        list.append(item);
      }
    };
    const save = button('Save', () => {
      const exists = listOutfits().some((o) => o.name.toLowerCase() === oname.value.trim().toLowerCase());
      const n = saveOutfit(oname.value, this.character.spec);
      if (!n) return void message('Save outfit', 'Give the outfit a name (letters, digits and spaces).');
      oname.value = '';
      draw();
      if (exists) sound('ui/notify', 0.4, 0);
    });
    save.dataset.action = 'save-outfit';
    row.append(oname, save);
    outfitSet.append(row, list);
    draw();
    body.append(outfitSet);

    const back = button('Back to Title', () => this.exit(), 'm-primary');
    back.dataset.action = 'back';
    body.append(back);
    return side;
  }

  // ---------------------------------------------------------------- input
  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.drag = { x: e.clientX, y: e.clientY, moved: 0, t: performance.now() };
    this.dragDx = 0;
    this.vel = 0;
  };

  private onMove = (e: PointerEvent) => {
    if (!this.drag) return;
    const dx = e.movementX || 0;
    this.dragDx += dx;
    this.drag.moved += Math.abs(dx) + Math.abs(e.movementY || 0);
  };

  private onUp = (e: PointerEvent) => {
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (d.moved < 6 && performance.now() - d.t < 500) this.clickAt(e.clientX, e.clientY);
  };

  /** A click at client pixel (x, y): flinch if it hits the figure. Returns whether it hit. */
  clickAt(x: number, y: number): boolean {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    this.character.root.updateMatrixWorld(true);
    const hit = this.raycaster.intersectObject(this.character.root, true).length > 0;
    if (hit) this.flinch();
    return hit;
  }

  flinch() {
    this.flinchT = FLINCH_TIME;
    this.flinches++;
    sound('player/hurt'); // the same sound as a hurt figure in game
  }

  private flail() {
    this.flailT = FLAIL_TIME;
    this.dizzy = 0;
    if (this.clock - this.lastScream >= SCREAM_COOLDOWN) {
      this.lastScream = this.clock;
      this.screams++;
      void screamSound().then((n) => sound(n, 0.9, 0.12));
    }
  }

  // ---------------------------------------------------------------- frame
  /** Where the camera looks from and at (the figure sits a little left of the editor panel). */
  frameCamera() {
    const w = window.innerWidth;
    // shift the view so the figure is centred in the gap between the two panels
    const shiftPx = (230 - 345) / 2;
    const shift = (shiftPx / w) * 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect * 12;
    this.camera.position.set(-shift, 3.2, 12);
    this.camera.lookAt(-shift, 2.7, 0);
  }

  update(dt: number) {
    this.clock += dt;
    if (this.drag) {
      const dyaw = this.dragDx * DRAG_RAD_PER_PX;
      this.dragDx = 0;
      this.yaw += dyaw;
      const v = dt > 0 ? dyaw / dt : 0;
      this.vel += (v - this.vel) * Math.min(1, dt * 12);
    } else {
      this.yaw += this.vel * dt;
      this.vel *= Math.exp(-0.9 * dt);
    }
    const speed = Math.abs(this.vel);
    if (speed > DIZZY_SPEED) this.dizzy += speed * dt;
    else this.dizzy = Math.max(0, this.dizzy - 3 * dt);
    if (this.dizzy > DIZZY_LIMIT && this.flailT <= 0) this.flail();
    this.flinchT = Math.max(0, this.flinchT - dt);
    this.flailT = Math.max(0, this.flailT - dt);

    const ch = this.character;
    ch.root.position.set(0, Math.sin(this.clock * 1.3) * 0.18, 0);
    ch.root.rotation.set(0, this.yaw, 0);
    applyPose(ch, additive(restPose(ch.spec, ch.heldTool), this.pose()));
    this.frameCamera();
  }

  /** Idle float, flinch and flail layered over the rest pose. */
  private pose(): Pose {
    const t = this.clock;
    // floating: limbs drift a little
    let la = 0.08 + 0.05 * Math.sin(t * 1.1);
    let ra = -0.08 - 0.05 * Math.sin(t * 1.1 + 0.7);
    let lx = 0.06 * Math.sin(t * 0.9);
    let rx = -0.06 * Math.sin(t * 0.9);
    let lh = 0.08 * Math.sin(t * 0.8);
    let rh = -0.08 * Math.sin(t * 0.8);
    let neckX = 0.04 * Math.sin(t * 0.7);
    let neckZ = 0;
    const pos = new THREE.Vector3();
    const rot = new THREE.Vector3();
    if (this.flinchT > 0) {
      const k = 1 - this.flinchT / FLINCH_TIME;
      const w = k < 0.15 ? k / 0.15 : Math.pow(1 - (k - 0.15) / 0.85, 2);
      neckX -= 0.45 * w;
      la += 0.5 * w;
      ra -= 0.5 * w;
      lx -= 0.7 * w;
      rx -= 0.7 * w;
      lh -= 0.3 * w;
      rh += 0.15 * w;
      pos.z -= 0.35 * w;
      rot.x -= 0.22 * w;
    }
    if (this.flailT > 0) {
      const w = Math.min(1, this.flailT / 0.3, (FLAIL_TIME - this.flailT) / 0.15);
      const f = 22;
      la += w * (2.2 + 0.7 * Math.sin(t * f));
      ra -= w * (2.2 + 0.7 * Math.sin(t * f + 1.3));
      lx += w * 0.6 * Math.sin(t * f * 0.7);
      rx += w * 0.6 * Math.sin(t * f * 0.7 + 2);
      lh += w * 0.7 * Math.sin(t * 17);
      rh -= w * 0.7 * Math.sin(t * 17);
      neckX += w * (-0.35 + 0.15 * Math.sin(t * 13));
      neckZ += w * 0.3 * Math.sin(t * 9);
    }
    return {
      neck: E(neckX, 0, neckZ),
      leftShoulder: E(lx, 0, la),
      rightShoulder: E(rx, 0, ra),
      leftHip: E(lh, 0, 0.04),
      rightHip: E(rh, 0, -0.04),
      pos,
      rot,
    };
  }

  dispose() {
    this.exit();
    this.character.dispose();
  }
}
