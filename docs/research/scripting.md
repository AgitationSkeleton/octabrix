# Level scripts

Octabrix started with "special bricks instead of scripting" (PLAN.md §4). Levels now may carry Lua
scripts as well: tycoons, factories, morph pads, custom weapons and vehicles, scripted NPCs. A level
without scripts is a **Brick-Built** level; one with scripts is a **Scripted** level, and the level
browser keeps the two apart.

This note is the research behind it and the design.

## 1. The model players know

Most builders who script know one model, shared by the large block-building platforms of the
late 2000s and still the common one:

- **One tree of instances.** The game is a root (`game`) with services under it (`Workspace`,
  `Players`, `Lighting`, `ReplicatedStorage`, `ServerStorage`, `ServerScriptService`, `StarterGui`,
  `StarterPack`, `StarterPlayer`...). Everything in the world is an instance with a class, a `Name`,
  a `Parent`, properties, events and methods: parts, models, folders, values, scripts, GUI objects.
  Code finds things by walking the tree (`workspace.Door.Button`, `FindFirstChild`, `WaitForChild`).
- **Three kinds of script.** A `Script` runs on the server (in the Workspace or
  ServerScriptService), a `LocalScript` runs on one player's machine (in that player's GUI,
  backpack, character or player scripts), a `ModuleScript` is a library `require`d by either and
  run once per machine. The server is authoritative; clients ask it through `RemoteEvent` /
  `RemoteFunction` (`FireServer`, `OnServerEvent`, `FireClient`, `FireAllClients`...).
- **Events, not polling.** Every event is a signal: `part.Touched:Connect(function(hit) ... end)`,
  `Players.PlayerAdded`, `Humanoid.Died`, `ClickDetector.MouseClick`, `RunService.Heartbeat`.
  Handlers run as their own threads; `task.wait` yields the thread, the scheduler resumes it.
- **Characters are models.** A player's figure is a Model in the Workspace with a `Humanoid`
  (Health, WalkSpeed, JumpPower, Died) and named parts (`HumanoidRootPart`, `Head`, `Torso`...).
  The classic idiom `hit.Parent:FindFirstChild("Humanoid")` finds who touched a part.
