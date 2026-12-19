/**
 * The one place the Esc key is handled for the game as a whole.
 *
 * Handlers register with a priority; on Esc they are asked in order (highest first) and the first
 * one that returns true takes the key (it then goes no further: no other Esc handler, and the
 * page's own listeners do not see it). Today:
 *
 *   100  release the mouse captured by first person (play/camView.ts)
 *    50  close what the game menu opened over the game (Options, the player list), else the menu
 *        itself (input/index.ts)
 *    10  open the game menu, the Esc pause menu (input/index.ts), when nothing else wants the key:
 *        no other dialog or window up, nothing dragged or selected in the editor (a selection of
 *        bricks: the first Esc drops it, main.ts edit.cancel)
 *
 * So in first person the first Esc frees the mouse and the next one opens the menu.

 *
 * Browsers take an Esc pressed while the pointer is locked for themselves: they release the lock
 * and usually do not pass the key on. So "first person lost the lock without asking" counts as that
 * Esc already used up; nothing else happens until the next Esc.
 *
 * Not handled here (they are not global): the rebindable Cancel actions (Esc by default, a drag in
 * progress, play.cancel / edit.cancel), and dialogs that close themselves on Esc while they have the
 * keyboard (Options > Controls capture, message boxes).
 */
import { isTyping } from '../edit/flyCam';

type Handler = { fn: (e: KeyboardEvent) => boolean; prio: number };
const handlers: Handler[] = [];

/** Ask to be told about Esc. Return true from `fn` to take the key. Returns an unsubscribe function. */
export function onEscape(fn: (e: KeyboardEvent) => boolean, prio = 0): () => void {
  const h = { fn, prio };
  handlers.push(h);
  handlers.sort((a, b) => b.prio - a.prio);
  return () => {
    const i = handlers.indexOf(h);
    if (i >= 0) handlers.splice(i, 1);
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.code !== 'Escape' || isTyping(e)) return;
      for (const h of [...handlers])
        if (h.fn(e)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
    },
    true,
  );
}
