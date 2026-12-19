/**
 * The gamepad bindings as the help screen shows them, built from the current bindings
 * (input/actions.ts, Options > Controls) of the pad layout in use. With the defaults this is the
 * same list the help always showed.
 */
import { PAD_GLYPHS, keysLabel, padOf } from './actions';

export interface Binding {
  /** Glyph names of the controls (see glyphs.ts). */
  parts: string[];
  action: string;
  /** Shorter text for the diagram's callouts. */
  short?: string;
  /** Parts are pressed together. */
  combo?: boolean;
}

const glyphsOf = (...ids: string[]) => ids.flatMap((id) => padOf(id)).filter((b, i, l) => l.indexOf(b) === i).map((b) => PAD_GLYPHS[b] ?? `B${b}`);

/** One help row from the actions' buttons; left out when none of them has a button. */
function row(ids: string[], action: string, short: string, combo = false): Binding[] {
  const parts = glyphsOf(...ids);
  return parts.length ? [{ parts, action, short, combo }] : [];
}

/** Play / Edit and the scoreboard: one row while they share a button (tap / hold), else two. */
function toggleAndScores(): Binding[] {
  const tog = padOf('play.toggle');
  const sb = padOf('play.scoreboard');
  const both = tog.filter((b) => sb.includes(b));
  const out: Binding[] = [];
  if (both.length) out.push({ parts: both.map((b) => PAD_GLYPHS[b]), action: 'Tap: Play / Edit. Hold: show the scoreboard', short: 'Play / Edit, hold: scores' });
  const t = tog.filter((b) => !both.includes(b));
  const s = sb.filter((b) => !both.includes(b));
  if (t.length) out.push({ parts: t.map((b) => PAD_GLYPHS[b]), action: 'Play / Edit', short: 'Play / Edit' });
  if (s.length) out.push({ parts: s.map((b) => PAD_GLYPHS[b]), action: 'Scoreboard: tap to show or hide, hold to peek', short: 'Scores' });
  return out;
}

/** Hotbar slots with a button of their own. */
function slots(prefix: string, n: number, label: (k: number) => string): Binding[] {
  const out: Binding[] = [];
  for (let k = 1; k <= n; k++) out.push(...row([`${prefix}${k}`], label(k), label(k)));
  return out;
}

export function playBindings(): Binding[] {
  return [
    { parts: ['L'], action: 'Move (push a little to walk)', short: 'Move' },
    { parts: ['R'], action: 'Camera', short: 'Camera' },
    ...row(['play.forward', 'play.back', 'play.left', 'play.right'], 'Move (buttons)', 'Move'),
    ...row(['play.jump'], 'Jump (hold with a saber to jump higher)', 'Jump'),
    ...row(['play.attack'], 'Attack, or use the building tool in hand', 'Attack / use'),
    ...row(['play.alt'], 'Alt attack (kicks, kata)', 'Alt attack'),
    ...row(['play.duck'], 'Spin attack (saber: hold with forward + attack)', 'Spin'),
    ...row(['play.prev', 'play.next'], 'Previous / next hotbar slot', 'Hotbar'),
    ...row(['play.swap'], 'Swap building tools / weapons', 'Swap bar'),
    ...row(['play.view'], 'First / third person', 'First person'),
    ...row(['play.shoulder'], 'Over-the-shoulder view (tap)', 'Shoulder view'),
    ...row(['play.chat'], 'Safe Chat: pick something to say', 'Chat'),
    ...row(['play.zoomIn', 'play.zoomOut'], 'Zoom in / out (all the way in: first person)', 'Zoom'),
    ...row(['play.turnLeft', 'play.turnRight'], 'Turn the camera left / right', 'Turn camera'),
    ...row(['play.turn'], "Turn the brick in hand, or change the tool's option", 'Turn / option'),
    ...row(['play.turnBack'], 'Turn the other way', 'Turn back'),
    ...row(['play.tip', 'play.tipBack'], 'Tip the brick in hand onto its side (either way)', 'Tip'),
    ...row(['play.flip'], 'Flip the brick in hand upside down', 'Flip'),
    ...row(['play.cancel'], 'Cancel a drag', 'Cancel'),
    ...row(['play.walk'], 'Walk (hold)', 'Walk'),
    ...row(['play.stance'], 'Saber stance, or the second blade (the turn button too, with a saber in hand)', 'Stance'),
    ...slots('play.slot', 10, (k) => `Hotbar slot ${k}`),
    ...toggleAndScores(),
    { parts: ['Start'], action: 'Game menu (pauses)', short: 'Menu' },
  ];
}

