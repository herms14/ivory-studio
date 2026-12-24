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
TYPES = dict(
    maxima=32,
    long=16,
    breve=8,
    whole=4,
    half=2,
    quarter=1,
    eighth=F(1, 2),
    **{"16th": F(1, 4), "32nd": F(1, 8), "64th": F(1, 16)},
)


# Audiveris writes <divisions>0</divisions> for a page holding only whole notes, so the length
# then comes from the note type and its dots.
def length(a, divs):
    if divs:
        return F(a.findtext("duration", "0")) / divs
    d = TYPES.get(a.findtext("type", ""), 0)
    return d * (2 - F(1, 2 ** len(a.findall("dot"))))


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
    empty = []
    master = max(parts, key=len)
    maps = [{m.get("number"): m for m in p} for p in parts]
    for j, main in enumerate(master):
        finish = base
        heard = False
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
                heard = True
                d = length(a, div.get(pi, div.get(0, 1)))
                # Without divisions a backup has no length; it returns to the bar start for the next staff.
                if a.tag == "backup":
                    pos = pos - d if div.get(pi, div.get(0, 1)) else base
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
                if a.get("id"):
                    note.setdefault("ids", []).append(
                        [a.get("id"), round(note["length"] - float(d), 6), float(d)]
                    )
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
        # OMR sometimes leaves a bar blank (a rolled final chord, for example). It still lasts a full
        # bar, so the music keeps step with the sheet and the bar can be reported as unread.
        if not heard:
            num, _, den = (meter.get(0) or "4/4").partition("/")
            try:
                finish = base + F(4 * int(num), int(den))
            except (ValueError, ZeroDivisionError):
                finish = base + 4
            empty.append(main.get("number", str(j + 1)))
        base = finish
    if not events:
        raise ValueError()
    if min(events) > 0:
        events[0] = dict(keys=[], notes=[])
    times = sorted(events)
    for t, u in zip(times, times[1:] + [base]):
        events[t]["beats"] = float(u - t)
    return dict(
        seq=[events[t] for t in times], tempo=tempo, count=len(master), empty=empty
    )


CACHE = ROOT / "cache"
# Live progress of the current reading and a short history, shown in Geek mode.
JOB = dict(state="idle")
HISTORY = collections.deque(maxlen=12)
LINE = re.compile(r"(INFO|WARN|ERROR)\s+\[music(?:#(\d+))?\]\s+(\w+)\s+\d+\s*\|\s*(.*)")
# At the default 300 DPI Audiveris misses most whole notes in MuseScore engravings.
DPI = 400
# Raise when reading changes so saved scores are read again.
READER = 5


# The scanned score itself is kept beside the notes, so it can be printed again in another key.
def bookfile(data):
    return CACHE / (hashlib.sha256(data).hexdigest() + ".v" + str(READER) + ".zip")


def keepbooks(data, books):
    with zipfile.ZipFile(bookfile(data), "w") as z:
        for i, b in enumerate(books):
            z.writestr(f"{i:03d}.musicxml", b)


def scanned(data):
    # Scores read before this was kept are read once more.
    if not bookfile(data).exists():
        convert(data, True)
    with zipfile.ZipFile(bookfile(data)) as z:
        return [z.read(n) for n in sorted(z.namelist())]


