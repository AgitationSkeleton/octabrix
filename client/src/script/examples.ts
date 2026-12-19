/**
 * Example levels with scripts (Script > Examples, and agents' load_template): a tycoon, a factory,
 * morph pads, custom weapons, a scripted vehicle, NPCs and an obstacle course. Each is real bricks
 * plus the level's tree (world/scriptTree.ts), built in code so the scripts and the bricks they name
 * stay together.
 */
import { World } from '../world/world';
import type { EditSession } from '../edit/session';
import { BrickData, BrickType, cloneBrickData, defaultSurfaces } from '../world/brick';
import { Col } from '../world/palette';
import { TREE_ID_BASE, nextTreeId, type ScriptNode, type WireValue } from '../world/scriptTree';
import { defaultProps, type SpecialKind } from '../world/specials';

export interface Example {
  id: string;
  name: string;
  about: string;
  build(b: Builder): void;
}

/** Bricks in plates for y (3 = a brick), studs for x / z; `top` = the plate height it stands on. */
class Builder {
  readonly world = new World();
  readonly tree: ScriptNode[] = [];
  private next = TREE_ID_BASE + 1;

  baseplate(size = 128, color = Col.Grass) {
    const h = size / 2;
    for (let x = -h; x < h; x += 64) for (let z = -h; z < h; z += 64) this.raw({ type: 'plate', x, y: 0, z, sx: 64, sy: 1, sz: 64, color, locked: true });
  }

  raw(o: Partial<BrickData> & { type?: BrickType }): number {
    const d: BrickData = cloneBrickData({
      type: o.type ?? 'brick',
      x: o.x ?? 0,
      y: o.y ?? 1,
      z: o.z ?? 0,
      sx: o.sx ?? 2,
      sy: o.sy ?? 3,
      sz: o.sz ?? 2,
      rot: o.rot ?? 0,
      color: o.color ?? Col.LightGray,
      opacity: o.opacity ?? 1,
      surfaces: o.surfaces ?? defaultSurfaces(),
      locked: o.locked ?? true,
      ...(o.anchored === false ? { anchored: false } : {}),
      ...(o.solid === false ? { solid: false } : {}),
      ...(o.kind ? { kind: o.kind, props: { ...defaultProps(o.kind), ...(o.props ?? {}) } } : {}),
    } as BrickData);
    return this.world.add(d).id;
  }

  /** A named brick (a Part scripts can find), under a parent (service or node id). */
  part(name: string, o: Partial<BrickData> & { type?: BrickType }, parent: number | string = 'Workspace', attrs?: Record<string, WireValue>): number {
    const id = this.raw(o);
    this.tree.push({ id, ref: true, cls: 'Part', name, parent, ...(attrs ? { attrs } : {}) });
    return id;
  }

  node(cls: string, name: string, parent: number | string, opt: { props?: Record<string, WireValue>; source?: string; attrs?: Record<string, WireValue> } = {}): number {
    const id = this.next++;
    this.tree.push({ id, cls, name, parent, ...(opt.props ? { props: opt.props } : {}), ...(opt.source !== undefined ? { source: opt.source } : {}), ...(opt.attrs ? { attrs: opt.attrs } : {}) });
    return id;
  }

  /** A part kept out of the world (in a storage model scripts copy into the Workspace). */
  stored(name: string, o: Partial<BrickData> & { type?: BrickType }, parent: number) {
    const d = cloneBrickData({
      type: o.type ?? 'brick',
      x: o.x ?? 0,
      y: o.y ?? 1,
      z: o.z ?? 0,
      sx: o.sx ?? 2,
      sy: o.sy ?? 3,
      sz: o.sz ?? 2,
      rot: 0,
      color: o.color ?? Col.LightGray,
      opacity: o.opacity ?? 1,
      surfaces: defaultSurfaces(),
      locked: true,
      ...(o.anchored === false ? { anchored: false } : {}),
    } as BrickData);
    this.tree.push({ id: this.next++, cls: 'Part', name, parent, part: d });
  }

