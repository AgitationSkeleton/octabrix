# Octabrix scripting reference

Levels can carry Lua scripts. A level with scripts is a **Scripted** level; one without is
**Brick-Built**. Scripts run while the level is played (Play / Edit), and stopping play puts the
level back exactly as it was built.

The language is **Lua 5.4** with the common game-script extras (Luau syntax): `x += 1` (and
`-= *= /= //= %= ^= ..=`), `continue`, string interpolation `` `Cash: {n}` ``, if-expressions
`local v = if a then b else c`, iterating a table directly `for k, v in t do`, number literals
`1_000` and `0b101`, and type annotations (`local n: number`, `function f(a: string): boolean`,
`type T = {...}`, `x :: T`), which are ignored.

## Where scripts go

| Kind | Runs on | Put it in |
|---|---|---|
| `Script` | the server (the host's machine online; yours offline) | ServerScriptService, the Workspace (inside a part or model), or a Tool |
| `LocalScript` | each player's own machine | StarterPlayerScripts, StarterCharacterScripts, StarterGui (inside a ScreenGui), or a Tool |
| `ModuleScript` | wherever it is required | ReplicatedStorage (shared) or ServerStorage (server only) |

The server decides everything that matters (money, damage, what exists). LocalScripts do the
player's screen (GUIs), keys and camera, and talk to the server through `RemoteEvent`s. In a script,
`script` is the script itself; `script.Parent` is what it is in.

Editor: **Script > Explorer** (Ctrl+Shift+X) shows the tree. Insert adds objects; Rename gives a
brick a name (pick the brick with the **Configure** tool first: it appears under the Workspace);
drag rows to move them. **Script > Output** (Ctrl+Shift+O) shows prints and errors, and runs Lua
commands while playing.

## The tree

```
game
  Workspace            every brick of the level (as a Part), models, figures
  Players              a Player per player: Backpack, PlayerGui, leaderstats...
  Lighting             ClockTime / TimeOfDay, Sky
  ReplicatedStorage    shared things: RemoteEvents, ModuleScripts, models to copy
  ServerScriptService  server Scripts
  ServerStorage        server-only things (models scripts copy into the Workspace)
  StarterGui           ScreenGuis copied to each player's PlayerGui on spawn
  StarterPack          Tools copied to each player's Backpack on spawn
  StarterPlayer
    StarterPlayerScripts      LocalScripts copied once per player
    StarterCharacterScripts   scripts copied into each new character
  Teams, SoundService, Debris, TweenService, RunService, UserInputService, ...
```

`game:GetService("Name")` gets a service; `workspace` is the Workspace. Find things with
`parent.ChildName`, `parent:FindFirstChild("Name")`, `parent:WaitForChild("Name")`.

## Every instance

Properties `Name`, `ClassName`, `Parent`. Methods `Destroy()`, `Clone()`, `ClearAllChildren()`,
`FindFirstChild(name, recursive?)`, `FindFirstChildOfClass(c)`, `FindFirstChildWhichIsA(c)`,
`FindFirstAncestor(name)`, `FindFirstAncestorOfClass(c)`, `WaitForChild(name, timeout?)`,
`GetChildren()`, `GetDescendants()`, `IsA(c)`, `IsDescendantOf(x)`, `GetFullName()`,
`GetAttribute(k)`, `SetAttribute(k, v)`, `GetAttributes()`, `GetAttributeChangedSignal(k)`,
`GetPropertyChangedSignal(prop)`, `AddTag(t)`, `HasTag(t)`, `RemoveTag(t)`. Events `Changed`,
`ChildAdded`, `ChildRemoved`, `DescendantAdded`, `DescendantRemoving`, `AncestryChanged`,
`Destroying`, `AttributeChanged`. Make new ones with `Instance.new("Class", parent?)`.

Events: `event:Connect(function(...) end)` returns a connection (`:Disconnect()`), `event:Once(f)`,
`event:Wait()`.

## Time

`task.wait(seconds)` (at least one frame), `task.spawn(f, ...)`, `task.defer(f, ...)`,
`task.delay(seconds, f, ...)`, `task.cancel(thread)`; old names `wait`, `spawn`, `delay`.
`time()` is seconds since play started, `tick()` / `os.time()` / `os.clock()` the clock.
`RunService.Heartbeat:Connect(function(dt) end)` runs every frame.

A script that runs a long loop without waiting is stopped with an error ("Script timeout"); the
rest keep running. Scripts cannot reach the web, the disk or anything outside the game.

## Parts (bricks)

Every brick of the level is a `Part` in the Workspace (slopes are `WedgePart`; spawns
`SpawnLocation`; seats `Seat` / `VehicleSeat`). Unnamed bricks are called `Part`, `Plate`,
`Wedge`... so name the ones scripts use (Explorer > Rename).

| Property | |
|---|---|
| `Position` (Vector3), `CFrame`, `Orientation` (degrees) | the centre and turn; set to move it |
| `Size` (Vector3) | studs: x and z in steps of 0.2 (up to 64), y in steps of 0.2 (a brick is 1.2, a plate 0.4) |
| `Color` (Color3), `BrickColor` | the colour |
| `Transparency` | 0 solid .. 1 invisible |
| `Anchored` | false: it falls and tumbles (physics) |
| `CanCollide` | false: figures walk through it |
| `Locked` | players cannot edit it in play |
| `Shape` | `Enum.PartType.Block`, `Plate`, `Cylinder` (a wheel), `Ball` |
| `TopSurface`... | `Enum.SurfaceType.Studs`, `Inlet`, `Smooth`, `Weld`, `Hinge`, `Motor` |
| `AssemblyLinearVelocity`, `AssemblyAngularVelocity` | velocity of a loose part |
| `Kind` (read) | `''`, or the special kind: `spawn`, `seat`, `lava`, `water`, `pickup`, `teleporter`, `jumppad`, `healpad`, `npc`... |

Methods `ApplyImpulse(v)`, `ApplyAngularImpulse(v)`, `GetTouchingParts()`, `PivotTo(cf)`.
Events `Touched(otherPart)`, `TouchEnded(otherPart)`: fired when a figure or a moving part touches
it. A figure's part is in its character model: `hit.Parent:FindFirstChild("Humanoid")`.

A part moved by a script slides smoothly (it becomes a held body), turns freely, and carries
figures standing on it. Bricks a script makes are the game's bricks: they snap to the 0.2-stud grid
and to quarter turns unless moved after.

`Model`: a group. `model:PivotTo(cf)`, `GetPivot()`, `MoveTo(pos)`, `GetBoundingBox()`,
`PrimaryPart`. Copy a model out of storage: `local m = game.ServerStorage.Car:Clone() m.Parent = workspace`.

## Players and characters

`game.Players`: `PlayerAdded`, `PlayerRemoving`, `GetPlayers()`, `GetPlayerFromCharacter(model)`,
`LocalPlayer` (LocalScripts).

`Player`: `Name`, `DisplayName`, `UserId`, `Character`, `Team`, `Backpack`, `PlayerGui`
(LocalScripts), `CharacterAdded`, `CharacterRemoving`, `Chatted(text)`, `LoadCharacter()`
(respawn), `Kick(msg)`, `GetMouse()` (`Hit`, `Target`, `Button1Down`... the server's copy has the
last aim too).

**leaderstats**: a Folder named `leaderstats` under a player, with `IntValue` / `NumberValue` /
`StringValue` children, shows on the leaderboard:

```lua
game.Players.PlayerAdded:Connect(function(plr)
  local ls = Instance.new("Folder") ls.Name = "leaderstats" ls.Parent = plr
  local cash = Instance.new("IntValue") cash.Name = "Cash" cash.Parent = ls
end)
```

A character is a Model in the Workspace: `Humanoid`, `HumanoidRootPart`, `Head`, `Torso`,
`Left Arm`, `Right Arm`, `Left Leg`, `Right Leg`. Move it with `character:PivotTo(cf)` (or set
`HumanoidRootPart.CFrame`). Setting a limb's `Color` paints the figure.

`Humanoid`: `Health`, `MaxHealth`, `WalkSpeed` (16), `JumpPower` (50), `DisplayName`,
`MoveDirection`, `SeatPart`, `TakeDamage(n)`, `MoveTo(pos)` (NPCs), `Died`, `HealthChanged`,
`Touched`, `Seated`, `MoveToFinished`, `ApplyDescription(desc)`, `GetAppliedDescription()`,
`PlayEmote(name)`.

**Morphs**: a `HumanoidDescription` with `HeadColor`, `TorsoColor`, `LeftArmColor`,
`RightArmColor`, `LeftLegColor`, `RightLegColor` (Color3), `Face`, `Shirt` (a torso print), `Hat`,
`HatColor`, `WeaponColor`; `humanoid:ApplyDescription(desc)`. The ids:
`game:GetService("Appearance"):GetFaces()`, `GetHats()`, `GetShirts()`, `GetToolLooks()`.

## Tools (custom weapons)

A `Tool` in `StarterPack` (or a player's `Backpack`) is a hotbar slot. Equipping fires
`Equipped(mouse)`; clicking while it is held fires `Activated` (and `Deactivated` on release);
`Unequipped`. `Tool.Look` is what the figure holds: `sword`, `cutlass`, `saber`, `double-saber`,
`blaster`, `rocket`, `wrench`, `hammer`, `paint`, `build`, or `''` (empty hands). The look gives the
swing or aim animation; the damage is the script's (`humanoid:TakeDamage`). `Tool.Color` sets the
energy colour of blades and bolts.

```lua
local tool = script.Parent
tool.Activated:Connect(function()
  local char = tool.Parent
  local plr = game.Players:GetPlayerFromCharacter(char)
  local hit = plr:GetMouse().Hit.Position
  game:GetService("Weapons"):Fire(Enum.ProjectileKind.Bolt, char.Head.Position, hit - char.Head.Position, char)
end)
```

`game:GetService("Weapons"):Fire(kind, origin, direction, owner?, color?)` fires the game's own
laser bolt or rocket (`Enum.ProjectileKind.Bolt` / `Rocket`) with its looks, sounds and damage.
`Instance.new("Explosion")` with `Position` makes a blast when parented to the Workspace.

## Vehicles

A `VehicleSeat` (a seat brick set to car, plane or boat) drives as the game's vehicles do. Its
`Throttle` and `Steer` (-1, 0, 1) follow the driver's keys, so a script can drive anything:

```lua
local seat = script.Parent
local hull = seat.Parent.Hull
game:GetService("RunService").Heartbeat:Connect(function()
  hull.AssemblyLinearVelocity = hull.CFrame.LookVector * seat.Throttle * 40 + Vector3.new(0, hull.AssemblyLinearVelocity.Y, 0)
end)
```

## NPCs

`game:GetService("Npcs"):Spawn({Name = "Guard", Position = Vector3.new(0, 5, 0), Behavior =
Enum.NpcBehavior.Hostile, MaxHealth = 150, WalkSpeed = 14, Weapon = "sword", Damage = 15, Team =
"red", Appearance = desc})` returns the NPC's Model (with a `Humanoid`). Behaviors: `Passive`
(stands), `Wander`, `Hostile` (attacks players), `Follow` (follows the nearest player), `Guard`
(stands, attacks who comes near). `humanoid:MoveTo(pos)` walks it there (path finding included);
`MoveToFinished` fires on arrival. The level's NPC spawner bricks' figures are Models too.

## Screens

On each player's screen (LocalScripts): a `ScreenGui` in `PlayerGui` (or in `StarterGui`, copied
on spawn) with `Frame`, `TextLabel`, `TextButton` (`MouseButton1Click`, `Activated`), `TextBox`
(`FocusLost(enter)`, `Text`), `ImageLabel`, `ScrollingFrame`, and `UIListLayout`, `UICorner`,
`UIPadding`, `UIStroke`. Placement is `UDim2.new(xScale, xOffset, yScale, yOffset)` for `Position`
and `Size`, `AnchorPoint` (Vector2). Text: `Text`, `TextColor3`, `TextSize`, `TextScaled`,
`TextWrapped`, `Font` (`Enum.Font.Legacy`, `Arial`, `SourceSans`, `Cartoon`, `Code`...).

Over a part (for everyone, from a Script): a `BillboardGui` inside the part (`Size`,
`StudsOffset`, `MaxDistance`) with a `TextLabel` in it: price tags, names.

Old-style messages: `Instance.new("Hint", workspace).Text = "..."` (a strip at the top) or
`Message` (the middle of the screen), for everyone while it is in the Workspace.

`ClickDetector` in a part (or model): `MouseClick(player)`, `MaxActivationDistance`.
`ProximityPrompt` in a part: "E: ActionText" near it; `Triggered(player)`.

## Between server and players

`RemoteEvent` (in ReplicatedStorage): `FireServer(...)` from a LocalScript gives
`OnServerEvent(player, ...)` on the server; `FireClient(player, ...)` / `FireAllClients(...)` give
`OnClientEvent(...)`. `RemoteFunction`: `InvokeServer(...)` returns what `OnServerInvoke(player,
...)` returns. Arguments: numbers, strings, booleans, tables, Vector3 / Color3 / CFrame..., and
instances. `BindableEvent` / `BindableFunction` for scripts on the same machine.

## Other services

`TweenService:Create(inst, TweenInfo.new(time, Enum.EasingStyle.Quad, Enum.EasingDirection.Out,
repeats, reverses, delay), {Prop = goal})` then `:Play()`, `:Cancel()`, `Completed`. Tweens
numbers, Vector3, CFrame, Color3, UDim2 (doors, lifts, fades).

`Debris:AddItem(inst, seconds)`. `CollectionService:GetTagged(tag)`, `AddTag`,
`GetInstanceAddedSignal`. `HttpService:JSONEncode(t)`, `JSONDecode(s)`, `GenerateGUID()`.
`UserInputService.InputBegan:Connect(function(input, processed) ... input.KeyCode ... end)`,
`IsKeyDown(Enum.KeyCode.E)` (LocalScripts). `Lighting.ClockTime = 18` (this game only).
`workspace.Gravity = 98` (this game only). `DataStoreService` keeps data while the game runs (no
saving between games).

`workspace:Raycast(origin, direction, params?)` returns `{Instance, Position, Normal, Distance}` or
nil (`RaycastParams.new()`: `FilterDescendantsInstances`, `FilterType =
Enum.RaycastFilterType.Exclude / Include`). `workspace:GetPartBoundsInBox(cframe, size)`,
`GetPartBoundsInRadius(pos, r)`.

Values: `Vector3.new(x, y, z)` (`+ - * /`, `.Magnitude`, `.Unit`, `:Dot`, `:Cross`, `:Lerp`),
`CFrame.new(pos)`, `CFrame.new(pos, lookAt)`, `CFrame.Angles(rx, ry, rz)` (`*` combines,
`.Position`, `.LookVector`, `:Inverse()`, `:Lerp`), `Color3.new(r, g, b)` / `Color3.fromRGB`,
`BrickColor.new("Bright red")`, `UDim2`, `Vector2`, `TweenInfo`, `Random.new(seed)`,
`math.clamp`, `math.round`, `string.split`, `table.find`, `table.clear`.

## Limits

- LocalScripts cannot change the world's parts (servers do; LocalScripts do the screen).
- Online, objects a server Script makes while the game runs stay on the host: put the
  RemoteEvents, values and modules LocalScripts use in ReplicatedStorage in the Explorer. (What the
  server shows does reach everyone: parts, GUIs over parts, Hints, Messages, sounds, the
  leaderboard; each player gets their own tools.)
- Figures keep the game's shape: morphs change colours, face, shirt, hat and held look.
- No web access, no saving between games, no images from the web (`ImageLabel.Image` is a game icon name).
- 5000 objects in a level's tree, 200 KB per script.

## Example: a dropper and a collector

```lua
-- Script in ServerScriptService. The level has bricks named Dropper and Collector.
local dropper, collector = workspace.Dropper, workspace.Collector
collector.Touched:Connect(function(hit)
  if hit.Name == "Ore" then
    local owner = game.Players:GetPlayers()[1]
    if owner then owner.leaderstats.Cash.Value += hit:GetAttribute("Worth") or 1 end
    hit:Destroy()
  end
end)
while true do
  local ore = Instance.new("Part")
  ore.Name = "Ore"
  ore.Size = Vector3.new(1, 1.2, 1)
  ore.BrickColor = BrickColor.new("Bright yellow")
  ore.Anchored = false
  ore.Position = dropper.Position - Vector3.new(0, 2, 0)
  ore:SetAttribute("Worth", 5)
  ore.Parent = workspace
  game:GetService("Debris"):AddItem(ore, 30)
  task.wait(2)
end
```
