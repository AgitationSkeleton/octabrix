/**
 * Game settings dialog (period grey property sheet with tabs), used for both the level's own
 * settings (Edit > Level Settings) and the host's settings (Play > Host Settings, and the host
 * lobby form). Replaces the item-only rules dialog; its allow-list grid lives on the Items tab.
 *
 * Host mode has a one-click toggle at the top, "Use level's settings / Use my settings". While the
 * level's settings are used, its values are shown greyed out, except privacy, max players and bots,
 * which always come from the host (net/settings.ts HOST_ONLY_KEYS).
 *
 * Every control carries data-key (the settings field) so the headless tests can drive it.
 */
import { AUTHOR_ONLY_TOOLS, TOOL_ORDER } from '../edit/tools';
import { weaponItems, itemId } from '../play/hotbar';
import {
  DEFAULT_GRAVITY,
  DEFAULT_SETTINGS,
  GameSettings,
  HOST_ONLY_KEYS,
  MAX_PLAYERS_LIMIT,
  RoomSettingsPayload,
  SettingsSource,
  effectiveSettings,
  validateSettings,
} from '../net/settings';
import { DAMAGE_LABELS, GAME_TYPE_LABELS, LEGACY_DAMAGE, LEGACY_GAME_TYPES, NAMEPLATE_LABELS, PRIVACY_LABELS, TEAM_LABELS, applyGameType, skyOptions } from '../play/gameTypes';
import { CLEAR_SKIES, ClearSky, PRESET_HOURS, hourLabel, nearestClearSky } from '../render/timeOfDay';
import { TEAM_NAMES } from '../play/teams';

const PLAYER_TOOLS = TOOL_ORDER.filter((t) => !AUTHOR_ONLY_TOOLS.includes(t.id));

export interface SettingsDialogOptions {
  title: string;
  mode: 'level' | 'host';
  /** The level's settings (edited in level mode, shown in host mode). */
  level: GameSettings;
  /** Host mode: the host's settings and source. */
  host?: RoomSettingsPayload;
  note?: string;
  onSave(r: { settings: GameSettings; source: SettingsSource }): void;
  /** Build the panel inside this element instead of a popup (no title bar, no OK/Cancel). */
  inline?: HTMLElement;
  /** Inline panels: called after every change with the current result. */
  onChange?(r: { settings: GameSettings; source: SettingsSource }): void;
}

