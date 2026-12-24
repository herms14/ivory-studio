import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
# Random music in every key, moved to every other key: each note must move by the same amount, and
# what is printed (key signature and accidentals) must still mean exactly the note that sounds.
import random, sys
from xml.etree import ElementTree as ET
from engrave import musicxml
from studio import score
from transpose import transpose, NATURAL

LINE = "FCGDAEB"


def reads(xml):
    # Plays the page back from the printed signs alone.
    bad = 0
    key = 0
    for bar in ET.fromstring(xml).iter("measure"):
        state = {}
        notes = []
        if bar.find(".//fifths") is not None:
            key = int(bar.findtext(".//fifths"))
        at = 0
        last = 0
        for el in bar:
            d = int(el.findtext("duration") or 0)
            if el.tag == "backup":
                at -= d
            elif el.tag == "forward":
                at += d
            elif el.tag == "note":
                if el.find("chord") is None:
                    last = at
                    at += d
                if el.find("pitch") is not None:
                    notes.append((last, el))
        for t, el in sorted(notes, key=lambda x: x[0]):
            s = el.findtext("pitch/step")
            o = el.findtext("pitch/octave")
            place = (el.findtext("staff"), s, o)
            alter = int(el.findtext("pitch/alter") or 0)
            usual = 1 if LINE.index(s) < key else -1 if LINE.index(s) >= 7 + key else 0
            sign = el.findtext("accidental")
            if any(x.get("type") == "stop" for x in el.findall("tie")):
                continue
            if sign:
                state[place] = {
                    "natural": 0,
                    "sharp": 1,
                    "flat": -1,
                    "double-sharp": 2,
                    "flat-flat": -2,
                }[sign]
            bad += state.get(place, usual) != alter
    return bad


bad = 0
runs = 0
for seed in range(24):
    r = random.Random(seed)
    key = seed % 12 - 5
    seq = []
    for m in range(6):
        for b in range(4):
            notes = [
                dict(
                    n=r.randint(40, 80),
                    length=1,
                    kind="quarter",
                    line="Part 1 / staff %d / voice %d" % ((1, 1) if k % 2 else (2, 5)),
                    instrument="Piano",
                )
                for k in range(r.randint(1, 4))
            ]
            seen = set()
            notes = [n for n in notes if not (n["n"] in seen or seen.add(n["n"]))]
            seq.append(
                dict(
                    measure=str(m + 1),
                    meter="4/4",
                    offset=b,
                    beats=1,
                    fifths=key,
                    keys=[n["n"] for n in notes],
                    notes=notes,
                )
            )
    xml = musicxml("Test", seq, 90)[0]
    first = score(xml.encode())["seq"]
    start = reads(xml)
    for shift in [k for k in range(-6, 7) if k]:
        runs += 1
        out = transpose(xml.encode(), shift, "Moved")
        now = score(out.encode())["seq"]
        if [[n + shift for n in e["keys"]] for e in first] != [
            e["keys"] for e in now
        ] or [e["beats"] for e in first] != [e["beats"] for e in now]:
            bad += 1
            print(seed, shift, "notes differ")
        if start or reads(out):
            bad += 1
            print(seed, shift, "printed signs differ", start, reads(out))
        if now[0]["fifths"] != (key + 7 * shift + 5) % 12 - 5:
            bad += 1
            print(seed, shift, "key")
print(runs, "transpositions,", bad, "bad")
sys.exit(bool(bad))
