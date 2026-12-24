// The live player: connects your playing (MIDI, screen keys or microphone) to flow.js, drives the
// band from your clock, plays the hand you leave out, and keeps what each bar has taught us.
const flow = {
  on: false,
  how: "live",
  seq: null,
  bars: [],
  list: [],
  mem: {},
  errs: [],
  grow: null,
};
const flowKey = () =>
  entryKey().slice(6) + "|" + ($("flowPart").value || "all");
const readJson = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? d;
  } catch {
    return d;
  }
};
const writeJson = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};
const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
function initFlow() {
  let s = readJson("flow", {});
  for (let id of ["flowEar", "flowView"])
    if ([...$(id).options].some((o) => o.value === s[id])) $(id).value = s[id];
  $("heat").checked = s.heat !== false;
  for (let id of ["flowEar", "flowView"])
    $(id).addEventListener("change", saveFlowChoices);
}
function saveFlowChoices() {
  writeJson("flow", {
    flowEar: $("flowEar").value,
    flowView: $("flowView").value,
    heat: $("heat").checked,
  });
}
function mineRule(part) {
  let staves = seq.some((e) =>
      e.notes?.some((n) => /staff 2/.test(n.line || "")),
    ),
    left = (n) => (staves ? /staff 2/.test(n.line || "") : n.n < 60);
  return part === "right"
    ? (n) => !left(n)
    : part === "left"
      ? left
      : part.startsWith("part:")
        ? (n) => (n.line || "").split(" / ")[0] === part.slice(5)
        : () => true;
}
// Rebuild everything that depends on the piece or the chosen part.
function flowPiece() {
  let changed = flow.seq !== seq,
    pick = $("flowPart");
  flow.seq = seq;
  if (changed) {
    let parts = new Map();
    for (let e of seq)
      for (let n of e.notes || [])
        if (n.line) parts.set(n.line.split(" / ")[0], n.instrument || "");
    let rows = [
      ["all", "both hands"],
      ["right", "right hand · Ivory plays left"],
      ["left", "left hand · Ivory plays right"],
    ];
    if (parts.size > 1)
      for (let [p, name] of parts)
        rows.push([
          "part:" + p,
          "only " + (name || p) + " · Ivory plays the rest",
        ]);
    pick.replaceChildren(...rows.map(([v, t]) => new Option(t, v)));
    let saved = localStorage["flowpart:" + entryKey()];
    if (rows.some((r) => r[0] === saved)) pick.value = saved;
    flow.boxes = null;
    flow.again = false;
    flow.facts = "";
    $("flowHint").textContent = flow.intro ??= $("flowHint").textContent;
    let t = 0;
    flow.starts = seq.map((e) => {
      let s = t;
      t += e.beats;
      return s;
    });
    flow.starts.push(t);
    flow.bars = seq.length
      ? arrangeBand(seq, 0, seq.length, "", bandOptions()).bars
      : [];
  } else localStorage["flowpart:" + entryKey()] = pick.value;
  let mine = mineRule(pick.value);
  flow.need = flow.bars.map(() => 0);
  for (let s of Flow.steps(seq, 0, seq.length, mine)) {
    let b = barAt(s.beat);
    if (b >= 0) flow.need[b] += s.keys.length;
  }
  flow.mem = readJson("mem:" + flowKey(), {});
  $("flowTake").hidden = !readJson("take:" + flowKey(), null);
  $("flowOriginal").hidden = $("flowPdf").hidden = !originalTake();
  $("flowPdf").textContent =
    heardRec()?.kind === "pdf" ? "Save sheet music (PDF)" : "Make sheet music";
  $("readScore").hidden = !!sheet?.take;
  $("sheetPdf").hidden = !sheet?.take && !sheet?.shift;
  keyMenu();
  $("flowPanel").hidden = !seq.length;
  drawRibbon();
  if (!$("pdf").hidden) paint();
}
function flowSync() {
  if (flow.seq !== seq) flowPiece();
}
function barAt(beat) {
  let l = 0,
    r = flow.bars.length;
  while (l < r) {
    let m = (l + r) >> 1;
    if (flow.bars[m].t <= beat + 0.001) l = m + 1;
    else r = m;
  }
  return l - 1;
}
function heatColor(v) {
  return v < 0.34 ? "#e2694f" : v < 0.67 ? "#f0b754" : "#3fc79a";
}
function drawRibbon() {
  let box = $("ribbon"),
    now = Date.now(),
    known = 0,
    sum = 0,
    tried = 0;
  box.replaceChildren(
    ...flow.bars.map((b, k) => {
      let m = flow.mem[k],
        v = Flow.recall(m, now),
        el = document.createElement("button");
      if (flow.need[k]) {
        known++;
        sum += v;
        if (m) tried++;
      }
      el.textContent = b.no;
      el.disabled = !flow.need[k];
      el.title =
        "Bar " +
        b.no +
        (m
          ? " · " +
            Math.round(v * 100) +
            "% remembered · " +
            plural(m.n, "pass").replace("passs", "passes")
          : flow.need[k]
            ? " · not played yet"
            : " · rest") +
        (flow.need[k] ? " · click to train" : "");
      if (m) {
        el.style.background = heatColor(v);
        el.className = "known";
      }
      el.onclick = () => startGrow(k);
      return el;
    }),
  );
  $("ribbonNote").textContent = tried
    ? Math.round((100 * sum) / known) +
      "% of the piece · " +
      tried +
      " of " +
      known +
      " bars played"
    : "Play a passage and each bar lights up here.";
}
// Colour each bar on the printed page by how well it is remembered.
function paintMemory(pagesShown, canvases) {
  let layer = $("memory");
  layer.replaceChildren();
  if (!$("heat").checked || !flow.bars.length) return;
  if (!flow.boxes) {
    flow.boxes = [];
    seq.forEach((e, i) => {
      for (let n of e.notes || [])
        for (let [t, , page, points] of n.marks || [])
          if (!t)
            for (let [x, y, size] of points) {
              let k = barAt(flow.starts[i]),
                b = flow.boxes.find((b) => b.k === k && b.page === page);
              if (!b)
                flow.boxes.push(
                  (b = { k, page, x0: 1, y0: 1, x1: 0, y1: 0, size }),
                );
              b.x0 = Math.min(b.x0, x);
              b.x1 = Math.max(b.x1, x);
              b.y0 = Math.min(b.y0, y);
              b.y1 = Math.max(b.y1, y);
            }
    });
  }
  for (let b of flow.boxes) {
    let m = flow.mem[b.k],
      c = canvases[pagesShown.indexOf(b.page)];
    if (!m || !c || c.hidden) continue;
    let w = c.clientWidth,
      h = c.clientHeight,
      pad = w * 0.012,
      el = document.createElement("i");
    Object.assign(el.style, {
      left: c.offsetLeft + b.x0 * w - pad + "px",
      top: c.offsetTop + b.y0 * h - pad + "px",
      width: (b.x1 - b.x0) * w + pad * 2 + "px",
      height: (b.y1 - b.y0) * h + pad * 2 + "px",
      background: heatColor(Flow.recall(m, Date.now())),
    });
    layer.append(el);
  }
}
// ---- Starting and stopping ----
async function beginFlow(how = "live", grow = null) {
  if (!seq.length) {
    say("Choose a lesson or finish reading the score first.");
    return;
  }
  let take =
    how === "take"
      ? readJson("take:" + flowKey(), null)
      : how === "original" && originalTake()
        ? { notes: originalTake(), lo: 0, end: seq.length }
        : null;
  if ((how === "take" || how === "original") && !take) return;
  if (how === "original") {
    $("flowPart").value = "all";
    flowPiece();
  }
  if (!Flow.steps(seq, lo, end, mineRule($("flowPart").value)).length) {
    let text =
      "There are no notes for that hand here. Choose another part under I play.";
    say(text);
    $("flowHint").textContent = text;
    return;
  }
  let mic = how === "live" && $("flowEar").value === "mic";
  flow.key = flowKey();
  flow.keep = true;
  stopPlay();
  flow.keep = false;
  if (take) {
    lo = take.lo < seq.length ? take.lo : 0;
    end = Math.min(seq.length, take.end);
  }
  let audio = (ctx = new AudioContext({ latencyHint: "interactive" }));
  audio.resume().catch(() => {});
  Object.assign(flow, {
    on: true,
    list: [],
    others: [],
    clock: null,
    tick: null,
    origin: 0,
    curve: [],
    how,
    again: true,
    grow,
    take,
    mic: null,
    errs: [],
    notes: [],
    held: new Map(),
    pedal: false,
    facts: "",
    ghost: null,
    done: false,
    feel: 0.8,
    wrongs: 0,
    flash: new Map(),
    spoke: "",
  });
  playing = true;
  got.clear();
  document.body.classList.add("playing");
  playButtons("playing");
  for (let id of ["play", "focusStop"]) face(id, "stop", "Finish");
  if ($("flowView").value === "horizon") openSpace();
  else if (!$("pdf").hidden) enterFocus();
  let extra = "";
  if (
    how !== "original" &&
    !["strings", "drums", "bass", "guitar"].some((id) => $(id).checked)
  ) {
    for (let id of ["strings", "drums", "bass"]) $(id).checked = true;
    updateMix();
    extra =
      " I switched on drums, bass and strings; change them under Accompaniment.";
  }
  if (mic) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error();
      let stream = await openMic();
      if (ctx !== audio || !flow.on) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      let node = audio.createAnalyser();
      node.fftSize = Ears.LONG;
      audio.createMediaStreamSource(stream).connect(node);
      flow.mic = {
        stream,
        node,
        x: new Float32Array(Ears.LONG),
        ear: new Ears.Listener(audio.sampleRate),
      };
    } catch {
      if (ctx === audio) {
        stopPlay();
        render();
        say(
          "The microphone is blocked or missing. Allow it in the site settings, or listen through MIDI.",
        );
        $("flowHint").textContent = $("feedback").textContent;
      }
      return;
    }
  }
  flow.spb = ms() / 1000;
  flow.tick = setupBand(audio, flow.spb);
  flow.helper = audio.createGain();
  flow.helper.gain.value = 0.8;
  flow.helper.connect(mix.master);
  flow.self = audio.createGain();
  flow.self.gain.value = 0.95;
  flow.self.connect(audio.destination);
  arm();
  if (how !== "live") {
    let list = take
        ? take.notes.map(([t, n, v, d]) => ({ t, n, v, d }))
        : Flow.pianist(flow.list, flow.spb, Math.random, {
            barBeats: flow.barBeats,
          }),
      wait = take ? 0.8 : 1.6;
    flow.ghost = {
      list: list.map((h) => ({ ...h, t: h.t + audio.currentTime + wait })),
      sound: 0,
      feed: 0,
    };
  }
  flowSay(
    (grow
      ? growText()
      : how === "demo"
        ? "A simulated pianist will play with rubato. Listen to the band move with it."
        : how === "original"
          ? "The original performance, just as it was recorded."
          : how === "take"
            ? "Your last take, with the band following it again."
            : flow.mic
              ? "Listening. Use headphones so I hear only the piano. Time starts with your first note."
              : "Time is waiting for you. Play the first notes, here or in any bar.") +
      extra,
  );
  step(audio);
}
// Get ready for the next first note, keeping the sound already ringing.
function arm() {
  let mine = mineRule($("flowPart").value);
  flow.list = Flow.steps(seq, lo, end, mine);
  flow.others = Flow.steps(seq, lo, end, (n) => !mine(n));
  flow.oi = 0;
  flow.total = flow.list.total;
  flow.origin = flow.starts[lo];
  flow.barBeats = flow.bars[1]
    ? Math.max(
        1,
        flow.bars[Math.min(2, flow.bars.length - 1)].t -
          flow.bars[Math.min(2, flow.bars.length - 1) - 1].t,
      )
    : 4;
  flow.follower = new Flow.Follower(flow.list, {
    loop: $("loop").checked && !flow.grow && flow.how === "live",
  });
  let spb = flow.clock?.spb;
  flow.clock = new Flow.Clock(flow.grow && flow.armed && spb ? spb : flow.spb);
  flow.armed = true;
  flow.temps = flow.mic ? flow.list.map((s) => Ears.template(s.keys)) : null;
  flow.stats = {};
  flow.curve = [];
  flow.played = 0;
  at = flow.list[0]?.i ?? lo;
  bandVersion++;
  showStep();
}
function step(audio) {
  if (!flow.on || ctx !== audio) return;
  let t = audio.currentTime,
    g = flow.ghost,
    c = flow.clock;
  if (g) {
    while (g.sound < g.list.length && g.list[g.sound].t < t + 0.1) {
      let h = g.list[g.sound++];
      piano(audio, flow.self, h.n, Math.max(t, h.t), h.d, h.v / 115) ||
        fallbackTone(h);
    }
    while (g.feed < g.list.length && g.list[g.feed].t <= t) {
      let h = g.list[g.feed++];
      flowNote(h.n, h.v, true, h.t);
    }
  }
  if (flow.mic) {
    let m = flow.mic;
    m.node.getFloatTimeDomainData(m.x);
    let h = m.ear.push(m.x, t);
    if (h) {
      let fit = Ears.match(h.sound, flow.temps);
      if (fit.top > 0.45)
        handle(flow.follower.sound(fit.like, h.t, c.spb), h.t, null, 84);
    }
  }
  c = flow.clock;
  if (c.running) {
    c.advance(t);
    aim(t);
    let { u, start } = flow.aim;
    flow.tick(start, t - start, flow.total * u);
    // The hand or parts you are not playing.
    while (
      flow.oi < flow.others.length &&
      flow.others[flow.oi].beat * u + start < t + 0.12
    ) {
      let s = flow.others[flow.oi++],
        when = Math.max(t, s.beat * u + start);
      if (s.beat * u + start < t - 0.2) continue;
      for (let n of s.notes)
        piano(
          audio,
          flow.helper,
          n.n,
          when,
          Math.max(0.12, n.length * c.spb),
          0.42 + 0.4 * flow.feel,
        );
      flow.flash.set("o" + s.notes[0].n, t);
    }
    if (c.pos >= flow.total + 0.02) {
      passDone();
      if (!flow.on) return;
    }
  }
  timer = setTimeout(() => step(audio), 14);
}
function fallbackTone(h) {
  let keep = ctx;
  tone(h.n, h.d);
  return keep;
}
// Beat length right now, and when beat zero would have been, allowing for the speaker delay.
function aim(t, seek) {
  let c = flow.clock,
    u = c.spb / Math.max(c.rate, 0.02),
    lag =
      flow.how === "live"
        ? Math.min(0.15, ctx.outputLatency || ctx.baseLatency || 0)
        : 0;
  flow.aim = { u, start: t - c.pos * u - lag };
  mix.retime(u, flow.aim.start, seek);
}
function flowNote(n, vel = 84, midi = false, when) {
  if (!flow.on || !flow.clock || !flow.tick) return;
  let t = when ?? ctx.currentTime;
  if (!midi) tone(n);
  if (flow.how === "live") {
    flow.notes.push([t, n, vel, 0.5]);
    flow.held.set(n, flow.notes.at(-1));
  }
  if (flow.mic) return;
  let size = flow.follower.hit.size,
    r = flow.follower.note(n, t, flow.clock.spb);
  r.fresh = r.kind !== "chord" || flow.follower.hit.size > size;
  handle(r, t, n, vel);
}
function flowRelease(n) {
  let h = flow.held?.get(n);
  if (!h || !flow.on) return;
  h.up = true;
  if (!flow.pedal) {
    h[3] = Math.max(0.08, ctx.currentTime - h[0]);
    flow.held.delete(n);
  }
}
function flowPedal(down) {
  if (!flow.on) return;
  flow.pedal = down;
  if (!down)
    for (let [n, h] of flow.held)
      if (h.up) {
        h[3] = Math.max(0.08, ctx.currentTime - h[0]);
        flow.held.delete(n);
      }
}
function statFor(beat) {
  let k = barAt(flow.origin + beat);
  return (flow.stats[k] ??= { need: 0, got: 0, wrong: 0, pause: 0 });
}
function handle(r, t, n, vel) {
  if (!r) return;
  let c = flow.clock,
    L = flow.list,
    f = flow.follower,
    s = L[r.j];
  flow.feel += (vel / 100 - flow.feel) * 0.12;
  if (!flow.mic)
    mix.feel.gain.setTargetAtTime(
      Math.max(0.5, Math.min(1.35, 0.25 + flow.feel)),
      ctx.currentTime,
      0.12,
    );
  if (r.kind === "searching") return;
  if (r.kind === "wrong") {
    if (s) {
      statFor(s.beat).wrong++;
      flow.wrongs++;
    }
    flow.flash.set("x" + n, t);
    return;
  }
  if (n != null) {
    flow.flash.set(n, t);
    feedDisc(n, vel);
  } else
    for (let k of s.keys) {
      flow.flash.set(k, t);
      feedDisc(k, vel);
    }
  if (r.kind === "chord") {
    if (r.fresh) statFor(s.beat).got += n == null ? 0 : 1;
    showStep();
    return;
  }
  let moved = r.kind !== "step";
  if (r.kind === "lap") {
    commit();
    flow.stats = {};
  }
  if (!moved)
    for (let j = r.from + 1; j < r.j; j++)
      statFor(L[j].beat).need += L[j].keys.length;
  let b = statFor(s.beat);
  b.need += s.keys.length;
  b.got += n == null ? s.keys.length : 1;
  let q = c.strike(s.beat, t, L[r.j + 1]?.beat ?? Infinity, moved);
  flow.played++;
  if (q.error != null && !q.pause) {
    flow.errs.push(Math.abs(q.error) * 1000);
    if (flow.errs.length > 400) flow.errs.shift();
  }
  if (q.pause) {
    // Breathing at a bar line is phrasing; stopping inside a bar is a hesitation.
    let k = barAt(flow.origin + s.beat),
      line = Math.abs(flow.bars[k].t - flow.origin - s.beat) < 0.01;
    b.pause = Math.max(b.pause, line ? Math.max(0, q.late - 2) : q.late);
  }
  if (moved) {
    c.advance(ctx.currentTime);
    aim(ctx.currentTime, s.beat);
    flow.oi = flow.others.findIndex((o) => o.beat >= s.beat - 0.001);
    if (flow.oi < 0) flow.oi = flow.others.length;
    let bar = flow.bars[barAt(flow.origin + s.beat)]?.no;
    flowSay(
      r.kind === "jump"
        ? "Found you at bar " + bar + "."
        : r.kind === "lap"
          ? "Again, from the top of the loop."
          : s.beat > 4
            ? "Joining you at bar " + bar + "."
            : "",
    );
  }
  flow.curve.push([s.beat, 60 / c.spb]);
  showStep();
}
function showStep() {
  let f = flow.follower,
    L = flow.list,
    cur = L[f.cur],
    full = cur && f.hit.size >= cur.keys.length,
    next = f.cur < 0 ? L[0] : full ? L[f.cur + 1] : cur;
  if (next) at = next.i;
  got = new Set(cur && !full ? f.hit : []);
  if (space.open) return;
  render();
  $("caption").textContent = flow.clock.running
    ? "THE BAND IS WITH YOU"
    : "WAITING FOR YOUR FIRST NOTE";
  activeMarks = [];
  for (let n of seq[at]?.notes || [])
    for (let [t, , page, points] of n.marks || [])
      if (!t) activeMarks.push({ page, points });
  followNow();
}
function flowSay(s) {
  flow.spoke = s;
  $("hudSay").textContent = s;
  if (s) {
    say(s);
    $("focusCue").textContent = s;
  }
}
// Teach the memory from the bars that were played all the way through.
function commit() {
  if (flow.how !== "live") return true;
  let now = Date.now(),
    good = true,
    any = false;
  for (let k in flow.stats) {
    let b = flow.stats[k];
    if (!flow.need[k] || b.need < flow.need[k]) continue;
    let ok = Flow.clean(b);
    any = true;
    good &&= ok;
    flow.mem[k] = Flow.learn(flow.mem[k], ok, now);
  }
  if (any) writeJson("mem:" + flow.key, flow.mem);
  return any && good;
}
function passDone() {
  if (flow.grow) {
    growNext(commit());
    return;
  }
  if (flow.follower.loop) {
    flow.clock.running = false;
    return;
  }
  if (!flow.done) {
    flow.done = true;
    flow.doneAt = performance.now();
  }
  if (performance.now() - flow.doneAt > 1600) {
    flow.keep = space.open;
    stopPlay();
    flow.keep = false;
    render();
  }
}
// Called by stopPlay: every way of stopping saves what was learned.
function endFlow() {
  if (!flow.on) {
    if (!flow.keep) closeSpace();
    return;
  }
  flow.on = false;
  flow.mic?.stream.getTracks().forEach((t) => t.stop());
  flow.mic = null;
  let wasLive = flow.how === "live";
  if (wasLive && flow.stats) {
    flow.facts = facts();
    commit();
    if (flow.notes.length >= 8) {
      let t0 = flow.notes[0][0],
        now = ctx?.currentTime ?? 0;
      for (let h of flow.held.values())
        h[3] = Math.max(0.1, Math.min(4, now - h[0]));
      writeJson("take:" + flow.key, {
        at: Date.now(),
        lo,
        end,
        notes: flow.notes.map(([t, n, v, d]) => [
          +(t - t0).toFixed(3),
          n,
          v,
          +d.toFixed(2),
        ]),
      });
    }
  }
  let text = wasLive
    ? debrief()
    : flow.how === "demo" && flow.errs.length
      ? "The band landed a median " +
        Math.round(median(flow.errs)) +
        " ms from the simulated pianist, whose tempo ran " +
        tempoRange() +
        " BPM. Now you: press Play along."
      : "";
  flow.tick = null;
  flow.armed = false;
  flow.grow = null;
  if (!flow.keep) closeSpace();
  if (text) {
    flowSay(text);
    $("flowHint").textContent = text;
  }
  flow.mem = readJson("mem:" + flow.key, {});
  $("flowTake").hidden = !readJson("take:" + flowKey(), null);
  drawRibbon();
}
function leaveFlow() {
  stopPlay();
  closeSpace();
  render();
}
const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
function tempoRange() {
  let v = flow.curve.slice(3).map((c) => c[1]);
  return v.length
    ? Math.round(Math.min(...v)) + "–" + Math.round(Math.max(...v))
    : "—";
}
function trouble() {
  return Object.entries(flow.stats || {})
    .filter(([, b]) => b.need && !Flow.clean(b))
    .map(([k, b]) => ({
      no: flow.bars[k]?.no,
      ...b,
      cost: b.wrong * 2 + b.pause * 2 + (b.need - b.got),
    }))
    .sort((a, b) => b.cost - a.cost);
}
function debrief() {
  let all = Object.values(flow.stats || {}),
    need = all.reduce((s, b) => s + b.need, 0),
    hit = all.reduce((s, b) => s + b.got, 0);
  if (flow.played < 4 || !need) return "";
  let bad = trouble(),
    w = bad[0],
    why =
      w &&
      [
        w.wrong && plural(w.wrong, "wrong note"),
        w.need > w.got && plural(w.need - w.got, "missed note"),
        w.pause > 0.35 && "a " + w.pause.toFixed(1) + " s hesitation",
      ]
        .filter(Boolean)
        .join(", ");
  return (
    "You played " +
    Math.round(100 * Math.min(1, hit / need)) +
    "% of the written notes, moving between " +
    tempoRange() +
    " BPM. " +
    (w
      ? "Bar " + w.no + " needs you most: " + why + "."
      : "Every bar was clean.")
  );
}
function facts() {
  let text = debrief();
  if (!text) return "";
  return (
    "Measured from the last performance: " +
    text +
    " Trouble bars: " +
    (trouble()
      .slice(0, 4)
      .map(
        (b) =>
          b.no +
          " (" +
          b.wrong +
          " wrong, " +
          Math.max(0, b.need - b.got) +
          " missed, " +
          b.pause.toFixed(1) +
          " s pause)",
      )
      .join("; ") || "none") +
    ".\n"
  );
}
function takeFacts() {
  return flow.facts || "";
}
// ---- Training that grows outward from the weakest bar ----
function growWeakest() {
  let now = Date.now(),
    list = flow.bars
      .map((b, k) => ({ k, m: flow.mem[k], v: Flow.recall(flow.mem[k], now) }))
      .filter((b) => flow.need[b.k]);
  if (!list.length) return;
  let weak =
    list.filter((b) => b.m && b.v < 0.6).sort((a, b) => a.v - b.v)[0] ||
    list.find((b) => !b.m) ||
    list.sort((a, b) => a.v - b.v)[0];
  startGrow(weak.k);
}
function setBars(a, b) {
  let from = flow.bars[a].t,
    to = flow.bars[b + 1]?.t ?? Infinity;
  lo = flow.starts.findIndex((t) => t >= from - 0.001);
  end = flow.starts.findIndex((t, i) => i >= seq.length || t >= to - 0.001);
  if (end <= lo) end = lo + 1;
}
function startGrow(k) {
  setBars(k, k);
  beginFlow("live", { a: k, b: k, core: k, clean: 0, miss: 0 });
}
function growText(lead = "") {
  let g = flow.grow,
    a = flow.bars[g.a].no,
    b = flow.bars[g.b].no;
  return (
    lead +
    (g.a === g.b ? "Bar " + a : "Bars " + a + "–" + b) +
    ". Play it at your own tempo."
  );
}
function growNext(good) {
  let g = flow.grow,
    lead;
  if (good) {
    g.miss = 0;
    g.clean++;
    lead = "Clean. Once more: ";
    if (g.clean >= 2) {
      if (g.a === 0 && g.b === flow.bars.length - 1) {
        stopPlay();
        render();
        return;
      }
      g.a = Math.max(0, g.a - 1);
      g.b = Math.min(flow.bars.length - 1, g.b + 1);
      g.clean = 0;
      lead = "Clean twice, so it grows: ";
    }
  } else {
    g.clean = 0;
    g.miss++;
    lead = "Not yet. Again: ";
    if (g.miss >= 2 && g.b > g.a) {
      g.a = g.b = g.core;
      g.miss = 0;
      lead = "Back to the heart of it: ";
    }
  }
  setBars(g.a, g.b);
  arm();
  drawRibbon();
  flowSay(growText(lead));
}
function flowStats(row, head) {
  if (!flow.on && !flow.errs.length) return;
  head("🕳 Flow · the band follows you");
  row(
    "Player at",
    flow.on && flow.follower?.cur >= 0
      ? "bar " +
          flow.bars[barAt(flow.origin + flow.list[flow.follower.cur].beat)]
            ?.no +
          " · " +
          Math.round(flow.follower.confidence * 100) +
          "% sure"
      : "—",
  );
  row(
    "Tempo",
    flow.clock
      ? Math.round(60 / flow.clock.spb) +
          " BPM · time at " +
          Math.round(flow.clock.running ? flow.clock.rate * 100 : 0) +
          "%"
      : "—",
  );
  if (flow.errs.length)
    row(
      "Band error",
      "median " +
        Math.round(median(flow.errs)) +
        " ms over " +
        flow.errs.length +
        " notes",
    );
}
// ---- Event horizon: the future falls out of the hole and lands on the keys ----
const space = { open: false, dust: [], sparks: [], angle: 0, heat: 0, last: 0 };
function openSpace() {
  $("horizon").hidden = false;
  space.open = true;
  document.body.classList.add("inspace");
  $("hudPiece").textContent = $("piece").selectedOptions[0]?.text || "";
  $("hudSheet").hidden = $("pdf").hidden;
  let el = document.documentElement;
  if (!document.fullscreenElement)
    try {
      el.requestFullscreen?.()?.catch(() => {});
    } catch {}
  if (!space.dust.length)
    for (let i = 0; i < 3000; i++) {
      let r = 1.45 + 2.9 * Math.random() ** 1.5;
      space.dust.push({
        r,
        a: Math.random() * 6.283,
        w: r ** -1.5,
        z: (Math.random() - 0.5) * 0.09 * r,
        b: 0.35 + Math.random() * 0.65,
      });
    }
  if (!wakeLock)
    navigator.wakeLock
      ?.request("screen")
      .then((w) => {
        if (space.open) wakeLock = w;
        else w.release();
      })
      .catch(() => {});
  space.last = 0;
  requestAnimationFrame(drawSpace);
}
function closeSpace() {
  if (!space.open) return;
  space.open = false;
  $("horizon").hidden = true;
  document.body.classList.remove("inspace");
  if (!inFocus()) {
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
  }
  if (document.fullscreenElement && !inFocus())
    document.exitFullscreen?.().catch(() => {});
}
function flowToSheet() {
  $("flowView").value = "sheet";
  saveFlowChoices();
  let on = flow.on;
  space.open = false;
  $("horizon").hidden = true;
  document.body.classList.remove("inspace");
  enterFocus();
  if (on) showStep();
}
const isBlack = (n) => [1, 3, 6, 8, 10].includes(n % 12);
function feedDisc(n, vel) {
  space.heat = Math.min(1.6, space.heat + vel / 420);
  if (space.open)
    for (let i = 0; i < 7; i++)
      space.sparks.push({
        n,
        t: 0,
        s: (Math.random() - 0.5) * 60,
        v: 0.7 + Math.random() * 0.6,
        w: vel / 100,
      });
  if (space.sparks.length > 260) space.sparks.splice(0, 60);
}
function keyboardFor(W) {
  let ks = flow.list
      .flatMap((s) => s.keys)
      .concat((flow.others || []).flatMap((s) => s.keys)),
    a = Math.min(60, ...ks),
    b = Math.max(72, ...ks);
  while (b - a < 36) {
    a = Math.max(21, a - 1);
    b = Math.min(108, b + 1);
  }
  while (isBlack(a) || (a > 21 && a % 12 !== 0 && a % 12 !== 5)) a--;
  while (isBlack(b) || (b < 108 && b % 12 !== 11 && b % 12 !== 4)) b++;
  let whites = 0;
  for (let n = a; n <= b; n++) if (!isBlack(n)) whites++;
  let w = W / whites,
    x = 0,
    keys = new Map();
  for (let n = a; n <= b; n++)
    if (isBlack(n)) keys.set(n, { x: x * w, w: w * 0.58, black: true });
    else {
      keys.set(n, { x: (x + 0.5) * w, w, black: false });
      x++;
    }
  return keys;
}
function drawSpace(now) {
  if (!space.open) return;
  let cv = $("space"),
    dpr = Math.min(2, devicePixelRatio || 1),
    W = innerWidth,
    H = innerHeight,
    g = cv.getContext("2d");
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  let dt = space.last ? Math.min(0.05, (now - space.last) / 1000) : 0;
  space.last = now;
  let calm = matchMedia("(prefers-reduced-motion: reduce)").matches,
    c = flow.clock,
    t = ctx?.currentTime ?? 0,
    live = flow.on && c?.running;
  if (flow.keysFor !== flow.list || space.W !== W) {
    space.keys = keyboardFor(W);
    flow.keysFor = flow.list;
    space.W = W;
  }
  // The disc turns with your tempo: when you stop, it stops.
  let rate = live ? c.rate : 0;
  space.speed =
    (space.speed || 0) +
    (rate * (live ? 0.5 / c.spb : 0) - (space.speed || 0)) *
      Math.min(1, dt * 5);
  space.angle += dt * space.speed * (calm ? 0.25 : 1);
  space.heat *= Math.exp(-dt * 1.1);
  let kh = Math.max(74, H * 0.135),
    ky = H - kh,
    R = Math.min(W * 0.075, H * 0.088),
    cx = W / 2,
    cy = H * 0.29,
    pos = c?.pos || 0;
  g.globalCompositeOperation = "source-over";
  g.fillStyle = "#040706";
  g.fillRect(0, 0, W, H);
  let glow = g.createRadialGradient(cx, cy, R, cx, cy, R * 7);
  glow.addColorStop(0, "rgba(255,190,110," + (0.13 + space.heat * 0.12) + ")");
  glow.addColorStop(1, "rgba(255,190,110,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, ky);
  // Light from behind the hole is bent over and under it (thin-lens equation), and the side
  // turning toward you is brighter.
  let front = [];
  g.globalCompositeOperation = "lighter";
  let grain = Math.max(1, R / 48),
    dot = (x, y, s, b) => {
      s *= grain;
      let k = Math.min(1, b);
      g.fillStyle =
        "rgba(255," +
        Math.round(140 + 95 * k) +
        "," +
        Math.round(70 + 130 * k * k) +
        "," +
        (0.16 + 0.62 * k) +
        ")";
      g.fillRect(x - s / 2, y - s / 2, s, s);
    };
  for (let i = 0; i < space.dust.length; i += calm ? 4 : 1) {
    let d = space.dust[i],
      a = d.a + space.angle * d.w * 3.2,
      x = Math.cos(a) * d.r,
      back = Math.sin(a),
      y = back * d.r * 0.17 + d.z * 0.25;
    let b =
      d.b *
      (0.32 + 0.5 * space.heat + 0.22 * Math.min(1, space.speed)) *
      (1 - 0.62 * Math.cos(a)) *
      (2.3 / d.r);
    if (back < 0) {
      let beta = Math.hypot(x, y) || 0.01,
        E = 1.18 * Math.sqrt(-back),
        out = (beta + Math.sqrt(beta * beta + 4 * E * E)) / 2,
        inn = (Math.sqrt(beta * beta + 4 * E * E) - beta) / 2;
      dot(
        cx + (x / beta) * out * R,
        cy - (Math.abs(y) / beta) * out * R,
        1.7,
        b,
      );
      if (inn > 1.02)
        dot(
          cx - (x / beta) * inn * R,
          cy + (Math.abs(y) / beta) * inn * R,
          1.2,
          b * 0.4,
        );
    } else front.push([cx + x * R, cy + y * R, 1.8, b]);
  }
  g.globalCompositeOperation = "source-over";
  g.fillStyle = "#000";
  g.beginPath();
  g.arc(cx, cy, R, 0, 7);
  g.fill();
  g.strokeStyle =
    "rgba(255,226,180," + Math.min(0.95, 0.4 + space.heat * 0.5) + ")";
  g.lineWidth = 1.6;
  g.beginPath();
  g.arc(cx, cy, R * 1.03, 0, 7);
  g.stroke();
  // Notes. Distance is compressed toward the hole, so the next beat is large and the far future is dense.
  let SPAN = 9,
    depth = (d) => {
      d = Math.max(0, d);
      return ((d / (d + 3)) * (SPAN + 3)) / SPAN;
    };
  let place = (k, d) => {
    let s = Math.min(1, depth(d)),
      e = s ** 1.35,
      x = k.x + (cx - k.x) * e,
      y = ky + (cy - ky) * s,
      q = calm ? 0 : 1.1 * s ** 9,
      co = Math.cos(q),
      si = Math.sin(q);
    return [
      cx + (x - cx) * co - (y - cy) * si,
      cy + (x - cx) * si + (y - cy) * co,
      1 - s,
    ];
  };
  let draw = (list, color, mine) => {
    for (let j = list.length - 1; j >= 0; j--) {
      let s = list[j],
        d = s.beat - pos;
      if (d > SPAN) continue;
      if (d < -8) break;
      for (let v of s.notes) {
        let k = space.keys.get(v.n),
          tail = d + v.length * 0.94;
        if (!k || tail <= 0) continue;
        let from = Math.max(0, d),
          to = Math.min(SPAN, tail),
          n = Math.max(2, Math.ceil((to - from) * 4)),
          L = [],
          Rr = [];
        for (let i = 0; i <= n; i++) {
          let [x, y, z] = place(k, from + ((to - from) * i) / n),
            w = Math.max(0.8, k.w * 0.4 * z);
          L.push([x - w, y]);
          Rr.unshift([x + w, y]);
        }
        let late = mine && d < 0 && j > flow.follower.cur;
        g.globalAlpha =
          (mine ? (k.black ? 0.78 : 0.95) : 0.38) *
          Math.min(1, (SPAN - from) / 2.5);
        g.fillStyle = late ? "#fff3d6" : v.left ? "#5fe0b8" : color;
        g.beginPath();
        [...L, ...Rr].forEach(([x, y], i) =>
          i ? g.lineTo(x, y) : g.moveTo(x, y),
        );
        g.closePath();
        g.fill();
      }
    }
    g.globalAlpha = 1;
  };
  if (flow.colored !== flow.list) {
    let left = mineRule("left");
    for (let l of [flow.list, flow.others])
      for (let s of l) s.notes = s.notes.map((v) => ({ ...v, left: left(v) }));
    flow.colored = flow.list;
  }
  // Bar lines sweep toward you.
  g.strokeStyle = "rgba(200,225,215,.2)";
  g.lineWidth = 1;
  let ks = [...space.keys.values()];
  for (let b of flow.bars) {
    let d = b.t - flow.origin - pos;
    if (d < 0 || d > SPAN) continue;
    let [x0, y] = place(ks[0], d),
      [x1, y1] = place(ks.at(-1), d);
    g.globalAlpha = (1 - depth(d)) ** 0.6;
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(x1, y1);
    g.stroke();
  }
  g.globalAlpha = 1;
  draw(flow.others || [], "#ffcd80", false);
  draw(flow.list, "#ffcd80", true);
  g.globalCompositeOperation = "lighter";
  for (let [x, y, s, b] of front) dot(x, y, s, b);
  // Every note you play feeds the disc.
  space.sparks = space.sparks.filter((p) => {
    p.t += dt * p.v;
    if (p.t >= 1) return false;
    let k = space.keys.get(p.n);
    if (!k) return false;
    let e = p.t * p.t,
      x = k.x + (cx - k.x) * e + p.s * Math.sin(p.t * 3.14),
      y = ky + (cy - ky) * e;
    g.fillStyle = "rgba(255,225,170," + (1 - p.t) * p.w + ")";
    g.fillRect(x - 1.3, y - 1.3, 2.6, 2.6);
    return true;
  });
  g.globalCompositeOperation = "source-over";
  drawKeys(g, ky, kh, t, W);
  drawPulse(g, W, H);
  let k = barAt(flow.origin + pos),
    bar = flow.bars[Math.max(0, k)];
  $("hudBar").textContent = bar
    ? "Bar " + bar.no + " of " + flow.bars.at(-1).no
    : "";
  $("hudBpm").textContent = c ? Math.round(60 / c.spb) : "";
  $("hudTempo").classList.toggle("still", !live || c.rate < 0.5);
  $("hudTempo").lastElementChild.textContent = !live
    ? "BPM to start"
    : c.rate < 0.5
      ? "time is waiting"
      : "BPM, your tempo";
  requestAnimationFrame(drawSpace);
}
function drawKeys(g, ky, kh, t, W) {
  let next = new Set(
    (seq[at]?.notes || seq[at]?.keys.map((n) => ({ n })) || [])
      .filter(mineRule($("flowPart").value))
      .map((v) => v.n)
      .filter((n) => !got.has(n)),
  );
  let fade = (key, len) => {
    let s = flow.flash?.get(key);
    return s == null ? 0 : Math.max(0, 1 - (t - s) / len);
  };
  for (let pass of [false, true])
    for (let [n, k] of space.keys) {
      if (k.black !== pass) continue;
      let w = k.w - (pass ? 0 : 1.5),
        h = pass ? kh * 0.6 : kh,
        x = k.x - w / 2,
        hit = fade(n, 0.5),
        bad = fade("x" + n, 0.6),
        want = flow.on && next.has(n);
      g.fillStyle = bad
        ? "#e2694f"
        : hit > 0.05
          ? "#70daa9"
          : want
            ? "#ffc771"
            : pass
              ? "#14211e"
              : "#ebe7db";
      g.fillRect(x, ky, w, h);
      if (pass && !hit && !want && !bad) {
        g.strokeStyle = "#33473f";
        g.lineWidth = 1;
        g.strokeRect(x + 0.5, ky, w - 1, h);
      }
      if (!pass && n % 12 === 0 && w > 17) {
        g.fillStyle = "#40564f";
        g.font = "600 11px Segoe UI,sans-serif";
        g.textAlign = "center";
        g.fillText(nameOf(n), k.x, ky + kh - 9);
      }
    }
  g.fillStyle = "#ffcd80";
  g.fillRect(0, ky - 2, W, 2);
}
// The shape of your rubato: tempo across the performance.
function drawPulse(g, W, H) {
  let v = flow.curve || [];
  if (v.length < 3) return;
  let x0 = W - Math.min(330, W * 0.34) - 24,
    w = W - 24 - x0,
    y0 = 104,
    h = 46,
    bpm = v.map((p) => p[1]),
    lo = Math.min(...bpm) - 3,
    hi = Math.max(...bpm) + 3,
    show = v.slice(-160),
    a = show[0][0],
    b = Math.max(a + 8, show.at(-1)[0]);
  if (W < 640) return;
  g.strokeStyle = "#5fe0b8";
  g.lineWidth = 2;
  g.lineJoin = "round";
  g.beginPath();
  show.forEach(([beat, s], i) => {
    let x = x0 + (w * (beat - a)) / (b - a),
      y = y0 + h * (1 - (s - lo) / (hi - lo));
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
}
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && space.open) leaveFlow();
});
