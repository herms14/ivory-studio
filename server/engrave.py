# Turns a transcribed score into engraved piano sheet music. Runs in the listening environment
# (needs verovio and pymupdf). Usage: engrave.py in.json out-folder
# Writes score.pdf, score.musicxml and marks.json: where every notehead sits on the page.
import json, re, sys
from pathlib import Path
from xml.sax.saxutils import escape
import xml.etree.ElementTree as ET

Q = 12  # ticks per quarter: a sixteenth is 3, a triplet eighth is 4
PLAIN = {
    48: ("whole", 0),
    36: ("half", 1),
    24: ("half", 0),
    18: ("quarter", 1),
    12: ("quarter", 0),
    9: ("eighth", 1),
    6: ("eighth", 0),
    3: ("16th", 0),
}
TRIP = {4: ("eighth", 0), 8: ("quarter", 0)}
FILL = (
    0.2  # a note heard for this share of the time until the next is written full length
)
STEPS = ["F", "C", "G", "D", "A", "E", "B"]


def spell(n, key):
    # The nearest name on the line of fifths, leaning towards raised notes as leading tones do.
    k = next(k for k in range(key - 3, key + 9) if (k * 7) % 12 == n % 12)
    step = STEPS[(k + 1) % 7]
    alter = (k + 1) // 7
    natural = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[step]
    return step, alter, (n - alter - natural) // 12 - 1


