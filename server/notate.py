# Turns a transcribed performance (seconds) into a score (beats, bars, two hands) in the same
# shape studio.score() produces. Standard library only, so it can be tested without the model.
import bisect, difflib, math, statistics

NAMES = {
    4: "whole",
    3: "dotted half",
    2: "half",
    1.5: "dotted quarter",
    1: "quarter",
    0.75: "dotted eighth",
    0.5: "eighth",
    0.25: "sixteenth",
}


def tidy(notes):
    # Drop specks and join double triggers of one key.
    out = []
    last = {}
    for on, off, n, v in sorted(notes):
        if off - on < 0.02 or v < 8 or not 21 <= n <= 108:
            continue
        p = last.get(n)
        if p and on - p[0] < 0.045:
            p[1] = max(p[1], off)
            continue
        # A key heard for an instant and then properly is one stroke, not two.
        if p and on - p[0] < 0.16 and p[1] - p[0] < 0.08:
            p[1] = max(p[1], off)
            p[3] = max(p[3], v)
            continue
        # Strings still ringing under the pedal can sound like a faint second stroke.
        if (
            p
            and on - p[0] < 1
            and (v < 0.72 * p[3] or v < 0.84 * p[3] and off - on < 0.08)
        ):
            p[1] = max(p[1], off)
            continue
        if p and p[1] > on:
            p[1] = on
        last[n] = [on, off, n, v]
        out.append(last[n])
    return out


def onsets(notes, gap=0.04):
    # Notes struck together become one attack. So does a rolled chord: three or more keys in quick
    # succession from the bottom up, followed by a rest from new keys.
    out = []
    roll = {}
    where = {}
    for i, x in enumerate(notes):
        if i in roll:
            continue
        chain = [i]
        j = i + 1
        while j < len(notes) and notes[j][0] - notes[chain[-1]][0] < 0.1:
            y = notes[j]
            z = notes[chain[-1]]
            if y[2] > z[2]:
                chain.append(j)
            # The other hand may strike below while the chord unfolds.
            elif y[2] > x[2] - 8:
                chain = []
                break
            j += 1
        if (
            len(chain) > 2
            and 0.06 < notes[chain[-1]][0] - x[0] < 0.4
            and notes[chain[-1]][2] - x[2] < 30
        ):
            for k in chain[1:]:
                roll[k] = i
    for i, x in enumerate(notes):
        g = where.get(roll.get(i))
        if g is not None and x[2] not in [y[2] for y in g[1]]:
            g[1].append(x)
            where[i] = g
            continue
        if out and x[0] - out[-1][0] <= gap and x[2] not in [y[2] for y in out[-1][1]]:
            out[-1][1].append(x)
        else:
            out.append([x[0], [x]])
        where[i] = out[-1]
    for g in out:
        g[0] = statistics.median(x[0] for x in g[1])
    return out


FITS = [
    (m, k)
    for m in (1, 2, 3)
    for k in (1, 2, 3, 4)
    if m == 1 or (m, k) in ((2, 1), (2, 3), (3, 1), (3, 2))
]


def walk(gaps, ref):
    # Trackers drift between counting every beat and every other one. Read each stretch of m gaps as
    # k beats of a slowly changing length, so one pulse runs through the piece.
    out = []
    i = 0
    while i < len(gaps):
        best = None
        for m, k in FITS:
            if i + m > len(gaps):
                continue
            beat = sum(gaps[i : i + m]) / k
            cost = (
                abs(math.log(beat / ref))
                + 0.2 * (m - 1)
                + 0.07 * (k - 1)
                + (0.12 if (m, k) in ((2, 3), (3, 2)) else 0)
            )
            if best is None or cost < best[0]:
                best = (cost, m, k, beat)
        _, m, k, beat = best
        out.append((m, k, beat))
        ref *= max(0.8, min(1.25, beat / ref)) ** 0.35
        i += m
    return out


