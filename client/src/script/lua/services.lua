-- Octabrix script runtime, part 4: the DataModel (game) and its services.

local RT = RT
local T = RT.types
local Vector3, CFrame, Color3, Enum = T.Vector3, T.CFrame, T.Color3, T.Enum
local data, make, cls, classes = RT.data, RT.make, RT.defclass, RT.classes
local typeof = RT.typeof
local type, tostring, tonumber, pairs, ipairs, setmetatable, error = type, tostring, tonumber, pairs, ipairs, setmetatable, error
local max, min, floor = math.max, math.min, math.floor

local services = {}
RT.services = services

local function service(name, super, def)
  def = def or {}
  def.service = true
  cls(name, super or 'Instance', def)
end

-- ---------------------------------------------------------------- DataModel
service('ServiceProvider', 'Instance', { abstract = true })
service('DataModel', 'ServiceProvider', {
  props = {
    PlaceId = { t = 'int', ro = true, get = function() return 0 end },
    GameId = { t = 'int', ro = true, get = function() return 0 end },
    JobId = { t = 'string', ro = true, get = function() return RT.jobId or '' end },
    CreatorId = { t = 'int', ro = true, get = function() return 0 end },
    Workspace = { t = 'Instance', ro = true, get = function() return services.Workspace end },
    Lighting = { t = 'Instance', ro = true, get = function() return services.Lighting end },
  },
  events = { 'Close' },
  methods = {
    GetService = function(self, name)
      local s = services[tostring(name)]
      if not s then error('\'' .. tostring(name) .. '\' is not a valid Service name', 2) end
      return s
    end,
    FindService = function(self, name) return services[tostring(name)] end,
    IsLoaded = function() return true end,
    BindToClose = function(self, fn) RT.signalOf(self, data[self], 'Close'):Connect(fn) end,
  },
})
classes.DataModel.methods.service = classes.DataModel.methods.GetService

-- ---------------------------------------------------------------- Workspace
service('Workspace', 'Model', {
  props = {
    Gravity = { t = 'number', default = 196.2, min = 0, max = 1000, changed = function(_, _, _, v) RT.emit({ 'world', 'Gravity', v }) end },
    CurrentCamera = { t = 'Instance', nilable = true, get = function() return RT.camera end, set = function() end },
    DistributedGameTime = { t = 'number', ro = true, get = function() return RT.now() end },
    FallenPartsDestroyHeight = { t = 'number', default = -80 },
  },
  methods = {
    Raycast = function(self, origin, dir, params) return RT.raycast(origin, dir, params) end,
    FindPartOnRay = function(self, ray, ignore)
      local params = T.RaycastParams.new()
      if ignore then params.FilterDescendantsInstances = { ignore } end
      local r = RT.raycast(ray.Origin, ray.Direction, params)
      if r then return r.Instance, r.Position, r.Normal, r.Material end
      return nil, ray.Origin + ray.Direction, Vector3.zero, Enum.Material.Plastic
    end,
    FindPartOnRayWithIgnoreList = function(self, ray, list)
      local params = T.RaycastParams.new()
      params.FilterDescendantsInstances = list or {}
      local r = RT.raycast(ray.Origin, ray.Direction, params)
      if r then return r.Instance, r.Position, r.Normal, r.Material end
      return nil, ray.Origin + ray.Direction, Vector3.zero, Enum.Material.Plastic
    end,
    GetPartBoundsInBox = function(self, c, size, params) return RT.partsInBox(c, size, params) end,
    GetPartBoundsInRadius = function(self, p, r, params) return RT.partsInRadius(p, r, params) end,
    GetPartsInPart = function(self, part, params) return RT.partsInBox(part.CFrame, part.Size, params, part) end,
    FindPartsInRegion3 = function(self, region, ignore, maxn)
      return RT.partsInBox(region.CFrame, region.Size, nil)
    end,
    GetServerTimeNow = function() return RT.now() end,
    GetRealPhysicsFPS = function() return 60 end,
  },
})
classes.Workspace.shown = function() return false end

