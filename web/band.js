// All arrangement positions are in quarter-note units until the audio scheduler runs.
// Reserve the tune, including octave equivalents, for the soloist.
function harmony(sounding, t, finish, prior, fifths) {
  const lead = sounding.filter((v) => v.lead);
  const backing = sounding.filter((v) => !v.lead);
  const reserved = new Set(lead.map((v) => v.n % 12));
  const ceiling = Math.min(57, ...lead.map((v) => v.n - 5));
  if (ceiling < 34) return null;
  const weight = Array(12).fill(0);
  let bass = 128;
  for (let v of backing.length ? backing : sounding) {
    let span = Math.min(finish, v.end) - Math.max(t, v.start);
    if (span <= 0) continue;
    let strong = v.start <= t + 0.04;
    weight[v.n % 12] += span * (strong ? 1.65 : 1) * (v.n < 56 ? 1.35 : 1);
    if (strong) bass = Math.min(bass, v.n);
  }
  if (!weight.some(Boolean)) return null;
  let scale = [0, 2, 4, 5, 7, 9, 11].map((n) => (n + 7 * fifths + 120) % 12);
  let best = null,
    high = -Infinity;
  for (let root = 0; root < 12; root++)
    for (let [third, fifth, suffix] of [
      [4, 7, ""],
      [3, 7, "m"],
      [3, 6, "dim"],
      [5, 7, "sus4"],
    ]) {
      let pcs = [root, (root + third) % 12, (root + fifth) % 12];
      let score = pcs.reduce(
        (s, p) => s + weight[p] + (scale.includes(p) ? 0.26 : -0.25),
        0,
      );
      if (root === bass % 12 && bass < 60) score += 0.85;
      if (prior?.root === root) score += backing.length ? 0.35 : 1.5;
      if (!backing.length && root === scale[0]) score += 0.6;
      if (suffix === "dim" || suffix === "sus4") score -= 0.5;
      score += weight[root] * 0.12;
      if (score > high) {
        high = score;
        best = { root, pcs, label: names[root] + suffix };
      }
    }
  // Keep common tones stationary, with a quiet low register and open spacing.
  let allowed = best.pcs.filter((p) => !reserved.has(p));
  if (allowed.length < 2) {
    // Add a diatonic seventh, ninth or sixth only when it fits the chord.
    for (let distance of [10, 11, 2, 9, 5]) {
      let p = (best.root + distance) % 12;
      if (
        scale.includes(p) &&
        !reserved.has(p) &&
        !allowed.includes(p) &&
        best.pcs.every((q) => ![1, 11].includes((p - q + 12) % 12))
      )
        allowed.push(p);
      if (allowed.length >= 2) break;
    }
  }
  let possible = [];
  for (let n = 31; n <= ceiling; n++)
    if (allowed.includes(n % 12)) possible.push(n);
  let bestCost = Infinity;
  function place(keys) {
    if (keys.length >= 2) {
      let cost = keys.length === 3 ? 0 : 4;
      cost += Math.abs(keys[0] - 40) * 0.28 + Math.abs(keys.at(-1) - 52) * 0.3;
      if (keys[0] % 12 === best.root) cost -= 1;
      if (prior)
        for (let n of keys)
          cost += Math.min(...prior.keys.map((k) => Math.abs(n - k))) * 0.55;
      if (cost < bestCost) {
        bestCost = cost;
        best.keys = keys;
      }
    }
    if (keys.length === 3) return;
    for (let n of possible) {
      if (
        keys.length &&
        (n - keys.at(-1) < (keys.at(-1) < 43 ? 5 : 3) || n - keys[0] > 21)
      )
        continue;
      if (!keys.some((k) => k % 12 === n % 12)) place([...keys, n]);
    }
  }
  place([]);
  // Leave space rather than doubling the lead or playing a solo string line.
  return best.keys ? best : null;
}
function sustainStrings(plan) {
  let result = [],
    held = new Map();
  for (let e of plan) {
    if (e.kind !== "pad") {
      result.push(e);
      continue;
    }
    for (let n of e.keys) {
      let prev = held.get(n);
      if (prev && Math.abs(prev.t + prev.d - e.t) < 0.00001) {
        prev.d += e.d;
        continue;
      }
      let segment = { ...e, keys: [n] };
      result.push(segment);
      held.set(n, segment);
    }
  }
  return result;
}
function arrangeBand(events, first, last, melodyLine = "") {
  let starts = [],
    t = 0,
    anchors = new Map(),
    notes = [],
    plan = [];
  for (let [i, e] of events.entries()) {
    starts.push(t);
    if (Number.isFinite(e.offset) && e.offset >= 0)
      anchors.set(
        Math.max(0, Math.round((t - e.offset) * 10000) / 10000),
        e.meter || "4/4",
      );
    let group = candidates(e);
    let top = Math.max(...group.map((v) => v.n));
    let selected = Math.max(
      ...group
        .filter((v) => melodyLine && v.line === melodyLine)
        .map((v) => v.n),
    );
    for (let v of group)
      notes.push({
        start: t,
        end: t + v.length,
        n: v.n,
        lead: v.n === selected || (!melodyLine && v.n === top),
      });
    t += e.beats;
  }
  starts.push(t);
  if (!anchors.has(0))
    anchors.set(0, events.find((e) => e.meter)?.meter || "4/4");
  let a = starts[first],
    b = starts[last],
    cuts = [...anchors.keys()].filter((x) => x < t).sort((x, y) => x - y);
  cuts.push(t);
  let prior = null,
    j = 0,
    active = [],
    ev = 0;
  for (let k = 0; k < cuts.length - 1; k++) {
    let [num, den] = anchors.get(cuts[k]).split("/").map(Number);
    if (!(num > 0 && num <= 32 && [2, 4, 8, 16].includes(den))) {
      num = 4;
      den = 4;
    }
    let compound = den === 8 && num >= 6 && num % 3 === 0;
    let pulse = ((compound ? 3 : 1) * 4) / den,
      bar = (4 * num) / den,
      sub = compound ? 3 : 2;
    for (let x = cuts[k]; x < cuts[k + 1] - 0.0001; x += bar) {
      let edge = Math.min(x + bar, cuts[k + 1]);
      if (edge <= a + 0.00001 || x >= b - 0.00001) continue;
      for (let m = 0; x + (m * pulse) / sub < edge - 0.0001; m++) {
        let pos = x + (m * pulse) / sub,
          beat = Math.floor(m / sub),
          down = m % sub === 0;
        if (pos < a - 0.00001 || pos >= b - 0.00001) continue;
        let back = down && (num === 3 ? beat > 0 : beat % 2 === 1);
        plan.push({
          t: Math.max(0, pos - a),
          kind: "drum",
          hat: down ? 0.85 : 0.48,
          kick: down && !back,
          snare: back,
          accent: m === 0,
        });
      }
      let stride = bar;
      for (let y = x; y < edge - 0.0001; y += stride) {
        let stop = Math.min(edge, y + stride);
        if (stop <= a + 0.00001 || y >= b - 0.00001) continue;
        while (j < notes.length && notes[j].start < stop - 0.00001)
          active.push(notes[j++]);
        active = active.filter((n) => n.end > y + 0.00001);
        while (ev + 1 < events.length && starts[ev + 1] <= y + 0.001) ev++;
        let chord = harmony(active, y, stop, prior, events[ev].fifths ?? 0);
        if (!chord) continue;
        prior = chord;
        let from = Math.max(a, y, Math.min(...active.map((n) => n.start))),
          to = Math.min(stop, b);
        if (to > from + 0.001)
          plan.push({ kind: "pad", t: from - a, d: to - from, ...chord });
      }
    }
  }
  return plan.sort((x, y) => x.t - y.t);
}
let mix = null;
function updateMix() {
  for (let id of ["piano", "strings", "drums"]) {
    let level = Number($(id + "Vol").value) / 100;
    $(id + "Vol").title = Math.round(level * 100) + "%";
    if (mix && mix.audio === ctx)
      mix[id].gain.setTargetAtTime(
        $(id).checked ? level : 0,
        ctx.currentTime,
        0.014,
      );
  }
  $("bandStatus").textContent = ["piano", "strings", "drums"].some(
    (id) => $(id).checked && +$(id + "Vol").value,
  )
    ? ""
    : "All tracks muted";
}
function setupBand(audio, unit) {
  let master = audio.createDynamicsCompressor();
  master.threshold.value = -10;
  master.ratio.value = 5;
  master.connect(audio.destination);
  mix = { audio };
  for (let id of ["piano", "strings", "drums"]) {
    let bus = audio.createGain();
    bus.gain.value = 0;
    bus.connect(master);
    mix[id] = bus;
  }
  updateMix();
  let noise = audio.createBuffer(
      1,
      Math.ceil(audio.sampleRate * 0.22),
      audio.sampleRate,
    ),
    samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  function drum(e, t, remaining) {
    function burst(freq, gain, length) {
      let n = audio.createBufferSource(),
        f = audio.createBiquadFilter(),
        g = audio.createGain();
      n.buffer = noise;
      f.type = "highpass";
      f.frequency.value = freq;
      let d = Math.min(length, remaining);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      n.connect(f).connect(g).connect(mix.drums);
      n.start(t);
      n.stop(t + d);
    }
    burst(7100, e.hat * 0.12, 0.084);
    if (e.snare) burst(1150, 0.34, 0.19);
    if (e.kick || e.snare) {
      let o = audio.createOscillator(),
        g = audio.createGain(),
        d = Math.min(remaining, e.kick ? 0.29 : 0.12);
      o.frequency.setValueAtTime(e.kick ? 133 : 240, t);
      o.frequency.exponentialRampToValueAtTime(e.kick ? 47 : 154, t + d * 0.46);
      g.gain.setValueAtTime(e.kick ? (e.accent ? 0.64 : 0.47) : 0.2, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(mix.drums);
      o.start(t);
      o.stop(t + d);
    }
  }
  function pad(e, t) {
    let d = e.d * unit,
      env = audio.createGain(),
      f = audio.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 950;
    f.Q.value = 0.35;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.043, t + Math.min(0.18, d * 0.3));
    env.gain.linearRampToValueAtTime(0.034, t + d * 0.78);
    env.gain.linearRampToValueAtTime(0, t + d + 0.025);
    f.connect(env).connect(mix.strings);
    for (let n of e.keys)
      for (let detune of [-5, 5]) {
        let o = audio.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = 440 * 2 ** ((n - 69) / 12);
        o.detune.value = detune;
        o.connect(f);
        o.start(t);
        o.stop(t + d + 0.03);
      }
  }
  let selector = $("line");
  let line =
    selector.value === "auto"
      ? selector.dataset.best
      : selector.value === "top"
        ? ""
        : selector.value;
  let plan = sustainStrings(arrangeBand(seq, lo, end, line)),
    i = 0,
    origin;
  return (start, time, total) => {
    if (origin !== start) {
      origin = start;
      i = 0;
    }
    while (i < plan.length && plan[i].t * unit < time + 0.3) {
      let e = plan[i++],
        dt = e.t * unit;
      if (dt >= total || dt < time - 0.15) continue;
      if (e.kind === "pad") pad(e, start + dt);
      else drum(e, start + dt, total - dt);
    }
  };
}