type Tab = 'general' | 'items' | 'combat' | 'teams' | 'players';
const TABS: [Tab, string][] = [
  ['general', 'General'],
  ['items', 'Items'],
  ['combat', 'Combat'],
  ['teams', 'Teams'],
  ['players', 'Players'],
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function openSettingsDialog(o: SettingsDialogOptions): HTMLDivElement {
  if (o.inline) o.inline.replaceChildren();
  else document.querySelector('.settings-dialog:not(.inline)')?.remove();
  const hostMode = o.mode === 'host';
  const level = validateSettings(o.level);
  const host = validateSettings(o.host?.settings ?? o.level);
  let source: SettingsSource = o.host?.source ?? 'level';
  let tab: Tab = 'general';

  const d = el('div', o.inline ? 'settings-dialog inline' : 'dialog settings-dialog');
  d.dataset.mode = o.mode;
  const body = el('div', 'dialog-body');
  if (o.inline) d.append(body);
  else {
    const title = el('div', 'dialog-title', o.title);
    const x = el('button', 'small', 'x');
    x.addEventListener('click', () => d.remove());
    title.append(x);
    d.append(title, body);
  }

  /** What the fields show. */
  const view = (): GameSettings => (!hostMode ? level : source === 'host' ? host : effectiveSettings('level', host, level));
  /** Where an edit of `key` goes. */
  const target = (): GameSettings => (hostMode ? host : level);
  const editable = (key: string) => !hostMode || source === 'host' || (HOST_ONLY_KEYS as readonly string[]).includes(key);

  // ---- control helpers -------------------------------------------------------------------
  const row = (label: string, ...controls: HTMLElement[]) => {
    const r = el('div', 'prop-row');
    r.append(el('label', '', label), ...controls);
    return r;
  };
  const hint = (text: string) => el('div', 'prop-hint', text);
  /** A drop-down list; an option's third field puts it in an option group of that label. */
  function select<T extends string | number>(key: string, options: [T, string, string?][], value: T, onChange: (v: T) => void) {
    const s = el('select');
    s.dataset.key = key;
    let group: HTMLOptGroupElement | null = null;
    for (const [v, label, g] of options) {
      const op = el('option', '', label);
      op.value = String(v);
      if (g && group?.label !== g) {
        group = el('optgroup');
        group.label = g;
        s.append(group);
      } else if (!g) group = null;
      (group ?? s).append(op);
    }
    s.value = String(value);
    s.disabled = !editable(key.split('.')[0]);
    s.addEventListener('change', () => {
      const v = options.find(([ov]) => String(ov) === s.value)![0];
      onChange(v);
      draw();
    });
    return s;
  }
  function check(key: string, label: string, value: boolean, onChange: (v: boolean) => void, disabled = false) {
    const lab = el('label', 'check-row');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.dataset.key = key;
    cb.checked = value;
    cb.disabled = disabled || !editable(key.split('.')[0]);
    cb.addEventListener('change', () => {
      onChange(cb.checked);
      draw();
    });
    lab.append(cb, document.createTextNode(' ' + label));
    return lab;
  }
  function number(key: string, value: number, min: number, max: number, step: number, onChange: (v: number) => void, disabled = false) {
    const n = el('input');
    n.type = 'number';
    n.dataset.key = key;
    n.min = String(min);
    n.max = String(max);
    n.step = String(step);
    n.value = String(value);
    n.disabled = disabled || !editable(key.split('.')[0]);
    n.addEventListener('change', () => {
      const v = Number(n.value);
      if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
      draw();
    });
    return n;
  }

  // ---- tabs --------------------------------------------------------------------------------
  function general(page: HTMLElement, v: GameSettings) {
    const types: [string, string][] = [...GAME_TYPE_LABELS, ...LEGACY_GAME_TYPES.filter(([t]) => t === v.gameType)];
    page.append(
      row('Game type', select('gameType', types, v.gameType, (t) => Object.assign(target(), applyGameType(target(), t as GameSettings['gameType'])))),
      hint('Picking a game type sets the items, damage and other settings to suit it.'),
      row('Sky', select('sky', skyOptions(v.sky), v.sky, (s) => {
        const t = target();
        t.sky = s;
        if (CLEAR_SKIES.includes(s)) t.timeOfDay.hour = PRESET_HOURS[s as ClearSky];
      })),
      row('Time of day', select('timeOfDay.mode', [['static', 'Static'], ['cycle', 'Cycling']], v.timeOfDay.mode, (m) => (target().timeOfDay.mode = m))),
    );
    const hr = el('input');
    hr.type = 'range';
    hr.min = '0';
    hr.max = '24';
    hr.step = '0.25';
    hr.value = String(v.timeOfDay.hour);
    hr.dataset.key = 'timeOfDay.hour';
    hr.disabled = !editable('timeOfDay');
    const hl = el('span', 'unit', hourLabel(v.timeOfDay.hour));
    hr.addEventListener('input', () => (hl.textContent = hourLabel(Number(hr.value))));
    hr.addEventListener('change', () => {
      const t = target();
      t.timeOfDay.hour = Number(hr.value);
      if (CLEAR_SKIES.includes(t.sky)) t.sky = nearestClearSky(t.timeOfDay.hour);
      draw();
    });
    page.append(row(v.timeOfDay.mode === 'cycle' ? 'Starting at' : 'Time', hr, hl));
    page.append(
      row('Day length', number('timeOfDay.minutesPerDay', v.timeOfDay.minutesPerDay, 1, 120, 1, (n) => (target().timeOfDay.minutesPerDay = n), v.timeOfDay.mode !== 'cycle'), el('span', 'unit', 'minutes')),
    );
    const normal = el('button', 'small-pick', 'Normal');
    normal.disabled = !editable('gravity');
    normal.addEventListener('click', () => {
      target().gravity = DEFAULT_GRAVITY;
      draw();
    });
    page.append(
      row('Gravity', number('gravity', v.gravity, 5, 1000, 0.1, (n) => (target().gravity = n)), normal),
      hint(`Normal is ${DEFAULT_GRAVITY} studs/s². Lower floats, higher pins you down.`),
    );
  }

  function items(page: HTMLElement, v: GameSettings) {
    const allIds = [...PLAYER_TOOLS.map((t) => t.id as string), ...weaponItems().map((w) => itemId(w.slot))];
    const mode = v.allowedItems === null ? 'all' : v.allowedItems.length === 0 ? 'none' : 'specific';
    const ed = editable('allowedItems');
    const radios = el('div', 'radio-row');
    for (const [m, label] of [
      ['all', 'All'],
      ['specific', 'Specific'],
      ['none', 'None'],
    ] as const) {
      const lab = el('label');
      const r = el('input');
      r.type = 'radio';
      r.name = 'items-mode';
      r.value = m;
      r.dataset.key = 'itemsMode';
      r.checked = mode === m;
      r.disabled = !ed;
      r.addEventListener('change', () => {
        const t = target();
        if (m === 'all') t.allowedItems = null;
        else if (m === 'none') t.allowedItems = [];
        else t.allowedItems = t.allowedItems && t.allowedItems.length ? t.allowedItems : allIds.slice();
        draw();
      });
      lab.append(r, document.createTextNode(' ' + label));
      radios.append(lab);
    }
    page.append(row('Allowed items', radios));
    page.append(hint(mode === 'none' ? 'No tools or weapons: the hotbar is hidden.' : 'Building tools and weapons players get on the hotbar.'));
    const allowed = new Set(v.allowedItems ?? allIds);
    const specific = mode === 'specific' && ed;
    const group = (name: string, list: { id: string; label: string }[]) => {
      const fs = el('fieldset');
      fs.append(el('legend', '', name));
      const r = el('div', 'row');
      const set = (on: boolean) => {
        const t = target();
        const cur = new Set(t.allowedItems ?? allIds);
        for (const i of list) {
          if (on) cur.add(i.id);
          else cur.delete(i.id);
        }
        t.allowedItems = allIds.filter((id) => cur.has(id));
        if (t.allowedItems.length === 0) t.allowedItems = [];
        draw();
      };
      const all = el('button', 'small-pick', 'All');
      const none = el('button', 'small-pick', 'None');
      all.disabled = none.disabled = !specific;
      all.addEventListener('click', () => set(true));
      none.addEventListener('click', () => set(false));
      r.append(all, none);
      fs.append(r);
      const grid = el('div', 'rules-grid');
      for (const i of list) {
        const lab = el('label', 'check-row');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.dataset.item = i.id;
        cb.checked = allowed.has(i.id);
        cb.disabled = !specific;
        cb.addEventListener('change', () => {
          const t = target();
          const cur = new Set(t.allowedItems ?? allIds);
          if (cb.checked) cur.add(i.id);
          else cur.delete(i.id);
          t.allowedItems = allIds.filter((id) => cur.has(id));
          draw();
        });
        lab.append(cb, document.createTextNode(' ' + i.label));
        grid.append(lab);
      }
      fs.append(grid);
      if (!specific) fs.classList.add('dim');
      return fs;
    };
    page.append(
      group('Building tools', PLAYER_TOOLS.map((t) => ({ id: t.id, label: t.label }))),
      group('Weapons', weaponItems().map((w) => ({ id: itemId(w.slot), label: w.label }))),
    );
  }

  function combat(page: HTMLElement, v: GameSettings) {
    const dmg: [string, string][] = [...DAMAGE_LABELS, ...LEGACY_DAMAGE.filter(([m]) => m === v.damageMode)];
    page.append(
      row('Damage', select('damageMode', dmg, v.damageMode, (m) => (target().damageMode = m as GameSettings['damageMode']))),
      hint('PvP off: players cannot hurt each other (lava and NPCs still can). Invincible: nothing hurts.'),
      check('saberAcrobatics', 'Saber acrobatics (force jump and flips with a saber)', v.saberAcrobatics, (b) => (target().saberAcrobatics = b)),
      check('spawnProtection', 'Spawn protection', v.spawnProtection > 0, (b) => (target().spawnProtection = b ? DEFAULT_SETTINGS.spawnProtection : 0)),
      row('Protection time', number('spawnProtection.seconds', v.spawnProtection, 0.5, 10, 0.5, (n) => (target().spawnProtection = n), v.spawnProtection <= 0), el('span', 'unit', 'seconds')),
      check('brickRegen', 'Blasted bricks regenerate', v.brickRegen > 0, (b) => (target().brickRegen = b ? DEFAULT_SETTINGS.brickRegen : 0)),
      row('Regenerate after', number('brickRegen.seconds', v.brickRegen, 1, 120, 1, (n) => (target().brickRegen = n), v.brickRegen <= 0), el('span', 'unit', 'seconds')),
      check('healthRegen', 'Health regenerates over time', v.healthRegen > 0, (b) => (target().healthRegen = b ? DEFAULT_SETTINGS.healthRegen : 0)),
      row('Healing rate', number('healthRegen.rate', v.healthRegen, 0.5, 20, 0.5, (n) => (target().healthRegen = n), v.healthRegen <= 0), el('span', 'unit', 'health per second')),
    );
  }

  function teams(page: HTMLElement, v: GameSettings) {
    page.append(
      row('Teams', select('teams', TEAM_LABELS, v.teams, (n) => (target().teams = n as GameSettings['teams']))),
      check('friendlyFire', 'Friendly fire (teammates can hurt each other)', v.friendlyFire, (b) => (target().friendlyFire = b), v.teams === 0),
      check('autoTeams', 'Assign teams automatically (off: players pick a team)', v.autoTeams, (b) => (target().autoTeams = b), v.teams === 0),
    );
    const sw = el('div', 'team-swatches');
    for (let i = 0; i < v.teams; i++) {
      const s = el('span', 'team-swatch', TEAM_NAMES[i]);
      s.style.background = v.teamColors[i];
      sw.append(s);
    }
    if (v.teams) page.append(row('Colours', sw), hint('Team players wear their team colour on the torso, black arms and legs, and spawn on their team\'s spawn points.'));
    // Capture the Flag: a variant of the team game
    const ctf = v.ctf.enabled && v.teams >= 2;
    page.append(
      row('Team game', select('ctf.enabled', [[0, 'Team Deathmatch'], [1, 'Capture the Flag']], ctf ? 1 : 0, (n) => {
        const t = target();
        t.ctf.enabled = n === 1;
        if (n === 1 && t.teams < 2) t.teams = 2;
      })),
    );
    if (ctf) {
      page.append(
        row('Capture limit', number('ctf.captureLimit', v.ctf.captureLimit, 1, 20, 1, (n) => (target().ctf.captureLimit = n)), el('span', 'unit', 'captures win')),
        row('Time limit', number('ctf.timeLimit', v.ctf.timeLimit, 0, 60, 1, (n) => (target().ctf.timeLimit = n)), el('span', 'unit', 'minutes (0 = none)')),
        row('Flag returns', number('ctf.returnTime', v.ctf.returnTime, 5, 120, 1, (n) => (target().ctf.returnTime = n)), el('span', 'unit', 'seconds after a drop')),
        check('ctf.ownFlagHome', 'Own flag must be home to capture', v.ctf.ownFlagHome, (b) => (target().ctf.ownFlagHome = b)),
        hint('Carry an enemy flag to your own flag stand. Levels without flag stands or team spawns get them placed automatically when play starts (Edit > Apply Team Setup to Level keeps them).'),
      );
    } else if (v.teams) page.append(hint('Levels whose spawns have no teams get them split between the teams automatically when play starts.'));
  }

  function players(page: HTMLElement, v: GameSettings) {
    page.append(
      row('Max players', number('maxPlayers', v.maxPlayers, 2, MAX_PLAYERS_LIMIT, 1, (n) => {
        const t = target();
        t.maxPlayers = n;
        t.bots.quota = Math.min(t.bots.quota, n);
      })),
      row('Privacy', select('privacy', PRIVACY_LABELS, v.privacy, (p) => (target().privacy = p))),
      check('bots.enabled', 'Fill the room with bots', v.bots.enabled, (b) => (target().bots.enabled = b)),
      row('Bot quota', number('bots.quota', v.bots.quota, 0, v.maxPlayers, 1, (n) => (target().bots.quota = n), !v.bots.enabled), el('span', 'unit', 'players in all')),
      row('Nameplates', select('nameplates', NAMEPLATE_LABELS, v.nameplates, (n) => (target().nameplates = n))),
    );
    page.append(hint(hostMode ? 'Privacy, max players and bots are always yours as the host.' : 'Privacy, max players and bots are suggestions: the host decides them.'));
  }

  // ---- layout ------------------------------------------------------------------------------
  function draw() {
    body.replaceChildren();
    if (o.note) body.append(el('p', 'note', o.note));
    if (hostMode) {
      const t = el('div', 'source-toggle');
      for (const [s, label] of [
        ['level', "Use level's settings"],
        ['host', 'Use my settings'],
      ] as const) {
        const b = el('button', source === s ? 'active' : '', label);
        b.dataset.source = s;
        b.addEventListener('click', () => {
          source = s;
          draw();
        });
        t.append(b);
      }
      if (source === 'host') {
        const copy = el('button', 'small-pick', "Copy the level's");
        copy.dataset.action = 'copy-level';
        copy.title = "Start from the level's settings (keeps your privacy, players and bots)";
        copy.addEventListener('click', () => {
          const keep = { privacy: host.privacy, maxPlayers: host.maxPlayers, bots: { ...host.bots } };
          Object.assign(host, structuredClone(level), keep);
          draw();
        });
        t.append(copy);
      }
      body.append(t);
    }
    const tabs = el('div', 'tabs');
    for (const [id, label] of TABS) {
      const b = el('button', 'tab' + (tab === id ? ' active' : ''), label);
      b.dataset.tab = id;
      b.addEventListener('click', () => {
        tab = id;
        draw();
      });
      tabs.append(b);
    }
    const page = el('div', 'tab-page');
    page.dataset.tab = tab;
    const v = view();
    ({ general, items, combat, teams, players })[tab](page, v);
    if (hostMode && source === 'level') page.classList.add('following-level');
    const foot = el('div', 'buttons');
    const ok = el('button', '', 'OK');
    ok.dataset.action = 'ok';
    ok.addEventListener('click', () => {
      o.onSave({ settings: validateSettings(target()), source });
      d.remove();
    });
    const cancel = el('button', '', 'Cancel');
    cancel.dataset.action = 'cancel';
    cancel.addEventListener('click', () => d.remove());
    foot.append(ok, cancel);
    body.append(tabs, page);
    if (o.inline) o.onChange?.({ settings: validateSettings(target()), source });
    else body.append(foot);
  }
  draw();
  // keys typed in the dialog must not reach the game
  d.addEventListener('keydown', (e) => e.stopPropagation());
  (o.inline ?? document.body).append(d);
  return d;
}
