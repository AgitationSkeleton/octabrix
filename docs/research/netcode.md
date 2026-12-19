# Netcode: networked play over the room relay

Wave 4 item 3. This is the plan and the reference for the game protocol that runs inside the
room relay (`server/src/room.js`). The relay itself does not know the game: it forwards binary
frames between the host and each member and handles the JSON control messages (hello, settings,
kick, start, teams, Safe Chat). Everything below lives in `client/src/netplay/`.

## 1. Model

- **Host-authoritative, star topology.** The host's browser runs the game: NPC AI, brick physics,
  projectiles that hurt, health, deaths, scores, pickups and health pads. Members talk only to the
  host (the relay enforces this). The host relays what others need to see.
- **Client-side prediction of the own figure.** Every player runs the existing controller
  (`play/controller.ts`) for its own figure, so moving, jumping, swinging and building feel exactly
  as offline. Each client sends its figure state about 20 times a second; the host includes every
  player in its snapshots. There is no position reconciliation (the owner is trusted with its
  position, checked roughly by the host); combat outcomes are not trusted (below).
- **Interpolation.** Remote figures, NPCs and moving brick bodies are drawn about 100 ms in the
  past, between the two snapshots around that time (a buffer of timed samples per entity).
  Animation is not sent as poses: each figure runs its own `Animator` from the clip, rate, action
  and action time in the snapshot, so walk/run/jump/fall, holds, swings, stances and recoil look
  like the owner's.
- **Ids.** Brick ids are the same on every machine: the host sends its world with an id map, and
  edits carry their ids. Bricks placed online get ids from a range per member (`10^8 x (peer+1)`
  plus a counter), so two players placing at once never collide. NPC ids are spawner brick ids
  (room-filling bots: negative ids chosen by the host). Players are known by their room member id
  (stable across host changes); the wire uses the relay's peer number (host = 0) and maps it with
  the room view. Score keys: `p:<memberId>`, `npc:<id>`.

## 2. Transport and framing

Frames are at most `MAX_FRAME_BYTES` (16448) bytes; the relay prepends the peer byte. The first
byte of a game frame is its type:

| Type | Name | Direction | Payload |
|---|---|---|---|
| `0x4c` | LEVEL | host to member | the menu's level hand-over (`net/liveAdapter.ts`, unchanged) |
| `0x01` | FRAG | both | `[u16 msgId][u16 index][u16 count][bytes]`: pieces of a message bigger than one frame |
| `0x02` | JSON | both | UTF-8 JSON `{t: ..., ...}`: reliable, infrequent control and events |
| `0x03` | WORLD | host to member | `[u32 n][u32 id x n][.octb bytes]`: the current world and its brick ids |
| `0x10` | SNAP | host to all | the 20 Hz snapshot (below) |
| `0x11` | STATE | member to host | the member's own figure (a player record without the peer byte) |
| `0x12` | FIRE | both | a shot: `[u8 kind][u8 ownerType][i32 ownerId][f32 x3 muzzle][i16 x3 dir][u8 x3 rgb]` |

The WebSocket is reliable and ordered, so "reliable" messages need no acknowledgements. Frames
from one sender arrive in order, which the protocol relies on (an edit before the body it causes).

### Snapshot (SNAP)

```
[0x10][u16 seq][u32 hostMs]
[u8 nPlayers]  player record x n
[u16 nNpcs]    npc record x n
[u16 nBodies]  body pose x n        (only bodies that moved since they were last sent)
```

- **Player record** (21 bytes, +6 when seated in a moving build): `u8 peer`, `u8 flags` (alive,
  seated, spawn glow, editing = hidden, on a moving seat, firing), position `3 x i24` in 1/64 stud
  (+-131072 studs), `u16 facing`, `u8 loco clip`, `i8 loco rate x16`, `u8 action clip` (255 =
  none), `u8 action seq` (changes when a new action starts), `u8 action time` (1/100 s),
  `u8 tool` (index in the sorted tool table, 255 = empty hands), `u8 style` (stance, blades,
  swing direction, left-handed), `u8 health`; seated: `u16 body id`, `u32 seat brick id`.
- **NPC record** (24 bytes): `i32 id`, `u8 flags` (alive, gone, glow), position, facing, the same
  five animation bytes, `u8 health share` (0..255 of its maximum).
- **Body pose** (19 bytes): `u16 body id`, position `3 x i24` (1/64 stud), rotation `4 x i16`
  (quaternion x32767).

Clip and tool indices come from tables built the same way on every machine (sorted names of
`LOCO_CLIPS` / `ACTION_CLIPS` and of every holdable tool id), so they never travel as strings.

### JSON messages

Member to host: `hello {spec}` (ready for the world), `outfit {spec}`, `hit {k, id, tool, seq}`
(a blade hit the member saw), `hurt {n, cause}` (lava), `died {cause}` (fell out of the world),
`pickup {id}`, `pad {id}`, `edit {seq, ops}`, `sit {seat}`, `unseat {}`, `drive {th, st, pi}`.

