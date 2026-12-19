-- Octabrix script runtime, part 2: value types (Vector3, Vector2, CFrame, Color3, BrickColor, UDim,
-- UDim2, TweenInfo, Random, Ray, RaycastParams, OverlapParams, NumberRange) and Enum.
-- Every type is immutable; its metatable has __type (typeof) and __index for members.

local RT = RT
local sqrt, sin, cos, atan, asin, abs, floor, ceil, min, max, pi, acos, huge = math.sqrt, math.sin, math.cos, math.atan, math.asin, math.abs, math.floor, math.ceil, math.min, math.max, math.pi, math.acos, math.huge
local type, tonumber, tostring, setmetatable, getmetatable, rawget, error, select = type, tonumber, tostring, setmetatable, getmetatable, rawget, error, select
local sfmt = string.format

local T = {}
RT.types = T

--- typeof: the type name of a value (value types and instances too).
function RT.typeof(v)
  local t = type(v)
  if t == 'table' or t == 'userdata' then
    local mt = getmetatable(v)
    if type(mt) == 'table' then
      local n = rawget(mt, '__type')
      if n then return n end
    end
  end
  return t
end
local typeof = RT.typeof

local function num(v, n, f, default)
  if v == nil and default ~= nil then return default end
  local x = tonumber(v)
  if x == nil then error(sfmt("invalid argument #%d to '%s' (number expected, got %s)", n, f, typeof(v)), 3) end
  return x
end
RT.num = num

local function fmtn(x)
  if x == floor(x) and abs(x) < 1e15 then return sfmt('%d', x) end
  return sfmt('%.6g', x)
end

-- ---------------------------------------------------------------- Vector3
local Vector3 = {}
local V3 = { __type = 'Vector3' }
T.Vector3 = Vector3
T.V3 = V3
local function v3(x, y, z) return setmetatable({ X = x, Y = y, Z = z }, V3) end
RT.v3 = v3
local function isV3(v) return getmetatable(v) == V3 end
RT.isV3 = isV3

function Vector3.new(x, y, z) return v3(num(x, 1, 'Vector3.new', 0), num(y, 2, 'Vector3.new', 0), num(z, 3, 'Vector3.new', 0)) end
Vector3.zero = v3(0, 0, 0)
Vector3.one = v3(1, 1, 1)
Vector3.xAxis = v3(1, 0, 0)
Vector3.yAxis = v3(0, 1, 0)
Vector3.zAxis = v3(0, 0, 1)

local V3m = {}
V3.__index = function(v, k)
  if k == 'Magnitude' or k == 'magnitude' then return sqrt(v.X * v.X + v.Y * v.Y + v.Z * v.Z) end
  if k == 'Unit' or k == 'unit' then
    local m = sqrt(v.X * v.X + v.Y * v.Y + v.Z * v.Z)
    if m == 0 then return v3(0, 0, 0) end
    return v3(v.X / m, v.Y / m, v.Z / m)
  end
  if k == 'x' then return v.X elseif k == 'y' then return v.Y elseif k == 'z' then return v.Z end
  local m = V3m[k]
  if m then return m end
  error(tostring(k) .. ' is not a valid member of Vector3', 2)
end
V3.__newindex = function() error('Vector3 values cannot be changed: make a new one with Vector3.new', 2) end
local function vop(a, b, f, name)
  if isV3(a) and isV3(b) then return v3(f(a.X, b.X), f(a.Y, b.Y), f(a.Z, b.Z)) end
  if isV3(a) and type(b) == 'number' then return v3(f(a.X, b), f(a.Y, b), f(a.Z, b)) end
  if type(a) == 'number' and isV3(b) then return v3(f(a, b.X), f(a, b.Y), f(a, b.Z)) end
  error(sfmt('attempt to perform arithmetic (%s) on %s and %s', name, typeof(a), typeof(b)), 3)
