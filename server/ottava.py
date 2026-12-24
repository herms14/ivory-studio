# Octave lines (8va, 8vb). Audiveris finds the 8 and where it stands, but not where the dashed line
# ends, and leaves the notes under it an octave off. The dashes are followed on its page image, and the
# notes they cover are moved to the octave that sounds.
import re, zipfile
from xml.etree import ElementTree as ET
from transpose import unpack


class Page:
    # One copy of the picture: asking PyMuPDF for the samples copies the whole page each time.
    def __init__(self, p):
        self.width, self.height, self.n, self.stride, self.samples = (
            p.width,
            p.height,
            p.n,
            p.stride,
            bytes(p.samples),
        )


def runs(pix, y, x0, x1):
    # Black stretches of one row of the page.
    row = pix.samples[y * pix.stride + x0 * pix.n : y * pix.stride + x1 * pix.n : pix.n]
    out = []
    for m in re.finditer(rb"[\x00-\x7f]+", row):
        out.append((x0 + m.start(), x0 + m.end()))
    return out


def follow(pix, y, x0, x1, gap):
    # The dashes of one line: where it starts, where it ends and how many there are.
    dashes = []
    for a, b in runs(pix, y, x0, x1):
        # Thin strokes are stems, bar lines and the hook at the end.
        if b - a < gap * 0.25:
            continue
        if a - (dashes[-1][1] if dashes else x0) > gap * 2.6:
            if dashes:
                break
            continue
        if b - a > gap * 1.6:
            return (
                None if len(dashes) < 3 else (dashes[0][0], dashes[-1][1], len(dashes))
            )
        dashes.append((a, b))
    return (dashes[0][0], dashes[-1][1], len(dashes)) if dashes else None


def longest(pix, rows, x0, x1, gap):
    found = [
        f
        for f in (follow(pix, y, x0, x1, gap) for y in rows if 0 <= y < pix.height)
        if f
    ]
    return max(found, key=lambda f: (f[2], f[1]), default=None)


def stamp(pix, x, y, w, h):
    return [
        pix.samples[
            (y + j) * pix.stride + x * pix.n : (y + j) * pix.stride
            + (x + w) * pix.n : pix.n
        ]
        for j in range(0, h, 2)
    ]


def alike(a, b):
    both = any_ = 0
    for p, q in zip(a, b):
        for i in range(0, len(p), 2):
            u = p[i] < 128
            v = q[i] < 128
            both += u and v
            any_ += u or v
    return both / max(1, any_)