def level(b, ref):
    gaps = [y - x for x, y in zip(b, b[1:])]
    # Start where the pulse is most settled and read outwards in both directions.
    fit = [abs(math.log(g / ref)) < 0.16 for g in gaps]
    run = best = 0
    mid = 0
    for i, f in enumerate(fit):
        run = run + 1 if f else 0
        if run > best:
            best = run
            mid = i - run // 2
    right = [(m, k, x) for m, k, x in walk(gaps[mid:], ref)]
    left = walk(gaps[:mid][::-1], ref)
    out = [b[mid]]
    t = b[mid]
    for m, k, x in right:
        for _ in range(k):
            t += x
            out.append(t)
    t = b[mid]
    for m, k, x in left:
        for _ in range(k):
            t -= x
            out.insert(0, t)
    return out


def smooth(beats, attacks=(), hold=None):
    b = sorted(beats)
    if len(b) < 6:
        return b
    gaps = sorted(math.log(y - x) for x, y in zip(b, b[1:]) if y - x > 0.12)
    main = math.exp(max(gaps, key=lambda g: sum(abs(g - h) < 0.12 for h in gaps)))
    best = None
    if hold:
        main = hold
    for f in (1,) if hold else (1, 2 / 3, 1.5):
        grid = level(b, main * f)
        if not 0.24 < main * f < 2:
            continue
        cells = {}
        for t in attacks:
            i = bisect.bisect_right(grid, t) - 1
            if 0 <= i < len(grid) - 1:
                x = (t - grid[i]) / (grid[i + 1] - grid[i])
                i, x = (i + 1, x - 1) if x > 0.88 else (i, x)
                cells.setdefault(i, []).append(max(0, x))
        cost = sum(snap(c)[0] for c in cells.values()) / max(
            1, sum(map(len, cells.values()))
        ) + (0 if f == 1 else 0.012)
        if best is None or cost < best[0]:
            best = (cost, grid)
    return best[1] if best else b


def clock(beats, first, last):
    b = list(beats)
    gaps = [max(0.2, y - x) for x, y in zip(b, b[1:])]
    head = statistics.median(gaps[:5])
    tail = statistics.median(gaps[-5:])
    lead = 0
    while b[0] > first + 0.001:
        b.insert(0, b[0] - head)
        lead += 1
    while b[-1] < last + tail:
        b.append(b[-1] + tail)

    def at(t):
        i = max(0, min(len(b) - 2, bisect.bisect_right(b, t) - 1))
        return i + (t - b[i]) / (b[i + 1] - b[i])

    return b, lead, at


def meter(beats, downs, hold=None):
    # One meter for the piece and the bar phase that agrees best with the heard downbeats.
    idx = [min(range(len(beats)), key=lambda i: abs(beats[i] - d)) for d in downs]
    gaps = [y - x for x, y in zip(idx, idx[1:]) if 2 <= y - x <= 7]
    best = (-1, 4, 0)
    for size in (hold,) if hold else (2, 3, 4, 6):
        share = gaps.count(size) / max(1, len(gaps))
        for phase in range(size):
            hit = sum(i % size == phase for i in idx) / max(1, len(idx))
            best = max(best, (share + hit * 0.5, size, -phase))
    if not gaps and not hold:
        return 4, 0
    _, size, phase = best
    phase = -phase
    # Two-beat bars are nearly always half of a four-beat bar: join them where the downbeats agree most.
    if size == 2:
        size = 4
        phase = max(
            (phase, phase + 2),
            key=lambda p: (sum(i % 4 == p for i in idx), idx[0] % 4 == p),
        )
    return size, phase


