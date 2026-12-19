/**
 * The controls help window (controller diagram with the default bindings, touch layout,
 * keyboard summary), the connected-controller indicator and short notices.
 */
import { Callout, GlyphName, PART, controllerDiagram, glyph, partAt } from './glyphs';
import { playBindings, editBindings, menuBindings, keyboardRows, Binding } from './bindings';

/** Opens Options > Controls (set by the input manager); the help window's Customize button. */
let customize: (() => void) | null = null;
/** Opens the touch controls' customize mode (input/touchLayout.ts). */
let customizeTouchFn: (() => void) | null = null;
export function setTouchCustomizeHandler(fn: () => void) {
  customizeTouchFn = fn;
}
export function setCustomizeHandler(fn: () => void) {
  customize = fn;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Turn a pad id like "Wireless Pad (STANDARD GAMEPAD Vendor: 045e Product: 02fd)" into its name. */
export function shortPadName(id: string): string {
  const n = id.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
  return (n || id).slice(0, 40);
}

const SIDE: Record<string, { side: 'l' | 'r' | 't'; y: number }> = {
  LT: { side: 'l', y: 22 },
  LB: { side: 'l', y: 58 },
  Up: { side: 'l', y: 98 },
  Left: { side: 'l', y: 126 },
  Down: { side: 'l', y: 156 },
  L: { side: 'l', y: 204 },
  Back: { side: 'l', y: 250 },
  RT: { side: 'r', y: 22 },
  RB: { side: 'r', y: 58 },
  Y: { side: 'r', y: 92 },
  B: { side: 'r', y: 122 },
  X: { side: 'r', y: 150 },
  A: { side: 'r', y: 178 },
  R: { side: 'r', y: 214 },
  Start: { side: 'r', y: 250 },
};

function diagramFor(binds: Binding[]): string {
  const seen = new Map<string, string[]>();
  for (const b of binds) {
    for (const part of b.parts) {
      const key = part === 'L3' ? 'L' : part === 'R3' ? 'R' : part;
      if (!(key in PART)) continue;
      const list = seen.get(key) ?? [];
      list.push(b.short ?? b.action);
      seen.set(key, list);
    }
  }
  const callouts: Callout[] = [];
  for (const [k, texts] of seen) {
    const s = SIDE[k];
    if (!s) continue;
    callouts.push({ at: partAt(k as keyof typeof PART), side: s.side, y: s.y, text: texts.join(' / ') });
  }
  return controllerDiagram(callouts);
}

function table(binds: Binding[]): HTMLTableElement {
  const t = el('table', 'bind-table');
  for (const b of binds) {
    const tr = el('tr');
    const g = el('td', 'glyphs');
    g.innerHTML = b.parts.map((p) => glyph(p as GlyphName)).join(b.combo ? ' + ' : ' ');
    tr.append(g, el('td', '', b.action));
    t.append(tr);
  }
  return t;
}

/** Close the help window if it is open. Returns true if it was. */
export function closeInputHelp(): boolean {
  const d = document.querySelector('.input-help');
  d?.remove();
  return !!d;
}

/** Open the controls help window on the given page ('pad', 'touch' or 'keys'). */
export function openInputHelp(page: 'pad' | 'touch' | 'keys' = 'pad', padName = '') {
  closeInputHelp();
  const d = el('div', 'dialog input-help');
  const t = el('div', 'dialog-title', 'Controls');
  const x = el('button', 'small', 'x');
  x.addEventListener('click', () => d.remove());
  t.append(x);
  const tabs = el('div', 'ih-tabs');
  const body = el('div', 'dialog-body ih-body');
  const pages: [typeof page, string][] = [
    ['pad', 'Controller'],
    ['touch', 'Touch'],
    ['keys', 'Keyboard and Mouse'],
  ];
  const show = (p: typeof page) => {
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.page === p));
    body.replaceChildren();
    d.dataset.page = p;
    if (p === 'pad') {
      const sub = el('div', 'ih-sub');
      let which: 'play' | 'edit' | 'menu' = 'play';
      const area = el('div');
      const draw = () => {
        sub.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.sub === which));
        const binds = which === 'play' ? playBindings() : which === 'edit' ? editBindings() : menuBindings();
        area.innerHTML = diagramFor(binds);
        area.append(table(binds));
      };
      for (const [k, label] of [
        ['play', 'Play mode'],
        ['edit', 'Editor'],
        ['menu', 'Menus'],
      ] as const) {
        const b = el('button', '', label);
        b.dataset.sub = k;
        b.addEventListener('click', () => {
          which = k;
          draw();
        });
        sub.append(b);
      }
      const note = el('p', 'ih-note', padName ? `Connected: ${shortPadName(padName)}` : 'No controller connected. Plug one in and press a button.');
      body.append(note, sub, area);
      draw();
    } else if (p === 'touch') {
      body.innerHTML = `
        <div class="ih-touch">
          <svg viewBox="0 0 320 170" class="ih-phone" font-family="'Comic Sans MS','Comic Neue',cursive">
            <rect x="4" y="4" width="312" height="162" rx="16" fill="#606060" stroke="#000" stroke-width="2"/>
            <rect x="16" y="14" width="288" height="142" fill="#9ab4d0" stroke="#000"/>
            <circle cx="56" cy="118" r="28" fill="#c0c0c0" fill-opacity=".8" stroke="#000"/><circle cx="62" cy="112" r="11" fill="#e8e8e8" stroke="#000"/>
            <circle cx="268" cy="126" r="16" fill="#c0c0c0" stroke="#000"/><text x="268" y="130" font-size="8" text-anchor="middle">Jump</text>
            <circle cx="236" cy="106" r="16" fill="#c0c0c0" stroke="#000"/><text x="236" y="110" font-size="8" text-anchor="middle">Attack</text>
            <circle cx="262" cy="88" r="10" fill="#c0c0c0" stroke="#000"/><text x="262" y="91" font-size="6" text-anchor="middle">Alt</text>
            <circle cx="242" cy="80" r="10" fill="#c0c0c0" stroke="#000"/><text x="242" y="83" font-size="6" text-anchor="middle">Spin</text>
            <circle cx="218" cy="84" r="9" fill="#c0c0c0" stroke="#000"/><text x="218" y="87" font-size="6" text-anchor="middle">Style</text>
            <rect x="22" y="20" width="46" height="6" fill="#3a3" stroke="#000"/><text x="72" y="26" font-size="6">health</text>
            <rect x="200" y="20" width="98" height="14" fill="#c0c0c0" stroke="#000"/><text x="249" y="30" font-size="7" text-anchor="middle">Menu  Play  Set  Turn</text>
            <rect x="110" y="132" width="100" height="18" fill="#c0c0c0" stroke="#000"/><text x="160" y="144" font-size="7" text-anchor="middle">hotbar: tap a slot</text>
            <path d="M150 60 l30 -14 M150 60 l30 14" stroke="#000" fill="none" stroke-dasharray="3 2"/><text x="176" y="66" font-size="8">drag to look</text>
          </svg>
        </div>
        <table class="bind-table">
          <tr><td><b>Left stick</b></td><td>move (push a little to walk); in the editor it flies</td></tr>
          <tr><td><b>Drag the view</b></td><td>look around: the camera turns where it is (play and editor)</td></tr>
          <tr><td><b>Tap the view</b></td><td>attack toward that point, or use the building tool there; in the editor, use the current tool</td></tr>
          <tr><td><b>Drag from a brick</b></td><td>Mover and Stretcher drag it (editor)</td></tr>
          <tr><td><b>Pinch</b></td><td>play: zoom the camera; pinch in all the way for first person (spread out again for third person). Editor: move forward or back</td></tr>
          <tr><td><b>Two fingers</b></td><td>slide the editor camera sideways or up and down</td></tr>
          <tr><td><b>Jump</b></td><td>hold to jump (with a saber: hold longer to jump higher)</td></tr>
          <tr><td><b>Attack</b></td><td>hold to attack, or use the building tool in hand (shown when you hold something)</td></tr>
          <tr><td><b>Alt</b></td><td>alt attack (kicks, kata), with a saber</td></tr>
          <tr><td><b>Spin</b></td><td>with a saber: hold with the stick forward and Attack for a spin attack</td></tr>
          <tr><td><b>Style</b></td><td>saber stance, or the double saber's second blade</td></tr>
          <tr><td><b>Up, Down</b></td><td>fly up and down (editor)</td></tr>
          <tr><td><b>Menu, Play, Set, Turn</b></td><td>game menu, play / edit, building tools / weapons (in play), turn the brick (or change the tool's option)</td></tr>
          <tr><td><b>View, Aim, Scores</b></td><td>first / third person, the over-the-shoulder view (aim with the crosshair), show or hide the scoreboard (play)</td></tr>
          <tr><td><b>Turn &lt;, Tip, Flip</b></td><td>with a building tool: turn the brick the other way, tip it onto its side, flip it upside down</td></tr>
          <tr><td><b>Group</b></td><td>the next use acts on the connected group (Copier) or picks up a colour (Painter), like holding Shift</td></tr>
          <tr><td><b>Fine, Cancel</b></td><td>0.2-stud steps for the Stretcher and Axis Pull (like Alt); cancel a drag</td></tr>
          <tr><td><b>Chat</b></td><td>Safe Chat: pick something to say (play)</td></tr>
          <tr><td><b>Customize</b></td><td>move, hide and resize the controls, or switch to a left-handed layout: the button below, the game menu, or Options</td></tr>
          <tr><td><b>Scoreboard bar</b></td><td>tap it to show or hide the player list (top right)</td></tr>
        </table>`;
    } else {
      // the current keyboard / mouse bindings (Options > Controls)
      const tb = el('table', 'bind-table');
      for (const [keys, what] of keyboardRows()) {
        const tr = el('tr');
        const k = el('td');
        k.append(el('b', '', keys));
        tr.append(k, el('td', '', what));
        tb.append(tr);
      }
      body.append(tb);
    }
    if (p === 'touch' && customizeTouchFn) {
      const c = el('button', 'ih-customize', 'Customize Touch Controls...');
      c.dataset.action = 'customize-touch';
      c.addEventListener('click', () => {
        d.remove();
        customizeTouchFn?.();
      });
      body.append(c);
    }
    if (customize) {
      const c = el('button', 'ih-customize', 'Customize Controls...');
      c.addEventListener('click', () => {
        d.remove();
        customize?.();
      });
      body.append(c);
    }
  };
  for (const [p, label] of pages) {
    const b = el('button', '', label);
    b.dataset.page = p;
    b.addEventListener('click', () => show(p));
    tabs.append(b);
  }
  const ok = el('button', 'ok', 'Close');
  ok.addEventListener('click', () => d.remove());
  d.append(t, tabs, body, ok);
  d.addEventListener('mousedown', (e) => e.stopPropagation());
  document.body.append(d);
  show(page);
}

/** The small "controller connected" box in the corner and the connect / disconnect notices. */
export class PadIndicator {
  private box = el('div');
  private toastEl = el('div');
  private timer = 0;
  constructor() {
    this.box.id = 'pad-indicator';
    this.box.style.display = 'none';
    this.toastEl.id = 'input-toast';
    this.toastEl.style.display = 'none';
    document.body.append(this.box, this.toastEl);
  }

  set(names: string[]) {
    if (!names.length) {
      this.box.style.display = 'none';
      return;
    }
    this.box.innerHTML = `${glyph('A', 14)} <span>${shortPadName(names[0]).replace(/[<>&]/g, '')}${names.length > 1 ? ` +${names.length - 1}` : ''}</span>`;
    this.box.title = names.join('\n');
    this.box.style.display = '';
  }

  /** Take a notice down early (if it is still `text`, when given). */
  hideToast(text?: string) {
    if (text !== undefined && this.toastEl.textContent !== text) return;
    clearTimeout(this.timer);
    this.toastEl.style.display = 'none';
  }

  toast(text: string, ms = 3200) {
    this.toastEl.textContent = text;
    this.toastEl.style.display = '';
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => (this.toastEl.style.display = 'none'), ms);
  }
}