-- ---------------------------------------------------------------- containers
service('ReplicatedStorage')
service('ReplicatedFirst')
service('ServerStorage')
service('ServerScriptService')
service('StarterPack')
service('StarterGui', 'Instance', { methods = { SetCore = function() end, GetCore = function() return nil end, SetCoreGuiEnabled = function(self, kind, on) RT.emit({ 'coregui', tostring(kind), on and true or false }) end } })
service('StarterPlayer', 'Instance', {
  props = {
    CharacterWalkSpeed = { t = 'number', default = 16 },
    CharacterJumpPower = { t = 'number', default = 50 },
  },
})
cls('StarterPlayerScripts', 'Instance', { creatable = false })
cls('StarterCharacterScripts', 'Instance', { creatable = false })
service('Teams', 'Instance', { methods = { GetTeams = function(self) return self:GetChildren() end } })
service('SoundService', 'Instance', {
  methods = {
    PlayLocalSound = function(self, sound) if sound then sound:Play() end end,
  },
})
service('Chat', 'Instance', {
  methods = { Chat = function(self, part, text) RT.emit({ 'bubble', data[part] and data[part].id or 0, tostring(text) }) end },
})
service('PhysicsService', 'Instance', {
  methods = {
    RegisterCollisionGroup = function() end,
    CollisionGroupSetCollidable = function() end,
    CreateCollisionGroup = function() end,
  },
})

-- ---------------------------------------------------------------- Lighting
service('Lighting', 'Instance', {
  props = {
    ClockTime = { t = 'number', default = 14, changed = function(_, d, _, v)
      v = v % 24
      d.props.ClockTime = v
      RT.emit({ 'world', 'ClockTime', v })
    end },
    TimeOfDay = { t = 'string',
      get = function(_, d)
        local t = d.props.ClockTime
        local h = floor(t)
        local m = floor((t - h) * 60)
        local s = floor(((t - h) * 60 - m) * 60)
        return string.format('%02d:%02d:%02d', h, m, s)
      end,
      set = function(inst, _, v)
        local h, m, s = tostring(v):match('^(%d+):?(%d*):?(%d*)')
        inst.ClockTime = (tonumber(h) or 0) + (tonumber(m) or 0) / 60 + (tonumber(s) or 0) / 3600
      end },
    Brightness = { t = 'number', default = 2 },
    Ambient = { t = 'Color3', default = function() return Color3.new(0.5, 0.5, 0.5) end },
    OutdoorAmbient = { t = 'Color3', default = function() return Color3.new(0.5, 0.5, 0.5) end },
    FogEnd = { t = 'number', default = 100000 },
    FogStart = { t = 'number', default = 0 },
    FogColor = { t = 'Color3', default = function() return Color3.new(0.75, 0.75, 0.75) end },
    GlobalShadows = { t = 'bool', default = true },
    -- the level's sky by id (the Sky choices of Level Settings)
    Sky = { t = 'string', default = '', changed = function(_, _, _, v) RT.emit({ 'world', 'Sky', v }) end },
  },
  methods = {
    GetMinutesAfterMidnight = function(self) return data[self].props.ClockTime * 60 end,
    SetMinutesAfterMidnight = function(self, m) self.ClockTime = (tonumber(m) or 0) / 60 end,
  },
})

-- ---------------------------------------------------------------- RunService
service('RunService', 'Instance', {
  events = { 'Heartbeat', 'Stepped', 'RenderStepped', 'PreSimulation', 'PostSimulation', 'PreRender' },
  methods = {
    IsServer = function() return RT.role == 'server' end,
    IsClient = function() return RT.role == 'client' end,
    IsStudio = function() return RT.offline == true end,
    IsRunning = function() return true end,
    IsRunMode = function() return true end,
    BindToRenderStep = function(self, name, prio, fn)
      RT.renderBinds = RT.renderBinds or {}
      RT.renderBinds[tostring(name)] = { prio = tonumber(prio) or 0, fn = fn, script = RT.currentScript() }
    end,
    UnbindFromRenderStep = function(self, name) if RT.renderBinds then RT.renderBinds[tostring(name)] = nil end end,
  },
})

-- ---------------------------------------------------------------- Debris
service('Debris', 'Instance', {
  props = { MaxItems = { t = 'int', default = 1000 } },
  methods = {
    AddItem = function(self, inst, life)
      life = tonumber(life) or 10
      RT.after(life, function() if data[inst] and not data[inst].destroyed then RT.destroy(inst) end end)
    end,
  },
})
classes.Debris.methods.addItem = classes.Debris.methods.AddItem

