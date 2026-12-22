let requestId = 0;
async function transcribe(data, isPDF) {
  const ticket = ++requestId;
  stopPlay();
  if (isPDF)
    $("notice").textContent =
      "Reading the full score locally… This may take several minutes.";
  say("Reading notes, voices and rhythm…");
  try {
    let res = await fetch("/read", {
      method: "POST",
      headers: {
        "X-Ivory": "1",
        "Content-Type": isPDF ? "application/pdf" : "application/octet-stream",
      },
      body: data,
    });
    if (res.status === 503) {
      if (ticket === requestId)
        fail(
          "PDF reading needs Audiveris. See the local installation guide or import MusicXML.",
        );
      return;
    }
    if (!res.ok) throw Error();
    let result = await res.json();
    if (ticket !== requestId) return;
    if (!isPDF) {
      $("piece").options[6].hidden = false;
      $("piece").selectedIndex = 6;
      $("pdf").hidden = true;
      img = null;
    } else if ($("piece").selectedIndex !== 5) return;
    seq = result.seq;
    persist();
    seq = applyTiming(seq);
    lo = 0;
    end = seq.length;
    if (result.tempo) {
      $("bpm").value = Math.round(result.tempo);
      syncViolinTempo();
    }
    reset();
    if (isPDF) $("notice").textContent = followText();
  } catch {
    if (ticket === requestId)
      fail(
        "Could not read this score. Try a clearer PDF or export MusicXML from a notation editor.",
      );
  }
}
async function recognize() {
  let bytes = await storage("readonly", (s) => s.get("current"));
  if (bytes) await transcribe(bytes, true);
}
function xmlPick() {
  let f = document.createElement("input");
  f.type = "file";
  f.accept = ".mxl,.xml,.musicxml";
  f.onchange = async () => {
    if (f.files[0]) transcribe(await f.files[0].arrayBuffer(), false);
  };
  f.click();
}
function voice(n, t, d) {
  let a = ctx;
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
function demo(split = null) {
  if (playing) {
    stopPlay();
    say("Your turn.");
    render();
    skip();
    return;
  }
  if (!seq.length) return;
  stopPlay();
  ctx = new AudioContext();
  ctx.resume();
  playing = true;
  got.clear();
  at = lo;
  $("play").textContent = "■ Stop";
  say(
    "Listen for the held notes. The next key can start while another still sounds.",
  );
  let audio = ctx,
    unit = ms(split ? "violinBpm" : "bpm") / 1000,
    start = audio.currentTime + 0.06,
    queue = [],
    total = 0,
    idx = 0,
    shown = -1;
  for (let i = lo; i < end; i++) {
    queue.push({ i, t: total });
    total += seq[i].beats * unit;
  }
  let bandTick = split ? () => {} : setupBand(audio, unit);
  if (split) {
    duet = beginDuet(split, audio, unit);
    start = duet.start;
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
  function tick() {
    if (!playing || ctx !== audio) return;
    let time = audio.currentTime - start;
    if (duet && time < 0)
      say("Count in · " + Math.min(duet.count, Math.ceil(-time / duet.pulse)));
    if (duet && time >= 0 && shown < 0)
      say("Play the piano notes in gold. Listen for the violin.");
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
  await transcribe(
    await (await fetch("./rhythm.musicxml")).arrayBuffer(),
    false,
  );
}
