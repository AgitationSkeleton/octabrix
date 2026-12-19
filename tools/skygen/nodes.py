"""
Tiny shader-expression helper for Blender node trees, so the sky shaders read like GLSL:

    g = Graph(world.node_tree)
    d = g.direction()             # world: view direction (normalized)
    h = d.z
    col = g.ramp(h, [(0, '#ffffff'), (1, '#3060c0')])
    col = col + g.rgb('#fff0c0') * g.pow(g.max(g.dot(d, sun), 0.0), 64.0)

Scalars and vectors are wrapped sockets (S / V); Python numbers and tuples become constants.
Nodes are created by bl_idname (never looked up by display name) and sockets are reached by index
or identifier where names could be ambiguous.
"""
import math


def srgb_to_lin(c):
    c = max(0.0, min(1.0, c))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h):
    """'#rrggbb' -> sRGB floats 0..1."""
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def lin(col):
    """Colour given as '#rrggbb' or sRGB floats -> linear floats (what Blender colour sockets hold)."""
    if isinstance(col, str):
        col = hex_rgb(col)
    return tuple(srgb_to_lin(c) for c in col[:3])


class _Sock:
    def __init__(self, g, out):
        self.g = g
        self.out = out

    # arithmetic -------------------------------------------------------------------------------
    def __add__(self, o):
        return self.g._bin('ADD', self, o)

    def __radd__(self, o):
        return self.g._bin('ADD', o, self)

    def __sub__(self, o):
        return self.g._bin('SUBTRACT', self, o)

    def __rsub__(self, o):
        return self.g._bin('SUBTRACT', o, self)

    def __mul__(self, o):
        return self.g._bin('MULTIPLY', self, o)

    def __rmul__(self, o):
        return self.g._bin('MULTIPLY', o, self)

    def __truediv__(self, o):
        return self.g._bin('DIVIDE', self, o)

    def __rtruediv__(self, o):
        return self.g._bin('DIVIDE', o, self)

    def __neg__(self):
        return self.g._bin('MULTIPLY', self, -1.0)


class S(_Sock):
    """A scalar socket."""


class V(_Sock):
    """A vector / colour socket."""

    def _sep(self):
        if not hasattr(self, '_s'):
            n = self.g.node('ShaderNodeSeparateXYZ')
            self.g.link(self.out, n.inputs[0])
            self._s = n
        return self._s

    @property
    def x(self):
        return S(self.g, self._sep().outputs[0])

    @property
    def y(self):
        return S(self.g, self._sep().outputs[1])

    @property
    def z(self):
        return S(self.g, self._sep().outputs[2])


def _is_vec(v):
    return isinstance(v, V) or isinstance(v, (tuple, list))


