/**
 * Message feed in the upper-left of the game view: joins, leaves and team changes. Each line has
 * its own see-through grey backdrop and fades away after a few seconds. Names are drawn in the
 * player's weapon colour, the rest in white.
 */

export interface FeedPart {
  text: string;
  /** CSS colour; default white. */
  color?: string;
}

const LIFE_MS = 5000;
const FADE_MS = 700;
const MAX_LINES = 6;

let box: HTMLDivElement | null = null;

function ensureBox(): HTMLDivElement {
  if (box?.isConnected) return box;
  box = document.createElement('div');
  box.id = 'feed';
  document.body.append(box);
  const style = document.createElement('style');
  style.textContent = `
    #feed { position: fixed; left: 8px; top: 34px; z-index: 30; display: flex; flex-direction: column; gap: 3px; pointer-events: none; }
    body:not(.playing) #feed { display: none; }
    #feed .feed-line { align-self: flex-start; background: rgba(60, 60, 64, 0.55); color: #fff; padding: 2px 8px 3px;
      font: bold 13px 'Comic Sans MS', 'Comic Neue', cursive; text-shadow: 1px 1px 0 #000; transition: opacity ${FADE_MS}ms; }
    #feed .feed-line.gone { opacity: 0; }`;
  document.head.append(style);
  return box;
}

/** Add a line, e.g. announce([{ text: 'Octabrikkian #12', color: 'rgb(255,60,40)' }, { text: ' joined' }]). */
export function announce(parts: FeedPart[]) {
  const b = ensureBox();
  const line = document.createElement('div');
  line.className = 'feed-line';
  for (const p of parts) {
    const s = document.createElement('span');
    s.textContent = p.text;
    if (p.color) s.style.color = p.color;
    line.append(s);
  }
  b.append(line);
  while (b.children.length > MAX_LINES) b.firstElementChild?.remove();
  setTimeout(() => line.classList.add('gone'), LIFE_MS);
  setTimeout(() => line.remove(), LIFE_MS + FADE_MS);
}

/** The lines on screen now (tests). */
export function feedLines(): string[] {
  return box ? [...box.children].map((c) => c.textContent ?? '') : [];
}

const rgb = (c: readonly number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** "<name> joined" / "<name> left", the name in the player's weapon colour. */
export function announcePresence(name: string, weaponColor: readonly number[], joined: boolean) {
  announce([{ text: name, color: rgb(weaponColor) }, { text: joined ? ' joined' : ' left' }]);
}

/** "<name> joined team <Team>", the team name in its colour. */
export function announceTeam(name: string, weaponColor: readonly number[], team: string, teamColor: string) {
  announce([{ text: name, color: rgb(weaponColor) }, { text: ' joined team ' }, { text: team, color: teamColor }]);
}
