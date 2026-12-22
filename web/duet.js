function syncViolinTempo() {
  if ($("matchPiano").checked) $("violinBpm").value = Math.round(60000 / ms());
}
function setViolinTempo() {
  $("matchPiano").checked = false;
  if (duet)
    $("duetNote").textContent =
      "Tempo changes take effect when you restart the duet.";
}
function commitViolinTempo() {
  syncViolinTempo();
  $("violinBpm").value = Math.round(60000 / ms("violinBpm"));
}
let duet = null,
  duetSource = null;
function duetDemo() {
  let melody = [72, 76, 79, 81, 79, 77, 76, 74, 72, 74, 76, 79, 77, 76, 74, 72];
  return melody.map((n, i) => {
    let notes = [
      {
        n,
        length: 1,
        line: "Part 1 / staff 1 / voice 1",
        instrument: "Violin",
        kind: "quarter",
      },
    ];
    if (i % 2 === 0)
      for (let k of [
        [48, 64],
        [53, 60],
        [43, 59],
        [48, 64],
        [45, 60],
        [48, 64],
        [43, 59],
        [48, 64],
      ][i / 2])
        notes.push({
          n: k,
          length: 2,
          line: "Part 2 / staff " + (k < 55 ? 2 : 1) + " / voice 1",
          instrument: "Piano",
          kind: "half",
        });
    return {
      measure: String(1 + Math.floor(i / 4)),
      meter: "4/4",
      offset: i % 4,
      beats: 1,
      notes,
      keys: notes.map((v) => v.n),
    };
  });
}
function splitDuet(events, source) {
  return events.map((e) => {
    let strings = [],
      notes = [];
    for (let n of candidates(e)) {
      if (n.line === source || n.line?.startsWith(source + " / "))
        strings.push(n);
      else notes.push(n);
    }
    return { ...e, strings, notes, keys: [...new Set(notes.map((n) => n.n))] };
  });
}
function duetOptions() {
  if (duetSource === seq) return;
  duetSource = seq;
  let choices = new Map(),
    preferred = "";
  for (let e of seq)
    for (let n of candidates(e)) {
      if (!n.line) continue;
      let [part, staff] = n.line.split(" / "),
        name = n.instrument || "";
      let prefix = part + (name ? " · " + name : "");
      choices.set(part, prefix);
      if (staff) choices.set(part + " / " + staff, prefix + " / " + staff);
      choices.set(n.line, prefix + n.line.slice(part.length));
      if (!preferred && /\b(violin[oi]?|vln|vl|violon)\b/i.test(name))
        preferred = part;
    }
  let list = $("violinLine");
  list.replaceChildren(new Option("Select violin part…", ""));
  for (let [value, text] of choices) list.add(new Option(text, value));
  list.value = preferred;
  $("duetNote").textContent = choices.size
    ? "Choose the written violin part. All remaining notes are yours."
    : "Use a multi-part score or select Violin duet demo. For older PDFs, try Read full score.";
  list.disabled = !choices.size;
}
function playDuet() {
  if (playing) {
    stopPlay();
    render();
    say("Playback stopped.");
    return;
  }
  let source = $("violinLine").value;
  if (!source) {
    $("duetNote").textContent = "Select the violin part, staff or voice first.";
    return;
  }
  let split = splitDuet(seq, source);
  if (!split.slice(lo, end).some((e) => e.strings.length)) {
    $("duetNote").textContent =
      "No violin attacks in this section. Choose another line or section.";
    return;
  }
  if (!split.some((e) => e.keys.length)) {
    $("duetNote").textContent =
      "This selects the whole score. Pick one staff or voice so you have piano notes to play.";
    return;
  }
  commitViolinTempo();
  demo(split);
}
function beginDuet(events, audio, unit) {
  let bus = audio.createGain();
  bus.gain.value = +$("violinVol").value / 100;
  bus.connect(audio.destination);
  let [num, den] = (events.slice(lo, end).find((e) => e.meter)?.meter || "4/4")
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
  let start = audio.currentTime + 0.12 + count * pulse;
  let d = {
    events,
    bus,
    start,
    pulse,
    count,
    played: 0,
    attempts: 0,
    targets: [],
    unit,
  };
  for (let i = 0; i < count; i++) {
    let t = start - (count - i) * pulse,
      o = audio.createOscillator(),
      g = audio.createGain();
    o.frequency.value = i ? 740 : 1100;
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.08);
  }
  let t = 0;
  for (let e of events.slice(lo, end)) {
    for (let n of e.keys) d.targets.push({ n, t });
    t += e.beats * unit;
  }
  $("duetPlay").textContent = "■ Stop duet";
  $("violinLine").disabled = true;
  $("duetNote").textContent =
    "Piano muted · " +
    Math.round(60 / unit) +
    " BPM · Play the highlighted notes.";
  return d;
}
function violin(n, t, d) {
  let o = ctx.createOscillator(),
    g = ctx.createGain(),
    filter = ctx.createBiquadFilter();
  o.type = "sawtooth";
  o.frequency.value = 440 * 2 ** ((n - 69) / 12);
  filter.type = "lowpass";
  filter.frequency.value = Math.min(5600, o.frequency.value * 5);
  filter.Q.value = 0.55;
  let vibrato = ctx.createOscillator(),
    depth = ctx.createGain();
  vibrato.frequency.value = 5.4;
  depth.gain.setValueAtTime(0, t);
  depth.gain.linearRampToValueAtTime(9, t + Math.min(0.35, d * 0.7));
  vibrato.connect(depth).connect(o.detune);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.16, t + Math.min(0.024, d * 0.18));
  g.gain.linearRampToValueAtTime(0.115, t + d);
  g.gain.linearRampToValueAtTime(0, t + d + 0.035);
  o.connect(filter).connect(g).connect(duet.bus);
  o.start(t);
  vibrato.start(t);
  o.stop(t + d + 0.04);
  vibrato.stop(t + d + 0.04);
}
function duetHit(n, midi) {
  if (!midi) tone(n);
  let time = ctx.currentTime - duet.start;
  if (time < -0.14) return;
  let match = duet.targets
    .filter(
      (k) =>
        !k.hit &&
        k.n === n &&
        Math.abs(k.t - time) <= Math.min(0.32, duet.unit * 0.42),
    )
    .sort((a, b) => Math.abs(a.t - time) - Math.abs(b.t - time))[0];
  duet.attempts++;
  if (match) {
    match.hit = true;
    duet.played++;
  }
  $("duetNote").textContent =
    duet.played +
    " of " +
    duet.targets.length +
    " piano notes matched · " +
    (duet.attempts - duet.played) +
    " extra or off beat";
}
function endDuet() {
  if (!duet) return;
  $("duetNote").textContent = duet.attempts
    ? duet.played +
      " of " +
      duet.targets.length +
      " piano notes matched · " +
      (duet.attempts - duet.played) +
      " extra or off beat"
    : "Ready for another pass. Piano sound comes from your instrument.";
  duet = null;
  $("duetPlay").textContent = "▶ Play violin";
  $("violinLine").disabled = false;
}