class Graph:
    def __init__(self, tree):
        self.tree = tree
        self.nodes = tree.nodes
        self.links = tree.links
        self.count = 0

    def node(self, idname, **props):
        n = self.nodes.new(idname)
        n.location = (self.count % 40 * 200, -(self.count // 40) * 300)
        self.count += 1
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, out, inp):
        self.links.new(out, inp)

    def set_in(self, sock, val):
        """Link a wrapped socket into `sock`, or set a constant."""
        if isinstance(val, _Sock):
            self.link(val.out, sock)
            return
        dv = sock.default_value
        if isinstance(val, str):
            val = lin(val)
        if isinstance(val, (tuple, list)):
            n = len(dv)
            v = list(val) + [1.0] * (n - len(val))
            sock.default_value = v[:n]
        else:
            try:
                len(dv)
                sock.default_value = [float(val)] * len(dv)
            except TypeError:
                sock.default_value = float(val)

    # constants --------------------------------------------------------------------------------
    def vec(self, x, y=None, z=None):
        if y is None:
            y = z = x
        n = self.node('ShaderNodeCombineXYZ')
        for i, c in enumerate((x, y, z)):
            self.set_in(n.inputs[i], c)
        return V(self, n.outputs[0])

    def rgb(self, col):
        c = lin(col)
        return self.vec(*c)

    def val(self, x):
        n = self.node('ShaderNodeValue')
        n.outputs[0].default_value = float(x)
        return S(self, n.outputs[0])

    # binary ops -------------------------------------------------------------------------------
    def _bin(self, op, a, b):
        va, vb = _is_vec(a), _is_vec(b)
        if not va and not vb:
            return self.math(op, a, b)
        if va and vb:
            return self.vmath(op, a, b)
        # vector (op) scalar
        if op == 'MULTIPLY':
            v, s = (a, b) if va else (b, a)
            n = self.node('ShaderNodeVectorMath', operation='SCALE')
            self.set_in(n.inputs[0], v)
            self.set_in(n.inputs[3], s)
            return V(self, n.outputs[0])
        sv = self.vec(b, b, b) if va else self.vec(a, a, a)
        return self.vmath(op, a if va else sv, sv if va else b)

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        n = self.node('ShaderNodeMath', operation=op, use_clamp=clamp)
        self.set_in(n.inputs[0], a)
        self.set_in(n.inputs[1], b)
        if len(n.inputs) > 2:
            self.set_in(n.inputs[2], c)
        return S(self, n.outputs[0])

    def vmath(self, op, a, b=(0, 0, 0)):
        n = self.node('ShaderNodeVectorMath', operation=op)
        self.set_in(n.inputs[0], a)
        self.set_in(n.inputs[1], b)
        if op in ('DOT_PRODUCT', 'LENGTH', 'DISTANCE'):
            return S(self, n.outputs[1])
        return V(self, n.outputs[0])

    # functions --------------------------------------------------------------------------------
    def pow(self, a, b):
        return self.math('POWER', a, b)

    def exp(self, a):
        return self.math('EXPONENT', a)

    def max(self, a, b):
        return self.vmath('MAXIMUM', a, b) if _is_vec(a) else self.math('MAXIMUM', a, b)

    def min(self, a, b):
        return self.vmath('MINIMUM', a, b) if _is_vec(a) else self.math('MINIMUM', a, b)

    def abs(self, a):
        return self.vmath('ABSOLUTE', a) if _is_vec(a) else self.math('ABSOLUTE', a)

    def fract(self, a):
        return self.vmath('FRACTION', a) if _is_vec(a) else self.math('FRACT', a)

    def sqrt(self, a):
        return self.math('SQRT', a)

    def acos(self, a):
        return self.math('ARCCOSINE', a)

    def atan2(self, a, b):
        return self.math('ARCTAN2', a, b)

    def sin(self, a):
        return self.math('SINE', a)

    def cos(self, a):
        return self.math('COSINE', a)

    def clamp01(self, a):
        return self.math('ADD', a, 0.0, clamp=True)

    def dot(self, a, b):
        return self.vmath('DOT_PRODUCT', a, b)

    def length(self, a):
        return self.vmath('LENGTH', a)

    def normalize(self, a):
        return self.vmath('NORMALIZE', a)

    def smoothstep(self, e0, e1, x):
        """GLSL smoothstep (e0 > e1 gives the falling edge)."""
        if not isinstance(e0, _Sock) and not isinstance(e1, _Sock) and e0 > e1:
            return 1.0 - self.smoothstep(e1, e0, x)
        n = self.node('ShaderNodeMapRange', data_type='FLOAT', interpolation_type='SMOOTHSTEP', clamp=True)
        self.set_in(n.inputs[0], x)
        self.set_in(n.inputs[1], e0)
        self.set_in(n.inputs[2], e1)
        self.set_in(n.inputs[3], 0.0)
        self.set_in(n.inputs[4], 1.0)
        return S(self, n.outputs[0])

    def mix(self, a, b, f):
        """Linear blend a -> b by f (scalars or vectors)."""
        return a + (b - a) * f

    def combine(self, x, y, z):
        return self.vec(x, y, z)

    # inputs -----------------------------------------------------------------------------------
    def direction(self):
        """World shader: the view ray direction, normalized (Blender axes, Z up)."""
        n = self.node('ShaderNodeTexCoord')
        return self.normalize(V(self, n.outputs['Generated']))

    def object_coords(self):
        n = self.node('ShaderNodeTexCoord')
        return V(self, n.outputs['Object'])

    def ray_length(self):
        n = self.node('ShaderNodeLightPath')
        return S(self, n.outputs['Ray Length'])

    def facing(self, blend=0.5):
        n = self.node('ShaderNodeLayerWeight')
        self.set_in(n.inputs[0], blend)
        return S(self, n.outputs['Facing'])

    # textures ---------------------------------------------------------------------------------
    def noise(self, p, scale=1.0, detail=4.0, rough=0.5, lacunarity=2.0, distortion=0.0, color=False):
        n = self.node('ShaderNodeTexNoise')
        try:
            n.noise_dimensions = '3D'
        except (AttributeError, TypeError):
            pass
        try:
            n.normalize = True
        except (AttributeError, TypeError):
            pass
        self.set_in(n.inputs['Vector'], p)
        self.set_in(n.inputs['Scale'], scale)
        self.set_in(n.inputs['Detail'], detail)
        self.set_in(n.inputs['Roughness'], rough)
        if 'Lacunarity' in n.inputs:
            self.set_in(n.inputs['Lacunarity'], lacunarity)
        self.set_in(n.inputs['Distortion'], distortion)
        return V(self, n.outputs['Color']) if color else S(self, n.outputs['Fac'])

    def voronoi(self, p, scale=1.0, randomness=1.0):
        """-> (F1 distance, random colour) for star fields."""
        n = self.node('ShaderNodeTexVoronoi')
        try:
            n.voronoi_dimensions = '3D'
            n.feature = 'F1'
            n.distance = 'EUCLIDEAN'
        except (AttributeError, TypeError):
            pass
        self.set_in(n.inputs['Vector'], p)
        self.set_in(n.inputs['Scale'], scale)
        self.set_in(n.inputs['Randomness'], randomness)
        return S(self, n.outputs['Distance']), V(self, n.outputs['Color'])

    def ramp(self, x, stops, interp='LINEAR'):
        """Colour ramp over x: stops = [(pos, colour), ...] (colours '#rrggbb' or sRGB floats)."""
        n = self.node('ShaderNodeValToRGB')
        cr = n.color_ramp
        try:
            cr.interpolation = interp
        except TypeError:
            pass
        els = cr.elements
        while len(els) < len(stops):
            els.new(0.5)
        for e, (pos, col) in zip(els, stops):
            e.position = pos
            e.color = (*lin(col), 1.0)
        self.set_in(n.inputs[0], x)
        return V(self, n.outputs[0])

    # shaders ----------------------------------------------------------------------------------
    def emission(self, col, strength=1.0):
        n = self.node('ShaderNodeEmission')
        self.set_in(n.inputs[0], col)
        self.set_in(n.inputs[1], strength)
        return n.outputs[0]

    def principled(self, base, rough=0.5, metallic=0.0, spec=0.5, normal=None, coat=0.0, coat_rough=0.03):
        n = self.node('ShaderNodeBsdfPrincipled')
        self.set_in(n.inputs['Base Color'], base)
        self.set_in(n.inputs['Roughness'], rough)
        self.set_in(n.inputs['Metallic'], metallic)
        for name in ('Specular IOR Level', 'Specular'):
            if name in n.inputs:
                self.set_in(n.inputs[name], spec)
                break
        if coat and 'Coat Weight' in n.inputs:
            self.set_in(n.inputs['Coat Weight'], coat)
            self.set_in(n.inputs['Coat Roughness'], coat_rough)
        if normal is not None:
            self.link(normal, n.inputs['Normal'])
        return n.outputs[0]

    def transparent(self):
        return self.node('ShaderNodeBsdfTransparent').outputs[0]

    def mix_shader(self, a, b, f):
        n = self.node('ShaderNodeMixShader')
        self.set_in(n.inputs[0], f)
        self.link(a, n.inputs[1])
        self.link(b, n.inputs[2])
        return n.outputs[0]

    def add_shader(self, a, b):
        n = self.node('ShaderNodeAddShader')
        self.link(a, n.inputs[0])
        self.link(b, n.inputs[1])
        return n.outputs[0]

    def bump(self, height, strength=0.2, distance=1.0):
        n = self.node('ShaderNodeBump')
        self.set_in(n.inputs['Strength'], strength)
        self.set_in(n.inputs['Distance'], distance)
        self.set_in(n.inputs['Height'], height)
        return n.outputs['Normal']

    def world_output(self, col, strength=1.0):
        bg = self.node('ShaderNodeBackground')
        self.set_in(bg.inputs[0], col)
        self.set_in(bg.inputs[1], strength)
        out = self.node('ShaderNodeOutputWorld')
        self.link(bg.outputs[0], out.inputs[0])

    def material_output(self, shader):
        out = self.node('ShaderNodeOutputMaterial')
        self.link(shader, out.inputs[0])


def deg(x):
    return math.radians(x)
