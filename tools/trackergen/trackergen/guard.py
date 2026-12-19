"""Similarity guard: reject generated pieces that resemble the reference modules.

Reference material is parsed at check time from the local reference folder and kept in memory
only; nothing derived from it is written to disk. If the folder is missing, the guard reports
`skipped` and generation continues (the caller records that in the sidecar report).

Measures (computed identically for references and candidates):
  * melodic: distinct interval n-grams (default n=5, i.e. 6-note contours) per monophonic line
    (channel x instrument). Trivial n-grams (half or more unisons, a single repeated step, strict
    period-2 alternation) are ignored.
      mel_overlap = |cand ∩ ref| / |cand|   and   long_matches = count of shared n=8 grams
  * rhythm: 2-bar onset masks (32 rows) per line, ignoring sparse (<4 onsets) and strictly
    periodic pulse masks (period 1, 2, 4 or 8 rows).
      rhy_overlap = |cand ∩ ref| / |cand|
  * harmony: collapsed chord-root degree sequences (2-beat windows, key-relative, same estimator
    as the style analysis). harmony_overlap = shared distinct 4-chord sequences / candidate's;
    any shared 6-chord sequence rejects.
"""
from __future__ import annotations

import glob
import os
from collections import defaultdict

from . import analysis, modfile

DEFAULTS = dict(n=5, long_n=8, max_mel_overlap=0.20, max_long_matches=0, max_rhy_overlap=0.40,
                harm_n=4, harm_long_n=6, max_harm_overlap=0.5, max_harm_long_matches=0)


def chord_roots(m):
    """Collapsed sequence of chord-root scale degrees (2-beat windows, key-relative), computed
    with the same estimator as the style analysis."""
    analysis.analyse_module(m, "candidate")
    seq = []
    for deg, _q in m._chord_seq:
        if not seq or seq[-1] != deg:
            seq.append(deg)
    return seq


def harmony_ngrams(m, n, seq=None):
    seq = seq if seq is not None else chord_roots(m)
    return {tuple(seq[i:i + n]) for i in range(len(seq) - n + 1) if len(set(seq[i:i + n])) > 2}


def _lines(m: modfile.Module):
    _, events, _, _ = analysis._events(m)
    lines = defaultdict(list)
    for (st, ch, note, ins, vol, dur) in events:
        lines[(ch, ins)].append((st, note))
    for v in lines.values():
        v.sort()
    return lines


def _trivial(g):
    """Low-information contours that any tonal line produces: mostly repeated notes, a single
    repeated step, or a strict period-2 alternation (trill / two-note ostinato)."""
    if len(set(g)) <= 1:
        return True
    if sum(1 for x in g if x == 0) * 2 >= len(g):
        return True
    if all(g[i] == g[i % 2] for i in range(len(g))):
        return True
    return False


def interval_ngrams(m, n, gap_rows=32):
    out = set()
    for line in _lines(m).values():
        seg = []
        prev_st = None
        for st, note in line:
            if prev_st is not None and st - prev_st > gap_rows:
                seg = []
            seg.append(note)
            prev_st = st
            if len(seg) > n:
                ivs = tuple(seg[i + 1] - seg[i] for i in range(len(seg) - n - 1, len(seg) - 1))
                if not _trivial(ivs):
                    out.add(ivs)
    return out


def _periodic(mask, bits=32):
    for p in (1, 2, 4, 8):
        unit = mask & ((1 << p) - 1)
        rep = 0
        for i in range(0, bits, p):
            rep |= unit << i
        if rep == mask:
            return True
    return False


def rhythm_masks(m, window=32, halve=False):
    out = set()
    for line in _lines(m).values():
        rows = defaultdict(int)
        for st, _ in line:
            r = st // 2 if halve else st
            w, pos = divmod(r, window)
            rows[w] |= 1 << pos
        for mask in rows.values():
            if bin(mask).count("1") >= 4 and not _periodic(mask, window):
                out.add(mask)
    return out


class Guard:
    def __init__(self, ref_dir: str | None, **kw):
        self.cfg = {**DEFAULTS, **kw}
        self.ref_dir = ref_dir
        self.available = bool(ref_dir and os.path.isdir(ref_dir))
        self._ref = None

    def _load(self):
        if self._ref is not None:
            return self._ref
        mel, lng, rhy = set(), set(), set()
        hs, hl = set(), set()
        files = []
        for ext in ("it", "s3m", "xm", "mod"):
            files += glob.glob(os.path.join(self.ref_dir, f"*.{ext}"))
        for f in sorted(files):
            m = modfile.load(f)
            mel |= interval_ngrams(m, self.cfg["n"])
            lng |= interval_ngrams(m, self.cfg["long_n"])
            rhy |= rhythm_masks(m)
            seq = chord_roots(m)
            hs |= harmony_ngrams(m, self.cfg["harm_n"], seq)
            hl |= harmony_ngrams(m, self.cfg["harm_long_n"], seq)
            if m.speed <= 3 or any(sp <= 3 for (_, _, _, _, sp, _) in modfile.walk(m)):
                rhy |= rhythm_masks(m, halve=True)   # half-time view for fast-speed references
        self._ref = (mel, lng, rhy, [os.path.basename(f) for f in sorted(files)], hs, hl)
        return self._ref

    def check(self, cand: modfile.Module) -> dict:
        if not self.available:
            return {"status": "skipped", "reason": "reference folder not available"}
        mel, lng, rhy, names, hs, hl = self._load()
        if not names:
            return {"status": "skipped", "reason": "no reference modules found"}
        cm = interval_ngrams(cand, self.cfg["n"])
        cl = interval_ngrams(cand, self.cfg["long_n"])
        cr = rhythm_masks(cand)
        mel_ov = len(cm & mel) / max(len(cm), 1)
        long_hits = len(cl & lng)
        rhy_ov = len(cr & rhy) / max(len(cr), 1)
        seq = chord_roots(cand)
        ch4 = harmony_ngrams(cand, self.cfg["harm_n"], seq)
        ch6 = harmony_ngrams(cand, self.cfg["harm_long_n"], seq)
        harm_ov = len(ch4 & hs) / max(len(ch4), 1)
        harm_long = len(ch6 & hl)
        ok = (mel_ov <= self.cfg["max_mel_overlap"] and long_hits <= self.cfg["max_long_matches"]
              and rhy_ov <= self.cfg["max_rhy_overlap"] and harm_ov <= self.cfg["max_harm_overlap"]
              and harm_long <= self.cfg["max_harm_long_matches"])
        return {"status": "pass" if ok else "reject", "references": names,
                "melodic_ngrams": len(cm), "melodic_overlap": round(mel_ov, 3),
                "long_ngram_matches": long_hits, "rhythm_masks": len(cr),
                "rhythm_overlap": round(rhy_ov, 3), "harmony_4grams": len(ch4),
                "harmony_overlap": round(harm_ov, 3), "harmony_long_matches": harm_long,
                "thresholds": self.cfg}