-- ---------------------------------------------------------------- TweenService
cls('TweenBase', 'Instance', { abstract = true, events = { 'Completed' } })
cls('Tween', 'TweenBase', {
  creatable = false,
  props = {
    TweenInfo = { t = 'TweenInfo', ro = true, get = function(_, d) return d.props._info end },
    Instance = { t = 'Instance', ro = true, get = function(_, d) return d.props._target end },
    PlaybackState = { t = 'Enum.PlaybackState', ro = true, get = function(_, d) return d.props._state or Enum.PlaybackState.Begin end },
  },
  methods = {
    Play = function(self) RT.tweenPlay(self) end,
    Pause = function(self) RT.tweenStop(self, Enum.PlaybackState.Paused) end,
    Cancel = function(self) RT.tweenStop(self, Enum.PlaybackState.Cancelled) end,
  },
})
local running = {}   -- tween -> state
function RT.tweenPlay(tw)
  local d = data[tw]
  local target, goals = d.props._target, d.props._goals
  if not data[target] then return end
  local st = running[tw]
  if st and d.props._state == Enum.PlaybackState.Paused then
    d.props._state = Enum.PlaybackState.Playing
    st.paused = false
    return
  end
  -- (another tween of the same properties stops)
  for other, os in pairs(running) do
    if os.target == target and other ~= tw then
      for k in pairs(goals) do
        if os.goals[k] ~= nil then RT.tweenStop(other, Enum.PlaybackState.Cancelled) break end
      end
    end
  end
  local from = {}
  for k in pairs(goals) do from[k] = target[k] end
  running[tw] = { target = target, goals = goals, from = from, t = -d.props._info.DelayTime, rep = 0, back = false }
  d.props._state = Enum.PlaybackState.Playing
end
function RT.tweenStop(tw, state)
  local d = data[tw]
  if not running[tw] then return end
  if state == Enum.PlaybackState.Paused then
    running[tw].paused = true
    d.props._state = state
    return
  end
  running[tw] = nil
  d.props._state = state
  local s = d.signals.Completed
  if s then s:Fire(state) end
