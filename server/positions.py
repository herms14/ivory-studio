import re
import xml.etree.ElementTree as ET
import zipfile
from fractions import Fraction as F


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
    if points:
        return [page, points]


def readbook(path, score):
    bars = positions(next(path.rglob("*.omr")))
    result = dict(seq=[], tempo=None)
    for f in sorted(
        path.rglob("*.mxl"),
        key=lambda x: int((re.findall(r"mvt(\d+)", x.name) or ["0"])[0]),
    ):
        data = score(f.read_bytes(), bars)
        bars = bars[data.pop("count") :]
        result["seq"].extend(data["seq"])
        result["tempo"] = result["tempo"] or data["tempo"]
    if not result["seq"]:
        raise ValueError()
    return result
