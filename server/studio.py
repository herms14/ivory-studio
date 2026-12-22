import io
import os
import subprocess
import tempfile
import threading
import zipfile
from fractions import Fraction as F
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from xml.etree import ElementTree as ET

from positions import locate, readbook

ROOT = Path(__file__).resolve().parent


WEB = ROOT.parent / "web"
AUDIVERIS = Path(
    os.environ.get(
        "IVORY_AUDIVERIS", ROOT.parent / ".local/omr/Audiveris/Audiveris.exe"
    )
).resolve()
lock = threading.Lock()


def score(data, bars=()):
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
    root = ET.fromstring(data)
    for node in root.iter():
        node.tag = node.tag.split("}")[-1]
    instruments = {}
    for inst in root.findall("part-list/score-part"):
        label = (
            inst.findtext("part-name")
            or inst.findtext("score-instrument/instrument-name")
            or ""
        )
        if (
            inst.findtext("midi-instrument/midi-program") == "41"
            and "violin" not in label.lower()
        ):
            label = "Violin " + label
        instruments[inst.get("id")] = label.strip()[:50]
    parts = root.findall("part")
    events = {}
    pending = {}
    base = F(0)
    div = {}
    meter = {}
    fifths = {}
    tempo = None
    master = max(parts, key=len)
    maps = [{m.get("number"): m for m in p} for p in parts]
    for j, main in enumerate(master):
        finish = base
        for pi, p in enumerate(parts):
            m = maps[pi].get(main.get("number")) if len(p) != len(master) else p[j]
            if m is None:
                continue
            pos = last = base
            for a in m:
                if a.tag == "attributes":
                    if a.find("key/fifths") is not None:
                        fifths[pi] = int(a.findtext("key/fifths"))
                    div[pi] = int(a.findtext("divisions", div.get(pi, div.get(0, 1))))
                    if a.find("time/beats") is not None:
                        meter[pi] = (
                            a.findtext("time/beats")
                            + "/"
                            + a.findtext("time/beat-type")
                        )
                if tempo is None:
                    snd = a.find(".//sound[@tempo]")
                    if snd is not None:
                        tempo = float(snd.get("tempo"))
                if a.tag not in ("backup", "forward", "note"):
                    continue
                d = F(a.findtext("duration", "0")) / div.get(pi, div.get(0, 1))
                if a.tag == "backup":
                    pos -= d
                    continue
                if a.tag == "forward":
                    pos += d
                    finish = max(finish, pos)
                    continue
                if not d or a.find("grace") is not None:
                    continue
                if a.find("chord") is None:
                    last = pos
                    pos += d
                finish = max(finish, last + d)
                if a.find("pitch") is None:
                    continue
                n = (
                    12 * (1 + int(a.findtext("pitch/octave")))
                    + dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)[a.findtext("pitch/step")]
                    + round(float(a.findtext("pitch/alter", "0")))
                )
                ties = {
                    v.get("type")
                    for v in a.findall("tie") + a.findall("notations/tied")
                }
                key = (pi, a.findtext("voice", "1"), n, a.findtext("staff", "1"))
                prev = pending.pop(key, None)
                if prev and "stop" in ties and prev[0] == last:
                    note = prev[1]
                    note["length"] += float(d)
                    note["tied"] = True
                else:
                    e = events.setdefault(
                        last,
                        dict(
                            keys=[],
                            notes=[],
                            fifths=fifths.get(pi, fifths.get(0, 0)),
                            measure=m.get("number", str(j + 1)),
                            meter=meter.get(pi, meter.get(0, "")),
                            offset=float(last - base),
                        ),
                    )
                    if n not in e["keys"]:
                        e["keys"].append(n)
                    note = dict(
                        n=n,
                        instrument=instruments.get(p.get("id"), ""),
                        line="Part "
                        + str(pi + 1)
                        + " / staff "
                        + a.findtext("staff", "1")
                        + " / voice "
                        + key[1],
                        length=float(d),
                        kind=("dotted " * len(a.findall("dot")))
                        + a.findtext("type", "note"),
                    )
                    e["notes"].append(note)
                loc = locate(bars, j, last - base, key[1])
                if loc:
                    note.setdefault("marks", []).append(
                        [round(note["length"] - float(d), 6), float(d), *loc]
                    )
                if "start" in ties:
                    pending[key] = (last + d, note)
        base = finish
    if not events:
        raise ValueError()
    if min(events) > 0:
        events[0] = dict(keys=[], notes=[])
    times = sorted(events)
    for t, u in zip(times, times[1:] + [base]):
        events[t]["beats"] = float(u - t)
    return dict(seq=[events[t] for t in times], tempo=tempo, count=len(master))


def convert(data):
    if not data.startswith(b"%PDF"):
        return score(data)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)
        pdf = path / "music.pdf"
        pdf.write_bytes(data)
        subprocess.run(
            [str(AUDIVERIS), "-batch", "-export", "-output", tmp, "--", str(pdf)],
            cwd=tmp,
            timeout=420,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return readbook(path, score)


class Server(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(WEB))

    def guess_type(self, path):
        if path.endswith((".mjs", ".js")):
            return "text/javascript"
        return super().guess_type(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
