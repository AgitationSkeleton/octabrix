-- Octabrix script runtime, part 3: instances. The tree (game, its services, everything under them),
-- the classes and their properties, events and methods.
--
-- Bridged classes (parts, humanoids, tools, values under leaderstats, sounds, messages, GUI...) are
-- mirrored to the game: while an instance of one is "shown" (its class decides, usually: under the
-- Workspace, or under a player), every change goes out as a command:
--   {'new', id, class, parentId, props}   {'set', id, prop, value}   {'del', id}   {'call', id, method, args...}
-- and the game's own changes come back as updates that do not go out again (bridge.lua).

local RT = RT
local T = RT.types
local Vector3, CFrame, Color3, BrickColor, UDim2, Enum = T.Vector3, T.CFrame, T.Color3, T.BrickColor, T.UDim2, T.Enum
local v3, c3, cf = RT.v3, RT.c3, RT.cf
local typeof = RT.typeof
local type, tostring, tonumber, pairs, ipairs, next, setmetatable, getmetatable, rawget, rawset, error, select =
  type, tostring, tonumber, pairs, ipairs, next, setmetatable, getmetatable, rawget, rawset, error, select
local sfmt = string.format
local tinsert, tremove, tconcat = table.insert, table.remove, table.concat
local floor, abs, rad, deg, max, min = math.floor, math.abs, math.rad, math.deg, math.max, math.min

local classes = {}
RT.classes = classes
local data = setmetatable({}, { __mode = 'k' })   -- proxy -> internal record
RT.data = data
local byId = {}                                     -- id -> proxy (live and in-tree instances)
RT.byId = byId
local nextId = 1
--- New instance ids: a range per VM role (bridge.lua sets the base), so ids never collide.
function RT.setIdBase(base) nextId = base end
local function newId() nextId = nextId + 1 return nextId - 1 end

local InstMT = { __type = 'Instance' }
RT.InstMT = InstMT

local function isInst(v) return getmetatable(v) == InstMT end
RT.isInst = isInst

local function cls(name, super, def)
  def = def or {}
  local c = {
    name = name,
    super = super and classes[super] or nil,
    props = {}, methods = {}, events = {},
    creatable = def.creatable ~= false and not def.service and not def.abstract,
    service = def.service, abstract = def.abstract,
    bridge = def.bridge, shown = def.shown,
    init = def.init,
  }
  if c.super then
    for k, v in pairs(c.super.props) do c.props[k] = v end
    for k, v in pairs(c.super.methods) do c.methods[k] = v end
    for k, v in pairs(c.super.events) do c.events[k] = v end
    if c.bridge == nil then c.bridge = c.super.bridge end
    if c.shown == nil then c.shown = c.super.shown end
  end
  for k, v in pairs(def.props or {}) do v.name = k c.props[k] = v end
  for k, v in pairs(def.methods or {}) do c.methods[k] = v end
  for _, e in ipairs(def.events or {}) do c.events[e] = true end
  -- lower-case aliases of methods (old-style names: findFirstChild, getChildren, destroy...)
  for k, v in pairs(c.methods) do
    local lk = k:sub(1, 1):lower() .. k:sub(2)
    if c.methods[lk] == nil then c.methods[lk] = v end
  end
  -- hooks set on a class later (onShown, signalHooks...) reach its subclasses
  if c.super then setmetatable(c, { __index = c.super }) end
  c.isA = { [name] = true }
  if c.super then for k in pairs(c.super.isA) do c.isA[k] = true end end
  classes[name] = c
  return c
end
RT.defclass = cls

-- ---------------------------------------------------------------- property types
local function coerce(p, v, inst)
  local t = p.t
  if t == 'any' then return v end
  if v == nil then
    if p.nilable or t == 'Instance' then return nil end
  end
  if t == 'string' then
    if type(v) == 'string' then return v end
    if type(v) == 'number' then return tostring(v) end
  elseif t == 'number' then
    local n = tonumber(v)
    if n then
      if n ~= n then n = 0 end
      if p.min and n < p.min then n = p.min end
      if p.max and n > p.max then n = p.max end
      return n
    end
  elseif t == 'int' then
    local n = tonumber(v)
    if n then return floor(n + 0.5) end
  elseif t == 'bool' then
    return v and true or false
  elseif t == 'Instance' then
    if isInst(v) then return v end
  elseif t == 'BrickColor' then
    if RT.isBC(v) then return v end
    if type(v) == 'string' or type(v) == 'number' then return BrickColor.new(v) end
  elseif t:sub(1, 5) == 'Enum.' then
    local e = RT.enumItem(t:sub(6), v)
    if e then return e end
  elseif typeof(v) == t then
    return v
  end
  error(sfmt('Unable to assign property %s. %s expected, got %s', p.name, t, typeof(v)), 4)
end

-- ---------------------------------------------------------------- the proxy
local function fullName(inst)
  local parts = {}
  local d = data[inst]
  while d do
    if d.cls.name == 'DataModel' then break end
    tinsert(parts, 1, d.props.Name)
    d = d.parent and data[d.parent]
  end
  return tconcat(parts, '.')
end
RT.fullName = fullName

local function signalOf(inst, d, name)
  local s = d.signals[name]
  if not s then
    local hooks = d.cls.signalHooks and d.cls.signalHooks[name]
    s = RT.newSignal(name, hooks and function() hooks(inst, d, true) end, hooks and function() hooks(inst, d, false) end)
    d.signals[name] = s
  end
  return s
end
RT.signalOf = signalOf

InstMT.__index = function(inst, key)
  local d = data[inst]
  if not d then error('attempt to use a destroyed or invalid instance', 2) end
  local c = d.cls
  local p = c.props[key]
  if p then
    if p.get then return p.get(inst, d) end
    local v = d.props[key]
    return v
  end
  local m = c.methods[key]
  if m then return m end
  if c.events[key] then return signalOf(inst, d, key) end
  -- a child by name
  for _, ch in ipairs(d.children) do
    if data[ch].props.Name == key then return ch end
  end
  error(sfmt('%s is not a valid member of %s "%s"', tostring(key), c.name, fullName(inst)), 2)
end

local function changed(inst, d, key, old, new)
  local c = d.cls
  local p = c.props[key]
  if p and p.changed then p.changed(inst, d, old, new) end
  if d.shown and p and p.bridged then RT.emit({ 'set', d.id, key, RT.wire(new) }) end
  local s = d.signals.Changed
  if s then
    if c.valueClass and key == 'Value' then s:Fire(new) else s:Fire(key) end
  end
  local ps = d.propSignals and d.propSignals[key]
  if ps then ps:Fire() end
  if RT.onChanged then RT.onChanged(inst, d, key) end
end
RT.changed = changed

--- Set a property's stored value (no checks), firing Changed; `quiet`: the game's own update (not sent back).
function RT.setProp(inst, key, value, quiet)
  local d = data[inst]
  if not d then return end
  local old = d.props[key]
  if old == value then return end
  d.props[key] = value
  if quiet then
    local wasShown = d.shown
    d.shown = false
    changed(inst, d, key, old, value)
    d.shown = wasShown
  else
    changed(inst, d, key, old, value)
  end
end

InstMT.__newindex = function(inst, key, value)
  local d = data[inst]
  if not d then error('attempt to use a destroyed or invalid instance', 2) end
  local p = d.cls.props[key]
  if not p then error(sfmt('%s is not a valid member of %s "%s"', tostring(key), d.cls.name, fullName(inst)), 2) end
  if p.ro then error(sfmt('Unable to assign property %s. Property is read only', key), 2) end
  if p.set then return p.set(inst, d, value) end
  value = coerce(p, value, inst)
  local old = d.props[key]
  if old == value then return end
  d.props[key] = value
  changed(inst, d, key, old, value)
end
InstMT.__tostring = function(inst)
  local d = data[inst]
  return d and d.props.Name or 'Instance'
end
InstMT.__eq = rawequal

-- ---------------------------------------------------------------- creation and the tree
local function make(className, id, props)
  local c = classes[className]
  if not c then error('Unable to create an Instance of type "' .. tostring(className) .. '"', 3) end
  local inst = setmetatable({}, InstMT)
  local d = { id = id or newId(), cls = c, props = {}, children = {}, parent = nil, signals = {}, attrs = {}, tags = {}, shown = false }
  for k, p in pairs(c.props) do
    if p.default ~= nil and not p.get then
      local dv = p.default
      if type(dv) == 'function' then dv = dv() end
      d.props[k] = dv
    end
  end
  d.props.Name = className
  data[inst] = d
  byId[d.id] = inst
  if c.init then c.init(inst, d) end
  if props then for k, v in pairs(props) do d.props[k] = v end end
  return inst
end
RT.make = make

local function isAncestor(a, b)   -- is a an ancestor of b?
  local d = data[b]
  while d and d.parent do
    if d.parent == a then return true end
    d = data[d.parent]
  end
  return false
