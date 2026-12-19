/**
 * The scoreboard / player list, top-right in play mode: a small grey see-through header bar that
 * collapses or expands the list (click it, tap ` (backtick), hold ` to peek, or hold Back on a
 * controller). Rows are ranked by score: a head-and-shoulders portrait (play/scores.ts roster
 * look, rendered once per outfit by character/portrait.ts), the name in the weapon colour (team
 * colour on a team) with a BOT / NPC tag, ping ("-" until networking reports it), the country
 * flag, and with PvP on frags, deaths and best streak. With teams on, rows are grouped under a
 * header per team in its colour, with the team's totals. In Capture the Flag the Deaths column
 * shows captures instead (team headers: the team's captures, which also rank the teams), and the
 * columns show even with PvP off.
 *
 * Cheap: it refreshes a few times a second and only rebuilds its rows when something it shows
 * changed. The panel keeps its width while collapsed, so the header bar never jumps.
 */
import { scores, RosterEntry, ScoreLine } from '../play/scores';
import { TEAM_NAMES, activeSettings } from '../play/teams';
import { ctfActive } from '../net/settings';
import { portrait } from '../character/portrait';
import { flagUrl } from '../net/country';
import { isTyping } from '../edit/flyCam';
import { key1, matchesKey, onBindings, padLabelOf, usesCode } from '../input/actions';

type Row = RosterEntry & ScoreLine;

const REFRESH = 0.25;
const MAX_ROWS = 24;
const STORE_KEY = 'octabrix.scoreboard.v1';
const TAP_MS = 300;

