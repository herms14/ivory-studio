from pathlib import Path
import subprocess, tempfile, io, zipfile, json, threading, hashlib, re, time, collections
from fractions import Fraction as F
from xml.etree import ElementTree as ET
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parent
import os

WEB = ROOT.parent / "web"
AUDIVERIS = Path(
    os.environ.get(
        "IVORY_AUDIVERIS", ROOT.parent / ".local/omr/Audiveris/Audiveris.exe"
    )
).resolve()
lock = threading.Lock()
from positions import locate, readbook

TIE_SLACK = F(1, 16)


# A tied continuation joins the held note even when OMR renumbers the voice or staff at a
# bar line, or reads the previous bar a little short. Without a 'stop' mark it must line up exactly.
def tied_from(pending, key, last, stop):
    fits = lambda end: -TIE_SLACK <= last - end <= (2 if stop else TIE_SLACK)
    exact = pending.pop(key, None)
    if exact and fits(exact[0]):
        return exact
    if stop:
        for k, v in list(pending.items()):
            if k[0] == key[0] and k[2] == key[2] and fits(v[0]):
                return pending.pop(k)
    return None


def score(data, bars=(), onsets=None):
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
    slurred = {}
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
                slurs = [
                    (v.get("type"), v.get("number", "1"))
                    for v in a.findall("notations/slur")
                ]
                key = (pi, a.findtext("voice", "1"), n, a.findtext("staff", "1"))
                prev = tied_from(pending, key, last, "stop" in ties)
                for kind, num in slurs:
                    # OMR often reads a tie as a slur: a slur joining two adjacent notes of the same pitch is a tie.
                    s = slurred.pop((pi, num), None) if kind == "stop" else None
                    if (
                        prev is None
                        and s
                        and s[1] == n
                        and abs(last - s[0]) <= TIE_SLACK
                    ):
                        prev = s[0], s[2]
                if prev:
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
                if onsets is not None:
                    onsets.setdefault(j, set()).add(last - base)
                loc = locate(bars, j, last - base, key[1])
                if loc:
                    note.setdefault("marks", []).append(
                        [round(note["length"] - float(d), 6), float(d), *loc]
                    )
                if "start" in ties:
                    pending[key] = (last + d, note)
                for kind, num in slurs:
                    if kind == "start":
                        slurred[(pi, num)] = (last + d, n, note)
        base = finish
    if not events:
        raise ValueError()
    if min(events) > 0:
        events[0] = dict(keys=[], notes=[])
    times = sorted(events)
    for t, u in zip(times, times[1:] + [base]):
        events[t]["beats"] = float(u - t)
    return dict(seq=[events[t] for t in times], tempo=tempo, count=len(master))


CACHE = ROOT / "cache"
# Live progress of the current reading and a short history, shown in Geek mode.
JOB = dict(state="idle")
HISTORY = collections.deque(maxlen=12)
LINE = re.compile(r"(INFO|WARN|ERROR)\s+\[music(?:#(\d+))?\]\s+(\w+)\s+\d+\s*\|\s*(.*)")


def audiveris(pdf, out, sheets=()):
    out.mkdir()
    proc = subprocess.Popen(
        [
            str(AUDIVERIS),
            "-batch",
            "-export",
            "-output",
            str(out),
            *(["-sheets", *sheets] if sheets else []),
            "--",
            str(pdf),
        ],
        cwd=out,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    timer = threading.Timer(420, proc.kill)
    timer.start()
    lines = []
    try:
        for raw in proc.stdout:
            line = raw.decode("utf-8", "replace").rstrip()
            lines.append(line)
            JOB["lines"] = JOB.get("lines", 0) + 1
            m = LINE.search(line)
            if not m:
                continue
            if m[2]:
                JOB.update(page=int(m[2]), step=m[3])
            pages = re.search(r"(\d+) sheets? in ", m[4])
            if pages:
                JOB["pages"] = int(pages[1])
            JOB["tail"] = (
                JOB.get("tail", [])
                + [("p" + m[2] + " " if m[2] else "") + m[3] + ": " + m[4][:100]]
            )[-8:]
        proc.wait()
    finally:
        timer.cancel()
    return "\n".join(lines)


# Audiveris takes minutes, so each PDF's result is kept by content hash. fresh=True reads it again.
def convert(data, fresh=False):
    started = time.time()
    if not data.startswith(b"%PDF"):
        result = score(data)
        result["stats"] = dict(
            engine="MusicXML parser",
            seconds=round(time.time() - started, 2),
            steps=len(result["seq"]),
            notes=sum(len(e["notes"]) for e in result["seq"]),
            cached=False,
        )
        HISTORY.append(dict(result["stats"], at=time.time()))
        return result
    saved = CACHE / (hashlib.sha256(data).hexdigest() + ".json")
    if saved.exists() and not fresh:
        try:
            result = json.loads(saved.read_text(encoding="utf-8"))
            result["stats"] = dict(result.get("stats", {}), cached=True)
            HISTORY.append(
                dict(
                    result["stats"],
                    at=time.time(),
                    lookup=round(time.time() - started, 3),
                )
            )
            return result
        except Exception:
            pass
    JOB.clear()
    JOB.update(
        state="reading",
        started=started,
        pages=0,
        page=0,
        step="starting Audiveris",
        tail=[],
        lines=0,
        size=len(data),
    )
    try:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pdf = path / "music.pdf"
            pdf.write_bytes(data)
            log = audiveris(pdf, path / "all")
            pages = int((re.findall(r"(\d+) sheets? in ", log) or ["0"])[0])
            failed = sorted(
                {
                    int(n)
                    for n in re.findall(
                        r"\[music#(\d+)\][^\r\n]*Error processing stub", log
                    )
                }
            )
            skipped = []
            if not any((path / "all").rglob("*.mxl")) and failed:
                # Audiveris exports nothing when any page fails, so read again without the pages it could not read.
                good = [str(n) for n in range(1, pages + 1) if n not in failed]
                if good:
                    skipped = failed
                    JOB.update(state="retrying", skipped=failed)
                    log += audiveris(pdf, path / "retry", good)
            out = path / ("retry" if skipped else "all")
            if not any(out.rglob("*.mxl")):
                raise ValueError(
                    "Audiveris could not read "
                    + ("page " + ", ".join(map(str, failed)) if failed else "this PDF")
                )
            result = readbook(out, score)
            result["stats"] = dict(
                engine="Audiveris",
                pages=pages,
                skipped=skipped,
                seconds=round(time.time() - started, 1),
                cached=False,
                read=pages - len(skipped),
                steps=len(result["seq"]),
                notes=sum(len(e["notes"]) for e in result["seq"]),
                lines=JOB.get("lines", 0),
            )
    except Exception as e:
        JOB.update(state="failed", error=str(e)[:200], finished=time.time())
        raise
    JOB.update(state="done", finished=time.time())
    HISTORY.append(dict(result["stats"], at=time.time()))
    try:
        CACHE.mkdir(exist_ok=True)
        saved.write_text(json.dumps(result), encoding="utf-8")
    except OSError:
        pass
    return result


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
