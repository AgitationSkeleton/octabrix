/**
 * Safe Chat in the game: a Chat button (and its key, Options > Controls) opens the fixed phrase
 * tree (net/safeChat.ts) as a period pop-up menu; picking a phrase shows it in a speech bubble over
 * the speaker for a few seconds. Offline (single player, the editor's play test) only your own
 * figure talks; online the phrase id goes through the room and every screen shows the bubble
 * (netplay/netGame.ts). There is no free text anywhere.
 */
import * as THREE from 'three';
import { SAFE_CHAT_TREE, type PhraseNode, phraseText } from '../net/safeChat';

/** Seconds a bubble stays up. */
const BUBBLE_TIME = 5;
/** Studs above the feet. */
const BUBBLE_HEIGHT = 6.6;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const CSS = `
  #chat-btn { position: fixed; left: 8px; bottom: 30px; z-index: 12; font: bold 12px 'Comic Sans MS', 'Comic Neue', cursive; padding: 2px 10px; }
  body:not(.playing) #chat-btn, body.editing-character #chat-btn { display: none; }
  /* touch: above the move stick, clear of the hotbar along the top */
  body.input-touch #chat-btn { left: max(18px, env(safe-area-inset-left)); bottom: 186px; min-height: 36px; padding: 4px 14px; }
  /* landscape phones: the health bar is on the left there; keep right of it */
  @media (max-height: 480px) { body.input-touch #chat-btn { left: 64px; bottom: 182px; } }
  #chat-menu { position: fixed; z-index: 44; display: flex; align-items: flex-end; gap: 2px; font: 12px 'Comic Sans MS', 'Comic Neue', cursive; }
  #chat-menu .cm-col { background: #c0c0c0; border: 2px solid; border-color: #fff #404040 #404040 #fff; padding: 2px; min-width: 150px; max-height: 60vh; overflow-y: auto; }
  #chat-menu .cm-item { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 3px 8px; font: inherit; cursor: pointer; white-space: nowrap; }
  #chat-menu .cm-item:hover, #chat-menu .cm-item.open { background: #0a246a; color: #fff; }
  #chat-menu .cm-item.menu::after { content: ' \\25B8'; float: right; }
  #chat-menu .cm-title { font-weight: bold; padding: 1px 6px 3px; border-bottom: 1px solid #808080; margin-bottom: 2px; }
`;

export interface Speaker {
  /** The feet of the figure, in the world. */
  pos: THREE.Vector3;
  /** Still in the world (left, gone)? */
  alive(): boolean;
}

/** Speech bubbles over figures (one per speaker; a new phrase replaces the old one). */
export class ChatBubbles {
  private layer = el('div', 'npc-bubbles');
  private shown = new Map<string, { div: HTMLDivElement; speaker: Speaker; until: number }>();
  private clock = 0;

  constructor(private camera: THREE.Camera) {
    document.body.append(this.layer);
  }

  say(key: string, speaker: Speaker, phraseId: string) {
    const text = phraseText(phraseId);
    if (!text) return;
    let s = this.shown.get(key);
    if (!s) {
      s = { div: el('div', 'npc-bubble'), speaker, until: 0 };
      this.layer.append(s.div);
      this.shown.set(key, s);
    }
    s.speaker = speaker;
    s.div.textContent = text;
    s.until = this.clock + BUBBLE_TIME;
  }

  clear() {
    for (const s of this.shown.values()) s.div.remove();
    this.shown.clear();
  }

  frame(dt: number) {
    this.clock += dt;
    const canvas = document.getElementById('view');
    const r = canvas?.getBoundingClientRect();
    for (const [k, s] of this.shown) {
      if (this.clock > s.until || !s.speaker.alive()) {
        s.div.remove();
        this.shown.delete(k);
        continue;
      }
      const p = new THREE.Vector3(s.speaker.pos.x, s.speaker.pos.y + BUBBLE_HEIGHT, s.speaker.pos.z).project(this.camera);
      if (p.z > 1 || !r) {
        s.div.style.display = 'none';
        continue;
      }
      s.div.style.display = '';
      s.div.style.left = `${r.left + ((p.x + 1) / 2) * r.width}px`;
      s.div.style.top = `${r.top + ((1 - p.y) / 2) * r.height}px`;
    }
  }

  /** Test hook: the texts on screen now. */
  texts(): string[] {
    return [...this.shown.values()].map((s) => s.div.textContent ?? '');
  }
}

/** The Chat button and its phrase menu. `onSay` gets the chosen phrase id. */
export class SafeChatMenu {
  readonly button = el('button', '', 'Chat');
  private root: HTMLDivElement | null = null;

  constructor(private onSay: (id: string) => void) {
    const style = el('style');
    style.textContent = CSS;
    document.head.append(style);
    this.button.id = 'chat-btn';
    this.button.title = 'Safe Chat: pick something to say';
    this.button.addEventListener('mousedown', (e) => e.stopPropagation());
    this.button.addEventListener('click', () => this.toggle());
    document.body.append(this.button);
    window.addEventListener(
      'mousedown',
      (e) => {
        if (this.root && !this.root.contains(e.target as Node) && e.target !== this.button) this.close();
      },
      true,
    );
  }

  get isOpen() {
    return !!this.root;
  }

  toggle() {
    if (this.root) this.close();
    else this.open();
  }

  open() {
    this.close();
    const r = this.button.getBoundingClientRect();
    const m = el('div');
    m.id = 'chat-menu';
    m.style.left = `${r.left}px`;
    m.style.bottom = `${Math.max(4, window.innerHeight - r.top + 4)}px`;
    if (!r.width) {
      // the button is hidden (touch screens open the menu from the top row): top middle
      m.style.left = '50%';
      m.style.transform = 'translateX(-50%)';
      m.style.bottom = '';
      m.style.top = '52px';
      m.style.alignItems = 'flex-start';
    } else if (r.top < 200) {
      // the button is near the top (touch layout): open downward
      m.style.bottom = '';
      m.style.top = `${r.bottom + 4}px`;
      m.style.alignItems = 'flex-start';
    }
    m.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.append(m);
    this.root = m;
    this.column(SAFE_CHAT_TREE, 0, 'Say...');
  }

  close() {
    this.root?.remove();
    this.root = null;
  }

  /** A column of the menu at `depth` (deeper columns are dropped first). */
  private column(nodes: PhraseNode[], depth: number, title?: string) {
    const m = this.root;
    if (!m) return;
    while (m.children.length > depth) m.lastElementChild!.remove();
    const col = el('div', 'cm-col');
    if (title) col.append(el('div', 'cm-title', title));
    for (const n of nodes) {
      const b = el('button', `cm-item${n.children ? ' menu' : ''}`, n.text);
      b.dataset.phrase = n.id;
      b.addEventListener('click', () => {
        if (n.children) {
          col.querySelectorAll('.cm-item.open').forEach((x) => x.classList.remove('open'));
          b.classList.add('open');
          this.column(n.children, depth + 1, n.say ? undefined : n.text);
          // a menu that can be said itself: its question tops the next column
          if (n.say) {
            const next = m.children[depth + 1] as HTMLDivElement;
            const ask = el('button', 'cm-item', n.say);
            ask.dataset.phrase = n.id;
            ask.style.fontWeight = 'bold';
            ask.addEventListener('click', () => this.pick(n.id));
            next.prepend(ask);
          }
        } else this.pick(n.id);
      });
      col.append(b);
    }
    m.append(col);
  }

  private pick(id: string) {
    this.close();
    this.onSay(id);
  }
}
