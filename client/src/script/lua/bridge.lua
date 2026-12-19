-- Octabrix script runtime, part 5: the sandbox, running scripts, players and characters, the
-- spatial index (raycasts, touches), and the two entry points the host calls:
--   __init(json)  the level and the game state       -> json {cmds, out}
--   __step(json)  one frame: dt, events, updates     -> json {cmds, out}

local RT = RT
local T = RT.types
local Vector3, CFrame, Color3, BrickColor, Enum = T.Vector3, T.CFrame, T.Color3, T.BrickColor, T.Enum
local v3, c3, cf = RT.v3, RT.c3, RT.cf
local data, make, classes, byId = RT.data, RT.make, RT.classes, RT.byId
local typeof = RT.typeof
local json = RT.json
local type, tostring, tonumber, pairs, ipairs, next, select, error, pcall, setmetatable, getmetatable, rawget, rawset, rawequal, rawlen =
  type, tostring, tonumber, pairs, ipairs, next, select, error, pcall, setmetatable, getmetatable, rawget, rawset, rawequal, rawlen
local floor, abs, min, max, sqrt, huge, cos, sin = math.floor, math.abs, math.min, math.max, math.sqrt, math.huge, math.cos, math.sin
local tinsert, tremove, tconcat, tunpack, tpack = table.insert, table.remove, table.concat, table.unpack, table.pack
local sfmt = string.format
local co_create, co_running, co_yield, co_status = coroutine.create, coroutine.running, coroutine.yield, coroutine.status
local sethook = debug.sethook