def unseen(pix, rows, x0, x1, gap, eight, taken):
    # Dashed lines that start with the same 8 as one already found in this score.
    out = []
    shape, w, h = eight
    for y in rows:
        if not 0 < h < y < pix.height - h:
            continue
        group = []
        for a, b in runs(pix, y, x0, x1) + [(10**6, 10**6)]:
            if b - a < gap * 0.25 and a < 10**6:
                continue
            if group and (
                a - group[-1][1] > gap * 1.2
                or not gap * 0.25 <= b - a <= gap * 1.2
                or abs(b - a - group[-1][1] + group[-1][0]) > gap * 0.12
            ):
                if len(group) >= 4:
                    s = group[0][0]
                    if not any(m[0] - gap <= s <= m[1] + gap for m in taken + out):
                        best = max(
                            (
                                alike(shape, stamp(pix, x, y - h // 2 + dy, w, h))
                                for x in range(
                                    max(0, int(s - w - gap * 1.2)), s - w + 3, 2
                                )
                                for dy in range(-6, 7, 2)
                            ),
                            default=0,
                        )
                        if best > 0.7:
                            end = longest(pix, range(y - 2, y + 3), s - 1, x1, gap)
                            out.append(
                                [
                                    s - w - int(gap * 0.4),
                                    end[1] if end else group[-1][1],
                                    y,
                                ]
                            )
                group = []
            if gap * 0.25 <= b - a <= gap * 1.2:
                group.append((a, b))
    return out


def lines(book):
    # One entry per system, in reading order: its page, its staves, and the octave lines on each staff.
    try:
        import pymupdf
    except ImportError:
        return []  # then notes stay at the written octave
    out = []
    eight = None
    with zipfile.ZipFile(book) as z:
        for name in sorted(
            [n for n in z.namelist() if n.startswith("sheet#") and n.endswith(".xml")],
            key=lambda n: int(n.split("/")[0][6:]),
        ):
            root = ET.fromstring(z.read(name))
            page = int(name.split("/")[0][6:]) - 1
            systems = []
            for system in root.iter("system"):
                staves = []
                for s in system.iter("staff"):
                    rows = [
                        (
                            min(float(p.get("y")) for p in l.iter("point")),
                            max(float(p.get("y")) for p in l.iter("point")),
                        )
                        for l in s.iter("line")
                    ]
                    if rows and s.get("left"):
                        staves.append(
                            dict(
                                id=s.get("id"),
                                left=int(float(s.get("left"))),
                                right=int(float(s.get("right"))),
                                top=min(r[0] for r in rows),
                                low=max(r[1] for r in rows),
                                marks=[],
                            )
                        )
                systems.append(
                    dict(
                        page=page,
                        staves=staves,
                        eights=[
                            o
                            for o in system.iter("octave-shift")
                            if o.get("shape") == "OTTAVA"
                            and o.find("bounds") is not None
                        ],
                    )
                )
            image = next(
                (
                    n
                    for n in z.namelist()
                    if n == name.rsplit("/", 1)[0] + "/BINARY.png"
                ),
                None,
            )
            every = [s for y in systems for s in y["staves"]]
            if image and every:
                pix = Page(pymupdf.Pixmap(z.read(image)))
                for y in systems:
                    for o in y["eights"]:
                        x, t, w, h = [int(o.find("bounds").get(k)) for k in "xywh"]
                        mid = t + h / 2
                        # The mark belongs to the staff it is nearest to: above it for 8va, below it for 8vb.
                        over = [
                            (s["top"] - mid, 1, s) for s in every if s["top"] > mid - 2
                        ]
                        under = [
                            (mid - s["low"], -1, s) for s in every if s["low"] < mid + 2
                        ]
                        near = min(
                            [min(c, key=lambda c: c[0]) for c in (over, under) if c],
                            key=lambda c: c[0],
                        )
                        # Between two staves the kind that was read decides, unless it is clearly nearer to one.
                        kind = 1 if o.get("kind") == "ALTA" else -1
                        pick = [
                            min(c, key=lambda c: c[0])
                            for c, k in ((over, 1), (under, -1))
                            if c and k == kind
                        ]
                        if pick and pick[0][0] < 1.6 * near[0]:
                            near = pick[0]
                        s = near[2]
                        gap = (s["low"] - s["top"]) / 4 or 20
                        end = longest(
                            pix,
                            range(t - 3, t + h + 4),
                            x + w + 1,
                            min(pix.width, s["right"] + int(gap)),
                            gap,
                        )
                        s["marks"].append(
                            [x, end[1] if end and end[2] > 1 else x + w, near[1]]
                        )
                        eight = eight or (stamp(pix, x, t, w, h), w, h)
                for y in systems:
                    y["size"] = (pix.width, pix.height)
                out += [(y, pix) for y in systems if y["staves"]]
        if eight:
            for y, pix in out:
                row = y["staves"]
                every = [
                    s for z_, _ in out if z_["page"] == y["page"] for s in z_["staves"]
                ]
                for s in row:
                    gap = (s["low"] - s["top"]) / 4 or 20
                    k = every.index(s)
                    over = max(
                        every[k - 1]["low"] + gap * 0.5 if k else 0, s["top"] - 9 * gap
                    )
                    s["marks"] += [
                        [a, b, 1]
                        for a, b, _ in unseen(
                            pix,
                            range(int(over), int(s["top"] - gap * 0.4), 2),
                            s["left"],
                            min(pix.width, s["right"] + int(gap)),
                            gap,
                            eight,
                            s["marks"]
                            + [
                                m
                                for m in (every[k - 1]["marks"] if k else [])
                                if m[2] < 0
                            ],
                        )
                    ]
    return [y for y, _ in out]


def mend(data, systems, score, bars):
    # The same MusicXML with those notes an octave higher or lower, and the lines marked start to end.
    if not any(s["marks"] for y in systems for s in y["staves"]):
        return data
    root = ET.fromstring(unpack(data))
    for x in root.iter():
        x.tag = x.tag.split("}")[-1]
    notes = list(root.iter("note"))
    for i, x in enumerate(notes):
        x.set("id", str(i))
    parts = root.findall("part")
    first = []
    total = 0
    for p in parts:
        first.append(total)
        total += max([int(s.text) for s in p.iter("staves")] + [1])
    moves = {}
    last = {}
    for e in score(ET.tostring(root), bars)["seq"]:
        for n in e["notes"]:
            m = re.match(r"Part (\d+) / staff (\d+)", n["line"])
            row = first[int(m[1]) - 1] + int(m[2]) - 1
            by = None
            if n.get("marks"):
                _, _, page, points = n["marks"][0]
                x = sorted(p[0] for p in points)[len(points) // 2]
                y = sorted(p[1] for p in points)[len(points) // 2]
                here = [
                    s
                    for s in systems
                    if s["page"] == page and len(s["staves"]) == total
                ]
                if here:
                    W, H = here[0]["size"]
                    x *= W
                    y *= H
                    s = min(
                        here,
                        key=lambda s: max(
                            s["staves"][0]["top"] - y, y - s["staves"][-1]["low"], 0
                        ),
                    )["staves"][row]
                    gap = (s["low"] - s["top"]) / 4
                    by = next(
                        (
                            k
                            for a, b, k in s["marks"]
                            if a - 0.6 * gap <= x <= b + 0.8 * gap
                        ),
                        0,
                    )
            if by is None:
                by = last.get(row, 0)
            last[row] = by
            if by:
                for i, *_ in n["ids"]:
                    moves[i] = by
    for p in parts:
        open_ = {}
        for bar in p.findall("measure"):
            for el in list(bar):
                if el.tag == "direction" and el.find(".//octave-shift") is not None:
                    bar.remove(el)
        every = [
            (bar, el)
            for bar in p.findall("measure")
            for el in bar
            if el.tag == "note" and el.find("pitch") is not None
        ]
        by_staff = {}
        for bar, el in every:
            by_staff.setdefault(el.findtext("staff", "1"), []).append((bar, el))
        for staff, row in by_staff.items():
            # Small notes go with the note they lead to.
            ahead = 0
            for bar, el in reversed(row):
                if el.find("grace") is not None:
                    if ahead:
                        moves[el.get("id")] = ahead
                else:
                    ahead = moves.get(el.get("id"), 0)

            def line(kind, bar, at):
                d = ET.Element("direction")
                ET.SubElement(
                    ET.SubElement(d, "direction-type"),
                    "octave-shift",
                    type=kind,
                    size="8",
                    number=staff,
                )
                ET.SubElement(d, "staff").text = staff
                bar.insert(at, d)

            now = 0
            before = None
            for bar, el in row:
                by = moves.get(el.get("id"), 0)
                if by:
                    o = el.find("pitch/octave")
                    o.text = str(int(o.text) + by)
                if by != now and el.find("chord") is None:
                    if now:
                        line("stop", before[0], list(before[0]).index(before[1]) + 1)
                    if by:
                        line("down" if by > 0 else "up", bar, list(bar).index(el))
                    now = by
                before = (bar, el)
            if now:
                line("stop", before[0], list(before[0]).index(before[1]) + 1)
    for x in notes:
        del x.attrib["id"]
    return ET.tostring(root)
