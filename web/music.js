// Matches READER in studio.py; PDFs read by an older reader are read again when opened.
const READER = 5;
let requestId = 0;
// rec is the library record that receives the notes, even if another score is opened meanwhile.
async function transcribe(data, rec, fresh = false) {
  const ticket = ++requestId,
    isPDF = rec.kind === "pdf";
  stopPlay();
  if (isPDF)
    $("notice").textContent =
      "Reading the full score locally… This may take several minutes.";
  say("Reading notes, voices and rhythm…");
  try {
    let headers = { "X-Ivory": "1" };
    if (fresh) headers["X-Fresh"] = "1";
    let res = await fetch("/read", { method: "POST", headers, body: data });
    if (res.status === 503) {
      if (ticket === requestId)
        fail(
          "PDF reading needs Audiveris. See the local installation guide or import MusicXML.",
        );
      return;
    }
    if (!res.ok) throw Error();
    let result = await res.json();
    rec.seq = result.seq;
    if (result.tempo) rec.bpm = Math.round(result.tempo);
    if (result.stats) rec.stats = result.stats;
    rec.reader = result.reader;
    await saveSheet(rec);
    let skipped = result.stats?.skipped?.length
      ? " Page " +
        result.stats.skipped.join(", ") +
        " could not be read and was skipped."
      : "";
    let unread = result.stats?.unread || [];
    if (unread.length)
      skipped +=
        " Bar" +
        (unread.length > 1 ? "s " : " ") +
        unread.slice(0, 8).join(", ") +
        (unread.length > 8 ? "…" : "") +
        " could not be read and " +
        (unread.length > 1 ? "play" : "plays") +
        " as silence.";
    if (skipped) say(rec.name + " is ready." + skipped);
    if (!isPDF) {
      if (ticket === requestId) openSheet(rec);
      else say(rec.name + " is ready in your library.");
      return;
    }
    if (
      ticket !== requestId ||
      $("piece").selectedIndex !== 5 ||
      sheet?.id !== rec.id
    ) {
      say(rec.name + " is ready in your library.");
      return;
    }
    seq = applyTiming(JSON.parse(JSON.stringify(rec.seq)));
    lo = 0;
    end = seq.length;
    if (rec.bpm) {
      $("bpm").value = rec.bpm;
      syncViolinTempo();
    }
    reset();
    $("notice").textContent = followText() + skipped;
  } catch {
    if (ticket === requestId)
      fail(
        "Could not read this score. Try a clearer PDF or export MusicXML from a notation editor.",
      );
  }
}
async function recognize(fresh = false) {
  let rec = sheet;
  if (!rec) return;
  if (
    fresh &&
    rec.seq?.length &&
    !confirm(
      "Read this score again? This replaces its saved notes and can take several minutes.",
    )
  )
    return;
  if (rec.original) {
    await transposePdf(rec, 0);
    openSheet(rec);
  }
  let bytes = await storage("readonly", (s) => s.get(rec.id));
  if (bytes) await transcribe(bytes, rec, fresh);
}
async function importXml(bytes, name) {
  let id = "xml-" + (await digest(bytes)),
    rec = await getSheet(id);
  if (rec?.seq?.length) {
    openSheet(rec);
    say("Opened from your library. Notes were already read.");
    return;
  }

  transcribe(
    bytes,
    rec || { id, kind: "xml", name: title(name), seq: null, added: Date.now() },
  );
}
function xmlPick() {
  let f = document.createElement("input");
  f.type = "file";
  f.accept = ".mxl,.xml,.musicxml";
  f.onchange = async () => {
    if (f.files[0]) importXml(await f.files[0].arrayBuffer(), f.files[0].name);
  };
  f.click();
}
// Grand piano: Salamander Grand Piano (Yamaha C5, CC-BY 3.0, Alexander Holm) sampled every
// three semitones from A0 to C8; notes in between are pitch-shifted at most one semitone.
const PIANO_FILES = Array.from({ length: 30 }, (_, k) => {
  let n = 21 + 3 * k;
  return ["C", "Ds", "Fs", "A"][(n % 12) / 3] + (Math.floor(n / 12) - 1);
});
let pianoSamples = null;
function loadPiano() {
  if (
    pianoSamples ||
    typeof OfflineAudioContext === "undefined" ||
    typeof fetch === "undefined"
  )
    return;
  let decoder = new OfflineAudioContext(2, 1, 44100);
  pianoSamples = Promise.all(
    PIANO_FILES.map((f) =>
      fetch("piano/" + f + ".mp3")
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(f)))
        .then((b) => decoder.decodeAudioData(b)),
    ),
  );
  pianoSamples.then(
    (list) => (pianoSamples.ready = list),
    () => (pianoSamples = null),
  );
}
function piano(audio, dest, n, t, d, vel = 0.75) {
  if (
    typeof pianoOut !== "undefined" &&
    pianoOut.play(audio, dest, n, t, d, vel)
  )
    return true;
  let list = pianoSamples?.ready;
  if (!list) return false;
  let k = Math.max(0, Math.min(29, Math.round((n - 21) / 3))),
    src = audio.createBufferSource(),
    g = audio.createGain(),
    f = audio.createBiquadFilter();
  src.buffer = list[k];
  src.playbackRate.value = 2 ** ((n - 21 - 3 * k) / 12);
  // Softer notes are darker as well as quieter, like a real hammer.
  f.type = "lowpass";
  f.frequency.value = 900 + vel ** 2 * 9000;
  f.Q.value = 0.5;
  let level = 0.62 * vel ** 1.4,
    release = n >= 89 ? 0.45 : 0.11;
  g.gain.setValueAtTime(level, t);
  g.gain.setTargetAtTime(0, t + d, release);
  src.connect(f).connect(g).connect(dest);
  src.start(t, 0);
  src.stop(t + d + release * 7);
  return true;
}
function voice(n, t, d) {
  let a = ctx;
  if (piano(a, mix.piano, n, t, d, 0.7 + Math.random() * 0.08)) return;
  for (let [ratio, level] of [
    [1, 0.13],
    [2, 0.044],
    [3, 0.016],
    [4, 0.006],
  ]) {
    let osc = a.createOscillator(),
      g = a.createGain();
    osc.frequency.value = 440 * 2 ** ((n - 69) / 12) * ratio;
    g.gain.setValueAtTime(0.00001, t);
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.008, d * 0.2));
    g.gain.exponentialRampToValueAtTime(level * 0.28, t + d);
    g.gain.exponentialRampToValueAtTime(0.00001, t + d + 0.065);
    osc.connect(g).connect(mix.piano);
    osc.start(t);
    osc.stop(t + d + 0.07);
  }
}
// Every start gets a 5-second lead: a big on-screen countdown, with tempo clicks over the last bar.
const LEAD = 5;
function countIn(audio, unit) {
  let [num, den] = (seq.slice(lo, end).find((e) => e.meter)?.meter || "4/4")
    .split("/")
    .map(Number);
  if (
    !Number.isInteger(num) ||
    num < 1 ||
    num > 16 ||
    ![2, 4, 8, 16].includes(den)
  ) {
    num = 4;
    den = 4;
  }
  let compound = den === 8 && num % 3 === 0 && num >= 6,
    pulse = ((unit * 4) / den) * (compound ? 3 : 1),
    count = num / (compound ? 3 : 1);
  let start = audio.currentTime + 0.12 + LEAD,
    clicks = Math.max(1, Math.min(count, Math.floor(LEAD / pulse)));
  for (let i = 0; i < clicks; i++) {
    let t = start - (clicks - i) * pulse,
      o = audio.createOscillator(),
      g = audio.createGain();
    o.frequency.value = (count - clicks + i) % count ? 740 : 1100;
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.08);
  }
  return { start, pulse, count: clicks };
}
function showCount(n) {
  let el = $("countdown");
  if (!el) return;
  el.hidden = !n;
  el.classList.toggle("tap", n === "Tap");
  if (n && el.textContent !== String(n)) el.textContent = n;
}
// iPad Safari only lets audio start inside a tap. If the clock stalls, any tap or key press restarts it.
function wakeAudio() {
  if (ctx && ctx.state !== "running" && ctx.state !== "closed")
    ctx.resume?.().catch?.(() => {});
}
for (let type of ["pointerdown", "touchend", "keydown"])
  addEventListener(type, wakeAudio, { capture: true, passive: true });
