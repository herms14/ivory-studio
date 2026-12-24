# Moves a MusicXML score to another key. Every note, key signature and chord symbol moves by the same
# number of places on the line of fifths, so each printed accidental stays where it was.
from xml.etree import ElementTree as ET
import io, zipfile

STEPS = "FCGDAEB"
NATURAL = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
SIGNS = {0: "natural", 1: "sharp", -1: "flat", 2: "double-sharp", -2: "flat-flat"}


def newkey(fifths, shift):
    return (fifths + 7 * shift + 5) % 12 - 5


def place(step, alter):
    return STEPS.index(step) - 1 + 7 * alter


def named(k):
    return STEPS[(k + 1) % 7], (k + 1) // 7


def unpack(data):
    if data.startswith(b"PK"):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            f = next(
                i
                for i in z.infolist()
                if i.filename.lower().endswith((".xml", ".musicxml"))
                and not i.filename.startswith("META-INF/")
                and i.file_size < 30000000
            )
            data = z.read(f)
    if b"<!ENTITY" in data.upper():
        raise ValueError()
    return data


def number(el, tag):
    try:
        return round(float(el.findtext(tag) or 0))
    except ValueError:
        return 0


def write(el, tag, value, after):
    old = el.find(tag)
    if not value:
        if old is not None:
            el.remove(old)
        return
    if old is None:
        old = ET.Element(tag)
        el.insert(list(el).index(el.find(after)) + 1, old)
    old.text = str(value)


def transpose(data, shift, title, prefix="n"):
    root = ET.fromstring(unpack(data))
    for x in root.iter():
        x.tag = x.tag.split("}")[-1]
    count = 0
    for part in root.findall("part"):
        delta = newkey(0, shift)
        seen = {}
        for bar in part.findall("measure"):
            for el in list(bar):
                if el.tag == "print":
                    bar.remove(el)
                    continue
                # A scanned page often yields dynamics and accents that are really chord names or
                # text, so only what is reliable is printed again.
                if el.tag == "direction" and (
                    el.find(".//dynamics") is not None
                    or (
                        el.find(".//octave-shift") is None
                        and not any(c.isalnum() for c in "".join(el.itertext()))
                    )
                ):
                    bar.remove(el)
                    continue
                if el.tag == "attributes":
                    for key in el.findall("key"):
                        f = key.find("fifths")
                        if f is not None:
                            new = newkey(int(f.text), shift)
                            delta = new - int(f.text)
                            f.text = str(new)
                    # Each scanned page names its key, time and clefs again; print them only when they change.
                    for part_ in list(el):
                        if part_.tag in ("key", "time", "clef"):
                            now = "".join(
                                x.tag + (x.text or "").strip() for x in part_.iter()
                            )
                            slot = part_.tag, part_.get("number")
                            if seen.get(slot) == now:
                                el.remove(part_)
                            if (
                                part_.tag == "clef"
                                or slot not in seen
                                or seen[slot] != now
                            ):
                                seen[slot] = now
                elif el.tag == "harmony":
                    for box, step, alter in (
                        ("root", "root-step", "root-alter"),
                        ("bass", "bass-step", "bass-alter"),
                    ):
                        b = el.find(box)
                        if b is None or (b.findtext(step) or "").strip() not in NATURAL:
                            continue
                        s, a = named(
                            place(b.findtext(step).strip(), number(b, alter)) + delta
                        )
                        b.find(step).text = s
                        write(b, alter, a, step)
                elif el.tag == "note":
                    count += 1
                    el.set("id", f"{prefix}{count}")
                    stem = el.find("stem")
                    if stem is not None and stem.text != "none":
                        el.remove(stem)
                    for box in el.iter("articulations"):
                        for x in list(box):
                            if x.tag in ("strong-accent", "accent", "tenuto"):
                                box.remove(x)
                    p = el.find("pitch")
                    if p is None:
                        continue
                    step = p.findtext("step")
                    alter = number(p, "alter")
                    n = (
                        12 * (int(p.findtext("octave")) + 1)
                        + NATURAL[step]
                        + alter
                        + shift
                    )
                    k = place(step, alter) + delta
                    s, a = named(k)
                    forced = False
                    if abs(a) > 2:
                        s, a = named(k - 12 if a > 0 else k + 12)
                        forced = True
                    p.find("step").text = s
                    write(p, "alter", a, "step")
                    p.find("octave").text = str((n - a - NATURAL[s]) // 12 - 1)
                    sign = el.find("accidental")
                    if sign is None and forced:
                        sign = ET.Element("accidental")
                        at = [i for i, c in enumerate(el) if c.tag in ("type", "dot")]
                        if at:
                            el.insert(at[-1] + 1, sign)
                    if sign is not None:
                        sign.text = SIGNS[a]
        # The first bar may not name a key at all; then it is C major.
        first = part.find("measure")
        if (
            first is not None
            and first.find(".//key") is None
            and first.find("attributes") is not None
        ):
            at = first.find("attributes")
            key = ET.Element("key")
            ET.SubElement(key, "fifths").text = str(newkey(0, shift))
            at.insert(1 if at.find("divisions") is not None else 0, key)
    if len(root.findall("part")) == 1:
        for box in root.iter("score-part"):
            for x in list(box):
                if x.tag == "part-name":
                    x.text = ""
                elif x.tag in (
                    "part-abbreviation",
                    "part-name-display",
                    "part-abbreviation-display",
                    "score-instrument",
                ):
                    box.remove(x)
    for tag in ("credit", "defaults", "movement-title", "work"):
        for x in root.findall(tag):
            root.remove(x)
    work = ET.Element("work")
    ET.SubElement(work, "work-title").text = title
    root.insert(0, work)
    return ET.tostring(root, encoding="unicode")