end
V3.__add = function(a, b) return vop(a, b, function(x, y) return x + y end, 'add') end
V3.__sub = function(a, b) return vop(a, b, function(x, y) return x - y end, 'sub') end
V3.__mul = function(a, b) return vop(a, b, function(x, y) return x * y end, 'mul') end
V3.__div = function(a, b) return vop(a, b, function(x, y) return x / y end, 'div') end
V3.__idiv = function(a, b) return vop(a, b, function(x, y) return x // y end, 'idiv') end
V3.__unm = function(a) return v3(-a.X, -a.Y, -a.Z) end
V3.__eq = function(a, b) return isV3(a) and isV3(b) and a.X == b.X and a.Y == b.Y and a.Z == b.Z end
V3.__tostring = function(v) return fmtn(v.X) .. ', ' .. fmtn(v.Y) .. ', ' .. fmtn(v.Z) end
function V3m.Dot(a, b) return a.X * b.X + a.Y * b.Y + a.Z * b.Z end
function V3m.Cross(a, b) return v3(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X) end
function V3m.Lerp(a, b, t) return v3(a.X + (b.X - a.X) * t, a.Y + (b.Y - a.Y) * t, a.Z + (b.Z - a.Z) * t) end
function V3m.FuzzyEq(a, b, eps)
  eps = eps or 1e-5
  return abs(a.X - b.X) <= eps and abs(a.Y - b.Y) <= eps and abs(a.Z - b.Z) <= eps
end
function V3m.Min(a, b) return v3(min(a.X, b.X), min(a.Y, b.Y), min(a.Z, b.Z)) end
function V3m.Max(a, b) return v3(max(a.X, b.X), max(a.Y, b.Y), max(a.Z, b.Z)) end
function V3m.Abs(a) return v3(abs(a.X), abs(a.Y), abs(a.Z)) end
function V3m.Floor(a) return v3(floor(a.X), floor(a.Y), floor(a.Z)) end
function V3m.Ceil(a) return v3(ceil(a.X), ceil(a.Y), ceil(a.Z)) end
function V3m.Angle(a, b)
  local d = (a.X * b.X + a.Y * b.Y + a.Z * b.Z) / ((a.Magnitude * b.Magnitude) + 1e-12)
  return acos(max(-1, min(1, d)))
end
V3m.lerp = V3m.Lerp
V3m.Dot, V3m.dot = V3m.Dot, V3m.Dot
V3m.cross = V3m.Cross

-- ---------------------------------------------------------------- Vector2
local Vector2 = {}
local V2 = { __type = 'Vector2' }
T.Vector2 = Vector2
local function v2(x, y) return setmetatable({ X = x, Y = y }, V2) end
local function isV2(v) return getmetatable(v) == V2 end
RT.isV2 = isV2
function Vector2.new(x, y) return v2(num(x, 1, 'Vector2.new', 0), num(y, 2, 'Vector2.new', 0)) end
Vector2.zero = v2(0, 0)
Vector2.one = v2(1, 1)
local V2m = {}
V2.__index = function(v, k)
  if k == 'Magnitude' then return sqrt(v.X * v.X + v.Y * v.Y) end
  if k == 'Unit' then
    local m = sqrt(v.X * v.X + v.Y * v.Y)
    if m == 0 then return v2(0, 0) end
    return v2(v.X / m, v.Y / m)
  end
  local m = V2m[k]
  if m then return m end
  error(tostring(k) .. ' is not a valid member of Vector2', 2)
end
V2.__newindex = function() error('Vector2 values cannot be changed', 2) end
local function v2op(a, b, f)
  if isV2(a) and isV2(b) then return v2(f(a.X, b.X), f(a.Y, b.Y)) end
  if isV2(a) then return v2(f(a.X, b), f(a.Y, b)) end
  return v2(f(a, b.X), f(a, b.Y))
end
V2.__add = function(a, b) return v2op(a, b, function(x, y) return x + y end) end
V2.__sub = function(a, b) return v2op(a, b, function(x, y) return x - y end) end
V2.__mul = function(a, b) return v2op(a, b, function(x, y) return x * y end) end
V2.__div = function(a, b) return v2op(a, b, function(x, y) return x / y end) end
V2.__unm = function(a) return v2(-a.X, -a.Y) end
V2.__eq = function(a, b) return isV2(a) and isV2(b) and a.X == b.X and a.Y == b.Y end
V2.__tostring = function(v) return fmtn(v.X) .. ', ' .. fmtn(v.Y) end
function V2m.Dot(a, b) return a.X * b.X + a.Y * b.Y end
function V2m.Lerp(a, b, t) return v2(a.X + (b.X - a.X) * t, a.Y + (b.Y - a.Y) * t) end
function V2m.Cross(a, b) return a.X * b.Y - a.Y * b.X end

-- ---------------------------------------------------------------- CFrame
-- A position and a 3x3 rotation (rows r00 r01 r02 / r10 ... ); columns are the right, up and back
-- vectors (LookVector = -back).
local CFrame = {}
local CF = { __type = 'CFrame' }
T.CFrame = CFrame
local function cf(x, y, z, a, b, c, d, e, f, g, h, i)
  return setmetatable({ x, y, z, a, b, c, d, e, f, g, h, i }, CF)
end
local function isCF(v) return getmetatable(v) == CF end
RT.isCF = isCF
RT.cf = cf

local function quatToMat(qx, qy, qz, qw)
  local n = sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
  if n == 0 then return 1, 0, 0, 0, 1, 0, 0, 0, 1 end
  qx, qy, qz, qw = qx / n, qy / n, qz / n, qw / n
  return 1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw),
    2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw),
    2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)
end
RT.quatToMat = quatToMat

local function matToQuat(a, b, c, d, e, f, g, h, i)
  local tr = a + e + i
  local qw, qx, qy, qz
  if tr > 0 then
    local s = sqrt(tr + 1) * 2
    qw, qx, qy, qz = 0.25 * s, (h - f) / s, (c - g) / s, (d - b) / s
  elseif a > e and a > i then
    local s = sqrt(1 + a - e - i) * 2
    qw, qx, qy, qz = (h - f) / s, 0.25 * s, (b + d) / s, (c + g) / s
  elseif e > i then
    local s = sqrt(1 + e - a - i) * 2
    qw, qx, qy, qz = (c - g) / s, (b + d) / s, 0.25 * s, (f + h) / s
  else
    local s = sqrt(1 + i - a - e) * 2
    qw, qx, qy, qz = (d - b) / s, (c + g) / s, (f + h) / s, 0.25 * s
  end
  return qx, qy, qz, qw
end
RT.matToQuat = matToQuat

local function rotX(t) local c, s = cos(t), sin(t) return 1, 0, 0, 0, c, -s, 0, s, c end
local function rotY(t) local c, s = cos(t), sin(t) return c, 0, s, 0, 1, 0, -s, 0, c end
local function rotZ(t) local c, s = cos(t), sin(t) return c, -s, 0, s, c, 0, 0, 0, 1 end
local function mm(a, b, c, d, e, f, g, h, i, A, B, C, D, E, F, G, H, I)
  return a * A + b * D + c * G, a * B + b * E + c * H, a * C + b * F + c * I,
    d * A + e * D + f * G, d * B + e * E + f * H, d * C + e * F + f * I,
    g * A + h * D + i * G, g * B + h * E + i * H, g * C + h * F + i * I
end