def named(k, n):
    # A key spelled at place k on the line of fifths (F -1, C 0, G 1 ...).
    step = STEPS[(k + 1) % 7]
    alter = (k + 1) // 7
    return (
        step,
        alter,
        (n - alter - {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[step])
        // 12
        - 1,
    )


def spelling(notes, key, bar):
    # Names every note. Notes of the key keep their name; the others take the one that fits the
    # harmony around them, such as E sharp in a C sharp chord but F natural in a D minor one.
    home = {(k * 7) % 12: k for k in range(key - 1, key + 6)}
    out = {}
    near = {}
    for x in notes:
        near.setdefault(x["s"] // bar, []).append(x["n"])
    for x in notes:
        n = x["n"]
        k = home.get(n % 12)
        if k is None:
            around = [home[m % 12] for m in near[x["s"] // bar] if m % 12 in home]
            mid = sum(around) / len(around) if around else key + 3
            k = min(
                (k for k in range(-8, 13) if (k * 7) % 12 == n % 12),
                key=lambda k: abs(k - mid) + 0.3 * abs(k - key - 3),
            )
        out[x["i"], x["j"]] = named(k, n)
    return out


SIGNS = {0: "natural", 1: "sharp", -1: "flat", 2: "double-sharp", -2: "flat-flat"}


def signs(cells, names, key, bar):
    # Which printed notes need a sharp, flat or natural: any that differ from the key signature or
    # from the last one on the same line in this bar. A note tied over needs none.
    out = {}
    for staff in (1, 2):
        state = {}
        now = None
        rows = {}
        for (st, v), items in cells.items():
            if st == staff:
                for x in items:
                    for n in x["chord"] or ():
                        rows.setdefault(x["s"], []).append((n, x["first"], v))
        for s in sorted(rows):
            if s // bar != now:
                state = {}
                now = s // bar
            places = {}
            for n, first, v in rows[s]:
                step, alter, octave = names[n["i"], n["j"]]
                places.setdefault((step, octave), set()).add(alter)
            for n, first, v in rows[s]:
                step, alter, octave = names[n["i"], n["j"]]
                place = (step, octave)
                k = STEPS.index(step)
                usual = 1 if k < key else -1 if k >= 7 + key else 0
                if first and (
                    len(places[place]) > 1 or alter != state.get(place, usual)
                ):
                    out[s, n["i"], n["j"]] = SIGNS[alter]
            for place, alters in places.items():
                if any(
                    first
                    and names[n["i"], n["j"]][0] == place[0]
                    and names[n["i"], n["j"]][2] == place[1]
                    for n, first, v in rows[s]
                ):
                    state[place] = max(alters) if len(alters) == 1 else None
    return out


def pieces(a, b, bar, triple):
    # Split a span into printable values: never over a bar line, and showing the beat.
    out = []
    while a < b:
        end = min(b, (a // bar + 1) * bar)
        beat = a // Q * Q
        if beat in triple:
            end = min(end, beat + Q)
            d = end - a
            if d == Q:
                out.append((a, Q, False))
            else:
                d = 8 if d >= 8 and a % Q in (0, 4) else 4
                out.append((a, d, True))
            a += d
            continue
        stop = next((t for t in sorted(triple) if a < t < end), None)
        if stop:
            end = stop
        room = end - a
        inBar = a % bar
        if a % Q:
            # Off the beat: reach the next beat first, except a plain syncopated quarter.
            nxt = Q - a % Q
            d = (
                Q
                if a % Q == 6 and room == Q and bar == 4 * Q and inBar // Q != 1
                else min(room, nxt)
            )
        else:
            d = next(
                v
                for v in PLAIN
                if v <= room
                and (v != 36 or bar == 3 * Q or inBar in (0, Q))
                and (v != 24 or inBar % (2 * Q) == 0 or bar == 3 * Q or room in (24,))
                and (v != 18 or room == 18)
                and (v != 9 or room == 9)
            )
        d = next((v for v in PLAIN if v <= d), None)
        if d is None:
            raise ValueError("duration")
        out.append((a, d, False))
        a += d
    return out


def build(seq):
    size = int(seq[0]["meter"].split("/")[0])
    bar = size * Q
    notes = []
    raw = 0
    first = seq[0]["offset"]
    at = []
    for e in seq:
        at.append(first + raw)
        raw += e["beats"]
    # A beat is written in triplets when any attack in it needs them.
    triple = {
        int(t + 1e-3) * Q
        for t in at
        if min(abs((t % 1) * 3 - k) for k in (1, 2)) < 0.05
        and min(abs((t % 1) * 4 - k) for k in range(5)) > 0.05
    }

    def tick(t):
        b = int(t + 1e-3) * Q
        f = t * Q - b
        g = 4 if b in triple else 3
        return b + round(f / g) * g

    for i, e in enumerate(seq):
        s = tick(at[i])
        for j, n in enumerate(e["notes"]):
            t = max(tick(at[i] + n["length"]), s + (4 if s // Q * Q in triple else 3))
            notes.append(
                dict(
                    i=i,
                    j=j,
                    s=s,
                    e=t,
                    n=n["n"],
                    staff=1 if "staff 1" in n["line"] else 2,
                )
            )
    last = max(x["s"] for x in notes)
    bars = last // bar + 1
    for x in notes:
        x["e"] = min(x["e"], bars * bar)
    return size, bar, bars, triple, notes


def voices(notes, staff, bar):
    # One voice per staff unless a note is really held under (or over) later ones.
    mine = [x for x in notes if x["staff"] == staff]
    out = {1: {}, 2: {}}
    starts = sorted({x["s"] for x in mine})
    nxt = dict(zip(starts, starts[1:]))
    for s in starts:
        group = sorted((x for x in mine if x["s"] == s), key=lambda x: x["n"])
        follow = nxt.get(s, 10**9)
        edge = group[0] if staff == 2 else group[-1]
        barEnd = (s // bar + 1) * bar
        over = [x for x in mine if s < x["s"] < min(edge["e"], barEnd)]
        outside = over and all(
            (x["n"] > edge["n"]) if staff == 2 else (x["n"] < edge["n"]) for x in over
        )
        # The pedal makes every bass note ring; print the left hand as one line of what is struck.
        held = (
            staff == 1
            and outside
            and len({x["s"] for x in over}) > 1
            and edge["e"] - s >= 2 * Q
            and edge["e"] >= barEnd - 6
        )
        if held:
            out[2].setdefault(s, []).append(edge)
            group.remove(edge)
        if group:
            out[1][s] = group
    return out


def lane(chords, bar, bars, triple, legato=True):
    # A voice as (start, length, notes or None for a rest).
    starts = sorted(chords)
    spans = []
    t = 0
    for k, s in enumerate(starts):
        end = max(x["e"] for x in chords[s])
        limit = starts[k + 1] if k + 1 < len(starts) else bars * bar
        gap = limit - end
        # Players let go early and pedal over; print the plain value they are playing.
        end = min(end, limit)
        bound = min(limit, (s // bar + 1) * bar)
        # Ringing on into the next bar is written only when it clearly lasts there.
        if end > bound and end - bound < Q:
            end = bound
        if end < bound:
            # The only stroke of a bar lasts the bar.
            alone = s % bar == 0 and bound == (s // bar + 1) * bar
            if alone or end - s >= FILL * (bound - s) or bound - s <= Q:
                end = bound
            elif end - s < Q:
                end = min(bound, (s // Q + 1) * Q)
            elif end % Q:
                end = min(
                    bound, end - end % Q if end % Q <= Q // 2 else end - end % Q + Q
                )
        # A sliver tied over a beat is the pedal, not a rhythm. So is the last of a run of sixteenths.
        beat = (end - 1) // Q * Q
        if beat > s and (
            end - beat <= 3
            or (s % Q == 9 and end - beat < Q and k and s - starts[k - 1] <= 3)
        ):
            end = beat
        if s > t:
            spans.append((t, s, None))
        spans.append((s, end, chords[s]))
        t = end
    if t < bars * bar:
        spans.append((t, bars * bar, None))
    return spans


def ledger(n, staff, key):
    # Ledger lines this note needs on its staff.
    step, _, octave = spell(n, key)
    d = "CDEFGAB".index(step) + 7 * octave
    low, high = (30, 38) if staff == 1 else (18, 26)
    return max(0, d - high) // 2 + max(0, low - d) // 2


def octaves(notes, staff, bar, bars, key):
    # Which bars read better an octave away, marked 8va: 1 is written an octave lower, 0 as it sounds.
    # Changing costs something, so a line covers a passage and not a single note.
    rows = [[] for _ in range(bars)]
    best = [0, 2.5]
    back = []
    for x in notes:
        if x["staff"] == staff:
            rows[x["s"] // bar].append(x["n"])
    for ns in rows:
        row = []
        link = []
        for o in (0, 1):
            # An octave line also has to be worth reading when the notes already fit.
            cost = (
                sum(ledger(n - 12 * o, staff, key) ** 1.5 for n in ns)
                + (0.35 if o else 0) * len(ns) ** 0.5
            ) / max(1, len(ns)) ** 0.5
            q = min((0, 1), key=lambda q: best[q] + (2.5 if q != o else 0))
            row.append(best[q] + (2.5 if q != o else 0) + cost)
            link.append(q)
        best = row
        back.append(link)
    o = 0 if best[0] <= best[1] else 1
    out = []
    for link in reversed(back):
        out.append(o)
        o = link[o]
    return out[::-1]


def musicxml(title, seq, tempo):
    size, bar, bars, triple, notes = build(seq)
    key = seq[0].get("fifths") or 0
    ids = {}
    cells = {}
    words_ = []
    for x in notes:
        t = seq[x["i"]].get("say")
        if t and x["j"] == 0 and x["s"]:
            words_.append((x["s"], t))
    high = {staff: octaves(notes, staff, bar, bars, key) for staff in (1, 2)}
    for staff in (1, 2):
        vs = voices(notes, staff, bar)
        for v in (1, 2):
            if not vs[v]:
                continue
            items = []
            for a, b, chord in lane(vs[v], bar, bars, triple):
                parts = []
                if chord is None:
                    # Whole bars of rest stay whole.
                    while a < b:
                        end = min(b, (a // bar + 1) * bar)
                        if a % bar == 0 and end - a == bar:
                            parts.append((a, bar, "bar"))
                        else:
                            parts += pieces(a, end, bar, triple)
                        a = end
                else:
                    parts = pieces(a, b, bar, triple)
                for k, (s, d, tr) in enumerate(parts):
                    items.append(
                        dict(
                            s=s,
                            d=d,
                            tr=tr,
                            chord=chord,
                            first=k == 0,
                            last=k == len(parts) - 1,
                        )
                    )
            cells[staff, v] = items
    names = spelling(notes, key, bar)
    marks = signs(cells, names, key, bar)
    xml = [
        '<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>'
        + escape(title)
        + '</work-title></work><identification><creator type="arranger">Transcribed from a recording by Ivory Studio</creator></identification><part-list><score-part id="P1"><part-name></part-name></score-part></part-list><part id="P1">'
    ]
    for m in range(bars):
        xml.append(f'<measure number="{m + 1}">')
        if m == 0:
            xml.append(
                f'<attributes><divisions>{Q}</divisions><key><fifths>{key}</fifths></key><time><beats>{size}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>'
            )
            xml.append(
                f'<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>{int(tempo)}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="{int(tempo)}"/></direction>'
            )
        wrote = False
        said = [x for x in words_ if x[0] // bar == m]
        for (staff, v), items in sorted(cells.items()):
            here = [x for x in items if m * bar <= x["s"] < (m + 1) * bar]
            # A second voice appears only in bars that need it.
            if v == 2 and not any(x["chord"] for x in here):
                continue
            if v == 1 and high[staff][m] and (m == 0 or not high[staff][m - 1]):
                shift = f'<direction placement="above"><direction-type><octave-shift type="down" size="8" number="{staff}"/></direction-type><staff>{staff}</staff></direction>'
            else:
                shift = ""
            if wrote:
                xml.append(f"<backup><duration>{bar}</duration></backup>")
            wrote = True
            voice = (staff - 1) * 4 + v
            beams = beam(here)
            xml.append(shift)
            double = any(
                (s2, v2) == (staff, 3 - v)
                and any(y["chord"] and m * bar <= y["s"] < (m + 1) * bar for y in it)
                for (s2, v2), it in cells.items()
            )
            for q, x in enumerate(here):
                while said and v == 1 and staff == 1 and x["s"] + x["d"] > said[0][0]:
                    t = said.pop(0)[1]
                    xml.append(
                        '<direction placement="above"><direction-type>'
                        + (
                            f"<metronome><beat-unit>quarter</beat-unit><per-minute>{t}</per-minute></metronome>"
                            if isinstance(t, int)
                            else f"<words>{t}</words>"
                        )
                        + "</direction-type><staff>1</staff></direction>"
                    )
                typ, dots = (
                    (None, 0)
                    if x["tr"] == "bar"
                    else (TRIP if x["tr"] else PLAIN)[x["d"]]
                )
                beat = (
                    [y for y in here if y["tr"] is True and y["s"] // Q == x["s"] // Q]
                    if x["tr"] is True
                    else []
                )
                tup = ""
                if beat and x is beat[0]:
                    tup += (
                        '<tuplet type="start" bracket="yes"/>'
                        if not all(y["chord"] and y["d"] == 4 for y in beat)
                        else '<tuplet type="start" bracket="no"/>'
                    )
                if beat and x is beat[-1]:
                    tup += '<tuplet type="stop"/>'
                tail = (f"<type>{typ}</type>" if typ else "") + "<dot/>" * dots
                mod = (
                    "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
                    if x["tr"] is True
                    else ""
                )
                if x["chord"] is None:
                    hide = ' print-object="no"' if v == 2 else ""
                    low = v == 1 and staff == 1 and double
                    rest = (
                        "<rest"
                        + (' measure="yes"' if x["tr"] == "bar" else "")
                        + ">"
                        + (
                            "<display-step>D</display-step><display-octave>4</display-octave>"
                            if low
                            else ""
                        )
                        + "</rest>"
                    )
                    xml.append(
                        f"<note{hide}>{rest}<duration>{x['d']}</duration><voice>{voice}</voice>{tail}{mod}<staff>{staff}</staff>"
                        + (f"<notations>{tup}</notations>" if tup else "")
                        + "</note>"
                    )
                    continue
                up = (v == 1) if staff == 2 else (v == 2)
                for c, n in enumerate(sorted(x["chord"], key=lambda y: y["n"])):
                    step, alter, octave = names[n["i"], n["j"]]
                    sign = marks.get((x["s"], n["i"], n["j"]))
                    name = f"n{len(ids)}"
                    ids[name] = (n["i"], n["j"], (x["s"] - n["s"]) / Q, x["d"] / Q)
                    xml.append(
                        f'<note id="{name}">'
                        + ("<chord/>" if c else "")
                        + f"<pitch><step>{step}</step>"
                        + (f"<alter>{alter}</alter>" if alter else "")
                        + f"<octave>{octave}</octave></pitch><duration>{x['d']}</duration>"
                        + ("" if x["first"] else '<tie type="stop"/>')
                        + ("" if x["last"] else '<tie type="start"/>')
                        + f"<voice>{voice}</voice>{tail}"
                        + (f"<accidental>{sign}</accidental>" if sign else "")
                        + f"{mod}"
                        + (f"<stem>{'up' if up else 'down'}</stem>" if double else "")
                        + f"<staff>{staff}</staff>"
                        + ("" if c else beams.get(q, ""))
                        + "<notations>"
                        + ("" if x["first"] else '<tied type="stop"/>')
                        + ("" if x["last"] else '<tied type="start"/>')
                        + ("" if c else tup)
                        + (
                            "<arpeggiate/>"
                            if x["first"]
                            and staff in seq[n["i"]].get("rolled", ())
                            and len(x["chord"]) > 2
                            else ""
                        )
                        + "</notations></note>"
                    )
        for staff in (1, 2):
            if high[staff][m] and (m == bars - 1 or not high[staff][m + 1]):
                xml.append(
                    f'<direction><direction-type><octave-shift type="stop" size="8" number="{staff}"/></direction-type><staff>{staff}</staff></direction>'
                )
        if m == bars - 1:
            xml.append(
                '<barline location="right"><bar-style>light-heavy</bar-style></barline>'
            )
        xml.append("</measure>")
    xml.append("</part></score-partwise>")
    return "".join(xml), ids


def beam(here):
    out = {}
    groups = []
    cur = []
    for q, x in enumerate(here):
        short = x["chord"] and (
            (x["d"] == 4) if x["tr"] is True else x["d"] in (9, 6, 3)
        )
        if (
            short
            and cur
            and here[cur[-1]]["s"] // Q == x["s"] // Q
            and cur[-1] == q - 1
        ):
            cur.append(q)
        else:
            if len(cur) > 1:
                groups.append(cur)
            cur = [q] if short else []
    if len(cur) > 1:
        groups.append(cur)
    for g in groups:
        for k, q in enumerate(g):
            t = (
                '<beam number="1">'
                + ("begin" if k == 0 else "end" if k == len(g) - 1 else "continue")
                + "</beam>"
            )
            if here[q]["d"] == 3:
                left = k > 0 and here[g[k - 1]]["d"] == 3
                right = k < len(g) - 1 and here[g[k + 1]]["d"] == 3
                t += (
                    '<beam number="2">'
                    + (
                        "continue"
                        if left and right
                        else "end"
                        if left
                        else "begin"
                        if right
                        else "backward hook"
                        if k
                        else "forward hook"
                    )
                    + "</beam>"
                )
            out[q] = t
    return out


def heads(svg):
    # Notehead centres as fractions of the page, by note id.
    root = ET.fromstring(svg)
    ns = "{http://www.w3.org/2000/svg}"
    link = "{http://www.w3.org/1999/xlink}href"
    inner = next(
        s for s in root.iter(ns + "svg") if s.get("class") == "definition-scale"
    )
    W, H = map(float, inner.get("viewBox").split()[2:])
    out = {}

    def shift(el):
        m = re.search(
            r"translate\(([-\d.]+)[, ]+([-\d.]+)\)", el.get("transform") or ""
        )
        return (float(m[1]), float(m[2])) if m else (0, 0)

    def walk(el, x, y, note):
        dx, dy = shift(el)
        x += dx
        y += dy
        cls = (el.get("class") or "").split()
        if "note" in cls:
            note = el.get("id")
        if "notehead" in cls and note:
            for u in el.iter(ns + "use"):
                ux, uy = shift(u)
                code = (u.get(link) or u.get("href") or "")[1:5]
                w = float(
                    re.search(r"scale\(([\d.]+)", u.get("transform") or "scale(.72)")[1]
                ) * (422 if code == "E0A2" else 295)
                out[note] = [
                    round((x + ux + w / 2) / W, 6),
                    round((y + uy) / H, 6),
                    round(w / W, 6),
                ]
        for c in el:
            walk(c, x, y, note)

    walk(inner, 0, 0, None)
    return out


def plain(svg):
    # Verovio marks section starts with small ellipses that are not music.
    return re.sub(
        r'<g [^>]*class="section placeholder[^>]*>\s*<ellipse[^>]*/>\s*</g>', "", svg
    )


def toolkit(live=False):
    import verovio

    verovio.enableLog(verovio.LOG_OFF)
    tk = verovio.toolkit()
    tk.setOptions(
        dict(
            pageWidth=2100,
            pageHeight=2970,
            pageMarginLeft=130,
            pageMarginRight=130,
            pageMarginTop=60 if live else 110,
            pageMarginBottom=60 if live else 130,
            scale=100,
            unit=8.2,
            spacingSystem=11,
            spacingStaff=9,
            breaks="auto",
            header="none" if live else "auto",
            footer="none",
            font="Leipzig",
            xmlIdSeed=7,
            adjustPageHeight=live,
        )
    )
    return tk


def screen(svg):
    # The same page for the browser: no embedded font, no numbers that change its size.
    svg = re.sub(r"<style[^>]*>@font-face.*?</style>", "", plain(svg), flags=re.S)
    svg = re.sub("[\ue000-\uf8ff]", "\u2669", svg)
    return re.sub(
        r'<svg width="([\d.]+)px" height="([\d.]+)px"',
        r'<svg viewBox="0 0 \1 \2"',
        svg,
        count=1,
    )


def flat(svg):
    # MuPDF ignores the scaling of a nested <svg> and the inherited colour, so write both out.
    w, h = map(
        float,
        re.search(
            r'<svg[^>]*?width="([\d.]+)px"[^>]*?height="([\d.]+)px"', svg
        ).groups(),
    )
    W, H = map(
        float,
        re.search(
            r'class="definition-scale"[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"', svg
        ).groups(),
    )
    svg = re.sub(
        r'<svg class="definition-scale"[^>]*>',
        f'<g transform="scale({w / W:.6f})" fill="#000" stroke="#000" stroke-width="0">',
        svg,
    )
    svg = re.sub(r"<text.*?</text>", "", plain(svg), flags=re.S)

    # It also ignores dash patterns, which 8va lines need.
    def dash(m):
        x1, y1, x2, y2 = map(
            float,
            re.search(r'd="M([-\d.]+) ([-\d.]+) L([-\d.]+) ([-\d.]+)"', m[0]).groups(),
        )
        if y1 != y2:
            return re.sub(r' stroke-dasharray="[^"]*"', "", m[0])
        return (
            '<path d="'
            + " ".join(
                f"M{x1 + k * 150:.0f} {y1} L{min(x2, x1 + k * 150 + 85):.0f} {y1}"
                for k in range(int((x2 - x1) / 150) + 1)
            )
            + '" stroke-width="16" />'
        )

    svg = re.sub(
        r'<path d="M[-\d.]+ [-\d.]+ L[-\d.]+ [-\d.]+"[^>]*stroke-dasharray[^>]*/>',
        dash,
        svg,
    )
    i = svg.rindex("</svg>")
    j = svg.rindex("</svg>", 0, i)
    svg = svg[:j] + "</g>" + svg[j + 6 :]
    return svg.replace("currentColor", "#000")


def words(svg):
    # (x, y, size, anchor, bold, italic, text) for each printed run, in page fractions of the width.
    root = ET.fromstring(svg)
    ns = "{http://www.w3.org/2000/svg}"
    inner = next(
        s for s in root.iter(ns + "svg") if s.get("class") == "definition-scale"
    )
    W = float(inner.get("viewBox").split()[2])
    out = []

    def walk(el, x, y):
        m = re.search(
            r"translate\(([-\d.]+)[, ]+([-\d.]+)\)", el.get("transform") or ""
        )
        if m:
            x += float(m[1])
            y += float(m[2])
        if el.tag == ns + "text":
            tx, ty, anchor = (
                x + float(el.get("x") or 0),
                y + float(el.get("y") or 0),
                el.get("text-anchor") or "start",
            )
            run = []

            def inside(e, size, bold, ital, fam):
                if e.tag in (ns + "title", ns + "desc"):
                    return
                size = float((e.get("font-size") or "0").replace("px", "") or 0) or size
                bold = e.get("font-weight") == "bold" or bold
                ital = e.get("font-style") == "italic" or ital
                fam = e.get("font-family") or fam
                if e.text and e.text.strip():
                    run.append((size, bold, ital, fam, e.text))
                for c in e:
                    inside(c, size, bold, ital, fam)

            inside(el, 0, False, False, "")
            if run:
                out.append(
                    (
                        tx / W,
                        ty / W,
                        anchor,
                        [(a / W, b, c, f, t) for a, b, c, f, t in run],
                    )
                )
        else:
            for c in el:
                walk(c, x, y)

    walk(inner, 0, 0)
    return out


def main(source, folder):
    import pymupdf

    win = Path(__import__("os").environ.get("WINDIR", "C:/Windows")) / "Fonts"
    fonts = {
        k: pymupdf.Font(fontfile=str(win / f))
        if (win / f).exists()
        else pymupdf.Font("tiro")
        for k, f in dict(
            text="times.ttf",
            bold="timesbd.ttf",
            italic="timesi.ttf",
            symbol="seguisym.ttf",
        ).items()
    }
    d = json.loads(Path(source).read_text(encoding="utf-8"))
    folder = Path(folder)
    # Either notes to write down, or finished MusicXML with the place of every note id.
    if "xml" in d:
        books = d["xml"]
        ids = d["ids"]
    else:
        xml, ids = musicxml(d["title"], d["seq"], d["tempo"])
        books = [xml]
        (folder / "score.musicxml").write_text(xml, encoding="utf-8")
    pdf = pymupdf.open()
    marks = {}
    sheets = []
    for xml in books:
        tk = toolkit()
        if not tk.loadData(xml):
            raise ValueError("The engraver could not read the score")
        sheets += [tk.renderToSVG(q) for q in range(1, tk.getPageCount() + 1)]
    for p, svg in enumerate(sheets, 1):
        for name, point in heads(svg).items():
            if name in ids:
                i, j, t, length = ids[name]
                marks.setdefault(f"{i}.{j}", []).append(
                    [round(t, 4), length, p - 1, [point]]
                )
        with pymupdf.open(
            stream=pymupdf.open(
                stream=flat(svg).encode(), filetype="svg"
            ).convert_to_pdf(),
            filetype="pdf",
        ) as one:
            page = pdf.new_page(width=595.28, height=841.89)
            page.show_pdf_page(page.rect, one, 0)
        ink = pymupdf.TextWriter(page.rect)
        R = page.rect.width

        def put(x, y, text, size, font, anchor="start"):
            width = font.text_length(text, size)
            ink.append(
                (
                    x
                    - (
                        width / 2
                        if anchor == "middle"
                        else width
                        if anchor == "end"
                        else 0
                    ),
                    y,
                ),
                text,
                font=font,
                fontsize=size,
            )
            return width

        for x, y, anchor, run in words(svg):
            if p == 1 and "".join(t for *_, t in run).strip() == d["title"].strip():
                size = 22
                while (
                    size > 10 and fonts["text"].text_length(d["title"], size) > R * 0.84
                ):
                    size -= 1
                put(R / 2, 46, d["title"], size, fonts["text"], "middle")
                continue
            # Verovio's own page number; ours is at the foot.
            if (
                p > 1
                and re.fullmatch(
                    r"[^\x00-\x7f]+\s*\d+\s*[^\x00-\x7f]+",
                    "".join(t for *_, t in run).strip(),
                )
                and "=" not in "".join(t for *_, t in run)
            ):
                continue
            cur = x * R
            for size, bold, ital, fam, text in run:
                music = any(ord(c) >= 0xE000 for c in text)
                text = "\u2669" if music else text
                cur += put(
                    cur,
                    y * R,
                    text,
                    size * R * (0.8 if music else 1),
                    fonts[
                        "symbol"
                        if music
                        else "bold"
                        if bold
                        else "italic"
                        if ital
                        else "text"
                    ],
                    anchor if len(run) == 1 else "start",
                )
        put(R / 2, 841.89 - 22, str(p), 9, fonts["text"], "middle")
        ink.write_text(page)
    pdf.set_metadata(dict(title=d["title"], creator="Ivory Studio"))
    try:
        pdf.subset_fonts()
    except Exception:
        pass  # only makes the file larger
    pdf.save(folder / "score.pdf", garbage=4, deflate=True)
    for v in marks.values():
        v.sort(key=lambda m: m[0])
    (folder / "marks.json").write_text(
        json.dumps(
            dict(
                marks=marks,
                pages=len(pdf),
                notes=len({tuple(v[:2]) for v in ids.values()}),
            )
        )
    )


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
