/**
 * Play HUD and cursors: a period-style health bar, and stylized cursors drawn on canvases.
 *
 *  - a classic arrow pointer is the default everywhere (editor, menus, play mode with empty hands)
 *  - each building tool: the arrow with a tiny badge of the tool's held model (trowel, magnet,
 *    hammer, roller, tape measure, wrench, wand, key, screwdriver)
 *  - each weapon: its own aiming reticle (blaster bars, rocket ring, sword and cutlass slashes,
 *    saber diamonds); weapons that reload show a ring that fills while they get ready
 *
 * All art is drawn here in code (original, no image files). body[data-cursor] picks the cursor;
 * main.ts sets it every frame through setCursor().
 */

type G = CanvasRenderingContext2D;

function cursorURL(size: number, draw: (g: G) => void): string {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  draw(c.getContext('2d')!);
  return c.toDataURL('image/png');
}

/** The arrow pointer: white with a soft grey shade down its right edge, black outline, drop shadow. */
function drawArrow(g: G, k = 1) {
  const path = () => {
    g.beginPath();
    g.moveTo(2 * k, 2 * k);
    g.lineTo(2 * k, 19.5 * k);
    g.lineTo(6.6 * k, 15.4 * k);
    g.lineTo(9.6 * k, 22 * k);
    g.lineTo(12.8 * k, 20.6 * k);
    g.lineTo(9.9 * k, 14.2 * k);
    g.lineTo(16 * k, 14.2 * k);
    g.closePath();
  };
  // drop shadow, one pixel down-right
  g.save();
  g.translate(1.2, 1.2);
  path();
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fill();
  g.restore();
  path();
  const grad = g.createLinearGradient(2 * k, 0, 14 * k, 0);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.55, '#f4f4f4');
  grad.addColorStop(1, '#c8c8d0');
  g.fillStyle = grad;
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = 1.4;
  g.strokeStyle = '#000';
  g.stroke();
}

/** Outlined filled shape helper: fill, then a dark outline. */
function ink(g: G, fill: string | CanvasGradient, line = '#000', w = 1) {
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = w;
  g.strokeStyle = line;
  g.stroke();
}

