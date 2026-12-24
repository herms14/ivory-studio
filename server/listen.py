# Runs inside the listening environment (%LOCALAPPDATA%\Ivory Studio\listen\venv), one process per
# recording, so the GPU is free again afterwards. Usage: listen.py audio.wav out.json
import json, sys, time
from pathlib import Path
import numpy as np, torch

# Below this (about -84 dBFS) there is only converter noise. Quieter music than usual is simply turned up.
PEAK_FLOOR = 6e-5


def say(text):
    print("STEP " + text, flush=True)


def transcribe(x, sr, device):
    import moduleconf, transkun

    here = Path(transkun.__file__).parent / "pretrained"
    conf = moduleconf.parseFromFile(str(here / "2.0.conf"))
    Model = conf["Model"].module.TransKun
    model = Model(conf=conf["Model"].config).to(device)
    check = torch.load(here / "2.0.pt", map_location=device, weights_only=False)
    model.load_state_dict(
        check.get("best_state_dict") or check["state_dict"], strict=False
    )
    model.eval()
    if sr != model.fs:
        import soxr

        x = soxr.resample(x, sr, model.fs)
    with torch.no_grad():
        events = model.transcribe(
            torch.from_numpy(x).float().to(device), discardSecondHalf=False
        )
    return [
        [float(e.start), float(e.end), int(e.pitch), int(e.velocity)]
        for e in events
        if e.pitch > 0
    ]


def pulse(x, sr, device):
    from beat_this.inference import Audio2Beats

    beats, downs = Audio2Beats(checkpoint_path="final0", device=device, dbn=False)(
        x.mean(1), sr
    )
    return [float(b) for b in beats], [float(d) for d in downs]


if __name__ == "__main__":
    import soundfile

    t = time.time()
    x, sr = soundfile.read(sys.argv[1], dtype="float32", always_2d=True)
    device = (
        "cuda"
        if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 2.5e9
        else "cpu"
    )
    peak = float(np.abs(x).max()) if len(x) else 0
    if peak < PEAK_FLOOR:
        print("STEP silent", flush=True)
        sys.exit(3)
    x = x * (0.9 / peak)
    say("hearing the notes")
    notes = transcribe(x, sr, device)
    torch.cuda.empty_cache() if device == "cuda" else None
    say("finding the beat")
    try:
        beats, downs = pulse(x, sr, device)
    except Exception as e:
        print("beat tracker failed", type(e).__name__, e, file=sys.stderr)
        beats, downs = [], []
    Path(sys.argv[2]).write_text(
        json.dumps(
            dict(
                notes=notes,
                beats=beats,
                downs=downs,
                length=len(x) / sr,
                device=device,
                seconds=round(time.time() - t, 1),
            )
        )
    )
