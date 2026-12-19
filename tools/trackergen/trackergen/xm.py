"""FastTracker 2 (.xm, version 0x0104) writer.

Cells use XM-native values:
    note  : 0 = empty, 1..96 = C-0..B-7, 97 = key-off
    ins   : 0 = none, 1..128
    vol   : 0 = empty, 0x10..0x50 = set volume 0..64, other volume-column effects as per spec
    fx,par: effect number 0..35 and parameter byte (fx=0,par=0 = empty)
MIDI note m maps to XM note m-11 (MIDI 60 = middle C = XM C-4 = 49).
"""
from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field

import numpy as np

from .synth import Instrument

KEY_OFF = 97


@dataclass
class XCell:
    note: int = 0
    ins: int = 0
    vol: int = 0
    fx: int = 0
    par: int = 0

    def empty(self):
        return not (self.note or self.ins or self.vol or self.fx or self.par)


@dataclass
class Song:
    name: str
    channels: int
    patterns: list            # list of list[rows] of list[channels] XCell
    orders: list
    instruments: list         # list[Instrument]
    speed: int = 6
    bpm: int = 125
    restart: int = 0
    linear: bool = True
    channel_names: list = field(default_factory=list)


def midi_to_xm(m: int) -> int:
    n = m - 11
    if not 1 <= n <= 96:
        raise ValueError(f"MIDI note {m} out of XM range")
    return n


def _tuning(inst: Instrument):
    """Relative note + finetune so XM C-4 sounds middle C (pitched) or the sample's native rate
    (unpitched)."""
    if inst.base_hz:
        playback = 261.6256 * inst.rate / inst.base_hz
    else:
        playback = inst.rate
    semis = 12 * math.log2(playback / 8363.0)
    rel = math.floor(semis + 0.5)
    ft = round((semis - rel) * 128)
    ft = max(-128, min(127, ft))
    return rel, ft


def _quantise(inst: Instrument) -> bytes:
    x = np.clip(inst.data, -1, 1)
    if inst.bits == 16:
        q = np.round(x * 32767).astype(np.int16)
        d = np.diff(q.astype(np.int32), prepend=0).astype(np.int16)
        return d.astype("<i2").tobytes()
    # 8-bit with light TPDF dither, period-typical grit
    rng = np.random.default_rng(1234)
    dither = (rng.uniform(-0.5, 0.5, len(x)) + rng.uniform(-0.5, 0.5, len(x)))
    q = np.clip(np.round(x * 127 + dither * 0.5), -128, 127).astype(np.int16)
    d = (np.diff(q, prepend=0) & 0xFF).astype(np.uint8)
    return d.tobytes()


def _pack_pattern(rows) -> bytes:
    out = bytearray()
    for row in rows:
        for c in row:
            fields = [(1, c.note), (2, c.ins), (4, c.vol), (8, c.fx), (16, c.par)]
            mask = 0
            for bit, v in fields:
                if v:
                    mask |= bit
            if mask == 31:
                out += bytes([c.note, c.ins, c.vol, c.fx, c.par])
            else:
                out.append(0x80 | mask)
                for bit, v in fields:
                    if mask & bit:
                        out.append(v)
    return bytes(out)


def _name(s: str, n: int) -> bytes:
    b = s.encode("ascii", "replace")[:n]
    return b + b"\0" * (n - len(b))


def write(song: Song) -> bytes:
    if song.channels % 2 or not 2 <= song.channels <= 32:
        raise ValueError("XM channel count must be even, 2..32")
    if not 1 <= len(song.orders) <= 256:
        raise ValueError("bad order count")
    out = bytearray()
    out += b"Extended Module: " + _name(song.name, 20) + b"\x1a" + _name("Octabrix trackergen", 20)
    out += struct.pack("<H", 0x0104)
    out += struct.pack("<I", 276)
    out += struct.pack("<8H", len(song.orders), song.restart, song.channels, len(song.patterns),
                       len(song.instruments), 1 if song.linear else 0, song.speed, song.bpm)
    out += bytes(song.orders) + bytes(256 - len(song.orders))
    for pat in song.patterns:
        if not 1 <= len(pat) <= 256:
            raise ValueError("pattern rows must be 1..256")
        for row in pat:
            if len(row) != song.channels:
                raise ValueError("row width != channel count")
        data = _pack_pattern(pat)
        out += struct.pack("<IBHH", 9, 0, len(pat), len(data)) + data
    for inst in song.instruments:
        hdr = bytearray()
        hdr += _name(inst.name, 22) + b"\0" + struct.pack("<H", 1) + struct.pack("<I", 40)
        hdr += bytes(96)  # keymap: all notes -> sample 0
        env = list(inst.vol_env)[:12]
        ebytes = b"".join(struct.pack("<HH", t, v) for t, v in env) + bytes(4 * (12 - len(env)))
        hdr += ebytes + bytes(48)
        vtype = 0
        if len(env) >= 2:
            vtype |= 1
            if inst.vol_sustain is not None:
                vtype |= 2
        hdr += bytes([len(env), 0, inst.vol_sustain or 0, 0, 0, 0, 0, 0, vtype, 0])
        hdr += bytes(inst.vib)
        hdr += struct.pack("<HH", inst.fadeout, 0)
        size = 4 + len(hdr)
        hdr += bytes(263 - size)
        out += struct.pack("<I", 263) + hdr
        pcm = _quantise(inst)
        width = 2 if inst.bits == 16 else 1
        ltype = 0
        if inst.loop_len:
            ltype = 2 if inst.pingpong else 1
        if inst.bits == 16:
            ltype |= 16
        rel, ft = _tuning(inst)
        out += struct.pack("<IIIBbBBbB", len(pcm), inst.loop_start * width, inst.loop_len * width,
                           inst.volume, ft, ltype, inst.pan, rel, 0)
        out += _name(inst.name, 22)
        out += pcm
    return bytes(out)
