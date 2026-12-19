"""Minimal, self-written readers for tracker modules (.it, .s3m, .xm, .mod).

Only the structure needed for *aggregate* statistics is decoded: header fields,
order list, pattern cells, sample/instrument header fields. Sample PCM data is
never decoded or copied.

All readers return a `Module` with a normalised cell representation:
    note : int 0..119 (IT numbering, C-5 = 60) | NOTE_OFF | NOTE_CUT | NOTE_FADE | None
    ins  : int (1-based) | None
    vol  : int 0..64 (set-volume) | None
    vfx  : (name, value) for non-volume volume-column effects | None
    fx   : (name, param) normalised effect | None
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

NOTE_OFF = -1
NOTE_CUT = -2
NOTE_FADE = -3


@dataclass
class Cell:
    note: int | None = None
    ins: int | None = None
    vol: int | None = None
    vfx: tuple | None = None
    fx: tuple | None = None


@dataclass
class Sample:
    name: str = ""
    length: int = 0          # in sample frames
    rate: int = 8363         # playback rate at the format's reference note
    bits: int = 8
    stereo: bool = False
    loop: bool = False
    pingpong: bool = False
    sustain_loop: bool = False
    volume: int = 64
    gvol: int = 64
    pan: int | None = None   # 0..64, None = not set
    vibrato_depth: int = 0
    vibrato_speed: int = 0
    vibrato_sweep: int = 0
    vibrato_type: int = 0
    loop_start: int = 0
    loop_end: int = 0
    compressed: bool = False
    ptr: int = 0             # file offset of PCM data (for in-memory feature extraction only)
    signed: bool = True


@dataclass
class Instrument:
    name: str = ""
    nna: int = 0             # IT new-note action
    fadeout: int = 0
    vol_env: bool = False
    vol_env_points: int = 0
    vol_env_sustain: bool = False
    pan_env: bool = False
    pitch_env: bool = False
    samples_used: tuple = ()
    vol_env_nodes: tuple = ()     # ((tick, 0..64), ...)
    filter_cutoff: int | None = None
    filter_resonance: int | None = None
    default_pan: int | None = None
    global_volume: int = 128


@dataclass
class Module:
    fmt: str
    title: str = ""
    tracker: str = ""
    num_channels: int = 0
    speed: int = 6
    tempo: int = 125
    global_volume: int = 128   # normalised 0..128
    mix_volume: int = 48
    rows_per_beat: int = 4
    rows_per_measure: int = 16
    linear_slides: bool = True
    stereo: bool = True
    channel_pan: list = field(default_factory=list)  # 0..64 or None (surround/disabled)
    channel_vol: list = field(default_factory=list)  # 0..64
    orders: list = field(default_factory=list)       # pattern indices, markers removed
    patterns: list = field(default_factory=list)     # list[list[list[Cell]]] rows x channels
    samples: list = field(default_factory=list)
    instruments: list = field(default_factory=list)
    raw: bytes = b""


def _cstr(b: bytes) -> str:
    return b.split(b"\0", 1)[0].decode("cp437", "replace").rstrip()


# Effect letters shared by IT and S3M (A=1 ... Z=26)
_ITFX = {
    "A": "speed", "B": "jump", "C": "break", "D": "volslide", "E": "portadown",
    "F": "portaup", "G": "toneporta", "H": "vibrato", "I": "tremor", "J": "arpeggio",
    "K": "vibvol", "L": "portavol", "M": "chanvol", "N": "chanvolslide", "O": "offset",
    "P": "panslide", "Q": "retrig", "R": "tremolo", "S": "special", "T": "tempo",
    "U": "finevib", "V": "globalvol", "W": "gvslide", "X": "setpan", "Y": "panbrello",
    "Z": "midi",
}
_SSUB = {0x0: "S0", 0x1: "glissando", 0x2: "finetune", 0x3: "vibwave", 0x4: "tremwave",
         0x5: "panbwave", 0x6: "finepatdelay", 0x7: "instctl", 0x8: "setpan_coarse",
         0x9: "soundctl", 0xA: "highoffset", 0xB: "patloop", 0xC: "notecut",
         0xD: "notedelay", 0xE: "patdelay", 0xF: "macro"}


def _it_fx(cmd: int, param: int):
    if cmd < 1 or cmd > 26:
        return None
    name = _ITFX[chr(64 + cmd)]
    if name == "special":
        name = _SSUB[param >> 4]
    elif name == "volslide" or name == "chanvolslide" or name == "gvslide":
        hi, lo = param >> 4, param & 15
        if (hi == 0xF and lo) or (lo == 0xF and hi):
            name = "fine" + name
    elif name in ("portadown", "portaup") and param >= 0xE0:
        name = "fine" + name
    if name == "speed" and param == 0:
        return None
    return (name, param)


def _it_vfx(v: int):
    if v <= 64:
        return v, None
    if 65 <= v <= 74:
        return None, ("finevolup", v - 65)
    if 75 <= v <= 84:
        return None, ("finevoldown", v - 75)
    if 85 <= v <= 94:
        return None, ("volslideup", v - 85)
    if 95 <= v <= 104:
        return None, ("volslidedown", v - 95)
    if 105 <= v <= 114:
        return None, ("portadown", v - 105)
    if 115 <= v <= 124:
        return None, ("portaup", v - 115)
    if 128 <= v <= 192:
        return None, ("setpan", v - 128)
    if 193 <= v <= 202:
        return None, ("toneporta", v - 193)
    if 203 <= v <= 212:
        return None, ("vibrato", v - 203)
    return None, None


def read_it(data: bytes) -> Module:
    if data[:4] != b"IMPM":
        raise ValueError("not an IT file")
    m = Module("it")
    m.title = _cstr(data[4:30])
    hl = data[0x1E], data[0x1F]
    ordnum, insnum, smpnum, patnum, cwt, cmwt, flags, special = struct.unpack_from("<8H", data, 0x20)
    gv, mv, is_, it_, sep, pwd = struct.unpack_from("<6B", data, 0x30)
    m.tracker = f"cwt={cwt:#06x} cmwt={cmwt:#06x}"
    m.speed, m.tempo = is_ or 6, it_ or 125
    m.global_volume, m.mix_volume = gv, mv
    if hl[0]:
        m.rows_per_beat = hl[0]
    if hl[1]:
        m.rows_per_measure = hl[1]
    m.linear_slides = bool(flags & 8)
    m.stereo = bool(flags & 1)
    use_ins = bool(flags & 4)
    pans = data[0x40:0x80]
    vols = data[0x80:0xC0]
    chpan, chvol = [], []
    for c in range(64):
        p = pans[c]
        chpan.append(None if p & 128 or p == 100 else min(p, 64))
        chvol.append(vols[c])
    orders = list(data[0xC0:0xC0 + ordnum])
    m.orders = [o for o in orders if o < 254][: len(orders)]
    # stop at first end marker
    m.orders = []
    for o in orders:
        if o == 255:
            break
        if o != 254:
            m.orders.append(o)
    p = 0xC0 + ordnum
    insoff = struct.unpack_from(f"<{insnum}I", data, p); p += 4 * insnum
    smpoff = struct.unpack_from(f"<{smpnum}I", data, p); p += 4 * smpnum
    patoff = struct.unpack_from(f"<{patnum}I", data, p)

    for off in smpoff:
        if data[off:off + 4] != b"IMPS":
            m.samples.append(Sample()); continue
        gvl, flg, vol = data[off + 0x11], data[off + 0x12], data[off + 0x13]
        name = _cstr(data[off + 0x14:off + 0x2E])
        dfp = data[off + 0x2F]
        length, lb, le, c5, slb, sle, ptr = struct.unpack_from("<7I", data, off + 0x30)
        vis, vid, vir, vit = data[off + 0x4C:off + 0x50]
        m.samples.append(Sample(
            name=name, length=length if flg & 1 else 0, rate=c5, bits=16 if flg & 2 else 8,
            stereo=bool(flg & 4), compressed=bool(flg & 8), loop=bool(flg & 16),
            sustain_loop=bool(flg & 32), pingpong=bool(flg & 64), volume=vol, gvol=gvl,
            pan=(dfp & 127) if dfp & 128 else None, vibrato_depth=vid, ptr=ptr,
            vibrato_speed=vis, vibrato_sweep=vir, vibrato_type=vit,
            loop_start=(slb if flg & 32 else lb), loop_end=(sle if flg & 32 else le),
            signed=bool(data[off + 0x2E] & 1)))

    if use_ins:
        for off in insoff:
            if data[off:off + 4] != b"IMPI":
                continue
            if cmwt >= 0x200:
                nna = data[off + 0x11]
                fade = struct.unpack_from("<H", data, off + 0x14)[0]
                name = _cstr(data[off + 0x20:off + 0x3A])
                kb = data[off + 0x40:off + 0x130]
                used = sorted({kb[i + 1] for i in range(0, 240, 2) if kb[i + 1]})
                def env(o):
                    return data[o], data[o + 1]
                vf, vn = env(off + 0x130)
                pf, _ = env(off + 0x130 + 82)
                tf, _ = env(off + 0x130 + 164)
                m.instruments.append(Instrument(
                    name=name, nna=nna, fadeout=fade, vol_env=bool(vf & 1), vol_env_points=vn,
                    vol_env_sustain=bool(vf & 4), pan_env=bool(pf & 1),
                    pitch_env=bool(tf & 1) and not (tf & 128), samples_used=tuple(used),
                    vol_env_nodes=tuple((struct.unpack_from("<H", data, off + 0x136 + 3 * i + 1)[0], data[off + 0x136 + 3 * i])
                                        for i in range(min(vn, 25))),
                    filter_cutoff=(data[off + 0x3A] & 127) if data[off + 0x3A] & 128 else None,
                    filter_resonance=(data[off + 0x3B] & 127) if data[off + 0x3B] & 128 else None,
                    default_pan=(data[off + 0x19] & 127) if not data[off + 0x19] & 128 else None,
                    global_volume=data[off + 0x18]))
            else:  # old (IT < 2.0) instrument format
                flg = data[off + 0x11]
                fade = struct.unpack_from("<H", data, off + 0x14)[0]
                nna = data[off + 0x16]
                name = _cstr(data[off + 0x20:off + 0x3A])
                m.instruments.append(Instrument(name=name, nna=nna, fadeout=fade, vol_env=bool(flg & 1)))

    maxch = 0
    for off in patoff:
        if off == 0:
            m.patterns.append([[Cell() for _ in range(64)] for _ in range(64)])
            continue
        plen, rows = struct.unpack_from("<HH", data, off)
        q = off + 8
        end = q + plen
        grid = [[Cell() for _ in range(64)] for _ in range(rows)]
        lastmask = [0] * 64
        lastnote = [None] * 64; lastins = [None] * 64; lastvol = [None] * 64; lastfx = [None] * 64
        r = 0
        while r < rows and q < end:
            cv = data[q]; q += 1
            if cv == 0:
                r += 1; continue
            ch = (cv - 1) & 63
            if cv & 128:
                lastmask[ch] = data[q]; q += 1
            mask = lastmask[ch]
            c = grid[r][ch]
            if mask & 1:
                lastnote[ch] = data[q]; q += 1
            if mask & 2:
                lastins[ch] = data[q]; q += 1
            if mask & 4:
                lastvol[ch] = data[q]; q += 1
            if mask & 8:
                lastfx[ch] = (data[q], data[q + 1]); q += 2
            if mask & (1 | 16):
                n = lastnote[ch]
                c.note = n if n is not None and n < 120 else (NOTE_OFF if n == 255 else NOTE_CUT if n == 254 else NOTE_FADE)
            if mask & (2 | 32):
                c.ins = lastins[ch] or None
            if mask & (4 | 64):
                c.vol, c.vfx = _it_vfx(lastvol[ch])
            if mask & (8 | 128):
                c.fx = _it_fx(*lastfx[ch])
            if mask & (1 | 2 | 4 | 8 | 16 | 32 | 64 | 128):
                maxch = max(maxch, ch + 1)
        m.patterns.append(grid)
    m.num_channels = maxch
    m.channel_pan = chpan[:maxch]
    m.channel_vol = chvol[:maxch]
    for g in m.patterns:
        for row in g:
            del row[maxch:]
    return m


def read_s3m(data: bytes) -> Module:
    if data[0x2C:0x30] != b"SCRM":
        raise ValueError("not an S3M file")
    m = Module("s3m")
    m.title = _cstr(data[0:28])
    ordnum, insnum, patnum, flags, cwt, ffi = struct.unpack_from("<6H", data, 0x20)
    gv, is_, it_, mv, uc, dp = struct.unpack_from("<6B", data, 0x30)
    m.tracker = f"cwt={cwt:#06x}"
    m.speed, m.tempo = is_ or 6, it_ or 125
    m.global_volume = min(gv * 2, 128)
    m.mix_volume = mv & 127
    m.stereo = bool(mv & 128)
    m.linear_slides = False
    chset = data[0x40:0x60]
    orders = list(data[0x60:0x60 + ordnum])
    for o in orders:
        if o == 255:
            break
        if o != 254:
            m.orders.append(o)
    p = 0x60 + ordnum
    insp = struct.unpack_from(f"<{insnum}H", data, p); p += 2 * insnum
    patp = struct.unpack_from(f"<{patnum}H", data, p); p += 2 * patnum
    panpos = data[p:p + 32] if dp == 252 else None
    # channel map: only enabled channels, in order
    chmap = {}
    chpan = []
    for c in range(32):
        s = chset[c]
        if s >= 16:   # unused / disabled / adlib
            continue
        chmap[c] = len(chmap)
        pan = 12 if s >= 8 else 3  # ST3 default L=3 R=12 (of 0..15)
        if not m.stereo:
            pan = 8
        if panpos and panpos[c] & 32:
            pan = panpos[c] & 15
        chpan.append(round(pan * 64 / 15))
    for off16 in insp:
        off = off16 * 16
        typ = data[off]
        if typ != 1:
            m.samples.append(Sample(name=_cstr(data[off + 0x30:off + 0x4C]))); continue
        length, lb, le = struct.unpack_from("<3I", data, off + 0x10)
        vol, flg = data[off + 0x1C], data[off + 0x1F]
        memseg = (data[off + 0x0D] << 16) | struct.unpack_from("<H", data, off + 0x0E)[0]
        c2 = struct.unpack_from("<I", data, off + 0x20)[0]
        m.samples.append(Sample(name=_cstr(data[off + 0x30:off + 0x4C]), length=length, rate=c2,
                                bits=16 if flg & 4 else 8, stereo=bool(flg & 2), loop=bool(flg & 1),
                                volume=vol, ptr=memseg * 16, signed=(ffi == 1)))
    maxch = 0
    for off16 in patp:
        grid = [[Cell() for _ in range(32)] for _ in range(64)]
        if off16 == 0:
            m.patterns.append(grid); continue
        off = off16 * 16
        plen = struct.unpack_from("<H", data, off)[0]
        q, end, r = off + 2, off + plen, 0
        while r < 64 and q < end:
            w = data[q]; q += 1
            if w == 0:
                r += 1; continue
            ch = w & 31
            c = grid[r][chmap[ch]] if ch in chmap else Cell()
            if w & 32:
                n, ins = data[q], data[q + 1]; q += 2
                if n == 254:
                    c.note = NOTE_CUT
                elif n < 254:
                    c.note = (n >> 4) * 12 + (n & 15) + 12
                c.ins = ins or None
            if w & 64:
                v = data[q]; q += 1
                c.vol = min(v, 64)
            if w & 128:
                cmd, info = data[q], data[q + 1]; q += 2
                c.fx = _it_fx(cmd, info)
            if ch in chmap:
                maxch = max(maxch, chmap[ch] + 1)
        m.patterns.append(grid)
    m.num_channels = maxch
    m.channel_pan = chpan[:maxch]
    m.channel_vol = [64] * maxch
    for g in m.patterns:
        for row in g:
            del row[maxch:]
    return m


# XM / MOD effect numbers -> normalised names
_XMFX = {0x0: "arpeggio", 0x1: "portaup", 0x2: "portadown", 0x3: "toneporta", 0x4: "vibrato",
         0x5: "portavol", 0x6: "vibvol", 0x7: "tremolo", 0x8: "setpan", 0x9: "offset",
         0xA: "volslide", 0xB: "jump", 0xC: "setvol", 0xD: "break", 0xE: "extended",
         0xF: "speed", 0x10: "globalvol", 0x11: "gvslide", 0x14: "keyoff", 0x15: "setenvpos",
         0x19: "panslide", 0x1B: "retrig", 0x1D: "tremor", 0x21: "xfineporta"}
_ESUB = {0x1: "fineportaup", 0x2: "fineportadown", 0x3: "glissando", 0x4: "vibwave",
         0x5: "finetune", 0x6: "patloop", 0x7: "tremwave", 0x8: "setpan_coarse", 0x9: "retrig",
         0xA: "finevolslide", 0xB: "finevolslide", 0xC: "notecut", 0xD: "notedelay",
         0xE: "patdelay", 0x0: "filter", 0xF: "funkrepeat"}


def _xm_fx(t: int, p: int):
    if t == 0 and p == 0:
        return None
    name = _XMFX.get(t, f"x{t:02x}")
    if name == "extended":
        name = _ESUB[p >> 4]
    elif name == "speed":
        if p == 0:
            return None
        name = "speed" if p < 32 else "tempo"
    return (name, p)


def _xm_vfx(v: int):
    if 0x10 <= v <= 0x50:
        return v - 0x10, None
    hi, lo = v >> 4, v & 15
    return None, {0x6: ("volslidedown", lo), 0x7: ("volslideup", lo), 0x8: ("finevoldown", lo),
                  0x9: ("finevolup", lo), 0xA: ("vibspeed", lo), 0xB: ("vibrato", lo),
                  0xC: ("setpan", lo * 4), 0xD: ("panslideleft", lo), 0xE: ("panslideright", lo),
                  0xF: ("toneporta", lo)}.get(hi) if v else None


def read_xm(data: bytes) -> Module:
    if data[:17] != b"Extended Module: ":
        raise ValueError("not an XM file")
    m = Module("xm")
    m.title = _cstr(data[17:37])
    m.tracker = _cstr(data[38:58])
    hsize = struct.unpack_from("<I", data, 60)[0]
    songlen, restart, nch, npat, nins, flags, speed, bpm = struct.unpack_from("<8H", data, 64)
    m.num_channels = nch
    m.speed, m.tempo = speed, bpm
    m.linear_slides = bool(flags & 1)
    m.orders = list(data[80:80 + songlen])
    m.channel_pan = [32] * nch
    m.channel_vol = [64] * nch
    p = 60 + hsize
    for _ in range(npat):
        phl, ptype, rows, psize = struct.unpack_from("<IBHH", data, p)
        q = p + phl
        end = q + psize
        grid = [[Cell() for _ in range(nch)] for _ in range(rows)]
        if psize:
            for r in range(rows):
                for ch in range(nch):
                    b = data[q]; q += 1
                    if b & 0x80:
                        n = data[q] if b & 1 else 0; q += bool(b & 1)
                        ins = data[q] if b & 2 else 0; q += bool(b & 2)
                        v = data[q] if b & 4 else 0; q += bool(b & 4)
                        t = data[q] if b & 8 else 0; q += bool(b & 8)
                        pa = data[q] if b & 16 else 0; q += bool(b & 16)
                    else:
                        n = b
                        ins, v, t, pa = data[q:q + 4]; q += 4
                    c = grid[r][ch]
                    if n == 97:
                        c.note = NOTE_OFF
                    elif 1 <= n <= 96:
                        c.note = n - 1 + 12   # XM C-4 (49) == IT C-5 (60)
                    c.ins = ins or None
                    c.vol, c.vfx = _xm_vfx(v)
                    c.fx = _xm_fx(t, pa)
            if q != end:
                raise ValueError(f"XM pattern size mismatch ({q} != {end})")
        m.patterns.append(grid)
        p = end
    for _ in range(nins):
        isize = struct.unpack_from("<I", data, p)[0]
        name = _cstr(data[p + 4:p + 26])
        nsmp = struct.unpack_from("<H", data, p + 27)[0]
        ins = Instrument(name=name)
        if nsmp == 0:
            m.instruments.append(ins)
            p += isize
            continue
        shsize = struct.unpack_from("<I", data, p + 29)[0]
        nvol = data[p + 225]
        vtype = data[p + 233]
        ins.vol_env = bool(vtype & 1)
        ins.vol_env_points = nvol
        ins.vol_env_sustain = bool(vtype & 2)
        ins.pan_env = bool(data[p + 234] & 1)
        ins.fadeout = struct.unpack_from("<H", data, p + 239)[0]
        q = p + isize
        hdrs = []
        ins.samples_used = tuple(range(len(m.samples) + 1, len(m.samples) + 1 + nsmp))
        for s in range(nsmp):
            ln, ls, ll, vol, ft, typ, pan, rel = struct.unpack_from("<IIIBbBBb", data, q)
            sname = _cstr(data[q + 18:q + 40])
            hdrs.append((ln, ls, ll, vol, ft, typ, pan, rel, sname))
            q += shsize
        for (ln, ls, ll, vol, ft, typ, pan, rel, sname) in hdrs:
            bits = 16 if typ & 16 else 8
            frames = ln // (bits // 8)
            rate = round(8363 * 2 ** ((rel + ft / 128) / 12))
            m.samples.append(Sample(name=sname, length=frames, rate=rate, bits=bits,
                                    loop=bool(typ & 3), pingpong=(typ & 3) == 2, volume=vol,
                                    pan=pan // 4))
            q += ln
        m.instruments.append(ins)
        p = q
    return m


_MOD_PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453]


def read_mod(data: bytes) -> Module:
    tag = data[1080:1084]
    nch = {b"M.K.": 4, b"M!K!": 4, b"FLT4": 4, b"4CHN": 4, b"6CHN": 6, b"8CHN": 8, b"OCTA": 8,
           b"CD81": 8}.get(tag)
    if nch is None and tag[2:] == b"CH" and tag[:2].isdigit():
        nch = int(tag[:2])
    if nch is None:
        raise ValueError("unsupported MOD variant")
    m = Module("mod")
    m.title = _cstr(data[:20])
    m.num_channels = nch
    m.linear_slides = False
    m.channel_pan = [(16 if (c & 3) in (0, 3) else 48) for c in range(nch)]
    m.channel_vol = [64] * nch
    for i in range(31):
        o = 20 + 30 * i
        name = _cstr(data[o:o + 22])
        ln, ft, vol, ls, ll = struct.unpack_from(">HBBHH", data, o + 22)
        m.samples.append(Sample(name=name, length=ln * 2, rate=round(8363 * 2 ** (((ft & 15) - 16 * (ft & 8 > 0)) / 96)),
                                bits=8, loop=ll > 1, volume=vol))
    songlen = data[950]
    m.orders = list(data[952:952 + songlen])
    npat = max(data[952:1080]) + 1
    p = 1084
    periods = {}
    for octv in range(-1, 4):
        for i, per in enumerate(_MOD_PERIODS):
            periods[round(per / 2 ** octv)] = (octv + 4) * 12 + i + 12
    for _ in range(npat):
        grid = [[Cell() for _ in range(nch)] for _ in range(64)]
        for r in range(64):
            for ch in range(nch):
                b0, b1, b2, b3 = data[p:p + 4]; p += 4
                per = ((b0 & 15) << 8) | b1
                ins = (b0 & 0xF0) | (b2 >> 4)
                c = grid[r][ch]
                if per:
                    c.note = periods.get(per) or min(periods.items(), key=lambda kv: abs(kv[0] - per))[1]
                c.ins = ins or None
                t, pa = b2 & 15, b3
                if t == 0xC:
                    c.vol = min(pa, 64)
                else:
                    c.fx = _xm_fx(t, pa)
        m.patterns.append(grid)
    return m


def load(path: str) -> Module:
    with open(path, "rb") as f:
        data = f.read()
    low = path.lower()
    if data[:4] == b"IMPM":
        m = read_it(data)
    elif len(data) > 0x30 and data[0x2C:0x30] == b"SCRM":
        m = read_s3m(data)
    elif data[:17] == b"Extended Module: ":
        m = read_xm(data)
    elif low.endswith(".mod"):
        m = read_mod(data)
    else:
        raise ValueError(f"unrecognised module format: {path}")
    m.raw = data
    return m


def walk(m: Module):
    """Yield (order_index, pattern_index, row_index, row_cells, speed, tempo) in playback order.

    Follows the order list, honours pattern break (C), position jump (B, forward only so the
    walk terminates) and speed/tempo changes. Pattern loops are not expanded.
    """
    speed, tempo = m.speed, m.tempo
    oi, start_row = 0, 0
    visited = set()
    while 0 <= oi < len(m.orders):
        if oi in visited and start_row == 0:
            break
        visited.add(oi)
        pi = m.orders[oi]
        if pi >= len(m.patterns):
            oi += 1; continue
        grid = m.patterns[pi]
        next_oi, next_row = oi + 1, 0
        jumped = False
        for r in range(start_row, len(grid)):
            row = grid[r]
            for c in row:
                if c.fx:
                    n, p = c.fx
                    if n == "speed" and p:
                        speed = p
                    elif n == "tempo" and p >= 32:
                        tempo = p
                    elif n == "break":
                        next_row = (p >> 4) * 10 + (p & 15) if m.fmt in ("xm", "mod", "s3m") else p
                        jumped = True
                    elif n == "jump":
                        next_oi = p
                        jumped = True
            yield oi, pi, r, row, speed, tempo
            if jumped:
                break
        if next_oi <= oi:   # backwards jump = song loop; stop
            break
        oi, start_row = next_oi, next_row if next_row < 256 else 0
