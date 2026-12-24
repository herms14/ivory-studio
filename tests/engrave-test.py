import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
# Engraves random performances: every bar must add up, and every note must be written once.
import random, sys, re
import xml.etree.ElementTree as ET
from fractions import Fraction as F
from engrave import musicxml, toolkit, heads

bad = 0
for seed in range(400):
    rnd = random.Random(seed)
    size = rnd.choice((3, 4, 4, 6))
    t = F(rnd.randrange(size))
    steps = []
    cells = (
        (F(1),),
        (F(1, 2),) * 2,
        (F(1, 4),) * 4,
        (F(1, 3),) * 3,
        (F(3, 4), F(1, 4)),
        (F(1, 4), F(3, 4)),
        (F(2),),
        (F(5),),
        (F(1, 2), F(1), F(1, 2)),
    )
    first = float(t)
    for _ in range(rnd.randrange(3, 30)):
        for b in rnd.choice(cells):
            steps.append((t, b))
            t += b
    seq = []
    for at, b in steps:
        ks = sorted(rnd.sample(range(28, 96), rnd.randrange(1, 6)))
        split = rnd.randrange(50, 70)
        seq.append(
            dict(
                meter=f"{size}/4",
                offset=float(at % size),
                beats=round(float(b), 4),
                fifths=seed % 12 - 5,
                notes=[
                    dict(
                        n=k,
                        length=rnd.choice(
                            (
                                0.25,
                                0.5,
                                0.75,
                                1,
                                1.5,
                                round(float(b), 4),
                                2.25,
                                4,
                                2 * size,
                            )
                        ),
                        line="Part 1 / staff " + ("1" if k >= split else "2"),
                    )
                    for k in ks
                ],
            )
        )
    try:
        xml, ids = musicxml("Test & <run>", seq, 90)
        want = {(i, j) for i, e in enumerate(seq) for j, _ in enumerate(e["notes"])}
        assert {v[:2] for v in ids.values()} == want, "notes missing"
        for m in ET.fromstring(xml).iter("measure"):
            sums = {}
            for n in m.findall("note"):
                if n.find("chord") is None:
                    sums[n.findtext("voice")] = sums.get(n.findtext("voice"), 0) + int(
                        n.findtext("duration")
                    )
            assert set(sums.values()) == {size * 12}, ("bar", m.get("number"), sums)
        if seed % 8 == 0:
            tk = toolkit()
            assert tk.loadData(xml)
            placed = {}
            for p in range(1, tk.getPageCount() + 1):
                placed.update(heads(tk.renderToSVG(p)))
            assert set(ids) <= set(placed), ("not drawn", len(set(ids) - set(placed)))
    except Exception as e:
        bad += 1
        print(seed, type(e).__name__, e) if bad < 6 else None
print("400 performances,", bad, "bad")
sys.exit(bool(bad))
