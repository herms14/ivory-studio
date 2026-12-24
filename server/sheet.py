# Sheet music on the server side: the live listener for a recording in progress, and the finished PDF.
import base64, json, struct, subprocess, tempfile, threading, time
from pathlib import Path
from studio import ROOT, score
from transpose import transpose
from hear import PYTHON, Trouble


class Live:
    # One recording at a time. The browser posts sound about once a second and gets changed pages back.
    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.id = None
        self.over = []

    def stop(self, id=None):
        with self.lock:
            # Sound still on its way must not start a finished recording again.
            self.over = (self.over + [id or self.id])[-20:]
            if id and id != self.id:
                return
            self.end()

    def end(self):
        if self.proc and self.proc.poll() is None:
            # The venv's python.exe is a launcher, so end the real process under it as well.
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(self.proc.pid)],
                capture_output=True,
                timeout=10,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            self.proc.kill()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                pass
        self.proc = None
        self.id = None

    def start(self, id, rate):
        self.end()
        self.id = id
        self.pages = {}
        self.info = {}
        self.version = 0
        self.size = 0
        self.used = time.time()
        self.proc = subprocess.Popen(
            [str(PYTHON), str(ROOT / "live.py")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        self.proc.stdin.write(f"{rate}\n".encode())
        self.proc.stdin.flush()
        threading.Thread(target=self.read, args=(self.proc,), daemon=True).start()
        threading.Thread(target=self.watch, args=(self.proc,), daemon=True).start()

    def read(self, proc):
        for line in proc.stdout:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            if proc is not self.proc:
                return
            if m.get("ready"):
                self.info = dict(m)
                continue
            self.version += 1
            for k, svg in m.pop("pages").items():
                self.pages[int(k)] = (self.version, svg)
            self.info = dict(m, ready=True)

    def watch(self, proc):
        # A closed tab or lost tablet must not keep the GPU.
        while proc.poll() is None:
            time.sleep(2)
            if time.time() - self.used > 20:
                with self.lock:
                    if proc is self.proc:
                        self.end()
                return

    def feed(self, id, rate, have, data):
        if not PYTHON.exists():
            raise Trouble("The listening model is not installed on this PC.")
        with self.lock:
            if id != self.id:
                if have or id in self.over or not 8000 <= rate <= 192000:
                    return dict(gone=True)
                self.start(id, rate)
            if self.proc.poll() is not None:
                return dict(gone=True)
            self.used = time.time()
            # 15 minutes, as for finished recordings.
            if data and self.size < 900 * 4 * rate:
                self.size += len(data)
                self.proc.stdin.write(struct.pack("<I", len(data)) + data)
                self.proc.stdin.flush()
            version = self.version
            count = self.info.get("count", 0)
            return dict(
                self.info,
                version=version,
                pages={
                    k: svg
                    for k, (v, svg) in list(self.pages.items())
                    if v > have and k < count
                },
            )


live = Live()


def engrave(data):
    piece = dict(
        title=str(data.get("title") or "Untitled")[:80],
        seq=data["seq"],
        tempo=int(data["tempo"]),
    )
    if not 0 < len(piece["seq"]) <= 20000:
        raise ValueError()
    return draw(piece)


def draw(piece):
    if not PYTHON.exists():
        raise Trouble("The music engraver is not installed on this PC.")
    with tempfile.TemporaryDirectory(prefix="ivory-") as tmp:
        tmp = Path(tmp)
        (tmp / "in.json").write_text(json.dumps(piece), encoding="utf-8")
        done = subprocess.run(
            [str(PYTHON), str(ROOT / "engrave.py"), str(tmp / "in.json"), str(tmp)],
            capture_output=True,
            timeout=120,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if done.returncode:
            print(
                "Engraving failed",
                done.stderr.decode("utf-8", "replace")[-400:],
                flush=True,
            )
            raise Trouble("The sheet music could not be written.")
        marks = json.loads((tmp / "marks.json").read_text())
        return dict(
            pdf=base64.b64encode((tmp / "score.pdf").read_bytes()).decode(),
            marks=marks["marks"],
            pages=marks["pages"],
        )


def another(books, shift, title):
    # A scanned score in another key: the page, its notes, and where each note is on the page.
    if not (-6 <= shift <= 6 and shift):
        raise ValueError()
    xml = [transpose(b, shift, title, "m" + str(i) + "n") for i, b in enumerate(books)]
    seq = []
    ids = {}
    for x in xml:
        seq += score(x.encode())["seq"]
    for i, e in enumerate(seq):
        for j, n in enumerate(e["notes"]):
            for name, t, length in n.pop("ids", []):
                ids[name] = [i, j, t, length]
    if any(not 21 <= n["n"] <= 108 for e in seq for n in e["notes"]):
        raise Trouble("That key goes beyond the ends of the piano. Try a closer one.")
    return dict(draw(dict(title=title[:80], xml=xml, ids=ids)), seq=seq)