Host to members: `game {settings state}` (after WORLD: NPC list, outfits, pickups and pads,
scores, bodies, the hour), `outfit {m, spec}`, `dmg {n, kx, ky, kz}` (to the victim), `die {by,
cause}` (to the victim), `kill {v, k, cause}` (everyone: feed line), `scores {lines}`, `taken {id,
s, to}`, `pad {id, s}`, `edit {seq, ops, from}`, `editno {seq, ops}` (refused: undo it),
`bodies {add, del, restore}`, `npc {add, del}`, `seated {seat}` / `unseated {}`, `time {hour}`,
`reset {}` (simulation restarted), `ctfs {s}` (team game state, below), `ctfe {e}` (a team game
event: feed line and sound). `game` also carries `ctf` (the same state as `ctfs`) for late joiners,
and score lines carry a seventh number, captures, plus the key `#tc` with the team captures.

Team game state (`ctfs.s`, `play/ctf.ts` `CtfWire`): `r` round number, `f` flags as `[team, status
(0 home, 1 carried, 2 dropped), carrier score key or null, x, y, z, seconds until a dropped flag goes
home]`, `e` `[winner, seconds left]` while the winner banner shows (winner -1 = draw), `tl` seconds
of the time limit left or null, `on` CTF running, and `s` the team setup (`play/ctfSetup.ts`
`TeamSetup`: stands with their places and brick ids or null for auto-placed ones, spawn bricks
given a team for this game, virtual spawn points). Sent when something changes (at most ten times a
second) and once a second while a timer runs; members run the timers on between messages. A
team game event (`ctfe.e`): `{k: take | drop | return | capture | win | round, team, who, wt}` with
the flag's team (the winner for `win`), the name of whoever did it and that figure's team.

## 3. What happens when

- **Start and late joining.** The menu already hands the level over (a shared level's code, or
  the host's `.octb` in LEVEL frames), so the game starts on it at once. In the game, the member
  shows "Loading the level from the host..." and sends `hello`; the host answers with WORLD (its
  current world, including bricks built or blasted since the start and bricks that are moving
  bodies, with their ids) and `game` (everything else). Late joiners get the same. Room settings
  come from the room view (`RoomView.settings`), so every player plays the host's rules.
- **Figures.** Members send STATE at 20 Hz; the host sends SNAP at 20 Hz with every player (its
  own figure too), NPC and moving body. Outfits travel once (`hello`, `outfit`), never per frame;
  team uniforms are worked out locally from the room's teams.
- **Combat.** Blade hits: the attacker's own game sweeps its blade against the figures it sees
  (the same swept-segment test as against NPCs) and sends `hit`; the host checks that the attacker
  is alive, holds that blade, is swinging (a new action since its last hit on that target) and is
  within reach (blade reach plus a latency allowance), then applies the weapon's damage under the
  damage rules. Shots: the shooter fires a harmless predicted shot at once and sends FIRE; the host
  checks the refire time and that the muzzle is at the shooter, then fires the real shot (which
  hurts) and relays FIRE to the others as a harmless visual. Explosions blast bricks only on the
  host. Health lives on the host; the victim gets `dmg` (red flash, knockback) and, at zero, `die`;
  everyone gets `kill`. Respawning is the victim's own (after the death time; it then reports
  alive and its spawn protection in STATE).
- **NPCs and bots** run only on the host. Members see puppets: figures moved from the snapshots,
  their animations from the records, ragdolls when they die. Room-filling bots are host NPCs too
  (announced in `npc {add}` with their look) and appear on every scoreboard.
- **Brick physics** runs only on the host. `bodies {add: [[id, [brick ids]]]}` tells members which
  bricks left the grid as one moving body (they take them out of the grid and mesh them), body
  poses come in SNAP, `restore` puts blasted bricks back. Members cannot walk through moving bodies
  and ride them (collision against the replicated bricks). Driving: a member standing on a seat of
  a moving build asks with `sit`; the host seats it and steps the vehicle with the member's `drive`
  input; the member draws itself on the seat of the interpolated body.
- **Pickups and health pads** are claimed from the host (`pickup`, `pad`); the host checks the
  cooldown and answers everyone (`taken`, `pad`); the taker gets the item. Lava damage is reported
  by the member (`hurt`) and applied by the host. Teleporters and jump pads only move the own figure,
  so they stay local.
- **Building together.** With building allowed by the settings (or as the host), edits made with
  the tools (place, delete, paint, move, stretch, surface, configure, undo, redo) are applied at
  once locally and sent as EditSession operations (`edit`). The host checks them (members have no
  Lock or Configure tool: changes to locked bricks, to lock / anchor flags and to special brick
  settings are refused; the new bricks must fit) and sends them to everyone else, or answers
  `editno` so the sender takes them back. Undo stays per player (it is just another edit).
