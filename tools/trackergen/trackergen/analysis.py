"""Aggregate style statistics from tracker modules.

Output is a *profile*: histograms, means, percentiles and 1st-order (bigram) transition counts.
By design no sequence of pitches longer than 2 events, no rhythm pattern, no sample data and no
melody is emitted. `check_profile_safe()` enforces this before anything is written.
"""
from __future__ import annotations

import math
from collections import Counter, defaultdict

import numpy as np

from . import modfile as M

# Krumhansl-Kessler key profiles
_KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
_KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
PC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
_DEG = {0: "I", 1: "bII", 2: "II", 3: "bIII", 4: "III", 5: "IV", 6: "#IV", 7: "V", 8: "bVI",
        9: "VI", 10: "bVII", 11: "VII"}
_CHORDS = {"maj": (0, 4, 7), "min": (0, 3, 7), "dim": (0, 3, 6), "sus4": (0, 5, 7), "5": (0, 7)}
DUR_BUCKETS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]


def _bucket(v, edges):
    for e in edges:
        if v <= e:
            return str(e)
    return f">{edges[-1]}"


def _ivlabel(k):
    return "<=-13" if k <= -13 else (">=13" if k >= 13 else str(k))


def _ivkey(label):
    return -13 if label.startswith("<") else (13 if label.startswith(">") else int(label))


def _pct(vals, ps=(10, 50, 90)):
    if not vals:
        return None
    a = np.asarray(vals, dtype=float)
    return {f"p{p}": round(float(np.percentile(a, p)), 2) for p in ps}


def _norm(counter, digits=4):
    tot = sum(counter.values())
    if not tot:
        return {}
    return {str(k): round(v / tot, digits) for k, v in sorted(counter.items(), key=lambda kv: str(kv[0]))}