  spawn(x: number, z: number) {
    this.raw({ x, y: 1, z, sx: 4, sy: 1, sz: 4, type: 'plate', kind: 'spawn' as SpecialKind, color: Col.White });
  }

  script(name: string, source: string, parent: number | string = 'ServerScriptService') {
    return this.node('Script', name, parent, { source: source.replace(/^\n/, '') });
  }
}

// ---------------------------------------------------------------- shared Lua
const LABEL = `
local function label(part, text, color, small)
  local gui = Instance.new("BillboardGui")
  gui.Size = small and UDim2.fromOffset(120, 26) or UDim2.fromOffset(200, 44)
  gui.StudsOffset = Vector3.new(0, small and 2 or 3, 0)
  gui.MaxDistance = 80
  local t = Instance.new("TextLabel")
  t.Size = UDim2.fromScale(1, 1)
  t.BackgroundTransparency = 1
  t.TextScaled = true
  t.Font = Enum.Font.ArialBold
  t.TextColor3 = color or Color3.new(1, 1, 1)
  t.TextStrokeTransparency = 0
  t.Text = text
  t.Parent = gui
  gui.Parent = part
  return t
end
`;
const STATS = `
local Players = game:GetService("Players")
local function stats(plr, name, start)
  local ls = plr:FindFirstChild("leaderstats")
  if not ls then
    ls = Instance.new("Folder")
    ls.Name = "leaderstats"
    ls.Parent = plr
  end
  local v = ls:FindFirstChild(name)
  if not v then
    v = Instance.new("IntValue")
    v.Name = name
    v.Value = start or 0
    v.Parent = ls
  end
  return v
end
`;

