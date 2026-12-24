let saxSource,
  saxNotes = [],
  saxStarts = [],
  saxPieces = [],
  saxGroups = [],
  saxLast = -1;
const saxOpen = () => !$("sax").hidden;
function toggleSax() {
  $("sax").hidden = saxOpen();
  $("saxBtn").textContent = saxOpen() ? "Hide alto sax part" : "Alto sax part";
  if (saxOpen()) buildSax();
}
function candidates(e) {
  return e.notes || e.keys.map((n) => ({ n, length: e.beats }));
}
function refreshSax() {
  if (saxSource !== seq) {
    saxSource = seq;
    const voices = new Map();
    for (let e of seq)
      for (let v of candidates(e))
        if (v.line) {
          if (!voices.has(v.line)) voices.set(v.line, []);
          voices.get(v.line).push(v.n);
        }
    let options = $("line");
    options.replaceChildren(
      new Option("Auto melody", "auto"),
      new Option("Highest at each step", "top"),
    );
    let best = "",
      rank = -Infinity;
    for (let [line, a] of voices) {
      options.add(new Option(line, line));
      let r = a.reduce((b, c) => b + c, 0) / a.length + 8 * Math.log(a.length);
      if (r > rank) {
        best = line;
        rank = r;
      }
    }
    options.dataset.best = best;
    if (saxOpen()) buildSax();
  }
  if (saxOpen() && !playing) highlightSax(saxStarts[at] ?? Infinity);
}
const resolution = 480;
function arrange(events, line, octave) {
  let starts = [],
    notes = [],
    t = 0,
    held = 0,
    prev = 0;
  for (let [i, e] of events.entries()) {
    starts.push(Math.round(t * resolution));
    t += e.beats;
    let pool = candidates(e).filter((v) => !line || v.line === line);
    let v = pool.sort((a, b) => b.n - a.n)[0];
    if (!v) continue;
    let start = starts[i];
    if (!line && line !== null && start < held && v.n < prev) continue;
    if (notes.length) notes.at(-1).stop = Math.min(start, notes.at(-1).stop);
    held = start + Math.round(v.length * resolution);
    prev = v.n;
    notes.push({ i, start, stop: held, n: v.n + 9 });
  }
  let best = 0,
    penalty = Infinity;
  for (let k of [0, -12, 12, -24, 24]) {
    let p =
      Math.abs(k) * 0.01 +
      notes.filter((v) => v.n + k < 58 || v.n + k > 89).length;
    if (p < penalty) {
      penalty = p;
      best = k;
    }
  }
  let shift = octave === "auto" ? best : Number(octave);
  let folds = 0;
  for (let v of notes) {
    v.n += shift;
    if (v.n < 58 || v.n > 89) folds++;
    while (v.n < 58) v.n += 12;
    while (v.n > 89) v.n -= 12;
  }
  return { starts, notes, total: Math.round(t * resolution), shift, folds };
}
function spell(n, fifths, acc) {
  let name = (
    fifths < 0 ? "C Db D Eb E F Gb G Ab A Bb B" : "C C# D D# E F F# G G# A A# B"
  ).split(" ")[n % 12];
  let letter = name[0],
    oct = Math.floor(n / 12) - 5,
    token = letter + (oct >= 0 ? "'".repeat(oct) : ",".repeat(-oct));
  let alter = name[1] === "#" ? 1 : name[1] === "b" ? -1 : 0;
  let def = (fifths < 0 ? "BEADGCF" : "FCGDAEB")
    .slice(0, Math.abs(fifths))
    .includes(letter)
    ? Math.sign(fifths)
    : 0;
  let prefix =
    (acc[token] ?? def) === alter
      ? ""
      : alter === 1
        ? "^"
        : alter === -1
          ? "_"
          : "=";
  acc[token] = alter;
  return prefix + token;
}
function engrave(a, events) {
  let meter = events.find((e) => /^\d+\/\d+$/.test(e.meter))?.meter || "4/4";
  let [num, den] = meter.split("/").map(Number);
  let fifths =
    Number(events.find((e) => Number.isInteger(e.fifths))?.fifths ?? 0) + 3;
  while (fifths > 6) fifths -= 12;
  let key = [
    "Gb",
    "Db",
    "Ab",
    "Eb",
    "Bb",
    "F",
    "C",
    "G",
    "D",
    "A",
    "E",
    "B",
    "F#",
  ][fifths + 6];
  let abc = "X:1\nM:" + meter + "\nL:1/4\nK:" + key + " clef=treble\n";
  let cuts = new Set([0, a.total]);
  for (let [i, e] of events.entries())
    if (e.measure != null)
      cuts.add(a.starts[i] - Math.round(e.offset * resolution));
  if (cuts.size === 2)
    for (
      let t = (resolution * 4 * num) / den;
      t < a.total;
      t += (resolution * 4 * num) / den
    )
      cuts.add(Math.round(t));
  let bars = [...cuts]
      .filter((t) => t >= 0 && t <= a.total)
      .sort((x, y) => x - y),
    items = [],
    idx = 0,
    columns = 0;
  for (let b = 1; b < bars.length; b++) {
    let t = bars[b - 1],
      limit = bars[b],
      acc = {};
    while (t < limit) {
      while (a.notes[idx]?.stop <= t) idx++;
      let v = a.notes[idx],
        rest = !v || v.start > t;
      let end = Math.min(limit, rest ? (v?.start ?? limit) : v.stop);
      let len = end - t;
      let sizes = [
        1920, 1440, 960, 720, 480, 360, 240, 180, 120, 90, 60, 45, 30, 15,
      ];
      if (len % 15 === 0) len = sizes.find((d) => d <= len) || len;
      let gcd = (x, y) => (y ? gcd(y, x % y) : x),
        g = gcd(len, resolution);
      let dur =
        len === resolution
          ? ""
          : len % resolution === 0
            ? String(len / resolution)
            : len / g + "/" + resolution / g;
      let tie = !rest && v.stop > t + len;
      let code =
        (rest ? "z" : spell(v.n, fifths, acc)) + dur + (tie ? "-" : "");
      if ((t - bars[b - 1]) % resolution === 0) abc += " ";
      items.push({
        t,
        end: t + len,
        n: rest ? null : v.n,
        index: rest ? null : v.i,
      });
      abc += code;
      t += len;
      columns++;
    }
    abc += b === bars.length - 1 ? " |]" : " |";
    if (columns >= 12 || b % 4 === 0) {
      abc += "\n";
      columns = 0;
    }
  }
  return { abc, items, key };
}
function buildSax() {
  let mode = $("line").value,
    line =
      mode === "auto" ? $("line").dataset.best : mode === "top" ? null : mode;
  let a = arrange(seq, line, $("oct").value);
  saxNotes = a.notes;
  saxStarts = a.starts;
  saxLast = -1;
  saxGroups = [];
  saxPieces = [];
  $("staff").replaceChildren();
  if (!a.notes.length) {
    $("saxInfo").textContent = "Load a score or select another melody line.";
    return;
  }
  let { abc, items, key } = engrave(a, seq);
  saxPieces = items;
  $("saxInfo").textContent =
    (line || "Upper notes") +
    " · " +
    key +
    " key signature · " +
    (a.shift ? a.shift / 12 + " octave shift" : "Original register") +
    (a.folds ? " · " + a.folds + " notes moved by octaves to fit range" : "") +
    " · Written C sounds E♭.";
  ABCJS.renderAbc("staff", abc, {
    add_classes: true,
    staffwidth: 930,
    responsive: "resize",
    oneSvgPerLine: true,
    scale: 1,
    paddingtop: 12,
    paddingbottom: 14,
  });
  saxGroups = Array.from(
    $("staff").querySelectorAll("g.abcjs-note,g.abcjs-rest"),
  );
  saxGroups.forEach((g, i) => {
    let p = items[i];
    if (p?.index != null)
      g.onclick = () => {
        stopPlay();
        if (p.index < lo || p.index >= end) {
          lo = 0;
          end = seq.length;
        }
        at = p.index;
        got.clear();
        render();
        say("Play written " + nameOf(p.n) + " on alto sax.");
      };
  });
  highlightSax(saxStarts[at] ?? 0);
}
function highlightSax(t) {
  if (!saxOpen()) return;
  let l = 0,
    r = saxPieces.length;
  while (l < r) {
    let m = (l + r) >> 1;
    if (saxPieces[m].end <= t) l = m + 1;
    else r = m;
  }
  if (saxLast === l) return;
  saxGroups[saxLast]?.classList.remove("current");
  saxLast = l;
  let p = saxPieces[l],
    g = saxGroups[l];
  $("saxPitch").textContent = p?.n ? nameOf(p.n) : p ? "Rest" : "—";
  if (!g) return;
  g.classList.add("current");
  let box = $("staff"),
    b = box.getBoundingClientRect(),
    y = g.getBoundingClientRect();
  if (y.top < b.top + 12 || y.bottom > b.bottom - 12)
    box.scrollTop += y.top - b.top - b.height * 0.45;
}
function saxAudio(i, e) {
  if (!saxOpen() || !$("solo").checked) return candidates(e);
  let v = saxNotes.find((n) => n.i === i);
  return v ? [{ n: v.n - 9, length: (v.stop - v.start) / resolution }] : [];
}