end

--- Recompute shown-ness for inst and its descendants after a move; emits new/del for bridged ones.
local function refreshShown(inst)
  local d = data[inst]
  if not d then return end
  local c = d.cls
  local want = false
  if c.bridge and c.shown then want = c.shown(inst, d) and true or false end
  if want ~= d.shown then
    if want then
      d.shown = true
      RT.emit({ 'new', d.id, c.name, d.parent and data[d.parent] and data[d.parent].id or 0, RT.wireProps(inst, d) })
      if c.onShown then c.onShown(inst, d, true) end
    else
      d.shown = false
      RT.emit({ 'del', d.id })
      if c.onShown then c.onShown(inst, d, false) end
    end
  elseif d.shown then
    -- shown before and still: a new parent
    RT.emit({ 'set', d.id, 'Parent', d.parent and data[d.parent] and data[d.parent].id or 0 })
  end
  for _, ch in ipairs(d.children) do refreshShown(ch) end
end
RT.refreshShown = refreshShown

local function fireUp(inst, name, ...)
  local d = data[inst]
  while d do
    local s = d.signals[name]
    if s then s:Fire(...) end
    d = d.parent and data[d.parent]
  end
end

local function setParent(inst, newParent)
  local d = data[inst]
  if d.locked then error(sfmt('The Parent property of %s is locked, current parent: NULL, new parent %s', d.props.Name, newParent and data[newParent].props.Name or 'NULL'), 3) end
  if newParent ~= nil and not isInst(newParent) then error('Unable to assign property Parent. Instance expected, got ' .. typeof(newParent), 3) end
  if newParent == inst or (newParent and isAncestor(inst, newParent)) then error('Attempt to set parent of ' .. fullName(inst) .. ' to ' .. (newParent and fullName(newParent) or 'NULL') .. ' would result in circular reference', 3) end
  local old = d.parent
  if old == newParent then return end
  if d.cls.service then error('Unable to change the Parent of a service', 3) end
  if old then
    local od = data[old]
    for i, ch in ipairs(od.children) do if ch == inst then tremove(od.children, i) break end end
    local s = od.signals.ChildRemoved
    if s then s:Fire(inst) end
    -- DescendantRemoving on the old ancestors, for inst and its descendants
    local function each(x)
      fireUp(old, 'DescendantRemoving', x)
      for _, ch in ipairs(data[x].children) do each(ch) end
    end
    each(inst)
  end
  d.parent = newParent
  if newParent then
    local nd = data[newParent]
    nd.children[#nd.children + 1] = inst
  end
  refreshShown(inst)
  if d.cls.onParent then d.cls.onParent(inst, d, old, newParent) end
  local s = d.signals.AncestryChanged
  if s then s:Fire(inst, newParent) end
  local ps = d.propSignals and d.propSignals.Parent
  if ps then ps:Fire() end
  local cs = d.signals.Changed
  if cs then cs:Fire('Parent') end
  -- descendants' AncestryChanged and script starts
  local function after(x)
    local xd = data[x]
    if x ~= inst then
      local a = xd.signals.AncestryChanged
      if a then a:Fire(inst, newParent) end
    end
    if xd.cls.onAncestry then xd.cls.onAncestry(x, xd) end
    for _, ch in ipairs(xd.children) do after(ch) end
  end
  after(inst)
  if newParent then
    local ns = data[newParent].signals.ChildAdded
    if ns then ns:Fire(inst) end
    local function each(x)
      fireUp(newParent, 'DescendantAdded', x)
      for _, ch in ipairs(data[x].children) do each(ch) end
    end
    each(inst)
  end
end
RT.setParent = setParent

-- ---------------------------------------------------------------- Instance (base)
local function childNamed(inst, name, recursive)
  local d = data[inst]
  for _, ch in ipairs(d.children) do
    if data[ch].props.Name == name then return ch end
  end
  if recursive then
    for _, ch in ipairs(d.children) do
      local r = childNamed(ch, name, true)
      if r then return r end
    end
  end
  return nil
end

local function descendants(inst, out)
  for _, ch in ipairs(data[inst].children) do
    out[#out + 1] = ch
    descendants(ch, out)
  end
  return out
end
RT.descendants = descendants

local function self_(inst, m)
  if not isInst(inst) or not data[inst] then error(sfmt("Expected ':' not '.' calling member function %s", m), 3) end
  return data[inst]
end

local function destroy(inst)
  local d = data[inst]
  if not d or d.destroyed then return end
  local s = d.signals.Destroying
  if s then s:Fire() end
  for _, ch in ipairs({ table.unpack(d.children) }) do destroy(ch) end
  if not d.locked then
    d.locked = false
    setParent(inst, nil)
  end
  d.locked = true
  d.destroyed = true
  if d.cls.onDestroy then d.cls.onDestroy(inst, d) end
  for _, sig in pairs(d.signals) do sig:DisconnectAll() end
  byId[d.id] = nil
end
RT.destroy = destroy

local function clone(inst)
  local d = data[inst]
  if not d.props.Archivable and d.props.Archivable ~= nil then return nil end
  if d.cls.service then return nil end
  local c = make(d.cls.name)
  local cd = data[c]
  for k, v in pairs(d.props) do
    if k ~= 'Parent' then cd.props[k] = v end
  end
  for k, v in pairs(d.attrs) do cd.attrs[k] = v end
  for k, v in pairs(d.tags) do cd.tags[k] = v end
  if d.cls.onClone then d.cls.onClone(inst, d, c, cd) end
  for _, ch in ipairs(d.children) do
    local cc = clone(ch)
    if cc then
      data[cc].parent = c
      cd.children[#cd.children + 1] = cc
    end
  end
  return c
end
RT.clone = clone

local ATTR_TYPES = { string = true, number = true, boolean = true, Vector3 = true, Vector2 = true, Color3 = true, CFrame = true, UDim2 = true, BrickColor = true, EnumItem = true }

cls('Instance', nil, {
  abstract = true,
  props = {
    Name = { t = 'string', default = 'Instance', bridged = true },
    ClassName = { t = 'string', ro = true, get = function(_, d) return d.cls.name end },
    Parent = { t = 'Instance', get = function(_, d) return d.parent end, set = function(inst, _, v) setParent(inst, v) end },
    Archivable = { t = 'bool', default = true },
  },
  events = { 'Changed', 'ChildAdded', 'ChildRemoved', 'DescendantAdded', 'DescendantRemoving', 'AncestryChanged', 'Destroying', 'AttributeChanged' },
  methods = {
    Destroy = function(self) self_(self, 'Destroy') destroy(self) end,
    Remove = function(self) self_(self, 'Remove') setParent(self, nil) end,
    Clone = function(self) self_(self, 'Clone') return clone(self) end,
    ClearAllChildren = function(self)
      local d = self_(self, 'ClearAllChildren')
      for _, ch in ipairs({ table.unpack(d.children) }) do destroy(ch) end
    end,
    FindFirstChild = function(self, name, recursive)
      self_(self, 'FindFirstChild')
      return childNamed(self, tostring(name), recursive)
    end,
    FindFirstChildOfClass = function(self, cn)
      for _, ch in ipairs(self_(self, 'FindFirstChildOfClass').children) do if data[ch].cls.name == cn then return ch end end
      return nil
    end,
    FindFirstChildWhichIsA = function(self, cn, recursive)
      local d = self_(self, 'FindFirstChildWhichIsA')
      for _, ch in ipairs(d.children) do if data[ch].cls.isA[cn] then return ch end end
      if recursive then
        for _, ch in ipairs(d.children) do
          local r = ch:FindFirstChildWhichIsA(cn, true)
          if r then return r end
        end
      end
      return nil
    end,
    FindFirstAncestor = function(self, name)
      local d = self_(self, 'FindFirstAncestor')
      local p = d.parent
      while p do
        if data[p].props.Name == name then return p end
        p = data[p].parent
      end
      return nil
    end,
    FindFirstAncestorOfClass = function(self, cn)
      local p = self_(self, 'FindFirstAncestorOfClass').parent
      while p do
        if data[p].cls.name == cn then return p end
        p = data[p].parent
      end
      return nil
    end,
    FindFirstAncestorWhichIsA = function(self, cn)
      local p = self_(self, 'FindFirstAncestorWhichIsA').parent
      while p do
        if data[p].cls.isA[cn] then return p end
        p = data[p].parent
      end
      return nil
    end,
    FindFirstDescendant = function(self, name)
      self_(self, 'FindFirstDescendant')
      return childNamed(self, tostring(name), true)
    end,
    WaitForChild = function(self, name, timeout)
      self_(self, 'WaitForChild')
      name = tostring(name)
      local found = childNamed(self, name)
      if found then return found end
      local start = RT.now()
      local warned = false
      while true do
        RT.wait(0)
        found = childNamed(self, name)
        if found then return found end
        if timeout and RT.now() - start >= timeout then return nil end
        if not timeout and not warned and RT.now() - start >= 5 then
          warned = true
          RT.out('warn', 'Infinite yield possible on \'' .. fullName(self) .. ':WaitForChild("' .. name .. '")\'', RT.currentScript() and fullName(RT.currentScript()) or '')
        end
      end
    end,
    GetChildren = function(self)
      local d = self_(self, 'GetChildren')
      local out = {}
      for i, ch in ipairs(d.children) do out[i] = ch end
      return out
    end,
    GetDescendants = function(self) self_(self, 'GetDescendants') return descendants(self, {}) end,
    IsA = function(self, cn) return self_(self, 'IsA').cls.isA[cn] == true end,
    IsDescendantOf = function(self, other) self_(self, 'IsDescendantOf') return other ~= nil and isAncestor(other, self) end,
    IsAncestorOf = function(self, other) self_(self, 'IsAncestorOf') return other ~= nil and isAncestor(self, other) end,
    GetFullName = function(self) self_(self, 'GetFullName') return fullName(self) end,
    GetAttribute = function(self, k) return self_(self, 'GetAttribute').attrs[k] end,
    SetAttribute = function(self, k, v)
      local d = self_(self, 'SetAttribute')
      if type(k) ~= 'string' then error('Attribute names are strings', 2) end
      if v ~= nil and not ATTR_TYPES[typeof(v)] then error(typeof(v) .. ' is not a supported attribute type', 2) end
      if d.attrs[k] == v then return end
      d.attrs[k] = v
      if d.shown and d.cls.bridgeAttrs then RT.emit({ 'attr', d.id, k, RT.wire(v) }) end
      local s = d.signals.AttributeChanged
      if s then s:Fire(k) end
      local as = d.attrSignals and d.attrSignals[k]
      if as then as:Fire() end
    end,
    GetAttributes = function(self)
      local out = {}
      for k, v in pairs(self_(self, 'GetAttributes').attrs) do out[k] = v end
      return out
    end,
    GetAttributeChangedSignal = function(self, k)
      local d = self_(self, 'GetAttributeChangedSignal')
      d.attrSignals = d.attrSignals or {}
      local s = d.attrSignals[k]
      if not s then s = RT.newSignal('AttributeChanged ' .. k) d.attrSignals[k] = s end
      return s
    end,
    GetPropertyChangedSignal = function(self, k)
      local d = self_(self, 'GetPropertyChangedSignal')
      if not d.cls.props[k] then error(tostring(k) .. ' is not a valid property name.', 2) end
      d.propSignals = d.propSignals or {}
      local s = d.propSignals[k]
      if not s then s = RT.newSignal(k .. ' changed') d.propSignals[k] = s end
      return s
    end,
    AddTag = function(self, tag) RT.addTag(self, tostring(tag)) end,
    RemoveTag = function(self, tag) RT.removeTag(self, tostring(tag)) end,
    HasTag = function(self, tag) return self_(self, 'HasTag').tags[tostring(tag)] == true end,
    GetTags = function(self)
      local out = {}
      for k in pairs(self_(self, 'GetTags').tags) do out[#out + 1] = k end
      table.sort(out)
      return out
    end,
  },
})

-- plain containers
cls('Folder', 'Instance')
cls('Configuration', 'Instance')

-- ---------------------------------------------------------------- values
local function valueClass(name, t, default)
  -- (values under a player's leaderstats reach the scoreboard as a whole: bridge.lua 'stats')
  cls(name, 'Instance', {
    props = { Value = { t = t, default = default, bridged = true, nilable = t == 'Instance' } },
    events = { 'Changed' },
  })
end
valueClass('IntValue', 'int', 0)
valueClass('NumberValue', 'number', 0)
valueClass('StringValue', 'string', '')
valueClass('BoolValue', 'bool', false)
valueClass('Vector3Value', 'Vector3', function() return Vector3.zero end)
valueClass('CFrameValue', 'CFrame', function() return CFrame.identity end)
valueClass('Color3Value', 'Color3', function() return c3(1, 1, 1) end)
valueClass('BrickColorValue', 'BrickColor', function() return BrickColor.new(194) end)
valueClass('ObjectValue', 'Instance', nil)
-- (Changed on a value fires with the new value, not the property name: see changed())
for _, n in ipairs({ 'IntValue', 'NumberValue', 'StringValue', 'BoolValue', 'Vector3Value', 'CFrameValue', 'Color3Value', 'BrickColorValue', 'ObjectValue' }) do
  classes[n].valueClass = true
end

-- ---------------------------------------------------------------- scripts
-- Script (server), LocalScript (client), ModuleScript (require). Source is the code; Enabled /
-- Disabled start and stop it. A script runs once it is in a place that runs it (bridge.lua's
-- RT.runsHere) and enabled.
local scriptCommon = {
  Source = { t = 'string', default = '' },
  Enabled = { t = 'bool', default = true, changed = function(inst, d, old, new)
    if new then RT.maybeStart(inst) else RT.stopScript(inst) end
  end },
  Disabled = { t = 'bool', get = function(_, d) return not d.props.Enabled end, set = function(inst, d, v) inst.Enabled = not v end },
  RunContext = { t = 'Enum.RunContext', default = function() return Enum.RunContext.Legacy end },
}
cls('LuaSourceContainer', 'Instance', { abstract = true, props = { Source = scriptCommon.Source } })
cls('BaseScript', 'LuaSourceContainer', {
  abstract = true,
  props = { Enabled = scriptCommon.Enabled, Disabled = scriptCommon.Disabled, RunContext = scriptCommon.RunContext },
})
classes.BaseScript.onAncestry = function(inst) RT.maybeStart(inst) end
classes.BaseScript.onDestroy = function(inst) RT.stopScript(inst) end
cls('Script', 'BaseScript')
cls('LocalScript', 'BaseScript')
cls('ModuleScript', 'LuaSourceContainer')

-- ---------------------------------------------------------------- events between machines
cls('RemoteEvent', 'Instance', {
  events = { 'OnServerEvent', 'OnClientEvent' },
  methods = {
    FireServer = function(self, ...) RT.remoteFire(self, 'server', nil, ...) end,
    FireClient = function(self, player, ...) RT.remoteFire(self, 'client', player, ...) end,
    FireAllClients = function(self, ...) RT.remoteFire(self, 'all', nil, ...) end,
  },
})
cls('UnreliableRemoteEvent', 'RemoteEvent')
cls('RemoteFunction', 'Instance', {
  props = {
    OnServerInvoke = { t = 'any', nilable = true },
    OnClientInvoke = { t = 'any', nilable = true },
  },
  methods = {
    InvokeServer = function(self, ...) return RT.remoteInvoke(self, 'server', nil, ...) end,
    InvokeClient = function(self, player, ...) return RT.remoteInvoke(self, 'client', player, ...) end,
  },
})
cls('BindableEvent', 'Instance', {
  events = { 'Event' },
  methods = { Fire = function(self, ...) RT.signalOf(self, data[self], 'Event'):Fire(...) end },
})
cls('BindableFunction', 'Instance', {
  props = { OnInvoke = { t = 'any', nilable = true } },
  methods = {
    Invoke = function(self, ...)
      local f = data[self].props.OnInvoke
      if type(f) ~= 'function' then error('BindableFunction has no OnInvoke callback', 2) end
      return f(...)
    end,
  },
})

-- ---------------------------------------------------------------- parts
-- A part is a brick of the level (or one a script made). Sizes and places are studs (the world's
-- units: 1 stud wide, a brick 1.2 high, a plate 0.4). Position is the centre. A part the game
-- simulates (unanchored, in a moving body) reports its place every frame.
local function inWorkspace(inst)
  local d = data[inst]
  local p = d.parent
  while p do
    local pd = data[p]
    if pd.cls.name == 'Workspace' then return true end
    p = pd.parent
  end
  return false
end
RT.inWorkspace = inWorkspace

local function partCF(d)
  local p = d.props
  return p._cf or CFrame.new(p._pos or Vector3.zero)
end

local function setPose(inst, d, newCF, why)
  d.props._cf = newCF
  d.props._pos = newCF.Position
  if d.shown and not d.applying then
    local qx, qy, qz, qw = newCF:ToQuaternion()
    RT.emit({ 'pose', d.id, newCF[1], newCF[2], newCF[3], qx, qy, qz, qw })
  end
  RT.spatialMoved(inst, d)
  local cs = d.signals.Changed
  if cs then cs:Fire('Position') cs:Fire('CFrame') end
  local ps = d.propSignals
  if ps then
    if ps.Position then ps.Position:Fire() end
    if ps.CFrame then ps.CFrame:Fire() end
    if ps.Orientation then ps.Orientation:Fire() end
  end
end
RT.setPose = setPose

local SURFACES = { 'RightSurface', 'LeftSurface', 'TopSurface', 'BottomSurface', 'BackSurface', 'FrontSurface' }

local partProps = {
  Position = { t = 'Vector3',
    get = function(_, d)
      local c = d.props._cf
      if c then return v3(c[1], c[2], c[3]) end
      return d.props._pos or Vector3.zero
    end,
    set = function(inst, d, v)
      if not RT.isV3(v) then error('Unable to assign property Position. Vector3 expected, got ' .. typeof(v), 3) end
      local c = partCF(d)
      setPose(inst, d, cf(v.X, v.Y, v.Z, c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11], c[12]))
    end },
  CFrame = { t = 'CFrame',
    get = function(_, d) return partCF(d) end,
    set = function(inst, d, v)
      if not RT.isCF(v) then error('Unable to assign property CFrame. CFrame expected, got ' .. typeof(v), 3) end
      setPose(inst, d, v)
    end },
  Orientation = { t = 'Vector3',
    get = function(_, d)
      local rx, ry, rz = partCF(d):ToOrientation()
      return v3(deg(rx), deg(ry), deg(rz))
    end,
    set = function(inst, d, v)
      local p = d.props._pos or Vector3.zero
      setPose(inst, d, CFrame.new(p.X, p.Y, p.Z) * CFrame.fromOrientation(rad(v.X), rad(v.Y), rad(v.Z)))
    end },
  Rotation = { t = 'Vector3',
    get = function(_, d)
      local rx, ry, rz = partCF(d):ToEulerAnglesXYZ()
      return v3(deg(rx), deg(ry), deg(rz))
    end,
    set = function(inst, d, v)
      local p = d.props._pos or Vector3.zero
      setPose(inst, d, CFrame.new(p.X, p.Y, p.Z) * CFrame.Angles(rad(v.X), rad(v.Y), rad(v.Z)))
    end },
  Size = { t = 'Vector3', default = function() return v3(4, 1.2, 2) end, bridged = true,
    changed = function(inst, d) RT.spatialMoved(inst, d) end },
  Color = { t = 'Color3', default = function() return c3(163 / 255, 162 / 255, 165 / 255) end, bridged = true },
  BrickColor = { t = 'BrickColor',
    get = function(_, d) return RT.nearestBrickColor(d.props.Color) end,
    set = function(inst, d, v)
      if type(v) == 'string' or type(v) == 'number' then v = BrickColor.new(v) end
      if not RT.isBC(v) then error('Unable to assign property BrickColor. BrickColor expected, got ' .. typeof(v), 3) end
      inst.Color = v.Color
    end },
  Transparency = { t = 'number', default = 0, min = 0, max = 1, bridged = true },
  Reflectance = { t = 'number', default = 0, min = 0, max = 1 },
  Anchored = { t = 'bool', default = true, bridged = true },
  CanCollide = { t = 'bool', default = true, bridged = true },
  CanTouch = { t = 'bool', default = true },
  CanQuery = { t = 'bool', default = true },
  Locked = { t = 'bool', default = false, bridged = true },
  Massless = { t = 'bool', default = false },
  CastShadow = { t = 'bool', default = true },
  Material = { t = 'Enum.Material', default = function() return Enum.Material.Plastic end },
  AssemblyLinearVelocity = { t = 'Vector3',
    get = function(_, d) return d.props._vel or Vector3.zero end,
    set = function(inst, d, v)
      d.props._vel = v
      if d.shown then RT.emit({ 'vel', d.id, v.X, v.Y, v.Z }) end
    end },
  AssemblyAngularVelocity = { t = 'Vector3',
    get = function(_, d) return d.props._avel or Vector3.zero end,
    set = function(inst, d, v)
      d.props._avel = v
      if d.shown then RT.emit({ 'avel', d.id, v.X, v.Y, v.Z }) end
    end },
  Mass = { t = 'number', ro = true, get = function(_, d) local s = d.props.Size return s.X * s.Y * s.Z * 0.1 end },
  AssemblyMass = { t = 'number', ro = true, get = function(_, d) local s = d.props.Size return s.X * s.Y * s.Z * 0.1 end },
  -- the game's brick kind ('' = plain; 'spawn', 'seat', 'lava'...) and type ('brick', 'plate', 'slope', 'wheel', 'ball')
  Kind = { t = 'string', ro = true, get = function(_, d) return d.props._kind or '' end },
  BrickType = { t = 'string', ro = true, get = function(_, d) return d.props._type or 'brick' end },
}
partProps.Velocity = partProps.AssemblyLinearVelocity
partProps.RotVelocity = partProps.AssemblyAngularVelocity
partProps.BrickColor.t = 'BrickColor'
for i, s in ipairs(SURFACES) do
  partProps[s] = { t = 'Enum.SurfaceType', default = function() return i == 3 and Enum.SurfaceType.Studs or i == 4 and Enum.SurfaceType.Inlet or Enum.SurfaceType.Smooth end, bridged = true }
end

local function partMethods()
  return {
    ApplyImpulse = function(self, v)
      local d = self_(self, 'ApplyImpulse')
      if d.shown then RT.emit({ 'impulse', d.id, v.X, v.Y, v.Z }) end
    end,
    ApplyAngularImpulse = function(self, v)
      local d = self_(self, 'ApplyAngularImpulse')
      if d.shown then RT.emit({ 'aimpulse', d.id, v.X, v.Y, v.Z }) end
    end,
    GetTouchingParts = function(self) return RT.touchingParts(self) end,
    GetMass = function(self) return self.Mass end,
    BreakJoints = function(self)
      local d = self_(self, 'BreakJoints')
      if d.shown then RT.emit({ 'call', d.id, 'BreakJoints' }) end
    end,
    GetConnectedParts = function(self) return { self } end,
    CanCollideWith = function(self, other) return self.CanCollide and other.CanCollide end,
    PivotTo = function(self, c) self.CFrame = c end,
    GetPivot = function(self) return self.CFrame end,
    Resize = function(self, face, by)
      local s = self.Size
      self.Size = s + v3(abs(face == Enum.NormalId.Right and by or face == Enum.NormalId.Left and by or 0), abs((face == Enum.NormalId.Top or face == Enum.NormalId.Bottom) and by or 0), abs((face == Enum.NormalId.Front or face == Enum.NormalId.Back) and by or 0))
      return true
    end,
  }
end

local function partShown(inst, d) return d.charPart == nil and inWorkspace(inst) end

cls('PVInstance', 'Instance', { abstract = true })
cls('BasePart', 'PVInstance', {
  abstract = true, bridge = true, shown = partShown,
  props = partProps,
  methods = partMethods(),
  events = { 'Touched', 'TouchEnded' },
})
-- the game is told which parts have touch handlers, so it only checks those
classes.BasePart.signalHooks = {
  Touched = function(inst, d, on) d.touchWatch = (d.touchWatch or 0) + (on and 1 or -1) RT.watchTouch(inst, d) end,
  TouchEnded = function(inst, d, on) d.touchWatch = (d.touchWatch or 0) + (on and 1 or -1) RT.watchTouch(inst, d) end,
}
classes.BasePart.onShown = function(inst, d, shown)
  RT.spatialMoved(inst, d)
  if shown and (d.touchWatch or 0) > 0 then RT.watchTouch(inst, d) end
end
classes.BasePart.onDestroy = function(inst, d) RT.spatialRemove(inst, d) end

cls('Part', 'BasePart', {
  props = { Shape = { t = 'Enum.PartType', default = function() return Enum.PartType.Block end, bridged = true } },
})
cls('WedgePart', 'BasePart')
cls('SpawnLocation', 'Part', {
  props = {
    Enabled = { t = 'bool', default = true, bridged = true },
    Neutral = { t = 'bool', default = true, bridged = true },
    TeamColor = { t = 'BrickColor', default = function() return BrickColor.new(194) end, bridged = true },
    Duration = { t = 'number', default = 0 },
  },
})
-- every seat reports its sitter's keys (Throttle, Steer), so scripts can drive anything
cls('Seat', 'Part', {
  props = {
    Occupant = { t = 'Instance', ro = true, get = function(_, d) return d.props._occupant end },
    Disabled = { t = 'bool', default = false, bridged = true },
    Throttle = { t = 'int', get = function(_, d) return d.props._throttle or 0 end, set = function(_, d, v) d.props._throttle = v end },
    Steer = { t = 'int', get = function(_, d) return d.props._steer or 0 end, set = function(_, d, v) d.props._steer = v end },
    ThrottleFloat = { t = 'number', ro = true, get = function(_, d) return d.props._throttle or 0 end },
    SteerFloat = { t = 'number', ro = true, get = function(_, d) return d.props._steer or 0 end },
  },
})
cls('VehicleSeat', 'Seat', {
  props = {
    MaxSpeed = { t = 'number', default = 60, bridged = true },
    Torque = { t = 'number', default = 10, bridged = true },
    TurnSpeed = { t = 'number', default = 1, bridged = true },
    Mode = { t = 'Enum.VehicleMode', default = function() return Enum.VehicleMode.Car end, bridged = true },
  },
})

-- ---------------------------------------------------------------- models
local function modelParts(inst, out)
  for _, ch in ipairs(data[inst].children) do
    local cd = data[ch]
    if cd.cls.isA.BasePart then out[#out + 1] = ch end
    if cd.cls.name == 'Model' or cd.cls.name == 'Folder' then modelParts(ch, out) end
  end
  return out
end
RT.modelParts = modelParts

local function boundingBox(inst)
  local parts = modelParts(inst, {})
  if #parts == 0 then return CFrame.identity, Vector3.zero end
  local lo = { math.huge, math.huge, math.huge }
  local hi = { -math.huge, -math.huge, -math.huge }
  for _, p in ipairs(parts) do
    local pd = data[p]
    local c = partCF(pd)
    local s = pd.props.Size
    local hx, hy, hz = s.X / 2, s.Y / 2, s.Z / 2
    -- the part's box corners on each axis: |R| * half extents
    local ex = abs(c[4]) * hx + abs(c[5]) * hy + abs(c[6]) * hz
    local ey = abs(c[7]) * hx + abs(c[8]) * hy + abs(c[9]) * hz
    local ez = abs(c[10]) * hx + abs(c[11]) * hy + abs(c[12]) * hz
    lo[1], hi[1] = min(lo[1], c[1] - ex), max(hi[1], c[1] + ex)
    lo[2], hi[2] = min(lo[2], c[2] - ey), max(hi[2], c[2] + ey)
    lo[3], hi[3] = min(lo[3], c[3] - ez), max(hi[3], c[3] + ez)
  end
  return CFrame.new((lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, (lo[3] + hi[3]) / 2), v3(hi[1] - lo[1], hi[2] - lo[2], hi[3] - lo[3])
end
RT.boundingBox = boundingBox

local function modelPivot(inst)
  local d = data[inst]
  local pp = d.props.PrimaryPart
  if pp and data[pp] then return partCF(data[pp]) end
  if d.props._pivot then return d.props._pivot end
  local c = boundingBox(inst)
  return c
end

cls('Model', 'PVInstance', {
  props = {
    PrimaryPart = { t = 'Instance', nilable = true },
    WorldPivot = { t = 'CFrame', get = function(inst) return modelPivot(inst) end, set = function(_, d, v) d.props._pivot = v end },
  },
  methods = {
    GetPivot = function(self) return modelPivot(self) end,
    PivotTo = function(self, target)
      local d = self_(self, 'PivotTo')
      if d.charOf then return RT.moveCharacter(d.charOf, target) end
      local from = modelPivot(self)
      local delta = target * from:Inverse()
      local parts = modelParts(self, {})
      -- one command for the group, so the game moves them as one (a body or the grid)
      local poses = {}
      for _, p in ipairs(parts) do
        local pd = data[p]
        local nc = delta * partCF(pd)
        pd.applying = true
        setPose(p, pd, nc)
        pd.applying = false
        local qx, qy, qz, qw = nc:ToQuaternion()
        if pd.shown then
          poses[#poses + 1] = pd.id
          poses[#poses + 1] = nc[1] poses[#poses + 1] = nc[2] poses[#poses + 1] = nc[3]
          poses[#poses + 1] = qx poses[#poses + 1] = qy poses[#poses + 1] = qz poses[#poses + 1] = qw
        end
      end
      if d.props._pivot then d.props._pivot = target end
      if #poses > 0 then RT.emit({ 'poses', poses }) end
    end,
    SetPrimaryPartCFrame = function(self, c) self:PivotTo(c) end,
    GetPrimaryPartCFrame = function(self) return modelPivot(self) end,
    MoveTo = function(self, pos)
      local d = self_(self, 'MoveTo')
      if d.charOf then return RT.moveCharacter(d.charOf, CFrame.new(pos.X, pos.Y, pos.Z)) end
      local c = modelPivot(self)
      self:PivotTo(c - c.Position + pos)
    end,
    TranslateBy = function(self, by) self:PivotTo(modelPivot(self) + by) end,
    GetBoundingBox = function(self) return boundingBox(self) end,
    GetExtentsSize = function(self) local _, s = boundingBox(self) return s end,
    BreakJoints = function(self) for _, p in ipairs(modelParts(self, {})) do p:BreakJoints() end end,
    MakeJoints = function() end,
    GetModelCFrame = function(self) return (boundingBox(self)) end,
    GetModelSize = function(self) local _, s = boundingBox(self) return s end,
  },
})

-- ---------------------------------------------------------------- effects and sounds
cls('Explosion', 'Instance', {
  bridge = true, shown = function(inst) return inWorkspace(inst) end,
  props = {
    Position = { t = 'Vector3', default = function() return Vector3.zero end, bridged = true },
    BlastRadius = { t = 'number', default = 4, bridged = true },
    BlastPressure = { t = 'number', default = 500000, bridged = true },
    DestroyJointRadiusPercent = { t = 'number', default = 1, bridged = true },
    Visible = { t = 'bool', default = true, bridged = true },
    -- damage to every humanoid in the radius (0 = none; the game's rocket does 100)
    Damage = { t = 'number', default = 100, bridged = true },
  },
  events = { 'Hit' },
})
classes.Explosion.onShown = function(inst, d, shown)
  if not shown then return end
  -- Hit: every part in the radius (from the scripts' copy of the world), then the explosion is done
  local p, r = d.props.Position, d.props.BlastRadius
  RT.after(0, function()
    if d.destroyed then return end
    for _, part in ipairs(RT.partsInRadius(p, r)) do
      local s = d.signals.Hit
      if s then s:Fire(part, (part.Position - p).Magnitude) end
    end
  end)
  RT.after(1, function() if not d.destroyed then destroy(inst) end end)
end

cls('Sound', 'Instance', {
  bridge = true,
  shown = function(inst, d) return inWorkspace(inst) or RT.underLocalPlayer and RT.underLocalPlayer(inst) or RT.underSoundService(inst) end,
  props = {
    SoundId = { t = 'string', default = '', bridged = true },
    Volume = { t = 'number', default = 0.5, min = 0, max = 10, bridged = true },
    Looped = { t = 'bool', default = false, bridged = true },
    PlaybackSpeed = { t = 'number', default = 1, min = 0, max = 4, bridged = true },
    Playing = { t = 'bool', default = false, bridged = true },
    TimePosition = { t = 'number', default = 0 },
    RollOffMaxDistance = { t = 'number', default = 100, bridged = true },
    IsPlaying = { t = 'bool', ro = true, get = function(_, d) return d.props.Playing end },
  },
  events = { 'Ended', 'Played' },
  methods = {
    Play = function(self)
      local d = self_(self, 'Play')
      d.props.Playing = true
      if d.shown then RT.emit({ 'call', d.id, 'Play' }) end
      local s = d.signals.Played
      if s then s:Fire(d.props.SoundId) end
    end,
    Stop = function(self)
      local d = self_(self, 'Stop')
      d.props.Playing = false
      if d.shown then RT.emit({ 'call', d.id, 'Stop' }) end
    end,
    Pause = function(self) self:Stop() end,
    Resume = function(self) self:Play() end,
  },
})

-- old-style messages: a Message (big, middle of the screen) or Hint (a strip at the top) shows its
-- Text to everyone while it is in the Workspace (or to one player under its PlayerGui).
local function msgShown(inst) return inWorkspace(inst) or (RT.underPlayerGui and RT.underPlayerGui(inst)) end
cls('Message', 'Instance', { bridge = true, shown = msgShown, props = { Text = { t = 'string', default = '', bridged = true } } })
cls('Hint', 'Message')

-- ---------------------------------------------------------------- tools
-- A Tool in a player's Backpack is a hotbar slot; equipped, it moves into the character and the
-- figure holds its Look (a built-in hand item: 'sword', 'blaster', 'rocket', 'wrench', 'paint',
-- 'slingshot'... see Tool.Look in the docs; '' = empty hands). Clicking while it is held fires
-- Activated (on the server: the aim is Player:GetMouse().Hit).
cls('BackpackItem', 'Instance', { abstract = true, props = { TextureId = { t = 'string', default = '' } } })
-- (a player's tools reach the hotbar as a whole: bridge.lua 'tools')
cls('Tool', 'BackpackItem', {
  props = {
    Look = { t = 'string', default = '', bridged = true },
    ToolTip = { t = 'string', default = '', bridged = true },
    Enabled = { t = 'bool', default = true, bridged = true },
    CanBeDropped = { t = 'bool', default = true },
    RequiresHandle = { t = 'bool', default = false },
    ManualActivationOnly = { t = 'bool', default = false },
    -- energy colour of beam blades and bolts (nil: the item's own)
    Color = { t = 'Color3', nilable = true, bridged = true },
    -- seconds between Activated events while the button is held (0: one per click)
    AutoFire = { t = 'number', default = 0, bridged = true },
  },
  events = { 'Activated', 'Deactivated', 'Equipped', 'Unequipped' },
  methods = {
    Activate = function(self) RT.signalOf(self, data[self], 'Activated'):Fire() end,
    Deactivate = function(self) RT.signalOf(self, data[self], 'Deactivated'):Fire() end,
  },
})
cls('HopperBin', 'BackpackItem')

-- ---------------------------------------------------------------- humanoids, characters, NPCs
-- Every player's figure (and every NPC) is a Model in the Workspace: Humanoid, HumanoidRootPart,
-- Head, Torso, arms and legs. The parts follow the figure (read-only places: move a character with
-- Model:PivotTo / MoveTo, or by setting HumanoidRootPart.CFrame). Their Color sets the figure's
-- colours. The game owns the figure: Health, WalkSpeed... are mirrored both ways.
cls('Humanoid', 'Instance', {
  bridge = true,
  shown = function(inst, d) return d.parent ~= nil and data[d.parent].charOf ~= nil and inWorkspace(inst) end,
  props = {
    Health = { t = 'number', default = 100, bridged = true, changed = function(inst, d, old, new)
      if new > d.props.MaxHealth then d.props.Health = d.props.MaxHealth new = d.props.MaxHealth end
      local s = d.signals.HealthChanged
      if s then s:Fire(new) end
      if old > 0 and new <= 0 and not d.died then RT.humanoidDied(inst, d) end
    end },
    MaxHealth = { t = 'number', default = 100, min = 1, bridged = true },
    WalkSpeed = { t = 'number', default = 16, min = 0, max = 200, bridged = true },
    JumpPower = { t = 'number', default = 50, min = 0, max = 500, bridged = true },
    JumpHeight = { t = 'number', default = 7.2, min = 0, max = 100, bridged = true },
    UseJumpPower = { t = 'bool', default = true },
    DisplayName = { t = 'string', default = '', bridged = true },
    NameDisplayDistance = { t = 'number', default = 100 },
    HealthDisplayDistance = { t = 'number', default = 100 },
    AutoRotate = { t = 'bool', default = true },
    PlatformStand = { t = 'bool', default = false, bridged = true },
    Jump = { t = 'bool', default = false, changed = function(inst, d, old, new)
      if new and d.shown then RT.emit({ 'call', d.id, 'Jump' }) end
      d.props.Jump = false
    end },
    Sit = { t = 'bool', default = false, bridged = true },
    MoveDirection = { t = 'Vector3', ro = true, get = function(_, d) return d.props._move or Vector3.zero end },
    RootPart = { t = 'Instance', ro = true, get = function(_, d) return d.parent and childNamed(d.parent, 'HumanoidRootPart') end },
    SeatPart = { t = 'Instance', ro = true, get = function(_, d) return d.props._seat end },
    FloorMaterial = { t = 'Enum.Material', ro = true, get = function() return Enum.Material.Plastic end },
    WalkToPoint = { t = 'Vector3', ro = true, get = function(_, d) return d.props._walkTo or Vector3.zero end },
    -- NPCs: how they behave (Passive, Wander, Hostile, Follow, Guard) and the damage of their hits
    Behavior = { t = 'Enum.NpcBehavior', default = function() return Enum.NpcBehavior.Passive end, bridged = true },
    Team = { t = 'string', default = 'neutral', bridged = true },
  },
  events = { 'Died', 'HealthChanged', 'Running', 'Jumping', 'Seated', 'Touched', 'MoveToFinished', 'StateChanged', 'FreeFalling' },
  methods = {
    TakeDamage = function(self, n)
      local d = self_(self, 'TakeDamage')
      n = tonumber(n) or 0
      if n <= 0 or d.props.Health <= 0 then return end
      if d.shown then RT.emit({ 'call', d.id, 'TakeDamage', n }) end
      RT.setProp(self, 'Health', max(0, d.props.Health - n), true)
    end,
    MoveTo = function(self, pos, part)
      local d = self_(self, 'MoveTo')
      if not RT.isV3(pos) then error('MoveTo: Vector3 expected', 2) end
      d.props._walkTo = pos
      if d.shown then RT.emit({ 'call', d.id, 'MoveTo', pos.X, pos.Y, pos.Z, part and data[part] and data[part].id or 0 }) end
    end,
    Move = function(self, dir)
      local d = self_(self, 'Move')
      if d.shown then RT.emit({ 'call', d.id, 'Move', dir.X, dir.Y, dir.Z }) end
    end,
    EquipTool = function(self, tool)
      local d = self_(self, 'EquipTool')
      if d.parent and tool then tool.Parent = d.parent end
    end,
    UnequipTools = function(self)
      local d = self_(self, 'UnequipTools')
      if not d.parent then return end
      local player = data[d.parent].charOf
      local bp = player and childNamed(player, 'Backpack')
      for _, ch in ipairs(data[d.parent].children) do
        if data[ch].cls.name == 'Tool' and bp then ch.Parent = bp end
      end
    end,
    GetState = function(self)
      local d = self_(self, 'GetState')
      if d.props.Health <= 0 then return Enum.HumanoidStateType.Dead end
      if d.props._seat then return Enum.HumanoidStateType.Seated end
      return Enum.HumanoidStateType.Running
    end,
    ChangeState = function(self, st)
      if st == Enum.HumanoidStateType.Jumping then self.Jump = true end
      if st == Enum.HumanoidStateType.Dead then self.Health = 0 end
    end,
    ApplyDescription = function(self, desc)
      local d = self_(self, 'ApplyDescription')
      if not isInst(desc) or data[desc].cls.name ~= 'HumanoidDescription' then error('ApplyDescription: HumanoidDescription expected', 2) end
      d.props._desc = clone(desc)
      if d.shown then RT.emit({ 'call', d.id, 'ApplyDescription', RT.describeLook(desc) }) end
    end,
    GetAppliedDescription = function(self)
      local d = self_(self, 'GetAppliedDescription')
      return d.props._desc and clone(d.props._desc) or make('HumanoidDescription')
    end,
    PlayEmote = function(self, name)
      local d = self_(self, 'PlayEmote')
      if d.shown then RT.emit({ 'call', d.id, 'PlayEmote', tostring(name) }) end
      return true
    end,
    LoadAnimation = function(self, anim) return RT.animationTrack(self, anim) end,
  },
})
cls('Animator', 'Instance', { methods = { LoadAnimation = function(self, anim) return RT.animationTrack(self.Parent, anim) end } })
cls('Animation', 'Instance', { props = { AnimationId = { t = 'string', default = '' } } })

-- A figure's looks: colours per body part, face, torso print, hat (ids from the game's catalogue:
-- see the Appearance service), weapon energy colour.
cls('HumanoidDescription', 'Instance', {
  props = {
    HeadColor = { t = 'Color3', nilable = true },
    TorsoColor = { t = 'Color3', nilable = true },
    LeftArmColor = { t = 'Color3', nilable = true },
    RightArmColor = { t = 'Color3', nilable = true },
    LeftLegColor = { t = 'Color3', nilable = true },
    RightLegColor = { t = 'Color3', nilable = true },
    Face = { t = 'string', default = '' },
    Shirt = { t = 'string', default = '' },
    Hat = { t = 'string', default = '' },
    HatColor = { t = 'Color3', nilable = true },
    WeaponColor = { t = 'Color3', nilable = true },
  },
})
cls('BodyColors', 'Instance', {
  props = {
    HeadColor3 = { t = 'Color3', nilable = true }, TorsoColor3 = { t = 'Color3', nilable = true },
    LeftArmColor3 = { t = 'Color3', nilable = true }, RightArmColor3 = { t = 'Color3', nilable = true },
    LeftLegColor3 = { t = 'Color3', nilable = true }, RightLegColor3 = { t = 'Color3', nilable = true },
  },
})

-- ---------------------------------------------------------------- click detectors, prompts
cls('ClickDetector', 'Instance', {
  props = { MaxActivationDistance = { t = 'number', default = 32 } },
  events = { 'MouseClick', 'RightMouseClick', 'MouseHoverEnter', 'MouseHoverLeave' },
})
classes.ClickDetector.onAncestry = function(inst, d) RT.watchClick(inst, d) end
classes.ClickDetector.onDestroy = function(inst, d) d.parent = nil RT.watchClick(inst, d) end
cls('ProximityPrompt', 'Instance', {
  props = {
    ActionText = { t = 'string', default = 'Interact' },
    ObjectText = { t = 'string', default = '' },
    MaxActivationDistance = { t = 'number', default = 10 },
    HoldDuration = { t = 'number', default = 0 },
    Enabled = { t = 'bool', default = true },
    KeyboardKeyCode = { t = 'Enum.KeyCode', default = function() return Enum.KeyCode.E end },
  },
  events = { 'Triggered', 'PromptShown', 'PromptHidden', 'TriggerEnded' },
})
classes.ProximityPrompt.onAncestry = function(inst, d) RT.watchPrompt(inst, d) end
classes.ProximityPrompt.onDestroy = function(inst, d) d.parent = nil RT.watchPrompt(inst, d) end
for _, n in ipairs({ 'ActionText', 'ObjectText', 'MaxActivationDistance', 'Enabled', 'HoldDuration' }) do
  classes.ProximityPrompt.props[n].changed = function(inst, d) RT.watchPrompt(inst, d) end
end

-- ---------------------------------------------------------------- GUI
-- On screen: a ScreenGui in the player's PlayerGui (LocalScripts make or change it; StarterGui is
-- copied there when the player spawns). Above parts: a BillboardGui in a part (or with Adornee).
local guiShown = function(inst, d)
  if RT.underPlayerGui and RT.underPlayerGui(inst) then return true end
  -- inside a BillboardGui in the Workspace
  local p = d.parent
  while p do
    local pd = data[p]
    if pd.cls.name == 'BillboardGui' or pd.cls.name == 'SurfaceGui' then return inWorkspace(p) or (pd.props.Adornee ~= nil and inWorkspace(pd.props.Adornee)) end
    p = pd.parent
  end
  return false
end
cls('GuiBase', 'Instance', { abstract = true, bridge = true, shown = guiShown })
cls('LayerCollector', 'GuiBase', {
  abstract = true,
  props = {
    Enabled = { t = 'bool', default = true, bridged = true },
    ResetOnSpawn = { t = 'bool', default = true },
  },
})
cls('ScreenGui', 'LayerCollector', {
  props = {
    DisplayOrder = { t = 'int', default = 0, bridged = true },
    IgnoreGuiInset = { t = 'bool', default = false, bridged = true },
  },
})
cls('BillboardGui', 'LayerCollector', {
  shown = function(inst, d)
    if RT.underPlayerGui and RT.underPlayerGui(inst) then return d.props.Adornee ~= nil end
    return inWorkspace(inst) or (d.props.Adornee ~= nil and inWorkspace(d.props.Adornee))
  end,
  props = {
    Adornee = { t = 'Instance', nilable = true, bridged = true },
    Size = { t = 'UDim2', default = function() return UDim2.fromOffset(200, 50) end, bridged = true },
    StudsOffset = { t = 'Vector3', default = function() return Vector3.zero end, bridged = true },
    ExtentsOffset = { t = 'Vector3', default = function() return Vector3.zero end, bridged = true },
    AlwaysOnTop = { t = 'bool', default = false, bridged = true },
    MaxDistance = { t = 'number', default = 100, bridged = true },
  },
})
cls('SurfaceGui', 'BillboardGui', { props = { Face = { t = 'Enum.NormalId', default = function() return Enum.NormalId.Front end, bridged = true } } })

local guiObjectProps = {
  Position = { t = 'UDim2', default = function() return UDim2.new(0, 0, 0, 0) end, bridged = true },
  Size = { t = 'UDim2', default = function() return UDim2.new(0, 100, 0, 100) end, bridged = true },
  AnchorPoint = { t = 'Vector2', default = function() return T.Vector2.zero end, bridged = true },
  BackgroundColor3 = { t = 'Color3', default = function() return c3(163 / 255, 162 / 255, 165 / 255) end, bridged = true },
  BackgroundTransparency = { t = 'number', default = 0, min = 0, max = 1, bridged = true },
  BorderColor3 = { t = 'Color3', default = function() return c3(27 / 255, 42 / 255, 53 / 255) end, bridged = true },
  BorderSizePixel = { t = 'int', default = 1, bridged = true },
  Visible = { t = 'bool', default = true, bridged = true },
  ZIndex = { t = 'int', default = 1, bridged = true },
  LayoutOrder = { t = 'int', default = 0, bridged = true },
  Rotation = { t = 'number', default = 0, bridged = true },
  ClipsDescendants = { t = 'bool', default = false, bridged = true },
  Active = { t = 'bool', default = false },
  AbsoluteSize = { t = 'Vector2', ro = true, get = function(_, d) return d.props._absSize or T.Vector2.zero end },
  AbsolutePosition = { t = 'Vector2', ro = true, get = function(_, d) return d.props._absPos or T.Vector2.zero end },
}
cls('GuiObject', 'GuiBase', { abstract = true, props = guiObjectProps, events = { 'MouseEnter', 'MouseLeave', 'InputBegan', 'InputEnded' } })
cls('Frame', 'GuiObject')
cls('ScrollingFrame', 'Frame', { props = { CanvasSize = { t = 'UDim2', default = function() return UDim2.new(0, 0, 2, 0) end, bridged = true } } })
local textProps = {
  Text = { t = 'string', default = 'Label', bridged = true },
  TextColor3 = { t = 'Color3', default = function() return c3(27 / 255, 42 / 255, 53 / 255) end, bridged = true },
  TextSize = { t = 'number', default = 14, min = 1, max = 100, bridged = true },
  TextScaled = { t = 'bool', default = false, bridged = true },
  TextWrapped = { t = 'bool', default = false, bridged = true },
  TextTransparency = { t = 'number', default = 0, min = 0, max = 1, bridged = true },
  TextStrokeTransparency = { t = 'number', default = 1, min = 0, max = 1, bridged = true },
  TextStrokeColor3 = { t = 'Color3', default = function() return c3(0, 0, 0) end, bridged = true },
  Font = { t = 'Enum.Font', default = function() return Enum.Font.Legacy end, bridged = true },
  TextXAlignment = { t = 'Enum.TextXAlignment', default = function() return Enum.TextXAlignment.Center end, bridged = true },
  TextYAlignment = { t = 'Enum.TextYAlignment', default = function() return Enum.TextYAlignment.Center end, bridged = true },
  RichText = { t = 'bool', default = false },
}
cls('TextLabel', 'GuiObject', { props = textProps })
cls('TextButton', 'GuiObject', {
  props = textProps,
  events = { 'MouseButton1Click', 'MouseButton1Down', 'MouseButton1Up', 'MouseButton2Click', 'Activated' },
})
cls('TextBox', 'GuiObject', {
  props = {
    Text = textProps.Text, TextColor3 = textProps.TextColor3, TextSize = textProps.TextSize, TextScaled = textProps.TextScaled,
    TextWrapped = textProps.TextWrapped, Font = textProps.Font, TextXAlignment = textProps.TextXAlignment, TextYAlignment = textProps.TextYAlignment,
    TextTransparency = textProps.TextTransparency, TextStrokeTransparency = textProps.TextStrokeTransparency, TextStrokeColor3 = textProps.TextStrokeColor3,
    PlaceholderText = { t = 'string', default = '', bridged = true },
    ClearTextOnFocus = { t = 'bool', default = true, bridged = true },
  },
  events = { 'FocusLost', 'Focused' },
  methods = { CaptureFocus = function(self) RT.emit({ 'call', data[self].id, 'Focus' }) end, ReleaseFocus = function(self) RT.emit({ 'call', data[self].id, 'Blur' }) end },
})
cls('ImageLabel', 'GuiObject', { props = { Image = { t = 'string', default = '', bridged = true }, ImageColor3 = { t = 'Color3', default = function() return c3(1, 1, 1) end, bridged = true }, ImageTransparency = { t = 'number', default = 0, bridged = true } } })
cls('ImageButton', 'ImageLabel', { events = { 'MouseButton1Click', 'Activated' } })
cls('UIComponent', 'GuiBase', { abstract = true })
cls('UIListLayout', 'UIComponent', {
  props = {
    FillDirection = { t = 'Enum.FillDirection', default = function() return Enum.FillDirection.Vertical end, bridged = true },
    Padding = { t = 'UDim', default = function() return T.UDim.new(0, 0) end, bridged = true },
    SortOrder = { t = 'Enum.SortOrder', default = function() return Enum.SortOrder.LayoutOrder end, bridged = true },
    HorizontalAlignment = { t = 'Enum.HorizontalAlignment', default = function() return Enum.HorizontalAlignment.Left end, bridged = true },
    VerticalAlignment = { t = 'Enum.VerticalAlignment', default = function() return Enum.VerticalAlignment.Top end, bridged = true },
  },
})
cls('UICorner', 'UIComponent', { props = { CornerRadius = { t = 'UDim', default = function() return T.UDim.new(0, 8) end, bridged = true } } })
cls('UIPadding', 'UIComponent', {
  props = {
    PaddingTop = { t = 'UDim', default = function() return T.UDim.new(0, 0) end, bridged = true },
    PaddingBottom = { t = 'UDim', default = function() return T.UDim.new(0, 0) end, bridged = true },
    PaddingLeft = { t = 'UDim', default = function() return T.UDim.new(0, 0) end, bridged = true },
    PaddingRight = { t = 'UDim', default = function() return T.UDim.new(0, 0) end, bridged = true },
  },
})
cls('UIStroke', 'UIComponent', {
  props = {
    Color = { t = 'Color3', default = function() return c3(0, 0, 0) end, bridged = true },
    Thickness = { t = 'number', default = 1, bridged = true },
    Transparency = { t = 'number', default = 0, bridged = true },
  },
})

-- ---------------------------------------------------------------- players
cls('Player', 'Instance', {
  props = {
    UserId = { t = 'int', ro = true, get = function(_, d) return d.props._userId or 0 end },
    DisplayName = { t = 'string', default = '' },
    Character = { t = 'Instance', nilable = true, get = function(_, d) return d.props._character end, set = function(_, d, v) d.props._character = v end },
    Team = { t = 'Instance', nilable = true, changed = function(inst, d, old, new) RT.playerTeamChanged(inst, d) end },
    TeamColor = { t = 'BrickColor', default = function() return BrickColor.new(194) end },
    Neutral = { t = 'bool', default = true },
    CanLoadCharacterAppearance = { t = 'bool', default = true },
    RespawnLocation = { t = 'Instance', nilable = true },
    AccountAge = { t = 'int', ro = true, get = function() return 0 end },
    MembershipType = { t = 'string', ro = true, get = function() return 'None' end },
  },
  events = { 'CharacterAdded', 'CharacterRemoving', 'CharacterAppearanceLoaded', 'Chatted', 'Idled' },
  methods = {
    Kick = function(self, msg) RT.kickPlayer(self, msg) end,
    LoadCharacter = function(self) RT.loadCharacter(self) end,
    GetMouse = function(self) return RT.mouseOf(self) end,
    IsInGroup = function() return false end,
    GetRankInGroup = function() return 0 end,
    DistanceFromCharacter = function(self, p)
      local c = data[self].props._character
      local r = c and childNamed(c, 'HumanoidRootPart')
      if not r then return 0 end
      return (r.Position - p).Magnitude
    end,
  },
})
cls('Backpack', 'Instance')
cls('PlayerGui', 'Instance')
cls('PlayerScripts', 'Instance')
cls('StarterGear', 'Instance')
cls('Team', 'Instance', {
  props = {
    TeamColor = { t = 'BrickColor', default = function() return BrickColor.new(194) end },
    AutoAssignable = { t = 'bool', default = true },
  },
  events = { 'PlayerAdded', 'PlayerRemoved' },
  methods = {
    GetPlayers = function(self)
      local out = {}
      for _, p in ipairs(RT.allPlayers()) do if data[p].props.Team == self then out[#out + 1] = p end end
      return out
    end,
  },
})

-- the scripts' view of the mouse (Player:GetMouse()): where it points, what it hovers over
cls('Mouse', 'Instance', {
  props = {
    Hit = { t = 'CFrame', ro = true, get = function(_, d) return d.props._hit or CFrame.identity end },
    Target = { t = 'Instance', ro = true, get = function(_, d) return d.props._target end },
    Origin = { t = 'CFrame', ro = true, get = function(_, d) return d.props._origin or CFrame.identity end },
    UnitRay = { t = 'Ray', ro = true, get = function(_, d)
      local o = d.props._origin or CFrame.identity
      local h = d.props._hit or CFrame.identity
      return T.Ray.new(o.Position, (h.Position - o.Position).Unit)
    end },
    X = { t = 'number', ro = true, get = function(_, d) return d.props._x or 0 end },
    Y = { t = 'number', ro = true, get = function(_, d) return d.props._y or 0 end },
    ViewSizeX = { t = 'number', ro = true, get = function(_, d) return d.props._vw or 800 end },
    ViewSizeY = { t = 'number', ro = true, get = function(_, d) return d.props._vh or 600 end },
    Icon = { t = 'string', default = '' },
    TargetFilter = { t = 'Instance', nilable = true },
  },
  events = { 'Button1Down', 'Button1Up', 'Button2Down', 'Button2Up', 'Move', 'Idle', 'KeyDown', 'KeyUp', 'WheelForward', 'WheelBackward' },
})

cls('Camera', 'Instance', {
  bridge = true,
  shown = function(inst, d) return RT.role == 'client' and d.parent ~= nil and data[d.parent].cls.name == 'Workspace' end,
  props = {
    CFrame = { t = 'CFrame', get = function(_, d) return d.props._cf or CFrame.identity end, set = function(inst, d, v)
      if not RT.isCF(v) then error('Unable to assign property CFrame. CFrame expected, got ' .. typeof(v), 3) end
      d.props._cf = v
      if d.shown then local qx, qy, qz, qw = v:ToQuaternion() RT.emit({ 'pose', d.id, v[1], v[2], v[3], qx, qy, qz, qw }) end
    end },
    Focus = { t = 'CFrame', default = function() return CFrame.identity end },
    FieldOfView = { t = 'number', default = 70, min = 1, max = 120, bridged = true },
    CameraType = { t = 'Enum.CameraType', default = function() return Enum.CameraType.Custom end, bridged = true },
    CameraSubject = { t = 'Instance', nilable = true, bridged = true },
    ViewportSize = { t = 'Vector2', ro = true, get = function(_, d) return d.props._vp or T.Vector2.new(800, 600) end },
  },
  methods = {
    WorldToScreenPoint = function(self, p) return RT.worldToScreen(self, p) end,
    WorldToViewportPoint = function(self, p) return RT.worldToScreen(self, p) end,
    ScreenPointToRay = function(self, x, y) return RT.screenRay(self, x, y) end,
    ViewportPointToRay = function(self, x, y) return RT.screenRay(self, x, y) end,
  },
})

cls('Sky', 'Instance', { props = { SkyId = { t = 'string', default = '' } } })

-- ---------------------------------------------------------------- tags (CollectionService)
local tagged = {}   -- tag -> set of instances
local tagSignals = {}
function RT.addTag(inst, tag)
  local d = data[inst]
  if d.tags[tag] then return end
  d.tags[tag] = true
  tagged[tag] = tagged[tag] or setmetatable({}, { __mode = 'k' })
  tagged[tag][inst] = true
  local s = tagSignals[tag] and tagSignals[tag].added
  if s then s:Fire(inst) end
end
function RT.removeTag(inst, tag)
  local d = data[inst]
  if not d.tags[tag] then return end
  d.tags[tag] = nil
  if tagged[tag] then tagged[tag][inst] = nil end
  local s = tagSignals[tag] and tagSignals[tag].removed
  if s then s:Fire(inst) end
end
function RT.getTagged(tag)
  local out = {}
  for inst in pairs(tagged[tag] or {}) do
    local d = data[inst]
    if d and not d.destroyed then out[#out + 1] = inst end
  end
  table.sort(out, function(a, b) return data[a].id < data[b].id end)
  return out
end
function RT.tagSignal(tag, which)
  tagSignals[tag] = tagSignals[tag] or {}
  local s = tagSignals[tag][which]
  if not s then
    s = RT.newSignal(which)
    tagSignals[tag][which] = s
  end
  return s
end

-- ---------------------------------------------------------------- wire values
--- A value as it goes to the game: numbers, strings and booleans as they are; vectors and colours
--- as arrays; instances as {i = id}; enum items by name; nil as null.
function RT.wire(v)
  local t = typeof(v)
  if t == 'nil' then return RT.NULL end
  if t == 'number' or t == 'string' or t == 'boolean' then return v end
  if t == 'Vector3' then return { v.X, v.Y, v.Z } end
  if t == 'Vector2' then return { v.X, v.Y } end
  if t == 'Color3' then return { v.R, v.G, v.B } end
  if t == 'BrickColor' then return { v.Color.R, v.Color.G, v.Color.B } end
  if t == 'CFrame' then
    local qx, qy, qz, qw = v:ToQuaternion()
    return { v[1], v[2], v[3], qx, qy, qz, qw }
  end
  if t == 'UDim2' then return { v.X.Scale, v.X.Offset, v.Y.Scale, v.Y.Offset } end
  if t == 'UDim' then return { v.Scale, v.Offset } end
  if t == 'EnumItem' then return v.Name end
  if t == 'Instance' then return { i = data[v] and data[v].id or 0 } end
  return RT.NULL
end

function RT.wireProps(inst, d)
  local out = {}
  for k, p in pairs(d.cls.props) do
    if p.bridged then
      local v
      if p.get then v = p.get(inst, d) else v = d.props[k] end
      out[k] = RT.wire(v)
    end
  end
  if d.cls.isA.BasePart then
    local c = partCF(d)
    local qx, qy, qz, qw = c:ToQuaternion()
    out.CFrame = { c[1], c[2], c[3], qx, qy, qz, qw }
    out.BrickType = d.props._type
    out.Kind = d.props._kind
  end
  if d.cls.name == 'Model' and d.parent then
    out.Name = d.props.Name
  end
  local attrs = nil
  for k, v in pairs(d.attrs) do attrs = attrs or {} attrs[k] = RT.wire(v) end
  if attrs then out._attrs = attrs end
  return out
end