function rr(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/** Badges: tiny period renditions of each building tool's model, in the lower right (x, y 15..31). */
const BADGES: Record<string, (g: G) => void> = {
  place(g) {
    // trowel: diamond steel blade, short neck, wooden handle
    g.beginPath();
    g.moveTo(17, 30);
    g.lineTo(15.5, 22.5);
    g.lineTo(22, 21);
    g.closePath();
    ink(g, '#cfd3da');
    g.beginPath();
    g.moveTo(17.2, 28);
    g.lineTo(16.6, 23.4);
    g.lineTo(20.2, 22.4);
    g.closePath();
    g.fillStyle = '#ffffff';
    g.fill();
    g.beginPath();
    g.moveTo(20, 22);
    g.lineTo(24, 19);
    g.lineWidth = 1.6;
    g.strokeStyle = '#333';
    g.stroke();
    g.save();
    g.translate(26.5, 17);
    g.rotate(-0.65);
    rr(g, -4, -1.6, 8, 3.2, 1.4);
    ink(g, '#a8642c');
    g.restore();
  },
  move(g) {
    // horseshoe magnet: red U with silver poles
    g.beginPath();
    g.arc(23.5, 22, 6, Math.PI, 0, true);
    g.lineWidth = 6;
    g.strokeStyle = '#000';
    g.stroke();
    g.lineWidth = 4;
    g.strokeStyle = '#e02818';
    g.stroke();
    g.lineWidth = 1.2;
    g.strokeStyle = '#ff8a7a';
    g.beginPath();
    g.arc(23.5, 22, 6.6, Math.PI * 1.1, Math.PI * 1.45);
    g.stroke();
    for (const x of [15.5, 27.5]) {
      rr(g, x, 15, 4, 4, 0.5);
      ink(g, '#d8dce4');
    }
  },
  delete(g) {
    // hammer: wooden handle, grey head
    g.save();
    g.translate(23, 23);
    g.rotate(-0.7);
    rr(g, -1.6, -2, 3.2, 11, 1);
    ink(g, '#b06a30');
    rr(g, -5.5, -6, 11, 4.6, 1);
    ink(g, '#8c929c');
    g.fillStyle = '#d0d4dc';
    g.fillRect(-4.5, -5.2, 9, 1.4);
    g.restore();
  },
  paint(g) {
    // paint roller: coloured roller, wire frame, handle
    rr(g, 15, 16, 12, 5.5, 2);
    ink(g, '#2f6ee8');
    g.fillStyle = '#8fb4ff';
    g.fillRect(16.5, 17, 9, 1.4);
    g.beginPath();
    g.moveTo(27, 18.7);
    g.lineTo(29.5, 18.7);
    g.lineTo(29.5, 23.5);
    g.lineTo(22.5, 24.5);
    g.lineTo(22.5, 26);
    g.lineWidth = 1.3;
    g.strokeStyle = '#333';
    g.stroke();
    rr(g, 20.8, 25.5, 3.4, 6, 1.2);
    ink(g, '#c03020');
  },
  stretch(g) {
    // tape measure: round yellow case with a strip of tape
    rr(g, 23, 25, 8.5, 3, 0.5);
    ink(g, '#f2e9c0');
    g.strokeStyle = '#333';
    g.lineWidth = 0.8;
    for (let x = 25; x < 31; x += 2) {
      g.beginPath();
      g.moveTo(x, 25.3);
      g.lineTo(x, 26.6);
      g.stroke();
    }
    g.beginPath();
    g.arc(20.5, 23.5, 6, 0, Math.PI * 2);
    ink(g, '#f2c21a');
    g.beginPath();
    g.arc(20.5, 23.5, 2.3, 0, Math.PI * 2);
    ink(g, '#444', '#000', 0.8);
  },
  surface(g) {
    // wrench: grey shaft with an open jaw
    g.save();
    g.translate(23, 23);
    g.rotate(-0.75);
    rr(g, -1.6, -1, 3.2, 10, 1.2);
    ink(g, '#9aa0aa');
    g.beginPath();
    g.arc(0, -4, 4.2, 0, Math.PI * 2);
    ink(g, '#9aa0aa');
    g.fillStyle = '#000';
    g.fillRect(-1.3, -9, 2.6, 4.6);
    g.fillStyle = '#d8dce4';
    g.fillRect(-1, 1, 0.9, 6);
    g.restore();
  },
  copy(g) {
    // magic wand: black stick with a white tip and a yellow star
    g.beginPath();
    g.moveTo(17, 31);
    g.lineTo(24, 23);
    g.lineWidth = 3.2;
    g.strokeStyle = '#000';
    g.stroke();
    g.lineWidth = 1.6;
    g.strokeStyle = '#333';
    g.stroke();
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 2.6 : 6;
      g.lineTo(26 + Math.cos(a) * r, 20.5 + Math.sin(a) * r);
    }
    g.closePath();
    ink(g, '#ffd52a');
  },
  lock(g) {
    // key: gold bow and bit
    g.beginPath();
    g.arc(19.5, 21, 4.5, 0, Math.PI * 2);
    ink(g, '#e8b828');
    g.beginPath();
    g.arc(19.5, 21, 1.6, 0, Math.PI * 2);
    g.fillStyle = '#000';
    g.fill();
    rr(g, 23.5, 19.6, 8, 2.8, 0.6);
    ink(g, '#e8b828');
    rr(g, 28, 22, 2.4, 3.6, 0.4);
    ink(g, '#e8b828');
    rr(g, 25, 22, 2, 2.6, 0.4);
    ink(g, '#e8b828');
  },
  configure(g) {
    // screwdriver: red handle, steel shaft
    g.save();
    g.translate(23, 23);
    g.rotate(-0.75);
    rr(g, -0.9, -9.5, 1.8, 9, 0.4);
    ink(g, '#c8ccd4', '#000', 0.9);
    rr(g, -2.4, -1, 4.8, 9, 1.8);
    ink(g, '#d42a1c');
    g.fillStyle = '#ff7a6a';
    g.fillRect(-1.6, 0, 1, 7);
    g.restore();
  },
};

const ARROW = cursorURL(32, (g) => drawArrow(g));

/** The arrow (a little smaller) with the tool's badge. */
const TOOL_CURSORS: Record<string, string> = Object.fromEntries(
  Object.entries(BADGES).map(([id, badge]) => [
    id,
    cursorURL(32, (g) => {
      drawArrow(g, 0.86);
      badge(g);
    }),
  ]),
);

/** White bar with a black outline. */
function bar(g: G, x: number, y: number, w: number, h: number, fill = '#fff') {
  g.fillStyle = '#000';
  g.fillRect(x - 1, y - 1, w + 2, h + 2);
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
}

function dot(g: G, fill = '#fff') {
  g.fillStyle = '#000';
  g.fillRect(14, 14, 4, 4);
  g.fillStyle = fill;
  g.fillRect(15, 15, 2, 2);
}

/** A stroked line with a black outline under it. */
function line(g: G, pts: [number, number][], color: string, w = 2) {
  for (const [lw, c] of [
    [w + 2, '#000'],
    [w, color],
  ] as const) {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.lineWidth = lw;
    g.strokeStyle = c;
    g.lineCap = 'round';
    g.stroke();
  }
}