end
--- Advance every running tween (each frame, before the scripts' waits resume).
function RT.stepTweens(dt)
  for tw, st in pairs(running) do
    local d = data[tw]
    local target = st.target
    if not d or not data[target] or data[target].destroyed then
      running[tw] = nil
    elseif not st.paused then
      local info = d.props._info
      st.t = st.t + dt
      if st.t >= 0 then
        local dur = math.max(info.Time, 1e-6)
        local u = math.min(1, st.t / dur)
        local e = RT.ease(info.EasingStyle, info.EasingDirection, st.back and 1 - u or u)
        local ok, err = pcall(function()
          for k, goal in pairs(st.goals) do target[k] = RT.lerpValue(st.from[k], goal, e) end
        end)
        if not ok then
          RT.out('warn', 'Tween stopped: ' .. tostring(err), '')
          running[tw] = nil
        elseif u >= 1 then
          if info.Reverses and not st.back then
            st.back = true
            st.t = 0
          elseif info.RepeatCount < 0 or st.rep < info.RepeatCount then
            st.rep = st.rep + 1
            st.back = false
            st.t = 0
          else
            RT.tweenStop(tw, Enum.PlaybackState.Completed)
          end
        end
      end
    end
  end
end
service('TweenService', 'Instance', {
  methods = {
    Create = function(self, inst, info, goals)
      if not RT.isInst(inst) then error('TweenService:Create: Instance expected', 2) end
      if not RT.isTweenInfo(info) then error('TweenService:Create: TweenInfo expected', 2) end
      if type(goals) ~= 'table' then error('TweenService:Create: a table of goal properties expected', 2) end
      local tw = make('Tween')
      local d = data[tw]
      d.props._target, d.props._info = inst, info
      local g = {}
      for k, v in pairs(goals) do
        local cur = inst[k]   -- (errors if not a property)
        if typeof(cur) ~= typeof(v) and not (type(cur) == 'number' and type(v) == 'number') then
          error('TweenService:Create property named \'' .. tostring(k) .. '\' cannot be tweened due to type mismatch (property is a \'' .. typeof(cur) .. '\', but given type is \'' .. typeof(v) .. '\')', 2)
        end
        g[k] = v
      end
      d.props._goals = g
      return tw
    end,
    GetValue = function(self, alpha, style, dir) return RT.ease(style, dir, alpha) end,
  },
})

-- ---------------------------------------------------------------- CollectionService
service('CollectionService', 'Instance', {
  methods = {
    AddTag = function(self, inst, tag) RT.addTag(inst, tostring(tag)) end,
    RemoveTag = function(self, inst, tag) RT.removeTag(inst, tostring(tag)) end,
    HasTag = function(self, inst, tag) return data[inst] and data[inst].tags[tostring(tag)] == true or false end,
    GetTagged = function(self, tag) return RT.getTagged(tostring(tag)) end,
    GetTags = function(self, inst) return inst:GetTags() end,
    GetInstanceAddedSignal = function(self, tag) return RT.tagSignal(tostring(tag), 'added') end,
    GetInstanceRemovedSignal = function(self, tag) return RT.tagSignal(tostring(tag), 'removed') end,
  },
})

-- ---------------------------------------------------------------- HttpService (no web access: JSON and ids only)
service('HttpService', 'Instance', {
  props = { HttpEnabled = { t = 'bool', ro = true, get = function() return false end } },
  methods = {
    JSONEncode = function(self, v) return RT.json.encode(RT.toPlain(v)) end,
    JSONDecode = function(self, s) return RT.json.decode(s) end,
    GenerateGUID = function(self, braces)
      local h = '0123456789ABCDEF'
      local function r(n)
        local t = {}
        for i = 1, n do local k = math.random(16) t[i] = h:sub(k, k) end
        return table.concat(t)
      end
      local g = r(8) .. '-' .. r(4) .. '-4' .. r(3) .. '-' .. r(4) .. '-' .. r(12)
      if braces == false then return g end
      return '{' .. g .. '}'
    end,
    UrlEncode = function(self, s) return (tostring(s):gsub('[^%w%-_%.~]', function(c) return string.format('%%%02X', c:byte()) end)) end,
    GetAsync = function() error('HttpService is not available: scripts have no web access', 2) end,
    PostAsync = function() error('HttpService is not available: scripts have no web access', 2) end,
    RequestAsync = function() error('HttpService is not available: scripts have no web access', 2) end,
  },
})

-- ---------------------------------------------------------------- DataStoreService (kept while the game runs)
-- No saving between games: a store lives as long as this game (offline: until play stops; online:
-- while the lobby is open). Scripts written for saving keep working within a game.
cls('GlobalDataStore', 'Instance', {
  creatable = false,
  methods = {
    GetAsync = function(self, key) local v = data[self].props._store[tostring(key)] return v end,
    SetAsync = function(self, key, value) data[self].props._store[tostring(key)] = value end,
    UpdateAsync = function(self, key, fn)
      local st = data[self].props._store
      local nv = fn(st[tostring(key)])
      if nv ~= nil then st[tostring(key)] = nv end
      return nv
    end,
    IncrementAsync = function(self, key, n)
      local st = data[self].props._store
      local v = (tonumber(st[tostring(key)]) or 0) + (tonumber(n) or 1)
      st[tostring(key)] = v
      return v
    end,
    RemoveAsync = function(self, key)
      local st = data[self].props._store
      local v = st[tostring(key)]
      st[tostring(key)] = nil
      return v
    end,
  },
})
local stores = {}
service('DataStoreService', 'Instance', {
  methods = {
    GetDataStore = function(self, name, scope)
      local k = tostring(name) .. '/' .. tostring(scope or 'global')
      if not stores[k] then
        local s = make('GlobalDataStore')
        data[s].props.Name = tostring(name)
        data[s].props._store = {}
        stores[k] = s
        if not RT.warnedStore then
          RT.warnedStore = true
          RT.out('info', 'DataStoreService: data is kept only while this game runs (nothing is saved for later games).', '')
        end
      end
      return stores[k]
    end,
    GetGlobalDataStore = function(self) return self:GetDataStore('global') end,
    GetOrderedDataStore = function(self, name, scope) return self:GetDataStore(name, scope) end,
  },
})

-- ---------------------------------------------------------------- MarketplaceService (nothing to buy)
service('MarketplaceService', 'Instance', {
  methods = {
    UserOwnsGamePassAsync = function() return false end,
    PlayerOwnsAsset = function() return false end,
    PromptGamePassPurchase = function() end,
    PromptProductPurchase = function() end,
    PromptPurchase = function() end,
  },
})

-- ---------------------------------------------------------------- PathfindingService
-- Paths are worked out by the game's own NPC walker when a humanoid is told to MoveTo; a Path here
-- gives the straight line (start, goal), so scripts written for paths still walk their NPCs there.
cls('Path', 'Instance', {
  creatable = false,
  props = { Status = { t = 'string', ro = true, get = function(_, d) return d.props._status or 'NoPath' end } },
  events = { 'Blocked' },
  methods = {
    ComputeAsync = function(self, a, b)
      local d = data[self]
      d.props._wps = { a, b }
      d.props._status = 'Success'
    end,
    GetWaypoints = function(self)
      local out = {}
      for i, p in ipairs(data[self].props._wps or {}) do
        out[i] = setmetatable({ Position = p, Action = 'Walk' }, { __type = 'PathWaypoint' })
      end
      return out
    end,
  },
})
service('PathfindingService', 'Instance', {
  methods = { CreatePath = function() return make('Path') end },
})

-- ---------------------------------------------------------------- UserInputService and ContextActionService (client)
service('UserInputService', 'Instance', {
  props = {
    TouchEnabled = { t = 'bool', ro = true, get = function() return RT.input and RT.input.touch or false end },
    KeyboardEnabled = { t = 'bool', ro = true, get = function() return RT.input and RT.input.keyboard ~= false end },
    MouseEnabled = { t = 'bool', ro = true, get = function() return RT.input and RT.input.mouse ~= false end },
    GamepadEnabled = { t = 'bool', ro = true, get = function() return RT.input and RT.input.gamepad or false end },
    MouseBehavior = { t = 'any', default = 'Default' },
    MouseIconEnabled = { t = 'bool', default = true },
  },
  events = { 'InputBegan', 'InputEnded', 'InputChanged', 'TouchTap', 'JumpRequest' },
  methods = {
    IsKeyDown = function(self, key) return RT.keysDown and RT.keysDown[key.Name] == true or false end,
    IsMouseButtonPressed = function(self, b) return RT.keysDown and RT.keysDown[b.Name] == true or false end,
    GetMouseLocation = function() return T.Vector2.new(RT.mouseX or 0, RT.mouseY or 0) end,
    GetKeysPressed = function()
      local out = {}
      for k, on in pairs(RT.keysDown or {}) do if on then out[#out + 1] = { KeyCode = Enum.KeyCode[k] } end end
      return out
    end,
  },
})
service('ContextActionService', 'Instance', {
  methods = {
    BindAction = function(self, name, fn, touchButton, ...)
      RT.actions = RT.actions or {}
      RT.actions[tostring(name)] = { fn = fn, keys = { ... }, script = RT.currentScript() }
    end,
    UnbindAction = function(self, name) if RT.actions then RT.actions[tostring(name)] = nil end end,
  },
})

-- ---------------------------------------------------------------- Octabrix services
-- Appearance: the catalogue's ids, for HumanoidDescription (faces, hats, shirts) and Tool.Look.
service('Appearance', 'Instance', {
  methods = {
    GetFaces = function() return RT.catalog and RT.catalog.faces or {} end,
    GetHats = function() return RT.catalog and RT.catalog.hats or {} end,
    GetShirts = function() return RT.catalog and RT.catalog.prints or {} end,
    GetToolLooks = function() return RT.catalog and RT.catalog.tools or {} end,
    GetEmotes = function() return RT.catalog and RT.catalog.emotes or {} end,
  },
})
-- Npcs: figures the game walks and fights with (its NPC system). Spawn returns the NPC's Model.
service('Npcs', 'Instance', {
  methods = {
    Spawn = function(self, info) return RT.spawnNpc(info or {}) end,
    GetAll = function() return RT.allNpcs() end,
  },
})
-- Weapons: the game's own shots (laser bolts, rockets), with their looks, sounds and damage rules.
service('Weapons', 'Instance', {
  methods = {
    Fire = function(self, kind, origin, direction, owner, color)
      local k = RT.enumItem('ProjectileKind', kind)
      if not k then error('Weapons:Fire: kind is Enum.ProjectileKind.Bolt or Rocket', 2) end
      if not RT.isV3(origin) or not RT.isV3(direction) then error('Weapons:Fire: origin and direction are Vector3s', 2) end
      local o = owner and data[owner] and data[owner].id or 0
      RT.emit({ 'fire', k.Name, origin.X, origin.Y, origin.Z, direction.X, direction.Y, direction.Z, o, color and RT.wire(color) or RT.NULL })
    end,
  },
})

-- ---------------------------------------------------------------- the tree itself
function RT.buildServices()
  local game = make('DataModel')
  data[game].props.Name = 'Game'
  RT.game = game
  local order = { 'Workspace', 'Players', 'Lighting', 'ReplicatedFirst', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage',
    'StarterGui', 'StarterPack', 'StarterPlayer', 'Teams', 'SoundService', 'Chat', 'RunService', 'Debris', 'TweenService',
    'CollectionService', 'HttpService', 'DataStoreService', 'MarketplaceService', 'PathfindingService', 'UserInputService',
    'ContextActionService', 'PhysicsService', 'Appearance', 'Npcs', 'Weapons' }
  for _, name in ipairs(order) do
    local s = make(name)
    data[s].props.Name = name
    services[name] = s
    -- services hang under game directly (setParent refuses moving services, so set up by hand)
    local sd = data[s]
    sd.parent = game
    local gd = data[game]
    gd.children[#gd.children + 1] = s
  end
  -- StarterPlayer's two script folders
  for _, n in ipairs({ 'StarterPlayerScripts', 'StarterCharacterScripts' }) do
    local f = make(n)
    data[f].props.Name = n
    RT.setParent(f, services.StarterPlayer)
    -- (the level's tree names them as parents directly)
    services[n] = f
  end
  return game
end