- **Host leaving.** The relay makes the next member the host. The game goes on with the new host's
  world: everyone puts moving bricks back into the grid, the new host starts brick physics and NPCs
  from where its puppets stood (health kept), keeps the scores, and sends `game` to everyone.
- **Team games (team deathmatch, Capture the Flag).** The host works out the team setup when it
  enters play (the same from the level on every machine, but the host's is the one used: members
  take `s` from `ctfs` / `game.ctf` and only fall back to their own until it arrives) and sends it;
  members spawn on the spawn places it gives their team. In CTF the host alone runs the rules: it
  checks every figure it knows (itself, its NPCs and bots, network players at their interpolated
  positions) against the flags each frame, so a member takes, returns and captures just by walking
  there; deaths are seen through the figures' alive state (a member's own death is the host's
  anyway). Every change goes out as `ctfs`, and each event as `ctfe`; captures and returns change
  the score lines (`scores`). A new round (after the winner banner) shows as a new round number:
  each member puts itself back on a spawn. Carried flags are drawn on the carrier's figure on every
  screen (local, puppet NPC or remote figure), from the carrier key.
- **Kick and Keep Out.** The room owner's tools in the Esc menu send `kick {member, minutes}`: 0 =
  removed only, 10 / 60 / 1440 minutes, or -1 = for as long as the room lasts.

## 4. Bandwidth

Budget: a member uploads about 20 x 25 bytes = 0.5 KB/s of STATE plus a few events. Each member
downloads SNAP at 20 Hz: 12 + 21 per player + 24 per NPC + 19 per moving body. With 8 players,
4 bots and 20 moving bodies: about 12 + 168 + 96 + 380 = 656 bytes per snapshot, 13 KB/s per member
(the host sends that to each of the seven others: about 90 KB/s up). Only moving bodies are sent;
sleeping ones cost nothing. Measured numbers are in section 6.

## 5. Not done / limits

- No lag compensation (the attacker's own view decides blade hits, which favours the attacker;
  shots are simulated on the host at present positions). No input replay for the own figure.
- The owner is trusted with its own position: the host does not check movement (only that hits,
  shots, pickups and seats are near where the player says it is).

- Wheels of moving vehicles do not spin on members' screens (the body moves, the wheels ride it).
- WebRTC peer-to-peer is not used yet; everything goes through the relay.

## 6. Measurements

`scripts/nettest.mjs`, 2026-12-13: eight players (three browser pages and five scripted players
walking in circles, all sending STATE at 20 Hz), a blasted tower and a loose wall (16 moving
bodies just after the blast, settling and falling asleep during the 5 s window), no NPCs.

| What | Measured | At the full 20 Hz |
|---|---|---|
| Snapshot size (average) | 225 bytes | 225 bytes |
| Member download | 1.45 KB/s (6.6 snapshots/s) | about 4.4 KB/s |
| Member upload | 0.14 KB/s | 0.43 KB/s (22 bytes x 20) |
| Host upload, all seven members | 1.4 KB/s | about 31 KB/s |

The test pages render with software GL at about 8 frames a second, and the host sends a snapshot
at most once a frame, so fewer than 20 went out; the right column scales the measured snapshot
size to 20 a second. A body that has fallen asleep costs nothing; a moving one 19 bytes per
snapshot (a 30-brick collapse adds about 11 KB/s per member while it tumbles). Each NPC or bot
adds 24 bytes per snapshot (0.5 KB/s per member at 20 Hz).

## 7. Code

- `client/src/netplay/wire.ts`: message types, writer / reader, quantization, FRAG.
- `figState.ts`: the figure record, styles, action numbering, the interpolation buffer.
- `tables.ts`: clip and tool index tables.
- `remoteFigure.ts`: another player's figure (Animator, nameplate, uniform, ragdoll); an NPC target.
- `netBodies.ts`: the host's moving bodies on a member's screen; riding, sitting and driving them.
- `netGame.ts`: roles, the room, sending and receiving, the host's checks, health, kills, edits.
- Hooks in the existing systems: `play/npcs.ts` (`mode: 'puppet'`, `extFigures`, `claim`,
  `netRecords`, `fillTo`), `physics/physics.ts` (`net`, `remote`, `remoteDrive`, `netSit`),
  `play/projectiles.ts` (`visualOnly`, `onFire`), `play/specials.ts` (`net`, `hostClaim`),
  `edit/session.ts` (`allocId`, `onOps`, `applyRemote`, `revert`), `play/controller.ts`
  (`damageHook`, `kill`), `play/gameRules.ts` (`online`), `play/scores.ts` (`load`, `note`),
  `play/ctf.ts` (`role`, `onState`, `onEvent`, `applyWire`, `applyEvent`; `netGame.ctfFigures()`
  hands it the network players).