/** Glowing diamond for the sabers. */
function saberDiamond(g: G, color: string, glow: string) {
  g.save();
  g.shadowColor = glow;
  g.shadowBlur = 5;
  g.beginPath();
  g.moveTo(16, 8);
  g.lineTo(24, 16);
  g.lineTo(16, 24);
  g.lineTo(8, 16);
  g.closePath();
  g.lineWidth = 3.2;
  g.strokeStyle = '#000';
  g.stroke();
  g.lineWidth = 1.8;
  g.strokeStyle = color;
  g.stroke();
  g.restore();
  g.fillStyle = '#000';
  g.fillRect(14.5, 14.5, 3, 3);
  g.fillStyle = '#fff';
  g.fillRect(15.25, 15.25, 1.5, 1.5);
}

/** Classic aiming crosshair: four bars with a gap and a centre dot. */
function drawCrosshair(g: G) {
  bar(g, 15, 3, 2, 8);
  bar(g, 15, 21, 2, 8);
  bar(g, 3, 15, 8, 2);
  bar(g, 21, 15, 8, 2);
  dot(g);
}

/** Weapon reticles, by accessory id (unknown weapons get the classic crosshair). */
const WEAPON_DRAW: Record<string, (g: G) => void> = {
  'tool-megaphone-blaster'(g) {
    // blaster: short bars close in, a red centre dot
    bar(g, 15, 5, 2, 7);
    bar(g, 15, 20, 2, 7);
    bar(g, 5, 15, 7, 2);
    bar(g, 20, 15, 7, 2);
    dot(g, '#ff4030');
  },
  'tool-rocket-launcher'(g) {
    // rocket: a ring with four outer ticks and an orange centre
    g.beginPath();
    g.arc(16, 16, 8, 0, Math.PI * 2);
    g.lineWidth = 3.4;
    g.strokeStyle = '#000';
    g.stroke();
    g.lineWidth = 1.6;
    g.strokeStyle = '#fff';
    g.stroke();
    bar(g, 15, 1, 2, 5);
    bar(g, 15, 26, 2, 5);
    bar(g, 1, 15, 5, 2);
    bar(g, 26, 15, 5, 2);
    dot(g, '#ff9a20');
  },
  'tool-sword'(g) {
    // sword: four straight diagonal slashes round a gap (an X), steel white
    line(g, [[6, 6], [12, 12]], '#f0f4ff');
    line(g, [[26, 6], [20, 12]], '#f0f4ff');
    line(g, [[6, 26], [12, 20]], '#f0f4ff');
    line(g, [[26, 26], [20, 20]], '#f0f4ff');
    dot(g);
  },
  'tool-cutlass'(g) {
    // cutlass: two curved slashes, like a sweep of the curved blade
    for (const [a0, a1] of [
      [Math.PI * 1.05, Math.PI * 1.45],
      [Math.PI * 0.05, Math.PI * 0.45],
    ]) {
      for (const [lw, c] of [
        [4, '#000'],
        [2, '#f6e8c0'],
      ] as const) {
        g.beginPath();
        g.arc(16, 16, 10, a0, a1);
        g.lineWidth = lw;
        g.strokeStyle = c;
        g.lineCap = 'round';
        g.stroke();
      }
    }
    dot(g);
  },
  'tool-beam-saber'(g) {
    saberDiamond(g, '#7fe8ff', '#20c0ff');
  },
  'tool-double-beam-saber'(g) {
    // double saber: the diamond with a glowing blade stub on each side
    saberDiamond(g, '#ff8a8a', '#ff3030');
    line(g, [[2, 16], [6, 16]], '#ffb0b0');
    line(g, [[26, 16], [30, 16]], '#ffb0b0');
  },
};
const WEAPON_CURSORS: Record<string, string> = Object.fromEntries(Object.entries(WEAPON_DRAW).map(([id, d]) => [id, cursorURL(32, d)]));
const CROSSHAIR = cursorURL(32, drawCrosshair);

/**
 * Reloading: the crosshair greyed out, with a ring around it that fills clockwise as the weapon
 * gets ready. RELOAD_STEPS frames.
 */
