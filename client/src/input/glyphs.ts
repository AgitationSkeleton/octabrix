/**
 * Controller glyphs and the controller diagram, drawn here as plain SVG in the grey period style.
 * Generic shapes only (round face buttons with a letter, pill-shaped bumpers and triggers, a cross
 * for the D-pad), named after the standard Gamepad API layout: A bottom, B right, X left, Y top.
 */

import { padKind } from './gamepad';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export type GlyphName = 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'Back' | 'Start' | 'L' | 'R' | 'L3' | 'R3' | 'Up' | 'Down' | 'Left' | 'Right' | 'DPad';

/** What a control is called on the pad in use (Nintendo-style pads: L/R, ZL/ZR, Minus/Plus). */
export function padLabel(name: string): string {
  if (padKind() !== 'nintendo') return name;
  return ({ LB: 'L', RB: 'R', LT: 'ZL', RT: 'ZR', Back: 'Minus', Start: 'Plus' } as Record<string, string>)[name] ?? name;
}

/** An inline glyph (about one line of text high) for a button, stick or D-pad direction. */
export function glyph(name: GlyphName, size = 20): string {
  const s = size;
  const wrap = (w: number, inner: string) => `<svg class="pad-glyph" width="${(w * s) / 20}" height="${s}" viewBox="0 0 ${w} 20" aria-label="${esc(name)}">${inner}</svg>`;
  const label = (x: number, t: string, fs = 11) => `<text x="${x}" y="14" font-size="${fs}" text-anchor="middle" font-family="Arial, sans-serif" font-weight="bold" fill="#000">${esc(t)}</text>`;
  switch (name) {
    case 'A':
    case 'B':
    case 'X':
    case 'Y':
      return wrap(20, `<circle cx="10" cy="10" r="8.5" fill="#e8e8e8" stroke="#000" stroke-width="1.5"/>${label(10, name)}`);
    case 'LB':
    case 'RB':
      return wrap(30, `<rect x="1" y="4" width="28" height="12" rx="6" fill="#d0d0d0" stroke="#000" stroke-width="1.5"/>${label(15, padLabel(name), 9)}`);
    case 'LT':
    case 'RT':
      return wrap(24, `<path d="M3 18 L3 7 Q3 2 12 2 Q21 2 21 7 L21 18 Z" fill="#d0d0d0" stroke="#000" stroke-width="1.5"/>${label(12, padLabel(name), 9)}`);
    case 'Back':
    case 'Start':
      return wrap(
        34,
        `<rect x="1" y="5" width="32" height="10" rx="5" fill="#d0d0d0" stroke="#000" stroke-width="1.2"/><text x="17" y="13" font-size="7.5" text-anchor="middle" font-family="Arial, sans-serif" font-weight="bold">${padLabel(name).toUpperCase()}</text>`,
      );
    case 'L':
    case 'R':
    case 'L3':
    case 'R3': {
      const press = name.endsWith('3');
      return wrap(20, `<circle cx="10" cy="10" r="8.5" fill="#909090" stroke="#000" stroke-width="1.5"/><circle cx="10" cy="10" r="5" fill="${press ? '#fff' : '#c8c8c8'}" stroke="#000"/>${label(10, name[0], 7)}`);
    }
    default: {
      // D-pad: a cross with the named arm filled
      const arm = (d: string, on: boolean) => {
        const r: Record<string, string> = { Up: 'M7 1h6v6h-6z', Down: 'M7 13h6v6h-6z', Left: 'M1 7h6v6h-6z', Right: 'M13 7h6v6h-6z' };
        return `<path d="${r[d]}" fill="${on ? '#000' : '#d0d0d0'}" stroke="#000" stroke-width="1"/>`;
      };
      return wrap(20, `<rect x="7" y="7" width="6" height="6" fill="#d0d0d0"/>${['Up', 'Down', 'Left', 'Right'].map((d) => arm(d, d === name)).join('')}`);
    }
  }
}

/** One labelled callout on the diagram: [x, y] of the part, the side the label goes, the text. */
export interface Callout {
  at: [number, number];
  side: 'l' | 'r' | 't';
  y: number;
  text: string;
}

