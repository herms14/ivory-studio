// Geek mode: live numbers from the PC (score reader, local AI model, GPU) and from this browser
// (audio engine, band brain, MIDI). Everything shown is measured, nothing is simulated.
const geek = {
  on: false,
  server: null,
  error: "",
  voices: 0,
  started: 0,
  midi: 0,
  last: null,
  times: [],
  gpu: [],
  frames: 0,
  fps: 0,
  timer: 0,
  pianoReady: 0,
};
const PC_NAMES = [
  "C",
  "C#",
  "D",
  "Eb",
  "E",
  "F",
  "F#",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];
{
  // Count every sound the browser starts and how many are still sounding.
  // AudioBufferSourceNode (piano samples, drums, guitar) has its own start, so patch both.
  for (let type of [AudioScheduledSourceNode, AudioBufferSourceNode]) {
    if (!Object.hasOwn(type.prototype, "start")) continue;
    let start = type.prototype.start;
    type.prototype.start = function (...args) {
      geek.started++;
      geek.voices++;
      this.addEventListener("ended", () => geek.voices--, { once: true });
      return start.apply(this, args);
    };
  }
}
function geekMidi(data) {
  if ((data[0] & 240) !== 144 || !data[2]) return;
  let now = performance.now();
  geek.midi++;
  geek.last = { n: data[1], vel: data[2] };
  geek.times = geek.times.filter((t) => now - t < 10000);
  geek.times.push(now);
}
function chordName(c) {
  if (!c?.pcs) return "—";
  let third = (c.pcs[1] - c.root + 12) % 12,
    fifth = (c.pcs[2] - c.root + 12) % 12;
  return (
    PC_NAMES[c.root] +
    (third === 3 ? (fifth === 6 ? "dim" : "m") : fifth === 8 ? "aug" : "")
  );
}
function toggleGeek() {
  geek.on = !geek.on;
  document.body.classList.toggle("geek", geek.on);
  $("geek").hidden = !geek.on;
  try {
    localStorage.setItem("ivory-geek", geek.on ? "1" : "");
  } catch {}
  clearInterval(geek.timer);
  if (geek.on) {
    pianoSamples?.then?.((v) => (geek.pianoReady = v.length)).catch(() => {});
    pollGeek();
    geek.timer = setInterval(pollGeek, 1500);
    requestAnimationFrame(geekFrame);
  }
}
async function pollGeek() {
  try {
    let r = await fetch("/stats", { cache: "no-store" });
    if (!r.ok) throw Error(r.status);
    geek.server = await r.json();
    geek.error = "";
    if (geek.server.gpu) {
      geek.gpu.push(geek.server.gpu.util);
      if (geek.gpu.length > 60) geek.gpu.shift();
    }
  } catch (e) {
    geek.error =
      "PC stats unavailable (" +
      (e.message || "offline") +
      "). Restart the server after updating.";
  }
}
let geekSecond = 0;
function geekFrame(t) {
  if (!geek.on) return;
  geek.frames++;
  if (t - geekSecond >= 1000) {
    geek.fps = Math.round((geek.frames * 1000) / (t - geekSecond || 1000));
    geek.frames = 0;
    geekSecond = t;
    drawGeek();
  }
  requestAnimationFrame(geekFrame);
}
const fmt = (n, d = 0) =>
  n == null || !Number.isFinite(+n) ? "—" : (+n).toFixed(d);