def _pcm_features(m: M.Module, s: M.Sample):
    """Zero-crossing rate (crossings per second at native rate) and decay ratio, computed in
    memory from the first ~0.25 s. Nothing is stored except these two numbers' derived class."""
    if not s.length or s.compressed or not s.ptr or s.stereo or m.fmt == "xm":
        return None
    n = min(s.length, max(256, s.rate // 4))
    width = 2 if s.bits == 16 else 1
    raw = m.raw[s.ptr:s.ptr + n * width]
    if len(raw) < n * width:
        return None
    if width == 2:
        a = np.frombuffer(raw, dtype="<i2" if s.signed else "<u2").astype(np.float64)
        if not s.signed:
            a -= 32768
    else:
        a = np.frombuffer(raw, dtype="i1" if s.signed else "u1").astype(np.float64)
        if not s.signed:
            a -= 128
    a -= a.mean()
    if not np.any(a):
        return None
    zc = np.count_nonzero(np.diff(np.signbit(a)))
    zcr = zc / (n / max(s.rate, 1))
    q = n // 4
    e1 = float(np.sqrt(np.mean(a[:q] ** 2)) + 1e-9)
    e4 = float(np.sqrt(np.mean(a[-q:] ** 2)) + 1e-9)
    return {"zcr_hz": zcr, "decay": e4 / e1}


def _pcm(m: M.Module, s: M.Sample, start: int, n: int):
    width = 2 if s.bits == 16 else 1
    raw = m.raw[s.ptr + start * width:s.ptr + (start + n) * width]
    if len(raw) < n * width:
        return None
    if width == 2:
        a = np.frombuffer(raw, dtype="<i2" if s.signed else "<u2").astype(np.float64)
        if not s.signed:
            a -= 32768
    else:
        a = np.frombuffer(raw, dtype="i1" if s.signed else "u1").astype(np.float64)
        if not s.signed:
            a -= 128
    return a - a.mean()


def _f0_offset(m: M.Module, s: M.Sample):
    """Semitone offset between the nominal note and the sounding pitch of a sample, from an
    in-memory autocorrelation estimate of its fundamental. None if not clearly pitched."""
    if s is None or not s.length or s.compressed or not s.ptr or s.stereo or s.length < 1024 or m.fmt == "xm":
        return None
    n = min(4096, s.length // 2)
    start = min(s.length - n, max(s.length // 8, 0))
    a = _pcm(m, s, start, n)
    if a is None or not np.any(a):
        return None
    a = a * np.hanning(len(a))
    f = np.fft.rfft(a, 2 * len(a))
    ac = np.fft.irfft(f * np.conj(f))[: len(a)]
    ac /= ac[0] + 1e-12
    lo, hi = max(2, s.rate // 2000), min(len(a) // 2, s.rate // 30)
    if hi <= lo:
        return None
    below = np.nonzero(ac[lo:hi] < 0.1)[0]
    if not len(below):
        return None
    z = lo + int(below[0])
    if hi - z < 3:
        return None
    peak = int(np.argmax(ac[z:hi])) + z
    if ac[peak] < 0.5 or peak >= hi - 1:
        return None
    # prefer the earliest strong local maximum (avoid sub-octave errors)
    for k in range(z + 1, peak):
        if ac[k] >= 0.85 * ac[peak] and ac[k] >= ac[k - 1] and ac[k] >= ac[k + 1]:
            peak = k
            break
    # parabolic refinement
    y0, y1, y2 = ac[peak - 1], ac[peak], ac[peak + 1]
    den = y0 - 2 * y1 + y2
    lag = peak + (0.5 * (y0 - y2) / den if den else 0.0)
    f0 = s.rate / lag
    if f0 < 50:      # chord/pad samples alias to a low common period: treat as unknown
        return None
    return 69 + 12 * math.log2(f0 / 440.0) - 60


class _Voice:
    __slots__ = ("note", "ins", "start", "vol")

    def __init__(self, note, ins, start, vol):
        self.note, self.ins, self.start, self.vol = note, ins, start, vol


def _events(m: M.Module):
    """Linearise playback into per-channel note events: (abs_row, ch, note, ins, vol, dur_rows).
    Also return rows (list of (speed, tempo)) and per-row fx list."""
    rows = list(M.walk(m))
    nch = m.num_channels
    cur = [None] * nch
    lastins = [None] * nch
    events = []
    fx_rows = []
    order_of_row = []
    for ar, (oi, pi, r, row, speed, tempo) in enumerate(rows):
        order_of_row.append(oi)
        fxl = []
        for ch in range(min(nch, len(row))):
            c = row[ch]
            if c.fx:
                fxl.append((ch, c.fx))
            if c.vfx:
                fxl.append((ch, ("vol:" + c.vfx[0], c.vfx[1])))
            if c.ins:
                lastins[ch] = c.ins
            if c.note is None:
                continue
            tporta = (c.fx and c.fx[0] in ("toneporta", "portavol")) or (c.vfx and c.vfx[0] == "toneporta")
            if tporta and cur[ch] is not None and c.note >= 0:
                continue  # slide, not a new attack
            if cur[ch] is not None:
                v = cur[ch]
                events.append((v.start, ch, v.note, v.ins, v.vol, ar - v.start))
                cur[ch] = None
            if c.note >= 0 and lastins[ch]:
                vol = c.vol if c.vol is not None else 64
                if c.fx and c.fx[0] == "notedelay":
                    pass
                cur[ch] = _Voice(c.note, lastins[ch], ar, vol)
    end = len(rows)
    for ch, v in enumerate(cur):
        if v is not None:
            events.append((v.start, ch, v.note, v.ins, v.vol, end - v.start))
    events.sort()
    return rows, events, fx_rows, order_of_row


def _sample_of(m: M.Module, ins: int, note: int):
    """Resolve instrument/sample number to a Sample (first sample of an IT instrument)."""
    if m.instruments and m.fmt in ("it", "xm"):
        if 1 <= ins <= len(m.instruments):
            used = m.instruments[ins - 1].samples_used
            if used and 1 <= used[0] <= len(m.samples):
                return m.samples[used[0] - 1]
        return None
    if 1 <= ins <= len(m.samples):
        return m.samples[ins - 1]
    return None


def analyse_module(m: M.Module, name: str) -> dict:
    rows, events, _, order_of_row = _events(m)
    rpb = m.rows_per_beat or 4
    nrows = len(rows)
    nch = m.num_channels

    # ---------------- timing ----------------
    secs = 0.0
    speed_c, tempo_c = Counter(), Counter()
    for (_, _, _, _, sp, tp) in rows:
        secs += sp * 2.5 / tp
        speed_c[sp] += 1
        tempo_c[tp] += 1
    sp0, tp0 = rows[0][4], rows[0][5]
    bpm = 24 * tp0 / (sp0 * rpb)
    timing = {
        "initial_speed": m.speed, "initial_tempo": m.tempo, "rows_per_beat": rpb,
        "rows_per_measure": m.rows_per_measure,
        "effective_bpm": round(bpm, 1),
        "row_seconds": round(sp0 * 2.5 / tp0, 4),
        "duration_s_walked": round(secs, 1),
        "speed_values": dict(sorted((str(k), v) for k, v in speed_c.items())),
        "tempo_values": dict(sorted((str(k), v) for k, v in tempo_c.items())),
    }

    # ---------------- structure ----------------
    used_pats = [m.orders[i] for i in range(len(m.orders)) if m.orders[i] < len(m.patterns)]
    rows_hist = Counter(len(m.patterns[p]) for p in set(used_pats))
    reuse = Counter(Counter(used_pats).values())
    # density over song progress (10 bins): mean onsets per row
    onset_rows = Counter(e[0] for e in events)
    bins = [0.0] * 10
    cnt = [0] * 10
    for ar in range(nrows):
        b = min(9, ar * 10 // max(nrows, 1))
        bins[b] += onset_rows.get(ar, 0)
        cnt[b] += 1
    active_ch = Counter()
    for (st, ch, *_rest) in events:
        active_ch[(min(9, st * 10 // max(nrows, 1)), ch)] = 1
    ch_per_bin = Counter(b for (b, _ch) in active_ch)
    structure = {
        "orders": len(m.orders), "unique_patterns_used": len(set(used_pats)),
        "pattern_rows_hist": {str(k): v for k, v in sorted(rows_hist.items())},
        "pattern_repeat_hist": {str(k): v for k, v in sorted(reuse.items())},
        "rows_walked": nrows,
        "onsets_per_row_by_progress_decile": [round(bins[i] / max(cnt[i], 1), 3) for i in range(10)],
        "active_channels_by_progress_decile": [ch_per_bin.get(i, 0) for i in range(10)],
    }

    # ---------------- samples / instruments ----------------
    used_ins = Counter(e[3] for e in events)
    smp_used = []
    for ins in used_ins:
        if m.fmt in ("it", "xm") and m.instruments:
            if 1 <= ins <= len(m.instruments):
                for sidx in m.instruments[ins - 1].samples_used:
                    if 1 <= sidx <= len(m.samples):
                        smp_used.append(m.samples[sidx - 1])
        elif 1 <= ins <= len(m.samples):
            smp_used.append(m.samples[ins - 1])
    smp_used = [s for s in {id(s): s for s in smp_used}.values() if s.length]
    rate_c = Counter(_bucket(s.rate, [8363, 11025, 16000, 22050, 32000, 44100]) for s in smp_used)
    samples = {
        "count_used": len(smp_used),
        "rate_hist_hz_le": dict(rate_c),
        "bits_hist": dict(Counter(str(s.bits) for s in smp_used)),
        "loop_fraction": round(sum(s.loop or s.sustain_loop for s in smp_used) / max(len(smp_used), 1), 3),
        "pingpong_fraction": round(sum(s.pingpong for s in smp_used) / max(len(smp_used), 1), 3),
        "length_seconds": _pct([s.length / max(s.rate, 1) for s in smp_used]),
        "length_frames": _pct([s.length for s in smp_used]),
        "total_sample_kib": round(sum(s.length * s.bits / 8 for s in smp_used) / 1024),
        "default_volume": _pct([s.volume for s in smp_used]),
    }
    if m.instruments:
        ins_used = [m.instruments[i - 1] for i in used_ins if 1 <= i <= len(m.instruments)]
        samples["instruments_used"] = len(ins_used)
        samples["instrument_nna_hist"] = dict(Counter({0: "cut", 1: "continue", 2: "off", 3: "fade"}.get(i.nna, "?") for i in ins_used))
        samples["instrument_vol_env_fraction"] = round(sum(i.vol_env for i in ins_used) / max(len(ins_used), 1), 3)
        samples["instrument_fadeout"] = _pct([i.fadeout for i in ins_used])
        samples["multisample_instruments"] = sum(len(i.samples_used) > 1 for i in ins_used)

    # ---------------- per-instrument role inference ----------------
    by_ins = defaultdict(list)
    for e in events:
        by_ins[e[3]].append(e)
    # polyphony per instrument: rows where >1 channel starts this instrument
    starts = defaultdict(Counter)
    for (st, ch, note, ins, vol, dur) in events:
        starts[ins][st] += 1
    roles = {}
    perc_class = {}
    offsets = {}
    for ins, evs in by_ins.items():
        notes = [e[2] for e in evs]
        durs = [e[5] for e in evs]
        pitch_set = Counter(notes)
        top2 = sum(c for _, c in pitch_set.most_common(2)) / len(notes)
        smp = _sample_of(m, ins, notes[0])
        feats = _pcm_features(m, smp) if smp else None
        looped = bool(smp and (smp.loop or smp.sustain_loop))
        short = bool(smp and smp.length and smp.length / max(smp.rate, 1) < 0.6)
        chordal = sum(1 for v in starts[ins].values() if v > 1) / max(len(starts[ins]), 1)
        off = _f0_offset(m, smp) if smp else None
        offsets[ins] = round(off) if off is not None else 0
        med = float(np.median(notes)) + offsets[ins]
        meandur = float(np.mean(durs)) / rpb
        is_perc = (top2 >= 0.9 and not looped and (len(pitch_set) <= 4 or short)) or \
                  (feats is not None and feats["zcr_hz"] > 6000 and not looped)
        if is_perc:
            role = "drums"
            if feats:
                # crossing rate at the most common played pitch
                n0 = pitch_set.most_common(1)[0][0]
                z = feats["zcr_hz"] * 2 ** ((n0 - 60) / 12)
                pc = "kick" if z < 900 else ("hat" if z > 5000 else "snare")
                if pc == "kick" and feats["decay"] > 0.6:
                    pc = "tom"
            else:
                pc = "perc"
            perc_class[ins] = pc
        elif med < 50:
            role = "bass"
        elif meandur <= 0.5 and len(evs) > 64:
            role = "arp"
        elif meandur >= 2.5 or (chordal > 0.5 and meandur >= 1.0):
            role = "pad"
        else:
            role = "melodic"
        roles[ins] = role
    if "bass" not in roles.values():
        # fallback: the lowest-register pitched, non-pad instrument if it sits below G3
        cand = [(float(np.median([e[2] for e in by_ins[i]])) + offsets[i], i) for i, r in roles.items()
                if r in ("melodic", "arp") and len(by_ins[i]) >= 16]
        if cand and min(cand)[0] < 56:
            roles[min(cand)[1]] = "bass"
    m._roles, m._offsets, m._perc_class = dict(roles), dict(offsets), dict(perc_class)
    # from here on, pitched instruments use tuning-corrected (sounding) pitch
    tuned = sum(1 for i, r in roles.items() if r != "drums" and offsets.get(i))
    events = [(st, ch, note + (offsets[ins] if roles[ins] != "drums" else 0), ins, vol, dur)
              for (st, ch, note, ins, vol, dur) in events]
    by_ins = defaultdict(list)
    for e in events:
        by_ins[e[3]].append(e)
    # split melodic into lead (highest-register busiest) vs counter
    mel = [i for i, r in roles.items() if r == "melodic"]
    if mel:
        scored = sorted(mel, key=lambda i: (np.median([e[2] for e in by_ins[i]]) + 0.02 * len(by_ins[i])), reverse=True)
        roles[scored[0]] = "lead"
        for i in scored[1:]:
            med = np.median([e[2] for e in by_ins[i]])
            roles[i] = "lead" if med >= 72 and len(by_ins[i]) > 0.5 * len(by_ins[scored[0]]) else "counter"

    m._roles = dict(roles)
    role_stats = {}
    for role in ("lead", "counter", "arp", "pad", "bass", "drums"):
        ins_l = [i for i, r in roles.items() if r == role]
        if not ins_l:
            continue
        evs = [e for i in ins_l for e in by_ins[i]]
        # monophonic lines: per (channel, instrument), consecutive onsets with gap < 2 bars
        ivh = Counter()
        lines = defaultdict(list)
        for e in evs:
            lines[(e[1], e[3])].append(e)
        nint = 0
        reps = steps = leaps = 0
        for key, le in lines.items():
            le.sort()
            for a, b in zip(le, le[1:]):
                if b[0] - a[0] > 2 * m.rows_per_measure:
                    continue
                iv = b[2] - a[2]
                ivh[max(-13, min(13, iv))] += 1
                nint += 1
                reps += iv == 0
                steps += 1 <= abs(iv) <= 2
                leaps += abs(iv) >= 5
        dur_h = Counter(_bucket(e[5], DUR_BUCKETS) for e in evs)
        ch_used = {e[1] for e in evs}
        notes = [e[2] for e in evs]
        vols = [e[4] for e in evs]
        st = {
            "instruments": len(ins_l),
            "channels": len(ch_used),
            "notes": len(evs),
            "onsets_per_beat": round(len(evs) / max(nrows / rpb, 1), 3),
            "register_it_note": _pct(notes),
            "range_semitones": int(max(notes) - min(notes)),
            "duration_rows_hist": _norm(dur_h, 3),
            "note_volume": _pct(vols),
        }
        if role != "drums" and nint:
            st["interval_hist"] = {_ivlabel(k): round(v / nint, 4) for k, v in sorted(ivh.items())}
            st["repeat_ratio"] = round(reps / nint, 3)
            st["step_ratio"] = round(steps / nint, 3)
            st["leap_ratio_ge5"] = round(leaps / nint, 3)
            st["ascending_ratio"] = round(sum(v for k, v in ivh.items() if k > 0) / nint, 3)
        role_stats[role] = st

    # ---------------- groove: positional onset probability per percussion class -------
    rpm = m.rows_per_measure or 16
    groove = {}
    bars = max(1, nrows // rpm)
    for pc in ("kick", "snare", "hat", "tom", "perc"):
        ins_l = [i for i, c in perc_class.items() if c == pc]
        if not ins_l:
            continue
        hits = Counter()
        rowsets = {e[0] for i in ins_l for e in by_ins[i]}
        for r in rowsets:
            hits[r % rpm] += 1
        # only bars in which this class plays at all
        bars_active = len({r // rpm for r in rowsets})
        groove[pc] = {"bars_active_fraction": round(bars_active / bars, 3),
                      "position_probability": [round(hits.get(p, 0) / max(bars_active, 1), 3) for p in range(rpm)]}

    # ---------------- tonality ----------------
    pcw = np.zeros(12)
    tonal = [e for e in events if roles.get(e[3]) not in ("drums", None)]
    for (st, ch, note, ins, vol, dur) in tonal:
        pcw[note % 12] += min(dur, 2 * rpm) * (vol / 64 + 0.25)
    best = None
    for mode, prof in (("major", _KK_MAJ), ("minor", _KK_MIN)):
        for t in range(12):
            r = float(np.corrcoef(pcw, np.roll(prof, t))[0, 1]) if pcw.sum() else 0
            if best is None or r > best[0]:
                best = (r, t, mode)
    r, tonic, mode = best
    rel = np.roll(pcw, -tonic)
    tonality = {"key": PC_NAMES[tonic], "mode": mode, "correlation": round(r, 3),
                "pitch_class_weight_rel_tonic": [round(float(x / max(rel.sum(), 1e-9)), 4) for x in rel]}

    # ---------------- harmony: 2-beat windows, triad template match ----------------
    win = rpb * 2
    nwin = nrows // win + 1
    W = np.zeros((nwin, 12))
    for (st, ch, note, ins, vol, dur) in tonal:
        d = min(dur, 2 * rpm)
        w8 = (vol / 64 + 0.25) * (1.5 if roles[ins] == "bass" else 1.0)
        for rr in range(st, st + d):
            W[rr // win, note % 12] += w8
    chords = []
    for wv in W:
        if wv.sum() < 1e-6:
            chords.append(None); continue
        bs = None
        for q, tpl in _CHORDS.items():
            for root in range(12):
                inside = sum(wv[(root + i) % 12] for i in tpl)
                score = inside / len(tpl) - 0.5 * (wv.sum() - inside) / (12 - len(tpl))
                if q == "5":
                    score *= 0.9
                if bs is None or score > bs[0]:
                    bs = (score, root, q)
        _, root, q = bs
        chords.append((_DEG[(root - tonic) % 12], q))
    seq = []
    runs = []
    for c in chords:
        if c is None:
            continue
        if seq and seq[-1] == c:
            runs[-1] += 1
        else:
            seq.append(c); runs.append(1)
    m._chord_seq = list(seq)
    m._key = (tonic, mode)
    trans = Counter()
    for a, b in zip(seq, seq[1:]):
        trans[(f"{a[0]}:{a[1]}", f"{b[0]}:{b[1]}")] += 1
    harmony = {
        "window_beats": 2,
        "chord_hist": _norm(Counter(f"{d}:{q}" for d, q in seq), 3),
        "quality_hist": _norm(Counter(q for _, q in seq), 3),
        "harmonic_rhythm_beats": _pct([x * 2 for x in runs]),
        "transition_counts": {f"{a}>{b}": v for (a, b), v in sorted(trans.items(), key=lambda kv: -kv[1])},
    }

    # ---------------- phrases (lead) ----------------
    phr = []
    lead_ins = [i for i, r in roles.items() if r == "lead"]
    for i in lead_ins:
        lines = defaultdict(list)
        for e in by_ins[i]:
            lines[e[1]].append(e)
        for le in lines.values():
            le.sort()
            start = le[0][0]
            prev_end = le[0][0] + le[0][5]
            for e in le[1:]:
                if e[0] - prev_end >= rpb or e[0] - start > 8 * rpm:
                    phr.append((prev_end - start) / rpb)
                    start = e[0]
                prev_end = e[0] + e[5]
            phr.append((prev_end - start) / rpb)
    phrases = {"lead_phrase_beats": _pct(phr, (10, 25, 50, 75, 90)),
               "lead_phrase_bars_hist": _norm(Counter(_bucket(round(p / (rpm / rpb)), [0, 1, 2, 4, 8, 16]) for p in phr), 3)}

    # ---------------- echo: same note+instrument repeated on another channel after d rows ----
    echo = Counter()
    by_row = defaultdict(list)
    for e in events:
        by_row[e[0]].append(e)
    nonperc_onsets = 0
    for e in events:
        if roles.get(e[3]) in ("drums", None):
            continue
        nonperc_onsets += 1
        for d in range(1, 9):
            if any(f[1] != e[1] and f[2] == e[2] and f[3] == e[3] and f[4] < e[4] for f in by_row.get(e[0] + d, ())):
                echo[d] += 1
                break
    echo_stats = {"echoed_onset_fraction": round(sum(echo.values()) / max(nonperc_onsets, 1), 3),
                  "delay_rows_hist": {str(k): v for k, v in sorted(echo.items())}}

    # ---------------- effects ----------------
    fxc = Counter()
    vfxc = Counter()
    fx_by_role = defaultdict(Counter)
    arp_iv = Counter()
    vib_speed, vib_depth, vslide = [], [], []
    for ar, (oi, pi, r, row, sp, tp) in enumerate(rows):
        for ch in range(min(nch, len(row))):
            c = row[ch]
            if c.fx:
                n, p = c.fx
                fxc[n] += 1
                if n == "arpeggio" and p:
                    arp_iv[p >> 4] += 1
                    arp_iv[p & 15] += 1
                if n in ("vibrato", "finevib") and p:
                    vib_speed.append(p >> 4); vib_depth.append(p & 15)
                if n == "volslide":
                    vslide.append((p >> 4) - (p & 15) if (p >> 4) and not (p & 15) or not (p >> 4) else 0)
            if c.vfx:
                vfxc[c.vfx[0]] += 1
    per1k = 1000 / max(nrows, 1)
    effects = {
        "per_1000_rows": {k: round(v * per1k, 2) for k, v in fxc.most_common()},
        "volume_column_fx_per_1000_rows": {k: round(v * per1k, 2) for k, v in vfxc.most_common()},
        "arpeggio_offset_hist": {str(k): v for k, v in sorted(arp_iv.items())},
        "vibrato_speed": _pct(vib_speed), "vibrato_depth": _pct(vib_depth),
        "volslide_signed_rate": _pct(vslide),
    }

    # ---------------- mix ----------------
    used_ch = sorted({e[1] for e in events})
    pans = [m.channel_pan[c] for c in used_ch if c < len(m.channel_pan) and m.channel_pan[c] is not None]
    panfx = Counter()
    for ar, (oi, pi, r, row, sp, tp) in enumerate(rows):
        for c in row:
            if c.fx and c.fx[0] == "setpan":
                panfx[_bucket(c.fx[1] * 64 // 256 if m.fmt != "s3m" else c.fx[1] // 2, [8, 24, 40, 56, 64])] += 1
            if c.vfx and c.vfx[0] == "setpan":
                panfx[_bucket(c.vfx[1], [8, 24, 40, 56, 64])] += 1
    mix = {
        "channels_used": len(used_ch),
        "channel_pan_hist_0_64": dict(Counter(_bucket(p, [8, 24, 40, 56, 64]) for p in pans)),
        "pan_command_hist_0_64": dict(panfx),
        "global_volume": m.global_volume, "mix_volume": m.mix_volume,
        "max_simultaneous_voices": int(max(Counter(r for e in events for r in range(e[0], e[0] + min(e[5], 64))).values() or [0])),
        "mean_onsets_per_row": round(len(events) / max(nrows, 1), 3),
    }

    return {
        "source": {"file": name, "format": m.fmt, "title": m.title, "channels_declared": nch},
        "timing": timing, "structure": structure, "samples": samples,
        "roles": role_stats,
        "role_instrument_counts": dict(Counter(roles.values())),
        "pitched_instruments_with_detected_tuning_offset": tuned,
        "percussion_classes": dict(Counter(perc_class.values())),
        "groove": groove, "tonality": tonality, "harmony": harmony, "phrases": phrases,
        "echo": echo_stats, "effects": effects, "mix": mix,
    }


def aggregate(profiles: list[dict]) -> dict:
    """Combine per-module profiles into one generator-facing style profile."""
    def mean(path):
        vals = []
        for p in profiles:
            v = p
            try:
                for k in path:
                    v = v[k]
            except (KeyError, TypeError):
                continue
            if isinstance(v, (int, float)):
                vals.append(v)
        return round(float(np.mean(vals)), 3) if vals else None

    def merge_hist(path):
        acc = Counter()
        n = 0
        for p in profiles:
            v = p
            try:
                for k in path:
                    v = v[k]
            except (KeyError, TypeError):
                continue
            if not v:
                continue
            tot = sum(v.values()) or 1
            for k, x in v.items():
                acc[k] += x / tot
            n += 1
        return {k: round(x / max(n, 1), 4) for k, x in sorted(acc.items(), key=lambda kv: kv[0])}

    out = {
        "modules": [p["source"]["file"] for p in profiles],
        "timing": {"effective_bpm_mean": mean(["timing", "effective_bpm"]),
                   "effective_bpm_each": [p["timing"]["effective_bpm"] for p in profiles],
                   "speed_each": [p["timing"]["initial_speed"] for p in profiles],
                   "rows_per_beat": 4,
                   "duration_s_mean": mean(["timing", "duration_s_walked"])},
        "structure": {"orders_mean": mean(["structure", "orders"]),
                      "unique_patterns_mean": mean(["structure", "unique_patterns_used"]),
                      "density_curve_mean": [round(float(np.mean([p["structure"]["onsets_per_row_by_progress_decile"][i] for p in profiles])), 3) for i in range(10)]},
        "samples": {"rate_hist": merge_hist(["samples", "rate_hist_hz_le"]),
                    "bits_hist": merge_hist(["samples", "bits_hist"]),
                    "loop_fraction_mean": mean(["samples", "loop_fraction"]),
                    "length_seconds_median_each": [p["samples"]["length_seconds"]["p50"] if p["samples"]["length_seconds"] else None for p in profiles]},
        "roles": {},
        "groove": {},
        "tonality": {"modes": [p["tonality"]["mode"] for p in profiles],
                     "pitch_class_weight_rel_tonic_mean": [round(float(np.mean([p["tonality"]["pitch_class_weight_rel_tonic"][i] for p in profiles])), 4) for i in range(12)]},
        "harmony": {"quality_hist": merge_hist(["harmony", "quality_hist"]),
                    "chord_hist": merge_hist(["harmony", "chord_hist"]),
                    "harmonic_rhythm_beats_p50_each": [p["harmony"]["harmonic_rhythm_beats"]["p50"] if p["harmony"]["harmonic_rhythm_beats"] else None for p in profiles]},
        "phrases": {"lead_phrase_bars_hist": merge_hist(["phrases", "lead_phrase_bars_hist"])},
        "echo": {"echoed_onset_fraction_mean": mean(["echo", "echoed_onset_fraction"]),
                 "delay_rows_hist": merge_hist(["echo", "delay_rows_hist"])},
        "effects": {"per_1000_rows_mean": {}},
        "mix": {"channels_used_mean": mean(["mix", "channels_used"]),
                "max_simultaneous_voices_each": [p["mix"]["max_simultaneous_voices"] for p in profiles],
                "channel_pan_hist": merge_hist(["mix", "channel_pan_hist_0_64"])},
    }
    # transitions: sum normalised counts
    tr = Counter()
    for p in profiles:
        t = p["harmony"]["transition_counts"]
        tot = sum(t.values()) or 1
        for k, v in t.items():
            tr[k] += v / tot
    out["harmony"]["transition_weights"] = {k: round(v / len(profiles), 4) for k, v in tr.most_common(40)}
    fx_all = set(k for p in profiles for k in p["effects"]["per_1000_rows"])
    out["effects"]["per_1000_rows_mean"] = {k: round(float(np.mean([p["effects"]["per_1000_rows"].get(k, 0) for p in profiles])), 2) for k in sorted(fx_all)}
    vfx_all = set(k for p in profiles for k in p["effects"]["volume_column_fx_per_1000_rows"])
    out["effects"]["volume_column_per_1000_rows_mean"] = {k: round(float(np.mean([p["effects"]["volume_column_fx_per_1000_rows"].get(k, 0) for p in profiles])), 2) for k in sorted(vfx_all)}
    out["effects"]["arpeggio_offset_hist"] = merge_hist(["effects", "arpeggio_offset_hist"])
    for role in ("lead", "counter", "arp", "pad", "bass", "drums"):
        have = [p["roles"][role] for p in profiles if role in p["roles"]]
        if not have:
            continue
        r = {"modules_with_role": len(have),
             "onsets_per_beat_mean": round(float(np.mean([h["onsets_per_beat"] for h in have])), 3),
             "register_p50_mean": round(float(np.mean([h["register_it_note"]["p50"] for h in have])), 1),
             "register_p10_mean": round(float(np.mean([h["register_it_note"]["p10"] for h in have])), 1),
             "register_p90_mean": round(float(np.mean([h["register_it_note"]["p90"] for h in have])), 1),
             }
        acc = Counter()
        for h in have:
            for k, v in h["duration_rows_hist"].items():
                acc[k] += v / len(have)
        r["duration_rows_hist"] = {k: round(v, 4) for k, v in acc.items()}
        if role != "drums":
            ih = Counter()
            for h in have:
                for k, v in h.get("interval_hist", {}).items():
                    ih[k] += v / len(have)
            r["interval_hist"] = {k: round(v, 4) for k, v in sorted(ih.items(), key=lambda kv: _ivkey(kv[0]))}
            for key in ("repeat_ratio", "step_ratio", "leap_ratio_ge5", "ascending_ratio"):
                vals = [h[key] for h in have if key in h]
                if vals:
                    r[key] = round(float(np.mean(vals)), 3)
        out["roles"][role] = r
    for pc in ("kick", "snare", "hat", "tom", "perc"):
        have = [p["groove"][pc] for p in profiles if pc in p["groove"] and len(p["groove"][pc]["position_probability"]) == 16]
        if have:
            out["groove"][pc] = {"modules": len(have),
                                 "position_probability_16": [round(float(np.mean([h["position_probability"][i] for h in have])), 3) for i in range(16)]}
    return out


def check_profile_safe(obj, path="$"):
    """Raise if any list in the profile looks like a sequence of note values (or anything longer
    than the fixed-size aggregate vectors we intend to emit)."""
    allowed_len = {10, 12, 16, 3, 4}
    if isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(k, str) and k.count(">") > 1:
                raise ValueError(f"{path}.{k}: n-gram key longer than 2")
            check_profile_safe(v, f"{path}.{k}")
    elif isinstance(obj, list):
        if all(isinstance(x, (int, float)) or x is None for x in obj):
            if len(obj) > 2 and len(obj) not in allowed_len and not path.endswith("_each"):
                raise ValueError(f"{path}: numeric list of length {len(obj)} not an allowed aggregate size")
        for i, x in enumerate(obj):
            check_profile_safe(x, f"{path}[{i}]")