// ---------------------------------------------------------------- the examples
export const EXAMPLES: Example[] = [
  {
    id: 'tycoon',
    name: 'Tycoon',
    about: 'Claim the plot; droppers make ore, a conveyor carries it to the collector, the money buys more droppers and walls.',
    build(b) {
      b.baseplate();
      b.spawn(-6, -28);
      const plot = b.node('Model', 'Tycoon', 'Workspace');
      b.part('ClaimPad', { type: 'plate', x: -2, y: 1, z: -20, sx: 4, sy: 1, sz: 4, color: Col.White }, plot);
      b.part('Floor', { type: 'plate', x: -20, y: 1, z: -12, sx: 40, sy: 1, sz: 24, color: Col.DarkGray }, plot);
      b.part('Conveyor', { type: 'plate', x: -14, y: 2, z: -2, sx: 24, sy: 1, sz: 4, color: Col.Black, surfaces: [0, 0, 0, 2, 0, 0] }, plot);
      b.part('Collector', { x: 10, y: 2, z: -3, sx: 4, sy: 2, sz: 6, color: Col.Green }, plot);
      b.part('Dropper1', { x: -13, y: 15, z: -2, sx: 3, sy: 3, sz: 4, color: Col.Orange }, plot);
      b.raw({ x: -13, y: 2, z: 4, sx: 1, sy: 13, sz: 1, color: Col.LightGray });
      const buttons = b.node('Folder', 'Buttons', plot);
      b.part('BuyDropper2', { type: 'plate', x: -12, y: 2, z: -9, sx: 3, sy: 1, sz: 3, color: Col.Lime }, buttons, { Price: 25, Item: 'Dropper2' });
      b.part('BuyWalls', { type: 'plate', x: -2, y: 2, z: -9, sx: 3, sy: 1, sz: 3, color: Col.Lime }, buttons, { Price: 60, Item: 'Walls' });
      b.part('BuyDropper3', { type: 'plate', x: 8, y: 2, z: -9, sx: 3, sy: 1, sz: 3, color: Col.Lime }, buttons, { Price: 120, Item: 'Dropper3' });
      const items = b.node('Folder', 'Items', 'ServerStorage');
      const d2 = b.node('Model', 'Dropper2', items, { attrs: { Every: 1.5, Worth: 8 } });
      b.stored('Dropper', { x: -6, y: 15, z: -2, sx: 3, sy: 3, sz: 4, color: Col.Red }, d2);
      b.stored('Stand', { x: -6, y: 2, z: 4, sx: 1, sy: 13, sz: 1, color: Col.LightGray }, d2);
      const d3 = b.node('Model', 'Dropper3', items, { attrs: { Every: 1, Worth: 15 } });
      b.stored('Dropper', { x: 1, y: 15, z: -2, sx: 3, sy: 3, sz: 4, color: Col.Purple }, d3);
      b.stored('Stand', { x: 1, y: 2, z: 4, sx: 1, sy: 13, sz: 1, color: Col.LightGray }, d3);
      const walls = b.node('Model', 'Walls', items);
      b.stored('Back', { x: -20, y: 2, z: 11, sx: 40, sy: 9, sz: 1, color: Col.Tan }, walls);
      b.stored('Left', { x: -20, y: 2, z: -11, sx: 1, sy: 9, sz: 22, color: Col.Tan }, walls);
      b.stored('Right', { x: 19, y: 2, z: -11, sx: 1, sy: 9, sz: 22, color: Col.Tan }, walls);
      b.script(
        'TycoonScript',
        `
-- Tycoon: step on the claim pad to own the plot. Droppers make ore every few seconds, the
-- conveyor carries it to the collector, and the collector pays the owner. Buttons buy more.
${STATS}${LABEL}
local ServerStorage = game:GetService("ServerStorage")
local RunService = game:GetService("RunService")
local Debris = game:GetService("Debris")
local plot = workspace.Tycoon
local owner = nil

Players.PlayerAdded:Connect(function(plr) stats(plr, "Cash") end)
for _, plr in Players:GetPlayers() do stats(plr, "Cash") end

-- claiming
local claimText = label(plot.ClaimPad, "Step here to claim this tycoon")
plot.ClaimPad.Touched:Connect(function(hit)
  if owner then return end
  local plr = Players:GetPlayerFromCharacter(hit.Parent)
  if not plr then return end
  owner = plr
  claimText.Text = plr.Name .. "'s Tycoon"
  plot.ClaimPad.BrickColor = BrickColor.new("Bright green")
end)

-- ore, and the conveyor that pushes it along +X
local ores = {}
local function drop(dropper, worth)
  local ore = Instance.new("Part")
  ore.Name = "Ore"
  ore.Size = Vector3.new(1, 1.2, 1)
  ore.BrickColor = BrickColor.new("Bright yellow")
  ore.Anchored = false
  ore.Position = dropper.Position - Vector3.new(0, dropper.Size.Y / 2 + 1, 0)
  ore:SetAttribute("Worth", worth)
  ore.Parent = workspace
  ores[ore] = true
  Debris:AddItem(ore, 40)
end

local conveyor = plot.Conveyor
RunService.Heartbeat:Connect(function()
  local c, half = conveyor.Position, conveyor.Size / 2
  for ore in ores do
    if ore.Parent == nil then
      ores[ore] = nil
      continue
    end
    local p = ore.Position
    if math.abs(p.Z - c.Z) < half.Z + 0.5 and math.abs(p.X - c.X) < half.X + 0.5 and p.Y < c.Y + 3 then
      ore.AssemblyLinearVelocity = Vector3.new(8, ore.AssemblyLinearVelocity.Y, 0)
    end
  end
end)

plot.Collector.Touched:Connect(function(hit)
  if hit.Name ~= "Ore" then return end
  local worth = hit:GetAttribute("Worth") or 1
  ores[hit] = nil
  hit:Destroy()
  if owner and owner.Parent then
    owner.leaderstats.Cash.Value += worth
  end
end)

local function runDropper(part, every, worth)
  task.spawn(function()
    while part.Parent do
      task.wait(every)
      if owner then drop(part, worth) end
    end
  end)
end
runDropper(plot.Dropper1, 2, 5)

-- buttons: Price and Item are the button's attributes; the item is a model in ServerStorage.Items
for _, button in plot.Buttons:GetChildren() do
  local price, item = button:GetAttribute("Price"), button:GetAttribute("Item")
  local tag = label(button, item .. ": $" .. price, Color3.fromRGB(120, 255, 120), true)
  local bought = false
  button.Touched:Connect(function(hit)
    if bought or not owner then return end
    if Players:GetPlayerFromCharacter(hit.Parent) ~= owner then return end
    local cash = owner.leaderstats.Cash
    if cash.Value < price then
      tag.Text = "Need $" .. price .. " (you have $" .. cash.Value .. ")"
      task.delay(2, function() if not bought then tag.Text = item .. ": $" .. price end end)
      return
    end
    cash.Value -= price
    bought = true
    local model = ServerStorage.Items[item]:Clone()
    model.Parent = plot
    button.Transparency = 1
    button.CanCollide = false
    tag.Parent.Enabled = false
    local dropper = model:FindFirstChild("Dropper")
    if dropper then runDropper(dropper, model:GetAttribute("Every") or 2, model:GetAttribute("Worth") or 10) end
  end)
end
print("Tycoon ready: claim the plot!")
`,
      );
    },
  },
  {
    id: 'factory',
    name: 'Factory',
    about: 'Click the mine for ore; a washer and a furnace on the belt raise its worth; the seller pays whoever mined it.',
    build(b) {
      b.baseplate();
      b.spawn(0, -24);
      const f = b.node('Model', 'Factory', 'Workspace');
      b.part('Belt', { type: 'plate', x: -18, y: 2, z: -2, sx: 34, sy: 1, sz: 4, color: Col.Black, surfaces: [0, 0, 0, 2, 0, 0] }, f);
      b.raw({ type: 'plate', x: -20, y: 1, z: -6, sx: 40, sy: 1, sz: 12, color: Col.DarkGray });
      const mine = b.part('Mine', { x: -20, y: 2, z: -3, sx: 3, sy: 9, sz: 6, color: Col.Brown }, f);
      b.node('ClickDetector', 'ClickDetector', mine, { props: { MaxActivationDistance: 40 } });
      b.part('Washer', { x: -8, y: 5, z: -3, sx: 3, sy: 6, sz: 6, color: Col.Sky, opacity: 0.5, solid: false }, f);
      b.part('Furnace', { x: 2, y: 5, z: -3, sx: 3, sy: 6, sz: 6, color: Col.Orange, opacity: 0.5, solid: false }, f);
      b.part('Seller', { x: 16, y: 2, z: -3, sx: 4, sy: 2, sz: 6, color: Col.Green }, f);
      b.script(
        'FactoryScript',
        `
-- Factory: clicking the Mine makes a lump of ore (worth 1). On the belt it passes the Washer (+2)
-- and the Furnace (x2); the Seller sells it for the player who mined it.
${STATS}${LABEL}
local RunService = game:GetService("RunService")
local Debris = game:GetService("Debris")
local f = workspace.Factory
Players.PlayerAdded:Connect(function(plr) stats(plr, "Money") end)
for _, plr in Players:GetPlayers() do stats(plr, "Money") end

label(f.Mine, "Click to mine")
label(f.Washer, "Washer +2")
label(f.Furnace, "Furnace x2")
label(f.Seller, "Seller")

local lumps = {}
f.Mine.ClickDetector.MouseClick:Connect(function(plr)
  local ore = Instance.new("Part")
  ore.Name = "Lump"
  ore.Size = Vector3.new(1.2, 1.2, 1.2)
  ore.Color = Color3.fromRGB(110, 90, 80)
  ore.Anchored = false
  ore.Position = f.Belt.Position + Vector3.new(-f.Belt.Size.X / 2 + 4, 2, 0)
  ore:SetAttribute("Worth", 1)
  ore:SetAttribute("Owner", plr.UserId)
  ore.Parent = workspace
  lumps[ore] = true
  Debris:AddItem(ore, 30)
end)

RunService.Heartbeat:Connect(function()
  local c, half = f.Belt.Position, f.Belt.Size / 2
  for ore in lumps do
    if ore.Parent == nil then lumps[ore] = nil continue end
    local p = ore.Position
    if math.abs(p.X - c.X) < half.X + 0.5 and math.abs(p.Z - c.Z) < half.Z + 0.5 and p.Y < c.Y + 3 then
      ore.AssemblyLinearVelocity = Vector3.new(6, ore.AssemblyLinearVelocity.Y, 0)
    end
  end
end)

local function station(part, name, apply, color)
  part.Touched:Connect(function(hit)
    if not lumps[hit] or hit:GetAttribute(name) then return end
    hit:SetAttribute(name, true)
    hit:SetAttribute("Worth", apply(hit:GetAttribute("Worth")))
    hit.Color = color
  end)
end
station(f.Washer, "Washed", function(w) return w + 2 end, Color3.fromRGB(150, 200, 255))
station(f.Furnace, "Smelted", function(w) return w * 2 end, Color3.fromRGB(255, 170, 60))

f.Seller.Touched:Connect(function(hit)
  if not lumps[hit] then return end
  lumps[hit] = nil
  local plr = Players:GetPlayerByUserId(hit:GetAttribute("Owner"))
  if plr then plr.leaderstats.Money.Value += hit:GetAttribute("Worth") end
  hit:Destroy()
end)
`,
      );
    },
  },
  {
    id: 'morphs',
    name: 'Morph pads',
    about: 'Step on a pad to change your look (colours, face, shirt, hat); the white pad changes you back.',
    build(b) {
      b.baseplate();
      b.spawn(0, -16);
      const pads = b.node('Folder', 'Morphs', 'Workspace');
      const colors = [Col.Red, Col.Blue, Col.Green, Col.Black];
      ['Knight', 'Astronaut', 'Zombie', 'Ninja'].forEach((n, i) => b.part(n, { type: 'plate', x: -14 + i * 7, y: 1, z: -4, sx: 4, sy: 1, sz: 4, color: colors[i] }, pads));
      b.part('Reset', { type: 'plate', x: 14, y: 1, z: -4, sx: 4, sy: 1, sz: 4, color: Col.White }, pads);
      b.script(
        'MorphScript',
        `
-- Morph pads: each pad applies a HumanoidDescription. Faces, shirts and hats are the game's ids
-- (game:GetService("Appearance") lists them).
${LABEL}
local Players = game:GetService("Players")
local Appearance = game:GetService("Appearance")
local hats, faces, shirts = Appearance:GetHats(), Appearance:GetFaces(), Appearance:GetShirts()
local function pick(list, i) return list[((i - 1) % math.max(#list, 1)) + 1] or "" end

local function look(t)
  local d = Instance.new("HumanoidDescription")
  for k, v in t do d[k] = v end
  return d
end
local grey, white = Color3.fromRGB(163, 162, 165), Color3.fromRGB(242, 243, 243)
local MORPHS = {
  Knight = look({ HeadColor = grey, TorsoColor = grey, LeftArmColor = grey, RightArmColor = grey, LeftLegColor = grey, RightLegColor = grey, Hat = pick(hats, 1), Face = pick(faces, 2) }),
  Astronaut = look({ HeadColor = white, TorsoColor = white, LeftArmColor = white, RightArmColor = white, LeftLegColor = white, RightLegColor = white, Hat = pick(hats, 2), Shirt = pick(shirts, 1) }),
  Zombie = look({ HeadColor = Color3.fromRGB(120, 160, 90), LeftArmColor = Color3.fromRGB(120, 160, 90), RightArmColor = Color3.fromRGB(120, 160, 90), TorsoColor = Color3.fromRGB(90, 70, 60), Face = pick(faces, 3), Hat = "none" }),
  Ninja = look({ HeadColor = Color3.fromRGB(30, 30, 30), TorsoColor = Color3.fromRGB(30, 30, 30), LeftArmColor = Color3.fromRGB(30, 30, 30), RightArmColor = Color3.fromRGB(30, 30, 30), LeftLegColor = Color3.fromRGB(30, 30, 30), RightLegColor = Color3.fromRGB(30, 30, 30), Hat = pick(hats, 3) }),
}

local busy = {}
local function onPad(pad, apply)
  pad.Touched:Connect(function(hit)
    local hum = hit.Parent:FindFirstChild("Humanoid")
    if not hum or busy[hum] then return end
    busy[hum] = true
    apply(hum, hit.Parent)
    task.delay(1, function() busy[hum] = nil end)
  end)
end

for name, d in MORPHS do
  label(workspace.Morphs[name], name)
  onPad(workspace.Morphs[name], function(hum) hum:ApplyDescription(d) end)
end
label(workspace.Morphs.Reset, "Back to you")
onPad(workspace.Morphs.Reset, function(hum, char)
  local plr = Players:GetPlayerFromCharacter(char)
  if plr then hum:ApplyDescription(Players:GetHumanoidDescriptionFromUserId(plr.UserId)) end
end)
`,
      );
    },
  },
  {
    id: 'weapons',
    name: 'Custom weapons',
    about: "Two scripted tools in the StarterPack (a zapper that fires the game's bolts and a smasher that hits what is in front) and practice dummies that come back.",
    build(b) {
      b.baseplate();
      b.spawn(0, -28);
      const zap = b.node('Tool', 'Zapper', 'StarterPack', { props: { Look: 'blaster', ToolTip: 'Click to zap' } });
      b.node('Script', 'ZapScript', zap, {
        source: `-- A ranged tool: fires the game's laser bolt toward the mouse (the bolt does the damage).
local tool = script.Parent
local Weapons = game:GetService("Weapons")
local ready = true
tool.Activated:Connect(function()
  if not ready then return end
  ready = false
  local char = tool.Parent
  local plr = game.Players:GetPlayerFromCharacter(char)
  local head = char and char:FindFirstChild("Head")
  if plr and head then
    local aim = plr:GetMouse().Hit.Position
    local dir = aim - head.Position
    Weapons:Fire(Enum.ProjectileKind.Bolt, head.Position + dir.Unit * 2, dir, char, Color3.fromRGB(80, 200, 255))
  end
  task.wait(0.3)
  ready = true
end)
`,
      });
      const smash = b.node('Tool', 'Smasher', 'StarterPack', { props: { Look: 'sword', ToolTip: 'Hits what is in front of you' } });
      b.node('Script', 'SmashScript', smash, {
        source: `-- A melee tool: on a click, every humanoid within reach in front takes damage and is knocked back.
local tool = script.Parent
local ready = true
tool.Activated:Connect(function()
  if not ready then return end
  ready = false
  local char = tool.Parent
  local root = char and char:FindFirstChild("HumanoidRootPart")
  if root then
    for _, model in workspace:GetChildren() do
      local hum = model:FindFirstChild("Humanoid")
      local other = model:FindFirstChild("HumanoidRootPart")
      if hum and other and model ~= char then
        local to = other.Position - root.Position
        if to.Magnitude < 7 and to.Unit:Dot(root.CFrame.LookVector) > 0.3 then
          hum:TakeDamage(30)
        end
      end
    end
  end
  task.wait(0.5)
  ready = true
end)
`,
      });
      b.script(
        'Dummies',
        `
-- Practice dummies: three NPCs that stand still and come back 3 seconds after they fall.
local Npcs = game:GetService("Npcs")
local spots = { Vector3.new(-10, 1, -10), Vector3.new(0, 1, -14), Vector3.new(10, 1, -10) }
local function dummy(at)
  local npc = Npcs:Spawn({ Name = "Dummy", Position = at, Behavior = Enum.NpcBehavior.Passive, MaxHealth = 100 })
  npc.Humanoid.Died:Connect(function()
    task.wait(3)
    npc:Destroy()
    dummy(at)
  end)
end
for _, at in spots do dummy(at) end
`,
      );
    },
  },
  {
    id: 'vehicle',
    name: 'Hovercraft',
    about: 'A scripted vehicle: sit in the seat, W/S for speed, A/D to turn; it floats over whatever is below.',
    build(b) {
      b.baseplate(192);
      b.spawn(0, -18);
      const craft = b.node('Model', 'Hovercraft', 'Workspace');
      b.part('Hull', { type: 'plate', x: -3, y: 8, z: -6, sx: 6, sy: 1, sz: 8, color: Col.Blue, anchored: false }, craft);
      b.part('DriverSeat', { x: -1, y: 9, z: -2, sx: 2, sy: 2, sz: 2, color: Col.Black, anchored: false, kind: 'seat' as SpecialKind, props: { mode: 'none' } }, craft);
      b.raw({ x: -3, y: 9, z: -6, sx: 6, sy: 1, sz: 1, color: Col.Yellow, anchored: false });
      b.raw({ type: 'slope', x: 0, y: 3, z: 20, sx: 8, sy: 6, sz: 8, color: Col.LightGray });
      b.script(
        'HoverScript',
        `
-- Hovercraft: the seat reports the driver's keys (Throttle, Steer); the script sets the hull's
-- velocity and spin every frame and keeps it about 2.5 studs above what is under it.
local craft = workspace.Hovercraft
local hull, seat = craft.Hull, craft.DriverSeat
local RunService = game:GetService("RunService")
local params = RaycastParams.new()
params.FilterDescendantsInstances = { craft }
local speed = 0
RunService.Heartbeat:Connect(function(dt)
  if not hull.Parent then return end
  speed += (seat.Throttle * 45 - speed) * math.min(1, dt * 1.5)
  local look = hull.CFrame.LookVector
  local below = workspace:Raycast(hull.Position, Vector3.new(0, -12, 0), params)
  local lift = 0
  if below then lift = (below.Position.Y + 2.5 - hull.Position.Y) * 6 end
  hull.AssemblyLinearVelocity = Vector3.new(look.X * speed, lift, look.Z * speed)
  hull.AssemblyAngularVelocity = Vector3.new(0, -seat.Steer * 1.6, 0)
end)
`,
      );
    },
  },
  {
    id: 'npcs',
    name: 'NPCs',
    about: 'Zombies that chase you and come back, a shopkeeper with a prompt, and a pet that follows you.',
    build(b) {
      b.baseplate(192);
      b.spawn(0, -16);
      b.part('Counter', { x: 16, y: 1, z: -2, sx: 6, sy: 3, sz: 2, color: Col.Brown });
      b.script(
        'NpcScript',
        `
-- NPCs: hostile zombies that respawn, a shopkeeper with a ProximityPrompt, a pet that follows.
local Npcs = game:GetService("Npcs")
local Appearance = game:GetService("Appearance")
local faces = Appearance:GetFaces()

local green = Color3.fromRGB(120, 160, 90)
local zombieLook = Instance.new("HumanoidDescription")
zombieLook.HeadColor, zombieLook.LeftArmColor, zombieLook.RightArmColor = green, green, green
zombieLook.Face = faces[3] or ""

local function zombie(at)
  local z = Npcs:Spawn({ Name = "Zombie", Position = at, Behavior = Enum.NpcBehavior.Hostile, MaxHealth = 60, WalkSpeed = 10, Damage = 10, Appearance = zombieLook })
  z.Humanoid.Died:Connect(function()
    task.wait(5)
    z:Destroy()
    zombie(at)
  end)
end
zombie(Vector3.new(-30, 1, -30))
zombie(Vector3.new(30, 1, -30))

local shop = Npcs:Spawn({ Name = "Shopkeeper", Position = Vector3.new(19, 1, -6), Behavior = Enum.NpcBehavior.Passive })
local prompt = Instance.new("ProximityPrompt")
prompt.ActionText = "Talk"
prompt.ObjectText = "Shopkeeper"
prompt.Parent = shop.HumanoidRootPart
prompt.Triggered:Connect(function(plr)
  local h = Instance.new("Hint", workspace)
  h.Text = "Shopkeeper: Welcome, " .. plr.Name .. "! Mind the zombies."
  game:GetService("Debris"):AddItem(h, 4)
end)

local pet = Npcs:Spawn({ Name = "Pet", Position = Vector3.new(4, 1, 6), Behavior = Enum.NpcBehavior.Follow, WalkSpeed = 18 })
pet.Humanoid.MaxHealth = 1000
pet.Humanoid.Health = 1000
`,
      );
    },
  },
  {
    id: 'obby',
    name: 'Obstacle course',
    about: 'Jump from platform to platform over lava; checkpoints keep your stage on the leaderboard and respawn you there.',
    build(b) {
      b.baseplate(192, Col.DarkGray);
      b.spawn(0, 0);
      b.raw({ type: 'plate', x: -40, y: 1, z: 6, sx: 80, sy: 1, sz: 60, color: Col.Red, kind: 'lava' as SpecialKind });
      const cps = b.node('Folder', 'Checkpoints', 'Workspace');
      let z = 10;
      for (let i = 1; i <= 12; i++) {
        const x = Math.round(Math.sin(i * 0.9) * 8);
        const checkpoint = i % 4 === 0;
        if (checkpoint) b.part(`Stage${i / 4}`, { type: 'plate', x: x - 2, y: 2 + i, z, sx: 5, sy: 1, sz: 5, color: Col.Lime }, cps, { Stage: i / 4 });
        else b.raw({ type: 'plate', x, y: 2 + i, z, sx: 3, sy: 1, sz: 3, color: [Col.Blue, Col.Yellow, Col.Purple][i % 3] });
        z += 5;
      }
      b.part('Finish', { type: 'plate', x: -3, y: 16, z, sx: 6, sy: 1, sz: 6, color: Col.Yellow });
      b.script(
        'ObbyScript',
        `
-- Obstacle course: touching a checkpoint saves your stage (leaderstats); after a fall into the lava
-- you come back on your last checkpoint. The finish pad shows a message.
${STATS}
local cps = workspace.Checkpoints
local stageOf = {}
local function setup(plr)
  stats(plr, "Stage", 0)
  plr.CharacterAdded:Connect(function(char)
    local s = plr.leaderstats.Stage.Value
    local cp = s > 0 and cps:FindFirstChild("Stage" .. s)
    if cp then
      task.wait()
      char:PivotTo(cp.CFrame + Vector3.new(0, 3, 0))
    end
  end)
end
Players.PlayerAdded:Connect(setup)
for _, plr in Players:GetPlayers() do setup(plr) end

for _, cp in cps:GetChildren() do
  cp.Touched:Connect(function(hit)
    local plr = Players:GetPlayerFromCharacter(hit.Parent)
    if not plr then return end
    local stage = plr.leaderstats.Stage
    local n = cp:GetAttribute("Stage")
    if n > stage.Value then
      stage.Value = n
      cp.BrickColor = BrickColor.new("Bright green")
    end
  end)
end

local done = {}
workspace.Finish.Touched:Connect(function(hit)
  local plr = Players:GetPlayerFromCharacter(hit.Parent)
  if not plr or done[plr] then return end
  done[plr] = true
  local m = Instance.new("Message", workspace)
  m.Text = plr.Name .. " finished the course!"
  game:GetService("Debris"):AddItem(m, 4)
end)
`,
      );
    },
  },
];