const bytes = (n) =>
  n > 1073741824
    ? (n / 1073741824).toFixed(1) + " GB"
    : n > 1048576
      ? (n / 1048576).toFixed(1) + " MB"
      : Math.round(n / 1024) + " KB";
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
function bar(v, max = 100, w = 14) {
  let k = Math.max(0, Math.min(w, Math.round((v / max) * w)));
  return "█".repeat(k) + "░".repeat(w - k);
}
function spark(list) {
  const s = "▁▂▃▄▅▆▇█";
  return list
    .slice(-30)
    .map((v) => s[Math.min(7, Math.floor(v / 12.5))])
    .join("");
}
function ago(at) {
  let s = Math.round(Date.now() / 1000 - at);
  return s < 60
    ? s + " s ago"
    : s < 3600
      ? Math.round(s / 60) + " min ago"
      : Math.round(s / 3600) + " h ago";
}
function drawGeek() {
  let S = geek.server,
    out = [];
  let row = (k, v) =>
      out.push("<div><b>" + esc(k) + "</b><span>" + v + "</span></div>"),
    head = (t) => out.push("<h4>" + t + "</h4>");
  head("🧠 Score reader · Audiveris OMR");
  if (S) {
    let j = S.job;
    if (j.state === "reading" || j.state === "retrying") {
      row(
        "Status",
        "<i class=live>● " +
          (j.state === "retrying"
            ? "re-reading without page " + esc(j.skipped?.join(", "))
            : "reading") +
          "</i>",
      );
      row(
        "Page",
        fmt(j.page) +
          " / " +
          fmt(j.pages) +
          " " +
          bar(j.page, j.pages || 1, 10),
      );
      row("Stage", esc(j.step || "—"));
      row("Elapsed", fmt(j.elapsed, 1) + " s · " + fmt(j.lines) + " log lines");
      out.push("<pre>" + esc((j.tail || []).join("\n")) + "</pre>");
    } else
      row(
        "Status",
        j.state === "idle"
          ? "idle"
          : j.state === "failed"
            ? "failed: " + esc(j.error || "")
            : "done in " + fmt(j.elapsed, 1) + " s",
      );
    let h = S.history[0];
    if (h)
      row(
        "Last job",
        (h.cached
          ? "cache hit" +
            (h.lookup != null ? " (" + fmt(h.lookup * 1000) + " ms)" : "")
          : esc(h.engine) + " " + fmt(h.seconds, 1) + " s") +
          " · " +
          ago(h.at),
      );
    if (h)
      row(
        "Result",
        fmt(h.steps) +
          " steps · " +
          fmt(h.notes) +
          " notes" +
          (h.pages ? " · " + fmt(h.read) + "/" + fmt(h.pages) + " pages" : ""),
      );
    row("Cache", fmt(S.cache.files) + " scores · " + bytes(S.cache.bytes));
    head("🤖 Local AI coach · Ollama");
    let L = S.llm;
    row(
      "Model",
      esc(L.model || "—") +
        " " +
        (L.ready ? "<i class=ok>ready</i>" : "<i class=bad>offline</i>"),
    );
    row(
      "In GPU memory",
      L.vram ? bytes(L.vram) : "not loaded (loads on first question)",
    );
    if (L.last?.tokens)
      row(
        "Last answer",
        fmt(L.last.tokens) +
          " tokens · <b class=hot>" +
          fmt(L.last.tok_per_s, 1) +
          " tok/s</b> · " +
          ago(L.last.at),
      );
    if (L.last?.tokens)
      row(
        "Prompt",
        fmt(L.last.prompt_tokens) +
          " tokens · load " +
          fmt(L.last.load_s, 2) +
          " s · total " +
          fmt(L.last.total_s, 2) +
          " s",
      );
    head("🎛 GPU");
    let G = S.gpu;
    if (G) {
      row("Card", esc(G.name));
      row("Load", bar(G.util) + " " + fmt(G.util) + "%");
      row("History", spark(geek.gpu));
      row(
        "VRAM",
        bar(G.used, G.total) +
          " " +
          fmt(G.used / 1024, 1) +
          "/" +
          fmt(G.total / 1024, 1) +
          " GB",
      );
      row(
        "Temp · power",
        fmt(G.temp) + " °C · " + (G.power != null ? fmt(G.power) + " W" : "—"),
      );
    } else row("GPU", "nvidia-smi not available");
    head("🖥 Server");
    row(
      "Uptime",
      Math.floor(S.uptime / 3600) +
        "h " +
        Math.floor((S.uptime % 3600) / 60) +
        "m · PID " +
        S.pid +
        " · Python " +
        esc(S.python),
    );
    row(
      "Requests",
      "read " +
        S.requests.read +
        " · coach " +
        S.requests.coach +
        " · stats " +
        S.requests.stats,
    );
  } else row("PC", esc(geek.error || "connecting…"));
  head("🎹 Audio engine · this browser");
  if (ctx) {
    row(
      "Context",
      esc(ctx.state) +
        " · " +
        fmt(ctx.sampleRate / 1000, 1) +
        " kHz · latency " +
        fmt(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000, 1) +
        " ms",
    );
    row("Clock", fmt(ctx.currentTime, 2) + " s");
  } else row("Context", "starts with Listen or Duet");
  row(
    "Voices",
    bar(geek.voices, 64) +
      " " +
      geek.voices +
      " now · " +
      geek.started +
      " total",
  );
  row(
    "Piano samples",
    geek.pianoReady ? geek.pianoReady + " Salamander layers" : "synth fallback",
  );
  row("Frame rate", geek.fps + " fps");
  head("🥁 Band brain");
  if (bandLive?.plan?.length && playing) {
    let pos = bandLive.pos,
      pad = bandLive.plan
        .filter(
          (e) => e.kind === "pad" && e.t <= pos + 0.001 && e.t + e.d > pos,
        )
        .at(-1);
    let next = bandLive.plan.find(
      (e) =>
        e.kind === "pad" && e.t > pos + 0.001 && pad && e.root !== pad.root,
    );
    let bar = bandLive.plan.bars?.filter((b) => b.t <= pos + 0.001).at(-1);
    let count = (k) => bandLive.plan.filter((e) => e.kind === k).length;
    row(
      "Bar · beat",
      (bar?.no ?? "—") + " · " + fmt(bar ? pos - bar.t + 1 : pos + 1, 1),
    );
    row(
      "Chord heard",
      "<b class=hot>" +
        chordName(pad) +
        "</b>" +
        (next ? " → " + chordName(next) : ""),
    );
    row(
      "Groove",
      esc($("groove")?.selectedOptions[0]?.text || "") +
        " · " +
        esc($("guitarPart")?.selectedOptions[0]?.text || ""),
    );
    row(
      "Arranged",
      count("drum") +
        " drum hits · " +
        count("bass") +
        " bass · " +
        count("guitar") +
        " guitar · " +
        count("pad") +
        " string",
    );
  } else row("Status", "analyses the harmony when the band plays");
  if (typeof flowStats === "function") flowStats(row, head);
  head("🎼 Score & practice");
  row("Piece", esc(sheet?.name || $("piece")?.selectedOptions[0]?.text || "—"));
  row(
    "Steps",
    seq.length +
      " · notes " +
      seq.reduce((s, e) => s + (e.notes?.length || e.keys?.length || 0), 0) +
      " · now " +
      Math.min(at + 1, seq.length),
  );
  if (sheet?.stats)
    row(
      "Read by",
      esc(sheet.stats.engine || "") +
        (sheet.stats.seconds
          ? " in " + fmt(sheet.stats.seconds, 1) + " s"
          : "") +
        (sheet.stats.skipped?.length
          ? " · skipped p" + sheet.stats.skipped.join(",")
          : ""),
    );
  row(
    "Accuracy",
    good + wrong
      ? Math.round((100 * good) / (good + wrong)) +
          "% (" +
          good +
          " ✓ " +
          wrong +
          " ✗)"
      : "—",
  );
  head("🎚 MIDI");
  row(
    "Input",
    esc(
      [...(access?.inputs?.values() || [])]
        .filter((i) => i.state === "connected")
        .map((i) => i.name)
        .join(", ") || "none",
    ),
  );
  let rate = geek.times.filter((t) => performance.now() - t < 10000).length * 6;
  row(
    "Notes",
    geek.midi +
      " received · " +
      rate +
      " notes/min" +
      (geek.last
        ? " · last " +
          esc(
            typeof names !== "undefined" && names[geek.last.n % 12]
              ? names[geek.last.n % 12] + (Math.floor(geek.last.n / 12) - 1)
              : geek.last.n,
          ) +
          " vel " +
          geek.last.vel
        : ""),
  );
  $("geekBody").innerHTML = out.join("");
}
addEventListener("DOMContentLoaded", () => {
  try {
    if (localStorage.getItem("ivory-geek")) toggleGeek();
  } catch {}
});
