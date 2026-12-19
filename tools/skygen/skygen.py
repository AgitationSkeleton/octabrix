"""
Octabrix sky generator: renders the cube-map skies in Blender (Cycles, GPU) from the presets in
presets.py. Everything is procedural (shader maths, noise, generated meshes); no images are used.

    blender -b --factory-startup --python tools/skygen/skygen.py -t 4 -- [options]

Options (after `--`):
    --only id1,id2     render only these presets (index.json keeps the others)
    --size N           face size in pixels (default 1024)
    --samples N        override the preset sample count
    --out DIR          output folder (default client/public/skies)
    --preview DIR      also write a small cross-layout preview PNG per sky there
    --list             print the preset ids and quit

Faces are written as <out>/<id>/{px,nx,py,ny,pz,nz}.jpg in three.js CubeTextureLoader order and
orientation (see FACES), and <out>/index.json gets the sky's metadata (lighting for the game).
Renders run one after another in this one process; nothing is rendered in parallel.
"""
import bpy
import json
import math
import os
import sys
import warnings
from mathutils import Matrix, Vector, noise as mnoise

warnings.filterwarnings('ignore', category=DeprecationWarning)  # use_nodes (still needed in 5.x)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import nodes  # noqa: E402
from nodes import Graph, lin  # noqa: E402
import presets as P  # noqa: E402

REPO = os.path.normpath(os.path.join(HERE, '..', '..'))

# --------------------------------------------------------------------------------------------
# Cube faces. three.js samples a loaded cube texture with x mirrored (WebGLBackground flips x for
# non-render-target cube textures), so with the GL face table the image named "px" is what you
# see looking toward -X, "nx" toward +X; every face is upright and unmirrored as seen from inside.
# Directions here are three.js axes (Y up); b() converts them to Blender axes (Z up):
# (x, y, z) three.js -> (x, -z, y) Blender.
# Checked with the 'debug' preset and tools/skygen/facecheck (docs/research/skies.md).
FACES = [
    ('px', (-1, 0, 0), (0, 1, 0)),
    ('nx', (1, 0, 0), (0, 1, 0)),
    ('py', (0, 1, 0), (0, 0, -1)),
    ('ny', (0, -1, 0), (0, 0, 1)),
    ('pz', (0, 0, 1), (0, 1, 0)),
    ('nz', (0, 0, -1), (0, 1, 0)),
]


def b(v):
    """three.js axes -> Blender axes."""
    return Vector((v[0], -v[2], v[1]))


def sun_vec(el, az):
    """Game convention (environments.ts): azimuth 0 = +X, 90 = +Z; -> Blender direction."""
    e, a = math.radians(el), math.radians(az)
    return b((math.cos(e) * math.cos(a), math.sin(e), math.cos(e) * math.sin(a))).normalized()


# --------------------------------------------------------------------------------------------
# scene setup

def args():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {'only': None, 'size': 1024, 'samples': None, 'out': os.path.join(REPO, 'client', 'public', 'skies'), 'preview': None, 'list': False}
    i = 0
    while i < len(a):
        k = a[i]
        if k == '--only':
            o['only'] = a[i + 1].split(','); i += 1
        elif k == '--size':
            o['size'] = int(a[i + 1]); i += 1
        elif k == '--samples':
            o['samples'] = int(a[i + 1]); i += 1
        elif k == '--out':
            o['out'] = a[i + 1]; i += 1
        elif k == '--preview':
            o['preview'] = a[i + 1]; i += 1
        elif k == '--list':
            o['list'] = True
        i += 1
    return o


def enable_gpu():
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for t in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = t
            prefs.refresh_devices()
        except TypeError:
            continue
        devs = [d for d in prefs.devices if d.type == t]
        if devs:
            for d in prefs.devices:
                d.use = d.type == t
            return t
    return None