- **Conventions the game reads.** A Folder named `leaderstats` under a player puts its values on the
  scoreboard (the tycoon's Cash). Tools in `StarterPack` are copied into each player's `Backpack`;
  equipping moves one into the character, clicking fires `Tool.Activated`.
- **The language.** Lua 5.1 grew into a typed dialect (Luau) with `+=`, `continue`, string
  interpolation, if-expressions, type annotations and generalized iteration. Code people paste
  today uses those.

The patterns players build from it:

| Pattern | How it is usually built |
|---|---|
| Tycoon | A team-coloured "claim" pad gives a plot to a player; a dropper spawns a loose part every few seconds; a conveyor (a moving surface) carries it to a collector whose `Touched` destroys it and adds money to `leaderstats.Cash`; buy buttons (a part with `Touched` or a `ClickDetector`, a price in a value or attribute) take the money and make the next model appear (moved out of ServerStorage, or made visible). |
| Factory | The same parts without the plot: stations that change a part (paint, upgrade value), sorters, and a seller. |
| Morph | A pad whose `Touched` changes the character's looks (colours, hat, face, clothes). |
| Custom weapon | A Tool; `Activated` casts a ray or makes a projectile part; `Humanoid:TakeDamage` on what it hits; `Debris:AddItem` cleans up. |
| Custom vehicle | A `VehicleSeat` (its `Throttle` and `Steer` follow the driver's keys) whose script sets forces or velocities on the chassis. |
| Custom NPC | A character model with a Humanoid; a script loop finds the nearest player and calls `Humanoid:MoveTo`, attacks in range, respawns on `Died`. |

## 2. Engine: real Lua in WebAssembly, in a worker

Candidates (all MIT): **wasmoon** (the reference Lua 5.4 compiled to WebAssembly, ~270 KB wasm,
maintained, memory cap built in), a Luau WebAssembly build on npm (little use so far, no stated
limits), and **fengari** (Lua 5.3 rewritten in JavaScript: slower, and its JavaScript interop is a
large surface). We use wasmoon:

- **One worker per VM.** A script that hangs can only stop its worker; the game's thread keeps
  going, and the host terminates the worker if a step takes too long (watchdog).
- **No JavaScript reaches Lua.** The engine runs with object proxying and injection off and with no
  JavaScript functions registered. Lua and the game exchange JSON text only: `__init(json)` once
  and `__step(json)` every frame, each answering `{cmds, out}`. Even an engine bug cannot hand a
  script `fetch`; and the worker removes its own network and storage objects after loading anyway.
- **Budget per resume.** A count hook on every script thread errors past 10 million instructions
  without a wait ("Script timeout"); the sandbox's `pcall` rethrows that error, so a script cannot
  swallow it. A memory cap (96 MB) makes a hog fail with "not enough memory" inside its own script.
- **Sandbox.** Scripts get a fresh environment over a safe table: no `io`, `os.execute`,
  `os.getenv`, `debug`, `package`, `dofile`, `loadfile`, `string.dump`, `collectgarbage`; `load`
  takes text only (never bytecode) into the script's environment; `getmetatable` on game values
  answers "The metatable is locked"; `rawset`/`rawget` refuse them; `string.rep` is capped.
- **Luau syntax.** A source pass turns `+=` (and the others), `continue`, `` `{x}` ``,
  if-expressions, `for k, v in t`, `1_000`, `0b101`, and type annotations / `type` / `::` into
  Lua 5.4, keeping every line where it was, so errors point at the script's own lines.

## 3. Data flow

```
game (main thread)                         VM (worker, Lua)
  ScriptHost ── __init {level parts, tree, players} ──>  builds the instance tree, starts scripts
  every frame ── __step {dt, events, poses, figures} ──>  fires events, runs tweens and waits
             <── {cmds: [...], out: [...]} ────────────   commands for the game, Output lines
```

- **The scripts' copy of the world.** Every brick is a Part in the Workspace (special bricks as
  `SpawnLocation`, `Seat`/`VehicleSeat`, or a Part with `Kind`). Poses of moving bodies and figures
  come in each frame, so reads (`part.Position`, raycasts, overlap queries) answer at once, from a
  spatial grid in Lua, without asking the game.
- **Commands out.** Changes go to the game as commands (`new`, `set`, `del`, `pose`, `call`,
  `stats`, `tools`, `touchwatch`, `clickwatch`, `remote`, `fire`...). The game applies them as
  edits (EditSession) kept off the undo history and logged, so stopping play puts the level back
  exactly as edited.
- **Ids.** Bricks keep their brick ids; tree nodes 2^43 + n; characters 2^40 + userId x 16 + part;
  NPCs 2^42 + ...; what a VM makes, its own range (server 2^44, clients 2^45 + ...). The game can
  always tell what a command is about without asking.
- **Touched** is checked by the game only for parts with a handler (`touchwatch`): the figures'
  boxes and moving bodies against those parts, once per frame, on enter (and `TouchEnded` on leave).

## 4. Online

The room host already runs the game (netcode.md): its VM is the server, and its commands become
the same edits, bodies and snapshots members already receive. Each player (the host too) runs a
client VM for LocalScripts and GUIs. Script traffic is one JSON message, `scr`:

- member -> host `{k: 'ev', e}`: the member's inputs for the server scripts (equip, act, mouse,
  click, prompt, hover, seat, drive, remote, invoke, answer). The host accepts only those kinds
  and always stamps them with the sender's UserId (a member cannot speak for another).
- host -> all `{k: 'cmd', c}`: what the server scripts show (GUIs, Hints, Messages, sounds,
  prompts, click detectors, gravity / time of day); every member draws them as the host does.
- host -> all `{k: 'stats'}`: the leaderboard. host -> one member `{k: 'tools'}`, `{k: 'hum'}`
  (WalkSpeed...), `{k: 'call'}` (teleport, looks, respawn), `{k: 'cev'}` (remote events).
- Health of members stays the host's (its damage path); script damage uses it.

UserIds come from member ids (stable across host changes). Instances a server script makes at
run time are not copied to clients; RemoteEvents and shared values live in the level's tree, which
every player loads with the level, so their ids match on every machine.

## 5. Level file and the editor

The tree is the level's `INST` block (world/scriptTree.ts): scripts with their source, folders,
models (grouping bricks), values, remote events, tools, GUIs, parts kept out of the world. The
editor gets an Explorer (the tree), Properties, a script editor and an Output window; Insert adds
objects; example levels come as templates.

## 6. Agents

`tools/mcp` is a stdio MCP server an agent (Claude Code, Codex...) starts. It talks to a running
game over a localhost WebSocket the player turns on in the game (Options > Scripting > Allow agent
connection, with a token shown there). Tools: list / read / write scripts and instances, run and
stop play, read the Output, inspect the world, place bricks, take a screenshot.

## 7. Limits (for now)

- LocalScripts cannot change world parts (only GUIs, the camera, sounds, input, remote events).
- Characters keep the game's figure: morphs change colours, face, shirt print, hat and held item,
  not the shape. `LoadAnimation` plays the game's own emotes by name.
- No web access, no saving between games (`DataStoreService` keeps data while the game runs).
- Parts are the game's bricks: sizes snap to the fine grid (0.2 stud; heights 0.2), at most
  64 x 64 studs footprint and 96 plates high; anchored parts a script turns by other than quarter
  turns become moving (kinematic) bodies.