def rebar(beats, downs, groups, size, phase):
    # A long pause or a slowing can hide a beat or add one, which would shift every bar after it.
    # Follow the place in the bar beat by beat; where it has to jump, count out the pause instead.
    n = len(beats)
    if n < 4 * size:
        return beats, phase
    hit = [0] * n
    low = [None] * n
    ref = statistics.median(y - x for x, y in zip(beats, beats[1:]))
    for d in downs:
        i = min(
            range(
                max(0, bisect.bisect(beats, d) - 1), min(n, bisect.bisect(beats, d) + 1)
            ),
            key=lambda i: abs(beats[i] - d),
        )
        if abs(beats[i] - d) < 0.12:
            hit[i] = 1
    for t, ns in groups:
        k = bisect.bisect(beats, t)
        i = min(range(max(0, k - 1), min(n, k + 1)), key=lambda i: abs(beats[i] - t))
        if abs(beats[i] - t) < 0.16 * ref + 0.03:
            m = min(x[2] for x in ns)
            low[i] = m if low[i] is None else min(low[i], m)
    for i, m in enumerate(low):
        near = [x for x in low[max(0, i - size + 1) : i + size] if x is not None]
        if m is not None and m == min(near) and near.count(m) <= 2:
            hit[i] += 0.7
    # A jump is believable where the pulse breaks off, and nearly never elsewhere.
    hole = [0] + [max(0, (y - x) / ref - 1.25) for x, y in zip(beats, beats[1:])]
    best = [-(p != (-phase) % size) * 2.0 for p in range(size)]
    back = []
    for i in range(n):
        if i:
            jump = JUMP / (1 + 4 * max(hole[max(0, i - 1) : i + 2]))
            row = []
            link = []
            for p in range(size):
                q = max(
                    range(size),
                    key=lambda q: best[q] - (jump if (q + 1) % size != p else 0),
                )
                row.append(best[q] - (jump if (q + 1) % size != p else 0))
                link.append(q)
            best = row
            back.append(link)
        best = [v + (hit[i] if p == 0 else -0.35 * hit[i]) for p, v in enumerate(best)]
    p = max(range(size), key=best.__getitem__)
    path = [p]
    for link in reversed(back):
        p = link[p]
        path.append(p)
    path.reverse()
    out = [beats[0]]
    for i in range(1, n):
        extra = (path[i] - path[i - 1] - 1) % size
        gap = beats[i] - beats[i - 1]
        out += [beats[i - 1] + gap * k / (extra + 1) for k in range(1, extra + 1)] + [
            beats[i]
        ]
    return out, (-path[0]) % size