def audiveris(pdf, out, sheets=()):
    out.mkdir()
    proc = subprocess.Popen(
        [
            str(AUDIVERIS),
            "-batch",
            "-export",
            "-constant",
            "org.audiveris.omr.image.ImageLoading.pdfResolution=" + str(DPI),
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


def widen(src, dst, pages):
    try:
        import pymupdf
    except ImportError:
        return False
    changed = False
    with pymupdf.open(src) as doc:
        for n in pages:
            page = doc[n - 1]
            right = page.rect.width * 0.93
            lines = {}
            for d in page.get_drawings():
                for it in d["items"]:
                    if (
                        it[0] == "l"
                        and abs(it[1].y - it[2].y) < 0.5
                        and abs(it[2].x - it[1].x) > 15
                    ):
                        y = round(it[1].y, 1)
                        x = max(it[1].x, it[2].x)
                        lines[y] = (
                            max(x, lines.get(y, (0,))[0]),
                            d.get("width") or 0.5,
                        )
            # Staff lines come in fives; extend only staves that stop well short of the right margin.
            for y, (x, w) in lines.items():
                if x < right * 0.6:
                    page.draw_line((x, y), (right, y), width=w)
                    changed = True
        if changed:
            doc.save(dst)
    return changed


# Audiveris takes minutes, so each PDF's result is kept by content hash. fresh=True reads it again.
def convert(data, fresh=False):
    started = time.time()
    if not data.startswith(b"%PDF"):
        result = score(data)
        result["stats"] = dict(
            engine="MusicXML parser",
            unread=result.pop("empty", []),
            seconds=round(time.time() - started, 2),
            steps=len(result["seq"]),
            notes=sum(len(e["notes"]) for e in result["seq"]),
            cached=False,
        )
        HISTORY.append(dict(result["stats"], at=time.time()))
        return result
    saved = CACHE / (hashlib.sha256(data).hexdigest() + ".v" + str(READER) + ".json")
    if saved.exists() and not fresh:
        try:
            result = json.loads(saved.read_text(encoding="utf-8"))
            result["stats"] = dict(result.get("stats", {}), cached=True)
            result["reader"] = READER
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
            out = path / "all"
            if not any(out.rglob("*.mxl")) and failed:
                # Audiveris exports nothing when any page fails. A page it cannot find a system on usually holds
                # one short closing line, so stretch its staff lines across the page and read again.
                if widen(pdf, path / "wide.pdf", failed):
                    JOB.update(
                        state="retrying", skipped=failed, step="widening short staves"
                    )
                    log2 = audiveris(path / "wide.pdf", path / "wide")
                    if any((path / "wide").rglob("*.mxl")):
                        pdf, out, failed = path / "wide.pdf", path / "wide", []
                    else:
                        pdf = path / "wide.pdf"
                        failed = (
                            sorted(
                                {
                                    int(n)
                                    for n in re.findall(
                                        r"\[music#(\d+)\][^\r\n]*Error processing stub",
                                        log2,
                                    )
                                }
                            )
                            or failed
                        )
                    log += log2
                # Read again without the pages it still could not read.
                good = [str(n) for n in range(1, pages + 1) if n not in failed]
                if failed and good:
                    skipped = failed
                    out = path / "retry"
                    JOB.update(state="retrying", skipped=failed)
                    log += audiveris(pdf, out, good)
            if not any(out.rglob("*.mxl")):
                raise ValueError(
                    "Audiveris could not read "
                    + ("page " + ", ".join(map(str, failed)) if failed else "this PDF")
                )
            result = readbook(out, score)
            books = result.pop("books")
            result["stats"] = dict(
                engine="Audiveris",
                pages=pages,
                skipped=skipped,
                seconds=round(time.time() - started, 1),
                cached=False,
                read=pages - len(skipped),
                unread=result.pop("empty", []),
                steps=len(result["seq"]),
                notes=sum(len(e["notes"]) for e in result["seq"]),
                lines=JOB.get("lines", 0),
            )
    except Exception as e:
        JOB.update(state="failed", error=str(e)[:200], finished=time.time())
        raise
    result["reader"] = READER
    JOB.update(state="done", finished=time.time())
    HISTORY.append(dict(result["stats"], at=time.time()))
    try:
        CACHE.mkdir(exist_ok=True)
        saved.write_text(json.dumps(result), encoding="utf-8")
        keepbooks(data, books)
    except OSError:
        pass
    return result


class Server(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(WEB))

    def guess_type(self, path):
        return (
            "text/javascript"
            if path.endswith((".mjs", ".js"))
            else super().guess_type(path)
        )

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