const RELOAD_STEPS = 8;
const RELOADING = Array.from({ length: RELOAD_STEPS }, (_, k) =>
  cursorURL(32, (g) => {
    bar(g, 15, 5, 2, 6, '#8a8a8a');
    bar(g, 15, 21, 2, 6, '#8a8a8a');
    bar(g, 5, 15, 6, 2, '#8a8a8a');
    bar(g, 21, 15, 6, 2, '#8a8a8a');
    const a0 = -Math.PI / 2;
    const a1 = a0 + (Math.PI * 2 * (k + 1)) / (RELOAD_STEPS + 1);
    g.lineCap = 'butt';
    g.strokeStyle = '#000';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(16, 16, 13, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = '#ffd040';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(16, 16, 13, a0, a1);
    g.stroke();
  }),
);

/** Every cursor key there is (tests and review sheets). */
export const CURSOR_KEYS = ['arrow', ...Object.keys(BADGES).map((t) => `tool-${t}`), ...Object.keys(WEAPON_DRAW).map((w) => `w-${w}`), 'w-other', ...RELOADING.map((_, k) => `reload-${k}`)];

/** The image (data URL) and hotspot for a cursor key. */
export function cursorImage(key: string): { url: string; x: number; y: number } {
  if (key.startsWith('tool-') && TOOL_CURSORS[key.slice(5)]) return { url: TOOL_CURSORS[key.slice(5)], x: 2, y: 2 };
  if (key.startsWith('reload-')) return { url: RELOADING[Number(key.slice(7))] ?? RELOADING[0], x: 16, y: 16 };
  if (key.startsWith('w-')) return { url: WEAPON_CURSORS[key.slice(2)] ?? CROSSHAIR, x: 16, y: 16 };
  return { url: ARROW, x: 2, y: 2 };
}

let currentKey = '';
/**
 * Pick the view's cursor: 'arrow', 'tool-<id>' or 'w-<weapon id>'. `reload` is the held weapon's
 * 0..1 readiness; below 1 a weapon cursor shows the reload ring instead.
 */
export function setCursor(key: string, reload = 1) {
  let k = key;
  if (key.startsWith('w-') && reload < 1) k = `reload-${Math.min(RELOAD_STEPS - 1, Math.floor(Math.max(0, reload) * RELOAD_STEPS))}`;
  if (k === currentKey) return;
  currentKey = k;
  document.body.dataset.cursor = k;
}

export function applyCursors() {
  const rule = (sel: string, key: string, fallback: string) => {
    const c = cursorImage(key);
    return `${sel} { cursor: url(${c.url}) ${c.x} ${c.y}, ${fallback}; }`;
  };
  const style = document.createElement('style');
  style.textContent = [
    rule('body, #view, button, .menu-title, .menu-item', 'arrow', 'default'),
    rule("body[data-cursor^='w-'] #view", 'w-other', 'crosshair'),
    ...Object.keys(BADGES).map((t) => rule(`body[data-cursor='tool-${t}'] #view`, `tool-${t}`, 'default')),
    ...Object.keys(WEAPON_DRAW).map((w) => rule(`body[data-cursor='w-${w}'] #view`, `w-${w}`, 'crosshair')),
    ...RELOADING.map((_, k) => rule(`body[data-cursor='reload-${k}'] #view`, `reload-${k}`, 'wait')),
  ].join('\n');
  document.head.append(style);
}

export class HealthBar {
  private el = document.createElement('div');
  private fill = document.createElement('div');

  constructor() {
    this.el.id = 'healthbar';
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = 'Health';
    const track = document.createElement('div');
    track.className = 'track';
    this.fill.className = 'fill';
    track.append(this.fill);
    this.num.className = 'num';
    this.num.textContent = '100';
    this.el.append(track, label, this.num);
    this.el.style.display = 'none';
    document.body.append(this.el);
  }

  private num = document.createElement('div');

  show(on: boolean) {
    this.el.style.display = on ? '' : 'none';
  }

  set(health: number, max = 100) {
    const k = Math.max(0, Math.min(1, health / max));
    // (CSS draws the share as a height on desktop, a width on touch screens)
    this.el.style.setProperty('--hp', `${k * 100}%`);
    this.fill.style.background = k > 0.5 ? '#2ec43a' : k > 0.25 ? '#e3c22a' : '#d8342a';
    this.num.textContent = String(Math.max(0, Math.ceil(health)));
  }
}

/**
 * Red flash around the edge of the screen: a slight one when hurt (stronger for bigger hits),
 * and a deep red glow that stays while the player lies in pieces.
 */
export class DamageFlash {
  private el = document.createElement('div');
  private level = 0;
  private dead = false;

  constructor() {
    this.el.id = 'damage-flash';
    Object.assign(this.el.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '25', opacity: '0' });
    document.body.append(this.el);
  }

  /** A hit for `amount` health (out of 100). */
  hit(amount: number) {
    this.level = Math.min(1, Math.max(this.level, 0.35 + amount / 60));
  }

  setDead(on: boolean) {
    this.dead = on;
    if (on) this.level = 1;
  }

  update(dt: number) {
    if (!this.dead) this.level = Math.min(1, Math.max(0, this.level - Math.max(0, dt) * 1.6));
    const a = this.dead ? 0.85 : this.level * 0.55;
    const spread = this.dead ? 200 : 90;
    this.el.style.opacity = a > 0.01 ? '1' : '0';
    this.el.style.boxShadow = `inset 0 0 ${spread}px ${Math.round(spread / 3)}px rgba(200, 10, 10, ${a.toFixed(3)})`;
  }

  /** Current strength 0..1 (tests). */
  get strength(): number {
    return this.dead ? 1 : this.level;
  }
}