def ending(notes):
    # A recording left running picks up whatever plays next. A long silence near the very end, with
    # only a little after it, is where the piece stopped.
    for i in range(len(notes) * 17 // 20, len(notes)):
        if i and notes[i][0] - notes[i - 1][0] > 5 and i > 40:
            return i
    return len(notes)


def again(notes):
    # A player on repeat starts the piece over after a silence. Returns where the first time ends.
    for i in range(len(notes) - 1, len(notes) // 2, -1):
        if notes[i][0] - notes[i - 1][0] > 3 and len(notes) - i >= 12:
            a = [x[2] for x in notes[i : i + 80]]
            b = [x[2] for x in notes[: len(a)]]
            if difflib.SequenceMatcher(None, a, b, False).ratio() > 0.8:
                return i
    return len(notes)


VERSION = 4  # raise when the writing improves; saved recordings are then written again
PRIOR = {1: 0, 2: 0.012, 4: 0.035, 3: 0.05}


def snap(group, prior=PRIOR):
    # One beat's onsets (positions 0..1) on the simplest grid that explains them.
    best = None
    for div, cost in prior.items():
        err = sum(min(abs(x - k / div) for k in range(div + 1)) ** 2 for x in group)
        score = err * 4 + cost
        taken = sorted((round(x * div), x) for x in group)
        # Two attacks on one grid point are a rolled chord if close, and a wrong grid if not.
        score += sum(
            0.06 * min(1, max(0, y[1] - x[1] - 0.1) / 0.12)
            for x, y in zip(taken, taken[1:])
            if x[0] == y[0]
        )
        # One late note in a beat is an eighth played freely; a triplet shows at least two of its parts.
        if div == 3 and {k for k, _ in taken if 0 < k < 3} == {1}:
            score += LONE
        if best is None or score < best[0]:
            best = (score, div)
    return best


def habits(cells):
    # A piece written in eighths rarely has one lone sixteenth: learn which grids it uses.
    prior = PRIOR
    for _ in range(3):
        count = {d: 0.5 for d in PRIOR}
        for c in cells:
            count[snap(c, prior)[1]] += 1
        total = sum(count.values())
        prior = {d: PRIOR[d] * 0.5 + 0.013 * -math.log(count[d] / total) for d in PRIOR}
    return prior


SIZE = 2
HOME = 0.8
JUMP = 14
ECHO = 1.0
LEAP = 1
IDLE = 1
NEAR = 3
GAP = 0.25
REACH = 6
FAR = 0.3
LONE = 0.05
RARE = 0.45


def hands(steps, bar=4, phase=0):
    # The result depends on where the search starts, so start in several places and keep the reading
    # that explains the piece best: compact hands and a pattern that repeats.
    return min(
        (share(steps, mid, bar, phase) for mid in (58, 64, 69, 74)), key=lambda x: x[0]
    )[1]


def reach(d):
    # Past a few keys, further away in the same position matters less and less.
    d = abs(d)
    return d if d <= REACH else REACH + (d - REACH) * FAR


def share(steps, middle, bar, phase, near=8):
    # Each hand has a place on the keyboard that moves slowly. Find both places from the notes around
    # each attack, give every note to the closer hand, and repeat until it settles.
    rows = [sorted({x[2] for x in ns}) for _, ns in steps]
    at = [q for q, _ in steps]
    cut = []
    split = [sum(k < middle for k in r) for r in rows]
    total = 0

    def centre(i, side):
        w = t = 0
        j = i
        for step in (1, -1):
            j = i if step == 1 else i - 1
            while 0 <= j < len(rows) and abs(at[j] - at[i]) <= near:
                ks = rows[j][split[j] :] if side else rows[j][: split[j]]
                if ks:
                    g = 1 / (1.5 + abs(at[j] - at[i]))
                    w += g
                    t += g * sum(ks) / len(ks)
                j += step
        # Lean a little towards where this hand plays in the whole piece.
        if home[side]:
            w += HOME
            t += HOME * home[side]
        return t / w if w else None

    # Accompaniment repeats: how many keys each hand usually has at this place in the bar, learned
    # from the piece itself and from the bars nearby.
    place = [round((q - phase) % bar * 4) % (4 * bar) for q in at]
    number = [int((q - phase) // bar) for q in at]
    for turn in range(10):
        allOf = [[0.5] * 12, [0.5] * 12]
        here = {}
        for ks, c, p, b in zip(rows, split, place, number):
            for h in (0, 1):
                n = min(11, len(ks) - c if h else c)
                allOf[h][n] += 1
                here.setdefault((h, p), []).append((b, n))
        home = [
            (lambda k: sum(k) / len(k) if k else None)(
                [
                    sum(x) / len(x)
                    for ks, c in zip(rows, split)
                    for x in [ks[c:] if h else ks[:c]]
                    if x
                ]
            )
            for h in (0, 1)
        ]
        whole = [[x / sum(a) for x in a] for a in allOf]

        def usual(h, p, b):
            seen = [0.0] * 12
            for bb, n in here.get((h, p), ()):
                if bb != b:
                    seen[n] += 1 / (1 + abs(bb - b) / 6)
            t = sum(seen)
            return [-math.log((x + 3 * w) / (t + 3)) for x, w in zip(seen, whole[h])]

        new = []
        total = 0
        for i, ks in enumerate(rows):
            lo, hi = centre(i, 0), centre(i, 1)
            if lo is None:
                lo = min(52, (hi or 72) - 14)
            if hi is None:
                hi = max(72, lo + 14)
            # Hands return to the keys they have just used.
            used = [set(), set()]
            for step in (1, -1):
                j = i + step
                while 0 <= j < len(rows) and abs(at[j] - at[i]) <= 6:
                    used[0].update(rows[j][: split[j]])
                    used[1].update(rows[j][split[j] :])
                    j += step
            # The melody's neighbours: dropping far below both for one note is a leap no line makes.
            tops = []
            for step in (1, -1):
                j = i + step
                while (
                    0 <= j < len(rows)
                    and abs(at[j] - at[i]) <= 4
                    and split[j] >= len(rows[j])
                ):
                    j += step
                if 0 <= j < len(rows) and abs(at[j] - at[i]) <= 4:
                    tops.append(rows[j][-1])
            far = [
                [min(8, min((abs(k - u) for u in us), default=8)) for k in ks]
                for us in used
            ]
            if hi - lo < 7:
                m = (hi + lo) / 2
                lo, hi = m - 3.5, m + 3.5
            memo = [usual(h, place[i], number[i]) for h in (0, 1)]
            best = None
            for c in range(len(ks) + 1):
                L, H = ks[:c], ks[c:]
                cost = (
                    sum(reach(k - lo) for k in L)
                    + sum(reach(k - hi) for k in H)
                    + sum(far[0][:c])
                    + sum(far[1][c:])
                )
                for h in (L, H):
                    if h:
                        cost += max(0, h[-1] - h[0] - 12) * 4 + max(0, len(h) - 5) * 20
                if H and len(tops) == 2:
                    cost += LEAP * min(24, max(0, min(tops) - H[-1]))
                # While the melody rests, a stray key well under its usual range belongs to the accompaniment.
                elif H and home[1]:
                    cost += IDLE * min(24, max(0, home[1] - NEAR - H[-1]))
                cost += SIZE * sum(
                    memo[h][min(11, len(x))] for h, x in enumerate((L, H))
                )
                if L and H:
                    cost -= GAP * min(H[0] - L[-1], 12)
                if best is None or cost < best[0]:
                    best = (cost, c)
            new.append(best[1])
            total += best[0]
        if new == split:
            break
        split = new
    # The first key of the right hand, or one past the top if the left hand has them all.
    return total, [ks[c] if c < len(ks) else ks[-1] + 1 for ks, c in zip(rows, split)]


def pace(beats, size, phase):
    # Where the playing slows or settles at a new speed: [(beat, words or beats a minute)].
    gaps = [y - x for x, y in zip(beats, beats[1:])]
    n = len(gaps)
    if n < 8 * size:
        return []
    bars = [
        (i, statistics.mean(gaps[i : i + size]))
        for i in range(phase, n - size + 1, size)
    ]
    usual = now = statistics.median(g for _, g in bars)
    out = []
    k = 0
    while k < len(bars):
        i, g = bars[k]
        ahead = [x for _, x in bars[k : k + 4]]
        new = statistics.median(ahead)
        if (
            len(ahead) > 2
            and abs(math.log(new / now)) > 0.11
            and all(abs(math.log(x / new)) < 0.09 for x in ahead[:3])
        ):
            now = new
            out.append(
                (i, "a tempo" if abs(math.log(new / usual)) < 0.05 else round(60 / new))
            )
            k += 1
            continue
        if g > now * 1.045:
            # Start the word on the beat where it begins to give, which may be just before the bar.
            j = k
            while j < len(bars) and bars[j][1] > now * 1.045 and j - k < 4:
                j += 1
            first = next(
                (b for b in range(max(0, i - 1), i + size) if gaps[b] > now * 1.045), i
            )
            most = max(x for _, x in bars[k:j])
            out.append((first, "rit." if most > now * 1.2 else "poco rit."))
            if j < len(bars) and abs(math.log(bars[j][1] / now)) < 0.045:
                out.append((bars[j][0], "a tempo"))
            k = j
            continue
        k += 1
    return out


def quiet(rows, size, phase):
    # Removes what the room adds: a key sounding again just after its stroke, no louder, at a place in
    # the beat where this hand hardly ever plays; and an octave above a bass note that is only its
    # overtone, in a piece whose left hand does not play octaves.
    bars = max(1, len({(q - phase) // size for q, _, _ in rows}))
    use = {}
    pairs = steps = 0
    for q, ns, s in rows:
        for h in (0, 1):
            ks = [x for x in ns if (x[2] >= s) == bool(h)]
            if ks:
                use[h, round(q % 1, 2)] = use.get((h, round(q % 1, 2)), 0) + 1
            if ks and not h:
                steps += 1
                pairs += any(y[2] - x[2] == 12 for x in ks for y in ks)
    beats = [max(1, use.get((h, 0.0), 0)) for h in (0, 1)]
    last = {}
    out = []
    for q, ns, s in rows:
        drop = set()
        for h in (0, 1):
            ks = [x for x in ns if (x[2] >= s) == bool(h)]
            off = round(q % 1, 2)
            if (
                ks
                and off
                and use[h, off] < RARE * beats[h]
                and all(
                    x[2] in last
                    and q - last[x[2]][0] <= 1
                    and x[3] <= 1.05 * last[x[2]][1]
                    for x in ks
                )
            ):
                drop.update(x[2] for x in ks)
            if ks and not h and pairs < 0.2 * steps:
                for x in ks:
                    if (
                        any(y[2] == x[2] - 12 and x[3] < 0.95 * y[3] for y in ks)
                        and len(ks) == 2
                    ):
                        drop.add(x[2])
        for x in ns:
            if x[2] not in drop:
                last[x[2]] = (q, x[3])
        left = [x for x in ns if x[2] not in drop]
        if left:
            out.append((q, left, s))
    return out


MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


def fifths(notes):
    w = [0] * 12
    for on, off, n, v in notes:
        w[n % 12] += min(off - on, 1.5)

    def r(p, k):
        x = [w[(i + k) % 12] for i in range(12)]
        a, b = sum(x) / 12, sum(p) / 12
        return sum((i - a) * (j - b) for i, j in zip(x, p)) / (
            (sum((i - a) ** 2 for i in x) * sum((j - b) ** 2 for j in p)) ** 0.5 or 1
        )

    _, k, minor = max(
        (r(p, k), k, m) for m, p in enumerate((MAJOR, MINOR)) for k in range(12)
    )
    major = (k + 3) % 12 if minor else k
    return (major * 7 + 5) % 12 - 5


def easier(rows, size, phase):
    # A plainer arrangement of what was played: the tune alone in the right hand, and a left hand that
    # moves in eighths or slower, with the outer two notes of its chords on strong beats and the bass
    # elsewhere. It only leaves notes out; nothing is added.
    out = []
    for q, ns, s in rows:
        right = [x for x in ns if x[2] >= s][-1:]
        left = [x for x in ns if x[2] < s]
        b = (q - phase) % size
        if abs(q * 2 - round(q * 2)) > 0.01:
            left = []
        elif len(left) > 1:
            left = [left[0]] if b % 2 else [left[0], left[-1]]
        if left or right:
            out.append((q, left + right, s))
    return out


def notate(notes, beats, downs, hold=None, whole=False, easy=False, shift=0):
    # hold=(beat length, bar size) keeps an earlier reading while more music arrives.
    pulse, bars = hold or (None, None)
    notes = tidy(notes)
    cut = min(again(notes), ending(notes)) if whole else len(notes)
    extra = 0
    if cut < len(notes):
        extra = round(max(x[1] for x in notes) - notes[cut][0])
        stop = notes[cut][0] - 1
        notes = notes[:cut]
        for x in notes:
            x[1] = min(x[1], stop)
        beats = [b for b in beats if b < notes[-1][0] + 0.3]
        downs = [b for b in downs if b < notes[-1][0] + 0.3]
    if not notes:
        raise ValueError("No piano notes were heard")
    groups = onsets(notes)
    beats = smooth(beats, [g[0] for g in groups], pulse)
    if len(beats) < 4:
        # Too little pulse to track: count in steady half seconds.
        beats = [groups[0][0] + 0.5 * i for i in range(4)]
    size, phase = meter(beats, downs, bars)
    beats, phase = rebar(beats, downs, groups, size, phase)
    grid, lead, at = clock(beats, groups[0][0], max(x[1] for x in notes))
    phase = (phase + lead) % size
    # A note just before a beat belongs to that beat.
    pos = [at(g[0]) for g in groups]
    byBeat = {}
    for i, p in enumerate(pos):
        byBeat.setdefault(int(p + 0.12), []).append(i)
    steps = {}
    prior = habits([[max(0, pos[i] - b) for i in m] for b, m in byBeat.items()])
    last = {}
    echo = set()
    for i, (t, ns) in enumerate(groups):
        # The room and the pedal can repeat a stroke a moment later, no louder.
        if all(
            x[2] in last and t - last[x[2]][0] < 0.36 and x[3] <= ECHO * last[x[2]][1]
            for x in ns
        ):
            echo.add(i)
        for x in ns:
            last[x[2]] = (t, x[3])
    for b, members in byBeat.items():
        real = [i for i in members if i not in echo]
        if (
            real
            and len(real) < len(members)
            and snap([max(0, pos[i] - b) for i in real], prior)[1]
            < snap([max(0, pos[i] - b) for i in members], prior)[1]
        ):
            members = real
        div = snap([max(0, pos[i] - b) for i in members], prior)[1]
        for i in members:
            q = b + max(0, round((pos[i] - b) * div)) / div
            steps.setdefault(round(q, 4), []).extend(groups[i][1])
    rows = sorted(steps.items())
    split = hands(rows, bar=size, phase=phase)
    # A key can only be struck once per attack.
    clean = []
    for (q, ns), s in zip(rows, split):
        seen = {}
        for x in ns:
            if x[2] not in seen or x[3] > seen[x[2]][3]:
                seen[x[2]] = x
        clean.append((q, sorted(seen.values(), key=lambda x: x[2]), s))
    clean = quiet(clean, size, phase)
    if easy:
        clean = easier(clean, size, phase)
    if shift:
        # Another key: every note moves together, so hands and rhythm stay as they are.
        clean = [
            (
                q,
                [
                    [x[0], x[1], x[2] + shift, x[3]]
                    for x in ns
                    if 21 <= x[2] + shift <= 108
                ],
                s + shift,
            )
            for q, ns, s in clean
        ]
        clean = [c for c in clean if c[1]]
    nextOn = [{}, {}]
    ends = [None] * len(clean)
    for i in range(len(clean) - 1, -1, -1):
        q, ns, s = clean[i]
        ends[i] = (nextOn[0].get("q"), nextOn[1].get("q"))
        for h in (0, 1):
            if any((x[2] >= s) == bool(h) for x in ns):
                nextOn[h] = {"q": q}
    start = clean[0][0]
    key = fifths([[x[0], x[1], x[2] + shift, x[3]] for x in notes])
    bar0 = start - ((start - phase) % size)
    seq = []
    for i, (q, ns, s) in enumerate(clean):
        no, off = divmod(round(q - bar0, 4), size)
        struck = sorted((x[2], x[0]) for x in ns)
        beat = clean[i + 1][0] - q if i + 1 < len(clean) else None
        out = []
        for on, offs, n, v in ns:
            right = n >= s
            raw = at(offs) - at(on)
            follow = ends[i][right]
            length = max(0.25, round(raw * 4) / 4)
            # Fill small gaps before the hand's next attack; pedalled notes may ring over it.
            if follow is not None and abs(follow - q - raw) < 0.3 * max(
                1, min(2, follow - q)
            ):
                length = follow - q
            length = round(min(length, 2 * size), 4)
            out.append(
                dict(
                    n=n,
                    length=length,
                    kind=NAMES.get(length, "note"),
                    line="Part 1 / staff "
                    + ("1 / voice 1" if right else "2 / voice 5"),
                    instrument="Piano",
                    tied=False,
                    vel=int(v),
                )
            )
        if beat is None:
            beat = max(min(x["length"], size) for x in out)
        seq.append(
            dict(
                measure=str(int(no) + 1),
                meter=f"{size}/4",
                offset=round(off, 4),
                beats=round(beat, 4),
                fifths=key,
                keys=[x["n"] for x in out],
                notes=out,
            )
        )
        # Struck clearly one after another from the bottom up: a rolled chord.
        for hand in (0, 1):
            k = [t for n, t in struck if (n >= s) == bool(hand)]
            if (
                len(k) > 2
                and k[-1] - k[0] > 0.06
                and all(y > x - 0.004 for x, y in zip(k, k[1:]))
            ):
                seq[-1].setdefault("rolled", []).append(1 if hand else 2)
    # The words belong to the attack they stand over.
    starts = [q for q, _, _ in clean]
    for b, text in pace(grid[: int(starts[-1]) + 2], size, phase % size):
        i = bisect.bisect_left(starts, b - 0.01)
        if i < len(seq):
            seq[i]["say"] = text
    gaps = [y - x for x, y in zip(beats, beats[1:])]
    t0 = notes[0][0]
    return dict(
        version=VERSION,
        trimmed=extra,
        seq=seq,
        tempo=round(60 / statistics.median(gaps)),
        meter=f"{size}/4",
        take=[
            [
                round(x[0] - t0, 3),
                min(108, max(21, x[2] + shift)),
                int(x[3]),
                round(x[1] - x[0], 3),
            ]
            for x in notes
        ],
    )