local function lookAtMat(px, py, pz, tx, ty, tz, ux, uy, uz)
  local fx, fy, fz = tx - px, ty - py, tz - pz
  local fm = sqrt(fx * fx + fy * fy + fz * fz)
  if fm < 1e-9 then return 1, 0, 0, 0, 1, 0, 0, 0, 1 end
  fx, fy, fz = fx / fm, fy / fm, fz / fm
  ux, uy, uz = ux or 0, uy or 1, uz or 0
  -- right = forward x up
  local rx, ry, rz = fy * uz - fz * uy, fz * ux - fx * uz, fx * uy - fy * ux
  local rm = sqrt(rx * rx + ry * ry + rz * rz)
  if rm < 1e-9 then
    -- looking straight up or down: any right vector
    rx, ry, rz = 1, 0, 0
    if abs(fx) > 0.9 then rx, ry, rz = 0, 0, 1 end
    local dx, dy, dz = fy * rz - fz * ry, fz * rx - fx * rz, fx * ry - fy * rx
    rx, ry, rz = dy * fz - dz * fy, dz * fx - dx * fz, dx * fy - dy * fx
    rm = sqrt(rx * rx + ry * ry + rz * rz)
  end
  rx, ry, rz = rx / rm, ry / rm, rz / rm
  local upx, upy, upz = ry * fz - rz * fy, rz * fx - rx * fz, rx * fy - ry * fx
  -- columns: right, up, back (= -forward)
  return rx, upx, -fx, ry, upy, -fy, rz, upz, -fz
end

function CFrame.new(...)
  local n = select('#', ...)
  local a = { ... }
  if n == 0 then return cf(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1) end
  if n == 1 then
    local p = a[1]
    if not isV3(p) then error('CFrame.new: Vector3 expected', 2) end
    return cf(p.X, p.Y, p.Z, 1, 0, 0, 0, 1, 0, 0, 0, 1)
  end
  if n == 2 and isV3(a[1]) and isV3(a[2]) then
    local p, t = a[1], a[2]
    return cf(p.X, p.Y, p.Z, lookAtMat(p.X, p.Y, p.Z, t.X, t.Y, t.Z))
  end
  if n == 3 then return cf(num(a[1], 1, 'CFrame.new'), num(a[2], 2, 'CFrame.new'), num(a[3], 3, 'CFrame.new'), 1, 0, 0, 0, 1, 0, 0, 0, 1) end
  if n == 7 then return cf(a[1], a[2], a[3], quatToMat(a[4], a[5], a[6], a[7])) end
  if n == 12 then return cf(a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12]) end
  error('CFrame.new: invalid arguments', 2)
end
CFrame.identity = CFrame.new()
function CFrame.lookAt(at, target, up)
  return cf(at.X, at.Y, at.Z, lookAtMat(at.X, at.Y, at.Z, target.X, target.Y, target.Z, up and up.X, up and up.Y, up and up.Z))
end
local function mm3(m1, m2)
  return mm(m1[1], m1[2], m1[3], m1[4], m1[5], m1[6], m1[7], m1[8], m1[9], m2[1], m2[2], m2[3], m2[4], m2[5], m2[6], m2[7], m2[8], m2[9])
end
function CFrame.fromEulerAnglesXYZ(rx, ry, rz)
  local ab = { mm3({ rotX(rx or 0) }, { rotY(ry or 0) }) }
  return cf(0, 0, 0, mm3(ab, { rotZ(rz or 0) }))
end
CFrame.Angles = CFrame.fromEulerAnglesXYZ
function CFrame.fromEulerAnglesYXZ(rx, ry, rz)
  local ab = { mm3({ rotY(ry or 0) }, { rotX(rx or 0) }) }
  return cf(0, 0, 0, mm3(ab, { rotZ(rz or 0) }))
end
CFrame.fromOrientation = CFrame.fromEulerAnglesYXZ
function CFrame.fromAxisAngle(axis, angle)
  local u = axis.Unit
  local s = sin(angle / 2)
  return cf(0, 0, 0, quatToMat(u.X * s, u.Y * s, u.Z * s, cos(angle / 2)))
end
function CFrame.fromMatrix(p, vx, vy, vz)
  vz = vz or vx:Cross(vy)
  return cf(p.X, p.Y, p.Z, vx.X, vy.X, vz.X, vx.Y, vy.Y, vz.Y, vx.Z, vy.Z, vz.Z)
end

local CFm = {}
CF.__index = function(c, k)
  if k == 'Position' or k == 'p' then return v3(c[1], c[2], c[3]) end
  if k == 'X' or k == 'x' then return c[1] end
  if k == 'Y' or k == 'y' then return c[2] end
  if k == 'Z' or k == 'z' then return c[3] end
  if k == 'LookVector' or k == 'lookVector' then return v3(-c[6], -c[9], -c[12]) end
  if k == 'RightVector' or k == 'rightVector' then return v3(c[4], c[7], c[10]) end
  if k == 'UpVector' or k == 'upVector' then return v3(c[5], c[8], c[11]) end
  if k == 'XVector' then return v3(c[4], c[7], c[10]) end
  if k == 'YVector' then return v3(c[5], c[8], c[11]) end
  if k == 'ZVector' then return v3(c[6], c[9], c[12]) end
  if k == 'Rotation' then return cf(0, 0, 0, c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11], c[12]) end
  local m = CFm[k]
  if m then return m end
  error(tostring(k) .. ' is not a valid member of CFrame', 2)
end
CF.__newindex = function() error('CFrame values cannot be changed: make a new one', 2) end
local function cfMul(a, b)
  local r1, r2, r3, r4, r5, r6, r7, r8, r9 = mm(a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12])
  local x = a[4] * b[1] + a[5] * b[2] + a[6] * b[3] + a[1]
  local y = a[7] * b[1] + a[8] * b[2] + a[9] * b[3] + a[2]
  local z = a[10] * b[1] + a[11] * b[2] + a[12] * b[3] + a[3]
  return cf(x, y, z, r1, r2, r3, r4, r5, r6, r7, r8, r9)
end
local function cfPoint(a, v)
  return v3(a[4] * v.X + a[5] * v.Y + a[6] * v.Z + a[1], a[7] * v.X + a[8] * v.Y + a[9] * v.Z + a[2], a[10] * v.X + a[11] * v.Y + a[12] * v.Z + a[3])
end
local function cfVector(a, v)
  return v3(a[4] * v.X + a[5] * v.Y + a[6] * v.Z, a[7] * v.X + a[8] * v.Y + a[9] * v.Z, a[10] * v.X + a[11] * v.Y + a[12] * v.Z)