def setup_scene(p, size, samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    try:
        sc.render.engine = 'CYCLES'
    except TypeError as e:
        raise SystemExit(f'Cycles is not available: {e}')
    dev = enable_gpu()
    sc.cycles.device = 'GPU' if dev else 'CPU'
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.02
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 2
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.transparent_max_bounces = 8
    sc.cycles.sample_clamp_indirect = 4.0
    sc.cycles.use_denoising = bool(p.get('denoise', False))
    if sc.cycles.use_denoising:
        # (the enum can under-report before rendering; try the identifiers in order)
        for dn in ('OPENIMAGEDENOISE', 'OPTIX'):
            try:
                sc.cycles.denoiser = dn
                break
            except TypeError:
                continue
        try:
            sc.cycles.denoising_use_gpu = True
        except AttributeError:
            pass
    r = sc.render
    r.resolution_x = r.resolution_y = size
    r.resolution_percentage = 100
    r.film_transparent = False
    r.dither_intensity = 1.0
    r.image_settings.file_format = 'JPEG'
    r.image_settings.quality = p.get('quality', 88)
    try:
        r.image_settings.color_mode = 'RGB'
    except TypeError:
        pass
    vs = sc.view_settings
    for vt in ('Standard', 'sRGB'):
        try:
            vs.view_transform = vt
            break
        except TypeError:
            continue
    try:
        vs.look = 'None'
    except TypeError:
        pass
    vs.exposure = 0.0
    vs.gamma = 1.0
    cam_data = bpy.data.cameras.new('cubecam')
    cam_data.type = 'PERSP'
    cam_data.sensor_fit = 'HORIZONTAL'
    cam_data.angle = math.pi / 2
    cam_data.clip_start = 0.05
    cam_data.clip_end = 1.0e6
    cam = bpy.data.objects.new('cubecam', cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam
    return sc, cam


def aim(cam, look3, up3):
    f = b(look3).normalized()
    u = b(up3).normalized()
    rgt = f.cross(u).normalized()
    m = Matrix((rgt, u, -f)).transposed()  # columns: camera X = right, Y = up, Z = back
    cam.matrix_world = m.to_4x4()


# --------------------------------------------------------------------------------------------
# meshes

def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def new_material(name, build):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except AttributeError:
        pass
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    g = Graph(nt)
    g.material_output(build(g))
    return m


def mesh_obj(name, verts, faces, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    o = bpy.data.objects.new(name, me)
    if mat:
        me.materials.append(mat)
    return link(o)


def uv_sphere(name, radius, seg=32, rings=16, mat=None):
    verts, faces = [], []
    for j in range(1, rings):
        th = math.pi * j / rings
        for i in range(seg):
            ph = 2 * math.pi * i / seg
            verts.append((radius * math.sin(th) * math.cos(ph), radius * math.sin(th) * math.sin(ph), radius * math.cos(th)))
    top = len(verts); verts.append((0, 0, radius))
    bot = len(verts); verts.append((0, 0, -radius))
    for i in range(seg):
        faces.append((top, i, (i + 1) % seg))
    for j in range(rings - 2):
        for i in range(seg):
            a = j * seg + i; b_ = j * seg + (i + 1) % seg
            faces.append((a, a + seg, b_ + seg, b_))
    base = (rings - 2) * seg
    for i in range(seg):
        faces.append((base + (i + 1) % seg, base + i, bot))
    return mesh_obj(name, verts, faces, mat)


def annulus(name, r0, r1, seg=128, rings=4, mat=None):
    verts, faces = [], []
    for j in range(rings + 1):
        r = r0 + (r1 - r0) * j / rings
        for i in range(seg):
            a = 2 * math.pi * i / seg
            verts.append((r * math.cos(a), r * math.sin(a), 0))
    for j in range(rings):
        for i in range(seg):
            a = j * seg + i; b_ = j * seg + (i + 1) % seg
            faces.append((a, b_, b_ + seg, a + seg))
    return mesh_obj(name, verts, faces, mat, smooth=False)


def wireframe(obj, thickness, mat_index=0):
    m = obj.modifiers.new('wire', 'WIREFRAME')
    m.thickness = thickness
    m.use_replace = True
    m.use_even_offset = True
    m.use_relative_offset = False
    m.material_offset = mat_index
    return m


def ring_rotation(v, open_deg, roll_deg):
    """Orientation for a ring (and its planet's pole) seen from the camera along v: open_deg = how
    far the ring opens toward the viewer (0 = edge-on), roll_deg = turn about the line of sight."""
    z = Vector((0, 0, 1))
    perp = (z - v * z.dot(v)).normalized()
    o = math.radians(open_deg)
    n = perp * math.cos(o) - v * math.sin(o)
    n.rotate(Matrix.Rotation(math.radians(roll_deg), 3, v))
    return n.to_track_quat('Z', 'Y').to_euler()


# --------------------------------------------------------------------------------------------
# world shader pieces (all colours '#rrggbb' sRGB)

def sky_gradient(g, d, w):
    h = d.z
    hp = g.max(h, 0.0)
    col = g.ramp(g.pow(hp, w.get('gamma', 0.6)), w['gradient'], w.get('interp', 'LINEAR'))
    horizon = w['gradient'][0][1]
    below = w.get('below', horizon)
    k = g.clamp01(-h * w.get('belowSharp', 6.0))
    col = g.mix(col, g.rgb(below), k)
    return col


def add_haze(g, col, d, sd, w):
    hz = w.get('haze')
    if not hz:
        return col
    h = g.abs(d.z)
    flat = g.normalize(g.combine(d.x, d.y, 0.0) + (1e-5, 0, 0))
    sflat = Vector((sd.x, sd.y, 0)).normalized() if abs(sd.z) < 0.999 else Vector((1, 0, 0))
    side = 1.0 - hz.get('side', 0.45) + hz.get('side', 0.45) * g.max(g.dot(flat, tuple(sflat)), 0.0)
    band = g.exp(h * -hz.get('falloff', 9.0)) * hz.get('amount', 0.5) * side
    return g.mix(col, g.rgb(hz['color']), g.clamp01(band))


def add_clouds(g, col, d, sd, c, horizon):
    """Cloud deck on a plane above the camera, shaded toward the sun."""
    h = d.z
    hb = h + c.get('bias', 0.1)
    sx, sy = c.get('stretch', (1.0, 1.0))
    seed = c.get('seed', 0.0)
    rot = math.radians(c.get('rot', 0.0))
    ux = d.x * math.cos(rot) - d.y * math.sin(rot)
    uy = d.x * math.sin(rot) + d.y * math.cos(rot)
    q = g.combine(ux / hb * sx, uy / hb * sy, seed)
    scale = c.get('scale', 1.5)
    det = c.get('detail', 8.0)
    rough = c.get('rough', 0.55)
    dist = c.get('distortion', 0.0)
    n = g.noise(q, scale, det, rough, distortion=dist)
    thr = c.get('threshold', 0.5)
    soft = c.get('soft', 0.12)
    mask = g.smoothstep(thr, thr + soft, n)
    sxy = Vector((sd.x, sd.y)).normalized() if abs(sd.z) < 0.999 else Vector((1, 0))
    off = c.get('lightOffset', 0.08)
    q2 = q - (sxy.x * off * sx, sxy.y * off * sy, 0.0)
    n2 = g.noise(q2, scale, det, rough, distortion=dist)
    core = g.smoothstep(thr, thr + c.get('coreDepth', 0.3), n)
    light = g.clamp01((n - n2) * c.get('edgeGain', 6.0) + 0.55 - core * c.get('coreDark', 0.35))
    cc = g.mix(g.rgb(c['shade']), g.rgb(c['lit']), light)
    s = g.max(g.dot(d, tuple(sd)), 0.0)
    if c.get('silver', 0):
        cc = cc + g.rgb(c.get('silverColor', '#fff4d8')) * (g.pow(s, 12.0) * c['silver'] * (1.0 - core))
    # toward the horizon clouds thin and take the horizon's colour
    cc = g.mix(cc, g.rgb(c.get('far', horizon)), g.clamp01(g.exp(h * -c.get('farFalloff', 7.0))))
    fade = g.smoothstep(c.get('fadeLo', 0.0), c.get('fadeHi', 0.12), h)
    return g.mix(col, cc, mask * fade * c.get('opacity', 1.0))


def add_flat_clouds(g, col, d, c):
    """Stylised flat clouds (catalogue look): hard-edged shapes in one or two flat colours."""
    h = d.z
    hb = h + c.get('bias', 0.15)
    sx, sy = c.get('stretch', (0.6, 1.8))
    q = g.combine(d.x / hb * sx, d.y / hb * sy, c.get('seed', 0.0))
    n = g.noise(q, c.get('scale', 0.8), c.get('detail', 2.0), c.get('rough', 0.45))
    thr = c.get('threshold', 0.6)
    edge = c.get('edge', 0.015)
    mask = g.smoothstep(thr, thr + edge, n)
    cc = g.rgb(c['color'])
    if c.get('shade'):
        inner = g.smoothstep(thr + c.get('shadeDepth', 0.06), thr + c.get('shadeDepth', 0.06) + edge, n)
        cc = g.mix(g.rgb(c['shade']), cc, inner)
    fade = g.smoothstep(c.get('fadeLo', 0.02), c.get('fadeHi', 0.1), h)
    return g.mix(col, cc, mask * fade * c.get('opacity', 1.0))


def add_stars(g, col, d, st):
    total = 0.0
    for layer in st.get('layers', [(220, 0.035, 0.16, 0.8), (90, 0.12, 0.09, 1.6)]):
        scale, density, radius, bright = layer
        f1, rnd = g.voronoi(d, scale)
        on = g.smoothstep(1.0 - density, 1.0 - density + 0.002, rnd.x)
        core = g.smoothstep(radius, 0.0, f1)
        star = on * core * (rnd.y * 0.7 + 0.3) * bright
        total = star if total == 0.0 else total + star
    tint = g.mix(g.rgb(st.get('cool', '#cfe0ff')), g.rgb(st.get('warm', '#fff0d8')), g.smoothstep(0.3, 0.7, g.voronoi(d, 90)[1].z))
    vis = g.smoothstep(st.get('lo', -0.02), st.get('hi', 0.2), d.z) * st.get('amount', 1.0)
    return col + tint * (total * vis)


def add_nebula(g, col, d, nb):
    n = g.noise(d, nb.get('scale', 1.6), 6.0, 0.6, distortion=nb.get('distortion', 0.6))
    n2 = g.noise(d + (7.1, 3.3, 1.9), nb.get('scale', 1.6) * 2.0, 5.0, 0.55)
    a = g.smoothstep(nb.get('lo', 0.45), nb.get('hi', 0.75), n) * nb.get('amount', 0.3)
    cc = g.mix(g.rgb(nb['a']), g.rgb(nb['b']), n2)
    return col + cc * a


def add_disc(g, col, d, dirv, radius_deg, color, strength=3.0, glow=(0, 0, 0), glow_color=None, texture=None):
    """Sun or moon: disc + layered glow. glow = (tight, mid, wide) amounts."""
    s = g.max(g.dot(d, tuple(dirv)), 0.0)
    r = math.radians(radius_deg)
    eps = max(math.sin(r) * math.radians(0.12), 1e-6)
    disc = g.smoothstep(math.cos(r) - eps, math.cos(r) + eps, s)
    gc = g.rgb(glow_color or color)
    tight, mid, wide = glow
    if tight or mid or wide:
        gl = g.pow(s, 900.0) * tight + g.pow(s, 60.0) * mid + g.pow(s, 6.0) * wide
        col = col + gc * gl
    if texture:
        # moon: grey maria from noise, limb darkening
        x = g.clamp01((1.0 - s) / (1.0 - math.cos(r)))
        limb = g.pow(g.max(1.0 - x, 0.0), 0.25)
        m = g.noise(d, texture.get('scale', 60.0), 5.0, 0.55)
        surf = g.mix(g.rgb(texture['dark']), g.rgb(texture['light']), g.smoothstep(0.42, 0.6, m)) * limb
        col = g.mix(col, surf * strength, disc)
    else:
        col = g.mix(col, g.rgb(color) * strength, disc)
    return col


def add_horizon_glow(g, col, d, hg):
    h = d.z
    up = g.exp(g.max(h, 0.0) * -hg.get('falloff', 14.0))
    down = g.exp(g.max(-h, 0.0) * -hg.get('falloffBelow', 40.0))
    return col + g.rgb(hg['color']) * (g.min(up, down) * hg.get('amount', 0.6))


def add_halo(g, col, d, dirv, radius_deg, hl):
    """Glow ring around a planet object (drawn in the sky just outside its disc)."""
    ang = g.acos(g.clamp01(g.dot(d, tuple(dirv))))
    r = math.radians(radius_deg)
    out = g.max(ang - r, 0.0)
    gl = g.exp(out * -(hl.get('falloff', 25.0) / max(r, 0.02))) * hl.get('amount', 0.6)
    return col + g.rgb(hl['color']) * gl


def build_world(p):
    w = p['world']
    world = bpy.data.worlds.new(p['id'])
    try:
        world.use_nodes = True
    except AttributeError:
        pass
    nt = world.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    g = Graph(nt)
    d = g.direction()
    sd = sun_vec(*p['meta']['sun'])
    if p.get('debug'):
        # direction-coded test sky: three.js +X red, +Y green, +Z blue (see FACES)
        dd = g.combine(d.x, d.z, -d.y)
        col = g.max(dd, (0, 0, 0)) * 0.8 + 0.1
        g.world_output(col)
        bpy.context.scene.world = world
        return
    horizon = w['gradient'][0][1]
    col = sky_gradient(g, d, w)
    if w.get('nebula'):
        col = add_nebula(g, col, d, w['nebula'])
    if w.get('stars'):
        col = add_stars(g, col, d, w['stars'])
    col = add_haze(g, col, d, sd, w)
    for hg in w.get('horizonGlow', []):
        col = add_horizon_glow(g, col, d, hg)
    sun = w.get('sun')
    if sun:
        col = add_disc(g, col, d, sd, sun.get('size', 1.5), sun['color'], sun.get('strength', 3.0), sun.get('glow', (0.6, 0.3, 0.1)), sun.get('glowColor'))
    for c in w.get('clouds', []):
        col = add_clouds(g, col, d, sd, c, horizon)
    for c in w.get('flatClouds', []):
        col = add_flat_clouds(g, col, d, c)
    for m in w.get('moons', []):
        col = add_disc(g, col, d, sun_vec(m['el'], m['az']), m['size'], m.get('color', '#ffffff'), m.get('strength', 1.0), m.get('glow', (0.2, 0.1, 0.02)), m.get('glowColor'), m.get('texture'))
    for pl in p.get('planets', []):
        if pl.get('halo'):
            col = add_halo(g, col, d, sun_vec(pl['el'], pl['az']), pl['size'], pl['halo'])
    if sun and sun.get('front'):
        # sun drawn after the clouds as well (a sun that burns through)
        col = add_disc(g, col, d, sd, sun.get('size', 1.5), sun['color'], sun.get('strength', 3.0), (0, 0, 0))
    g.world_output(col, w.get('strength', 1.0))
    bpy.context.scene.world = world


# --------------------------------------------------------------------------------------------
# objects

H = 40.0  # camera height above the ground plane (metres); presets may set 'height'


def haze_mix(g, shader, haze_col, fog_dist, start=0.0):
    L = g.ray_length()
    f = g.clamp01(1.0 - g.exp(g.max(L - start, 0.0) * (-1.0 / fog_dist)))
    return g.mix_shader(shader, g.emission(haze_col), f)


def add_ground(p):
    gd = p.get('ground')
    if not gd:
        return
    horizon = gd.get('haze', p['world']['gradient'][0][1])
    kind = gd.get('kind', 'plane')

    def build(g):
        P_ = g.object_coords()
        if kind == 'grid':
            return grid_shader(g, P_, gd, horizon)
        base = g.rgb(gd['color'])
        if gd.get('checker'):
            c2, size = gd['checker']
            cx = g.math('FLOORED_MODULO', g.math('FLOOR', P_.x / size) + g.math('FLOOR', P_.y / size), 2.0)
            base = g.mix(base, g.rgb(c2), cx)
        if gd.get('mottle'):
            m = g.noise(P_, gd.get('mottleScale', 0.02), 6.0, 0.6)
            base = base * (1.0 + (m - 0.5) * gd['mottle'])
        normal = None
        if kind == 'water':
            wv = g.noise(g.combine(P_.x * 0.6, P_.y * 2.0, 0.0), gd.get('waveScale', 0.25), 4.0, 0.5)
            normal = g.bump(wv, gd.get('waves', 0.25), 1.0)
        sh = g.principled(base, gd.get('rough', 0.2), 0.0, gd.get('spec', 0.5), normal, gd.get('coat', 0.0))
        return haze_mix(g, sh, horizon, gd.get('fog', 3000.0), gd.get('fogStart', 0.0))

    mat = new_material('ground', build)
    R = gd.get('size', 30000.0)
    o = mesh_obj('ground', [(-R, -R, -H), (R, -R, -H), (R, R, -H), (-R, R, -H)], [(0, 1, 2, 3)], mat, smooth=False)
    o.rotation_euler = (0, 0, math.radians(gd.get('rot', 0.0)))
    return o


def grid_shader(g, P_, gd, horizon):
    L = g.ray_length()
    cell = gd.get('cell', 10.0)
    w0 = gd.get('width', 0.12)
    kpix = gd.get('pixel', 0.0022)  # widen with distance: about a pixel and a half
    w = L * kpix + w0
    gx = g.abs(g.fract(P_.x / cell) - 0.5) * cell  # lines at (k + 1/2) cells: the camera stands mid-cell
    gy = g.abs(g.fract(P_.y / cell) - 0.5) * cell
    gmin = g.min(gx, gy)
    energy = g.min(1.0, (w0 + 0.05) / w)
    line = g.smoothstep(w, w * 0.3, gmin) * energy
    # glow from each line family separately (a glow of min(gx, gy) creases along the diagonals)
    gw = w * gd.get('glowWidth', 5.0)
    glow = g.min(g.exp(gx / gw * -1.0) + g.exp(gy / gw * -1.0), 1.4) * gd.get('glow', 0.35) * energy
    col = g.rgb(gd['color']) + g.rgb(gd['line']) * (line * gd.get('lineStrength', 1.8) + glow)
    f = g.clamp01(1.0 - g.exp(L * (-1.0 / gd.get('fog', 2500.0))))
    col = g.mix(col, g.rgb(gd.get('haze', horizon)), f)
    return g.emission(col)


def add_mountains(p):
    mt = p.get('mountains')
    if not mt:
        return
    horizon = mt.get('haze', p['world']['gradient'][0][1])
    NA, NR = mt.get('res', (720, 40))
    R0, R1 = mt.get('radius', (2500.0, 7000.0))
    peak = mt.get('height', 500.0)
    freq = mt.get('freq', 1.0 / 1800.0)
    seed = Vector(mt.get('seed', (11.3, 4.7, 0.0)))
    gaps = mt.get('gaps', 0.35)
    style = mt.get('style', 'ridged')
    verts, faces = [], []
    heights = []
    for j in range(NR):
        t = j / (NR - 1)
        r = R0 + (R1 - R0) * t
        env = math.sin(math.pi * t) ** mt.get('envPow', 1.2)
        for i in range(NA):
            a = 2 * math.pi * i / NA
            x, y = r * math.cos(a), r * math.sin(a)
            pos = Vector((x * freq, y * freq, 0)) + seed
            if style == 'mesa':
                n = mnoise.fractal(pos, 0.8, 2.0, 5)
                n = max(0.0, n + 0.3)
                n = min(n, mt.get('cap', 0.55)) * 1.6
            else:
                n = mnoise.ridged_multi_fractal(pos, 0.9, 2.1, 6, 1.0, 2.0)
            m = mnoise.noise(Vector((math.cos(a) * 1.7, math.sin(a) * 1.7, seed.x)))
            mask = min(1.0, max(0.0, (m + gaps) * 2.0))
            hgt = max(0.0, n) * env * mask
            heights.append(hgt)
            verts.append([x, y, hgt])
    top = max(heights) or 1.0
    for v in verts:
        v[2] = v[2] / top * peak - H - 2.0
    for j in range(NR - 1):
        for i in range(NA):
            a = j * NA + i; b_ = j * NA + (i + 1) % NA
            faces.append((a, b_, b_ + NA, a + NA))

    def build(g):
        P_ = g.object_coords()
        hz = (P_.z + H) / peak
        rock = g.rgb(mt['color'])
        if mt.get('color2'):
            n = g.noise(P_, 0.004, 6.0, 0.6)
            rock = g.mix(rock, g.rgb(mt['color2']), g.smoothstep(0.35, 0.7, n))
        if mt.get('snow'):
            sn = g.smoothstep(mt['snow'], mt['snow'] + 0.08, hz + (g.noise(P_, 0.01, 4.0, 0.6) - 0.5) * 0.25)
            rock = g.mix(rock, g.rgb(mt.get('snowColor', '#f4f6fa')), sn)
        if mt.get('emissive'):
            sh = g.emission(rock)
        else:
            sh = g.principled(rock, mt.get('rough', 0.8), 0.0, 0.3)
        if mt.get('wire'):
            return sh
        return haze_mix(g, sh, mt.get('haze', horizon), mt.get('fog', 5000.0), mt.get('fogStart', 0.0))

    mat = new_material('mountains', build)
    o = mesh_obj('mountains', [tuple(v) for v in verts], faces, mat)
    if mt.get('wire'):
        wi = mt['wire']
        o2 = mesh_obj('mountains-wire', [tuple(v) for v in verts], faces)
        # coarser copy for the neon edges
        dec = o2.modifiers.new('dec', 'DECIMATE')
        dec.decimate_type = 'UNSUBDIV'
        dec.iterations = wi.get('unsubdiv', 2)
        wm = new_material('mwire', lambda g: g.emission(g.rgb(wi['color']), wi.get('strength', 1.6)))
        o2.data.materials.append(wm)
        wireframe(o2, wi.get('thickness', 6.0))
        o2.location.z += 1.0
    return o


def orient(pl, loc):
    """Planet / ring rotation: from 'open' + 'roll' (ring_rotation) or a plain Euler 'tilt'."""
    if 'open' in pl:
        return ring_rotation(loc.normalized(), pl['open'], pl.get('roll', 0.0))
    return tuple(math.radians(t) for t in pl.get('tilt', (20, 0, 0)))


def add_planets(p):
    for k, pl in enumerate(p.get('planets', [])):
        dist = pl.get('dist', 50000.0)
        R = dist * math.sin(math.radians(pl['size']))
        loc = sun_vec(pl['el'], pl['az']) * dist
        kind = pl.get('kind', 'wire')
        if kind == 'wire':
            wire_col = pl['color']
            mw = new_material(f'pw{k}', lambda g: g.emission(g.rgb(wire_col), pl.get('strength', 1.6)))
            o = uv_sphere(f'planet{k}', R, pl.get('seg', 24), pl.get('rings', 12), mw)
            o.data.polygons.foreach_set('use_smooth', [False] * len(o.data.polygons))
            wireframe(o, R * pl.get('thickness', 0.012))
            o.location = loc
            o.rotation_euler = orient(pl, loc)
            inner_col = pl.get('inner', '#000000')
            rim_col = pl.get('rim', wire_col)

            def inner(g, inner_col=inner_col, rim_col=rim_col, pl=pl):
                fc = g.facing(0.5)
                col = g.rgb(inner_col) + g.rgb(rim_col) * (g.pow(fc, 3.0) * pl.get('rimAmount', 0.6))
                return g.mix_shader(g.transparent(), g.emission(col), pl.get('opacity', 0.82))
            mi = new_material(f'pi{k}', inner)
            o2 = uv_sphere(f'planet{k}-in', R * 0.985, 48, 24, mi)
            o2.location = loc
        else:
            # solid banded planet lit by the sun lamp
            def solid(g, pl=pl):
                P_ = g.object_coords()
                n = g.noise(g.combine(P_.x / R * 0.4, P_.y / R * 0.4, P_.z / R * 6.0), 1.0, 6.0, 0.55, distortion=pl.get('swirl', 0.8))
                col = g.ramp(n, pl['bands'])
                sh = g.principled(col, 0.9, 0.0, 0.1)
                if pl.get('glowRim'):
                    fc = g.facing(0.4)
                    sh = g.add_shader(sh, g.emission(g.rgb(pl['glowRim']), g.pow(fc, 4.0) * 0.8))
                return sh
            ms = new_material(f'ps{k}', solid)
            o = uv_sphere(f'planet{k}', R, 96, 48, ms)
            o.location = loc
            o.rotation_euler = orient(pl, loc)
        ring = pl.get('ring')
        if ring:
            r0, r1 = ring['radius']
            if ring.get('wire'):
                mr = new_material(f'rw{k}', lambda g, ring=ring: g.emission(g.rgb(ring['color']), ring.get('strength', 1.4)))
                ro = annulus(f'ring{k}', R * r0, R * r1, ring.get('seg', 96), ring.get('rings', 5), mr)
                wireframe(ro, R * ring.get('thickness', 0.01))
            else:
                def ringmat(g, ring=ring, r0=r0, r1=r1):
                    P_ = g.object_coords()
                    rr = (g.length(P_) / R - r0) / (r1 - r0)
                    bands = g.noise(g.combine(rr * 30.0, 0.0, 0.0), 1.0, 4.0, 0.6)
                    col = g.ramp(rr, ring['bands'])
                    a = g.smoothstep(0.0, 0.03, rr) * g.smoothstep(1.0, 0.97, rr) * g.smoothstep(0.25, 0.6, bands) * ring.get('opacity', 0.9)
                    return g.mix_shader(g.transparent(), g.principled(col, 0.8, 0.0, 0.1), a)
                ro = annulus(f'ring{k}', R * r0, R * r1, 256, 8, new_material(f'rs{k}', ringmat))
            ro.location = loc
            ro.rotation_euler = orient(pl, loc)


def add_lights(p):
    for i, l in enumerate(p.get('lights', [])):
        ld = bpy.data.lights.new(f'sun{i}', 'SUN')
        ld.energy = l.get('strength', 3.0)
        ld.color = lin(l.get('color', '#ffffff'))
        ld.angle = math.radians(l.get('angle', 1.0))
        o = link(bpy.data.objects.new(f'sun{i}', ld))
        o.visible_glossy = False
        v = sun_vec(*l['dir']) if 'dir' in l else sun_vec(*p['meta']['sun'])
        o.rotation_euler = v.to_track_quat('Z', 'Y').to_euler()


def add_debug_markers():
    labels = [('+X', (1, 0, 0), '#ff3030'), ('-X', (-1, 0, 0), '#ff9090'), ('+Y', (0, 1, 0), '#30ff30'),
              ('-Y', (0, -1, 0), '#90ff90'), ('+Z', (0, 0, 1), '#3060ff'), ('-Z', (0, 0, -1), '#90a0ff')]
    for txt, d3, col in labels:
        cu = bpy.data.curves.new(txt, 'FONT')
        cu.body = txt
        cu.size = 3.0
        cu.align_x = 'CENTER'
        cu.align_y = 'CENTER'
        o = link(bpy.data.objects.new(txt, cu))
        o.data.materials.append(new_material(txt, lambda g, col=col: g.emission(g.rgb(col), 1.0)))
        pos = b(d3) * 10.0
        o.location = pos
        # face the origin; text up = three.js +Y (or -Z for the top/bottom labels)
        fwd = -pos.normalized()
        up = b((0, 1, 0)) if abs(d3[1]) == 0 else b((0, 0, -1))
        z = fwd
        x = up.cross(z).normalized()
        y = z.cross(x)
        o.matrix_world = Matrix.Translation(pos) @ Matrix((x, y, z)).transposed().to_4x4()
        # small arrow toward the face's right (three.js): a bar to the right of the text
        bar = mesh_obj(txt + 'bar', [(2.5, -0.3, 0), (4.5, -0.3, 0), (4.5, 0.3, 0), (2.5, 0.3, 0)], [(0, 1, 2, 3)], o.data.materials[0], smooth=False)
        bar.parent = o


# --------------------------------------------------------------------------------------------
# render + measure

def render_faces(sc, cam, outdir):
    os.makedirs(outdir, exist_ok=True)
    for name, look, up in FACES:
        aim(cam, look, up)
        sc.render.filepath = os.path.join(outdir, name + '.jpg')
        bpy.ops.render.render(write_still=True)


def load_px(path):
    import numpy as np
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1, :, :3]  # top row first; sRGB values as stored


def measure(outdir):
    import numpy as np
    side = [load_px(os.path.join(outdir, f + '.jpg')) for f in ('px', 'nx', 'pz', 'nz')]
    n = side[0].shape[0]
    band = np.concatenate([s[int(n * 0.46):int(n * 0.5)] for s in side], axis=1)
    horizon = band.reshape(-1, 3).mean(axis=0)
    top = load_px(os.path.join(outdir, 'py.jpg'))
    c = top.shape[0] // 2
    zenith = top[c - n // 16:c + n // 16, c - n // 16:c + n // 16].reshape(-1, 3).mean(axis=0)
    return horizon, zenith


def write_preview(outdir, path, cell=256):
    """Cross layout: top row py, middle nx pz px nz (as seen turning right from -X... see docs), bottom ny."""
    import numpy as np
    faces = {f: load_px(os.path.join(outdir, f + '.jpg')) for f, _, _ in FACES}
    n = faces['px'].shape[0]
    ix = (np.arange(cell) * n / cell).astype(int)
    sm = {k: v[ix][:, ix] for k, v in faces.items()}
    canvas = np.zeros((cell * 3, cell * 4, 3), dtype=np.float32) + 0.15
    # looking along -Z (nz) and turning right: -Z -> +X (nx) -> +Z (pz) -> -X (px)
    layout = {'py': (0, 1), 'nx': (1, 2), 'nz': (1, 1), 'px': (1, 0), 'pz': (1, 3), 'ny': (2, 1)}
    for k, (r, c) in layout.items():
        canvas[r * cell:(r + 1) * cell, c * cell:(c + 1) * cell] = sm[k]
    img = bpy.data.images.new('preview', cell * 4, cell * 3, alpha=False)
    rgba = np.ones((cell * 3, cell * 4, 4), dtype=np.float32)
    rgba[:, :, :3] = canvas
    img.pixels.foreach_set(rgba[::-1].ravel())
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


def hexc(c):
    return '#%02x%02x%02x' % tuple(max(0, min(255, round(float(x) * 255))) for x in c)


def entry(p, horizon, zenith, size):
    m = p['meta']
    e = {
        'id': p['id'],
        'name': p['name'],
        'family': p['family'],
        'size': size,
        'sun': {'elevation': m['sun'][0], 'azimuth': m['sun'][1]},
        'sunColor': m['sunColor'],
        'skyAmbient': m['skyAmbient'],
        'groundAmbient': m['groundAmbient'],
        'shadowColor': m['shadowColor'],
        'shadows': m.get('shadows', True),
        'night': m.get('night', False),
        'horizon': m.get('horizon') or hexc(horizon),
        'zenith': hexc(zenith),
    }
    return e


def main():
    o = args()
    presets = [p for p in P.SKIES if not p.get('debug') or (o['only'] and p['id'] in o['only'])]
    if o['list']:
        for p in P.SKIES:
            print(p['id'], '-', p['name'], f"({p['family']})")
        return
    if o['only']:
        presets = [p for p in P.SKIES if p['id'] in o['only']]
    os.makedirs(o['out'], exist_ok=True)
    idx_path = os.path.join(o['out'], 'index.json')
    index = {'skies': []}
    if os.path.exists(idx_path):
        with open(idx_path, encoding='utf-8') as f:
            index = json.load(f)
    entries = {e['id']: e for e in index.get('skies', [])}
    global H
    for p in presets:
        print(f"[skygen] {p['id']}: {p['name']}", flush=True)
        H = p.get('height', 40.0)
        sc, cam = setup_scene(p, o['size'], o['samples'] or p.get('samples', 32))
        build_world(p)
        if p.get('debug'):
            add_debug_markers()
        add_ground(p)
        add_mountains(p)
        add_planets(p)
        add_lights(p)
        outdir = os.path.join(o['out'], p['id'])
        render_faces(sc, cam, outdir)
        horizon, zenith = measure(outdir)
        if not p.get('debug'):
            entries[p['id']] = entry(p, horizon, zenith, o['size'])
        if o['preview']:
            os.makedirs(o['preview'], exist_ok=True)
            write_preview(outdir, os.path.join(o['preview'], p['id'] + '.png'))
    order = [p['id'] for p in P.SKIES if not p.get('debug')]
    out = {
        'about': 'Octabrix cube-map skies, rendered procedurally in Blender by tools/skygen (Bryce-style, not made with Bryce). Faces: px nx py ny pz nz (three.js CubeTextureLoader order).',
        'skies': [entries[i] for i in order if i in entries],
    }
    if not o['only'] or not all(P_ID.get('debug') for P_ID in presets):
        with open(idx_path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(out, f, indent=2)
            f.write('\n')
    print('[skygen] done', flush=True)


main()
