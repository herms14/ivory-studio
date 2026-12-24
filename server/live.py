# Writes the score while the music is still playing. Runs in the listening environment for one
# recording: 32-bit float mono sound arrives on stdin, changed pages leave on stdout as JSON lines.
# First stdin line: the sample rate. Then blocks of <4-byte length><sound>.
import json, sys, struct, threading, time
import numpy as np

RATE = 44100
WINDOW = 20
SETTLE = 3  # seconds heard again each round, and how much of that start is distrusted
out = sys.stdout.buffer


def tell(**k):
    out.write(json.dumps(k).encode() + b"\n")
    out.flush()


class Ear:
    def __init__(self, rate):
        self.rate = rate
        self.data = bytearray()
        self.done = False
        self.lock = threading.Lock()

    def feed(self):
        f = sys.stdin.buffer
        while True:
            head = f.read(4)
            if len(head) < 4:
                break
            block = f.read(struct.unpack("<I", head)[0])
            with self.lock:
                self.data += block
        self.done = True

    def length(self):
        return len(self.data) / 4 / self.rate

    def since(self, t):
        with self.lock:
            return np.frombuffer(
                bytes(self.data[int(t * self.rate) * 4 : len(self.data) // 4 * 4]),
                dtype="<f4",
            )


class Writer:
    def __init__(self):
        import torch, moduleconf, transkun
        from pathlib import Path
        from beat_this.inference import Audio2Beats
        from engrave import toolkit

        self.torch = torch
        self.device = (
            "cuda"
            if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 2.5e9
            else "cpu"
        )
        here = Path(transkun.__file__).parent / "pretrained"
        conf = moduleconf.parseFromFile(str(here / "2.0.conf"))
        self.model = (
            conf["Model"].module.TransKun(conf=conf["Model"].config).to(self.device)
        )
        check = torch.load(
            here / "2.0.pt", map_location=self.device, weights_only=False
        )
        self.model.load_state_dict(
            check.get("best_state_dict") or check["state_dict"], strict=False
        )
        self.model.eval()
        self.beat = Audio2Beats(checkpoint_path="final0", device=self.device, dbn=False)
        self.tk = toolkit(True)
        self.notes = []
        self.beats = []
        self.downs = []
        self.pages = []
        self.top = 0
        self.hold = None
        self.doubt = 0

    def hear(self, x, rate, start):
        # x begins at `start`. Everything before start+SETTLE was already heard with more around it.
        peak = float(np.abs(x).max()) if len(x) else 0
        self.top = max(peak, self.top)
        if peak < 6e-5:
            return
        if rate != RATE:
            import soxr

            x = soxr.resample(x, rate, RATE)
        x = x * (0.9 / max(self.top, 1e-4))
        keep = start + SETTLE if start else 0
        torch = self.torch
        with torch.no_grad():
            events = self.model.transcribe(
                torch.from_numpy(np.stack([x, x], 1)).float().to(self.device),
                discardSecondHalf=False,
            )
        new = [
            [
                float(e.start) + start,
                float(e.end) + start,
                int(e.pitch),
                int(e.velocity),
            ]
            for e in events
            if e.pitch > 0
        ]
        self.notes = [n for n in self.notes if n[0] < keep] + [
            n for n in new if n[0] >= keep
        ]
        beats, downs = self.beat(x, RATE)
        self.beats = [b for b in self.beats if b < keep] + [
            float(b) + start for b in beats if b + start >= keep
        ]
        self.downs = [b for b in self.downs if b < keep] + [
            float(b) + start for b in downs if b + start >= keep
        ]

    def write(self):
        # Returns the pages that changed.
        from notate import notate
        from engrave import musicxml, screen

        if len(self.notes) < 6:
            return None
        score = notate(self.notes, self.beats, self.downs)
        beat, size = 60 / score["tempo"], int(score["meter"][0])
        # A page that keeps changing its mind cannot be read, so a new tempo or meter has to persist.
        if self.hold and (size != self.hold[1] or not 0.8 < beat / self.hold[0] < 1.25):
            self.doubt += 1
            if self.doubt < 8:
                score = notate(self.notes, self.beats, self.downs, self.hold)
            else:
                self.hold = (beat, size)
                self.doubt = 0
        else:
            self.hold = (beat, size)
            self.doubt = 0
        xml, _ = musicxml("", score["seq"], score["tempo"])
        if not self.tk.loadData(xml):
            return None
        pages = [
            screen(self.tk.renderToSVG(p)) for p in range(1, self.tk.getPageCount() + 1)
        ]
        new = {
            i: p
            for i, p in enumerate(pages)
            if i >= len(self.pages) or self.pages[i] != p
        }
        self.pages = pages
        return dict(
            pages=new,
            count=len(pages),
            bars=int(score["seq"][-1]["measure"]),
            notes=len(self.notes),
            meter=score["meter"],
            tempo=score["tempo"],
        )


if __name__ == "__main__":
    ear = Ear(int(sys.stdin.buffer.readline()))
    threading.Thread(target=ear.feed, daemon=True).start()
    writer = Writer()
    tell(ready=True, device=writer.device)
    heard = 0
    while not ear.done:
        now = ear.length()
        # On a slow device leave as long between rounds as a round takes.
        if now < 4 or now - heard < 1:
            time.sleep(0.05)
            continue
        began = time.time()
        start = max(0, now - WINDOW - max(0, now - heard - 5))
        x = ear.since(start)
        heard = start + len(x) / ear.rate
        try:
            writer.hear(x, ear.rate, start)
            page = writer.write()
            if page:
                tell(**page, heard=round(heard, 1), took=round(time.time() - began, 2))
        except Exception as e:
            print("live round failed", type(e).__name__, e, file=sys.stderr, flush=True)
