"""Seeded procedural composer producing original tracker pieces.

The composer is rule-based. The style profile (aggregate statistics from tools/trackergen/
profiles/aggregate.json) only tunes *distributions*: melodic interval weights, chord-transition
weights (bigrams), groove position probabilities, echo delay, effect-usage rates, section
density curve. No sequence from any reference is available to it, so it cannot reproduce one.

Song model: 64-row patterns = 4 bars of 16 rows (4 rows per beat). Sections: intro, A, B,
bridge, A', outro, expressed as an XM order list with pattern reuse and a restart point.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

import numpy as np

from . import synth, timbre_synth
from .xm import KEY_OFF, Song, XCell, midi_to_xm

timbre_synth.register()

ROWS = 64
BAR = 16

MODES = {
    "aeolian": [0, 2, 3, 5, 7, 8, 10],
    "dorian": [0, 2, 3, 5, 7, 9, 10],
    "ionian": [0, 2, 4, 5, 7, 9, 11],
    "mixolydian": [0, 2, 4, 5, 7, 9, 10],
    "lydian": [0, 2, 4, 6, 7, 9, 11],
}
_ROOT = {"I": 0, "bII": 1, "II": 2, "bIII": 3, "III": 4, "IV": 5, "#IV": 6, "V": 7, "bVI": 8,
         "VI": 9, "bVII": 10, "VII": 11}
_QUAL = {"maj": (0, 4, 7), "min": (0, 3, 7), "dim": (0, 3, 6), "sus4": (0, 5, 7), "sus2": (0, 2, 7)}

# Generic functional-harmony priors (textbook common practice / pop-modal usage), per mode family.
PRIOR = {
    "minor": {
        "I:min": {"bVI:maj": 3, "bVII:maj": 3, "IV:min": 2, "bIII:maj": 1.5, "V:maj": 1, "V:min": 0.8},
        "bVI:maj": {"bVII:maj": 3, "IV:min": 1.5, "bIII:maj": 1.5, "I:min": 1.5, "V:maj": 1},
        "bVII:maj": {"I:min": 3, "bIII:maj": 2, "bVI:maj": 1.2, "IV:min": 0.6},
        "IV:min": {"I:min": 2, "V:maj": 2, "bVII:maj": 2, "bVI:maj": 1},
        "V:maj": {"I:min": 3.5, "bVI:maj": 1.5},
        "V:min": {"bVI:maj": 2, "I:min": 1.5, "IV:min": 1},
        "bIII:maj": {"bVI:maj": 2, "bVII:maj": 2, "IV:min": 1.5, "I:min": 1},
    },
    "major": {
        "I:maj": {"IV:maj": 3, "V:maj": 2.5, "VI:min": 2.5, "II:min": 1.5, "III:min": 0.6, "bVII:maj": 0.5},
        "IV:maj": {"V:maj": 3, "I:maj": 2.5, "II:min": 1, "VI:min": 1},
        "V:maj": {"I:maj": 3.5, "VI:min": 2, "IV:maj": 1.2},
        "VI:min": {"IV:maj": 3, "II:min": 2, "V:maj": 1.5, "III:min": 0.8},
        "II:min": {"V:maj": 3.5, "IV:maj": 1},
        "III:min": {"VI:min": 2.5, "IV:maj": 2},
        "bVII:maj": {"I:maj": 2.5, "IV:maj": 2},
    },
}


@dataclass
class Style:
    """Distributions the composer samples from (defaults are generic; profile refines)."""
    lead_intervals: dict = field(default_factory=lambda: {
        -7: 2, -5: 4, -4: 3, -3: 7, -2: 14, -1: 6, 0: 6, 1: 6, 2: 14, 3: 7, 4: 3, 5: 5, 7: 3, 12: 1, -12: 1})
    transition_weights: dict = field(default_factory=dict)
    groove: dict = field(default_factory=dict)
    echo_delay: int = 3
    fx_rate: dict = field(default_factory=dict)
    density_curve: list = field(default_factory=lambda: [0.45, 0.9, 0.95, 1.0, 1.0, 0.95, 0.8, 0.95, 0.85, 0.6])
    use_8bit: bool = True


def load_style(profile_path: str | None) -> Style:
    st = Style()
    if not profile_path or not os.path.exists(profile_path):
        return st
    with open(profile_path, encoding="utf-8") as fh:
        p = json.load(fh)
    lead = p.get("roles", {}).get("lead") or p.get("roles", {}).get("counter")
    if lead and "interval_hist" in lead:
        ih = {}
        for k, v in lead["interval_hist"].items():
            if k.startswith(("<", ">")):
                continue
            iv = int(k)
            if abs(iv) <= 12:
                ih[iv] = v
        # The references' repeat ratio is inflated by echo/ornament channels; damp unisons and
        # blend with the generic prior so the line stays singable.
        if 0 in ih:
            ih[0] *= 0.25
        tot = sum(ih.values()) or 1
        gen = st.lead_intervals
        gtot = sum(gen.values())
        st.lead_intervals = {k: 0.5 * ih.get(k, 0) / tot + 0.5 * gen.get(k, 0) / gtot for k in set(ih) | set(gen)}
    tw = p.get("harmony", {}).get("transition_weights", {})
    st.transition_weights = tw
    st.groove = {k: v["position_probability_16"] for k, v in p.get("groove", {}).items()}
    dh = p.get("echo", {}).get("delay_rows_hist", {})
    if dh:
        st.echo_delay = int(max(dh.items(), key=lambda kv: kv[1])[0])
    st.fx_rate = p.get("effects", {}).get("per_1000_rows_mean", {})
    dc = p.get("structure", {}).get("density_curve_mean")
    if dc and len(dc) == 10:
        m = max(dc)
        st.density_curve = [round(x / m, 3) for x in dc]
    bits = p.get("samples", {}).get("bits_hist", {})
    st.use_8bit = bits.get("8", 1) >= bits.get("16", 0)
    return st


# ---------------------------------------------------------------------------------------------
# Role presets: instrumentation, tempo, mode, part behaviour
# ---------------------------------------------------------------------------------------------
ROLE_PRESETS = {
    "heroic": dict(
        title="Octabrix Theme", bpm=108, mode="aeolian", family="minor", tonic_choices=[2, 4, 7, 9],
        lead="brass", counter="strings", arp="pluck", pad="strings", bass="sawbass",
        drums=dict(kick="kick", snare="snare", hat="hat", perc="tom", crash="crash"),
        lead_register=(62, 81), density=0.55, swing=0, arp_effect=False,
        sections=["intro", "A", "B", "A2", "bridge", "B2", "outro"]),
    "explore": dict(
        title="Octabrix Explore", bpm=92, mode="dorian", family="minor", tonic_choices=[2, 4, 9],
        lead="flute", counter="bell", arp="pluck", pad="glasspad", bass="subbass",
        drums=dict(kick="kick", snare="clap", hat="shaker", perc="tom", crash="crash"),
        lead_register=(64, 84), density=0.4, swing=0, arp_effect=False,
        sections=["intro", "intro2", "A", "B", "bridge", "A2", "outro"]),
    "action": dict(
        title="Octabrix Brickbattle", bpm=140, mode="aeolian", family="minor", tonic_choices=[0, 4, 5, 9],
        lead="sawlead", counter="square", arp="square", pad="strings", bass="sawbass",
        drums=dict(kick="kick", snare="snare", hat="hat", perc="openhat", crash="crash"),
        lead_register=(64, 86), density=0.7, swing=0, arp_effect=True,
        sections=["intro", "A", "B", "bridge", "A2", "B2", "outro"]),
    "hangout": dict(
        title="Octabrix Hangout", bpm=100, mode="mixolydian", family="major", tonic_choices=[0, 5, 7, 10],
        lead="bell", counter="square", arp="pluck", pad="epiano", bass="subbass",
        drums=dict(kick="kick", snare="clap", hat="shaker", perc="hat", crash="openhat"),
        lead_register=(64, 83), density=0.45, swing=2, arp_effect=True,
        sections=["intro", "A", "B", "A2", "bridge", "A3", "outro"]),
}

# Reference-style presets: instrument sets are built from timbre descriptors (timbre_synth.py)
ROLE_PRESETS["fjords"] = dict(
    title="Octabrix Fjordlight", bpm=110, speed=6, mode="aeolian", family="minor", tonic_choices=[2, 9, 4],
    lead="fj_lead", counter="fj_strings", arp="fj_mallet", pad="fj_fifths", pad_layer="fj_strings",
    pad_mode="chordsample", choir="fj_choir", choir_register=64, bass="fj_strings", bass_register=43,
    drums=dict(kick="fj_tom", snare="fj_snare", hat="fj_hat", perc="fj_boom", crash="fj_swell"),
    lead_register=(64, 81), density=0.35, swing=0, arp_effect=False, arp_step=2, arp_register=60,
    vib=0x93, pad_vib=0x93, pan_sweep=True, echo_delay=0,
    pans=dict(pad1=0x20, pad2=0x70, pad3=0xD8, counter=0xC0, arp=0x40, lead=0x90),
    sections=["intro", "intro2", "A", "B", "A2", "bridge", "B2", "outro"],
    parts={
        "intro": dict(lead=0, counter=0, arp=0, pad=0.8, bass=0.6, drums=0, echo=0, choir=0),
        "intro2": dict(lead=0, counter=0.6, arp=0.6, pad=0.85, bass=0.7, drums=0, echo=0, choir=0),
        "A": dict(lead=1, counter=0.5, arp=0.7, pad=0.9, bass=0.8, drums=0.3, echo=0, choir=0),
        "B": dict(lead=1, counter=0.7, arp=0.8, pad=0.9, bass=0.9, drums=0.6, echo=0, choir=0.8),
        "A2": dict(lead=1, counter=0.8, arp=1, pad=1, bass=1, drums=0.8, echo=0, choir=1),
        "bridge": dict(lead=0, counter=0.9, arp=1, pad=0.9, bass=0.6, drums=0.3, echo=0, choir=1),
        "B2": dict(lead=1, counter=1, arp=1, pad=1, bass=1, drums=0.9, echo=0, choir=1),
        "outro": dict(lead=0.5, counter=0, arp=0.6, pad=0.9, bass=0.6, drums=0, echo=0, choir=0.8),
    })
ROLE_PRESETS["strategy"] = dict(
    title="Octabrix Grand Plan", bpm=128, speed=8, mode="aeolian", family="minor", tonic_choices=[0, 7, 5],
    lead="st_strings", counter="st_bell", arp="st_piano", pad="st_choir", choir="st_highpad", choir_register=72,
    hit="st_hit", bass="st_bass", bass_register=38, bass_porta=True,
    drums=dict(kick="st_kick", snare="st_timp", hat="st_hat", perc="st_shaker", crash="st_swell"),
    lead_register=(65, 84), density=0.5, swing=0, arp_effect=False, arp_step=1, arp_register=55,
    vib=0x63, echo_delay=3,
    sections=["intro", "A", "B", "bridge", "A2", "B2", "outro"],
    parts={
        "intro": dict(lead=0, counter=0, arp=0.6, pad=0.9, bass=0.6, drums=0.3, echo=0, choir=0.7),
        "A": dict(lead=1, counter=0, arp=1, pad=0.7, bass=0.9, drums=0.8, echo=1, choir=0),
        "B": dict(lead=1, counter=0.8, arp=1, pad=0.9, bass=1, drums=0.9, echo=1, choir=0.7),
        "bridge": dict(lead=0, counter=0.9, arp=1, pad=0.9, bass=0.6, drums=0.4, echo=0, choir=1),
        "A2": dict(lead=1, counter=0.7, arp=1, pad=1, bass=1, drums=1, echo=1, choir=0.8),
        "B2": dict(lead=1, counter=1, arp=1, pad=1, bass=1, drums=1, echo=1, choir=1),
        "outro": dict(lead=0.5, counter=0, arp=0.7, pad=0.9, bass=0.6, drums=0.3, echo=1, choir=0.8),
    })

# Section -> which parts play and at what intensity (0..1)
SECTION_PARTS = {
    "intro":  dict(lead=0, counter=0, arp=0.6, pad=0.7, bass=0.5, drums=0.2, echo=0),
    "intro2": dict(lead=0, counter=0.6, arp=0.8, pad=0.8, bass=0.7, drums=0.4, echo=0),
    "A":      dict(lead=1, counter=0, arp=0.5, pad=0.8, bass=0.9, drums=0.7, echo=1),
    "B":      dict(lead=1, counter=0.8, arp=0.7, pad=0.9, bass=1, drums=0.9, echo=1),
    "A2":     dict(lead=1, counter=0.7, arp=0.8, pad=1, bass=1, drums=1, echo=1),
    "A3":     dict(lead=1, counter=0.7, arp=0.6, pad=1, bass=1, drums=0.9, echo=1),
    "B2":     dict(lead=1, counter=1, arp=1, pad=1, bass=1, drums=1, echo=1),
    "bridge": dict(lead=0, counter=0.9, arp=1, pad=0.9, bass=0.6, drums=0.4, echo=0),
    "outro":  dict(lead=0.5, counter=0, arp=0.5, pad=0.9, bass=0.6, drums=0.3, echo=1),
}

CH = dict(lead=0, echo=1, counter=2, arp=3, pad1=4, pad2=5, pad3=6, bass=7, kick=8, snare=9, hat=10, perc=11)
NCH = 12
CH_PAN = dict(lead=0x80, echo=0x30, counter=0xB8, arp=0x58, pad1=0x50, pad2=0x80, pad3=0xB0, bass=0x80,
              kick=0x80, snare=0x78, hat=0xA8, perc=0x60)


def _deg_quality(mode, root_pc):
    sc = MODES[mode]
    if root_pc not in sc:
        return None
    i = sc.index(root_pc)
    third = (sc[(i + 2) % 7] - root_pc) % 12
    fifth = (sc[(i + 4) % 7] - root_pc) % 12
    if third == 4 and fifth == 7:
        return "maj"
    if third == 3 and fifth == 7:
        return "min"
    if third == 3 and fifth == 6:
        return "dim"
    return None


class Composer:
    def __init__(self, role: str, seed: int, style: Style, **overrides):
        self.role = role
        self.P = {**ROLE_PRESETS[role], **overrides}
        self.rng = np.random.default_rng(seed)
        self.style = style
        self.tonic = int(self.rng.choice(self.P["tonic_choices"]))
        if "tonic" in self.P:
            self.tonic = int(self.P["tonic"])
        self.CH, self.NCH, self.CH_PAN = dict(CH), NCH, dict(CH_PAN)
        if self.P.get("choir"):
            self.CH.update(choir1=12, choir2=13, choir3=14, hit=15)
            self.CH_PAN.update(choir1=0x38, choir2=0x80, choir3=0xC8, hit=0x80)
            self.NCH = 16
        self.CH_PAN.update(self.P.get("pans", {}))
        self.mode = self.P["mode"]
        self.scale = [(self.tonic + s) % 12 for s in MODES[self.mode]]
        self.inst_names = []
        self.ins_index = {}
        self.transitions = self._build_transitions()

    # ---------------- harmony ----------------
    def _build_transitions(self):
        fam = self.P["family"]
        tonic_label = "I:min" if fam == "minor" else "I:maj"
        prior = PRIOR[fam]
        T = {a: dict(b) for a, b in prior.items()}
        # blend in profile bigram weights, mapped onto chords that exist in this mode
        for key, w in self.style.transition_weights.items():
            try:
                a, b = key.split(">")
            except ValueError:
                continue
            a2, b2 = self._diatonic_label(a), self._diatonic_label(b)
            if not a2 or not b2 or a2 == b2 or a2 not in T:
                continue
            T[a2][b2] = T[a2].get(b2, 0) + 6.0 * w   # profile weights are fractions; scale to prior units
        for a in list(T):
            T[a] = {b: w for b, w in T[a].items() if b in T}
        self.tonic_label = tonic_label
        return T

    def _diatonic_label(self, label):
        deg, _q = label.split(":")
        if deg not in _ROOT:
            return None
        rpc = _ROOT[deg]
        q = _deg_quality(self.mode, rpc)
        if q is None or q == "dim":
            # allow the borrowed major V in minor family
            if self.P["family"] == "minor" and deg == "V":
                return "V:maj"
            return None
        return f"{deg}:{q}"

    def progression(self, n, start=None, end_on=None):
        cur = start or self.tonic_label
        seq = [cur]
        while len(seq) < n:
            opts = self.transitions.get(cur) or {self.tonic_label: 1}
            if len(seq) == n - 1 and end_on:
                # pick a chord that can move to end_on
                cands = {b: w for b, w in opts.items() if b == end_on or end_on in self.transitions.get(b, {})}
                if end_on in opts:
                    seq.append(end_on); break
                opts = cands or opts
            labels = list(opts)
            w = np.array([opts[x] for x in labels], dtype=float)
            cur = labels[int(self.rng.choice(len(labels), p=w / w.sum()))]
            seq.append(cur)
        return seq

    def chord_pcs(self, label):
        deg, q = label.split(":")
        root = (self.tonic + _ROOT[deg]) % 12
        return [(root + i) % 12 for i in _QUAL[q]], root

    # ---------------- helpers ----------------
    def ins(self, name):
        if name not in self.ins_index:
            self.inst_names.append(name)
            self.ins_index[name] = len(self.inst_names)
        return self.ins_index[name]

    def nearest(self, target, pcs):
        best = None
        for o in range(-12, 13):
            n = target + o
            if n % 12 in pcs and (best is None or abs(o) < abs(best - target)):
                best = n
        return best

    def snap_scale(self, n):
        return self.nearest(n, self.scale)

    # ---------------- melody ----------------
    def rhythm_bar(self, density, cadence=False):
        """Onset rows within one 16-row bar, as (row, length)."""
        if cadence:
            pick = self.rng.random()
            if pick < 0.5:
                return [(0, 12), (12, 4)] if self.rng.random() < 0.4 else [(0, 16)]
            return [(0, 6), (6, 2), (8, 8)]
        cells = []
        pos = 0
        # duration vocabulary in rows with weights depending on density
        vocab = [(2, 1.0 + 3 * density), (4, 3.0), (6, 1.2), (8, 1.6 - density), (3, 0.6 * density),
                 (1, 0.6 * density), (12, 0.4 * (1 - density))]
        while pos < BAR:
            lens = [v for v, w in vocab if pos + v <= BAR and w > 0]
            ws = np.array([w for v, w in vocab if pos + v <= BAR and w > 0])
            ln = int(self.rng.choice(lens, p=ws / ws.sum()))
            # keep dotted rhythms resolving onto the 8th grid
            if ln in (3, 1) and pos + ln < BAR and (pos + ln) % 2:
                ln2 = 1 if ln == 3 else 1
                cells.append((pos, ln)); pos += ln
                cells.append((pos, ln2)); pos += ln2
                continue
            cells.append((pos, ln))
            pos += ln
        # occasional rest at bar start of non-first bars handled by caller
        return cells

    def interval(self):
        iv = list(self.style.lead_intervals)
        w = np.array([self.style.lead_intervals[k] for k in iv], dtype=float)
        return int(iv[int(self.rng.choice(len(iv), p=w / w.sum()))])

    def phrase(self, chords_per_bar, register, density, motif=None, cadence_to=None, start_pitch=None):
        """4-bar phrase -> list of (row, length, midi). motif = (rhythm bars, interval list) to reuse."""
        lo, hi = register
        center = (lo + hi) // 2
        notes = []
        if motif is None:
            r1 = self.rhythm_bar(density)
            r2 = r1 if self.rng.random() < 0.55 else self.rhythm_bar(density)
            r3 = self.rhythm_bar(density * 1.15)
            rhythms = [r1, r2, r3, self.rhythm_bar(density, cadence=True)]
            ivs = [self.interval() for _ in range(64)]
        else:
            rhythms, ivs = motif
            rhythms = list(rhythms)
            # vary the last two bars
            rhythms[2] = self.rhythm_bar(density * 1.1) if self.rng.random() < 0.6 else rhythms[2]
            ivs = list(ivs)
            for k in range(len(ivs) // 2, len(ivs)):
                if self.rng.random() < 0.5:
                    ivs[k] = self.interval()
        p = start_pitch if start_pitch is not None else self.nearest(center, self.chord_pcs(chords_per_bar[0][0])[0])
        k = 0
        prev = p
        for b, rb in enumerate(rhythms):
            for j, (row, ln) in enumerate(rb):
                abs_row = b * BAR + row
                ch_i = min(len(chords_per_bar[b]) - 1, row // (BAR // len(chords_per_bar[b])))
                pcs, root = self.chord_pcs(chords_per_bar[b][ch_i])
                if k == 0 and b == 0:
                    n = p
                else:
                    iv = ivs[k % len(ivs)]
                    n = prev + iv
                    # gravity toward the centre, keep in range
                    if n > hi or (n > center + 7 and iv > 0 and self.rng.random() < 0.5):
                        n = prev - abs(iv) if abs(iv) else prev - 2
                    if n < lo or (n < center - 7 and iv < 0 and self.rng.random() < 0.5):
                        n = prev + abs(iv) if abs(iv) else prev + 2
                    n = min(hi, max(lo, n))
                    strong = row in (0, 8) or ln >= 6
                    n = self.nearest(n, pcs) if strong else self.snap_scale(n)
                if b == 3 and j == len(rb) - 1 and cadence_to:
                    tpcs, troot = self.chord_pcs(cadence_to)
                    n = self.nearest(n, [troot] if self.rng.random() < 0.6 else tpcs)
                n = min(hi, max(lo, n))
                notes.append((abs_row, ln, n))
                prev = n
                k += 1
        return notes, (rhythms, ivs)

    # ---------------- arrangement ----------------
    def compose(self):
        P = self.P
        fam_tonic = self.tonic_label
        # Two progressions (A, B) of 4 bars x 1-2 chords, plus bridge
        def bars(prog, split_last=True):
            out = [[c] for c in prog]
            if split_last and self.rng.random() < 0.5:
                out[-1] = [prog[-1], self.progression(2, start=prog[-1])[1]]
            return out
        progA1 = self.progression(4, start=fam_tonic)
        progA2 = progA1[:2] + self.progression(3, start=progA1[1], end_on=fam_tonic)[1:]
        bstart = self.rng.choice([l for l in self.transitions if l != fam_tonic])
        progB1 = self.progression(4, start=bstart)
        progB2 = self.progression(4, start=progB1[-1], end_on=fam_tonic)
        progBr = self.progression(4, start=self.rng.choice([l for l in self.transitions if l != fam_tonic]))
        harm = {"A": [bars(progA1, False), bars(progA2)], "B": [bars(progB1, False), bars(progB2)],
                "bridge": [bars(progBr, False), bars(self.progression(4, start=progBr[-1], end_on=fam_tonic), False)]}
        harm["intro"] = [[[fam_tonic]] * 2 + [[progA1[1]]] * 2, [[fam_tonic]] * 2 + [[progA1[-1]]] * 2]
        harm["outro"] = [[[progA1[2]], [progA1[1]], [fam_tonic], [fam_tonic]]]
        for s in ("A2", "A3"):
            harm[s] = harm["A"]
        harm["B2"] = harm["B"]
        harm["intro2"] = [harm["A"][0], harm["A"][1]]

        reg = P["lead_register"]
        dens = P["density"]
        # Main theme: antecedent + consequent (motif reuse)
        tA1, motif = self.phrase(harm["A"][0], reg, dens, cadence_to=harm["A"][0][3][-1])
        tA2, _ = self.phrase(harm["A"][1], reg, dens, motif=motif, cadence_to=fam_tonic, start_pitch=tA1[0][2])
        tB1, motB = self.phrase(harm["B"][0], (reg[0] + 2, reg[1] + 2), min(0.9, dens * 1.2), cadence_to=harm["B"][0][3][-1])
        tB2, _ = self.phrase(harm["B"][1], (reg[0] + 2, reg[1] + 2), min(0.9, dens * 1.2), motif=motB, cadence_to=fam_tonic)
        themes = {"A": [tA1, tA2], "B": [tB1, tB2]}
        # variation for A2/A3: same theme, ornamented later via effects / octave
        themes["A2"] = themes["A"]
        themes["A3"] = themes["A"]
        themes["B2"] = themes["B"]
        cadence_short, _ = self.phrase(harm["outro"][0], reg, dens * 0.6, cadence_to=fam_tonic, start_pitch=tA1[0][2])
        themes["outro"] = [cadence_short]

        patterns = []
        orders = []
        cache = {}
        nsec = len(P["sections"])
        for si, sec in enumerate(P["sections"]):
            hs = harm[sec]
            parts = dict(SECTION_PARTS[sec])
            parts.update(P.get("parts", {}).get(sec, {}))
            # apply profile density curve over song progress
            prog_bin = min(9, int(10 * si / nsec))
            dscale = 0.6 + 0.4 * self.style.density_curve[prog_bin]
            for pi_, hb in enumerate(hs):
                key = (sec, pi_)
                if key not in cache:
                    th = themes.get(sec, [None, None])
                    melody = th[pi_ % len(th)] if th and th[0] is not None else None
                    pat = self.render_pattern(sec, hb, parts, melody, dscale,
                                              first=(si == 0 and pi_ == 0),
                                              last_of_section=(pi_ == len(hs) - 1),
                                              final=(si == nsec - 1))
                    cache[key] = len(patterns)
                    patterns.append(pat)
                orders.append(cache[key])
        restart = len(harm["intro"]) if P["sections"][0] == "intro" else 0
        insts = [self._instrument(n) for n in self.inst_names]
        bpm = int(P["bpm"])
        song = Song(name=P["title"], channels=self.NCH, patterns=patterns, orders=orders, instruments=insts,
                    speed=P.get("speed", 6), bpm=bpm, restart=restart, channel_names=list(self.CH))
        meta = {"role": self.role, "tonic": self.tonic, "mode": self.mode, "bpm": bpm,
                "sections": P["sections"], "progressions": {"A": progA1 + progA2, "B": progB1 + progB2, "bridge": progBr},
                "instruments": [i.name for i in insts]}
        return song, meta

    def _instrument(self, name):
        inst = synth.build(name)
        if self.style.use_8bit and inst.bits == 16 and name not in ("strings", "glasspad") \
                and not name.startswith(("fj_", "st_")):
            inst = synth.Instrument(**{**inst.__dict__, "bits": 8})
        return inst

    # ---------------- pattern rendering ----------------
    def render_pattern(self, sec, hb, parts, melody, dscale, first, last_of_section, final):
        P = self.P
        g = [[XCell() for _ in range(self.NCH)] for _ in range(ROWS)]
        rng = self.rng
        fx_rate = self.style.fx_rate

        def put(chname, row, midi=None, ins=None, vol=None, fx=0, par=0, off=False):
            if not 0 <= row < ROWS:
                return
            c = g[row][self.CH[chname]]
            if off:
                c.note = KEY_OFF
            elif midi is not None:
                c.note = midi_to_xm(int(midi))
                c.ins = self.ins(ins)
                if not fx and not par and not c.fx and self.CH_PAN[chname] != 0x80:
                    fx, par = 0x8, self.CH_PAN[chname]
            if vol is not None:
                c.vol = 0x10 + max(0, min(64, int(vol)))
            if fx or par:
                c.fx, c.par = fx, par

        if first:
            g[0][self.CH["perc"]].fx, g[0][self.CH["perc"]].par = 0xF, P.get("speed", 6)
            g[0][self.CH["kick"]].fx, g[0][self.CH["kick"]].par = 0xF, int(P["bpm"])

        chords = []   # per row: (pcs, root)
        for b in range(4):
            seg = hb[b]
            for r in range(BAR):
                lab = seg[min(len(seg) - 1, r // (BAR // len(seg)))]
                chords.append(self.chord_pcs(lab))

        # ---- lead + echo ----
        if parts["lead"] and melody:
            lead_vol = 52 if sec != "outro" else 40
            octave = 12 if sec in ("A2", "B2") and P["lead"] in ("square", "bell") else 0
            porta_p = min(0.25, 0.04 + fx_rate.get("toneporta", 0) / 2000)
            delay_p = min(0.2, fx_rate.get("notedelay", 0) / 1000)
            prev_n = None
            for (row, ln, n) in melody:
                n = n + octave
                if sec == "outro" and row >= 48:
                    break
                if prev_n is not None and abs(n - prev_n) in (1, 2) and ln >= 4 and rng.random() < porta_p:
                    # tracker idiom: slide into the note
                    c = g[row][self.CH["lead"]]
                    c.note = midi_to_xm(n); c.vol = 0x10 + lead_vol; c.fx, c.par = 0x3, 0x28
                else:
                    swing = P["swing"] and row % 4 == 2
                    if swing:
                        put("lead", row, n, P["lead"], lead_vol, 0xE, 0xD0 | P["swing"])
                    elif rng.random() < delay_p and ln >= 2 and row % 2:
                        put("lead", row, n, P["lead"], lead_vol, 0xE, 0xD0 | int(rng.integers(1, 3)))
                    else:
                        put("lead", row, n, P["lead"], lead_vol)
                # vibrato on long notes, from the 3rd row on
                if ln >= 6:
                    for r in range(row + 3, row + ln):
                        c = g[r][self.CH["lead"]]
                        if not c.fx:
                            c.fx, c.par = 0x4, (P.get("vib", 0x63) if r == row + 3 else 0x00) if P["lead"] != "square" else (0x52 if r == row + 3 else 0)
                # staccato for action / chip
                if P["lead"] in ("sawlead", "square") and ln >= 3 and rng.random() < 0.35:
                    put("lead", row + ln - 1, off=True)
                prev_n = n
                if parts["echo"]:
                    d = P.get("echo_delay") or self.style.echo_delay
                    er = row + d
                    if er < ROWS and (g[er][self.CH["echo"]].note == 0):
                        put("echo", er, n, P["lead"], int(lead_vol * 0.42))
            if sec == "outro":
                put("lead", 63, off=True)

        # ---- counter-melody: slower chord-tone line, contrary motion ----
        if parts["counter"]:
            vol = int(40 * parts["counter"])
            lo, hi = P["lead_register"][0] - 12, P["lead_register"][0] + 5
            p = self.nearest((lo + hi) // 2, chords[0][0])
            step = 8 if P["counter"] in ("square", "bell") else 16
            for row in range(0, ROWS, step):
                pcs, root = chords[row]
                lead_dir = 0
                if melody:
                    a = [n for (r, l, n) in melody if r <= row]
                    if len(a) >= 2:
                        lead_dir = np.sign(a[-1] - a[-2])
                target = p - 2 * lead_dir + int(rng.integers(-2, 3))
                p = self.nearest(min(hi, max(lo, target)), pcs)
                if P["counter"] == "square":
                    put("counter", row, p, P["counter"], vol - 6, 0x0, 0)
                    if step == 8:
                        put("counter", row + 6, off=True)
                else:
                    put("counter", row, p, P["counter"], vol)
                    if P["counter"] == "strings":
                        put("counter", row + step - 2, vol=vol - 8, fx=0xA, par=0x02)

        # ---- arpeggio / ostinato ----
        if parts["arp"]:
            vol = int(44 * parts["arp"])
            if P["arp_effect"] and P["arp"] == "square":
                # classic chip arpeggio: root + 0xy effect, retriggered every half bar
                for row in range(0, ROWS):
                    pcs, root = chords[row]
                    third = (pcs[1] - root) % 12
                    fifth = (pcs[2] - root) % 12
                    base = self.nearest(P["lead_register"][0] - 2, [root])
                    if row % 8 == 0:
                        put("arp", row, base, "square", vol + 8, 0x0, (third << 4) | fifth)
                    else:
                        c = g[row][self.CH["arp"]]
                        c.fx, c.par = 0x0, (third << 4) | fifth
                    if row % 8 == 6:
                        c = g[row][self.CH["arp"]]
                        c.vol = 0x10 + max(10, vol - 8)
            else:
                # broken-chord ostinato with occasional echo-like note delay
                patt = [0, 1, 2, 1] if rng.random() < 0.5 else [0, 2, 1, 2]
                step = P.get("arp_step", 2)
                base_reg = P.get("arp_register", P["lead_register"][0] - (5 if self.role != "explore" else 0))
                for i, row in enumerate(range(0, ROWS, step)):
                    if parts["arp"] < 0.7 and row % 8 not in (0, 2, 4):
                        continue
                    if step == 1 and parts["arp"] < 0.9 and row % 2:
                        continue
                    pcs, root = chords[row]
                    order = sorted(self.nearest(base_reg + k * 4, [pc]) for k, pc in enumerate(pcs))
                    n = order[patt[i % len(patt)]] + (12 if (i // 8) % 2 and self.role == "explore" else 0)
                    v = vol if row % 4 == 0 else vol - 10
                    put("arp", row, n, P["arp"], v)

        # ---- pads: 3 voices, voice-led, re-struck on chord change ----
        if parts["pad"]:
            vol = int(34 * parts["pad"])
            voices = None
            prev_lab = None
            for row in range(ROWS):
                pcs, root = chords[row]
                lab = (tuple(pcs), root)
                if lab != prev_lab:
                    if voices is None:
                        c0 = 55 if self.role != "hangout" else 57
                        voices = [self.nearest(c0 + 4 * k, [pcs[k]]) for k in range(3)]
                    else:
                        new = []
                        used = set()
                        for v in voices:
                            cands = sorted(((abs(self.nearest(v, [pc]) - v), self.nearest(v, [pc])) for pc in pcs if pc not in used))
                            if not cands:
                                cands = [(0, self.nearest(v, pcs))]
                            new.append(cands[0][1])
                            used.add(cands[0][1] % 12)
                        voices = new
                    pv = vol if not (first and row == 0) else 10
                    for k, v in enumerate(voices):
                        if P.get("pad_mode") == "chordsample":
                            # open-fifth ensemble plays the root; a string layer adds the third/fifth
                            if k == 0:
                                put("pad1", row, self.nearest(50, [root]), P["pad"], pv + 6)
                            else:
                                put(f"pad{k + 1}", row, v, P["pad_layer"], int(pv * 0.7))
                        else:
                            put(f"pad{k + 1}", row, v, P["pad"], pv)
                        if P.get("pan_sweep") and k != 1:
                            c = g[row][self.CH[f"pad{k + 1}"]]
                            if c.fx in (0, 0x8):
                                side = (row // BAR + k) % 2
                                c.fx, c.par = 0x8, 0x18 if side else 0xE8
                    if P.get("pad_vib"):
                        nxt = next((r2 for r2 in range(row + 1, ROWS) if chords[r2] != chords[row]), ROWS)
                        for r2 in range(row + 4, nxt):
                            for k in range(3):
                                c = g[r2][self.CH[f"pad{k + 1}"]]
                                if not c.fx and not c.note:
                                    c.fx, c.par = 0x4, P["pad_vib"] if r2 == row + 4 else 0
                    prev_lab = lab
                elif first and row < 16 and row % 3 == 0:
                    for k in range(3):
                        c = g[row][self.CH[f"pad{k + 1}"]]
                        if not c.fx:
                            c.fx, c.par = 0xA, 0x10   # swell in
            if final:
                for k in range(3):
                    for row in range(32, ROWS, 4):
                        c = g[row][self.CH[f"pad{k + 1}"]]
                        if not c.fx and not c.note:
                            c.fx, c.par = 0xA, 0x01   # fade out

        # ---- choir layer (reference-style presets) ----
        if parts.get("choir") and P.get("choir"):
            vol = int(30 * parts["choir"])
            cv = None
            prev_lab = None
            for row in range(ROWS):
                pcs, root = chords[row]
                lab = (tuple(pcs), root)
                if lab == prev_lab:
                    continue
                c0 = P.get("choir_register", 64)
                if cv is None:
                    cv = [self.nearest(c0 + 4 * k, [pcs[k]]) for k in range(3)]
                else:
                    cv = sorted(self.nearest(v, pcs) if self.nearest(v, pcs) not in cv else self.nearest(v + 3, pcs) for v in cv)
                for k, v in enumerate(cv):
                    put(f"choir{k + 1}", row, v, P["choir"], vol if row else max(8, vol - 10))
                    if first and row == 0:
                        c = g[row][self.CH[f"choir{k + 1}"]]
                        c.fx, c.par = 0xA, 0x10
                prev_lab = lab
            if final:
                for k in range(3):
                    for row in range(32, ROWS, 4):
                        c = g[row][self.CH[f"choir{k + 1}"]]
                        if not c.fx and not c.note:
                            c.fx, c.par = 0xA, 0x01
        if P.get("hit") and parts["drums"] >= 0.7 and sec not in ("bridge",):
            put("hit", 0, 60, P["hit"], 46)
            if last_of_section and not final:
                put("hit", 56, 60, P["hit"], 40)

        # ---- bass ----
        if parts["bass"]:
            vol = int(54 * min(1.0, parts["bass"] + 0.1))
            role = self.role
            for b in range(4):
                for r in range(BAR):
                    row = b * BAR + r
                    pcs, root = chords[row]
                    rn = self.nearest(P.get("bass_register", 38), [root])
                    fifth = rn + 7
                    nxt_root = chords[min(ROWS - 1, (b + 1) * BAR)][1]
                    if role == "action":
                        if r % 4 == 2:
                            put("bass", row, rn + (12 if r in (6, 14) else 0), P["bass"], vol)
                        elif r % 4 == 3:
                            put("bass", row, off=True)
                        elif r == 0 and parts["bass"] >= 0.9:
                            put("bass", row, rn - 12 if rn - 12 >= 28 else rn, P["bass"], vol - 6)
                            put("bass", row + 1, off=True)
                    elif role == "heroic":
                        patt = {0: rn, 6: rn, 8: fifth if rng.random() < 0.5 else rn + 12, 12: rn, 14: rn + 12 if rng.random() < 0.5 else fifth}
                        if parts["bass"] < 0.8:
                            patt = {0: rn, 8: fifth}
                        if r in patt:
                            put("bass", row, patt[r], P["bass"], vol)
                    elif role == "strategy":
                        patt = {0: rn, 6: rn + 12, 8: rn, 14: fifth}
                        if parts["bass"] < 0.8:
                            patt = {0: rn, 8: rn}
                        if r in patt:
                            if r == 0 and b and P.get("bass_porta") and rng.random() < 0.5:
                                c = g[row][self.CH["bass"]]
                                c.note, c.vol, c.fx, c.par = midi_to_xm(patt[r]), 0x10 + vol, 0x3, 0x30
                            else:
                                put("bass", row, patt[r], P["bass"], vol)
                    elif role == "fjords":
                        if r == 0:
                            put("bass", row, rn, P["bass"], vol)
                        elif r == 8 and parts["bass"] > 0.85 and chords[row] != chords[row - 8]:
                            put("bass", row, rn, P["bass"], vol - 6)
                    elif role == "explore":
                        if r == 0:
                            put("bass", row, rn, P["bass"], vol)
                        elif r == 10 and parts["bass"] > 0.8 and rng.random() < 0.6:
                            put("bass", row, fifth, P["bass"], vol - 10)
                    else:  # hangout: root-fifth-octave with chromatic approach
                        if r in (0, 6, 8, 12):
                            n = {0: rn, 6: fifth, 8: rn + 12, 12: rn}[r]
                            put("bass", row, n, P["bass"], vol)
                        elif r == 14 and parts["bass"] > 0.8:
                            tgt = self.nearest(rn, [nxt_root])
                            appr = tgt - 1 if rng.random() < 0.5 else tgt + 1
                            put("bass", row, appr, P["bass"], vol - 8)

        # ---- drums ----
        if parts["drums"]:
            D = P["drums"]
            inten = parts["drums"] * dscale
            gv = self.style.groove

            def prob(name, pos, base):
                ref = gv.get(name)
                return 0.85 * base + 0.15 * (ref[pos] if ref else base)

            def base_probs(r):
                if self.role == "action":
                    return (1.0 if r % 4 == 0 else 0.0,
                            1.0 if r in (4, 12) else (0.15 if r in (7, 15) else 0.0),
                            0.95 if r % 2 == 0 else 0.5)
                if self.role == "heroic":
                    return (1.0 if r in (0, 8) else (0.4 if r in (6, 10) else 0.0),
                            1.0 if r in (4, 12) else (0.2 if r in (7, 14, 15) else 0.0),
                            0.9 if r % 2 == 0 else 0.15)
                if self.role == "fjords":
                    return (0.9 if r == 0 else (0.3 if r in (10, 14) else 0.0),
                            0.95 if r == 8 else (0.1 if r == 15 else 0.0),
                            0.8 if r % 4 == 2 else (0.45 if r % 2 == 0 else 0.1))
                if self.role == "strategy":
                    return (1.0 if r in (0, 8) else (0.45 if r in (3, 10) else 0.0),
                            1.0 if r in (4, 12) else (0.15 if r in (14, 15) else 0.0),
                            0.9 if r % 2 == 0 else 0.35)
                if self.role == "explore":
                    return (0.95 if r == 0 else (0.35 if r == 10 else 0.0),
                            0.95 if r == 8 else 0.0,
                            0.75 if r % 2 == 0 else 0.25)
                return (1.0 if r in (0, 10) else (0.3 if r == 7 else 0.0),
                        1.0 if r in (4, 12) else (0.1 if r == 15 else 0.0),
                        0.9 if r % 2 == 0 else 0.4)

            def sample_bar():
                bar = {"kick": set(), "snare": set(), "hat": set()}
                for r in range(BAR):
                    k, sn, h = base_probs(r)
                    sn, h = prob("snare", r, sn), prob("hat", r, h)
                    if inten < 0.35:
                        k, sn, h = (0.9 if r == 0 else 0.0), 0.0, h * 0.5
                    if rng.random() < k:
                        bar["kick"].add(r)
                    if rng.random() < sn:
                        bar["snare"].add(r)
                    if rng.random() < h * min(1, inten + 0.2):
                        bar["hat"].add(r)
                return bar

            def vary(bar):
                v = {k: set(x) for k, x in bar.items()}
                inst = ["kick", "snare", "hat"][int(rng.integers(0, 3))]
                r = int(rng.integers(0, BAR // 2)) * 2 + int(rng.integers(0, 2))
                k, sn, h = base_probs(r)
                if {"kick": k, "snare": sn, "hat": h}[inst] > 0.1 or inst == "hat":
                    v[inst] ^= {r}
                return v

            barA = sample_bar()
            barB = vary(barA)
            for b, bar in enumerate([barA, barB, barA, vary(barB)]):
                fill = last_of_section and b == 3 and not final and sec != "outro"
                for r in range(BAR):
                    row = b * BAR + r
                    if fill and r >= 8:
                        if self.role in ("heroic", "action", "strategy"):
                            v = 26 + (r - 8) * 4
                            if self.role == "action" or r % 2 == 0 or r >= 12:
                                put("snare", row, 60, D["snare"], v)
                            if self.role in ("action", "strategy") and r >= 12:
                                c = g[row][self.CH["snare"]]
                                c.fx, c.par = 0xE, 0x93    # retrig
                            if r in (8, 12):
                                put("kick", row, 60, D["kick"], 56)
                        else:
                            if r % 2 == 0:
                                put("perc", row, 52 + (14 - r), D["perc"], 40)
                            if r == 8:
                                put("kick", row, 60, D["kick"], 50)
                        continue
                    if r in bar["kick"]:
                        put("kick", row, 60, D["kick"], 58)
                    if r in bar["snare"]:
                        put("snare", row, 60, D["snare"], 50 if r in (4, 12, 8) else 26)
                    if r in bar["hat"]:
                        hv = 34 if r % 4 == 0 else 22
                        if P["swing"] and r % 4 == 2:
                            put("hat", row, 60, D["hat"], hv, 0xE, 0xD0 | P["swing"])
                        else:
                            put("hat", row, 60, D["hat"], hv)
                    if self.role == "action" and r % 4 == 2 and inten > 0.8:
                        put("perc", row, 60, D["perc"], 26)
                    if self.role == "heroic" and inten > 0.6 and r == 14 and b % 2 == 1:
                        put("perc", row, 50, D["perc"], 40)
                        put("perc", row + 1, 47, D["perc"], 36)
            if sec not in ("intro",) or first:
                if sec not in ("bridge",) and parts["drums"] >= 0.7:
                    put("perc", 0, 60, D["crash"], 44)
        if final:
            g[ROWS - 1][self.CH["kick"]].fx = 0
        return g