-- ---------------------------------------------------------------- commands out
local cmds = {}
-- a step sends at most this many commands (a script making things in a tight loop is cut off, with a warning)
local MAX_CMDS = 4000
local overflowed = false
function RT.emit(c)
  if #cmds >= MAX_CMDS then
    if not overflowed then
      overflowed = true
      RT.out('warn', 'Too many changes in one frame: some were left out (spread the work over frames with task.wait).', '')
    end
    return
  end
  cmds[#cmds + 1] = c
end

--- fn() after t seconds, in a runtime thread (owned by the current script, so it stops with it).
function RT.after(t, fn)
  local script = RT.currentScript()
  local co = co_create(function()
    RT.wait(t)
    fn()
  end)
  RT.threadScript[co] = script
  RT.runtimeThreads = (RT.runtimeThreads or 0) + 1
  RT.resumeThread(co)
end

-- ---------------------------------------------------------------- ids
-- Players, characters and NPCs have ids worked out from who they are (the game knows them without
-- being told); everything a script makes gets the next id of this VM's range.
local CHAR_BASE = 1 << 40
local NPC_BASE = 1 << 42
local K = { model = 0, humanoid = 1, root = 2, head = 3, torso = 4, larm = 5, rarm = 6, lleg = 7, rleg = 8, player = 15, backpack = 14, gui = 13, pscripts = 12, mouse = 11, gear = 10 }
function RT.charId(kind, key, k)
  if kind == 'p' then return CHAR_BASE + key * 16 + k end
  return NPC_BASE + (key + (1 << 30)) * 16 + k
end

-- ---------------------------------------------------------------- sandbox
local realGetmt = getmetatable
local protected = setmetatable({}, { __mode = 'k' })
for _, mt in ipairs({ RT.InstMT, RT.Connection, T.V3, realGetmt(T.Vector3.zero), realGetmt(T.CFrame.identity), realGetmt(T.Color3.new()),
  realGetmt(T.UDim2.new()), realGetmt(T.TweenInfo.new()), realGetmt(T.Random.new(1)), RT.Signal, realGetmt(T.Enum), realGetmt(T.BrickColor.new(1)),
  realGetmt(T.Vector2.zero), realGetmt(T.Ray.new()), RT.RaycastParamsMT, RT.OverlapParamsMT, realGetmt('') }) do
  if mt then protected[mt] = true end
end
local function isProtected(v)
  local mt = realGetmt(v)
  return mt ~= nil and protected[mt] == true
end
RT.isProtected = isProtected

local function copyTable(t, skip)
  local o = {}
  for k, v in pairs(t) do if not (skip and skip[k]) then o[k] = v end end
  return o
end

local sstring = copyTable(string, { dump = true })
local rawrep = string.rep
sstring.rep = function(s, n, sep)
  n = tonumber(n) or 0
  local total = #tostring(s) * n + (sep and #tostring(sep) * max(0, n - 1) or 0)
  if total > 16 * 1024 * 1024 then error('string.rep: result too large', 2) end
  return rawrep(s, n, sep)
end
sstring.split = function(s, sep)
  sep = sep or ','
  local out = {}
  if sep == '' then for i = 1, #s do out[i] = s:sub(i, i) end return out end
  local i = 1
  while true do
    local a, b = s:find(sep, i, true)
    if not a then out[#out + 1] = s:sub(i) break end
    out[#out + 1] = s:sub(i, a - 1)
    i = b + 1
  end
  return out
end
-- (method calls on strings go to the full string table; its own rep is the capped one now)
string.rep = sstring.rep
string.split = sstring.split

local stable = copyTable(table)
stable.find = function(t, v, init)
  for i = init or 1, #t do if t[i] == v then return i end end
  return nil
end
stable.create = function(n, v)
  n = tonumber(n) or 0
  if n > 10000000 then error('table.create: too large', 2) end
  local t = {}
  for i = 1, n do t[i] = v end
  return t
end
stable.clear = function(t) for k in pairs(t) do t[k] = nil end end
stable.freeze = function(t) return t end
stable.isfrozen = function() return false end
stable.clone = function(t) return copyTable(t) end
stable.getn = function(t) return #t end
stable.foreach = function(t, f) for k, v in pairs(t) do local r = f(k, v) if r ~= nil then return r end end end
stable.foreachi = function(t, f) for i, v in ipairs(t) do local r = f(i, v) if r ~= nil then return r end end end

local smath = copyTable(math)
smath.clamp = function(x, a, b) return min(max(x, a), b) end
smath.sign = function(x) return x > 0 and 1 or x < 0 and -1 or 0 end
smath.round = function(x) return floor(x + 0.5) end
smath.noise = function(x, y, z)
  -- small value noise (deterministic, -0.5..0.5)
  x, y, z = x or 0, y or 0, z or 0
  local function h(i, j, k)
    local n = sin(i * 12.9898 + j * 78.233 + k * 37.719) * 43758.5453
    return n - floor(n)
  end
  local xi, yi, zi = floor(x), floor(y), floor(z)
  local xf, yf, zf = x - xi, y - yi, z - zi
  local function s(t) return t * t * (3 - 2 * t) end
  local u, v, w = s(xf), s(yf), s(zf)
  local function lerp(a, b, t) return a + (b - a) * t end
  local c = lerp(lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), u), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w)
  return c - 0.5
end
smath.lerp = function(a, b, t) return a + (b - a) * t end

local bit32 = {
  band = function(...) local r = 0xFFFFFFFF for i = 1, select('#', ...) do r = r & select(i, ...) end return r & 0xFFFFFFFF end,
  bor = function(...) local r = 0 for i = 1, select('#', ...) do r = r | select(i, ...) end return r & 0xFFFFFFFF end,
  bxor = function(...) local r = 0 for i = 1, select('#', ...) do r = r ~ select(i, ...) end return r & 0xFFFFFFFF end,
  bnot = function(x) return (~x) & 0xFFFFFFFF end,
  lshift = function(x, n) return (x << n) & 0xFFFFFFFF end,
  rshift = function(x, n) return (x & 0xFFFFFFFF) >> n end,
  arshift = function(x, n) x = x & 0xFFFFFFFF if x >= 0x80000000 then x = x - 0x100000000 end return (x >> n) & 0xFFFFFFFF end,
  btest = function(a, b) return (a & b) ~= 0 end,
  extract = function(x, f, w) w = w or 1 return (x >> f) & ((1 << w) - 1) end,
}

local sos = { clock = os.clock, time = os.time, date = function(f, t) if type(f) == 'string' and f:find('%%[^aAbBcdHIjmMpSUwWxXyYZ%%]') then error('os.date: unsupported format', 2) end return os.date(f, t) end, difftime = os.difftime }

-- coroutines made by scripts count against the same budget
local scoroutine = copyTable(coroutine)
scoroutine.create = function(f)
  local co = co_create(f)
  RT.threadScript[co] = RT.currentScript()
  sethook(co, RT.hook, '', RT.HOOK_EVERY)
  return co
end
scoroutine.wrap = function(f)
  local co = scoroutine.create(f)
  return function(...)
    local r = tpack(coroutine.resume(co, ...))
    if not r[1] then error(r[2], 0) end
    return tunpack(r, 2, r.n)
  end
end
scoroutine.resume = function(co, ...)
  local r = tpack(coroutine.resume(co, ...))
  if not r[1] and RT.isTimedOut() then error(RT.TIMEOUT, 0) end
  return tunpack(r, 1, r.n)
end

local function spcall(f, ...)
  local r = tpack(pcall(f, ...))
  if not r[1] and RT.isTimedOut() then error(RT.TIMEOUT, 0) end
  return tunpack(r, 1, r.n)
end
local function sxpcall(f, h, ...)
  local r = tpack(xpcall(f, h, ...))
  if not r[1] and RT.isTimedOut() then error(RT.TIMEOUT, 0) end
  return tunpack(r, 1, r.n)
end

local function toStr(...)
  local n = select('#', ...)
  local t = {}
  for i = 1, n do t[i] = tostring((select(i, ...))) end
  return tconcat(t, ' ')
end
local function curName() local s = RT.currentScript() return s and RT.fullName(s) or '' end

local task = {
  wait = function(t) return RT.wait(t) end,
  spawn = function(f, ...)
    if type(f) ~= 'function' and type(f) ~= 'thread' then error('task.spawn: function expected', 2) end
    return RT.spawnThread(RT.currentScript(), f, ...)
  end,
  defer = function(f, ...)
    local co = type(f) == 'thread' and f or co_create(f)
    RT.threadScript[co] = RT.currentScript()
    RT.defer(co, ...)
    return co
  end,
  delay = function(t, f, ...)
    local co = co_create(f)
    RT.threadScript[co] = RT.currentScript()
    RT.schedule(co, RT.now() + (tonumber(t) or 0), ...)
    return co
  end,
  cancel = function(co) RT.cancelThread(co) end,
  synchronize = function() end,
  desynchronize = function() end,
}

local shared = {}

--- The environment of one script: its own globals over the shared safe ones.
local SAFE
local function buildSafe()
  local game = RT.game
  local ws = RT.services.Workspace
  local Instance = {
    new = function(className, parent)
      local c = classes[tostring(className)]
      if not c or not c.creatable then error('Unable to create an Instance of type "' .. tostring(className) .. '"', 2) end
      local inst = make(c.name)
      if parent ~= nil then inst.Parent = parent end
      return inst
    end,
    fromExisting = function(inst) return RT.clone(inst) end,
  }
  SAFE = {
    assert = assert, error = error, ipairs = ipairs, next = next, pairs = pairs, pcall = spcall, xpcall = sxpcall,
    rawequal = rawequal, rawlen = rawlen, select = select, tonumber = tonumber, tostring = tostring, type = type, typeof = typeof,
    unpack = tunpack, _VERSION = 'Lua 5.4 (Octabrix)',
    rawget = function(t, k) if isProtected(t) then error('rawget: not allowed on this value', 2) end return rawget(t, k) end,
    rawset = function(t, k, v) if isProtected(t) then error('rawset: not allowed on this value', 2) end return rawset(t, k, v) end,
    getmetatable = function(v)
      if isProtected(v) then return 'The metatable is locked' end
      return realGetmt(v)
    end,
    setmetatable = function(t, mt)
      if type(t) ~= 'table' then error('setmetatable: table expected', 2) end
      if isProtected(t) or (mt and protected[mt]) then error('cannot change a protected metatable', 2) end
      return setmetatable(t, mt)
    end,
    print = function(...) RT.out('print', toStr(...), curName()) end,
    warn = function(...) RT.out('warn', toStr(...), curName()) end,
    string = sstring, table = stable, math = smath, utf8 = utf8, coroutine = scoroutine, os = sos, bit32 = bit32,
    task = task,
    wait = function(t) return RT.wait(t) end,
    spawn = function(f) return task.defer(f) end,
    delay = function(t, f) return task.delay(t, f) end,
    tick = function() return os.time() + (os.clock() % 1) end,
    time = function() return RT.now() end,
    elapsedTime = function() return os.clock() end,
    game = game, Game = game, workspace = ws, Workspace = ws,
    Instance = Instance,
    Vector3 = T.Vector3, Vector2 = T.Vector2, CFrame = T.CFrame, Color3 = T.Color3, BrickColor = T.BrickColor,
    UDim = T.UDim, UDim2 = T.UDim2, TweenInfo = T.TweenInfo, Enum = T.Enum, Random = T.Random, Ray = T.Ray,
    RaycastParams = T.RaycastParams, OverlapParams = T.OverlapParams, NumberRange = T.NumberRange,
    Region3 = { new = function(a, b) return { CFrame = CFrame.new((a + b) / 2), Size = (b - a):Abs() } end },
    shared = shared,
    settings = function() return setmetatable({}, { __index = function() return setmetatable({}, { __index = function() return nil end }) end }) end,
  }
  SAFE._G = shared
  SAFE.__iter = RT.iter
  SAFE.require = function(m) return RT.require(m) end
  SAFE.loadstring = function(src, name)
    if type(src) ~= 'string' then return nil, 'loadstring: string expected' end
    local s = RT.currentScript()
    local f, err = load(RT.luau(src), '=' .. (name or 'loadstring'), 't', s and data[s] and data[s].env or SAFE)
    return f, err
  end
  SAFE.load = SAFE.loadstring
end

local envMT
local function scriptEnv(script)
  -- (one locked metatable: getmetatable(_ENV) cannot hand out the shared SAFE table)
  envMT = envMT or { __index = SAFE }
  protected[envMT] = true
  return setmetatable({ script = script }, envMT)
end

-- ---------------------------------------------------------------- running scripts
RT.role = 'server'
local started = setmetatable({}, { __mode = 'k' })

local function underClass(inst, names)
  local d = data[inst]
  local p = d.parent
  while p do
    local pd = data[p]
    if names[pd.cls.name] then return p end
    p = pd.parent
  end
  return nil
end

--- Does this script run on this VM where it is now?
function RT.runsHere(inst)
  local d = data[inst]
  if not d or d.destroyed or not d.props.Enabled then return false end
  local cn = d.cls.name
  local rc = d.props.RunContext and d.props.RunContext.Name or 'Legacy'
  if RT.role == 'server' then
    if cn ~= 'Script' or rc == 'Client' then return false end
    if rc == 'Server' then return underClass(inst, { Workspace = true, ServerScriptService = true, ReplicatedStorage = true, Backpack = true }) ~= nil or RT.charOfDesc(inst) ~= nil end
    return underClass(inst, { Workspace = true, ServerScriptService = true, Backpack = true }) ~= nil
  else
    if cn == 'Script' and rc == 'Client' then return underClass(inst, { Workspace = true, ReplicatedStorage = true, PlayerScripts = true, PlayerGui = true, Backpack = true }) ~= nil end
    if cn ~= 'LocalScript' then return false end
    -- the local player's own things only
    local owner = RT.playerOfDesc(inst)
    if owner and owner == RT.localPlayer then return true end
    local ch = RT.charOfDesc(inst)
    return ch ~= nil and ch == RT.localPlayer
  end
end

function RT.scriptStopped(s)
  local d = data[s]
  return not d or d.destroyed or d.stopped == true
end

function RT.maybeStart(inst)
  local d = data[inst]
  if not d or started[inst] then return end
  if not RT.ready then return end
  if not RT.runsHere(inst) then return end
  started[inst] = true
  d.stopped = false
  local src = d.props.Source or ''
  local env = scriptEnv(inst)
  d.env = env
  local fn, err = load(RT.luau(src), '=' .. RT.fullName(inst), 't', env)
  if not fn then
    RT.out('error', tostring(err), RT.fullName(inst))
    return
  end
  RT.spawnThread(inst, fn)
end

function RT.stopScript(inst)
  local d = data[inst]
  if not d then return end
  started[inst] = nil
  d.stopped = true
  RT.killScriptThreads(inst)
end

--- Start every script that runs here (after the level is loaded).
function RT.startAll()
  local list = RT.descendants(RT.game, {})
  for _, inst in ipairs(list) do
    if data[inst].cls.isA.BaseScript then RT.maybeStart(inst) end
  end
end

-- require(ModuleScript): runs once per VM, the result is kept
local moduleCache = setmetatable({}, { __mode = 'k' })
local loading = setmetatable({}, { __mode = 'k' })
function RT.require(m)
  if type(m) == 'number' then error('require: modules by id are not available; require a ModuleScript instance', 2) end
  if not RT.isInst(m) or data[m].cls.name ~= 'ModuleScript' then error('Attempted to call require with invalid argument(s).', 2) end
  local cached = moduleCache[m]
  if cached then return cached[1] end
  if loading[m] then error('Requested module was required recursively', 2) end
  loading[m] = true
  local env = scriptEnv(m)
  data[m].env = env
  local fn, err = load(RT.luau(data[m].props.Source or ''), '=' .. RT.fullName(m), 't', env)
  if not fn then
    loading[m] = nil
    error('Requested module experienced an error while loading: ' .. tostring(err), 2)
  end
  local r = tpack(pcall(fn))
  loading[m] = nil
  if not r[1] then
    if RT.isTimedOut() then error(RT.TIMEOUT, 0) end
    error('Requested module experienced an error while loading: ' .. tostring(r[2]), 2)
  end
  if r.n ~= 2 then error('Module code did not return exactly one value', 2) end
  moduleCache[m] = { r[2] }
  return r[2]
end

-- ---------------------------------------------------------------- players
local players = {}   -- userId -> Player
local npcs = {}      -- npc key -> Model
RT.players = players

local cls = RT.defclass
cls('Players', 'Instance', {
  service = true,
  props = {
    LocalPlayer = { t = 'Instance', ro = true, get = function() return RT.localPlayer end },
    MaxPlayers = { t = 'int', ro = true, get = function() return RT.maxPlayers or 8 end },
    RespawnTime = { t = 'number', default = 5 },
    CharacterAutoLoads = { t = 'bool', default = true },
  },
  events = { 'PlayerAdded', 'PlayerRemoving' },
  methods = {
    GetPlayers = function() return RT.allPlayers() end,
    GetPlayerFromCharacter = function(self, model)
      if not model or not data[model] then return nil end
      local o = data[model].charOf
      if o and data[o] and data[o].cls.name == 'Player' then return o end
      return nil
    end,
    GetPlayerByUserId = function(self, id) return players[tonumber(id)] end,
    GetNameFromUserIdAsync = function(self, id) local p = players[tonumber(id)] return p and p.Name or nil end,
    GetUserIdFromNameAsync = function(self, name)
      for id, p in pairs(players) do if p.Name == name then return id end end
      return nil
    end,
    GetHumanoidDescriptionFromUserId = function(self, id)
      -- the player's own look (as they made it): apply it to undo a morph
      local d = make('HumanoidDescription')
      local f = figures[figKey('p', tonumber(id) or -1)]
      local look = f and f.look
      if look then
        local p = data[d].props
        local function col(c) return type(c) == 'table' and c3((c[1] or 0) / 255, (c[2] or 0) / 255, (c[3] or 0) / 255) or nil end
        p.HeadColor, p.TorsoColor = col(look.head), col(look.torso)
        p.LeftArmColor, p.RightArmColor = col(look.leftArm), col(look.rightArm)
        p.LeftLegColor, p.RightLegColor = col(look.leftLeg), col(look.rightLeg)
        p.Face = look.face or ''
        p.Shirt = look.shirt or 'none'
        p.Hat = look.hat or 'none'
      end
      return d
    end,
  },
})

function RT.allPlayers()
  local out = {}
  for _, p in pairs(players) do out[#out + 1] = p end
  table.sort(out, function(a, b) return data[a].props._userId < data[b].props._userId end)
  return out
end

--- The player owning this instance (under its Backpack, PlayerGui, PlayerScripts...), or nil.
function RT.playerOfDesc(inst)
  local d = data[inst]
  while d do
    if d.cls.name == 'Player' then return d.self end
    d = d.parent and data[d.parent]
  end
  return nil
end
--- The player or NPC whose character holds this instance, or nil.
function RT.charOfDesc(inst)
  local d = data[inst]
  while d do
    if d.charOf then return d.charOf end
    d = d.parent and data[d.parent]
  end
  return nil
end
function RT.underPlayerGui(inst)
  local d = data[inst]
  while d do
    if d.cls.name == 'PlayerGui' then return RT.role == 'client' end
    d = d.parent and data[d.parent]
  end
  return false
end
function RT.underLocalPlayer(inst)
  if RT.role ~= 'client' then return false end
  local p = RT.playerOfDesc(inst)
  return p ~= nil and p == RT.localPlayer
end
function RT.underSoundService(inst)
  local d = data[inst]
  while d do
    if d.cls.name == 'SoundService' then return RT.role == 'client' end
    d = d.parent and data[d.parent]
  end
  return false
end

local function fixedMake(className, id, name, parent)
  local inst = make(className, id)
  data[inst].props.Name = name
  data[inst].self = inst
  if parent then RT.setParent(inst, parent) end
  return inst
end

local dirtyStats, dirtyTools = {}, {}

local function addPlayer(userId, name, display, team)
  if players[userId] then return players[userId] end
  local p = make('Player', RT.charId('p', userId, K.player))
  local d = data[p]
  d.self = p
  d.props.Name = name
  d.props.DisplayName = display ~= '' and display or name
  d.props._userId = userId
  d.props._team = team
  fixedMake('Backpack', RT.charId('p', userId, K.backpack), 'Backpack', p)
  fixedMake('StarterGear', RT.charId('p', userId, K.gear), 'StarterGear', p)
  if RT.role == 'client' and userId == RT.localUserId then
    fixedMake('PlayerGui', RT.charId('p', userId, K.gui), 'PlayerGui', p)
    fixedMake('PlayerScripts', RT.charId('p', userId, K.pscripts), 'PlayerScripts', p)
    RT.localPlayer = p
  end
  players[userId] = p
  RT.setParent(p, RT.services.Players)
  -- leaderstats changes go to the scoreboard; tools to the hotbar
  d.signals.DescendantAdded = d.signals.DescendantAdded or RT.newSignal('DescendantAdded')
  RT.signalOf(p, d, 'DescendantAdded'):Connect(function(x)
    local xd = data[x]
    if xd.cls.valueClass then dirtyStats[userId] = true end
    if xd.cls.name == 'Tool' then dirtyTools[userId] = true end
  end)
  RT.signalOf(p, d, 'DescendantRemoving'):Connect(function(x)
    local xd = data[x]
    if xd.cls.valueClass or xd.props.Name == 'leaderstats' then dirtyStats[userId] = true end
    if xd.cls.name == 'Tool' then dirtyTools[userId] = true end
  end)
  -- the local player's starter scripts and GUI (client)
  if RT.localPlayer == p then
    local sps = RT.services.StarterPlayer:FindFirstChild('StarterPlayerScripts')
    if sps then
      for _, ch in ipairs(sps:GetChildren()) do
        local c = RT.clone(ch)
        if c then c.Parent = p.PlayerScripts end
      end
    end
  end
  RT.signalOf(RT.services.Players, data[RT.services.Players], 'PlayerAdded'):Fire(p)
  return p
end

local function removePlayer(userId)
  local p = players[userId]
  if not p then return end
  RT.signalOf(RT.services.Players, data[RT.services.Players], 'PlayerRemoving'):Fire(p)
  local ch = data[p].props._character
  if ch and data[ch] then RT.destroy(ch) end
  players[userId] = nil
  RT.destroy(p)
end

-- a value changing under leaderstats: the scoreboard needs it
RT.onChanged = function(inst, d, key)
  if d.cls.valueClass or key == 'Name' then
    local p = RT.playerOfDesc(inst)
    if p then dirtyStats[data[p].props._userId] = true end
  end
  if d.cls.name == 'Tool' then
    local p = RT.playerOfDesc(inst) or RT.charOfDesc(inst)
    if p and data[p].cls.name == 'Player' then dirtyTools[data[p].props._userId] = true end
  end
end

local function statsOf(p)
  local ls = p:FindFirstChild('leaderstats')
  local out = {}
  if not ls then return out end
  for _, v in ipairs(ls:GetChildren()) do
    local vd = data[v]
    if vd.cls.valueClass then
      local val = vd.props.Value
      if typeof(val) ~= 'number' and typeof(val) ~= 'string' then val = tostring(val) end
      if typeof(val) == 'boolean' then val = tostring(val) end
      out[#out + 1] = { vd.props.Name, val }
    end
  end
  return out
end

local function toolsOf(p)
  local out = {}
  local function add(t, equipped)
    local td = data[t]
    out[#out + 1] = { td.id, td.props.Name, td.props.Look, td.props.ToolTip, equipped, RT.wire(td.props.Color), td.props.AutoFire, td.props.Enabled }
  end
  local bp = p:FindFirstChild('Backpack')
  local ch = data[p].props._character
  if ch and data[ch] then for _, t in ipairs(data[ch].children) do if data[t].cls.name == 'Tool' then add(t, true) end end end
  if bp then for _, t in ipairs(data[bp].children) do if data[t].cls.name == 'Tool' then add(t, false) end end end
  return out
end

local function flushPlayers()
  for uid in pairs(dirtyStats) do
    local p = players[uid]
    if p then RT.emit({ 'stats', uid, statsOf(p) }) end
  end
  dirtyStats = {}
  for uid in pairs(dirtyTools) do
    local p = players[uid]
    if p then RT.emit({ 'tools', uid, toolsOf(p) }) end
  end
  dirtyTools = {}
end

-- ---------------------------------------------------------------- characters (players and NPCs)
local LIMBS = {
  { 'HumanoidRootPart', K.root, 0, 0, 0, 2, 2, 1 },
  { 'Torso', K.torso, 0, 0, 0, 2, 2, 1 },
  { 'Head', K.head, 0, 1.5, 0, 2, 1, 1 },
  { 'Left Arm', K.larm, -1.5, 0, 0, 1, 2, 1 },
  { 'Right Arm', K.rarm, 1.5, 0, 0, 1, 2, 1 },
  { 'Left Leg', K.lleg, -0.5, -2, 0, 1, 2, 1 },
  { 'Right Leg', K.rleg, 0.5, -2, 0, 1, 2, 1 },
}
local LIMB_COLOR = { Head = 'head', Torso = 'torso', ['Left Arm'] = 'leftArm', ['Right Arm'] = 'rightArm', ['Left Leg'] = 'leftLeg', ['Right Leg'] = 'rightLeg' }
local figures = {}   -- 'p'..id / 'n'..key -> {model, humanoid, parts = {name = part}, kind, key}
RT.figures = figures

local function figKey(kind, key) return kind .. tostring(key) end

local function placeLimbs(f, x, y, z, yaw)
  local c, s = cos(yaw), sin(yaw)
  -- facing yaw: the figure looks down -Z turned by yaw about +Y
  local rot = CFrame.fromEulerAnglesYXZ(0, yaw, 0)
  for _, L in ipairs(LIMBS) do
    local part = f.parts[L[1]]
    if part then
      local ox, oy, oz = L[3], L[4], L[5]
      local wx, wz = ox * c + oz * s, -ox * s + oz * c
      local pd = data[part]
      pd.props._cf = cf(x + wx, y + oy, z + wz, rot[4], rot[5], rot[6], rot[7], rot[8], rot[9], rot[10], rot[11], rot[12])
      pd.props._pos = nil
      RT.spatialMoved(part, pd)
    end
  end
end

--- A character Model for a figure the game has: kind 'p' (player userId) or 'n' (NPC key).
local function makeFigure(kind, key, name, x, y, z, yaw, health, maxHealth, colors)
  local k = figKey(kind, key)
  local old = figures[k]
  if old and data[old.model] then RT.destroy(old.model) end
  local id = function(n) return RT.charId(kind, key, n) end
  -- (a destroyed model's ids are free again: the same figure spawns with the same ids)
  for n = 0, 9 do byId[id(n)] = nil end
  local model = make('Model', id(K.model))
  local md = data[model]
  md.props.Name = name
  md.self = model
  local owner = kind == 'p' and players[key] or model
  md.charOf = owner
  local f = { model = model, parts = {}, kind = kind, key = key, look = colors }
  for _, L in ipairs(LIMBS) do
    local part = make('Part', id(L[2]))
    local pd = data[part]
    pd.props.Name = L[1]
    pd.props.Size = v3(L[6], L[7], L[8])
    pd.props.Anchored = false
    pd.props.CanCollide = L[1] ~= 'HumanoidRootPart'
    pd.props.Transparency = L[1] == 'HumanoidRootPart' and 1 or 0
    pd.charPart = k
    pd.self = part
    if colors and LIMB_COLOR[L[1]] and colors[LIMB_COLOR[L[1]]] then
      local col = colors[LIMB_COLOR[L[1]]]
      pd.props.Color = c3(col[1] / 255, col[2] / 255, col[3] / 255)
    end
    RT.setParent(part, model)
    f.parts[L[1]] = part
  end
  md.props.PrimaryPart = f.parts.HumanoidRootPart
  local hum = make('Humanoid', id(K.humanoid))
  local hd = data[hum]
  hd.props.Name = 'Humanoid'
  hd.props.MaxHealth = maxHealth or 100
  hd.props.Health = health or 100
  hd.props.DisplayName = name
  hd.self = hum
  RT.setParent(hum, model)
  f.humanoid = hum
  figures[k] = f
  placeLimbs(f, x, y, z, yaw or 0)
  RT.setParent(model, RT.services.Workspace)
  return f
end
RT.makeFigure = makeFigure

function RT.moveCharacter(owner, target)
  for _, f in pairs(figures) do
    if f.model and data[f.model] and data[f.model].charOf == owner then
      local hd = data[f.humanoid]
      local qx, qy, qz, qw = target:ToQuaternion()
      RT.emit({ 'call', hd.id, 'Teleport', target[1], target[2], target[3], qx, qy, qz, qw })
      local _, yaw = target:ToOrientation()
      placeLimbs(f, target[1], target[2], target[3], yaw)
      return
    end
  end
end

function RT.humanoidDied(hum, d)
  d.died = true
  local s = d.signals.Died
  if s then s:Fire() end
end

function RT.describeLook(desc)
  local p = data[desc].props
  local function col(c) return c and { floor(c.R * 255 + 0.5), floor(c.G * 255 + 0.5), floor(c.B * 255 + 0.5) } or RT.NULL end
  return {
    head = col(p.HeadColor), torso = col(p.TorsoColor), leftArm = col(p.LeftArmColor), rightArm = col(p.RightArmColor),
    leftLeg = col(p.LeftLegColor), rightLeg = col(p.RightLegColor), face = p.Face, shirt = p.Shirt, hat = p.Hat,
    hatColor = col(p.HatColor), weaponColor = col(p.WeaponColor),
  }
end

-- painting a character's limb paints the figure
local partColor = classes.BasePart.props.Color
local baseColorChanged = partColor.changed
for _, cn in ipairs({ 'Part' }) do
  classes[cn].props.Color = setmetatable({ changed = function(inst, d, old, new)
    if d.charPart and LIMB_COLOR[d.props.Name] then
      local f = figures[d.charPart]
      if f then
        RT.emit({ 'call', data[f.humanoid].id, 'Paint', LIMB_COLOR[d.props.Name], floor(new.R * 255 + 0.5), floor(new.G * 255 + 0.5), floor(new.B * 255 + 0.5) })
      end
    end
  end }, { __index = partColor })
end
-- moving a character's root (or torso) part moves the figure
local baseSetPose = RT.setPose
RT.setPose = function(inst, d, newCF, why)
  if d.charPart and not d.applying then
    if d.props.Name == 'HumanoidRootPart' or d.props.Name == 'Torso' then
      local f = figures[d.charPart]
      if f then RT.moveCharacter(data[f.model].charOf, newCF) end
    end
    return
  end
  return baseSetPose(inst, d, newCF, why)
end

-- characters coming and going (events from the game)
local function spawnPlayerCharacter(userId, x, y, z, yaw, health, maxHealth, colors)
  local p = players[userId]
  if not p then return end
  local old = data[p].props._character
  if old and data[old] then
    RT.signalOf(p, data[p], 'CharacterRemoving'):Fire(old)
    RT.destroy(old)
  end
  local f = makeFigure('p', userId, p.Name, x, y, z, yaw, health, maxHealth, colors)
  data[p].props._character = f.model
  -- a fresh backpack from StarterPack (and StarterGear)
  local bp = p:FindFirstChild('Backpack')
  if bp then
    for _, t in ipairs(bp:GetChildren()) do t:Destroy() end
    for _, src in ipairs({ RT.services.StarterPack, p:FindFirstChild('StarterGear') }) do
      if src then
        for _, t in ipairs(src:GetChildren()) do
          local c = RT.clone(t)
          if c then c.Parent = bp end
        end
      end
    end
  end
  dirtyTools[userId] = true
  -- StarterCharacterScripts into the character
  local scs = RT.services.StarterPlayer:FindFirstChild('StarterCharacterScripts')
  if scs then
    for _, ch in ipairs(scs:GetChildren()) do
      local c = RT.clone(ch)
      if c then c.Parent = f.model end
    end
  end
  -- the local player's StarterGui copy (client)
  if RT.role == 'client' and p == RT.localPlayer then
    local gui = p:FindFirstChild('PlayerGui')
    -- (a respawn resets the GUIs that ask for it; the first spawn only adds StarterGui's)
    local first = not data[p].spawnedOnce
    data[p].spawnedOnce = true
    if gui then
      if not first then
        for _, ch in ipairs(gui:GetChildren()) do
          if data[ch].props.ResetOnSpawn ~= false then ch:Destroy() end
        end
      end
      for _, ch in ipairs(RT.services.StarterGui:GetChildren()) do
        if not gui:FindFirstChild(ch.Name) or data[ch].props.ResetOnSpawn ~= false then
          local c = RT.clone(ch)
          if c then c.Parent = gui end
        end
      end
    end
  end
  RT.signalOf(p, data[p], 'CharacterAdded'):Fire(f.model)
  RT.signalOf(p, data[p], 'CharacterAppearanceLoaded'):Fire(f.model)
end

function RT.loadCharacter(p)
  local d = data[p]
  if not d or d.cls.name ~= 'Player' then return end
  RT.emit({ 'respawn', d.props._userId })
end
function RT.kickPlayer(p, msg)
  local d = data[p]
  if not d or d.cls.name ~= 'Player' then return end
  RT.emit({ 'kick', d.props._userId, tostring(msg or '') })
end
function RT.playerTeamChanged(p, d)
  local t = d.props.Team
  RT.emit({ 'team', d.props._userId, t and data[t] and data[t].props.Name or RT.NULL })
end

-- NPCs
local nextNpc = 0
function RT.spawnNpc(info)
  nextNpc = nextNpc + 1
  local key = -(1000000 + nextNpc)
  local pos = info.Position or Vector3.new(0, 10, 0)
  local name = tostring(info.Name or 'NPC')
  local beh = RT.enumItem('NpcBehavior', info.Behavior) or Enum.NpcBehavior.Wander
  local look = info.Appearance and data[info.Appearance] and RT.describeLook(info.Appearance) or RT.NULL
  local maxH = tonumber(info.MaxHealth) or 100
  RT.emit({ 'npc', key, name, pos.X, pos.Y, pos.Z, beh.Name, tostring(info.Weapon or ''), tostring(info.Team or 'neutral'), maxH, tonumber(info.WalkSpeed) or 12, tonumber(info.Damage) or 10, look })
  local f = makeFigure('n', key, name, pos.X, pos.Y, pos.Z, 0, maxH, maxH, nil)
  local hd = data[f.humanoid]
  hd.props.Behavior = beh
  hd.props.Team = tostring(info.Team or 'neutral')
  hd.props.WalkSpeed = tonumber(info.WalkSpeed) or 12
  npcs[key] = f.model
  return f.model
end
function RT.allNpcs()
  local out = {}
  for _, m in pairs(npcs) do if data[m] and not data[m].destroyed then out[#out + 1] = m end end
  return out
end

-- animation tracks: the game's own clips by name (Animation.AnimationId = a clip name)
function RT.animationTrack(hum, anim)
  local name = anim and data[anim] and data[anim].props.AnimationId or ''
  local track = setmetatable({ Name = name, IsPlaying = false, Length = 1, Looped = false }, { __type = 'AnimationTrack' })
  track.Stopped = RT.newSignal('Stopped')
  function track.Play(self)
    self.IsPlaying = true
    if hum and data[hum] then hum:PlayEmote(name) end
  end
  function track.Stop(self)
    self.IsPlaying = false
    self.Stopped:Fire()
  end
  function track.AdjustSpeed() end
  return track
end

-- ---------------------------------------------------------------- the mouse
function RT.mouseOf(p)
  local d = data[p]
  if not d then return nil end
  if not d.mouse then
    local m = make('Mouse', RT.charId('p', d.props._userId, K.mouse))
    data[m].props.Name = 'Mouse'
    d.mouse = m
  end
  return d.mouse
end

-- ---------------------------------------------------------------- spatial index
-- Every part in the Workspace (the scripts' copy), by 8-stud cells, for raycasts and overlaps.
local CELL = 8
local cells = {}       -- key -> set of parts
local partCells = setmetatable({}, { __mode = 'k' })  -- part -> list of keys
local function ckey(x, y, z) return (x + 32768) * 4294967296 + (y + 32768) * 65536 + (z + 32768) end

local function partBox(d)
  local c = d.props._cf or CFrame.new(d.props._pos or Vector3.zero)
  local s = d.props.Size
  local hx, hy, hz = s.X / 2, s.Y / 2, s.Z / 2
  local ex = abs(c[4]) * hx + abs(c[5]) * hy + abs(c[6]) * hz
  local ey = abs(c[7]) * hx + abs(c[8]) * hy + abs(c[9]) * hz
  local ez = abs(c[10]) * hx + abs(c[11]) * hy + abs(c[12]) * hz
  return c[1] - ex, c[2] - ey, c[3] - ez, c[1] + ex, c[2] + ey, c[3] + ez, c
end
RT.partBox = partBox

function RT.spatialRemove(inst, d)
  local ks = partCells[inst]
  if not ks then return end
  for _, k in ipairs(ks) do
    local set = cells[k]
    if set then
      set[inst] = nil
      if next(set) == nil then cells[k] = nil end
    end
  end
  partCells[inst] = nil
end

function RT.spatialMoved(inst, d)
  RT.spatialRemove(inst, d)
  if d.destroyed then return end
  if not (d.shown or d.charPart) then return end
  local x0, y0, z0, x1, y1, z1 = partBox(d)
  local ks = {}
  local cx0, cy0, cz0 = floor(x0 / CELL), floor(y0 / CELL), floor(z0 / CELL)
  local cx1, cy1, cz1 = floor(x1 / CELL), floor(y1 / CELL), floor(z1 / CELL)
  -- (a giant part: one coarse entry per cell is still fine up to a few thousand cells)
  if (cx1 - cx0 + 1) * (cy1 - cy0 + 1) * (cz1 - cz0 + 1) > 4096 then
    cx1, cy1, cz1 = min(cx1, cx0 + 15), min(cy1, cy0 + 15), min(cz1, cz0 + 15)
  end
  for cx = cx0, cx1 do
    for cy = cy0, cy1 do
      for cz = cz0, cz1 do
        local k = ckey(cx, cy, cz)
        local set = cells[k]
        if not set then set = {} cells[k] = set end
        set[inst] = true
        ks[#ks + 1] = k
      end
    end
  end
  partCells[inst] = ks
end

local function filterFn(params)
  if not params then return nil end
  local list = params.FilterDescendantsInstances or {}
  if #list == 0 then
    if params.FilterType == Enum.RaycastFilterType.Include or params.FilterType == Enum.RaycastFilterType.Whitelist then return function() return false end end
    return nil
  end
  local include = params.FilterType == Enum.RaycastFilterType.Include or params.FilterType == Enum.RaycastFilterType.Whitelist
  return function(part)
    local hit = false
    for _, f in ipairs(list) do
      if f == part or (data[f] and part:IsDescendantOf(f)) then hit = true break end
    end
    if include then return hit end
    return not hit
  end
end

--- Ray against a part's box (in its own frame). Returns distance, normal (world) or nil.
local function rayPart(d, ox, oy, oz, dx, dy, dz, maxT)
  local c = d.props._cf or CFrame.new(d.props._pos or Vector3.zero)
  local s = d.props.Size
  -- to the part's frame: R^T (o - p)
  local px, py, pz = ox - c[1], oy - c[2], oz - c[3]
  local lx = c[4] * px + c[7] * py + c[10] * pz
  local ly = c[5] * px + c[8] * py + c[11] * pz
  local lz = c[6] * px + c[9] * py + c[12] * pz
  local ldx = c[4] * dx + c[7] * dy + c[10] * dz
  local ldy = c[5] * dx + c[8] * dy + c[11] * dz
  local ldz = c[6] * dx + c[9] * dy + c[12] * dz
  local h = { s.X / 2, s.Y / 2, s.Z / 2 }
  local o = { lx, ly, lz }
  local dd = { ldx, ldy, ldz }
  local tmin, tmax, axis, sign = 0, maxT, 0, 0
  for i = 1, 3 do
    if abs(dd[i]) < 1e-12 then
      if o[i] < -h[i] or o[i] > h[i] then return nil end
    else
      local t1 = (-h[i] - o[i]) / dd[i]
      local t2 = (h[i] - o[i]) / dd[i]
      local sg = -1
      if t1 > t2 then t1, t2 = t2, t1 sg = 1 end
      if t1 > tmin then tmin, axis, sign = t1, i, sg end
      if t2 < tmax then tmax = t2 end
      if tmin > tmax then return nil end
    end
  end
  if axis == 0 then return 0, v3(0, 1, 0) end
  local n = { 0, 0, 0 }
  n[axis] = sign
  -- normal to world: R n
  local nx = c[4] * n[1] + c[5] * n[2] + c[6] * n[3]
  local ny = c[7] * n[1] + c[8] * n[2] + c[9] * n[3]
  local nz = c[10] * n[1] + c[11] * n[2] + c[12] * n[3]
  return tmin, v3(nx, ny, nz)
end

function RT.raycast(origin, dir, params)
  if not RT.isV3(origin) or not RT.isV3(dir) then error('Raycast: origin and direction are Vector3s', 3) end
  local len = dir.Magnitude
  if len < 1e-9 then return nil end
  len = min(len, 5000)
  local dx, dy, dz = dir.X / dir.Magnitude, dir.Y / dir.Magnitude, dir.Z / dir.Magnitude
  local ok = filterFn(params)
  local respect = params and params.RespectCanCollide
  local best, bestT, bestN = nil, huge, nil
  local seen = {}
  -- walk the cells along the ray (stepping half a cell)
  local steps = floor(len / (CELL / 2)) + 2
  for i = 0, steps do
    local t = min(len, i * CELL / 2)
    if t > bestT + CELL then break end
    local x, y, z = origin.X + dx * t, origin.Y + dy * t, origin.Z + dz * t
    local cx, cy, cz = floor(x / CELL), floor(y / CELL), floor(z / CELL)
    for ax = -1, 1 do for ay = -1, 1 do for az = -1, 1 do
      local set = cells[ckey(cx + ax, cy + ay, cz + az)]
      if set then
        for part in pairs(set) do
          if not seen[part] then
            seen[part] = true
            local pd = data[part]
            if pd and pd.props.CanQuery ~= false and (not respect or pd.props.CanCollide) and (not ok or ok(part)) then
              local ht, n = rayPart(pd, origin.X, origin.Y, origin.Z, dx, dy, dz, len)
              if ht and ht < bestT then best, bestT, bestN = part, ht, n end
            end
          end
        end
      end
    end end end
  end
  if not best then return nil end
  local pos = v3(origin.X + dx * bestT, origin.Y + dy * bestT, origin.Z + dz * bestT)
  return setmetatable({ Instance = best, Position = pos, Normal = bestN, Distance = bestT, Material = data[best].props.Material or Enum.Material.Plastic }, { __type = 'RaycastResult' })
end

local function overlapBox(x0, y0, z0, x1, y1, z1, ok, exclude)
  local out, seen = {}, {}
  local cx0, cy0, cz0 = floor(x0 / CELL), floor(y0 / CELL), floor(z0 / CELL)
  local cx1, cy1, cz1 = floor(x1 / CELL), floor(y1 / CELL), floor(z1 / CELL)
  if (cx1 - cx0 + 1) * (cy1 - cy0 + 1) * (cz1 - cz0 + 1) > 20000 then error('region too large', 3) end
  for cx = cx0, cx1 do for cy = cy0, cy1 do for cz = cz0, cz1 do
    local set = cells[ckey(cx, cy, cz)]
    if set then
      for part in pairs(set) do
        if not seen[part] and part ~= exclude then
          seen[part] = true
          local pd = data[part]
          local a0, b0, c0, a1, b1, c1 = partBox(pd)
          if a1 > x0 and a0 < x1 and b1 > y0 and b0 < y1 and c1 > z0 and c0 < z1 and (not ok or ok(part)) then out[#out + 1] = part end
        end
      end
    end
  end end end
  return out
end

function RT.partsInBox(c, size, params, exclude)
  local hx, hy, hz = size.X / 2, size.Y / 2, size.Z / 2
  local ex = abs(c[4]) * hx + abs(c[5]) * hy + abs(c[6]) * hz
  local ey = abs(c[7]) * hx + abs(c[8]) * hy + abs(c[9]) * hz
  local ez = abs(c[10]) * hx + abs(c[11]) * hy + abs(c[12]) * hz
  return overlapBox(c[1] - ex, c[2] - ey, c[3] - ez, c[1] + ex, c[2] + ey, c[3] + ez, filterFn(params), exclude)
end
function RT.partsInRadius(p, r, params)
  local cand = overlapBox(p.X - r, p.Y - r, p.Z - r, p.X + r, p.Y + r, p.Z + r, filterFn(params))
  local out = {}
  for _, part in ipairs(cand) do
    local pd = data[part]
    local x0, y0, z0, x1, y1, z1 = partBox(pd)
    local cx, cy, cz = max(x0, min(p.X, x1)), max(y0, min(p.Y, y1)), max(z0, min(p.Z, z1))
    if (cx - p.X) ^ 2 + (cy - p.Y) ^ 2 + (cz - p.Z) ^ 2 <= r * r then out[#out + 1] = part end
  end
  return out
end
function RT.touchingParts(part)
  local d = data[part]
  local x0, y0, z0, x1, y1, z1 = partBox(d)
  local e = 0.05
  return overlapBox(x0 - e, y0 - e, z0 - e, x1 + e, y1 + e, z1 + e, nil, part)
end

-- ---------------------------------------------------------------- watches: touches, clicks, prompts
function RT.watchTouch(inst, d)
  if not d.shown and not d.charPart then return end
  RT.emit({ 'touchwatch', d.id, (d.touchWatch or 0) > 0 })
end
function RT.watchClick(inst, d)
  local p = d.parent
  local target = p and data[p] and (data[p].cls.isA.BasePart or data[p].cls.name == 'Model') and p or nil
  local tid = target and data[target].id or 0
  if d.clickTarget == tid then return end
  d.clickTarget = tid
  -- (the game hears which bricks: the part, or every part of the model)
  local ids = {}
  if target then
    if data[target].cls.isA.BasePart then ids[1] = tid
    else for _, part in ipairs(RT.modelParts(target, {})) do ids[#ids + 1] = data[part].id end end
  end
  RT.emit({ 'clickwatch', d.id, ids, d.props.MaxActivationDistance })
end
function RT.watchPrompt(inst, d)
  local p = d.parent
  local target = p and data[p] and (data[p].cls.isA.BasePart or data[p].cls.name == 'Model' or data[p].cls.name == 'Attachment') and p or nil
  local tid = target and data[target].id or 0
  RT.emit({ 'prompt', d.id, tid, d.props.ActionText, d.props.ObjectText, d.props.MaxActivationDistance, d.props.Enabled, d.props.HoldDuration, d.props.KeyboardKeyCode.Name })
end

-- ---------------------------------------------------------------- remote events
--- Values that may cross between machines: primitives, value types, instances (by id), tables of those.
local function toWire(v, depth)
  depth = depth or 0
  if depth > 20 then return RT.NULL end
  local t = typeof(v)
  if t == 'nil' then return RT.NULL end
  if t == 'number' or t == 'string' or t == 'boolean' then return v end
  if t == 'table' then
    local o = {}
    local n = #v
    if n > 0 then
      for i = 1, n do o[i] = toWire(v[i], depth + 1) end
      return { a = o }
    end
    for k, x in pairs(v) do if type(k) == 'string' or type(k) == 'number' then o[tostring(k)] = toWire(x, depth + 1) end end
    return { m = o }
  end
  if t == 'Instance' then return { i = data[v] and data[v].id or 0 } end
  local w = RT.wire(v)
  return { t = t, v = w }
end
local function fromWire(w)
  if type(w) ~= 'table' then return w end
  if w == RT.NULL then return nil end
  if w.i then return byId[w.i] end
  if w.a then
    local o = {}
    for i, x in ipairs(w.a) do o[i] = fromWire(x) end
    return o
  end
  if w.m then
    local o = {}
    for k, x in pairs(w.m) do o[tonumber(k) or k] = fromWire(x) end
    return o
  end
  if w.t then return RT.unwire(w.t, w.v) end
  return nil
end
RT.toWire, RT.fromWire = toWire, fromWire

function RT.toPlain(v, depth)
  depth = depth or 0
  local t = typeof(v)
  if t == 'table' then
    local o = {}
    for k, x in pairs(v) do o[k] = RT.toPlain(x, depth + 1) end
    return o
  end
  if t == 'number' or t == 'string' or t == 'boolean' or t == 'nil' then return v end
  return tostring(v)
end

function RT.remoteFire(remote, to, player, ...)
  local d = data[remote]
  local n = select('#', ...)
  local args = {}
  for i = 1, n do args[i] = toWire((select(i, ...))) end
  if to == 'server' then
    if RT.role ~= 'client' then error('FireServer can only be called from the client', 3) end
  else
    if RT.role ~= 'server' then error('FireClient can only be called from the server', 3) end
    if to == 'client' and (not player or not data[player] or data[player].cls.name ~= 'Player') then error('FireClient: Player expected', 3) end
  end
  RT.emit({ 'remote', d.id, to, to == 'client' and data[player].props._userId or 0, args })
end

local invokes = {}
local nextInvoke = 0
function RT.remoteInvoke(remote, to, player, ...)
  local d = data[remote]
  nextInvoke = nextInvoke + 1
  -- (tokens nobody can guess; an answer counts only from the player asked)
  local token = nextInvoke * 1000000 + math.random(0, 999999)
  local args = {}
  for i = 1, select('#', ...) do args[i] = toWire((select(i, ...))) end
  RT.emit({ 'invoke', d.id, to, to == 'client' and data[player].props._userId or 0, token, args })
  local co = co_running()
  invokes[token] = { co = co, from = to == 'client' and data[player].props._userId or 0 }
  local r = tpack(co_yield())
  return tunpack(r, 1, r.n)
end

-- ---------------------------------------------------------------- unwire (values from the game and the level)
function RT.unwire(t, v)
  if v == nil or v == RT.NULL then return nil end
  if t == 'Vector3' then return v3(v[1] or 0, v[2] or 0, v[3] or 0) end
  if t == 'Vector2' then return T.Vector2.new(v[1], v[2]) end
  if t == 'Color3' then return c3(v[1] or 0, v[2] or 0, v[3] or 0) end
  if t == 'BrickColor' then
    if type(v) == 'table' then return RT.nearestBrickColor(c3(v[1], v[2], v[3])) end
    return BrickColor.new(v)
  end
  if t == 'CFrame' then return CFrame.new(v[1], v[2], v[3], v[4], v[5], v[6], v[7]) end
  if t == 'UDim2' then return T.UDim2.new(v[1], v[2], v[3], v[4]) end
  if t == 'UDim' then return T.UDim.new(v[1], v[2]) end
  if t == 'Instance' then return type(v) == 'table' and byId[v.i] or nil end
  if t:sub(1, 5) == 'Enum.' then return RT.enumItem(t:sub(6), v) end
  if t == 'EnumItem' then return nil end
  if t == 'int' then return floor((tonumber(v) or 0) + 0.5) end
  if t == 'number' then return tonumber(v) or 0 end
  if t == 'string' then return tostring(v) end
  if t == 'bool' then return v == true end
  return v
end

-- ---------------------------------------------------------------- parts from the game
-- A part record from the game: [id, type, kind, x, y, z, qx, qy, qz, qw, sx, sy, sz, r, g, b,
-- transparency, anchored, canCollide, locked, surfaces (6 names) or null]
local TYPE_CLASS = { brick = 'Part', plate = 'Part', slope = 'WedgePart', wheel = 'Part', ball = 'Part' }
local TYPE_SHAPE = { brick = 'Block', plate = 'Plate', slope = 'Wedge', wheel = 'Cylinder', ball = 'Ball' }
local KIND_CLASS = { spawn = 'SpawnLocation', seat = 'Seat' }
local KIND_NAME = { spawn = 'SpawnLocation', seat = 'Seat', lava = 'Lava', water = 'Water', pickup = 'Pickup', teleporter = 'Teleporter',
  jumppad = 'JumpPad', healpad = 'HealthPad', npc = 'NpcSpawner', waypoint = 'Waypoint', flagstand = 'FlagStand' }

local function applyPartRecord(part, r)
  local d = data[part]
  d.props._type = r[2]
  d.props._kind = r[3] ~= RT.NULL and r[3] or ''
  d.props._cf = CFrame.new(r[4], r[5], r[6], r[7], r[8], r[9], r[10])
  d.props._pos = nil
  d.props.Size = v3(r[11], r[12], r[13])
  d.props.Color = c3(r[14], r[15], r[16])
  d.props.Transparency = r[17]
  d.props.Anchored = r[18] == true
  d.props.CanCollide = r[19] == true
  d.props.Locked = r[20] == true
  if d.props.Shape ~= nil then d.props.Shape = Enum.PartType[TYPE_SHAPE[r[2]] or 'Block'] end
  local surf = r[21]
  if type(surf) == 'table' then
    local names = { 'RightSurface', 'LeftSurface', 'TopSurface', 'BottomSurface', 'BackSurface', 'FrontSurface' }
    for i, n in ipairs(names) do
      local e = RT.enumItem('SurfaceType', surf[i])
      if e then d.props[n] = e end
    end
  end
end

local function partFromRecord(r, parent)
  local id = r[1]
  local kind = r[3] ~= RT.NULL and r[3] or ''
  local className = KIND_CLASS[kind] or (r[3] == 'seat' and 'Seat') or TYPE_CLASS[r[2]] or 'Part'
  if kind == 'seat' and r[22] and r[22] ~= 'none' then className = 'VehicleSeat' end
  local part = make(className, id)
  local d = data[part]
  d.self = part
  d.props.Name = KIND_NAME[kind] or (r[2] == 'plate' and 'Plate' or className == 'WedgePart' and 'Wedge' or 'Part')
  applyPartRecord(part, r)
  if className == 'VehicleSeat' then
    local mode = r[22] == 'plane' and 'Plane' or r[22] == 'boat' and 'Boat' or 'Car'
    d.props.Mode = Enum.VehicleMode[mode]
  end
  -- (made shown without sending it back: the game has it already)
  d.parent = parent
  local pd = data[parent]
  pd.children[#pd.children + 1] = part
  d.shown = true
  RT.spatialMoved(part, d)
  return part
end
RT.partFromRecord = partFromRecord

-- ---------------------------------------------------------------- the level's instance tree
-- Nodes: {i = id, c = class, n = name, p = parent id or a service name, a = {prop = wire value},
-- s = source, t = {tags}, at = {attributes}}. A node with the id of a level part moves that part (a
-- part grouped in a Model, renamed, a ClickDetector...). Nodes come parents first.
local function setPropsFromWire(inst, a)
  local d = data[inst]
  for k, w in pairs(a or {}) do
    local p = d.cls.props[k]
    if p and not p.ro then
      local v = RT.unwire(p.t, w)
      if p.set then
        pcall(p.set, inst, d, v)
      elseif v ~= nil or p.nilable then
        d.props[k] = v
      end
    elseif k == 'CFrame' and d.cls.isA.BasePart then
      d.props._cf = RT.unwire('CFrame', w)
    end
  end
end

local function loadTree(nodes)
  local svc = RT.services
  for _, n in ipairs(nodes or {}) do
    local parent = type(n.p) == 'string' and svc[n.p] or byId[n.p] or svc.Workspace
    local inst = byId[n.i]
    if inst and data[inst].cls.isA.BasePart and data[inst].shown then
      -- a level part: renamed / regrouped, with its attributes and tags
      if n.n then data[inst].props.Name = n.n end
      if n.at then for k, w in pairs(n.at) do data[inst].attrs[k] = type(w) == 'table' and w.t and RT.unwire(w.t, w.v) or w end end
      if n.t then for _, tag in ipairs(n.t) do RT.addTag(inst, tag) end end
      if parent ~= data[inst].parent then
        local d = data[inst]
        local od = data[d.parent]
        for i, ch in ipairs(od.children) do if ch == inst then tremove(od.children, i) break end end
        d.parent = parent
        local pd = data[parent]
        pd.children[#pd.children + 1] = inst
        if not RT.inWorkspace(inst) then d.shown = false RT.spatialRemove(inst, d) RT.emit({ 'del', d.id }) end
      end
    elseif classes[n.c] and not classes[n.c].service then
      inst = make(n.c, n.i)
      local d = data[inst]
      d.self = inst
      d.props.Name = n.n or n.c
      if n.s then d.props.Source = n.s end
      setPropsFromWire(inst, n.a)
      if n.at then for k, w in pairs(n.at) do d.attrs[k] = type(w) == 'table' and RT.unwire(w.t, w.v) or w end end
      -- parts kept out of the Workspace (in ServerStorage...) carry their record
      if n.part then applyPartRecord(inst, n.part) end
      d.parent = parent
      local pd = data[parent]
      pd.children[#pd.children + 1] = inst
      if n.t then for _, tag in ipairs(n.t) do RT.addTag(inst, tag) end end
    end
  end
  -- show what is now in view (scripts' parts in the workspace, values under players...), and tell
  -- the game about click detectors and prompts (what setParent's ancestry pass does for new ones)
  for _, inst in ipairs(RT.descendants(RT.game, {})) do
    local d = data[inst]
    if d.cls.bridge and not d.shown and d.cls.shown and d.cls.shown(inst, d) then RT.refreshShown(inst) end
    if d.cls.onAncestry and not d.cls.isA.BaseScript then d.cls.onAncestry(inst, d) end
  end
end

-- ---------------------------------------------------------------- entry points
local function result()
  flushPlayers()
  local out = { cmds = cmds, out = RT.takeOutput() }
  cmds = {}
  overflowed = false
  local ok, s = pcall(json.encode, out)
  if ok then return s end
  return json.encode({ cmds = {}, out = { { 'error', 'runtime: could not encode output: ' .. tostring(s), '' } } })
end

function __init(text)
  local ok, err = pcall(function()
    local j = json.decode(text)
    RT.role = j.role or 'server'
    RT.offline = j.offline == true
    RT.localUserId = j.localUser
    RT.maxPlayers = j.maxPlayers
    RT.catalog = j.catalog
    RT.jobId = j.jobId
    RT.setIdBase(j.idBase or (1 << 44))
    RT.BUDGET = j.budget or RT.BUDGET
    local game = RT.buildServices()
    -- the camera (client)
    if RT.role == 'client' then
      local cam = make('Camera')
      data[cam].props.Name = 'Camera'
      RT.camera = cam
      RT.setParent(cam, RT.services.Workspace)
    end
    buildSafe()
    local ws = RT.services.Workspace
    if j.world then
      local w = data[ws]
      w.props.Gravity = j.world.gravity or 196.2
      local l = data[RT.services.Lighting]
      l.props.ClockTime = j.world.clock or 14
      l.props.Sky = j.world.sky or ''
    end
    for _, r in ipairs(j.parts or {}) do partFromRecord(r, ws) end
    loadTree(j.tree)
    for _, p in ipairs(j.players or {}) do addPlayer(p[1], p[2], p[3] or '', p[4]) end
    RT.ready = true
    RT.startAll()
    for _, p in ipairs(j.players or {}) do
      if p[5] then spawnPlayerCharacter(p[1], p[5], p[6], p[7], p[8] or 0, p[9], p[10], p[11]) end
    end
    for _, n in ipairs(j.npcs or {}) do
      local f = makeFigure('n', n[1], n[2], n[3], n[4], n[5], n[6] or 0, n[7], n[8], n[9])
      npcs[n[1]] = f.model
    end
    RT.runDeferred()
  end)
  if not ok then RT.out('error', 'runtime: ' .. tostring(err), '') end
  return result()
end

local handlers = {}
RT.handlers = handlers

handlers['player+'] = function(e) addPlayer(e[2], e[3], e[4] or '', e[5]) end
handlers['player-'] = function(e) removePlayer(e[2]) end
handlers['spawn'] = function(e) spawnPlayerCharacter(e[2], e[3], e[4], e[5], e[6], e[7], e[8], e[9]) end
handlers['npc+'] = function(e)
  local f = makeFigure('n', e[2], e[3], e[4], e[5], e[6], e[7] or 0, e[8], e[9], e[10])
  npcs[e[2]] = f.model
end
handlers['npc-'] = function(e)
  local m = npcs[e[2]]
  npcs[e[2]] = nil
  local f = figures[figKey('n', e[2])]
  figures[figKey('n', e[2])] = nil
  if m and data[m] then RT.destroy(m) end
end
handlers['died'] = function(e)
  local f = figures[figKey(e[2], e[3])]
  if not f or not data[f.humanoid] then return end
  local hd = data[f.humanoid]
  if not hd.died then
    RT.setProp(f.humanoid, 'Health', 0, true)
    if not hd.died then RT.humanoidDied(f.humanoid, hd) end
  end
end
handlers['despawn'] = function(e)
  local k = figKey(e[2], e[3])
  local f = figures[k]
  if not f then return end
  figures[k] = nil
  if e[2] == 'p' then
    local p = players[e[3]]
    if p and data[p].props._character == f.model then
      RT.signalOf(p, data[p], 'CharacterRemoving'):Fire(f.model)
      data[p].props._character = nil
    end
  end
  if data[f.model] then RT.destroy(f.model) end
end
handlers['touch'] = function(e)
  local a, b = byId[e[2]], byId[e[3]]
  if not a or not b then return end
  local ad = data[a]
  local s = ad.signals[e[4] and 'TouchEnded' or 'Touched']
  if s then s:Fire(b) end
  -- a humanoid's Touched (its limb touched something)
  local bd = data[b]
  if bd.charPart and not e[4] then
    local f = figures[bd.charPart]
    if f and data[f.humanoid] then
      local hs = data[f.humanoid].signals.Touched
      if hs then hs:Fire(a, b) end
    end
  end
end
handlers['click'] = function(e)
  local cd, p = byId[e[2]], players[e[3]]
  if not cd or not p then return end
  local s = data[cd].signals[e[4] == 2 and 'RightMouseClick' or 'MouseClick']
  if s then s:Fire(p) end
end
handlers['hover'] = function(e)
  local cd, p = byId[e[2]], players[e[3]]
  if not cd or not p then return end
  local s = data[cd].signals[e[4] and 'MouseHoverEnter' or 'MouseHoverLeave']
  if s then s:Fire(p) end
end
handlers['prompt'] = function(e)
  local pr, p = byId[e[2]], players[e[3]]
  if not pr or not p then return end
  local s = data[pr].signals[e[4] and 'TriggerEnded' or 'Triggered']
  if s then s:Fire(p) end
end
handlers['chat'] = function(e)
  local p = players[e[2]]
  if p then RT.signalOf(p, data[p], 'Chatted'):Fire(e[3]) end
end
handlers['equip'] = function(e)
  local p = players[e[2]]
  if not p then return end
  local ch = data[p].props._character
  local bp = p:FindFirstChild('Backpack')
  if not ch or not data[ch] or not bp then return end
  -- put away what is held
  for _, t in ipairs({ tunpack(data[ch].children) }) do
    if data[t].cls.name == 'Tool' and data[t].id ~= e[3] then
      t.Parent = bp
      RT.signalOf(t, data[t], 'Unequipped'):Fire()
    end
  end
  local tool = byId[e[3]]
  if tool and data[tool] and data[tool].parent == bp then
    tool.Parent = ch
    RT.signalOf(tool, data[tool], 'Equipped'):Fire(RT.mouseOf(p))
  end
  dirtyTools[e[2]] = true
end
handlers['act'] = function(e)
  local tool = byId[e[3]]
  if not tool or not data[tool] or data[tool].cls.name ~= 'Tool' then return end
  -- only the tool the player holds (it is in their character)
  local p = players[e[2]]
  if not p or RT.charOfDesc(tool) ~= p then return end
  if e[4] then
    if data[tool].props.Enabled then RT.signalOf(tool, data[tool], 'Activated'):Fire() end
  else
    RT.signalOf(tool, data[tool], 'Deactivated'):Fire()
  end
end
handlers['mouse'] = function(e)
  local p = players[e[2]]
  if not p then return end
  local m = RT.mouseOf(p)
  local md = data[m]
  md.props._hit = CFrame.new(e[3], e[4], e[5])
  md.props._target = e[6] ~= 0 and byId[e[6]] or nil
  md.props._origin = CFrame.new(e[7], e[8], e[9])
  md.props._x, md.props._y = e[10], e[11]
  if e[12] then
    local s = md.signals[e[12]]
    if s then s:Fire() end
  end
end
handlers['seat'] = function(e)
  local f = figures[figKey(e[2], e[3])]
  if not f then return end
  local seat = e[4] ~= 0 and byId[e[4]] or nil
  if seat and (not data[seat] or not data[seat].cls.isA.Seat) then return end
  local hd = data[f.humanoid]
  if seat and data[seat].props._occupant and data[seat].props._occupant ~= f.humanoid then return end
  local old = hd.props._seat
  if old == seat then return end
  if old and data[old] then data[old].props._occupant = nil end
  hd.props._seat = seat
  hd.props.Sit = seat ~= nil
  if seat then data[seat].props._occupant = f.humanoid end
  local s = hd.signals.Seated
  if s then s:Fire(seat ~= nil, seat) end
  if old and data[old] then local ps = data[old].propSignals and data[old].propSignals.Occupant if ps then ps:Fire() end end
  if seat then local ps = data[seat].propSignals and data[seat].propSignals.Occupant if ps then ps:Fire() end end
end
handlers['drive'] = function(e)
  local seat = byId[e[2]]
  if not seat or not data[seat] or not data[seat].cls.isA.Seat then return end
  local d = data[seat]
  if e[5] then
    local f = figures[figKey('p', e[5])]
    if not f or d.props._occupant ~= f.humanoid then return end
  end
  local th, st = e[3], e[4]
  if d.props._throttle ~= th then d.props._throttle = th local ps = d.propSignals and d.propSignals.Throttle if ps then ps:Fire() end local c = d.signals.Changed if c then c:Fire('Throttle') end end
  if d.props._steer ~= st then d.props._steer = st local ps = d.propSignals and d.propSignals.Steer if ps then ps:Fire() end local c = d.signals.Changed if c then c:Fire('Steer') end end
end
handlers['remote'] = function(e)
  local r = byId[e[2]]
  if not r or not data[r] then return end
  local args = {}
  for i, w in ipairs(e[4] or {}) do args[i] = fromWire(w) end
  if RT.role == 'server' then
    local p = players[e[3]]
    if not p then return end
    RT.signalOf(r, data[r], 'OnServerEvent'):Fire(p, tunpack(args, 1, #(e[4] or {})))
  else
    RT.signalOf(r, data[r], 'OnClientEvent'):Fire(tunpack(args, 1, #(e[4] or {})))
  end
end
handlers['invoke'] = function(e)
  -- another machine asks this one: run the callback, answer with 'answer'
  local r = byId[e[2]]
  local token, from = e[4], e[3]
  local args = {}
  for i, w in ipairs(e[5] or {}) do args[i] = fromWire(w) end
  local cb = r and data[r] and (RT.role == 'server' and data[r].props.OnServerInvoke or data[r].props.OnClientInvoke)
  local co = co_create(function()
    local res
    if type(cb) ~= 'function' then
      res = {}
    elseif RT.role == 'server' then
      res = tpack(cb(players[from], tunpack(args)))
    else
      res = tpack(cb(tunpack(args)))
    end
    local w = {}
    for i = 1, res.n or #res do w[i] = toWire(res[i]) end
    RT.emit({ 'answer', token, from, w })
  end)
  RT.threadScript[co] = r
  RT.resumeThread(co)
end
handlers['answer'] = function(e)
  local w = invokes[e[2]]
  if not w then return end
  -- on the server, e[4] is who answered (the host stamps it): only the player asked may
  if RT.role == 'server' and w.from ~= 0 and e[4] ~= w.from then return end
  invokes[e[2]] = nil
  local co = w.co
  local vals = {}
  for i, w in ipairs(e[3] or {}) do vals[i] = fromWire(w) end
  RT.resumeThread(co, tunpack(vals, 1, #(e[3] or {})))
end
handlers['part+'] = function(e)
  if byId[e[2][1]] then return end
  partFromRecord(e[2], RT.services.Workspace)
  local p = byId[e[2][1]]
  local ws = RT.services.Workspace
  local s = data[ws].signals.ChildAdded
  if s then s:Fire(p) end
  local s2 = data[ws].signals.DescendantAdded
  if s2 then s2:Fire(p) end
end
handlers['part-'] = function(e)
  local p = byId[e[2]]
  if not p then return end
  local d = data[p]
  d.shown = false   -- (already gone from the game)
  RT.destroy(p)
end
handlers['partchg'] = function(e)
  local p = byId[e[2][1]]
  if not p then return end
  local d = data[p]
  d.applying = true
  applyPartRecord(p, e[2])
  d.applying = false
  RT.spatialMoved(p, d)
end
handlers['key'] = function(e)
  RT.keysDown = RT.keysDown or {}
  RT.keysDown[e[2]] = e[3] == true
  local uis = RT.services.UserInputService
  local kc = RT.enumItem('KeyCode', e[2])
  local ut = RT.enumItem('UserInputType', e[2]) or Enum.UserInputType.Keyboard
  local io = setmetatable({ KeyCode = kc or Enum.KeyCode.Unknown, UserInputType = kc and Enum.UserInputType.Keyboard or ut,
    UserInputState = e[3] and Enum.UserInputState.Begin or Enum.UserInputState.End, Position = v3(RT.mouseX or 0, RT.mouseY or 0, 0) }, { __type = 'InputObject' })
  RT.signalOf(uis, data[uis], e[3] and 'InputBegan' or 'InputEnded'):Fire(io, e[4] == true)
  if e[3] and RT.actions then
    for name, a in pairs(RT.actions) do
      for _, k in ipairs(a.keys) do
        if k == io.KeyCode or k == io.UserInputType then RT.spawnThread(a.script, a.fn, name, Enum.UserInputState.Begin, io) end
      end
    end
  end
  -- the old Mouse KeyDown
  if RT.localPlayer and kc then
    local m = RT.mouseOf(RT.localPlayer)
    local s = data[m].signals[e[3] and 'KeyDown' or 'KeyUp']
    if s then s:Fire(kc.Name:lower()) end
  end
end
handlers['gui'] = function(e)
  local el = byId[e[2]]
  if not el or not data[el] then return end
  local d = data[el]
  if e[3] == 'text' then
    d.props.Text = e[4]
    local ps = d.propSignals and d.propSignals.Text
    if ps then ps:Fire() end
    local c = d.signals.Changed
    if c then c:Fire('Text') end
    return
  end
  if e[3] == 'size' then
    d.props._absSize = T.Vector2.new(e[4], e[5])
    d.props._absPos = T.Vector2.new(e[6], e[7])
    return
  end
  local s = d.signals[e[3]]
  if s then
    if e[3] == 'FocusLost' then s:Fire(e[4] == true) else s:Fire() end
  end
end
handlers['camera'] = function(e)
  local cam = RT.camera
  if not cam then return end
  local d = data[cam]
  d.props._cf = CFrame.new(e[2], e[3], e[4], e[5], e[6], e[7], e[8])
  d.props.FieldOfView = e[9]
  d.props._vp = T.Vector2.new(e[10], e[11])
  RT.mouseX, RT.mouseY = e[12], e[13]
end
handlers['world'] = function(e)
  local l = data[RT.services.Lighting]
  if e[2] == 'ClockTime' then l.props.ClockTime = e[3] end
end
handlers['input'] = function(e) RT.input = e[2] end
-- the command bar (the editor's, or an agent's run_lua): code in the scripts' environment
handlers['run'] = function(e)
  local env = scriptEnv(nil)
  local fn, err = load(RT.luau(tostring(e[2] or '')), '=Command', 't', env)
  if not fn then RT.out('error', tostring(err), 'Command') return end
  local co = co_create(function()
    local r = tpack(fn())
    if r.n > 0 then
      local t = {}
      for i = 1, r.n do t[i] = tostring(r[i]) end
      RT.out('print', table.concat(t, ' '), 'Command')
    end
  end)
  RT.resumeThread(co)
end
handlers['moved'] = function(e)
  local f = figures[figKey('n', e[2])]
  if not f or not data[f.humanoid] then return end
  local s = data[f.humanoid].signals.MoveToFinished
  if s then s:Fire(true) end
end

-- client camera projections (the host sends the camera every frame)
function RT.worldToScreen(cam, p)
  local d = data[cam]
  local c = d.props._cf or CFrame.identity
  local lp = c:PointToObjectSpace(p)
  local vp = d.props._vp or T.Vector2.new(800, 600)
  local f = 1 / math.tan(math.rad(d.props.FieldOfView) / 2)
  local aspect = vp.X / vp.Y
  if lp.Z >= 0 then return v3(-1, -1, -lp.Z), false end
  local x = (lp.X / -lp.Z) * f / aspect
  local y = (lp.Y / -lp.Z) * f
  local sx, sy = (x + 1) / 2 * vp.X, (1 - y) / 2 * vp.Y
  return v3(sx, sy, -lp.Z), sx >= 0 and sy >= 0 and sx <= vp.X and sy <= vp.Y
end
function RT.screenRay(cam, sx, sy)
  local d = data[cam]
  local c = d.props._cf or CFrame.identity
  local vp = d.props._vp or T.Vector2.new(800, 600)
  local f = 1 / math.tan(math.rad(d.props.FieldOfView) / 2)
  local aspect = vp.X / vp.Y
  local x = (sx / vp.X) * 2 - 1
  local y = 1 - (sy / vp.Y) * 2
  local dir = c:VectorToWorldSpace(v3(x * aspect / f, y / f, -1)).Unit
  return T.Ray.new(c.Position, dir)
end

-- figures every frame: [kind(0 player / 1 npc), key, x, y, z, yaw, health, maxHealth, moveX, moveZ] x n
local FIG_STRIDE = 10
local function applyFigures(fl)
  for i = 1, #fl, FIG_STRIDE do
    local kind = fl[i] == 0 and 'p' or 'n'
    local f = figures[figKey(kind, fl[i + 1])]
    if f and data[f.humanoid] then
      placeLimbs(f, fl[i + 2], fl[i + 3], fl[i + 4], fl[i + 5])
      local hd = data[f.humanoid]
      hd.props._move = v3(fl[i + 8], 0, fl[i + 9])
      if hd.props.MaxHealth ~= fl[i + 7] then RT.setProp(f.humanoid, 'MaxHealth', fl[i + 7], true) end
      if hd.props.Health ~= fl[i + 6] then
        if fl[i + 6] > 0 and hd.died then hd.died = false end
        RT.setProp(f.humanoid, 'Health', fl[i + 6], true)
      end
    end
  end
end

-- body poses every frame: [id, x, y, z, qx, qy, qz, qw, vx, vy, vz] x n (parts the game simulates)
local POSE_STRIDE = 11
local function applyPoses(bp)
  for i = 1, #bp, POSE_STRIDE do
    local p = byId[bp[i]]
    if p then
      local d = data[p]
      d.props._cf = CFrame.new(bp[i + 1], bp[i + 2], bp[i + 3], bp[i + 4], bp[i + 5], bp[i + 6], bp[i + 7])
      d.props._pos = nil
      d.props._vel = v3(bp[i + 8], bp[i + 9], bp[i + 10])
      RT.spatialMoved(p, d)
    end
  end
end

-- property updates from the game: [id, prop, wire value]
local function applyUpdates(u)
  for _, x in ipairs(u) do
    local inst = byId[x[1]]
    if inst then
      local d = data[inst]
      local p = d.cls.props[x[2]]
      if p then
        local v = RT.unwire(p.t, x[3])
        d.applying = true
        RT.setProp(inst, x[2], v, true)
        d.applying = false
      end
    end
  end
end

function __step(text)
  local ok, err = pcall(function()
    local dok, j = pcall(json.decode, text)
    if not dok or type(j) ~= 'table' then
      RT.out('warn', 'runtime: a frame\'s events could not be read (left out)', '')
      j = {}
    end
    local dt = j.dt or RT.FRAME
    if j.bp then applyPoses(j.bp) end
    if j.fig then applyFigures(j.fig) end
    if j.u then applyUpdates(j.u) end
    for _, e in ipairs(j.ev or {}) do
      local h = handlers[e[1]]
      if h then
        local hok, herr = pcall(h, e)
        if not hok then RT.out('error', 'runtime (' .. tostring(e[1]) .. '): ' .. tostring(herr), '') end
      end
    end
    -- the frame: tweens, waits, then Heartbeat (Stepped before physics on the game side is the same frame here)
    RT.stepTweens(dt)
    local rs = RT.services.RunService
    local rd = data[rs]
    local st = rd.signals.Stepped
    if st then st:Fire(RT.now(), dt) end
    RT.runScheduler(dt)
    if RT.renderBinds then
      local list = {}
      for name, b in pairs(RT.renderBinds) do list[#list + 1] = b end
      table.sort(list, function(a, b) return a.prio < b.prio end)
      for _, b in ipairs(list) do RT.spawnThread(b.script, b.fn, dt) end
    end
    local rss = rd.signals.RenderStepped
    if rss and RT.role == 'client' then rss:Fire(dt) end
    local hb = rd.signals.Heartbeat
    if hb then hb:Fire(dt) end
    RT.runDeferred()
  end)
  if not ok then RT.out('error', 'runtime: ' .. tostring(err), '') end
  return result()
end
