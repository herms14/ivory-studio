import zipfile, re
from fractions import Fraction as F
import xml.etree.ElementTree as ET
from ottava import lines, mend


def positions(book):
    bars = []
    with zipfile.ZipFile(book) as z:
        for name in sorted(
            [n for n in z.namelist() if n.startswith("sheet#") and n.endswith(".xml")],
            key=lambda n: int(n.split("/")[0][6:]),
        ):
            page = int(name.split("/")[0][6:]) - 1
            root = ET.fromstring(z.read(name))
            w, h = [float(root.find("picture").get(k)) for k in ("width", "height")]
            for system in root.iter("system"):
                heads = {}
                for head in system.iter("head"):
                    b = head.find("bounds")
                    if b is None:
                        continue
                    x, y, bw, bh = [int(b.get(k)) for k in ("x", "y", "w", "h")]
                    heads[head.get("id")] = [
                        round((x + bw / 2) / w, 6),
                        round((y + bh / 2) / h, 6),
                        round(bw / w, 6),
                    ]
                chords = {}
                for rel in system.iter("relation"):
                    if (
                        rel.get("target") in heads
                        and rel.find("containment") is not None
                    ):
                        chords.setdefault(rel.get("source"), []).append(
                            heads[rel.get("target")]
                        )
                for j, stack in enumerate(system.findall("stack")):
                    slots = {
                        s.get("id"): F(s.get("time-offset")) * 4
                        for s in stack.findall("slot")
                        if s.get("time-offset")
                    }
                    bar = {}
                    for part in system.findall("part"):
                        if j >= len(part.findall("measure")):
                            continue
                        for v in part.findall("measure")[j].findall("voice"):
                            for item in v.findall("slots/entry"):
                                slot = item.findtext("key")
                                val = item.find("value")
                                if (
                                    slot not in slots
                                    or val is None
                                    or val.get("status") != "BEGIN"
                                ):
                                    continue
                                pts = chords.get(val.get("chord"))
                                if not pts:
                                    continue
                                for key in (v.get("id"), "*"):
                                    bar.setdefault((slots[slot], key), []).extend(pts)
                    bars.append((page, bar))
    return bars


def locate(bars, j, offset, voice):
    if j >= len(bars):
        return
    page, bar = bars[j]
    points = bar.get((offset, voice)) or bar.get((offset, "*"))
    if not points and bar:
        t = min((k[0] for k in bar), key=lambda t: abs(t - offset))
        if abs(t - offset) <= F(1, 8):
            points = bar.get((t, "*"))
    if points and page is not None:
        return [page, points]


# Audiveris sometimes draws a bar on the page that it leaves out of the MusicXML (or the reverse).
# Pairing bars by count would then put every later note one bar behind, so measures and page bars
# are aligned by their note onsets, skipping a bar on either side only when the rhythm shows it.
def align(onsets, count, bars, window=40):
    n, m = count, len(bars)
    offs = [{k[0] for k in b} for _, b in bars]

    def fit(i, j):
        a = onsets.get(i, set())
        if not a:
            return 0.3 if not offs[j] else 0
        return len(a & offs[j]) / len(a)

    GAP = -0.6
    NEG = float("-inf")
    best = [[NEG] * (m + 1) for _ in range(n + 1)]
    step = [[0] * (m + 1) for _ in range(n + 1)]
    best[0][0] = 0
    for j in range(1, m + 1):
        best[0][j] = best[0][j - 1] + GAP
        step[0][j] = 2
    for i in range(1, n + 1):
        lo = max(0, i - window)
        hi = min(m, i + window)
        if lo == 0:
            best[i][0] = best[i - 1][0] + GAP
            step[i][0] = 1
        for j in range(max(1, lo), hi + 1):
            options = (
                (best[i - 1][j - 1] + fit(i - 1, j - 1), 0),
                (best[i - 1][j] + GAP, 1),
                (best[i][j - 1] + GAP, 2),
            )
            best[i][j], step[i][j] = max(options)
    # The piece may end before the page bars do (another movement follows), so finish at the best column.
    j = max(range(m + 1), key=lambda c: best[n][c])
    i = n
    pairs = {}
    used = j
    while i > 0 or j > 0:
        k = step[i][j] if i > 0 and j > 0 else (1 if j == 0 else 2)
        if k == 0:
            pairs[i - 1] = j - 1
            i -= 1
            j -= 1
        elif k == 1:
            i -= 1
        else:
            j -= 1
    return [bars[pairs[i]] if i in pairs else (None, {}) for i in range(n)], used


def movements(path):
    return sorted(
        path.rglob("*.mxl"),
        key=lambda x: int((re.findall(r"mvt(\d+)", x.name) or ["0"])[0]),
    )


def readbook(path, score):
    book = next(path.rglob("*.omr"))
    bars = positions(book)
    octaves = lines(book)
    result = dict(seq=[], tempo=None, empty=[], books=[])
    for f in movements(path):
        data = f.read_bytes()
        onsets = {}
        count = score(data, (), onsets)["count"]
        matched, used = align(onsets, count, bars)
        data = mend(data, octaves, score, matched)
        result["books"].append(data)
        data = score(data, matched)
        bars = bars[used:]
        result["seq"].extend(data["seq"])
        result["tempo"] = result["tempo"] or data["tempo"]
        result["empty"] += data["empty"]
    if not result["seq"]:
        raise ValueError()
    return result
