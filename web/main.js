const $ = (id) => document.getElementById(id),
  names = "C C# D D# E F F# G G# A A# B".split(" "),
  nameOf = (n) => names[n % 12] + (Math.floor(n / 12) - 1);
const lessons = [
  "C4 D4 E4 F4 G4 F4 E4 D4 C4:2",
  "C4 D4 E4 F4 G4 A4 B4 C5 B4 A4 G4 F4 E4 D4 C4:2",
  "E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4:1.5 D4:0.5 D4:2 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4:1.5 C4:0.5 C4:2",
  "C4 E4 G4 C5 G4 E4 F4 A4 C5 A4 F4 G4 B4 D5 B4 G4 C4:2",
  "C3+C4 D4 E4 F3+F4 G3+G4 F4 E4 D4 C3+C4:2",
];
function parse(s) {
  return s
    .trim()
    .split(/\s+/)
    .map((token) => {
      let [ch, b = "1", extra] = token.split(":");
      if (extra !== undefined || !(+b >= 0.125 && +b <= 16)) throw Error(token);
      let keys =
        ch === "R"
          ? []
          : ch.split("+").map((a) => {
              let m = /^([A-G])([#b]?)([0-8])$/.exec(a);
              if (!m) throw Error(a);
              let n =
                (+m[3] + 1) * 12 +
                names.indexOf(m[1]) +
                (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
              if (n < 21 || n > 108) throw Error(a);
              return n;
            });
      return { keys: [...new Set(keys)], beats: +b };
    });
}
let seq = [],
  at = 0,
  lo = 0,
  end = 0,
  got = new Set(),
  wrong = 0,
  good = 0,
  playing = false,
  timer,
  ctx,
  pages = 0,
  pg = 0,
  img,
  src,
  loading = false;
function statusMidi(s) {
  $("midi").textContent = s;
  $("midi").dataset.on = s.startsWith("MIDI ·") ? "1" : "";
}
// A button's words and its icon change together.
function face(id, icon, text) {
  let b = $(id);
  if (b) {
    b.textContent = text;
    b.dataset.icon = icon;
  }
}
function say(s) {
  $("feedback").textContent = s;
}
function label(e) {
  return e.keys.map(nameOf).join("+") || "R";
}
function id() {
  return "score" + $("piece").selectedIndex + "-" + 0;
}
function persist() {
  let i = $("piece").selectedIndex,
    rec = i === 5 ? sheet : i === 6 ? xmlSheet : null;
  if (rec) {
    rec.seq = seq;
    saveSheet(rec);
    return;
  }
  try {
    localStorage.setItem(id(), JSON.stringify(seq));
  } catch {
    localStorage.removeItem(id());
    say("This large score is available for this session only.");
  }
}
function choose() {
  stopPlay();
  Bridge.pick();
}
function fail(s) {
  loading = false;
  say(s);
  $("notice").textContent = s;
}
function loadPiece() {
  $("timing").open = false;
  requestId++;
  stopPlay();
  let i = $("piece").selectedIndex;
  if (i !== 5) exitFocus();
  img = null;
  src = null;
  displayed = -1;
  $("marks").replaceChildren();
  $("pdf").hidden = i !== 5;
  localStorage.piece = i;
  let rec = i === 5 ? sheet : i === 6 ? xmlSheet : null,
    saved = rec
      ? rec.seq && JSON.stringify(rec.seq)
      : localStorage.getItem(id());
  seq = applyTiming(
    saved
      ? JSON.parse(saved)
      : i === 7
        ? duetDemo()
        : i >= 5
          ? []
          : parse(lessons[i]),
  );
  lo = 0;
  end = seq.length;
  if (rec?.bpm) {
    $("bpm").value = rec.bpm;
    syncViolinTempo();
  }
  if (rec) {
    rec.opened = Date.now();
    saveSheet(rec);
  }
  reset();
  restoreEntry();
  if (typeof flowPiece === "function") flowPiece();
  if (i === 5) {
    pages = sheet.pages;
    pg = Math.min(sheet.page || 0, pages - 1);
    if ($("follow").checked)
      pg =
        seq
          .find((e) => e.notes?.some((n) => n.marks))
          ?.notes.find((n) => n.marks)?.marks[0][2] ?? pg;
    pg = firstShown(pg);
    $("pageNo").textContent = $("focusPage").textContent = pageLabel();
    for (let c of [$("score"), $("score2")]) {
      c.width = 1;
      c.height = 1;
    }
    $("score2").hidden = true;
    $("notice").textContent = "Opening page…";
    loading = true;
    Bridge.page(pg);
    if (!seq.length) recognize();
    else if (sheet.kind === "pdf" && (sheet.reader || 0) < READER) {
      say("Improved note reading is available. Reading this score again…");
      recognize();
    }
  }
}
function edit() {
  stopPlay();
  if (seq.some((e) => e.notes)) {
    say(
      "For independent voices, edit the original in a notation editor and reimport MusicXML.",
    );
    return;
  }
  $("capture").checked = false;
  $("field").value = seq
    .map((e) => label(e) + (e.beats === 1 ? "" : ":" + e.beats))
    .join(" ");
  $("error").textContent = "";
  $("editor").showModal();
}
function save() {
  try {
    let a = parse($("field").value);
    if (a.length === seq.length)
      a.forEach((e, i) => Object.assign(e, { x: seq[i].x, y: seq[i].y }));
    seq = a;
    persist();
    $("editor").close();
    lo = 0;
    end = a.length;
    reset();
  } catch (e) {
    $("error").textContent = "Check this entry: " + e.message;
  }
}
function range() {
  if (!seq.length) return;
  stopPlay();
  let s = prompt("First and last step, for example 1-4", "1-" + seq.length);
  if (!s) return;
  let [a, b] = s.split("-").map(Number);
  if (
    Number.isInteger(a) &&
    Number.isInteger(b) &&
    a >= 1 &&
    a <= b &&
    b <= seq.length
  ) {
    lo = a - 1;
    end = b;
    reset();
  } else say("Choose a range within the piece.");
}
function stopPlay() {
  if (typeof pianoOut !== "undefined") pianoOut.stop();
  if (typeof endFlow === "function") endFlow();
  endDuet();
  clearTimeout(timer);
  playing = false;
  paused = null;
  playClock = null;
  playButtons("idle");
  if (ctx && ctx.state !== "closed") {
    ctx.close();
    ctx = null;
  }
  showCount(0);
  document.body?.classList.remove("playing");
  if (mixRestored) updateMix();
}
let misses = {};
function drill() {
  let k = +Object.keys(misses).sort((a, b) => misses[b] - misses[a])[0];
  if (!Number.isInteger(k)) return;
  lo = Math.max(0, k - 2);
  end = Math.min(seq.length, k + 3);
  reset();
  say("Focus on step " + (k + 1) + " • " + label(seq[k]));
}
function reset() {
  stopPlay();
  misses = {};
  $("drill").hidden = true;
  at = lo;
  wrong = good = 0;
  got.clear();
  say(
    seq.length
      ? "Follow the amber keys at your own pace. Listen first or start playing."
      : "Use Read full score or enter notes in Edit notes.",
  );
  render();
  skip();
}
function render() {
  duetOptions();
  let visible = duet?.events || seq;
  let e = at < end ? visible[at] : null;
  $("theory").textContent = explain(e);
  $("caption").textContent = duet
    ? "Your piano part"
    : playing
      ? "Listening"
      : e
        ? "Play next"
        : seq.length
          ? "Finished"
          : "Score";
  $("goal").textContent = e
    ? duet && !e.keys.length
      ? "Hold / rest"
      : label(e)
    : seq.length
      ? "Well played"
      : "—";
  $("count").textContent = seq.length
    ? "Step " + Math.min(at + 1, end) + " / " + end
    : "";
  $("bar").value = (at - lo) / Math.max(1, end - lo);
  $("result").textContent = good + " correct · " + wrong + " retries";
  $("strip").replaceChildren();
  for (let i = Math.max(lo, at - 2); i < Math.min(end, at + 10); i++) {
    let b = document.createElement("button");
    b.textContent =
      label(visible[i]) + " · " + Number(seq[i].beats.toFixed(2)) + "♩";
    b.className = i === at ? "now" : i < at ? "done" : "";
    b.onclick = () => {
      stopPlay();
      at = i;
      got.clear();
      say("Continue from step " + (i + 1));
      render();
      skip();
    };
    $("strip").append(b);
  }
  let low =
      e && e.keys.length ? Math.min(...e.keys.filter((k) => !got.has(k))) : 60,
    base = Math.min(84, Math.max(12, Math.floor(low / 12) * 12));
  $("keys").replaceChildren();
  let white = 0;
  for (let n = base; n <= base + 24; n++) {
    let b = document.createElement("button");
    b.dataset.note = n;
    let black = names[n % 12].includes("#");
    if (black) {
      b.className = "black";
      b.style.left = (white * 100) / 15 - 2.2 + "%";
    } else {
      white++;
      b.textContent = nameOf(n);
    }
    if (e && e.keys.includes(n))
      b.classList.add(got.has(n) ? "flash" : "target");
    b.onpointerdown = (ev) => {
      ev.preventDefault();
      hit(n, false);
    };
    $("keys").append(b);
  }
  draw();
  refreshSax();
  if (typeof flowSync === "function") flowSync();
}
function tone(n, d = 0.55) {
  ctx = ctx || new AudioContext();
  ctx.resume();
  let t = ctx.currentTime;
  if (piano(ctx, ctx.destination, n, t, Math.max(d, 0.5), 0.8)) return;
  [1, 2, 3].forEach((f, i) => {
    let o = ctx.createOscillator(),
      g = ctx.createGain();
    o.frequency.value = 440 * 2 ** ((n - 69) / 12) * f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.13 / (i + 1) ** 2, t + 0.009);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(t + d + 0.02);
  });
}
function hint() {
  if (at < end) seq[at].keys.forEach((n) => tone(n));
}
function ms(field = "bpm") {
  return 60000 / Math.max(30, Math.min(200, +$(field).value || 72));
}
function skip() {
  if (at >= end && seq.length) {
    if ($("loop").checked && seq.slice(lo, end).some((e) => e.keys.length)) {
      at = lo;
      say("Again from the beginning.");
      render();
    } else {
      say(
        wrong
          ? "Tap Review mistakes to isolate your most difficult passage."
          : "Clean run! Try a quicker tempo with Listen.",
      );
      return;
    }
  }
  if (at < end && !seq[at].keys.length)
    timer = setTimeout(() => {
      at++;
      render();
      skip();
    }, ms() * seq[at].beats);
}
function hit(n, midi, vel = 84) {
  if (typeof flow !== "undefined" && flow.on && !$("editor").open) {
    flowNote(n, vel, midi);
    return;
  }
  if ($("editor").open && midi && $("capture").checked) {
    $("field").value = ($("field").value.trim() + " " + nameOf(n)).trim();
    $("field").scrollTop = $("field").scrollHeight;
    return;
  }
  if (duet) return duetHit(n, midi);
  if (playing || $("editor").open) return;
  if (!midi) tone(n);
  if (at >= end) return;
  let e = seq[at];
  if (!e.keys.length) return;
  if (!e.keys.includes(n)) {
    wrong++;
    misses[at] = (misses[at] || 0) + 1;
    $("drill").hidden = false;
    let diff =
      e.keys
        .filter((k) => !got.has(k))
        .sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0] - n;
    say(
      "You played " +
        nameOf(n) +
        ". Move " +
        Math.abs(diff) +
        " semitone" +
        (Math.abs(diff) === 1 ? "" : "s") +
        (diff > 0 ? " higher." : " lower."),
    );
    render();
    return;
  }
  got.add(n);
  if (got.size === e.keys.length) {
    good++;
    at++;
    got.clear();
    say("Correct. Keep your hands relaxed.");
  } else
    say(
      "Add " +
        e.keys
          .filter((k) => !got.has(k))
          .map(nameOf)
          .join(" and "),
    );
  render();
  skip();
}
{
  let last = Number(localStorage.piece);
  if ((last >= 0 && last < 5) || last === 7) $("piece").selectedIndex = last;
}
if (localStorage.layout) $("layout").value = localStorage.layout;
$("band").oninput = $("band").onchange = updateMix;
restoreMix();
loadPiano();
loadGuitar();
loadStrings();
syncViolinTempo();
if (typeof initFlow === "function") initFlow();
loadPiece();
initBrowser();
