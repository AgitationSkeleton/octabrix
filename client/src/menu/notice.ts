/**
 * The one-time notice, shown before the first hosting or upload while the server asks for it
 * (GET /config notice); Cancel aborts that host/upload. Acceptance is remembered.
 */
import type { OnlineAdapter } from './onlineAdapter';
import { el, iconButton, panel } from './ui';

export const NOTICE_ACCEPTED_KEY = 'octabrix.notice.accepted.v1';
export const NOTICE_TEXT = 'Inappropriate behavior or content subject to moderation. For this purpose, connection info may be logged. Continue?';

/** The notice box itself: resolves true for "I Understand", false for Cancel (or the x). */
export function noticeBox(): Promise<boolean> {
  return new Promise((resolve) => {
    const shade = el('div', 'm-shade');
    const done = (v: boolean) => {
      shade.remove();
      resolve(v);
    };
    const { root, body, foot } = panel('Notice', () => done(false), 'm-modal');
    root.dataset.dialog = 'notice';
    body.append(el('p', '', NOTICE_TEXT));
    const ok = iconButton('accept', 'I Understand', () => done(true));
    ok.dataset.action = 'notice-ok';
    const cancel = iconButton('cross', 'Cancel', () => done(false));
    cancel.dataset.action = 'notice-cancel';
    foot.append(ok, cancel);
    shade.append(root);
    document.body.append(shade);
    ok.focus();
  });
}

function accepted(): boolean {
  try {
    return localStorage.getItem(NOTICE_ACCEPTED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Before hosting or uploading: true to go ahead. Shows the notice only if the server reports it on
 * and the player has not accepted it before.
 */
export async function noticeOk(adapter: OnlineAdapter): Promise<boolean> {
  if (accepted()) return true;
  let on = false;
  try {
    on = await adapter.notice();
  } catch {
    on = false; // (no answer: the host/upload itself will report the problem)
  }
  if (!on) return true;
  const ok = await noticeBox();
  if (ok) {
    try {
      localStorage.setItem(NOTICE_ACCEPTED_KEY, '1');
    } catch {
      /* private mode: asked again next time */
    }
  }
  return ok;
}