// Playing always goes full screen: the sheet-only view for PDFs, otherwise the whole page.
function goFull() {
  if (!$("pdf").hidden) {
    enterFocus();
    return;
  }
  let el = document.documentElement,
    go = el?.requestFullscreen || el?.webkitRequestFullscreen;
  if (go && !(document.fullscreenElement || document.webkitFullscreenElement))
    try {
      go.call(el)?.catch?.(() => {});
    } catch {}
}
// Pause keeps the place in the music; Start always goes back to the beginning.
let paused = null,
  playClock = null;
function playButtons(state) {
  face(
    "play",
    state === "playing" ? "pause" : "play",
    state === "playing" ? "Pause" : state === "paused" ? "Resume" : "Listen",
  );
  face(
    "focusStop",
    state === "paused" ? "play" : "pause",
    state === "paused" ? "Resume" : "Pause",
  );
  document.body?.classList.toggle("paused", state === "paused");
}
function pausePlay() {
  if (!playing) return;
  if (typeof flow !== "undefined" && flow.on) {
    stopPlay();
    render();
    return;
  }
  let c = playClock,
    where = {
      beat: c ? Math.max(c.from, ctx.currentTime - c.start) / c.unit : 0,
      lo,
      end,
      seq,
      duet: !!duet,
      at,
    };
  stopPlay();
  paused = where;
  at = where.at;
  playButtons("paused");
  say(
    "Paused" +
      (seq[at]?.measure ? " at bar " + seq[at].measure : "") +
      ". Resume carries on from here; Start begins again.",
  );
  render();
}
function restartPlay() {
  if (typeof flow !== "undefined" && (flow.on || flow.again) && !duet) {
    beginFlow(flow.how);
    return;
  }
  let wasDuet = duet || paused?.duet;
  if (playing) stopPlay();
  paused = null;
  wasDuet ? playDuet() : demo();
}
function demo(split = null) {
  if (playing) {
    pausePlay();
    return;
  }
  if (!seq.length) return;
  let resume =
    paused &&
    paused.seq === seq &&
    paused.lo === lo &&
    paused.end === end &&
    paused.duet === !!split
      ? paused.beat
      : 0;
  stopPlay();
  ctx = new AudioContext();
  ctx.resume?.().catch?.(() => {});
  goFull();
  playing = true;
  got.clear();
  at = lo;
  playButtons("playing");
  document.body?.classList.add("playing");
  let audio = ctx,
    unit = ms(split ? "violinBpm" : "bpm") / 1000,
    queue = [],
    total = 0,
    idx = 0,
    shown = -1;
  for (let i = lo; i < end; i++) {
    queue.push({ i, t: total });
    total += seq[i].beats * unit;
  }
  let from = Math.min(resume * unit, total);
  let bandTick = split ? () => {} : setupBand(audio, unit);
  // Resuming shifts the clock back so the music carries on from the pause after the countdown.
  let lead = countIn(audio, unit),
    start = lead.start - from;
  if (split) {
    duet = beginDuet(split, audio, unit, { ...lead, start });
    duet.targets = duet.targets.filter((k) => k.t >= from - 0.1);
    render();
  }
  let until = 0;
  for (let q of queue) {
    let e = seq[q.i];
    until = Math.max(
      until,
      q.t +
        unit *
          (e.notes ? Math.max(0, ...e.notes.map((n) => n.length)) : e.beats),
    );
    q.until = until;
  }
  if (from > 0) {
    while (idx < queue.length && queue[idx].t < from - 0.001) {
      // Notes struck before the pause point that are still held sound again for what remains.
      let { i, t } = queue[idx++],
        e = seq[i];
      if (!split)
        for (let note of saxAudio(i, e)) {
          let left = t + note.length * unit - from;
          if (left > 0.05)
            voice(note.n, start + from, Math.min(left, total - from));
        }
    }
    shown = idx - 1;
    at = queue[Math.max(0, shown)]?.i ?? lo;
    render();
  }
  playClock = { start, unit, from };
  let clock = -1,
    moved = performance.now();
  function tick() {
    if (!playing || ctx !== audio) return;
    let now = performance.now();
    if (audio.currentTime !== clock && audio.state === "running") {
      clock = audio.currentTime;
      moved = now;
    } else if (now - moved > 1200) {
      wakeAudio();
      showCount("Tap");
      say("Tap anywhere to start the sound.");
      timer = setTimeout(tick, 60);
      return;
    }
    let time = audio.currentTime - start;
    if (time < from) {
      let n = Math.min(LEAD, Math.ceil(from - time));
      showCount(n);
      say((from ? "Resuming in " : "Starting in ") + n + "…");
    } else if (!$("countdown")?.hidden) {
      showCount(0);
      say(
        duet
          ? "Play the amber piano notes. Listen for the violin."
          : "Listen for the held notes. The next key can start while another still sounds.",
      );
    }
    if (time >= total) {
      if (!$("loop").checked) {
        if (duet) {
          reset();
          say("Duet complete.");
          return;
        }
        reset();
        say("Your turn. Follow the highlighted notes.");
        return;
      }
      start += total;
      time -= total;
      idx = 0;
      shown = -1;
      from = 0;
      playClock = { start, unit, from };
      if (duet) {
        duet.start = start;
        duet.played = duet.attempts = 0;
        for (let k of duet.targets) k.hit = false;
      }
    }
    bandTick(start, time, total);
    while (idx < queue.length && queue[idx].t < time + 0.3) {
      let { i, t } = queue[idx++],
        e = seq[i];
      if (duet) {
        for (let note of split[i].strings)
          violin(note.n, start + t, Math.min(note.length * unit, total - t));
      } else
        for (let note of saxAudio(i, e))
          voice(note.n, start + t, Math.min(note.length * unit, total - t));
    }
    let prev = shown;
    while (shown + 1 < queue.length && queue[shown + 1].t <= time) shown++;
    if (shown >= 0 && shown !== prev) {
      at = queue[shown].i;
      render();
    }
    if (saxOpen())
      highlightSax(saxStarts[lo] + Math.max(0, time / unit) * resolution);
    syncNotes(queue, shown, time, unit);
    timer = setTimeout(tick, 18);
  }
  tick();
}
function explain(e) {
  if (!e) return "";
  let fmt = (x) => +x.toFixed(3);
  let type = {
    4: "whole",
    3: "dotted half",
    2: "half",
    1.5: "dotted quarter",
    1: "quarter",
    0.75: "dotted eighth",
    0.5: "eighth",
    0.25: "sixteenth",
  };
  let notes =
    e.notes ||
    e.keys.map((n) => ({ n, length: e.beats, kind: type[e.beats] || "note" }));
  let prefix = e.measure ? "Bar " + e.measure + " · " + e.meter + "  |  " : "";
  let text =
    notes
      .map(
        (v) =>
          nameOf(v.n) +
          " " +
          v.kind +
          (v.tied ? " tied • hold" : "") +
          " (" +
          fmt(v.length) +
          "♩)",
      )
      .join("  ·  ") || "Rest";
  let gap = e.beats - Math.max(0, ...notes.map((v) => v.length));
  return prefix + text + (gap > 0.001 ? "  ·  " + fmt(gap) + "♩ silence" : "");
}
async function rhythmDemo() {
  await importXml(
    await (await fetch("./rhythm.musicxml")).arrayBuffer(),
    "Rhythm demo",
  );
}
