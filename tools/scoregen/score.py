"""Parser for scoregen text scores (format documented in README.md).

Produces a Score: header values, instrument parts, sections (bars, chord labels, per-part token
streams) and the order list. Token streams are expanded into per-voice note events with exact
row positions (1 row = one 16th note); every bar is checked to add up to 16 rows.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

UNIT = {"w": 16, "h": 8, "q": 4, "e": 2, "s": 1}
NOTE_RE = re.compile(r"^([A-Ga-g])([#b]?)(-?\d)$")
PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
GRID = {"X": 64, "x": 50, "o": 34, ".": 0, "-": 0}


class ScoreError(Exception):
    pass


def note_midi(s: str) -> int:
    m = NOTE_RE.match(s)
    if not m:
        raise ScoreError(f"bad note '{s}'")
    pc = PC[m.group(1).upper()] + {"#": 1, "b": -1, "": 0}[m.group(2)]
    return 12 * (int(m.group(3)) + 1) + pc          # C4 = 60


def parse_dur(s: str) -> int:
    total = 0
    for part in s.split("+"):
        mm = re.fullmatch(r"([whqes])(\.?)", part)
        if not mm:
            raise ScoreError(f"bad duration '{s}'")
        d = UNIT[mm.group(1)]
        if mm.group(2):
            d = d * 3 // 2
        total += d
    return total


@dataclass
class Part:
    name: str
    inst: str
    vol: int = 48
    pan: int = 0                 # -64..64
    voices: int = 1
    alt: bool = False            # two channels per voice, previous note released on the other
    hold: bool = False           # common tones of consecutive chords are held, not re-struck
    echo: tuple | None = None    # (delay_rows, volume_factor, pan)
    share: str | None = None     # play on another part's channel (hi-hat choke etc.)
    oneshot: bool = False        # drums: never key-off
    hot: bool = False            # percentile normalisation + soft clip of attack peaks (louder sustain)
    env: dict = field(default_factory=dict)   # attack/decay/sustain_db/release overrides (s / dB)
    vib: tuple = (0, 0, 0, 0)


@dataclass
class Event:
    row: int
    dur: int
    midi: int
    vel: int                     # 0..64 (relative to part volume)
    roll: bool = False


@dataclass
class Section:
    name: str
    bars: int
    chords: str = ""
    lines: dict = field(default_factory=dict)      # part -> token string
    events: dict = field(default_factory=dict)     # part -> [voice] -> [Event]
    ties: dict = field(default_factory=dict)       # part -> starts with tie (continue across boundary)

    @property
    def rows(self):
        return self.bars * 16


@dataclass
class Score:
    header: dict = field(default_factory=dict)
    parts: dict = field(default_factory=dict)
    sections: dict = field(default_factory=dict)
    order: list = field(default_factory=list)
    defs: dict = field(default_factory=dict)


def _kv(tokens):
    out = {}
    flags = set()
    for t in tokens:
        if "=" in t:
            k, v = t.split("=", 1)
            out[k] = v
        else:
            flags.add(t)
    return out, flags


def _expand_defs(text, defs, depth=0):
    if depth > 8:
        raise ScoreError("def recursion too deep")

    def rep(m):
        name, times = m.group(1), int(m.group(2) or 1)
        if name not in defs:
            raise ScoreError(f"undefined ${name}")
        return " ".join([_expand_defs(defs[name], defs, depth + 1)] * times)
    return re.sub(r"\$([A-Za-z_][A-Za-z0-9_]*)(?:\*(\d+))?", rep, text)


def parse(text: str) -> Score:
    sc = Score()
    cur = None
    for ln_no, raw in enumerate(text.splitlines(), 1):
        line = re.split(r"(?:^|\s)#(?=\s|$)", raw, maxsplit=1)[0].rstrip()   # "#" starts a comment; F#4 does not
        if not line.strip():
            continue
        try:
            words = line.split()
            head = words[0]
            if not raw[0].isspace():
                cur = None if head != "section" else cur
            if head == "section":
                cur = Section(words[1], int(words[2]))
                if cur.name in sc.sections:
                    raise ScoreError(f"duplicate section {cur.name}")
                sc.sections[cur.name] = cur
            elif head == "def":
                name, body = line[3:].split("=", 1)
                sc.defs[name.strip()] = body.strip()
            elif head == "inst":
                kv, flags = _kv(words[3:])
                p = Part(words[1], words[2], vol=int(kv.get("vol", 48)), pan=int(kv.get("pan", 0)),
                         voices=int(kv.get("voices", 1)), alt="alt" in flags, hold="hold" in flags,
                         share=kv.get("share"), oneshot="oneshot" in flags, hot="hot" in flags)
                if "echo" in kv:
                    d, f, pn = kv["echo"].split(",")
                    p.echo = (int(d), float(f), int(pn))
                for k in ("attack", "decay", "sustain_db", "release", "hold_s"):
                    if k in kv:
                        p.env[k] = float(kv[k])
                if "vib" in kv:
                    p.vib = tuple(int(x) for x in kv["vib"].split(","))
                sc.parts[p.name] = p
            elif head == "order":
                sc.order = words[1:]
            elif cur is not None and raw[0].isspace() and ":" in line:
                name, body = line.strip().split(":", 1)
                name = name.strip()
                body = body.strip().strip("|").strip()
                if name == "chords":
                    cur.chords = (cur.chords + " | " + body.strip()) if cur.chords else body.strip()
                else:
                    if name not in sc.parts:
                        raise ScoreError(f"unknown part '{name}'")
                    cur.lines[name] = (cur.lines.get(name, "") + " | " + body.strip()) if name in cur.lines else body.strip()
            else:
                sc.header[head] = " ".join(words[1:])
        except ScoreError as e:
            raise ScoreError(f"line {ln_no}: {e}") from None
    for s in sc.sections.values():
        for pname, body in s.lines.items():
            try:
                s.events[pname], s.ties[pname] = expand(_expand_defs(body, sc.defs), sc.parts[pname], s.bars)
            except ScoreError as e:
                raise ScoreError(f"section {s.name}, part {pname}: {e}") from None
    for o in sc.order:
        if o not in sc.sections:
            raise ScoreError(f"order names unknown section {o}")
    return sc


TOKEN_RE = re.compile(r"\[[^\]]*\][^\s|]*|fig\([^)]*\)|\||[^\s|]+")


def expand(body: str, part: Part, bars: int):
    """Token string -> per-voice event lists. Returns (voices, starts_with_tie)."""
    voices = [[] for _ in range(max(1, part.voices))]
    row = 0
    bar_start = 0
    bar_no = 0
    vel = 64
    fig = None
    starts_tie = False
    last = []          # events struck most recently (for ties)
    toks = TOKEN_RE.findall(body)

    def bar_check():
        nonlocal bar_start, bar_no
        if row - bar_start != 16:
            raise ScoreError(f"bar {bar_no + 1} has {row - bar_start} sixteenths, expected 16")
        bar_start = row
        bar_no += 1

    grid_mode = all(re.fullmatch(r"[Xxo.\-]+", t) or t == "|" for t in toks) and toks
    if grid_mode:
        for t in toks:
            if t == "|":
                continue
            if len(t) != 16:
                raise ScoreError(f"drum bar '{t}' must have 16 steps")
            for i, ch in enumerate(t):
                if GRID[ch]:
                    voices[0].append(Event(row + i, 1, -1, GRID[ch]))
            row += 16
        if row != bars * 16:
            raise ScoreError(f"{row // 16} drum bars, section has {bars}")
        return voices, False

    for t in toks:
        if t == "|":
            bar_check()
            continue
        if t.startswith("fig("):
            inner = t[4:-1].strip()
            if not inner:
                fig = None
            else:
                rate, idx = inner.split(":")
                fig = (parse_dur(rate.strip()), [int(x) for x in idx.split()])
            continue
        if re.fullmatch(r"v\d+", t):
            vel = int(t[1:])
            continue
        mods = t.split("!")
        core, flags = mods[0], set(mods[1:])
        accent = None
        if "@" in core:
            core, a = core.split("@")
            accent = int(a)
        v = accent if accent is not None else vel
        if core.startswith("["):
            close = core.index("]")
            notes = [note_midi(n) for n in core[1:close].split()]
            dur = parse_dur(core[close + 1:])
        else:
            mm = re.fullmatch(r"([rR~]|[A-Ga-g][#b]?-?\d)(.+)", core)
            if not mm:
                raise ScoreError(f"bad token '{t}'")
            what, dur = mm.group(1), parse_dur(mm.group(2))
            if what in ("r", "R"):
                notes = []
            elif what == "~":
                if row == 0:
                    starts_tie = True
                for e in last:
                    e.dur += dur
                row += dur
                if row - bar_start > 16:
                    raise ScoreError(f"bar {bar_no + 1} overflows at token '{t}'")
                continue
            else:
                notes = [note_midi(what)]
        if row - bar_start + dur > 16:
            raise ScoreError(f"bar {bar_no + 1} overflows at token '{t}'")
        last = []
        if notes and fig and len(notes) > 1:
            step, idx = fig
            k = 0
            for r0 in range(row, row + dur, step):
                i = idx[k % len(idx)] - 1
                n = notes[i % len(notes)] + 12 * (i // len(notes))
                e = Event(r0, min(step, row + dur - r0), n, v)
                voices[0].append(e)
                last = [e]
                k += 1
        else:
            if len(notes) > len(voices):
                raise ScoreError(f"chord {notes} has more notes than voices={len(voices)}")
            for vi, n in enumerate(notes):
                e = Event(row, dur, n, v, roll="roll" in flags)
                prev = voices[vi][-1] if voices[vi] else None
                if (part.hold and prev and prev.midi == n and prev.row + prev.dur == row
                        and not prev.roll and "strike" not in flags):
                    prev.dur += dur          # common tone: keep sounding, no re-strike
                    last.append(prev)
                else:
                    voices[vi].append(e)
                    last.append(e)
        row += dur
    if row != bar_start:
        bar_check()
    if bar_no != bars:
        raise ScoreError(f"{bar_no} bars written, section has {bars}")
    return voices, starts_tie