end
local function cfInverse(a)
  -- rotation transposed; position = -R^T p
  local x, y, z = a[1], a[2], a[3]
  return cf(-(a[4] * x + a[7] * y + a[10] * z), -(a[5] * x + a[8] * y + a[11] * z), -(a[6] * x + a[9] * y + a[12] * z),
    a[4], a[7], a[10], a[5], a[8], a[11], a[6], a[9], a[12])
end
CF.__mul = function(a, b)
  if isCF(a) and isCF(b) then return cfMul(a, b) end
  if isCF(a) and isV3(b) then return cfPoint(a, b) end
  error('attempt to multiply a CFrame with ' .. typeof(b), 2)
end
CF.__add = function(a, b)
  if isCF(a) and isV3(b) then return cf(a[1] + b.X, a[2] + b.Y, a[3] + b.Z, a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12]) end
  error('attempt to add a CFrame and ' .. typeof(b), 2)
end
CF.__sub = function(a, b)
  if isCF(a) and isV3(b) then return cf(a[1] - b.X, a[2] - b.Y, a[3] - b.Z, a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12]) end
  error('attempt to subtract ' .. typeof(b) .. ' from a CFrame', 2)
end
CF.__eq = function(a, b)
  for i = 1, 12 do if a[i] ~= b[i] then return false end end
  return true
end
CF.__tostring = function(c)
  local t = {}
  for i = 1, 12 do t[i] = fmtn(c[i]) end
  return table.concat(t, ', ')
end
function CFm.Inverse(a) return cfInverse(a) end
function CFm.ToWorldSpace(a, b) return cfMul(a, b) end
function CFm.ToObjectSpace(a, b) return cfMul(cfInverse(a), b) end
function CFm.PointToWorldSpace(a, v) return cfPoint(a, v) end
function CFm.PointToObjectSpace(a, v) return cfPoint(cfInverse(a), v) end
function CFm.VectorToWorldSpace(a, v) return cfVector(a, v) end
function CFm.VectorToObjectSpace(a, v) return cfVector(cfInverse(a), v) end
function CFm.GetComponents(a) return table.unpack(a, 1, 12) end
CFm.components = CFm.GetComponents
function CFm.ToQuaternion(a) return matToQuat(a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12]) end
function CFm.ToEulerAnglesXYZ(a)
  local r02 = a[6]
  local ry = asin(max(-1, min(1, r02)))
  local rx, rz
  if abs(r02) < 0.9999 then
    rx = atan(-a[9], a[12])
    rz = atan(-a[5], a[4])
  else
    rx = atan(a[11], a[8])
    rz = 0
  end
  return rx, ry, rz
end
function CFm.ToEulerAnglesYXZ(a)
  local r12 = a[9]
  local rx = asin(max(-1, min(1, -r12)))
  local ry, rz
  if abs(r12) < 0.9999 then
    ry = atan(a[6], a[12])
    rz = atan(a[7], a[8])
  else
    ry = atan(-a[10], a[4])
    rz = 0
  end
  return rx, ry, rz
end
CFm.ToOrientation = CFm.ToEulerAnglesYXZ
function CFm.Lerp(a, b, t)
  local ax, ay, az, aw = matToQuat(a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12])
  local bx, by, bz, bw = matToQuat(b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12])
  local d = ax * bx + ay * by + az * bz + aw * bw
  if d < 0 then bx, by, bz, bw, d = -bx, -by, -bz, -bw, -d end
  local qx, qy, qz, qw
  if d > 0.9995 then
    qx, qy, qz, qw = ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t, aw + (bw - aw) * t
  else
    local th = acos(d)
    local s = sin(th)
    local wa, wb = sin((1 - t) * th) / s, sin(t * th) / s
    qx, qy, qz, qw = ax * wa + bx * wb, ay * wa + by * wb, az * wa + bz * wb, aw * wa + bw * wb
  end
  return cf(a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, quatToMat(qx, qy, qz, qw))
end
CFm.lerp = CFm.Lerp
CFm.inverse = CFm.Inverse
CFm.toWorldSpace = CFm.ToWorldSpace
CFm.toObjectSpace = CFm.ToObjectSpace
CFm.pointToWorldSpace = CFm.PointToWorldSpace
CFm.pointToObjectSpace = CFm.PointToObjectSpace

-- ---------------------------------------------------------------- Color3
local Color3 = {}
local C3 = { __type = 'Color3' }
T.Color3 = Color3
local function c3(r, g, b) return setmetatable({ R = r, G = g, B = b }, C3) end
RT.c3 = c3
local function isC3(v) return getmetatable(v) == C3 end
RT.isC3 = isC3
function Color3.new(r, g, b) return c3(num(r, 1, 'Color3.new', 0), num(g, 2, 'Color3.new', 0), num(b, 3, 'Color3.new', 0)) end
function Color3.fromRGB(r, g, b) return c3(num(r, 1, 'Color3.fromRGB', 0) / 255, num(g, 2, 'Color3.fromRGB', 0) / 255, num(b, 3, 'Color3.fromRGB', 0) / 255) end
function Color3.fromHSV(h, s, v)
  h, s, v = (h or 0) % 1, s or 0, v or 0
  local i = floor(h * 6)
  local f = h * 6 - i
  local p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
  i = i % 6
  if i == 0 then return c3(v, t, p) elseif i == 1 then return c3(q, v, p) elseif i == 2 then return c3(p, v, t)
  elseif i == 3 then return c3(p, q, v) elseif i == 4 then return c3(t, p, v) else return c3(v, p, q) end
end
function Color3.fromHex(hex)
  hex = tostring(hex):gsub('^#', '')
  if #hex == 3 then hex = hex:gsub('.', '%0%0') end
  local n = tonumber(hex, 16) or 0
  return c3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
end
function Color3.toHSV(c)
  local r, g, b = c.R, c.G, c.B
  local mx, mn = max(r, g, b), min(r, g, b)
  local d = mx - mn
  local h = 0
  if d > 0 then
    if mx == r then h = ((g - b) / d) % 6 elseif mx == g then h = (b - r) / d + 2 else h = (r - g) / d + 4 end
    h = h / 6
  end
  return h, mx == 0 and 0 or d / mx, mx