/**
 * Open an example as the level (insert false: replaces it, off the undo history) or add it to the
 * level beside what is there (bricks as one undo step; its scripts join the tree).
 */
export function buildExample(ex: Example, session: EditSession, insert: boolean) {
  const b = new Builder();
  ex.build(b);
  b.world.tree = b.tree;
  if (!insert) {
    session.loadFrom(b.world);
    return;
  }
  const w = session.world;
  // beside the level: past its +X edge
  let maxX = -Infinity;
  for (const x of w.bricks.values()) maxX = Math.max(maxX, x.x + 64);
  const dx = Number.isFinite(maxX) ? Math.ceil(maxX / 8) * 8 + 16 : 0;
  const ids = new Map<number, number>();
  const datas = [...b.world.bricks.values()];
  const made = session.batch(datas.map(({ id: _id, ...d }) => ({ ...d, x: d.x + dx })));
  datas.forEach((d, i) => ids.set(d.id, made[i].id));
  let next = nextTreeId(w.tree);
  for (const n of b.tree) {
    const id = n.ref ? ids.get(n.id)! : next++;
    ids.set(n.id, id);
  }
  for (const n of b.tree) {
    const c: ScriptNode = { ...JSON.parse(JSON.stringify(n)), id: ids.get(n.id)!, parent: typeof n.parent === 'number' ? ids.get(n.parent)! : n.parent };
    if (c.part) c.part = { ...c.part, x: c.part.x + dx };
    w.tree.push(c);
  }
  session.touch();
}
