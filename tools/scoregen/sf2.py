"""Minimal SoundFont 2 reader (our own code; no third-party parser).

Reads the RIFF 'sfbk' layout: sample data (smpl, 16-bit) and the preset/instrument hydra
(phdr, pbag, pgen, inst, ibag, igen, shdr). Modulators are ignored. Only what the extractor needs
is resolved: for a (bank, program) preset, the list of instrument zones with merged generators
(instrument global zone + local zone, preset-level additive offsets for tuning, attenuation and pan).
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

import numpy as np

# generator ids (SF2.04 spec section 8.1.2)
G = dict(startAddrsOffset=0, endAddrsOffset=1, startloopAddrsOffset=2, endloopAddrsOffset=3,
         startAddrsCoarseOffset=4, endAddrsCoarseOffset=12, pan=17, delayVolEnv=33, attackVolEnv=34,
         holdVolEnv=35, decayVolEnv=36, sustainVolEnv=37, releaseVolEnv=38, instrument=41, keyRange=43,
         velRange=44, startloopAddrsCoarseOffset=45, initialAttenuation=48, endloopAddrsCoarseOffset=50,
         coarseTune=51, fineTune=52, sampleID=53, sampleModes=54, scaleTuning=56, overridingRootKey=58)
SIGNED = {0, 1, 2, 3, 4, 12, 17, 33, 34, 35, 36, 38, 45, 50, 51, 52}
RANGE = {43, 44}


@dataclass
class SampleHeader:
    name: str
    start: int
    end: int
    loop_start: int
    loop_end: int
    rate: int
    root: int
    correction: int
    link: int
    stype: int


@dataclass
class Zone:
    gens: dict
    sample: SampleHeader | None = None
    key_lo: int = 0
    key_hi: int = 127
    vel_lo: int = 0
    vel_hi: int = 127


@dataclass
class SoundFont:
    smpl: np.ndarray
    presets: dict = field(default_factory=dict)     # (bank, prog) -> (name, [ (pzone gens, inst idx) ])
    instruments: list = field(default_factory=list)  # [(name, [Zone])]
    samples: list = field(default_factory=list)


def _chunks(buf, off, end):
    while off + 8 <= end:
        cid, size = struct.unpack_from("<4sI", buf, off)
        yield cid, off + 8, size
        off += 8 + size + (size & 1)


def _gens(raw, a, b):
    out = {}
    for i in range(a, b):
        oper, amt = struct.unpack_from("<HH", raw, i * 4)
        if oper in RANGE:
            out[oper] = (amt & 0xFF, amt >> 8)
        elif oper in SIGNED:
            out[oper] = amt - 65536 if amt >= 32768 else amt
        else:
            out[oper] = amt
    return out


def load(path: str) -> SoundFont:
    with open(path, "rb") as f:
        buf = f.read()
    riff, size, form = struct.unpack_from("<4sI4s", buf, 0)
    if riff != b"RIFF" or form != b"sfbk":
        raise ValueError("not a SoundFont 2 file")
    lists = {}
    for cid, off, sz in _chunks(buf, 12, 8 + size):
        if cid == b"LIST":
            kind = buf[off:off + 4]
            lists[kind] = {c: buf[o:o + s] for c, o, s in _chunks(buf, off + 4, off + sz)}
    smpl = np.frombuffer(lists[b"sdta"][b"smpl"], dtype="<i2")
    p = lists[b"pdta"]

    shdr = []
    raw = p[b"shdr"]
    for i in range(len(raw) // 46 - 1):
        name, s, e, ls, le, rate, root, corr, link, st = struct.unpack_from("<20sIIIIIBbHH", raw, i * 46)
        shdr.append(SampleHeader(name.split(b"\0")[0].decode("latin1"), s, e, ls, le, rate, root, corr, link, st))

    def zones(hdr_raw, rec, bag_raw, gen_raw):
        n = len(hdr_raw) // rec - 1
        out = []
        for i in range(n):
            name = hdr_raw[i * rec:i * rec + 20].split(b"\0")[0].decode("latin1")
            if rec == 38:
                prog, bank, bag0 = struct.unpack_from("<HHH", hdr_raw, i * rec + 20)
                bag1 = struct.unpack_from("<H", hdr_raw, (i + 1) * rec + 24)[0]
            else:
                bag0 = struct.unpack_from("<H", hdr_raw, i * rec + 20)[0]
                bag1 = struct.unpack_from("<H", hdr_raw, (i + 1) * rec + 20)[0]
                prog = bank = None
            zl = []
            for b in range(bag0, bag1):
                g0 = struct.unpack_from("<H", bag_raw, b * 4)[0]
                g1 = struct.unpack_from("<H", bag_raw, (b + 1) * 4)[0]
                zl.append(_gens(gen_raw, g0, g1))
            out.append((name, prog, bank, zl))
        return out

    sf = SoundFont(smpl=smpl, samples=shdr)
    for name, _, _, zl in zones(p[b"inst"], 22, p[b"ibag"], p[b"igen"]):
        glob = {}
        res = []
        for k, g in enumerate(zl):
            if G["sampleID"] not in g:
                if k == 0:
                    glob = g
                continue
            m = {**glob, **g}
            z = Zone(gens=m, sample=shdr[m[G["sampleID"]]])
            z.key_lo, z.key_hi = m.get(43, (0, 127))
            z.vel_lo, z.vel_hi = m.get(44, (0, 127))
            res.append(z)
        sf.instruments.append((name, res))
    for name, prog, bank, zl in zones(p[b"phdr"], 38, p[b"pbag"], p[b"pgen"]):
        glob = {}
        res = []
        for k, g in enumerate(zl):
            if G["instrument"] not in g:
                if k == 0:
                    glob = g
                continue
            res.append(({**glob, **g}, g[G["instrument"]]))
        sf.presets[(bank, prog)] = (name, res)
    return sf


def preset_zones(sf: SoundFont, bank: int, prog: int, velocity: int = 100):
    """Resolved zones of a preset at one velocity: list of dicts with sample header, key range,
    root key, tuning (cents), attenuation (cB), pan (-500..500), loop flag and envelope (timecents)."""
    name, pz = sf.presets[(bank, prog)]
    out = []
    for pg, ii in pz:
        pk = pg.get(43, (0, 127))
        pv = pg.get(44, (0, 127))
        if not pv[0] <= velocity <= pv[1]:
            continue
        for z in sf.instruments[ii][1]:
            if not z.vel_lo <= velocity <= z.vel_hi:
                continue
            lo, hi = max(z.key_lo, pk[0]), min(z.key_hi, pk[1])
            if lo > hi:
                continue
            g = z.gens
            s = z.sample
            root = g.get(58, s.root)
            if root > 127:
                root = 60
            tune = (g.get(51, 0) + pg.get(51, 0)) * 100 + g.get(52, 0) + pg.get(52, 0) + s.correction
            st = s.start + g.get(0, 0) + 32768 * g.get(4, 0)
            en = s.end + g.get(1, 0) + 32768 * g.get(12, 0)
            ls = s.loop_start + g.get(2, 0) + 32768 * g.get(45, 0)
            le = s.loop_end + g.get(3, 0) + 32768 * g.get(50, 0)
            out.append(dict(
                sample=s, key_lo=lo, key_hi=hi, root=root, tune_cents=tune,
                atten=g.get(48, 0) + pg.get(48, 0), pan=max(-500, min(500, g.get(17, 0) + pg.get(17, 0))),
                loop=(g.get(54, 0) & 1) == 1, start=st, end=en, loop_start=ls, loop_end=le,
                attack=g.get(34, -12000) + pg.get(34, 0), hold=g.get(35, -12000) + pg.get(35, 0),
                decay=g.get(36, -12000) + pg.get(36, 0), sustain=g.get(37, 0) + pg.get(37, 0),
                release=g.get(38, -12000) + pg.get(38, 0), stype=s.stype, link=s.link))
    return name, out