end
local C3m = {}
C3.__index = function(c, k)
  if k == 'r' then return c.R elseif k == 'g' then return c.G elseif k == 'b' then return c.B end
  local m = C3m[k]
  if m then return m end
  error(tostring(k) .. ' is not a valid member of Color3', 2)
end
C3.__newindex = function() error('Color3 values cannot be changed', 2) end
C3.__eq = function(a, b) return isC3(a) and isC3(b) and a.R == b.R and a.G == b.G and a.B == b.B end
C3.__tostring = function(c) return fmtn(c.R) .. ', ' .. fmtn(c.G) .. ', ' .. fmtn(c.B) end
function C3m.Lerp(a, b, t) return c3(a.R + (b.R - a.R) * t, a.G + (b.G - a.G) * t, a.B + (b.B - a.B) * t) end
function C3m.ToHSV(c) return Color3.toHSV(c) end
function C3m.ToHex(c)
  local function h(x) return sfmt('%02X', floor(max(0, min(1, x)) * 255 + 0.5)) end
  return h(c.R) .. h(c.G) .. h(c.B)
end
C3m.lerp = C3m.Lerp

-- ---------------------------------------------------------------- BrickColor
-- Named colours (the classic names builders know), each a Color3.
local BRICK_COLORS = {
  { 1, 'White', 242, 243, 243 }, { 5, 'Brick yellow', 215, 197, 154 }, { 18, 'Nougat', 204, 142, 105 },
  { 21, 'Bright red', 196, 40, 28 }, { 23, 'Bright blue', 13, 105, 172 }, { 24, 'Bright yellow', 245, 205, 48 },
  { 26, 'Black', 27, 42, 53 }, { 28, 'Dark green', 40, 127, 71 }, { 37, 'Bright green', 75, 151, 75 },
  { 38, 'Dark orange', 160, 95, 53 }, { 45, 'Light blue', 180, 210, 228 }, { 102, 'Medium blue', 110, 153, 202 },
  { 104, 'Bright violet', 107, 50, 124 }, { 106, 'Bright orange', 218, 133, 65 }, { 119, 'Br. yellowish green', 164, 189, 71 },
  { 141, 'Earth green', 39, 70, 45 }, { 153, 'Sand red', 149, 121, 119 }, { 192, 'Reddish brown', 105, 64, 40 },
  { 194, 'Medium stone grey', 163, 162, 165 }, { 199, 'Dark stone grey', 99, 95, 98 }, { 208, 'Light stone grey', 229, 228, 223 },
  { 217, 'Brown', 124, 92, 70 }, { 226, 'Cool yellow', 253, 234, 141 }, { 1001, 'Institutional white', 248, 248, 248 },
  { 1003, 'Really black', 17, 17, 17 }, { 1004, 'Really red', 255, 0, 0 }, { 1009, 'New Yeller', 255, 255, 0 },
  { 1010, 'Really blue', 0, 0, 255 }, { 1011, 'Navy blue', 0, 32, 96 }, { 1019, 'Toothpaste', 0, 255, 255 },
  { 1020, 'Lime green', 0, 255, 0 }, { 1031, 'Royal purple', 98, 37, 209 }, { 1032, 'Hot pink', 255, 0, 191 },
  { 1005, 'Deep orange', 255, 176, 0 }, { 1006, 'Alder', 180, 128, 255 }, { 1013, 'Cyan', 4, 175, 236 },
  { 1016, 'Pink', 255, 102, 204 }, { 1018, 'Teal', 18, 238, 212 }, { 1021, 'Camo', 58, 125, 21 },
  { 1022, 'Grime', 127, 142, 100 }, { 1023, 'Lavender', 140, 91, 159 }, { 1025, 'Pastel orange', 255, 201, 201 },
  { 1028, 'Pastel green', 204, 255, 204 }, { 1030, 'Pastel brown', 255, 204, 153 }, { 151, 'Sand green', 120, 144, 130 },
  { 135, 'Sand blue', 116, 134, 157 }, { 1027, 'Pastel blue-green', 159, 243, 233 }, { 1012, 'Deep blue', 33, 84, 185 },
  { 1015, 'Magenta', 170, 0, 170 }, { 1014, 'CGA brown', 170, 85, 0 }, { 1007, 'Dusty Rose', 163, 75, 75 },
  { 1008, 'Olive', 193, 190, 66 }, { 1002, 'Mid gray', 205, 205, 205 }, { 1017, 'Daisy orange', 255, 175, 0 },
  { 1024, 'Pastel light blue', 175, 221, 255 }, { 1026, 'Pastel violet', 177, 167, 255 }, { 1029, 'Pastel yellow', 255, 255, 204 },
  { 9, 'Light reddish violet', 232, 186, 200 }, { 11, 'Pastel Blue', 128, 187, 219 }, { 29, 'Medium green', 161, 196, 140 },
  { 101, 'Medium red', 218, 134, 122 }, { 105, 'Br. yellowish orange', 226, 155, 64 }, { 107, 'Bright bluish green', 0, 143, 156 },
  { 125, 'Light orange', 234, 184, 146 }, { 154, 'Dark red', 123, 46, 47 }, { 1033, 'Crimson', 151, 0, 0 },
  { 1035, 'Maroon', 117, 0, 0 }, { 1036, 'Gold', 239, 184, 56 }, { 1037, 'Forest green', 31, 128, 29 },
  { 1038, 'Electric blue', 9, 137, 207 }, { 1039, 'Lily white', 237, 234, 234 },
}
local BC = { __type = 'BrickColor' }
local BrickColor = {}
T.BrickColor = BrickColor
local bcByName, bcByNum, bcList = {}, {}, {}
for i, e in ipairs(BRICK_COLORS) do
  local b = setmetatable({ Number = e[1], Name = e[2], Color = c3(e[3] / 255, e[4] / 255, e[5] / 255), r = e[3] / 255, g = e[4] / 255, b = e[5] / 255 }, BC)
  bcByName[e[2]:lower()] = b
  bcByNum[e[1]] = b
  bcList[i] = b
