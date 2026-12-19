"""Compile a scoregen text score into a FastTracker 2 (.xm) module using the extracted samples.

    python -I compile.py scores/frostlight.txt [-o OUT.xm] [--plan PLAN.json] [--solo PART]

--solo PART writes a module where only that part's channels keep their notes (for stem renders).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import struct
import sys

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dsp  # noqa: E402
import score as S  # noqa: E402

BANK_DIR = os.path.join(HERE, "samples")
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
KEY_OFF = 97


# ----------------------------------------------------------------------------- instruments

def load_bank():
    with open(os.path.join(BANK_DIR, "bank.json")) as f:
        return json.load(f)


def choose_zones(zones, notes):
    """Zones needed to play `notes` (MIDI), and a MIDI->zone-index map for all 96 XM notes."""
    def best(n):
        inside = [i for i, z in enumerate(zones) if z["key_lo"] <= n <= z["key_hi"]]
        cands = inside or range(len(zones))
        return min(cands, key=lambda i: (abs(zones[i]["root"] - n), i))
    used = sorted({best(n) for n in notes}) or [0]
    used = used[:16]
    sub = [zones[i] for i in used]
    keymap = []
    for xn in range(96):
        m = xn + 12
        inside = [k for k, z in enumerate(sub) if z["key_lo"] <= m <= z["key_hi"]]
        cands = inside or range(len(sub))
        keymap.append(min(cands, key=lambda k: abs(sub[k]["root"] - m)))
    return sub, keymap


def envelope(env, tempo, oneshot):
    """SF2-style volume envelope (seconds, dB) -> XM envelope points, sustain index, fadeout."""
    tick = 2.5 / tempo
    T = lambda s: max(0, int(round(s / tick)))
    if oneshot:
        return [(0, 64), (1, 64)], 1, 0
    a, h, d = env.get("attack", 0), env.get("hold_s", env.get("hold", 0)), env.get("decay", 0)
    sdb = min(100.0, max(0.0, env.get("sustain_db", 0)))
    pts = []
    if T(a) >= 1:
        pts += [(0, 0), (T(a), 64)]
    else:
        pts += [(0, 64)]
    x = pts[-1][0]
    if T(h) >= 1 and sdb > 0:
        x += T(h)
        pts.append((x, 64))
    if sdb > 0 and d > 0:
        # SF2 decay time is the time for a 100 dB fall; it stops at the sustain level.
        reach = d * sdb / 100.0
        span = min(reach, 6.0)
        steps = 4
        for i in range(1, steps + 1):
            t = span * i / steps
            db = 100.0 * t / d
            pts.append((x + max(1, T(t)), int(round(64 * 10 ** (-db / 20)))))
    sus = len(pts) - 1
    rel = max(env.get("release", 0.3), 0.02)
    # release to about -40 dB, mapped onto the linear XM fadeout
    fade_ticks = max(1.0, 0.4 * rel / tick)
    fadeout = int(min(4095, max(1, round(65536 / fade_ticks))))
    clean = []
    for p in pts:
        if clean and p[0] <= clean[-1][0]:
            p = (clean[-1][0] + 1, p[1])
        clean.append(p)
    return clean[:12], min(sus, 11), fadeout


class XMInst:
    def __init__(self, name, samples, keymap, env_pts, sus, fadeout, vib):
        self.name, self.samples, self.keymap = name, samples, keymap
        self.env_pts, self.sus, self.fadeout, self.vib = env_pts, sus, fadeout, vib


def build_instrument(bank, bname, notes, part, tempo, bits, rate):
    bi = bank["instruments"][bname]
    sub, keymap = choose_zones(bi["zones"], notes)
    samples = []
    peak = 1e-9
    for z in sub:
        x, sr = sf.read(os.path.join(BANK_DIR, z["file"]), dtype="float64")
        zr = z["rate"]
        loop = (z["loop_start"], z["loop_start"] + z["loop_len"]) if z["loop_len"] else None
        if zr > rate * 1.01:
            x, zr, ls, ll = dsp.resample_sample(x, zr, rate, loop)
        else:
            ls, ll = (loop[0], loop[1] - loop[0]) if loop else (0, 0)
        x = x * z["gain"]
        peak = max(peak, float(np.max(np.abs(x))))
        semis = 12 * math.log2(zr / 8363.0) + 60 - z["root"] + z["tune_cents"] / 100.0
        rel = math.floor(semis + 0.5)
        ft = max(-128, min(127, round((semis - rel) * 128)))
        samples.append(dict(data=x, ls=ls, ll=ll, rel=rel, ft=ft, name=z["sample_name"]))
    if part is not None and part.hot:
        # "hot" normalisation: the 99.7th percentile of |x| goes to 0.9 and the few attack peaks above
        # it are soft-clipped (tanh), so sustained horn/brass/string tones sit louder at the same volume
        ref = max(float(np.percentile(np.abs(np.concatenate([s["data"] for s in samples])), 99.7)), 1e-9)
        for s in samples:
            y = s["data"] * (0.9 / ref)
            over = np.abs(y) > 0.8
            y[over] = np.sign(y[over]) * (0.8 + 0.19 * np.tanh((np.abs(y[over]) - 0.8) / 0.19))
            s["data"] = y
    else:
        for s in samples:
            s["data"] = s["data"] * (0.97 / peak)
    env = dict(bi["env"])
    env.update(part.env if part else {})
    pts, sus, fade = envelope(env, tempo, part.oneshot if part else False)
    return XMInst(bname, samples, keymap, pts, sus, fade, part.vib if part else (0, 0, 0, 0))


# ----------------------------------------------------------------------------- XM writer

def _name(s, n):
    b = s.encode("ascii", "replace")[:n]
    return b + b"\0" * (n - len(b))


def _pcm(x, bits):
    x = np.clip(x, -1, 1)
    if bits == 16:
        q = np.round(x * 32767).astype(np.int32)
        return (np.diff(q, prepend=0).astype(np.int16)).astype("<i2").tobytes()
    rng = np.random.default_rng(7)
    dither = rng.uniform(-0.5, 0.5, len(x)) + rng.uniform(-0.5, 0.5, len(x))
    q = np.clip(np.round(x * 127 + dither * 0.5), -128, 127).astype(np.int16)
    return (np.diff(q, prepend=0) & 0xFF).astype(np.uint8).tobytes()


def _pack(rows):
    out = bytearray()
    for row in rows:
        for c in row:
            note, ins, vol, fx, par = c
            fields = [(1, note), (2, ins), (4, vol), (8, fx), (16, par)]
            mask = 0
            for bit, v in fields:
                if v:
                    mask |= bit
            if mask == 31:
                out += bytes(c)
            else:
                out.append(0x80 | mask)
                for bit, v in fields:
                    if mask & bit:
                        out.append(v)
    return bytes(out)


def write_xm(title, nch, patterns, orders, restart, insts, tempo, bits):
    out = bytearray()
    out += b"Extended Module: " + _name(title, 20) + b"\x1a" + _name("Octabrix scoregen", 20)
    out += struct.pack("<HI", 0x0104, 276)
    out += struct.pack("<8H", len(orders), restart, nch, len(patterns), len(insts), 1, 6, tempo)
    out += bytes(orders) + bytes(256 - len(orders))
    for rows in patterns:
        data = _pack(rows)
        out += struct.pack("<IBHH", 9, 0, len(rows), len(data)) + data
    for ins in insts:
        hdr = bytearray()
        hdr += _name(ins.name, 22) + b"\0" + struct.pack("<H", len(ins.samples)) + struct.pack("<I", 40)
        hdr += bytes(ins.keymap)
        env = ins.env_pts
        hdr += b"".join(struct.pack("<HH", t, v) for t, v in env) + bytes(4 * (12 - len(env)))
        hdr += bytes(48)
        hdr += bytes([len(env), 0, ins.sus, 0, 0, 0, 0, 0, 1 | 2, 0])
        vt, vsw, vd, vr = ins.vib
        hdr += bytes([vt, vsw, vd, vr])
        hdr += struct.pack("<HH", ins.fadeout, 0)
        hdr += bytes(263 - 4 - len(hdr))
        out += struct.pack("<I", 263) + hdr
        pcms = []
        for s in ins.samples:
            pcm = _pcm(s["data"], bits)
            w = 2 if bits == 16 else 1
            ltype = (1 if s["ll"] else 0) | (16 if bits == 16 else 0)
            out += struct.pack("<IIIBbBBbB", len(pcm), s["ls"] * w, s["ll"] * w, 64, s["ft"], ltype, 128, s["rel"], 0)
            out += _name(s["name"], 22)
            pcms.append(pcm)
        for pcm in pcms:
            out += pcm
    return bytes(out)


# ----------------------------------------------------------------------------- arrangement

def channel_plan(sc):
    """part -> list of channel groups: [voice][slot] channel numbers; plus echo channel."""
    chans = {}
    n = 0
    names = []
    for p in sc.parts.values():
        if p.share:
            continue
        groups = []
        for v in range(p.voices):
            slots = []
            for _ in range(2 if p.alt else 1):
                slots.append(n)
                names.append(f"{p.name}{v + 1}")
                n += 1
            groups.append(slots)
        chans[p.name] = {"voices": groups, "echo": None}
        if p.echo:
            chans[p.name]["echo"] = n
            names.append(f"{p.name}-echo")
            n += 1
    for p in sc.parts.values():
        if p.share:
            chans[p.name] = {"voices": chans[p.share]["voices"], "echo": None}
    if n > 32:
        raise S.ScoreError(f"needs {n} channels, XM allows 32")
    if n % 2:
        names.append("spare")
        n += 1
    return chans, n, names


def pan_byte(p):
    return max(0, min(255, 128 + int(round(p * 2))))


def build_patterns(sc, chans, nch, inst_index, solo=None):
    tempo = int(sc.header["tempo"])
    patterns = []
    sec_index = {}
    # alternating-channel parts: start each section on the slot the previous section (in play order)
    # did not end on, so a chord change at a section boundary still gets a release overlap
    start_slot, last_slot = {}, {}
    for sname in sc.order:
        sec = sc.sections[sname]
        for pname, plan in chans.items():
            for vi, slots in enumerate(plan["voices"]):
                key = (sname, pname, vi)
                if key in start_slot:
                    continue
                evs = (sec.events.get(pname) or [[]] * (vi + 1))
                evs = evs[vi] if vi < len(evs) else []
                start_slot[key] = (last_slot.get((pname, vi), -1) + 1) % len(slots)
                if evs:
                    last_slot[(pname, vi)] = (start_slot[key] + len(evs) - 1) % len(slots)
    for sname, sec in sc.sections.items():
        rows = [[[0, 0, 0, 0, 0] for _ in range(nch)] for _ in range(sec.rows)]
        used = set()

        def put(r, ch, note, ins=0, vol=0, fx=0, par=0):
            if r >= sec.rows:
                return
            c = rows[r][ch]
            if note == KEY_OFF and c[0]:
                return                       # a note (or key-off) already sits here
            c[0] = note
            c[1], c[2] = ins, vol
            if fx or par:
                c[3], c[4] = fx, par

        for pname, part in sc.parts.items():
            plan = chans[pname]
            muted = solo is not None and pname != solo
            ins = inst_index[pname]
            voices = sec.events.get(pname)
            tie = sec.ties.get(pname, False)
            for vi, slots in enumerate(plan["voices"]):
                evs = voices[vi] if voices and vi < len(voices) else []
                first = evs[0].row if evs else sec.rows
                if not part.oneshot and not tie and first > 0 and not part.share:
                    for ch in slots:
                        put(0, ch, KEY_OFF)          # layer exits / rests at the section start
                if muted:
                    continue
                k0 = start_slot.get((sname, pname, vi), 0)
                for k, e in enumerate(evs):
                    ch = slots[(k + k0) % len(slots)]
                    other = slots[(k + k0 + 1) % len(slots)] if len(slots) > 1 else None
                    vol = max(1, min(64, round(part.vol * e.vel / 64)))
                    midi = e.midi if e.midi >= 0 else part._drum_key
                    xn = midi - 11
                    if not 1 <= xn <= 96:
                        raise S.ScoreError(f"{pname}: note {midi} outside XM range")
                    fx, par = (8, pan_byte(part.pan)) if part.pan else (0, 0)
                    if e.roll:
                        for r in range(e.row, e.row + e.dur):
                            frac = (r - e.row + 1) / e.dur
                            rv = max(1, round(vol * (0.35 + 0.65 * frac)))
                            put(r, ch, xn, ins, 0x10 + rv, 0x0E, 0x93)
                    else:
                        put(e.row, ch, xn, ins, 0x10 + vol, fx, par)
                    if other is not None:
                        put(e.row, other, KEY_OFF)
                    end = e.row + e.dur
                    nxt = evs[k + 1].row if k + 1 < len(evs) else None
                    if not part.oneshot and (nxt is None or nxt > end):
                        put(end, ch, KEY_OFF)
            if plan["echo"] is not None:
                d, f, epan = part.echo
                ech = plan["echo"]
                put(0, ech, KEY_OFF)
                evs = voices[0] if voices and not muted else []
                for k, e in enumerate(evs):
                    vol = max(1, round(part.vol * e.vel / 64 * f))
                    put(e.row + d, ech, e.midi - 11, ins, 0x10 + vol, 8, pan_byte(epan))
                    nxt = evs[k + 1].row if k + 1 < len(evs) else None
                    if not part.oneshot and (nxt is None or nxt > e.row + e.dur):
                        put(e.row + e.dur + d, ech, KEY_OFF)
        if sname == sc.order[0] and "gain" in sc.header:
            g = int(sc.header["gain"])
            # global volume on a channel/effect slot that is free in row 0
            for ch in range(nch - 1, -1, -1):
                if not rows[0][ch][3]:
                    rows[0][ch][3], rows[0][ch][4] = 0x10, g
                    break
        sec_index[sname] = len(patterns)
        patterns.append(rows)
    return patterns, sec_index


def compile_score(path, solo=None):
    with open(path, encoding="utf8") as f:
        sc = S.parse(f.read())
    bank = load_bank()
    tempo = int(sc.header["tempo"])
    bits, rate = (int(x) for x in sc.header.get("quality", "16 22050").split())
    chans, nch, cnames = channel_plan(sc)
    mix = float(sc.header.get("mix", 1.0))          # scales every part volume (capped at 64)
    for part in sc.parts.values():
        part.vol = max(1, min(64, round(part.vol * mix)))
    # notes used per part (to choose zones)
    insts, inst_index = [], {}
    by_bank = {}
    for pname, part in sc.parts.items():
        bi = bank["instruments"].get(part.inst)
        if bi is None:
            raise S.ScoreError(f"part {pname}: unknown bank instrument {part.inst}")
        part._drum_key = bi.get("drum_key") or 60
        notes = set()
        for sec in sc.sections.values():
            for v in sec.events.get(pname, []):
                notes |= {e.midi if e.midi >= 0 else part._drum_key for e in v}
        key = (part.inst, tuple(sorted(part.env.items())), part.vib, part.oneshot, part.hot)
        by_bank.setdefault(key, (part, set()))[1].update(notes)
        inst_index[pname] = key
    keys = list(by_bank)
    for key in keys:
        part, notes = by_bank[key]
        insts.append(build_instrument(bank, part.inst, notes, part, tempo, bits, rate))
    inst_index = {p: keys.index(k) + 1 for p, k in inst_index.items()}
    patterns, sec_index = build_patterns(sc, chans, nch, inst_index, solo)
    orders = [sec_index[o] for o in sc.order]
    restart = sc.order.index(sc.header["restart"]) if "restart" in sc.header else 0
    data = write_xm(sc.header.get("title", "untitled"), nch, patterns, orders, restart, insts, tempo, bits)
    return sc, data, dict(channels=cnames, nch=nch, orders=orders, restart=restart, chans=chans)


def plan_json(sc, info):
    tempo = int(sc.header["tempo"])
    out = dict(title=sc.header.get("title"), tempo=tempo, key=sc.header.get("key"),
               quality=sc.header.get("quality"), order=sc.order, restart=sc.header.get("restart"),
               channels=info["channels"], parts={}, sections={})
    for pname, p in sc.parts.items():
        out["parts"][pname] = dict(inst=p.inst, vol=p.vol, pan=p.pan, voices=p.voices, alt=p.alt,
                                   echo=p.echo, oneshot=p.oneshot, share=p.share)
    for sname, sec in sc.sections.items():
        out["sections"][sname] = dict(
            bars=sec.bars, chords=sec.chords, ties={k: v for k, v in sec.ties.items() if v},
            parts={pn: [[(e.row, e.dur, e.midi, e.vel, e.roll) for e in v] for v in vs]
                   for pn, vs in sec.events.items()})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("score")
    ap.add_argument("-o", "--out")
    ap.add_argument("--plan")
    ap.add_argument("--solo")
    a = ap.parse_args()
    sc, data, info = compile_score(a.score, a.solo)
    name = os.path.splitext(os.path.basename(a.score))[0]
    out = a.out or os.path.join(REPO, "client", "public", "music", "original", name + ".xm")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "wb") as f:
        f.write(data)
    if a.plan:
        with open(a.plan, "w") as f:
            json.dump(plan_json(sc, info), f, indent=1)
    secs = sum(sc.sections[o].bars for o in sc.order) * 4 * 60 / int(sc.header["tempo"])
    print(f"{out}: {len(data)} bytes, {info['nch']} channels, {len(sc.order)} orders, {secs:.0f} s per pass")


if __name__ == "__main__":
    main()
