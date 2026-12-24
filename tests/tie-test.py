import sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "server"))
import studio


def note(step, octave, dur, voice="1", extra="", kind="quarter"):
    tie = "".join(
        f'<tie type="{t}"/>' for t in ("start", "stop") if f"tie-{t}" in extra
    )
    marks = "".join(
        f'<tied type="{t}"/>' for t in ("start", "stop") if f"tied-{t}" in extra
    )
    marks += "".join(
        f'<slur type="{t}" number="1"/>'
        for t in ("start", "stop")
        if f"slur-{t}" in extra
    )
    return f"<note><pitch><step>{step}</step><octave>{octave}</octave></pitch><duration>{dur}</duration>{tie}<voice>{voice}</voice><type>{kind}</type>{'<notations>' + marks + '</notations>' if marks else ''}</note>"


def song(*bars):
    head = "<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"
    body = "".join(
        f'<measure number="{i + 1}">{head if i == 0 else ""}{"".join(b)}</measure>'
        for i, b in enumerate(bars)
    )
    return f'<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">{body}</part></score-partwise>'.encode()


def strikes(xml, pitch=72):
    return [
        (e["measure"], e["offset"], n["length"])
        for e in studio.score(xml)["seq"]
        for n in e["notes"]
        if n["n"] == pitch
    ]


fill = [note("E", 4, 1)] * 3
cases = {
    "tie across bar": (
        song(
            fill + [note("C", 5, 1, extra="tie-start tied-start")],
            [note("C", 5, 2, extra="tie-stop tied-stop"), note("E", 4, 2)],
        ),
        [("1", 3.0, 3.0)],
    ),
    "voice renumbered": (
        song(
            fill + [note("C", 5, 1, extra="tie-start")],
            [note("C", 5, 2, "2", extra="tie-stop"), note("E", 4, 2, "2")],
        ),
        [("1", 3.0, 3.0)],
    ),
    "short bar before": (
        song(
            [note("E", 4, 1)] * 2
            + [
                note("C", 5, 1, extra="tie-start"),
                "<forward><duration>1</duration></forward>",
            ],
            [note("C", 5, 2, extra="tie-stop"), note("E", 4, 2)],
        ),
        [("1", 2.0, 3.0)],
    ),
    "start only": (
        song(
            fill + [note("C", 5, 1, extra="tie-start")],
            [note("C", 5, 2), note("E", 4, 2)],
        ),
        [("1", 3.0, 3.0)],
    ),
    "tie read as slur": (
        song(
            fill + [note("C", 5, 1, extra="slur-start")],
            [note("C", 5, 2, extra="slur-stop"), note("E", 4, 2)],
        ),
        [("1", 3.0, 3.0)],
    ),
    "real slur": (
        song([note("C", 5, 2, extra="slur-start"), note("D", 5, 2, extra="slur-stop")]),
        [("1", 0.0, 2.0)],
    ),
    "repeated note": (
        song([note("C", 5, 2), note("C", 5, 2)]),
        [("1", 0.0, 2.0), ("1", 2.0, 2.0)],
    ),
    "slur over a phrase": (
        song(
            [
                note("C", 5, 1, extra="slur-start"),
                note("D", 5, 1),
                note("E", 5, 1),
                note("C", 5, 1, extra="slur-stop"),
            ]
        ),
        [("1", 0.0, 1.0), ("1", 3.0, 1.0)],
    ),
}
for name, (xml, want) in cases.items():
    got = strikes(xml)
    assert got == want, f"{name}: {got} != {want}"
print(
    len(cases),
    "tie cases passed: merges across bars, renumbered voices, short bars, missing stop, slur-read ties; keeps real slurs and repeats",
)
