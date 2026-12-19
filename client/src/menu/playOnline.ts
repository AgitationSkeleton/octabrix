/**
 * Play Online: the open lobbies (search, refresh, join by room code), hosting a lobby, and the
 * lobby room itself (members, ready, start, leave, invite link). Talks only to the OnlineAdapter.
 */
import { resetWindowPosition } from '../ui/windowDrag';
import { loadBinary, fromBase64, saveBinary } from '../world/levelFormat';
import { Access, LobbyInfo, RoomSession, RoomState, cleanCode, onlineAdapter, CODE_LENGTH } from './onlineAdapter';
import { listSlots, slotData, startNewSlot } from './autosaves';
import { baseplate } from './templates';
import { Col } from '../world/palette';
import { cleanName, cleanTyping, hasChosenName, setOnlineSession } from './names';
import { noticeOk } from './notice';
import { loadHostSettings, saveHostSettings } from '../play/hostSettings';
import { openSettingsDialog } from '../ui/settingsDialog';
import { MenuContext, button, checkbox, el, message, panel, promptBox, row, select, textInput } from './ui';

const ACCESS_LABEL: Record<Access, string> = { public: 'Public', password: 'Password', invite: 'Invite only' };

export function playOnlineScreen(ctx: MenuContext, joinCode = '') {
  const adapter = onlineAdapter();
  const { root, body, foot } = panel('Play Online', () => leaveAll(), 'm-online');
  root.dataset.screen = 'online';
  ctx.host.append(root);
  let room: RoomSession | null = null;
  const leaveAll = () => {
    room?.leave();
    room = null;
    setOnlineSession(false);
    ctx.back();
  };

  // ------------------------------------------------------------------ lobby list
  let search = '';
  let selected: LobbyInfo | null = null;
  function showList() {
    root.querySelector('.dialog-title')!.firstChild!.textContent = 'Play Online';
    root.classList.remove('m-fit');
    resetWindowPosition(root);
    body.innerHTML = '';
    foot.innerHTML = '';
    const bar = el('div', 'm-toolbar');
    const s = textInput(search, 24, (v) => v.replace(/[^A-Za-z0-9 ]/g, ''), 'Search lobbies');
    s.addEventListener('input', () => {
      search = s.value;
      void refresh();
    });
    const code = textInput(joinCode, CODE_LENGTH, cleanCode, 'Room code');
    code.classList.add('m-code');
    code.dataset.field = 'code';
    const join = button('Join', () => void joinByCode(code.value));
    join.dataset.action = 'join-code';
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void joinByCode(code.value);
    });
    const refreshBtn = button('Refresh', () => void refresh());
    refreshBtn.dataset.action = 'refresh';
    const hostBtn = button('Host a Lobby...', () => showHost(), 'm-primary');
    hostBtn.dataset.action = 'host';
    bar.append(s, el('span', 'm-sep'), code, join, el('span', 'm-sep'), refreshBtn, hostBtn);
    body.append(bar);

    const table = el('table', 'm-table');
    table.innerHTML = '<thead><tr><th>Lobby</th><th>Host</th><th>Level</th><th>Game</th><th>Players</th><th>Ping</th><th></th></tr></thead>';
    const tbody = el('tbody');
    table.append(tbody);
    const wrap = el('div', 'm-table-wrap');
    wrap.append(table);
    body.append(wrap);
    if (adapter.kind === 'mock') body.append(el('p', 'm-note', 'Online play is not connected yet: these lobbies are samples.'));

    const joinSel = button('Join Selected', () => selected && void joinLobby(selected.code, selected.access === 'password'));
    joinSel.dataset.action = 'join-selected';
    foot.append(button('Back', () => leaveAll()), joinSel);

    async function refresh() {
      tbody.innerHTML = '<tr><td colspan="7" class="m-note">Looking for lobbies...</td></tr>';
      let lobbies: LobbyInfo[];
      try {
        lobbies = await adapter.listLobbies(search);
      } catch (e) {
        tbody.innerHTML = '';
        tbody.append(rowMsg(`Could not get the lobby list: ${(e as Error).message ?? e}`));
        return;
      }
      tbody.innerHTML = '';
      if (!lobbies.length) tbody.append(rowMsg(search ? 'No lobbies match.' : 'No open lobbies. Host one!'));
      for (const l of lobbies) {
        const tr = el('tr');
        tr.dataset.code = l.code;
        if (selected?.code === l.code) tr.classList.add('sel');
        const cells = [l.name, l.hostName, l.levelName, l.gameType, `${l.players}/${l.maxPlayers}`, l.ping !== undefined ? `${l.ping} ms` : '-', [l.access !== 'public' ? ACCESS_LABEL[l.access] : '', l.inGame ? 'In game' : ''].filter(Boolean).join(', ')];
        for (const c of cells) tr.append(el('td', '', c));
        if (l.players >= l.maxPlayers) tr.classList.add('full');
        tr.addEventListener('click', () => {
          selected = l;
          for (const r of tbody.querySelectorAll('tr')) r.classList.toggle('sel', r === tr);
        });
        tr.addEventListener('dblclick', () => void joinLobby(l.code, l.access === 'password'));
        tbody.append(tr);
      }
    }
    void refresh();
  }
  const rowMsg = (t: string) => {
    const tr = el('tr');
    const td = el('td', 'm-note', t);
    td.colSpan = 7;
    tr.append(td);
    return tr;
  };

  async function joinByCode(c: string) {
    const code = cleanCode(c);
    if (code.length !== CODE_LENGTH) return message('Join', `A room code has ${CODE_LENGTH} letters and digits.`);
    await joinLobby(code, false);
  }

  async function joinLobby(code: string, needsPassword: boolean) {
    let password: string | undefined;
    if (needsPassword) {
      password = (await promptBox('Password', 'This lobby has a password', '', 16, (v) => v.replace(/[^A-Za-z0-9]/g, ''))) ?? undefined;
      if (!password) return;
    }
    try {
      showRoom(await adapter.joinLobby(code, await ctx.playerName(), password));
    } catch (e) {
      void message('Could not join', String((e as Error).message ?? e));
    }
  }

  // ------------------------------------------------------------------ host form
  function showHost() {
    root.querySelector('.dialog-title')!.firstChild!.textContent = 'Host a Lobby';
    root.classList.add('m-fit');
    resetWindowPosition(root);
    body.innerHTML = '';
    foot.innerHTML = '';
    void ctx.playerName().then((pn) => {
      const name = textInput(cleanName(`${pn} Lobby`, 24), 24, (v) => cleanTyping(v, 24));
      name.dataset.field = 'lobby-name';
      // the host's stored settings (play/hostSettings.ts): privacy, players and the settings source
      const hostPrefs = loadHostSettings();
      let access: Access = hostPrefs.settings.privacy;
      const pw = textInput('', 16, (v) => v.replace(/[^A-Za-z0-9]/g, ''), 'Password');
      const pwRow = row('Password', pw);
      pwRow.style.display = access === 'password' ? '' : 'none';
      const PLAYER_CHOICES = [2, 4, 6, 8, 10, 12, 16];
      let maxPlayers = PLAYER_CHOICES.find((n) => n >= hostPrefs.settings.maxPlayers) ?? 16;
      const slots = listSlots();
      type Choice = string; // 'base' or a slot id
      let level: Choice = slots[0]?.id ?? 'base';
      let useLevelSettings = hostPrefs.source === 'level';
      /** Level settings of the chosen level (for the settings dialog). */
      const chosenLevelSettings = async () => {
        if (level === 'base') return baseplate({ size: 128, color: Col.Grass }).settings;
        const d = slotData(level);
        try {
          return d ? (await loadBinary(fromBase64(d))).settings : baseplate({ size: 128, color: Col.Grass }).settings;
        } catch {
          return baseplate({ size: 128, color: Col.Grass }).settings;
        }
      };
      // the game settings, right in this window: level's or mine, and the tabs (ui/settingsDialog.ts)
      const settingsBox = el('fieldset', 'm-host-settings');
      settingsBox.append(el('legend', '', 'Game settings'));
      const settingsPanel = el('div');
      settingsBox.append(settingsPanel);
      const drawSettings = async () => {
        const levelSettings = await chosenLevelSettings();
        openSettingsDialog({
          title: 'Host Settings',
          mode: 'host',
          level: levelSettings,
          host: hostPrefs,
          inline: settingsPanel,
          onSave: () => {},
          onChange: ({ settings, source }) => {
            Object.assign(hostPrefs, { settings, source });
            saveHostSettings(hostPrefs);
            useLevelSettings = source === 'level';
          },
        });
      };
      body.append(
        row('Lobby name', name),
        row('Access', select<Access>([['public', 'Public (listed)'], ['password', 'Password'], ['invite', 'Invite only (code or link)']], access, (v) => {
          access = v;
          pwRow.style.display = v === 'password' ? '' : 'none';
        })),
        pwRow,
        row('Players', select(PLAYER_CHOICES.map((n) => [n, `up to ${n}`] as [number, string]), maxPlayers, (v) => (maxPlayers = v))),
        row('Level', select<Choice>([...slots.map((s) => [s.id, s.name] as [string, string]), ['base', 'Empty baseplate']], level, (v) => {
          level = v;
          void drawSettings(); // the panel shows the newly picked level's settings
        })),
        settingsBox,
      );
      void drawSettings();
      const go = button('Host', async () => {
        const n = cleanName(name.value, 24);
        if (!n) return message('Host a Lobby', 'Give the lobby a name (letters, digits and spaces).');
        if (access === 'password' && !pw.value) return message('Host a Lobby', 'Enter a password, or choose another access.');
        // hosting needs a name the player set (not the numbered default), and the notice once
        if (!hasChosenName()) return message('Host a Lobby', 'Pick a player name first: set one in Character Setup.');
        if (!(await noticeOk(adapter))) return;
        // privacy and player count are host settings too: remember them
        Object.assign(hostPrefs.settings, { privacy: access, maxPlayers });
        hostPrefs.settings.bots.quota = Math.min(hostPrefs.settings.bots.quota, maxPlayers);
        saveHostSettings(hostPrefs);
        let data: Uint8Array;
        let levelName: string;
        if (level === 'base') {
          data = await saveBinary(baseplate({ size: 128, color: Col.Grass }));
          levelName = 'Baseplate';
        } else {
          const d = slotData(level);
          if (!d) return message('Host a Lobby', 'That autosave is missing.');
          data = fromBase64(d);
          levelName = slots.find((s) => s.id === level)?.name ?? 'Level';
        }
        try {
          const levelSettings = await chosenLevelSettings();
          showRoom(await adapter.hostLobby({ name: n, playerName: pn, access, password: pw.value || undefined, maxPlayers, level: { kind: 'bytes', name: levelName, data }, useLevelSettings, hostSettings: hostPrefs.settings, levelSettings }));
        } catch (e) {
          void message('Could not host', String((e as Error).message ?? e));
        }
      }, 'm-primary');
      go.dataset.action = 'host-go';
      foot.append(button('Cancel', () => showList()), go);
    });
  }

  // ------------------------------------------------------------------ room
  function showRoom(r: RoomSession) {
    setOnlineSession(true); // the name is fixed while in the lobby
    root.classList.remove('m-fit');
    resetWindowPosition(root);
    room = r;
    const draw = (st: RoomState) => {
      root.querySelector('.dialog-title')!.firstChild!.textContent = `Lobby: ${st.name}`;
      body.innerHTML = '';
      foot.innerHTML = '';
      const me = st.members.find((m) => m.id === st.you);
      const head = el('div', 'm-room-head');
      const code = el('span', 'm-room-code', st.code);
      code.dataset.field = 'room-code';
      let copied = false;
      const copy = button('Copy invite link', () => {
        void navigator.clipboard?.writeText(r.inviteLink()).then(() => {
          copied = true;
          copy.textContent = 'Link copied';
        });
      });
      if (copied) copy.textContent = 'Link copied';
      head.append(el('span', '', 'Room code: '), code, copy);
      body.append(head);
      body.append(el('div', 'm-note', `Level: ${st.levelName} - ${st.useLevelSettings ? "level's settings" : "host's settings"} - ${ACCESS_LABEL[st.access]} - ${st.members.length}/${st.maxPlayers} players${st.started ? ' - game in progress' : ''}`));
      const t = el('table', 'm-table');
      t.innerHTML = '<thead><tr><th>Player</th><th></th><th>Ping</th></tr></thead>';
      const tb = el('tbody');
      for (const m of st.members) {
        const tr = el('tr');
        if (m.id === st.you) tr.classList.add('me');
        tr.append(el('td', '', m.name + (m.id === st.you ? ' (you)' : '')), el('td', '', m.isHost ? 'Host' : m.ready ? 'Ready' : 'Not ready'), el('td', '', m.ping !== undefined && m.id !== st.you ? `${m.ping} ms` : ''));
        tb.append(tr);
      }
      t.append(tb);
      const wrap = el('div', 'm-table-wrap');
      wrap.append(t);
      body.append(wrap);
      body.append(el('p', 'm-note', 'Chat comes with Safe Chat in the game.'));
      const leave = button('Leave', () => {
        r.leave();
        room = null;
        setOnlineSession(false);
        showList();
      });
      leave.dataset.action = 'leave';
      foot.append(leave);
      if (me?.isHost) {
        const start = button('Start', () => r.start(), 'm-primary');
        start.dataset.action = 'start';
        foot.append(start);
      } else if (me) {
        const ready = checkbox('Ready', me.ready, (v) => r.setReady(v));
        ready.dataset.action = 'ready';
        foot.append(ready);
      }
    };
    const offs = [
      r.onChange(draw),
      r.onClosed((reason) => {
        room = null;
        setOnlineSession(false);
        void message('Lobby closed', reason).then(showList);
      }),
    ];
    offs.push(r.onStart(async (lvl) => {
      try {
        const world = await loadBinary(lvl.data);
        startNewSlot(lvl.name);
        const note = adapter.kind === 'mock' ? `${lvl.name}: online play is not connected yet, so this plays here on its own.` : `Playing ${lvl.name}.`;
        const guest = !r.state.members.find((m) => m.id === r.state.you)?.isHost;
        // the lobby's window goes; the room stays connected for the game (the mock has none: offline)
        offs.forEach((o) => o());
        room = null;
        if (!r.connection) r.leave();
        ctx.finish({ world, play: true, note, guest, online: true, room: r.connection ? r : undefined });

      } catch (e) {
        void message('Could not start', String((e as Error).message ?? e));
      }
    }));
    draw(r.state);
  }

  if (joinCode) void joinByCode(joinCode).then(() => (room ? undefined : showList()));
  else showList();
}
