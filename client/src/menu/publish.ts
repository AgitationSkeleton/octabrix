/**
 * Publish a level to the server's shared list, from anywhere: Build a Level's list of saved levels,
 * and the editor's File > Publish (including a world built together online). The same checks as
 * Browse Levels' Upload: a chosen player name, the notice once, a name and a short description.
 */
import { onlineAdapter } from './onlineAdapter';
import { LEVEL_NAME_MAX } from './autosaves';
import { cleanName, cleanTyping, hasChosenName } from './names';
import { noticeOk } from './notice';
import { button, el, message, panel, row, textInput } from './ui';
import { connectServer } from './entry';

export interface PublishSource {
  name: string;
  /** The level file (made when Publish is pressed, so it is the level as it is then). */
  data: () => Promise<Uint8Array | null> | Uint8Array | null;
  thumb: string | null;
  author: () => Promise<string> | string;
}

/** A modal window over everything (menus and the game): name, description, Publish. */
export function publishWindow(src: PublishSource): Promise<boolean> {
  return new Promise((resolve) => {
    const shade = el('div', 'm-shade');
    shade.id = 'publish-overlay';
    const close = (done: boolean) => {
      shade.remove();
      resolve(done);
    };
    const { root, body, foot } = panel('Publish a Level', () => close(false), 'm-modal m-publish');
    root.dataset.screen = 'publish';
    const name = textInput(src.name, LEVEL_NAME_MAX, (v) => cleanTyping(v, LEVEL_NAME_MAX), 'Level name');
    name.dataset.field = 'level-name';
    const desc = el('textarea');
    desc.maxLength = 200;
    desc.rows = 3;
    desc.placeholder = 'A line or two about the level';
    body.append(
      el('p', 'm-note', 'Share this level with everyone: it appears in Browse Levels, where anyone can play it or host it online.'),
      row('Name', name),
      row('About', desc),
    );
    const go = button('Publish', async () => {
      const n = cleanName(name.value, LEVEL_NAME_MAX);
      if (!n) return message('Publish', 'Give the level a name (letters, digits and spaces).');
      if (!hasChosenName()) return message('Publish', 'Pick a player name first: set one in Character Setup.');
      go.disabled = true;
      try {
        let adapter = onlineAdapter();
        if (adapter.kind === 'mock') {
          await connectServer();
          adapter = onlineAdapter();
        }
        if (adapter.kind === 'mock') throw new Error('Could not connect to the server. Try again later.');
        if (!(await noticeOk(adapter))) {
          go.disabled = false;
          return;
        }
        const data = await src.data();
        if (!data) throw new Error('There is no level to publish.');
        const r = await adapter.uploadLevel({ name: n, description: desc.value.replace(/[^\x20-\x7e]/g, '').slice(0, 200), author: await src.author(), data, thumb: src.thumb });
        close(true);
        void message('Published', r.status === 'pending' ? `"${r.name}" was uploaded. It will appear in Browse Levels soon.` : `"${r.name}" is now shared in Browse Levels.`);
      } catch (e) {
        go.disabled = false;
        void message('Publish failed', String((e as Error).message ?? e));
      }
    }, 'm-primary');
    go.dataset.action = 'publish-go';
    foot.append(button('Cancel', () => close(false)), go);
    shade.append(root);
    document.body.append(shade);
    name.focus();
  });
}
