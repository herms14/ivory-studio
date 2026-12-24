import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
# Checks the performance-to-score step without the model: python tests/notate-test.py
import random
from notate import notate

random.seed(3)


def play(size, bars, flip=False):
    # A melody of quarters and eighths over a bass, with rubato; the tracker loses every other beat half-way.
    t = 1.0
    notes = []
    beats = []
    downs = []
    truth = []
    for b in range(bars * size):
        step = 0.6 * (1 + 0.08 * ((b % 16) / 16))
        beats.append(t)
        if b % size == 0:
            downs.append(t)
            notes.append([t, t + step * size * 0.9, 43 + (b // size % 2) * 5, 60])
        tune = [67, 69, 71, 72, 74, 72, 71, 69][b % 8]
        j = lambda: random.uniform(-0.012, 0.012)
        notes.append([t + j(), t + step * 0.5, tune, 80])
        truth.append(b)
        if b % 2:
            notes.append(
                [
                    t + step / 2 + j(),
                    t + step * 0.95,
                    tune + 2 if tune != 71 else 72,
                    70,
                ]
            )
            truth.append(b + 0.5)
        t += step
    if flip:
        half = len(beats) // 2
        beats = beats[:half] + beats[half::2]
    return notes, beats, downs, truth


for size in (3, 4):
    for flip in (False, True):
        notes, beats, downs, truth = play(size, 16, flip)
        r = notate(notes, beats, downs)
        pos = []
        t = 0
        for e in r["seq"]:
            pos.append(round(t, 3))
            t += e["beats"]
        assert r["meter"] == f"{size}/4", (size, flip, r["meter"])
        assert pos == truth, (size, flip, pos[-6:], truth[-6:])
        assert r["seq"][0]["fifths"] in (0, 1) and r["seq"][-1]["measure"] == "16"
        assert all(
            ("staff 2" in n["line"]) == (n["n"] < 60)
            for e in r["seq"]
            for n in e["notes"]
        ), "hands"
notate(
    [[0, 0.4, 60, 70], [0.5, 0.9, 62, 70], [1, 1.4, 64, 70], [1.5, 2, 65, 70]], [], []
)
try:
    notate([], [], [])
    raise SystemExit("silence should fail")
except ValueError:
    pass
print("Meter, rhythm, lost beats, key, hands and tiny recordings passed")


# A waltz: the left hand keeps its chords, a long pause does not shift the bars after it, and
# other music starting after the end is left out.
def waltz(t0, bars, low=52):
    out = []
    for b in range(bars):
        t = t0 + b * 1.5
        out += [
            [t, t + 1.3, low, 70],
            [t + 0.5, t + 1.4, low + 7, 70],
            [t + 0.5, t + 1.4, low + 12, 70],
            [t + 1, t + 1.5, low + 12, 70],
            [t + 1, t + 1.5, low + 16, 70],
            [t, t + 0.5, 83, 90],
            [t + 0.5, t + 1.4, 80, 90],
        ]
    return out


a = waltz(0, 16)
b = waltz(27.5, 30)
other = [[80 + i * 0.5, 80.4 + i * 0.5, 60 + i % 5, 70] for i in range(12)]
beats = [i * 0.5 for i in range(48)] + [27.5 + i * 0.5 for i in range(90)]
downs = [i * 1.5 for i in range(16)] + [27.5 + i * 1.5 for i in range(30)]
r = notate(a + b + other, beats, downs, whole=True)
assert r["trimmed"] > 0 and r["meter"] == "3/4"
for e in r["seq"]:
    assert (min(e["keys"]) == 52) == (e["offset"] == 0), (
        "bar shifted",
        e["measure"],
        e["offset"],
        e["keys"],
    )
    for n in e["notes"]:
        assert ("staff 1" in n["line"]) == (n["n"] >= 80), (
            "hand",
            e["measure"],
            n["n"],
        )
print("Waltz hands, bars after a pause and music after the end passed")
