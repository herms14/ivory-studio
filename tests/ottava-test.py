import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
# A drawn page with two 8va lines, only one of them found by the scanner, and one 8vb line.
import io, sys, tempfile, zipfile
from fractions import Fraction as F
from pathlib import Path
from xml.etree import ElementTree as ET

try:
    import pymupdf
except ImportError:
    print("Skipped: needs PyMuPDF")
    sys.exit(0)
from ottava import lines, mend
from studio import score

W, H, G = 2000, 900, 20
px = bytearray(b"\xff" * (W * H))


def box(x0, x1, y0, y1):
    for y in range(y0, y1):
        px[y * W + x0 : y * W + x1] = b"\0" * (x1 - x0)


def eight(x, y):
    box(x, x + 30, y - 18, y + 18)
    box(x + 9, x + 21, y - 12, y - 3)
    for a in range(y - 12, y - 3):
        px[a * W + x + 9 : a * W + x + 21] = b"\xff" * 12
    for a in range(y + 3, y + 12):
        px[a * W + x + 9 : a * W + x + 21] = b"\xff" * 12


def dashes(x0, x1, y):
    for x in range(x0, x1, 20):
        box(x, x + 10, y - 1, y + 2)
    box(x1 - 2, x1, y, y + 20)


def staff(top):
    for k in range(5):
        box(100, 1900, top + k * G, top + k * G + 2)


staff(200)
staff(500)
eight(300, 150)
dashes(340, 900, 150)
eight(1200, 440)
dashes(1240, 1700, 440)
eight(300, 640)
dashes(340, 900, 640)
for x in range(400, 1900, 100):
    box(x, x + 3, 100, 650)


def st(i, top):
    return (
        f'<staff id="{i}" left="100" right="1900"><lines>'
        + "".join(
            f'<line><point x="100" y="{top + k * G}"/><point x="1900" y="{top + k * G}"/></line>'
            for k in range(5)
        )
        + "</lines></staff>"
    )


def mark(kind, x, y, s):
    return f'<octave-shift kind="{kind}" shape="OTTAVA" staff="{s}"><bounds x="{x}" y="{y - 18}" w="30" h="36"/></octave-shift>'


sheet = f'<sheet><picture width="{W}" height="{H}"/><page><system>{st(1, 200)}{st(2, 500)}{mark("ALTA", 300, 150, 1)}{mark("BASSA", 300, 640, 2)}</system></page></sheet>'
png = pymupdf.Pixmap(pymupdf.csGRAY, W, H, bytes(px), 0).tobytes("png")
with tempfile.TemporaryDirectory() as tmp:
    p = Path(tmp) / "a.omr"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("sheet#1/sheet#1.xml", sheet)
        z.writestr("sheet#1/BINARY.png", png)
    got = lines(p)
marks = [s["marks"] for s in got[0]["staves"]]
bad = []
want = [[(300, 900, 1)], [(300, 900, -1), (1200, 1700, 1)]]
for a, b in zip(marks, want):
    a = sorted(a)
    if len(a) != len(b) or any(
        abs(x[0] - y[0]) > 25 or abs(x[1] - y[1]) > 25 or x[2] != y[2]
        for x, y in zip(a, b)
    ):
        bad.append((a, b))


# Eight notes a staff, 200 apart: C5 above, C3 below.
def note(o, s, v):
    return f"<note><pitch><step>C</step><octave>{o}</octave></pitch><duration>1</duration><voice>{v}</voice><type>quarter</type><staff>{s}</staff></note>"


xml = '<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">'
for m in range(2):
    xml += (
        f'<measure number="{m + 1}">'
        + (
            "<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves></attributes>"
            if not m
            else ""
        )
        + note(5, 1, 1) * 4
        + "<backup><duration>4</duration></backup>"
        + note(3, 2, 5) * 4
        + "</measure>"
    )
xml += "</part></score-partwise>"
x = lambda m, k: (200 + m * 800 + k * 200) / W
bars = [
    (
        0,
        {
            (F(k), v): [[x(m, k), y / H, 0.01]]
            for k in range(4)
            for v, y in (("1", 240), ("5", 540))
        },
    )
    for m in range(2)
]
seq = score(mend(xml.encode(), got, score, bars), bars)["seq"]
high = [max(e["keys"]) for e in seq]
low = [min(e["keys"]) for e in seq]
if high != [72, 84, 84, 84, 72, 72, 72, 72]:
    bad.append(high)
if low != [48, 36, 36, 36, 48, 60, 60, 60]:
    bad.append(low)
print("Octave lines:", len(bad), "bad", *bad)
sys.exit(bool(bad))
