# Audio in, score out: decodes a recording, runs the transcription model in its own environment
# (server/listen.py) and writes the result as a score (server/notate.py). Results are kept by content.
import hashlib, json, os, shutil, subprocess, tempfile, time
from pathlib import Path
from studio import ROOT, JOB, HISTORY
from notate import notate

PYTHON = Path(
    os.environ.get("IVORY_LISTEN_PYTHON")
    or Path(os.environ.get("LOCALAPPDATA", "."))
    / "Ivory Studio/listen/venv/Scripts/python.exe"
)
HEARD = ROOT / "heard"
# Raise when notation changes. The raw transcription is what takes time, so that is what is saved.
LONGEST = 900


class Trouble(Exception):
    pass


def raw(data):
    saved = HEARD / (hashlib.sha256(data).hexdigest() + ".json")
    if saved.exists():
        try:
            return json.loads(saved.read_text(encoding="utf-8")), True
        except Exception:
            pass
    if not PYTHON.exists():
        raise Trouble("The listening model is not installed on this PC.")
    if not shutil.which("ffmpeg"):
        raise Trouble("ffmpeg is missing on the PC, so recordings cannot be decoded.")
    with tempfile.TemporaryDirectory(prefix="ivory-") as tmp:
        src, wav, out = (
            Path(tmp) / "in.bin",
            Path(tmp) / "in.wav",
            Path(tmp) / "out.json",
        )
        src.write_bytes(data)
        JOB["step"] = "decoding the recording"
        done = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-nostdin",
                "-protocol_whitelist",
                "file",
                "-i",
                str(src),
                "-vn",
                "-t",
                str(LONGEST),
                "-ac",
                "2",
                "-ar",
                "44100",
                "-c:a",
                "pcm_f32le",
                str(wav),
            ],
            capture_output=True,
            timeout=120,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if done.returncode or not wav.exists() or wav.stat().st_size < 90000:
            raise Trouble("That file has no sound I can read.")
        proc = subprocess.Popen(
            [str(PYTHON), str(ROOT / "listen.py"), str(wav), str(out)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        import threading

        timer = threading.Timer(1200, proc.kill)
        timer.start()
        tail = []
        try:
            for line in proc.stdout:
                line = line.decode("utf-8", "replace").strip()
                tail = (tail + [line])[-6:]
                if line.startswith("STEP "):
                    JOB["step"] = line[5:]
            proc.wait()
        finally:
            timer.cancel()
        if proc.returncode == 3:
            raise Trouble(
                "There is no sound in that recording. Choose another microphone, or play a little to see the level move."
            )
        if proc.returncode or not out.exists():
            print("Listening failed", tail, flush=True)
            raise Trouble(
                "The listening model stopped with an error. The PC window has the details."
            )
        result = json.loads(out.read_text())
    try:
        HEARD.mkdir(exist_ok=True)
        saved.write_text(json.dumps(result), encoding="utf-8")
    except OSError:
        pass
    return result, False


def rewrite(name, easy=False, shift=0):
    # Writes an earlier recording again from the notes heard then, if asked as an easier arrangement or
    # in another key. Returns {} if the notes are gone.
    if not -6 <= shift <= 6:
        raise ValueError()
    if len(name) != 64 or any(c not in "0123456789abcdef" for c in name):
        raise ValueError()
    try:
        heard = json.loads((HEARD / (name + ".json")).read_text(encoding="utf-8"))
    except OSError:
        return {}
    return notate(
        heard["notes"],
        heard["beats"],
        heard["downs"],
        whole=True,
        easy=easy,
        shift=shift,
    )


def hear(data):
    started = time.time()
    JOB.clear()
    JOB.update(
        state="reading",
        started=started,
        pages=1,
        page=1,
        step="starting",
        tail=[],
        lines=0,
        size=len(data),
    )
    try:
        heard, cached = raw(data)
        JOB["step"] = "writing the score"
        if len(heard["notes"]) < 4:
            raise Trouble("I could not hear any piano notes in that.")
        result = notate(heard["notes"], heard["beats"], heard["downs"], whole=True)
    except Exception as e:
        JOB.update(state="failed", error=str(e)[:200], finished=time.time())
        if isinstance(e, Trouble):
            return dict(error=str(e))
        raise
    result["stats"] = dict(
        engine="Transkun + Beat This!",
        seconds=round(time.time() - started, 1),
        steps=len(result["seq"]),
        notes=len(result["take"]),
        length=round(heard["length"]),
        device=heard["device"],
        cached=cached,
    )
    JOB.update(state="done", finished=time.time())
    HISTORY.append(dict(result["stats"], at=time.time()))
    return result