export function editBindings(): Binding[] {
  return [
    { parts: ['L'], action: 'Fly', short: 'Fly' },
    { parts: ['R'], action: 'Look', short: 'Look' },
    ...row(['edit.forward', 'edit.back', 'edit.left', 'edit.right'], 'Fly (buttons)', 'Fly'),
    ...row(['edit.up', 'edit.down'], 'Fly up / down', 'Up / down'),
    ...row(['edit.turnLeft', 'edit.turnRight'], 'Turn the camera left / right', 'Turn camera'),
    ...row(['edit.use'], 'Use the tool at the cursor (hold to drag with Mover and Stretcher)', 'Use tool'),
    ...row(['edit.fast'], 'Fly faster (hold)', 'Faster'),
    ...(glyphsOf('edit.shiftUse').length && glyphsOf('edit.use').length
      ? [{ parts: [...glyphsOf('edit.shiftUse'), ...glyphsOf('edit.use')], combo: true, action: 'Shift + click (Copier: connected group, Painter: pick up colour)', short: 'Shift' }]
      : []),
    ...row(['edit.prevTool', 'edit.nextTool'], 'Previous / next tool', 'Tool'),
    ...slots('edit.tool', 10, (k) => `Tool ${k}`),
    ...row(['edit.rotate'], "Turn the brick, or change the tool's option", 'Turn / option'),
    ...row(['edit.rotateBack'], 'Turn the other way', 'Turn back'),
    ...row(['edit.tip', 'edit.tipBack'], 'Tip the brick onto its side (either way)', 'Tip'),
    ...row(['edit.flip'], 'Flip the brick upside down', 'Flip'),
    ...row(['edit.cancel'], 'Cancel a drag, or drop the selection', 'Cancel'),
    ...row(['edit.undo', 'edit.redo'], 'Undo / redo', 'Undo / redo'),
    ...row(['edit.toggle'], 'Play / Edit', 'Play / Edit'),
    { parts: ['Start'], action: 'Game menu', short: 'Menu' },
  ];
}

export function menuBindings(): Binding[] {
  return [
    { parts: ['DPad', 'L'], action: 'Move between buttons', short: 'Move' },
    ...row(['menu.accept'], 'Press the button', 'Press'),
    ...row(['menu.back'], 'Back / cancel / close', 'Back'),
    { parts: ['Left', 'Right'], action: 'Change a slider or a list', short: 'Change value' },
    { parts: ['Start'], action: 'Close the game menu / controls (title: open the controls)', short: 'Menu' },
  ];
}

/** Keyboard and mouse summary rows for the help window: [keys, what they do] (plain text). */
export function keyboardRows(): [string, string][] {
  const k = (id: string) => keysLabel(id, true);
  const four = (p: string) => ['forward', 'left', 'back', 'right'].map((d) => keysLabel(`${p}.${d}`).split(' / ')[0]).join(' ');
  const slotKeys = Array.from({ length: 10 }, (_, i) => keysLabel(`play.slot${i + 1}`).split(' / ')[0]);
  const slotText = slotKeys.every((x, i) => x === String((i + 1) % 10)) ? '1 - 9, 0' : slotKeys.join(' ');
  const playMove = four('play');
  const flyMove = four('edit');
  return [
    ...(playMove === flyMove
      ? ([[playMove, `move (play) or fly (editor); ${k('edit.up')} up, ${k('edit.down')} down in the editor`]] as [string, string][])
      : ([
          [playMove, 'move (play)'],
          [flyMove, `fly (editor); ${k('edit.up')} up, ${k('edit.down')} down`],
        ] as [string, string][])),
    ['Right mouse (hold)', 'look around'],
    ...(k('play.turnLeft') === k('edit.turnLeft') && k('play.turnRight') === k('edit.turnRight')
      ? ([[`${k('play.turnLeft')} / ${k('play.turnRight')}`, 'turn the camera left / right']] as [string, string][])
      : ([
          [`${k('play.turnLeft')} / ${k('play.turnRight')}`, 'turn the camera left / right (play)'],
          [`${k('edit.turnLeft')} / ${k('edit.turnRight')}`, 'turn the camera left / right (editor)'],
        ] as [string, string][])),
    [`Wheel, ${k('play.zoomIn')} / ${k('play.zoomOut')}`, 'zoom: in play all the way in is first person (the mouse is captured; Esc lets it go); in the editor toward the cursor (Shift + wheel: flying speed)'],
    [k('play.shoulder'), 'over-the-shoulder view (tap)'],
    [k('play.chat'), 'Safe Chat (or the Chat button)'],
    [k('play.view'), 'first / third person'],
    [k('play.attack'), 'attack, or use the tool'],
    [`${k('play.jump')} / ${k('play.walk')}`, 'jump / walk'],
    [`${k('play.alt')} / ${k('play.duck')}`, 'alt attack / spin attack (saber; spin: hold with forward + attack)'],
    [k('play.stance'), `saber stance, or the second blade (${k('play.turn')} too, with a saber in hand)`],
    [slotText, 'hotbar slots / tools'],
    [k('play.swap'), 'building tools / weapons'],
    [`${k('edit.rotate')} / ${k('edit.rotateBack')}`, "turn the brick, or change the tool's option"],
    [`${k('edit.tip')} / ${k('edit.tipBack')}, ${k('edit.flip')}`, 'tip the brick in hand onto its side, flip it upside down'],
    [`${k('edit.undo')} / ${k('edit.redo')}`, 'undo / redo'],
    [k('play.toggle'), 'play / edit'],
    [k('play.scoreboard'), 'scoreboard: tap to show or hide, hold to peek'],
    [k('edit.cancel'), 'cancel a drag, or drop the selection'],
  ];
}