end
RT.brickColors = bcList
local function nearestBrickColor(c)
  local best, bd = bcList[1], huge
  for _, b in ipairs(bcList) do
    local d = (b.r - c.R) ^ 2 + (b.g - c.G) ^ 2 + (b.b - c.B) ^ 2
    if d < bd then best, bd = b, d end
  end
  return best
end
RT.nearestBrickColor = nearestBrickColor
function BrickColor.new(v, g, b)
  if type(v) == 'string' then return bcByName[v:lower()] or bcByNum[194] end
  if type(v) == 'number' and g == nil then return bcByNum[v] or bcByNum[194] end
  if type(v) == 'number' then return nearestBrickColor(c3(v, g, b)) end
  if isC3(v) then return nearestBrickColor(v) end
  return bcByNum[194]
end
BrickColor.palette = function(i) return bcList[(tonumber(i) or 0) % #bcList + 1] end
BrickColor.random = function() return bcList[math.random(#bcList)] end
BrickColor.Random = BrickColor.random
BrickColor.White = function() return bcByNum[1] end
BrickColor.Gray = function() return bcByNum[194] end
BrickColor.DarkGray = function() return bcByNum[199] end
BrickColor.Black = function() return bcByNum[26] end
BrickColor.Red = function() return bcByNum[21] end
BrickColor.Yellow = function() return bcByNum[24] end
BrickColor.Green = function() return bcByNum[28] end
BrickColor.Blue = function() return bcByNum[23] end
BC.__index = function(_, k) error(tostring(k) .. ' is not a valid member of BrickColor', 2) end
BC.__newindex = function() error('BrickColor values cannot be changed', 2) end
BC.__tostring = function(b) return b.Name end
BC.__eq = function(a, b) return getmetatable(b) == BC and a.Number == b.Number end
RT.isBC = function(v) return getmetatable(v) == BC end

-- ---------------------------------------------------------------- UDim / UDim2
local UDim, UDim2 = {}, {}
local UD = { __type = 'UDim' }
local UD2 = { __type = 'UDim2' }
T.UDim, T.UDim2 = UDim, UDim2
local function ud(s, o) return setmetatable({ Scale = s, Offset = o }, UD) end
local function ud2(xs, xo, ys, yo) return setmetatable({ X = ud(xs, xo), Y = ud(ys, yo), Width = nil, Height = nil }, UD2) end
RT.ud2 = ud2
RT.isUD2 = function(v) return getmetatable(v) == UD2 end
function UDim.new(s, o) return ud(num(s, 1, 'UDim.new', 0), num(o, 2, 'UDim.new', 0)) end
function UDim2.new(xs, xo, ys, yo)
  if getmetatable(xs) == UD then return ud2(xs.Scale, xs.Offset, xo.Scale, xo.Offset) end
  return ud2(num(xs, 1, 'UDim2.new', 0), num(xo, 2, 'UDim2.new', 0), num(ys, 3, 'UDim2.new', 0), num(yo, 4, 'UDim2.new', 0))
end
function UDim2.fromScale(x, y) return ud2(x or 0, 0, y or 0, 0) end
function UDim2.fromOffset(x, y) return ud2(0, x or 0, 0, y or 0) end
UD.__index = function(_, k) error(tostring(k) .. ' is not a valid member of UDim', 2) end
UD.__newindex = function() error('UDim values cannot be changed', 2) end
UD.__tostring = function(u) return fmtn(u.Scale) .. ', ' .. fmtn(u.Offset) end
UD.__eq = function(a, b) return a.Scale == b.Scale and a.Offset == b.Offset end
local UD2m = {}
UD2.__index = function(u, k)
  if k == 'Width' then return rawget(u, 'X') end
  if k == 'Height' then return rawget(u, 'Y') end
  local m = UD2m[k]
  if m then return m end
  error(tostring(k) .. ' is not a valid member of UDim2', 2)
end
UD2.__newindex = function() error('UDim2 values cannot be changed', 2) end
UD2.__tostring = function(u) return '{' .. tostring(u.X) .. '}, {' .. tostring(u.Y) .. '}' end
UD2.__eq = function(a, b) return a.X == b.X and a.Y == b.Y end
UD2.__add = function(a, b) return ud2(a.X.Scale + b.X.Scale, a.X.Offset + b.X.Offset, a.Y.Scale + b.Y.Scale, a.Y.Offset + b.Y.Offset) end
UD2.__sub = function(a, b) return ud2(a.X.Scale - b.X.Scale, a.X.Offset - b.X.Offset, a.Y.Scale - b.Y.Scale, a.Y.Offset - b.Y.Offset) end
function UD2m.Lerp(a, b, t)
  return ud2(a.X.Scale + (b.X.Scale - a.X.Scale) * t, a.X.Offset + (b.X.Offset - a.X.Offset) * t, a.Y.Scale + (b.Y.Scale - a.Y.Scale) * t, a.Y.Offset + (b.Y.Offset - a.Y.Offset) * t)
end

-- ---------------------------------------------------------------- Enum
local EnumItemMT = { __type = 'EnumItem' }
EnumItemMT.__index = function(e, k) error(tostring(k) .. ' is not a valid member of ' .. tostring(e), 2) end
EnumItemMT.__newindex = function() error('EnumItem values cannot be changed', 2) end
EnumItemMT.__tostring = function(e) return 'Enum.' .. rawget(e, 'EnumTypeName') .. '.' .. rawget(e, 'Name') end
local EnumMT = { __type = 'Enum' }
EnumMT.__index = function(t, k)
  if k == 'GetEnumItems' then
    return function(self)
      local out = {}
      for _, it in pairs(rawget(self, '_items')) do out[#out + 1] = it end
      table.sort(out, function(a, b) return a.Value < b.Value end)
      return out
    end
  end
  local it = rawget(t, '_items')[k]
  if it then return it end
  error(tostring(k) .. ' is not a valid EnumItem of Enum.' .. rawget(t, '_name'), 2)
end
EnumMT.__newindex = function() error('Enums cannot be changed', 2) end
EnumMT.__tostring = function(t) return rawget(t, '_name') end
local Enum = setmetatable({}, {
  __type = 'Enums',
  __index = function(_, k) error(tostring(k) .. ' is not a valid member of Enum', 2) end,
  __newindex = function() error('Enum cannot be changed', 2) end,
})
local enums = {}
T.Enum = Enum
local function defenum(name, list)
  local items = {}
  local e = setmetatable({ _name = name, _items = items }, EnumMT)
  for i, n in ipairs(list) do
    items[n] = setmetatable({ Name = n, Value = i - 1, EnumType = e, EnumTypeName = name }, EnumItemMT)
  end
  enums[name] = e
  rawset(Enum, name, e)
  return e
end
RT.isEnumItem = function(v) return getmetatable(v) == EnumItemMT end
--- An EnumItem of `name` from an item, its name or its value; nil if it is none of those.
function RT.enumItem(name, v)
  local e = enums[name]
  if not e then return nil end
  if getmetatable(v) == EnumItemMT then return rawget(v, 'EnumTypeName') == name and v or nil end
  local items = rawget(e, '_items')
  if type(v) == 'string' then return items[v] end
  if type(v) == 'number' then for _, it in pairs(items) do if it.Value == v then return it end end end
  return nil
end
defenum('EasingStyle', { 'Linear', 'Sine', 'Quad', 'Cubic', 'Quart', 'Quint', 'Exponential', 'Circular', 'Back', 'Elastic', 'Bounce' })
defenum('EasingDirection', { 'In', 'Out', 'InOut' })
defenum('PartType', { 'Block', 'Cylinder', 'Ball', 'Wedge', 'Plate' })
defenum('Material', { 'Plastic', 'SmoothPlastic', 'Neon', 'Wood', 'Metal', 'Glass', 'Grass', 'Sand', 'Slate', 'Concrete', 'Ice', 'Brick', 'Fabric', 'Granite', 'Marble', 'DiamondPlate', 'CorrodedMetal', 'Foil', 'ForceField' })
defenum('SurfaceType', { 'Smooth', 'Studs', 'Inlet', 'Weld', 'Hinge', 'Motor', 'Universal' })
defenum('NormalId', { 'Right', 'Left', 'Top', 'Bottom', 'Back', 'Front' })
defenum('KeyCode', { 'Unknown', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Space', 'Return', 'Tab', 'Escape', 'Backspace', 'Delete',
  'LeftShift', 'RightShift', 'LeftControl', 'RightControl', 'LeftAlt', 'RightAlt', 'Up', 'Down', 'Left', 'Right',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  'ButtonA', 'ButtonB', 'ButtonX', 'ButtonY', 'ButtonL1', 'ButtonR1', 'ButtonL2', 'ButtonR2', 'ButtonStart', 'ButtonSelect', 'DPadUp', 'DPadDown', 'DPadLeft', 'DPadRight' })
defenum('UserInputType', { 'MouseButton1', 'MouseButton2', 'MouseButton3', 'MouseWheel', 'MouseMovement', 'Touch', 'Keyboard', 'Gamepad1', 'Focus', 'None' })
defenum('UserInputState', { 'Begin', 'Change', 'End', 'Cancel', 'None' })
defenum('HumanoidStateType', { 'Running', 'Jumping', 'Freefall', 'Landed', 'Seated', 'Dead', 'Physics', 'None' })
defenum('RaycastFilterType', { 'Exclude', 'Include', 'Blacklist', 'Whitelist' })
defenum('TweenStatus', { 'Playing', 'Completed', 'Canceled', 'Paused' })
defenum('PlaybackState', { 'Begin', 'Playing', 'Paused', 'Completed', 'Cancelled', 'Delayed' })
defenum('Font', { 'Legacy', 'Arial', 'ArialBold', 'SourceSans', 'SourceSansBold', 'Cartoon', 'Code', 'Fantasy', 'Antique', 'Arcade' })
defenum('TextXAlignment', { 'Left', 'Center', 'Right' })
defenum('TextYAlignment', { 'Top', 'Center', 'Bottom' })
defenum('CameraType', { 'Custom', 'Scriptable', 'Fixed', 'Follow', 'Track', 'Watch', 'Attach', 'Orbital' })
defenum('SortOrder', { 'LayoutOrder', 'Name' })
defenum('FillDirection', { 'Horizontal', 'Vertical' })
defenum('HorizontalAlignment', { 'Center', 'Left', 'Right' })
defenum('VerticalAlignment', { 'Center', 'Top', 'Bottom' })
defenum('MessageType', { 'MessageOutput', 'MessageInfo', 'MessageWarning', 'MessageError' })
defenum('RunContext', { 'Legacy', 'Server', 'Client' })
defenum('NpcBehavior', { 'Passive', 'Wander', 'Hostile', 'Follow', 'Guard' })
defenum('VehicleMode', { 'Car', 'Plane', 'Boat', 'Passenger' })
defenum('ProjectileKind', { 'Bolt', 'Rocket' })

-- ---------------------------------------------------------------- TweenInfo
local TweenInfo = {}
local TI = { __type = 'TweenInfo' }
T.TweenInfo = TweenInfo
function TweenInfo.new(time, style, dir, repeatCount, reverses, delay)
  return setmetatable({
    Time = tonumber(time) or 1,
    EasingStyle = RT.enumItem('EasingStyle', style) or Enum.EasingStyle.Quad,
    EasingDirection = RT.enumItem('EasingDirection', dir) or Enum.EasingDirection.Out,
    RepeatCount = tonumber(repeatCount) or 0,
    Reverses = reverses == true,
    DelayTime = tonumber(delay) or 0,
  }, TI)
end
TI.__index = function(_, k) error(tostring(k) .. ' is not a valid member of TweenInfo', 2) end
TI.__newindex = function() error('TweenInfo values cannot be changed', 2) end
TI.__tostring = function(t) return 'TweenInfo(' .. t.Time .. ')' end
RT.isTweenInfo = function(v) return getmetatable(v) == TI end

-- ---------------------------------------------------------------- Random
local Random = {}
local RND = { __type = 'Random' }
T.Random = Random
local function xorshift(s)
  s = s ~ ((s << 13) & 0xFFFFFFFFFFFFFFFF)
  s = s ~ (s >> 7)
  s = s ~ ((s << 17) & 0xFFFFFFFFFFFFFFFF)
  return s
end
function Random.new(seed)
  seed = floor(tonumber(seed) or (os.time() + floor(RT.now() * 1000)))
  if seed == 0 then seed = 88172645463325252 end
  return setmetatable({ _s = seed }, RND)
end
local RNDm = {}
RND.__index = RNDm
local function rnext(r)
  r._s = xorshift(r._s)
  return ((r._s >> 11) & 0x1FFFFFFFFFFFFF) / 9007199254740992
end
function RNDm.NextNumber(r, a, b)
  local u = rnext(r)
  a, b = a or 0, b or 1
  return a + (b - a) * u
end
function RNDm.NextInteger(r, a, b)
  a, b = floor(num(a, 1, 'NextInteger')), floor(num(b, 2, 'NextInteger'))
  if b < a then a, b = b, a end
  return a + floor(rnext(r) * (b - a + 1))
end
function RNDm.NextUnitVector(r)
  local z = rnext(r) * 2 - 1
  local t = rnext(r) * 2 * pi
  local s = sqrt(1 - z * z)
  return v3(s * cos(t), s * sin(t), z)
end
function RNDm.Shuffle(r, t)
  for i = #t, 2, -1 do
    local j = 1 + floor(rnext(r) * i)
    t[i], t[j] = t[j], t[i]
  end
end
RND.__tostring = function() return 'Random' end

-- ---------------------------------------------------------------- Ray, RaycastParams, OverlapParams, NumberRange
local Ray = {}
local RAY = { __type = 'Ray' }
T.Ray = Ray
function Ray.new(o, d) return setmetatable({ Origin = o or Vector3.zero, Direction = d or Vector3.zero }, RAY) end
RAY.__index = function(r, k)
  if k == 'Unit' then return Ray.new(r.Origin, r.Direction.Unit) end
  error(tostring(k) .. ' is not a valid member of Ray', 2)
end

local function paramsType(tname)
  local mt = { __type = tname }
  local cls = {}
  function cls.new()
    return setmetatable({ FilterDescendantsInstances = {}, FilterType = Enum.RaycastFilterType.Exclude, IgnoreWater = false, CollisionGroup = 'Default', RespectCanCollide = false, MaxParts = 0 }, mt)
  end
  mt.__index = function(_, k) error(tostring(k) .. ' is not a valid member of ' .. tname, 2) end
  mt.__tostring = function() return tname end
  return cls, mt
end
T.RaycastParams, RT.RaycastParamsMT = paramsType('RaycastParams')
T.OverlapParams, RT.OverlapParamsMT = paramsType('OverlapParams')

local NumberRange = {}
local NR = { __type = 'NumberRange' }
T.NumberRange = NumberRange
function NumberRange.new(a, b) return setmetatable({ Min = tonumber(a) or 0, Max = tonumber(b) or tonumber(a) or 0 }, NR) end
NR.__tostring = function(r) return fmtn(r.Min) .. ' ' .. fmtn(r.Max) end

-- ---------------------------------------------------------------- easing
local function bounceOut(t)
  if t < 1 / 2.75 then return 7.5625 * t * t
  elseif t < 2 / 2.75 then t = t - 1.5 / 2.75 return 7.5625 * t * t + 0.75
  elseif t < 2.5 / 2.75 then t = t - 2.25 / 2.75 return 7.5625 * t * t + 0.9375
  else t = t - 2.625 / 2.75 return 7.5625 * t * t + 0.984375 end
end
local EASE_IN = {
  Linear = function(t) return t end,
  Sine = function(t) return 1 - cos(t * pi / 2) end,
  Quad = function(t) return t * t end,
  Cubic = function(t) return t * t * t end,
  Quart = function(t) return t ^ 4 end,
  Quint = function(t) return t ^ 5 end,
  Exponential = function(t) return t == 0 and 0 or 2 ^ (10 * t - 10) end,
  Circular = function(t) return 1 - sqrt(1 - t * t) end,
  Back = function(t) local s = 1.70158 return t * t * ((s + 1) * t - s) end,
  Elastic = function(t)
    if t == 0 or t == 1 then return t end
    return -(2 ^ (10 * t - 10)) * sin((t * 10 - 10.75) * (2 * pi / 3))
  end,
  Bounce = function(t) return 1 - bounceOut(1 - t) end,
}
--- Eased share (0..1 -> 0..1) for a style and direction (EnumItems).
function RT.ease(style, dir, t)
  local f = EASE_IN[style.Name] or EASE_IN.Quad
  local d = dir.Name
  if d == 'In' then return f(t) end
  if d == 'Out' then return 1 - f(1 - t) end
  if t < 0.5 then return f(t * 2) / 2 end
  return 1 - f((1 - t) * 2) / 2
end

--- Interpolate two values of the same type (numbers, Vector3, CFrame, Color3, UDim2...).
function RT.lerpValue(a, b, t)
  local ta = typeof(a)
  if ta == 'number' then return a + (b - a) * t end
  if ta == 'Vector3' then return a:Lerp(b, t) end
  if ta == 'Vector2' then return a:Lerp(b, t) end
  if ta == 'CFrame' then return a:Lerp(b, t) end
  if ta == 'Color3' then return a:Lerp(b, t) end
  if ta == 'UDim2' then return a:Lerp(b, t) end
  if ta == 'boolean' then return t >= 1 and b or a end
  return t >= 1 and b or a
end