/** The full controller diagram with callout labels (play or editor bindings). */
export function controllerDiagram(callouts: Callout[]): string {
  const W = 640;
  const H = 330;
  const cx = W / 2;
  // body: a rounded "bone" outline drawn from arcs and curves
  const body = `<path d="M${cx - 150} 110 Q${cx - 160} 86 ${cx - 120} 82 L${cx + 120} 82 Q${cx + 160} 86 ${cx + 150} 110 L${cx + 190} 230 Q${cx + 205} 290 ${cx + 150} 285 Q${cx + 120} 282 ${cx + 95} 240 L${cx + 70} 210 L${cx - 70} 210 L${cx - 95} 240 Q${cx - 120} 282 ${cx - 150} 285 Q${cx - 205} 290 ${cx - 190} 230 Z" fill="#c8c8c8" stroke="#000" stroke-width="2.5"/>`;
  const shoulders = `
    <path d="M${cx - 150} 84 L${cx - 145} 62 Q${cx - 140} 54 ${cx - 120} 54 L${cx - 82} 54 Q${cx - 70} 54 ${cx - 70} 66 L${cx - 70} 82 Z" fill="#a8a8a8" stroke="#000" stroke-width="2"/>
    <path d="M${cx + 150} 84 L${cx + 145} 62 Q${cx + 140} 54 ${cx + 120} 54 L${cx + 82} 54 Q${cx + 70} 54 ${cx + 70} 66 L${cx + 70} 82 Z" fill="#a8a8a8" stroke="#000" stroke-width="2"/>
    <rect x="${cx - 140}" y="24" width="52" height="30" rx="10" fill="#b8b8b8" stroke="#000" stroke-width="2"/>
    <rect x="${cx + 88}" y="24" width="52" height="30" rx="10" fill="#b8b8b8" stroke="#000" stroke-width="2"/>
    <text x="${cx - 114}" y="44" font-size="12" text-anchor="middle" font-weight="bold">${padLabel('LT')}</text>
    <text x="${cx + 114}" y="44" font-size="12" text-anchor="middle" font-weight="bold">${padLabel('RT')}</text>
    <text x="${cx - 108}" y="74" font-size="11" text-anchor="middle" font-weight="bold">${padLabel('LB')}</text>
    <text x="${cx + 108}" y="74" font-size="11" text-anchor="middle" font-weight="bold">${padLabel('RB')}</text>`;
  const stick = (x: number, y: number, t: string) =>
    `<circle cx="${x}" cy="${y}" r="24" fill="#8a8a8a" stroke="#000" stroke-width="2"/><circle cx="${x}" cy="${y}" r="15" fill="#d8d8d8" stroke="#000" stroke-width="1.5"/><text x="${x}" y="${y + 4}" font-size="11" text-anchor="middle" font-weight="bold">${t}</text>`;
  const dx = cx - 125;
  const dy = 130;
  const dpad = `<path d="M${dx - 9} ${dy - 28}h18v19h19v18h-19v19h-18v-19h-19v-18h19z" fill="#909090" stroke="#000" stroke-width="2"/>`;
  const fx = cx + 125;
  const fy = 130;
  const face = (x: number, y: number, t: string) =>
    `<circle cx="${x}" cy="${y}" r="12" fill="#ececec" stroke="#000" stroke-width="2"/><text x="${x}" y="${y + 4.5}" font-size="13" text-anchor="middle" font-weight="bold">${t}</text>`;
  // standard: A bottom, B right, X left, Y top; Nintendo: B bottom, A right, Y left, X top
  const nin = padKind() === 'nintendo';
  const faces = face(fx, fy + 24, nin ? 'B' : 'A') + face(fx + 24, fy, nin ? 'A' : 'B') + face(fx - 24, fy, nin ? 'Y' : 'X') + face(fx, fy - 24, nin ? 'X' : 'Y');
  const mids = `<rect x="${cx - 52}" y="124" width="34" height="13" rx="6.5" fill="#a0a0a0" stroke="#000" stroke-width="1.5"/><rect x="${cx + 18}" y="124" width="34" height="13" rx="6.5" fill="#a0a0a0" stroke="#000" stroke-width="1.5"/>
    <text x="${cx - 35}" y="152" font-size="9" text-anchor="middle" font-weight="bold">${padLabel('Back').toUpperCase()}</text><text x="${cx + 35}" y="152" font-size="9" text-anchor="middle" font-weight="bold">${padLabel('Start').toUpperCase()}</text>`;
  const sticks = stick(cx - 60, 180, 'L') + stick(cx + 60, 180, 'R');
  const lines = callouts
    .map((c) => {
      const lx = c.side === 'l' ? 8 : c.side === 'r' ? W - 8 : c.at[0];
      const ex = c.side === 'l' ? 150 : c.side === 'r' ? W - 150 : c.at[0];
      const anchor = c.side === 'l' ? 'start' : c.side === 'r' ? 'end' : 'middle';
      return `<polyline points="${c.at[0]},${c.at[1]} ${ex},${c.y} ${c.side === 't' ? ex : ex + (c.side === 'l' ? -4 : 4)},${c.y}" fill="none" stroke="#202020" stroke-width="1"/><circle cx="${c.at[0]}" cy="${c.at[1]}" r="2.5" fill="#202020"/>
        <text x="${lx}" y="${c.y + 4}" font-size="12.5" text-anchor="${anchor}" fill="#000">${esc(c.text)}</text>`;
    })
    .join('');
  return `<svg class="pad-diagram" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" font-family="'Comic Sans MS', 'Comic Neue', cursive">${shoulders}${body}${dpad}${faces}${mids}${sticks}${lines}</svg>`;
}

/** Diagram anchor point of a control, following the pad layout (Nintendo face buttons swap places). */
export function partAt(k: keyof typeof PART): [number, number] {
  if (padKind() === 'nintendo') {
    const swap: Record<string, keyof typeof PART> = { A: 'B', B: 'A', X: 'Y', Y: 'X' };
    if (swap[k]) return PART[swap[k]] as [number, number];
  }
  return PART[k] as [number, number];
}

/** Diagram anchor points of each control (matching controllerDiagram's geometry). */
export const PART = {
  LT: [206, 30],
  RT: [434, 30],
  LB: [190, 66],
  RB: [450, 66],
  Up: [195, 108],
  Down: [195, 154],
  Left: [172, 130],
  Right: [218, 130],
  Back: [285, 130],
  Start: [355, 130],
  L: [260, 196],
  R: [380, 196],
  A: [445, 166],
  B: [469, 130],
  X: [421, 130],
  Y: [445, 94],
} satisfies Record<string, [number, number]>;
