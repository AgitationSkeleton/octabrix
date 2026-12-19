"""Verification of written .xm files.

1. strict_structure(): independent byte-level walk of the XM layout (header size, every pattern's
   packed size decoded exactly, instrument/sample header sizes, sample lengths, loop bounds,
   no trailing or missing bytes).
2. roundtrip(): parse with modfile.read_xm and compare every cell with the in-memory Song.
3. openmpt_check(): optional, load/render with the official openmpt123 if available.
"""
from __future__ import annotations

import os
import re
import struct
import subprocess
import wave

import numpy as np

from . import modfile
from .xm import KEY_OFF, Song


class XMError(Exception):
    pass


def strict_structure(data: bytes) -> dict:
    def need(cond, msg):
        if not cond:
            raise XMError(msg)
    need(data[:17] == b"Extended Module: ", "bad id")
    need(data[37] == 0x1A, "missing 0x1A")
    ver = struct.unpack_from("<H", data, 58)[0]
    need(ver == 0x0104, f"version {ver:#x}")
    hsize = struct.unpack_from("<I", data, 60)[0]
    need(hsize == 276, f"header size {hsize}")
    songlen, restart, nch, npat, nins, flags, speed, bpm = struct.unpack_from("<8H", data, 64)
    need(1 <= songlen <= 256 and restart < songlen, "song length/restart")
    need(2 <= nch <= 32 and nch % 2 == 0, "channels")
    need(1 <= speed <= 31 and 32 <= bpm <= 255, "speed/bpm")
    orders = data[80:80 + songlen]
    need(all(o < npat for o in orders), "order references missing pattern")
    p = 60 + hsize
    for pi in range(npat):
        phl, ptype, rows, psize = struct.unpack_from("<IBHH", data, p)
        need(phl == 9 and ptype == 0 and 1 <= rows <= 256, f"pattern {pi} header")
        q, end = p + phl, p + phl + psize
        cells = 0
        while q < end:
            b = data[q]; q += 1
            if b & 0x80:
                fields = [(b >> i) & 1 for i in range(5)]
                vals = data[q:q + sum(fields)]
                q += sum(fields)
                note = vals[0] if fields[0] else 0
            else:
                note = b
                vals = data[q:q + 4]; q += 4
            need(note <= 97, f"pattern {pi}: note {note}")
            cells += 1
        need(q == end, f"pattern {pi}: packed data overrun")
        need(cells == rows * nch, f"pattern {pi}: {cells} cells != {rows}x{nch}")
        p = end
    for ii in range(nins):
        isize = struct.unpack_from("<I", data, p)[0]
        nsmp = struct.unpack_from("<H", data, p + 27)[0]
        need(isize >= 29, f"instrument {ii} size")
        if nsmp == 0:
            p += isize; continue
        need(isize >= 243, f"instrument {ii} size {isize}")
        shsize = struct.unpack_from("<I", data, p + 29)[0]
        need(shsize == 40, "sample header size")
        nvol = data[p + 225]
        vtype = data[p + 233]
        need(nvol <= 12, "vol env points")
        if vtype & 1:
            need(nvol >= 2, "enabled envelope with <2 points")
            ticks = [struct.unpack_from("<H", data, p + 129 + 4 * i)[0] for i in range(nvol)]
            need(all(a < b for a, b in zip(ticks, ticks[1:])), "env ticks not increasing")
            vals = [struct.unpack_from("<H", data, p + 131 + 4 * i)[0] for i in range(nvol)]
            need(all(v <= 64 for v in vals), "env value > 64")
            if vtype & 2:
                need(data[p + 227] < nvol, "sustain point out of range")
        q = p + isize
        lens = []
        for s in range(nsmp):
            ln, ls, ll, vol, ft, typ, pan, rel, res = struct.unpack_from("<IIIBbBBbB", data, q)
            need(vol <= 64, "sample volume")
            if typ & 16:
                need(ln % 2 == 0 and ls % 2 == 0 and ll % 2 == 0, "16-bit sample odd length")
            if typ & 3:
                need(ll > 0 and ls + ll <= ln, f"instrument {ii}: loop beyond sample end")
            lens.append(ln)
            q += 40
        q += sum(lens)
        p = q
    need(p == len(data), f"file length mismatch: parsed {p}, file {len(data)}")
    return {"patterns": npat, "instruments": nins, "orders": songlen, "channels": nch, "bytes": len(data)}