const rgb = (c: readonly number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const CSS = `
  #scoreboard { position: fixed; right: 6px; top: 30px; z-index: 30; width: 318px; pointer-events: none;
    font: 12px 'Comic Sans MS', 'Comic Neue', cursive; color: #fff; text-shadow: 1px 1px 0 #000; user-select: none; }
  #scoreboard.no-pvp { width: 236px; }
  body:not(.playing) #scoreboard { display: none; }
  /* (a building tool's panel sits at the bottom left in play mode, so the scoreboard keeps its corner) */
  body.input-touch #scoreboard { top: 62px; right: 6px; }
  @media (max-width: 760px) { #scoreboard { right: 6px; width: 262px; } #scoreboard.no-pvp { width: 200px; } }
  #scoreboard .sb-head { pointer-events: auto; cursor: pointer; display: flex; align-items: center; gap: 6px; height: 20px; padding: 0 6px;
    background: rgba(60, 60, 64, 0.62); border: 1px solid rgba(255, 255, 255, 0.35); border-bottom-color: rgba(0, 0, 0, 0.5); border-right-color: rgba(0, 0, 0, 0.5);
    font-weight: bold; font-size: 13px; }
  #scoreboard .sb-head:hover { background: rgba(80, 80, 86, 0.7); }
  #scoreboard .sb-arrow { width: 10px; font-size: 9px; }
  #scoreboard .sb-title { flex: 1; }
  #scoreboard .sb-count { font-weight: normal; font-size: 11px; opacity: 0.9; }
  #scoreboard .sb-key { font-size: 10px; font-weight: normal; padding: 0 3px; border: 1px solid rgba(255,255,255,0.5); background: rgba(0,0,0,0.25); }
  #scoreboard .sb-body { background: rgba(60, 60, 64, 0.6); border: 1px solid rgba(255, 255, 255, 0.2); border-top: 0; padding: 1px 0 3px;
    max-height: calc(100vh - 150px); overflow: hidden; }
  #scoreboard.collapsed .sb-body { display: none; }
  #scoreboard .sb-row { display: grid; grid-template-columns: 26px minmax(0, 1fr) 30px 20px 26px 26px 30px; align-items: center; column-gap: 3px;
    height: 26px; padding: 0 5px 0 3px; }
  #scoreboard.no-pvp .sb-row { grid-template-columns: 26px minmax(0, 1fr) 30px 20px; }
  #scoreboard.no-pvp .sb-pvp { display: none; }
  #scoreboard .sb-cols { height: 15px; font-size: 10px; opacity: 0.85; font-weight: bold; }
  #scoreboard .sb-row.local { background: rgba(255, 255, 255, 0.14); }
  #scoreboard .sb-row.dead .sb-face { opacity: 0.45; }
  #scoreboard .sb-face { width: 24px; height: 24px; image-rendering: auto; background: rgba(0,0,0,0.18); border: 1px solid rgba(0,0,0,0.35); box-sizing: border-box; }
  #scoreboard .sb-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: bold; font-size: 12px; }
  #scoreboard .sb-tag { display: inline-block; margin-left: 4px; padding: 0 2px; font-size: 8px; line-height: 10px; vertical-align: 2px; font-weight: bold;
    color: #222; text-shadow: none; background: #c0c0c0; border: 1px solid; border-color: #fff #808080 #808080 #fff; }
  #scoreboard .sb-num { text-align: right; }
  #scoreboard .sb-flag { width: 16px; height: 11px; justify-self: center; }
  #scoreboard .sb-team { display: grid; grid-template-columns: minmax(0, 1fr) 30px 20px 26px 26px 30px; column-gap: 3px; align-items: center;
    height: 17px; padding: 0 5px 0 6px; margin-top: 2px; font-weight: bold; font-size: 12px; background: rgba(0,0,0,0.25); border-left: 4px solid; }
  #scoreboard.no-pvp .sb-team { grid-template-columns: minmax(0, 1fr) 70px; }
  #scoreboard.no-pvp .sb-team .sb-tscore { grid-column: 2; }
  #scoreboard .sb-team .sb-tname { overflow: hidden; white-space: nowrap; }
  #scoreboard .sb-team .sb-tscore { grid-column: 2 / span 2; text-align: right; font-size: 11px; }
  #scoreboard .sb-more { padding: 1px 8px; font-size: 11px; opacity: 0.85; }
`;

export class Scoreboard {
  readonly root = el('div');
  private head = el('div', 'sb-head');
  private arrow = el('span', 'sb-arrow');
  private count = el('span', 'sb-count');
  private body = el('div', 'sb-body');
  /** The player's choice (kept in this browser). */
  private collapsedPref = false;
  /** Shown expanded while the key / button is held. */
  private peeking = false;
  private keyDownAt = -1;
  private keyBefore = false;
  private clock = REFRESH;
  private lastSig = '';
  /** Per roster key: the look last drawn and its portrait (redrawn only when the look changes). */
  private faces = new Map<string, { spec: unknown; override: unknown; url: string }>();
  private urlIds = new Map<string, number>();
  /** Counters (tests). */
  readonly stats = { rebuilds: 0, refreshes: 0 };
  /** Capture the Flag: captures in place of deaths. */
  private ctf = false;

  constructor(private isActive: () => boolean) {
    try {
      this.collapsedPref = localStorage.getItem(STORE_KEY) === 'collapsed';
    } catch {
      /* private mode */
    }
    const style = el('style');
    style.textContent = CSS;
    document.head.append(style);
    this.root.id = 'scoreboard';
    const title = el('span', 'sb-title', 'Scoreboard');
    title.append(' ', this.count);
    const key = el('span', 'sb-key', '`');
    const label = () => {
      key.textContent = key1('play.scoreboard');
      key.title = `Tap ${key1('play.scoreboard')} to show or hide the scoreboard, hold it to peek (controller: hold ${padLabelOf('play.scoreboard')})`;
    };
    label();
    onBindings(label);
    this.head.append(this.arrow, title, key);
    this.head.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.setCollapsed(!this.collapsedPref);
    });
    this.root.append(this.head, this.body);
    document.body.append(this.root);
    window.addEventListener('keydown', (e) => {
      if (!matchesKey('play.scoreboard', e) || isTyping(e)) return;
      e.preventDefault();
      if (e.repeat || !this.isActive()) return;
      this.keyDownAt = performance.now();
      this.keyBefore = this.collapsedPref;
      this.peek(true);
    });
    window.addEventListener('keyup', (e) => {
      if (!usesCode('play.scoreboard', e.code) || this.keyDownAt < 0) return;
      const tap = performance.now() - this.keyDownAt < TAP_MS;
      this.keyDownAt = -1;
      this.peeking = false;
      // a tap toggles; a hold only peeked, so the panel goes back as it was
      this.setCollapsed(tap ? !this.keyBefore : this.keyBefore);
    });
    window.addEventListener('blur', () => {
      if (this.keyDownAt >= 0) {
        this.keyDownAt = -1;
        this.peek(false);
      }
    });
    this.applyCollapsed();
  }

  get collapsed(): boolean {
    return this.collapsedPref && !this.peeking;
  }

  setCollapsed(on: boolean) {
    this.collapsedPref = on;
    try {
      localStorage.setItem(STORE_KEY, on ? 'collapsed' : 'open');
    } catch {
      /* private mode */
    }
    this.applyCollapsed();
  }

  toggle() {
    this.setCollapsed(!this.collapsedPref);
  }

  /** Show expanded while held (controller Back held, ` held); false goes back to the choice. */
  peek(on: boolean) {
    this.peeking = on;
    this.applyCollapsed();
  }

  private applyCollapsed() {
    const c = this.collapsed;
    this.root.classList.toggle('collapsed', c);
    this.arrow.textContent = c ? '▶' : '▼';
    if (!c) this.clock = REFRESH; // fresh rows at once
  }

  /** Call every frame; refreshes a few times a second (only while playing and expanded). */
  frame(dt: number) {
    if (!this.isActive()) return;
    this.clock += dt;
    if (this.clock < REFRESH) return;
    this.clock = 0;
    this.refresh();
  }

  /** Rebuild the rows if anything shown changed. */
  refresh(force = false) {
    this.stats.refreshes++;
    const s = activeSettings();
    const ctf = ctfActive(s);
    const pvp = ctf || (s.damageMode !== 'pvp-off' && s.damageMode !== 'none');
    const teams = s.teams;
    const rows = scores.roster();
    this.count.textContent = `(${rows.length})`;
    this.root.classList.toggle('no-pvp', !pvp);
    if (this.collapsed && !force) return;
    const sig = JSON.stringify([
      pvp,
      ctf,
      teams,
      s.teamColors,
      ctf ? scores.teamCaptures : 0,
      rows.map((r) => [r.key, r.name, r.team, r.color, r.ping, r.country, r.score, r.frags, r.deaths, r.captures, r.bestStreak, !!r.dead, this.faceId(r)]),
    ]);
    if (sig === this.lastSig && !force) return;
    this.lastSig = sig;
    this.ctf = ctf;
    this.build(rows, pvp, teams, s.teamColors);
  }

  /** A short id for a row's portrait (for the change check). */
  private faceId(r: Row): number {
    const url = this.faceFor(r);
    let id = this.urlIds.get(url);
    if (id === undefined) this.urlIds.set(url, (id = this.urlIds.size));
    return id;
  }

  /** The portrait of a row's look (cached per look; a new render only when the outfit changed). */
  private faceFor(r: Row): string {
    if (!r.look) return '';
    const f = this.faces.get(r.key);
    if (f && f.spec === r.look.spec && f.override === r.look.override) return f.url;
    const url = portrait(r.look.spec, r.look.override, 48);
    this.faces.set(r.key, { spec: r.look.spec, override: r.look.override, url });
    return url;
  }

  private build(rows: Row[], pvp: boolean, teams: number, teamColors: string[]) {
    this.stats.rebuilds++;
    const ctf = this.ctf;
    const rank = (a: Row, b: Row) => b.score - a.score || (ctf ? b.captures - a.captures : 0) || b.frags - a.frags || a.deaths - b.deaths || (a.local ? -1 : b.local ? 1 : 0) || a.name.localeCompare(b.name);
    const out: HTMLElement[] = [];
    const cols = el('div', 'sb-row sb-cols');
    cols.append(el('span'), el('span', '', 'Name'), el('span', 'sb-num', 'Ping'), el('span'), el('span', 'sb-num sb-pvp', 'K'), el('span', 'sb-num sb-pvp', ctf ? 'C' : 'D'), el('span', 'sb-num sb-pvp', 'Best'));
    cols.children[2].setAttribute('title', 'Round trip, ms');
    cols.children[4].setAttribute('title', 'Frags');
    cols.children[5].setAttribute('title', ctf ? 'Flag captures' : 'Deaths');
    cols.children[6].setAttribute('title', 'Best streak');
    out.push(cols);
    let shown = 0;
    const addRows = (list: Row[]) => {
      for (const r of list.sort(rank)) {
        if (shown >= MAX_ROWS) return;
        shown++;
        out.push(this.row(r, teams > 0 ? teamColors : null));
      }
    };
    if (teams > 0) {
      const groups: { team: number | null; rows: Row[]; score: number; frags: number; deaths: number }[] = [];
      for (let t = 0; t < teams; t++) groups.push({ team: t, rows: [], score: 0, frags: 0, deaths: 0 });
      const others = { team: null, rows: [] as Row[], score: 0, frags: 0, deaths: 0 };
      for (const r of rows) {
        const g = r.team !== null && r.team < teams ? groups[r.team] : others;
        g.rows.push(r);
        g.score += r.score;
        g.frags += r.frags;
        g.deaths += r.deaths;
      }
      const caps = (g: { team: number | null }) => (g.team === null ? 0 : scores.teamCaptures[g.team] ?? 0);
      const list = groups.sort((a, b) => (ctf ? caps(b) - caps(a) : 0) || b.score - a.score || (a.team ?? 9) - (b.team ?? 9));
      if (others.rows.length) list.push(others);
      for (const g of list) {
        const h = el('div', 'sb-team');
        h.dataset.team = g.team === null ? 'none' : String(g.team);
        const colour = g.team === null ? '#a0a0a0' : teamColors[g.team] ?? '#808080';
        h.style.borderLeftColor = colour;
        const name = el('span', 'sb-tname', `${g.team === null ? 'No team' : TEAM_NAMES[g.team] ?? `Team ${g.team + 1}`} (${g.rows.length})`);
        name.style.color = colour;
        h.append(name, el('span', 'sb-tscore', `Score ${g.score}`), el('span', 'sb-num sb-pvp', String(g.frags)), el('span', 'sb-num sb-pvp', String(ctf ? caps(g) : g.deaths)), el('span', 'sb-pvp'));
        if (!pvp) h.querySelectorAll('.sb-pvp').forEach((x) => x.remove());
        out.push(h);
        addRows(g.rows);
      }
    } else addRows(rows.slice());
    if (rows.length > shown) out.push(el('div', 'sb-more', `... and ${rows.length - shown} more`));
    this.body.replaceChildren(...out);
  }

  private row(r: Row, teamColors: string[] | null): HTMLElement {
    const d = el('div', 'sb-row');
    d.dataset.key = r.key;
    if (r.local) d.classList.add('local');
    if (r.dead) d.classList.add('dead');
    const face = el('img', 'sb-face');
    face.alt = '';
    face.draggable = false;
    const url = this.faceFor(r);
    if (url) face.src = url;
    const name = el('span', 'sb-name', r.name);
    name.title = r.name;
    // the team colour on a team, else the weapon colour
    const colour = r.team !== null && teamColors ? teamColors[r.team] : r.color ? rgb(r.color) : null;
    if (colour) name.style.color = colour;
    if (r.kind === 'npc') name.append(el('span', 'sb-tag', r.bot ? 'BOT' : 'NPC'));
    const ping = el('span', 'sb-num sb-ping', r.ping === null ? '-' : String(Math.round(r.ping)));
    const flag = flagUrl(r.country);
    let f: HTMLElement;
    if (flag) {
      const img = el('img', 'sb-flag');
      img.src = flag;
      img.alt = r.country!.toUpperCase();
      img.title = r.country!.toUpperCase();
      img.draggable = false;
      f = img;
    } else f = el('span');
    d.append(face, name, ping, f, el('span', 'sb-num sb-pvp', String(r.frags)), el('span', 'sb-num sb-pvp', String(this.ctf ? r.captures : r.deaths)), el('span', 'sb-num sb-pvp', String(r.bestStreak)));
    return d;
  }

  /** What is shown (tests). */
  describe() {
    const rowOf = (e: Element) => {
      const c = [...e.children] as HTMLElement[];
      const img = c[0] as HTMLImageElement;
      const flag = c[3] instanceof HTMLImageElement ? (c[3] as HTMLImageElement) : null;
      return {
        key: (e as HTMLElement).dataset.key,
        name: c[1].firstChild?.textContent ?? '',
        tag: c[1].querySelector('.sb-tag')?.textContent ?? null,
        color: c[1].style.color,
        ping: c[2].textContent,
        flag: flag ? flag.getAttribute('src') : null,
        face: img.getAttribute('src')?.slice(0, 22) ?? null,
        faceLen: img.getAttribute('src')?.length ?? 0,
        k: c[4]?.textContent ?? null,
        d: c[5]?.textContent ?? null,
        best: c[6]?.textContent ?? null,
        pvpShown: !!c[4] && getComputedStyle(c[4]).display !== 'none',
      };
    };
    const cs = getComputedStyle(this.root);
    const hr = this.head.getBoundingClientRect();
    return {
      shown: cs.display !== 'none',
      collapsed: this.collapsed,
      bodyShown: getComputedStyle(this.body).display !== 'none',
      head: { x: Math.round(hr.left), y: Math.round(hr.top), w: Math.round(hr.width), h: Math.round(hr.height) },
      count: this.count.textContent,
      noPvp: this.root.classList.contains('no-pvp'),
      ctf: this.ctf,
      columns: [...(this.body.querySelector('.sb-cols')?.children ?? [])].map((c) => c.textContent),
      rows: [...this.body.querySelectorAll('.sb-row:not(.sb-cols)')].map(rowOf),
      teams: [...this.body.querySelectorAll('.sb-team')].map((t) => ({
        team: (t as HTMLElement).dataset.team,
        name: t.children[0].textContent,
        color: (t.children[0] as HTMLElement).style.color,
        score: t.children[1].textContent,
        k: t.children[2]?.textContent ?? null,
        d: t.children[3]?.textContent ?? null,
      })),
      order: [...this.body.children].map((e) => (e.classList.contains('sb-team') ? `#${(e as HTMLElement).dataset.team}` : (e as HTMLElement).dataset.key ?? '')).filter(Boolean),
      stats: { ...this.stats },
    };
  }
}