def roundtrip(song: Song, data: bytes) -> int:
    m = modfile.read_xm(data)
    if m.num_channels != song.channels or len(m.patterns) != len(song.patterns) or m.orders != song.orders:
        raise XMError("roundtrip: header mismatch")
    n = 0
    for pi, (a, b) in enumerate(zip(song.patterns, m.patterns)):
        for r, (ra, rb) in enumerate(zip(a, b)):
            for c, (ca, cb) in enumerate(zip(ra, rb)):
                exp = None if ca.note == 0 else (modfile.NOTE_OFF if ca.note == KEY_OFF else ca.note - 1 + 12)
                if cb.note != exp or (cb.ins or 0) != ca.ins:
                    raise XMError(f"roundtrip: pattern {pi} row {r} ch {c} note/ins")
                if ca.vol and cb.vol != ca.vol - 0x10:
                    raise XMError(f"roundtrip: pattern {pi} row {r} ch {c} volume")
                n += 1
    return n


def find_openmpt123() -> str | None:
    env = os.environ.get("OPENMPT123")
    if env and os.path.isfile(env):
        return env
    here = os.path.dirname(os.path.abspath(__file__))
    cand = os.path.normpath(os.path.join(here, "..", "..", "openmpt-dl", "ex", "openmpt123", "amd64", "openmpt123.exe"))
    return cand if os.path.isfile(cand) else None


def openmpt_info(exe: str, path: str) -> dict:
    r = subprocess.run([exe, "--info", "--banner", "0", path], capture_output=True, text=True, timeout=60)
    out = r.stdout + r.stderr
    info = {"returncode": r.returncode}
    for key in ("Type", "Tracker", "Title", "Duration", "Channels", "Orders", "Patterns", "Instruments", "Samples"):
        mm = re.search(rf"^{key}\.*:\s*(.*)$", out, re.M)
        if mm:
            info[key.lower()] = mm.group(1).strip()
    for w in re.findall(r"^.*(?:warning|error).*$", out, re.M | re.I):
        info.setdefault("messages", []).append(w.strip())
    return info


def openmpt_render(exe: str, path: str, wav_path: str, rate: int = 44100) -> dict:
    """Render with openmpt123 to 16-bit WAV, then measure it."""
    out_dir = os.path.dirname(wav_path)
    tmp_in = path
    r = subprocess.run([exe, "--render", "--force", "--banner", "0", "--no-float", "--samplerate", str(rate),
                        "--output-type", "wav", tmp_in], capture_output=True, text=True, timeout=600)
    produced = tmp_in + ".wav"
    if r.returncode != 0 or not os.path.exists(produced):
        raise XMError(f"openmpt123 render failed: {r.stdout[-400:]} {r.stderr[-400:]}")
    os.makedirs(out_dir, exist_ok=True)
    os.replace(produced, wav_path)
    return wav_stats(wav_path)


def wav_stats(path: str) -> dict:
    with wave.open(path, "rb") as w:
        n, ch, sr, sw = w.getnframes(), w.getnchannels(), w.getframerate(), w.getsampwidth()
        a = np.frombuffer(w.readframes(n), dtype="<i2").astype(np.float64).reshape(-1, ch) / 32768
    mono = a.mean(axis=1)
    sec = len(mono) / sr
    rms_db = 20 * np.log10(np.sqrt(np.mean(mono ** 2)) + 1e-12)
    peak = float(np.max(np.abs(a)))
    clip = float(np.mean(np.abs(a) >= 0.999))
    # silence check per 2-second block (ignore final 3 s tail)
    blk = sr * 2
    silent = 0
    for i in range(0, max(0, len(mono) - 3 * sr), blk):
        if np.sqrt(np.mean(mono[i:i + blk] ** 2)) < 10 ** (-60 / 20):
            silent += 1
    side = (a[:, 0] - a[:, 1]) if ch == 2 else np.zeros(1)
    width = float(np.sqrt(np.mean(side ** 2)) / (np.sqrt(np.mean(mono ** 2)) + 1e-12))
    return {"seconds": round(sec, 2), "rate": sr, "channels": ch, "rms_dbfs": round(float(rms_db), 1),
            "peak": round(peak, 3), "clipped_fraction": round(clip, 6), "silent_2s_blocks": silent,
            "stereo_side_to_mid": round(width, 3)}
