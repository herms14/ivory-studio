// All arrangement positions are in quarter-note units until the audio scheduler runs.
// Reserve the tune, including octave equivalents, for the soloist.
function harmony(sounding, t, finish, prior, fifths) {
  const lead = sounding.filter((v) => v.lead);
  const backing = sounding.filter((v) => !v.lead);
  const reserved = new Set(lead.map((v) => v.n % 12));
  const ceiling = Math.min(57, ...lead.map((v) => v.n - 5));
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
  // The chord still guides bass and guitar when the tune is too low for string voicings.
  if (ceiling < 34) return best;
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
      if (prior?.keys)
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
  // Without keys the strings leave space rather than doubling the lead or playing a solo line.
  return best;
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
// Grooves are written per beat. Roles: one = downbeat, back = backbeat, mid = other strong beat,
// weak = waltz beats, last = final beat of the bar. Drum cells: X accent, x normal, g ghost, o open hat.
// Bass cells: R root, 3 third, 5 fifth, 6 sixth, 8 octave, A approach to the next chord, W walking, - hold.
// Guitar cells: D/d down strum, U/u up strum, M palm mute, C short chop, P picked arpeggio, - hold, . stop.
const STYLES = {
  pop: {
    label: "Pop",
    sub: 4,
    fill: "rock",
    voicing: "full",
    drums: {
      one: { k: "X...", h: "x.x." },
      back: { s: "X...", h: "x.x." },
      mid: { k: "x.x.", h: "x.x." },
      weak: { h: "x.x.", s: "g..." },
    },
    bass: { one: "R---", back: "--R-", mid: "5---", last: "--A-", all: "----" },
    guitar: { one: "D---", back: "D-U-", mid: "--U-", all: "D-U-" },
    compound: {
      bass: { one: "R--", last: "--A", all: "5--" },
      guitar: { all: "D-u" },
    },
  },
  rock: {
    label: "Rock",
    sub: 4,
    fill: "rock",
    voicing: "power",
    drums: {
      one: { k: "X.x.", h: "X.x." },
      back: { s: "X...", h: "X.x." },
      mid: { k: "X.x.", h: "X.x." },
      weak: { h: "X.x.", s: "x..." },
      last: { s: "X...", h: "X.o." },
    },
    bass: { last: "R-5-", all: "R-R-" },
    guitar: { one: "D-M-", all: "M-M-" },
    compound: { bass: { all: "R-R" }, guitar: { all: "M-M" } },
  },
  ballad: {
    label: "Ballad",
    sub: 4,
    fill: "soft",
    voicing: "full",
    level: 0.8,
    drums: {
      one: { k: "x...", h: "x.x." },
      back: { r: "x...", h: "x.x." },
      mid: { k: "x.g.", h: "x.x." },
      weak: { h: "x.x.", r: "g..." },
    },
    bass: { one: "R---", mid: "5---", all: "----" },
    guitar: { all: "P-P-" },
    compound: { bass: { one: "R--", all: "5--" }, guitar: { all: "PPP" } },
  },
  swing: {
    label: "Jazz swing",
    sub: 3,
    fill: "swing",
    voicing: "shell",
    drums: {
      one: { d: "X..", k: "g.." },
      back: { d: "x.x", p: "x..", k: "g.." },
      mid: { d: "X..", k: "g.." },
      weak: { d: "x.x", k: "g.." },
    },
    bass: { all: "W--" },
    guitar: { all: "C--" },
  },
  bossa: {
    label: "Bossa nova",
    sub: 4,
    fill: "soft",
    voicing: "full",
    level: 0.85,
    drums: {
      one: { k: "x..g", h: "x.x.", r: "x..x" },
      back: { k: "x..g", h: "x.x.", r: "..x." },
      mid: { k: "x..g", h: "x.x.", r: "..x." },
      last: { k: "x..g", h: "x.x.", r: ".x.." },
      weak: { k: "x..g", h: "x.x." },
    },
    bass: { one: "R---", back: "--5-", mid: "5---", last: "--R-", all: "----" },
    guitar: {
      one: "d--d",
      back: "--d-",
      mid: "--d-",
      last: "-d--",
      all: "--d-",
    },
    compound: { bass: { one: "R--", all: "5--" }, guitar: { all: "d-d" } },
  },
  shuffle: {
    label: "Blues shuffle",
    sub: 3,
    fill: "swing",
    voicing: "power",
    drums: {
      one: { k: "X..", h: "x.x" },
      back: { s: "X..", h: "x.x" },
      mid: { k: "x.x", h: "x.x" },
      weak: { h: "x.x", s: "g.." },
    },
    bass: { one: "R--", back: "5--", mid: "6--", last: "5--", all: "5--" },
    guitar: { all: "M.M" },
  },
  // Slow romantic grooves: quiet cross-stick, brushes or a triplet pulse that leave the piano in front.
  romantic: {
    label: "Romantic ballad",
    sub: 4,
    fill: "soft",
    voicing: "full",
    level: 0.62,
    drums: {
      one: { k: "x...", h: "x.g." },
      back: { r: "x...", h: "x.g." },
      mid: { k: "x..g", h: "x.g." },
      weak: { h: "x.g.", r: "g..." },
    },
    bass: { one: "R---", mid: "5---", last: "---A", all: "----" },
    guitar: { all: "P-P-" },
    compound: { bass: { one: "R--", all: "5--" }, guitar: { all: "PPP" } },
  },
  slow68: {
    label: "Slow 6/8 soul ballad",
    sub: 3,
    fill: "swing",
    voicing: "full",
    level: 0.7,
    drums: {
      one: { k: "X..", h: "xgg" },
      back: { s: "x..", h: "xgg" },
      mid: { k: "x.g", h: "xgg" },
      weak: { h: "xgg", s: "g.." },
    },
    bass: { one: "R--", back: "--5", mid: "5--", last: "--A", all: "---" },
    guitar: { all: "PPP" },
  },
  brushes: {
    label: "Brush ballad",
    sub: 3,
    fill: "brush",
    voicing: "shell",
    level: 0.75,
    drums: {
      one: { w: "x..", k: "g.." },
      back: { w: "x..", t: "x..", p: "x.." },
      mid: { w: "x..", k: "g.." },
      weak: { w: "x..", t: "g.." },
    },
    bass: { one: "R--", mid: "5--", last: "--A", all: "---" },
    guitar: { back: "d--", all: "---" },
  },
  power: {
    label: "Power ballad",
    sub: 4,
    fill: "rock",
    voicing: "power",
    level: 0.95,
    drums: {
      one: { k: "X...", h: "x.x." },
      back: { s: "X...", h: "x.x." },
      mid: { k: "X.x.", h: "x.x." },
      last: { s: "X...", h: "x.o." },
      weak: { h: "x.x.", s: "x..." },
    },
    bass: { one: "R---", back: "--R-", mid: "R---", last: "5-A-", all: "----" },
    guitar: { one: "D---", all: "D-u-" },
    compound: { bass: { one: "R--", all: "5--" }, guitar: { all: "D-u" } },
  },
};
// Acoustic strumming: the hand keeps moving down and up; capitals are full strokes, lower case light.
const STRUM = {
  straight: {
    one: "D---",
    back: "D-U-",
    mid: "--U-",
    last: "D-U-",
    all: "D-U-",
  },
  ballad: { one: "D---", back: "D-u-", mid: "D---", last: "D-u-", all: "D-u-" },
  bossa: { one: "D--u", back: "-uD-", mid: "D--u", last: "-uD-", all: "D-u-" },
  triplet: { one: "D-u", all: "D-U" },
  compound: { all: "D-u" },
  romantic: {
    one: "D---",
    back: "--u-",
    mid: "d---",
    last: "--u-",
    all: "----",
  },
  slow68: { one: "D--", all: "d-u" },
  brushes: { one: "D--", back: "d-u", all: "d--" },
};
// Fingerpicking: a broken chord from the bass string up, one note per eighth or triplet.
const FINGER = { straight: { all: "P-P-" }, triplet: { all: "PPP" } };
const COMPOUND_DRUMS = {
  one: { k: "X..", h: "xxx" },
  back: { s: "X..", h: "xxx" },
  mid: { k: "x.x", h: "xxx" },
  weak: { h: "xxx" },
};
// Fills replace the end of a bar. Digits are high, mid and floor toms.
const FILLS = {
  rock: [
    "S.Ss",
    "ss12",
    "S123",
    "S.s.1.2.",
    "ssss1123",
    "S.ss1.33",
    "SsSs1122",
  ],
  soft: ["1.2.", "g.ss", "g.s.1.3.", "..s.1.2."],
  swing: ["s.s", "..k", "ss1", "s.ss.s", "s.11.3", ".s..sk", ".ss.11"],
  brush: ["t.t", "w.t", "t.tt.t", "w..t.t", ".tt.t3"],
};
const FILL_HITS = {
  S: ["s", 1],
  s: ["s", 0.7],
  g: ["s", 0.32],
  1: ["1", 0.85],
  2: ["2", 0.85],
  3: ["3", 0.9],
  k: ["k", 0.85],
  t: ["t", 0.6],
  w: ["w", 0.7],
};
const CELL_VEL = { X: 1, x: 0.72, g: 0.3 };
function rolesOf(i, beats) {
  if (i === 0) return ["one"];
  let r = beats === 3 ? "weak" : i % 2 ? "back" : "mid";
  return i === beats - 1 ? ["last", r] : [r];
}
function cellFor(map, i, beats) {
  for (let r of [...rolesOf(i, beats), "all", "weak"])
    if (map?.[r] != null) return map[r];
}
function lineFor(map, info, blank) {
  let out = "";
  for (let i = 0; i < info.beats; i++)
    out += (cellFor(map, i, info.beats) || "")
      .padEnd(info.sub, blank)
      .slice(0, info.sub);
  return out;
}
function rootIn(pc, low) {
  return low + ((((pc - low) % 12) + 12) % 12);
}
function intervals(chord) {
  return [
    (chord.pcs[1] - chord.root + 12) % 12,
    (chord.pcs[2] - chord.root + 12) % 12,
  ];
}
function bassPitch(c, chord, next, prev, beat, beats, count) {
  let root = rootIn(chord.root, 36),
    [third, fifth] = intervals(chord);
  if (c === "W")
    c =
      beat === 0
        ? "R"
        : beat === beats - 1
          ? "A"
          : (count % 2 ? ["8", "5"] : ["3", "5"])[beat - 1] || "5";
  if (c === "A") {
    if (!next || next.root === chord.root)
      return root + fifth - (root + fifth - 12 >= 33 ? 12 : 0);
    let target = rootIn(next.root, 36);
    return prev > target ? target + 1 : target - 1;
  }
  return root + { R: 0, 3: third, 5: fifth, 6: 9, 8: 12 }[c];
}
const GUITAR_STRINGS = [40, 45, 50, 55, 59, 64];
// A playable six-string grip: every sounding string lands on a chord tone inside a four-fret
// window, the lowest sounding string is the root, and open position is preferred (open C, G, D, Am…).
function guitarShape(chord) {
  let [third, fifth] = intervals(chord),
    tones = [0, third, fifth].map((x) => (chord.root + x) % 12),
    best = null;
  for (let pos = 0; pos <= 4; pos++) {
    let notes = GUITAR_STRINGS.map((s) => {
      for (let f = pos === 0 ? 0 : pos; f <= pos + 3; f++)
        if (tones.includes((s + f) % 12)) return s + f;
      return null;
    });
    let bass = notes.findIndex(
      (n, i) => i < 3 && n != null && n % 12 === chord.root,
    );
    if (bass < 0) continue;
    let v = notes.slice(bass);
    if (v.includes(null) || !v.some((n) => n % 12 === tones[1])) continue;
    let cost = pos * 1.5 + bass;
    if (!best || cost < best.cost) best = { cost, v };
  }
  return best?.v;
}
function guitarVoicing(chord, kind, top) {
  let [third, fifth] = intervals(chord);
  if (kind === "power") {
    let r = rootIn(chord.root, 40);
    return [r, r + fifth, r + 12];
  }
  let r = rootIn(chord.root, 43);
  if (kind === "shell") return [r, r + fifth, r + 12 + third];
  let v = guitarShape(chord) || [
    r,
    r + fifth,
    r + 12,
    r + 12 + third,
    r + 12 + fifth,
  ];
  while (v.length > 4 && v.at(-1) > Math.max(top, 64)) v = v.slice(0, -1);
  return v;
}
// The alto voice on the top string, over a grip of chord tones that sits at least a minor third
// below it: root in the bass, at most five strings.
function altoVoicing(chord, alto) {
  let a = alto;
  while (a < 55) a += 12;
  while (a > 79) a -= 12;
  let [third, fifth] = intervals(chord),
    grip = (guitarShape(chord) || []).filter((n) => n <= a - 3);
  if (grip.length < 2) {
    let r = rootIn(chord.root, 40);
    grip = [r, r + fifth, r + 12, r + 12 + third].filter((n) => n <= a - 3);
  }
  return [...grip.slice(0, 5), a];
}
// The alto line: a second voice in the upper staff when the score has one, otherwise the highest
// harmony note under the melody.
function altoAt(info, pos, altoLine) {
  let on = info.notes.filter(
    (n) => n.start <= pos + 0.001 && n.end > pos + 0.001,
  );
  let lead = Math.max(...on.filter((n) => n.lead).map((n) => n.n), -1);
  if (altoLine) {
    let v = on.filter((n) => n.line === altoLine && !n.lead);
    if (v.length) return Math.max(...v.map((n) => n.n));
  }
  let under = on
    .filter((n) => !n.lead && n.n >= 53 && (lead < 0 || n.n < lead))
    .map((n) => n.n);
  return under.length ? Math.max(...under) : null;
}
function strikes(pattern, info, a, b) {
  let out = [],
    step = info.pulse / info.sub;
  for (let m = 0; m < pattern.length; m++) {
    let c = pattern[m];
    if (c === "-" || c === ".") continue;
    let k = m + 1;
    while (k < pattern.length && pattern[k] === "-") k++;
    let pos = info.x + m * step,
      stop = Math.min(info.x + k * step, info.edge, b);
    if (pos < a - 0.00001 || pos >= stop - 0.00001) continue;
    out.push({ c, beat: Math.floor(m / info.sub), pos, len: stop - pos });
  }
  return out;
}
const ARPEGGIO = [0, 2, 1, 3, 2, 4, 3, 1];
function arrangeBand(events, first, last, melodyLine = "", opts = {}) {
  let style = STYLES[opts.style] || STYLES.pop,
    every = opts.fills ?? 4;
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
        line: v.line,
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
    ev = 0,
    bars = [],
    no = 0;
  for (let k = 0; k < cuts.length - 1; k++) {
    let [num, den] = anchors.get(cuts[k]).split("/").map(Number);
    if (!(num > 0 && num <= 32 && [2, 4, 8, 16].includes(den))) {
      num = 4;
      den = 4;
    }
    let compound = den === 8 && num >= 6 && num % 3 === 0;
    let pulse = compound ? 1.5 : 1,
      bar = (4 * num) / den;
    for (let x = cuts[k]; x < cuts[k + 1] - 0.0001; x += bar) {
      let edge = Math.min(x + bar, cuts[k + 1]);
      while (ev + 1 < events.length && starts[ev + 1] <= x + 0.001) ev++;
      // Prefer the printed bar number when the score has one.
      let e = events[ev],
        printed = Number(e.measure);
      no =
        e.measure != null &&
        Number.isFinite(printed) &&
        Math.abs(starts[ev] - (e.offset || 0) - x) < 0.01
          ? printed
          : no + 1;
      if (edge <= a + 0.00001 || x >= b - 0.00001) continue;
      while (j < notes.length && notes[j].start < edge - 0.00001)
        active.push(notes[j++]);
      active = active.filter((n) => n.end > x + 0.00001);
      let chord = harmony(active, x, edge, prior, events[ev].fifths ?? 0);
      if (chord?.keys) {
        prior = chord;
        let from = Math.max(a, x, Math.min(...active.map((n) => n.start))),
          to = Math.min(edge, b);
        if (to > from + 0.001)
          plan.push({ kind: "pad", t: from - a, d: to - from, ...chord });
      }
      let lead = active.filter((n) => n.lead && n.start < edge).map((n) => n.n);
      bars.push({
        x,
        edge,
        len: bar,
        pulse,
        compound,
        sub: compound ? 3 : style.sub,
        beats: Math.ceil(bar / pulse - 0.001),
        chord,
        top: lead.length ? Math.min(...lead) - 2 : 76,
        no,
        notes: opts.top === "alto" ? active.slice() : [],
      });
    }
  }
  // Strings can carry the soprano: the highest treble note at each attack, held until the next one.
  // A lower inner-voice note under a held soprano note is left to the piano.
  if (opts.strings !== "pads") {
    let treble = notes.filter((v) => !v.line || /staff 1 \//.test(v.line)),
      cur = null;
    for (let k = 0; k < treble.length;) {
      let s = treble[k].start,
        top = treble[k];
      while (k < treble.length && Math.abs(treble[k].start - s) < 1e-6) {
        if (treble[k].n > top.n) top = treble[k];
        k++;
      }
      if (cur && cur.end > s + 1e-6 && top.n < cur.n) continue;
      // Short gaps are bowed through so the line stays singing.
      if (cur && cur.end < s + 0.26) cur.end = s;
      cur = { t: s, end: top.end, n: top.n };
      if (s >= a - 1e-6 && s < b - 1e-6) plan.push(cur);
    }
    for (let m of plan)
      if (m.end != null) {
        m.kind = "melody";
        m.d = Math.min(m.end, b) - m.t;
        m.t -= a;
        delete m.end;
      }
  }
  if (opts.strings === "melody") plan = plan.filter((e) => e.kind !== "pad");
  let count = 0,
    crash = true,
    low = 40,
    extra = [],
    altoLine = null;
  if (opts.top === "alto") {
    let lines = {};
    for (let n of notes)
      if (n.line && /staff 1 \/ voice 2$/.test(n.line) && !n.lead)
        lines[n.line] = (lines[n.line] || 0) + 1;
    altoLine = Object.keys(lines).find((k) => lines[k] >= 8) || null;
  }
  for (let [r, info] of bars.entries()) {
    let full = info.x >= a - 0.0001 && info.edge - info.x >= info.len - 0.0001;
    let fill =
      full && every > 0 && (count + 1) % every === 0 && info.edge < b - 0.0001;
    let triplets = info.sub === 3,
      alt = info.compound && style.sub !== 3;
    let map = alt ? COMPOUND_DRUMS : style.drums,
      grid = {};
    for (let i = 0; i < info.beats; i++) {
      let cell = cellFor(map, i, info.beats) || {};
      for (let v of "ksrhpdbwt")
        grid[v] =
          (grid[v] || "") +
          (cell[v] || "").padEnd(info.sub, ".").slice(0, info.sub);
    }
    let pattern = "",
      from = Infinity;
    if (fill) {
      let size = info.beats * info.sub,
        list = FILLS[
          triplets && style.fill !== "brush" ? "swing" : style.fill
        ].filter(
          (f) => f.length % info.sub === 0 && f.length <= size - info.sub,
        );
      if (list.length) {
        pattern = list[(count * 7 + 3) % list.length];
        from = size - pattern.length;
      }
    }
    for (let m = 0; m < info.beats * info.sub; m++) {
      let pos = info.x + (m * info.pulse) / info.sub;
      if (pos >= info.edge - 0.0001) break;
      if (pos < a - 0.00001 || pos >= b - 0.00001) continue;
      let hits = [];
      if (m < from)
        for (let v in grid) {
          let c = grid[v][m];
          if (c === "o") hits.push({ v: "o", vel: 0.75 });
          else if (CELL_VEL[c]) hits.push({ v, vel: CELL_VEL[c] });
        }
      else if (FILL_HITS[pattern[m - from]]) {
        let [v, vel] = FILL_HITS[pattern[m - from]];
        hits.push({ v, vel });
      }
      if (m === 0 && full && crash) {
        hits.push({ v: "c", vel: 0.85 });
        if (!hits.some((h) => h.v === "k")) hits.push({ v: "k", vel: 0.9 });
      }
      for (let h of hits) h.vel *= style.level || 1;
      if (hits.length)
        plan.push({ t: pos - a, kind: "drum", hits, accent: m === 0 });
    }
    if (full) {
      crash = fill && from < Infinity;
      count++;
    }
    // Entrance extras, used only when a track waits for a bar or a cue: a lead-in fill that
    // replaces silence before an entrance, a crash on the bar line, and a beat click.
    if (info.x >= a - 0.0001) {
      let level = style.level || 1;
      extra.push({
        t: info.x - a,
        kind: "drum",
        cross: true,
        hits: [
          { v: "c", vel: 0.85 * level },
          { v: "k", vel: 0.9 * level },
        ],
      });
      let size = info.beats * info.sub,
        list = full
          ? FILLS[
              triplets && style.fill !== "brush" ? "swing" : style.fill
            ].filter(
              (f) => f.length % info.sub === 0 && f.length <= size - info.sub,
            )
          : [];
      if (every > 0 && list.length) {
        let lead = list[(r * 5 + 1) % list.length];
        for (let m = size - lead.length; m < size; m++) {
          let hit = FILL_HITS[lead[m - size + lead.length]],
            pos = info.x + (m * info.pulse) / info.sub;
          if (hit && pos < b - 0.00001)
            extra.push({
              t: pos - a,
              kind: "drum",
              lead: r,
              hits: [{ v: hit[0], vel: hit[1] * level }],
            });
        }
      }
    }
    for (let i = 0; i < info.beats; i++) {
      let pos = info.x + i * info.pulse;
      if (pos >= a - 0.00001 && pos < Math.min(info.edge, b) - 0.00001)
        extra.push({ t: pos - a, kind: "click", first: i === 0 });
    }
    let chord = info.chord;
    if (!chord) continue;
    let next = bars.slice(r + 1).find((v) => v.chord)?.chord;
    let parts = alt ? style.compound || STYLES.pop.compound : style;
    for (let p of strikes(lineFor(parts.bass, info, "-"), info, a, b)) {
      let n = bassPitch(p.c, chord, next, low, p.beat, info.beats, count);
      low = n;
      plan.push({
        kind: "bass",
        t: p.pos - a,
        d: p.len,
        n,
        vel: p.beat === 0 ? 0.9 : p.c === "A" ? 0.7 : 0.78,
      });
    }
    let finger = opts.guitar === "finger",
      strum = opts.guitar !== "groove" && !finger,
      voice = guitarVoicing(
        chord,
        strum || finger ? "full" : style.voicing,
        info.top,
      ),
      arp = 0;
    let guitarLine = finger
      ? FINGER[info.sub === 3 ? "triplet" : "straight"]
      : !strum
        ? parts.guitar
        : info.compound
          ? STRUM.compound
          : STRUM[opts.style] ||
            (info.sub === 3 ? STRUM.triplet : STRUM.straight);
    for (let p of strikes(lineFor(guitarLine, info, "-"), info, a, b)) {
      let alto =
          opts.top === "alto" && !finger ? altoAt(info, p.pos, altoLine) : null,
        keys = alto != null ? altoVoicing(chord, alto) : voice;
      let e = {
        kind: "guitar",
        t: p.pos - a,
        d: p.len,
        keys,
        dir: 1,
        vel: 0.8,
        mute: false,
      };
      if (p.c === "P") {
        e.keys = [voice[ARPEGGIO[arp++ % ARPEGGIO.length] % voice.length]];
        e.vel = 0.62;
        e.d = Math.min(Math.min(info.edge, b) - p.pos, 2 * info.pulse);
      } else if (p.c === "U" || p.c === "u") {
        e.keys = keys.slice(-4).reverse();
        e.dir = -1;
        e.vel = p.c === "U" ? 0.6 : 0.45;
      } else if (p.c === "M") {
        e.mute = true;
        e.vel = 0.75;
        e.d = Math.min(p.len, 0.3 * info.pulse);
      } else if (p.c === "C") {
        e.vel = 0.6;
        e.d = Math.min(p.len, 0.42 * info.pulse);
      } else if (p.c === "d") e.vel = 0.55;
      plan.push(e);
    }
  }
  plan.sort((x, y) => x.t - y.t);
  plan.extra = extra.sort((x, y) => x.t - y.t);
  plan.bars = bars.map((v) => ({ t: v.x - a, no: v.no }));
  return plan;
}
const TRACKS = ["piano", "strings", "drums", "bass", "guitar"],
  WAITS = {
    drums: "waitDrums",
    bass: "waitBass",
    guitar: "waitGuitar",
    strings: "waitStrings",
  };
const CUE_NAMES = {
  any: "pedal, A0/C8 or Enter",
  soft: "left pedal",
  middle: "middle pedal",
  a0: "lowest A0",
  c8: "highest C8",
  key: "Enter / Bluetooth pedal",
};
let mix = null,
  bandVersion = 0,
  bandKey = "",
  mixRestored = false,
  entryFor = null;
function bandOptions() {
  return {
    style: $("groove").value,
    fills: Number($("fills").value),
    guitar: ["groove", "finger"].includes($("guitarPart")?.value)
      ? $("guitarPart").value
      : "strum",
    top: $("guitarTop")?.value === "alto" ? "alto" : "chord",
    strings: ["melody", "pads"].includes($("stringsPart")?.value)
      ? $("stringsPart").value
      : "both",
  };
}
// Which tracks hold back, and whether they enter at a bar or on a cue while playing.
function entranceOptions() {
  let mode = ["bar", "cue"].includes($("enterMode")?.value)
    ? $("enterMode").value
    : "start";
  let num = (id) => Math.max(0, Math.round(Number($(id)?.value) || 0));
  return {
    mode,
    bar: Math.max(0, Math.round(Number($("enterBar")?.value) || 1)),
    solo: $("soloMode")?.value === "bar",
    soloBar: num("soloBar") || 1,
    soloBack: num("soloBack"),
    strBar: num("stringsBar"),
    waits: new Set(
      Object.keys(WAITS).filter((id) => $(WAITS[id])?.checked === true),
    ),
    click: $("waitClick")?.checked === true,
  };
}
function entryKey() {
  let i = $("piece").selectedIndex,
    rec =
      typeof sheet === "undefined"
        ? null
        : i === 5
          ? sheet
          : i === 6
            ? xmlSheet
            : null;
  return "enter:" + (rec?.id ?? i);
}
function restoreEntry() {
  if (!$("enterMode")?.options) return;
  let s = {};
  try {
    s = JSON.parse(localStorage[entryKey()] || "{}");
  } catch {}
  $("enterMode").value = ["bar", "cue"].includes(s.mode) ? s.mode : "start";
  $("enterBar").value = s.bar || 1;
  if ($("soloMode")) {
    $("soloMode").value = s.solo ? "bar" : "none";
    $("soloBar").value = s.solo || 1;
    $("soloBack").value = s.back || "";
  }
  if ($("stringsBar")) $("stringsBar").value = s.strings || "";
  entryFor = entryKey();
  updateMix();
}
function entryHere() {
  if (!seq.length) return;
  let t = seq.slice(0, at).reduce((s, e) => s + e.beats, 0),
    bars = arrangeBand(seq, 0, seq.length, "", bandOptions()).bars;
  let bar = bars.filter((b) => b.t <= t + 0.0001).at(-1);
  $("enterBar").value = bar?.no ?? 1;
  $("enterMode").value = "bar";
  updateMix();
}
function currentBar() {
  if (!seq.length) return 1;
  let t = seq.slice(0, at).reduce((s, e) => s + e.beats, 0),
    bars = arrangeBand(seq, 0, seq.length, "", bandOptions()).bars;
  return bars.filter((b) => b.t <= t + 0.0001).at(-1)?.no ?? 1;
}
function stringsHere() {
  $("stringsBar").value = currentBar();
  if (!$("strings").checked) $("strings").checked = true;
  updateMix();
}
function soloHere() {
  $("soloBar").value = currentBar();
  $("soloMode").value = "bar";
  updateMix();
}
function updateMix() {
  let saved = {
    groove: $("groove").value,
    fills: $("fills").value,
    guitarPart: $("guitarPart")?.value,
    guitarTop: $("guitarTop")?.value,
    stringsPart: $("stringsPart")?.value,
    cueWith: $("cueWith")?.value,
    waitClick: $("waitClick")?.checked,
  };
  for (let id of TRACKS) {
    let level = Number($(id + "Vol").value) / 100;
    $(id + "Vol").title = Math.round(level * 100) + "%";
    saved[id] = [$(id).checked, $(id + "Vol").value];
    if (mix && mix.audio === ctx)
      mix[id].gain.setTargetAtTime(
        $(id).checked ? level : 0,
        ctx.currentTime,
        0.014,
      );
  }
  for (let id in WAITS) saved[WAITS[id]] = $(WAITS[id])?.checked;
  let o = entranceOptions(),
    key = [
      saved.groove,
      saved.fills,
      saved.guitarPart,
      saved.guitarTop,
      saved.stringsPart,
      o.strBar,
      o.mode,
      o.bar,
      o.solo && o.soloBar,
      o.solo && o.soloBack,
      [...o.waits],
      o.click,
    ].join("/");
  if (key !== bandKey) {
    bandKey = key;
    bandVersion++;
  }
  if (mixRestored) localStorage.band = JSON.stringify(saved);
  if (entryFor && entryFor === entryKey())
    localStorage[entryFor] = JSON.stringify({
      mode: o.mode,
      bar: o.bar,
      solo: o.solo ? o.soloBar : 0,
      back: o.solo ? o.soloBack : 0,
      strings: o.strBar,
    });
  for (let id of ["enterBar", "enterHere"])
    if ($(id)?.style) $(id).style.display = o.mode === "bar" ? "" : "none";
  if ($("soloBars")?.style) $("soloBars").style.display = o.solo ? "" : "none";
  $("bandStatus").textContent = TRACKS.some(
    (id) => $(id).checked && +$(id + "Vol").value,
  )
    ? ""
    : "All tracks muted";
  let solo =
    o.solo && o.waits.size
      ? "Solo from bar " +
        o.soloBar +
        (o.soloBack > o.soloBar
          ? ", band back at bar " + o.soloBack
          : ", band stays out")
      : "";
  if (!playing)
    cueStatus(
      [
        o.mode === "start" || !o.waits.size
          ? ""
          : o.mode === "bar"
            ? "Band enters at bar " + o.bar
            : "Band waits for your cue: " +
              CUE_NAMES[$("cueWith")?.value || "any"],
        solo,
        o.strBar > 1 && $("strings").checked
          ? "Strings enter at bar " + o.strBar
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
}
function cueStatus(text) {
  for (let id of ["cueState", "focusCue"]) if ($(id)) $(id).textContent = text;
}
function restoreMix() {
  try {
    let s = JSON.parse(localStorage.band || "{}");
    for (let id of TRACKS)
      if (s[id]) {
        $(id).checked = s[id][0];
        $(id + "Vol").value = s[id][1];
      }
    if (STYLES[s.groove]) $("groove").value = s.groove;
    if (s.fills != null) $("fills").value = s.fills;
    if (["groove", "strum", "finger"].includes(s.guitarPart))
      $("guitarPart").value = s.guitarPart;
    if (["chord", "alto"].includes(s.guitarTop) && $("guitarTop"))
      $("guitarTop").value = s.guitarTop;
    if (["both", "melody", "pads"].includes(s.stringsPart) && $("stringsPart"))
      $("stringsPart").value = s.stringsPart;
    if (s.cueWith && CUE_NAMES[s.cueWith]) $("cueWith").value = s.cueWith;
    if (s.waitClick != null) $("waitClick").checked = s.waitClick;
    for (let id in WAITS)
      if (s[WAITS[id]] != null) $(WAITS[id]).checked = s[WAITS[id]];
  } catch {}
  mixRestored = true;
  updateMix();
}
// Hands-free cue from a pedal, reserved key, Bluetooth pedal or the on-screen button.
// Returns true when the cue was used, so a reserved key is not also played as a note.
function cueTrigger(source) {
  let want = $("cueWith")?.value || "any";
  if (source !== "button" && want !== "any" && want !== source) return false;
  if (!playing || !mix?.cue) return false;
  return mix.cue();
}
globalThis.addEventListener?.("keydown", (e) => {
  if (
    e.key !== "Enter" ||
    e.repeat ||
    e.target?.matches?.("button,input,select,textarea,summary,a")
  )
    return;
  if (cueTrigger("key")) e.preventDefault();
});
const trackOf = (kind) =>
  kind === "pad" || kind === "melody"
    ? "strings"
    : kind === "drum"
      ? "drums"
      : kind;
function trackOn(kind) {
  let id = trackOf(kind);
  return $(id).checked && Number($(id + "Vol").value) > 0;
}
// Instruments are rendered once into sample buffers so playback stays light on tablets.
const kitCache = new Map(),
  pluckCache = new Map();
const noise = () => Math.random() * 2 - 1,
  decay = (t, d) => Math.exp(-t / d);
function synth(sr, len, fn) {
  let out = new Float32Array(Math.ceil(len * sr));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / sr, i);
  return out;
}
function biquad(data, type, freq, q, sr) {
  let w = (2 * Math.PI * freq) / sr,
    c = Math.cos(w),
    al = Math.sin(w) / (2 * q),
    a0 = 1 + al,
    a1 = -2 * c,
    a2 = 1 - al;
  let [b0, b1, b2] =
    type === "lp"
      ? [(1 - c) / 2, 1 - c, (1 - c) / 2]
      : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < data.length; i++) {
    let x = data[i],
      y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
  return data;
}
function normalize(data, peak = 0.9) {
  let m = 0;
  for (let v of data) m = Math.max(m, Math.abs(v));
  if (m) for (let i = 0; i < data.length; i++) data[i] *= peak / m;
  return data;
}
function metal(sr, len, base, ratios) {
  return synth(
    sr,
    len,
    (t) =>
      ratios.reduce(
        (s, r) => s + (Math.sin(2 * Math.PI * base * r * t) > 0 ? 1 : -1),
        0,
      ) / ratios.length,
  );
}
function drumKit(sr) {
  if (kitCache.has(sr)) return kitCache.get(sr);
  let kit = {},
    ph = 0,
    at = (data, i) => data[i] || 0;
  let click = biquad(synth(sr, 0.02, noise), "hp", 1500, 0.7, sr);
  kit.k = normalize(
    synth(sr, 0.55, (t, i) => {
      ph += (2 * Math.PI * (48 + 115 * decay(t, 0.032))) / sr;
      return (
        Math.tanh(1.8 * Math.sin(ph) * decay(t, 0.24)) +
        at(click, i) * 0.35 * decay(t, 0.0015)
      );
    }),
  );
  let snap = biquad(
    biquad(synth(sr, 0.35, noise), "hp", 1500, 0.7, sr),
    "lp",
    9000,
    0.7,
    sr,
  );
  kit.s = normalize(
    synth(
      sr,
      0.35,
      (t, i) =>
        at(snap, i) * 0.75 * decay(t, 0.075) +
        Math.sin(2 * Math.PI * 185 * t) * 0.55 * decay(t, 0.045) +
        Math.sin(2 * Math.PI * 330 * t) * 0.25 * decay(t, 0.025),
    ),
  );
  let wood = biquad(synth(sr, 0.1, noise), "hp", 2500, 0.7, sr);
  kit.r = normalize(
    synth(
      sr,
      0.1,
      (t, i) =>
        (Math.sin(2 * Math.PI * 520 * t) * 0.6 +
          Math.sin(2 * Math.PI * 1240 * t) * 0.45) *
          decay(t, 0.012) +
        at(wood, i) * 0.5 * decay(t, 0.004),
    ),
  );
  let shimmer = biquad(
    biquad(
      metal(sr, 0.8, 40, [2, 3, 4.16, 5.43, 6.79, 8.21]),
      "hp",
      7000,
      0.7,
      sr,
    ),
    "hp",
    7000,
    0.7,
    sr,
  );
  let air = biquad(synth(sr, 0.8, noise), "hp", 8000, 0.7, sr);
  let hat = (len, d) =>
    normalize(
      synth(
        sr,
        len,
        (t, i) => (at(shimmer, i) * 0.7 + at(air, i) * 0.35) * decay(t, d),
      ),
    );
  kit.h = hat(0.15, 0.022);
  kit.p = hat(0.09, 0.011);
  kit.o = hat(0.8, 0.2);
  let bell = biquad(
      metal(sr, 2, 62, [2, 2.71, 3.43, 4.67, 5.91, 7.33]),
      "hp",
      4500,
      0.7,
      sr,
    ),
    wash = biquad(synth(sr, 2.6, noise), "hp", 5000, 0.7, sr);
  kit.d = normalize(
    synth(
      sr,
      1.8,
      (t, i) =>
        at(bell, i) * (0.35 * decay(t, 0.6) + 0.4 * decay(t, 0.03)) +
        at(wash, i) * 0.25 * decay(t, 0.4) +
        Math.sin(2 * Math.PI * 650 * t) * 0.08 * decay(t, 0.5),
    ),
  );
  kit.b = normalize(
    synth(
      sr,
      1.6,
      (t, i) =>
        (Math.sin(2 * Math.PI * 730 * t) * 0.5 +
          Math.sin(2 * Math.PI * 1830 * t) * 0.3) *
          decay(t, 0.55) +
        at(bell, i) * 0.25 * decay(t, 0.4),
    ),
  );
  let crash = biquad(
    metal(sr, 2.6, 75, [2, 3.17, 4.24, 5.6, 6.9, 8.6]),
    "hp",
    3000,
    0.7,
    sr,
  );
  kit.c = normalize(
    synth(
      sr,
      2.6,
      (t, i) =>
        (at(wash, i) * 0.6 + at(crash, i) * 0.5) *
        decay(t, 0.85) *
        Math.min(1, t / 0.002),
    ),
  );
  // Brushes: a soft swish stirred across the snare head and a dry brush tap.
  let brush = biquad(
    biquad(synth(sr, 0.6, noise), "hp", 900, 0.6, sr),
    "lp",
    6000,
    0.6,
    sr,
  );
  kit.w = normalize(
    synth(
      sr,
      0.6,
      (t, i) =>
        at(brush, i) *
        Math.sin(Math.PI * Math.min(1, t / 0.55)) ** 1.5 *
        (0.75 + 0.25 * Math.sin(2 * Math.PI * 7 * t)),
    ),
  );
  kit.t = normalize(
    synth(
      sr,
      0.3,
      (t, i) =>
        at(brush, i) *
          (0.8 * decay(t, 0.045) + 0.2 * decay(t, 0.15)) *
          Math.min(1, t / 0.003) +
        Math.sin(2 * Math.PI * 190 * t) * 0.25 * decay(t, 0.04),
    ),
  );
  for (let [v, f0] of [
    ["1", 205],
    ["2", 150],
    ["3", 105],
  ]) {
    let phase = 0;
    kit[v] = normalize(
      synth(sr, 0.8, (t, i) => {
        phase += (2 * Math.PI * f0 * (1 + 0.5 * decay(t, 0.05))) / sr;
        return (
          Math.sin(phase) * decay(t, 0.3) +
          at(click, i) * 0.25 * decay(t, 0.004)
        );
      }),
    );
  }
  kitCache.set(sr, kit);
  return kit;
}
// Karplus-Strong plucked string with an all-pass stage for accurate tuning.
function pluck(sr, n, bright, pick, t60, variant, len = 2.5) {
  let key = [sr, n, bright, variant].join("|");
  if (pluckCache.has(key)) return pluckCache.get(key);
  let f = 440 * 2 ** ((n - 69) / 12),
    period = sr / f - 0.5,
    N = Math.max(2, Math.floor(period)),
    frac = period - N,
    C = (1 - frac) / (1 + frac);
  let line = new Float32Array(N),
    lp = 0;
  for (let i = 0; i < N; i++) {
    lp += bright * (noise() - lp);
    line[i] = lp;
  }
  let src = line.slice(),
    m = Math.max(1, Math.round(N * pick)),
    mean = 0;
  for (let i = 0; i < N; i++) {
    line[i] = src[i] - 0.9 * src[(i - m + N) % N];
    mean += line[i] / N;
  }
  for (let i = 0; i < N; i++) line[i] -= mean;
  let g = 10 ** (-3 / (t60 * f)),
    out = new Float32Array(Math.ceil(len * sr)),
    idx = 0,
    last = 0,
    apx = 0,
    apy = 0;
  for (let i = 0; i < out.length; i++) {
    let s = line[idx],
      y = g * 0.5 * (s + last),
      ap = C * y + apx - C * apy;
    out[i] = s;
    last = s;
    apx = y;
    apy = ap;
    line[idx] = ap;
    idx = (idx + 1) % N;
  }
  normalize(out, 0.8);
  if (pluckCache.size > 400) pluckCache.clear();
  pluckCache.set(key, out);
  return out;
}
// Fingerstyle electric bass by modal synthesis: every harmonic is weighted by the pluck and
// pickup positions (the comb gives the bass its woody "honk") and fades faster the higher it is.
const bassCache = new Map();
function bassTone(sr, n, hard, variant, len = 2.6) {
  let key = [sr, n, hard, variant].join("|");
  if (bassCache.has(key)) return bassCache.get(key);
  let f = 440 * 2 ** ((n - 69) / 12),
    out = new Float32Array(Math.ceil(len * sr));
  let pluckAt = (hard ? 0.17 : 0.25) + variant * 0.018,
    pickup = 0.2,
    stiff = 0.00008,
    cut = hard ? 2400 : 1300,
    ring = 1.15 + 48 / f;
  for (let k = 1; k * f < Math.min(4500, sr * 0.45); k++) {
    let fk = k * f * Math.sqrt(1 + stiff * k * k);
    let amp =
      (Math.abs(
        Math.sin(Math.PI * k * pluckAt) * Math.sin(Math.PI * k * pickup),
      ) /
        k ** 1.1) *
      Math.exp(-fk / cut);
    if (amp < 3e-4) continue;
    let tau = ring / (1 + (fk / 260) ** 1.35),
      end = Math.min(out.length, Math.ceil(tau * 8 * sr));
    let w = (2 * Math.PI * fk) / sr,
      c = Math.cos(w),
      s = Math.sin(w),
      re = 1,
      im = 0,
      fade = Math.exp(-1 / (tau * sr)),
      env = amp;
    for (let i = 0; i < end; i++) {
      out[i] += env * im;
      let r = re * c - im * s;
      im = re * s + im * c;
      re = r;
      env *= fade;
    }
  }
  normalize(out, 0.8);
  let rise = (hard ? 0.0018 : 0.0035) * sr,
    lp = 0,
    thump = hard ? 0.16 : 0.1;
  for (let i = 0; i < out.length; i++) {
    let x = out[i];
    if (i < sr * 0.06) {
      lp += 0.04 * (noise() - lp);
      x += lp * thump * 4 * Math.exp(-i / (sr * 0.012));
    }
    out[i] = Math.tanh(1.6 * x * (1 - Math.exp(-i / rise)));
  }
  normalize(out, 0.8);
  if (bassCache.size > 200) bassCache.clear();
  bassCache.set(key, out);
  return out;
}
function roomImpulse(audio) {
  let sr = audio.sampleRate,
    n = Math.ceil(sr * 1.8),
    ir = audio.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    let d = ir.getChannelData(c),
      lp = 0;
    for (let i = 0; i < n; i++) {
      lp += 0.35 * (noise() - lp);
      d[i] = lp * decay(i / sr, 0.32);
    }
  }
  return ir;
}
const DRUM_MIX = {
  w: [0.5, 0.06],
  t: [0.85, 0.04],
  k: [1, 0],
  s: [0.7, 0.04],
  r: [0.55, 0.04],
  h: [0.3, 0.22],
  p: [0.22, 0.22],
  o: [0.28, 0.22],
  d: [0.3, -0.28],
  b: [0.28, -0.28],
  c: [0.36, -0.32],
  1: [0.6, 0.22],
  2: [0.6, 0],
  3: [0.65, -0.22],
};
let bandLive = null;
// Acoustic steel-string guitar: FluidR3 GM (Frank Wen, CC-BY 3.0), sampled every two semitones
// from E2; notes in between are pitch-shifted one semitone. Until they load, the synth plays.
const NOTE_FILES = [
  "C",
  "Cs",
  "D",
  "Ds",
  "E",
  "F",
  "Fs",
  "G",
  "Gs",
  "A",
  "As",
  "B",
];
let guitarSamples = null,
  GUITAR_LEVEL = 1.5,
  STRINGS_LEVEL = 0.4;
function loadGuitar() {
  if (
    guitarSamples ||
    typeof OfflineAudioContext === "undefined" ||
    typeof fetch === "undefined"
  )
    return;
  let decoder = new OfflineAudioContext(2, 1, 44100),
    files = [];
  for (let n = 40; n <= 82; n += 2)
    files.push(NOTE_FILES[n % 12] + (Math.floor(n / 12) - 1));
  guitarSamples = Promise.all(
    files.map((f) =>
      fetch("guitar/" + f + ".mp3")
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(f)))
        .then((b) => decoder.decodeAudioData(b)),
    ),
  );
  guitarSamples.then(
    (list) =>
      (guitarSamples.ready = list.map((buffer) => {
        let peak = 0;
        for (let c = 0; c < buffer.numberOfChannels; c++)
          for (let v of buffer.getChannelData(c))
            peak = Math.max(peak, Math.abs(v));
        return { buffer, gain: peak ? 0.8 / peak : 1 };
      })),
    () => (guitarSamples = null),
  );
}
// Strings: FluidR3 GM string ensemble (CC-BY 3.0, Frank Wen) every three semitones from A1 to C7.
// Each sample is about three seconds, so its middle is cross-faded into a seamless loop for long notes.
let stringSamples = null;
function loadStrings() {
  if (
    stringSamples ||
    typeof OfflineAudioContext === "undefined" ||
    typeof fetch === "undefined"
  )
    return;
  let decoder = new OfflineAudioContext(2, 1, 44100),
    files = [];
  for (let n = 33; n <= 96; n += 3)
    files.push(["C", "Ds", "Fs", "A"][(n % 12) / 3] + (Math.floor(n / 12) - 1));
  stringSamples = Promise.all(
    files.map((f) =>
      fetch("strings/" + f + ".mp3")
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(f)))
        .then((b) => decoder.decodeAudioData(b)),
    ),
  );
  stringSamples.then(
    (list) =>
      (stringSamples.ready = list.map((buffer) => {
        let sr = buffer.sampleRate,
          A = Math.round(0.6 * sr),
          S = Math.round(1.5 * sr),
          F = Math.round(0.4 * sr);
        let scale = Math.min(1, buffer.length / (A + S + F));
        A = Math.floor(A * scale);
        S = Math.floor(S * scale);
        F = Math.floor(F * scale);
        let out = decoder.createBuffer(buffer.numberOfChannels, A + S, sr),
          sum = 0,
          count = 0;
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          let x = buffer.getChannelData(c),
            y = x.slice(0, A + S);
          for (let i = 0; i < F; i++) {
            let w = i / F;
            y[A + i] = x[A + i] * w + x[A + S + i] * (1 - w);
          }
          for (let i = A; i < A + S; i++) {
            sum += y[i] * y[i];
            count++;
          }
          out.getChannelData(c).set(y);
        }
        let rms = Math.sqrt(sum / Math.max(1, count));
        return {
          buffer: out,
          gain: rms ? 0.12 / rms : 1,
          loopStart: A / sr,
          loopEnd: (A + S) / sr,
        };
      })),
    () => (stringSamples = null),
  );
}
function setupBand(audio, unit) {
  let master = audio.createDynamicsCompressor();
  master.threshold.value = -10;
  master.ratio.value = 5;
  let feel = audio.createGain();
  master.connect(feel).connect(audio.destination);
  let room = audio.createConvolver(),
    wet = audio.createGain();
  room.buffer = roomImpulse(audio);
  wet.gain.value = 0.22;
  room.connect(wet).connect(master);
  mix = { audio, feel };
  for (let id of TRACKS) {
    let bus = audio.createGain();
    bus.gain.value = 0;
    bus.connect(master);
    mix[id] = bus;
    let send = { strings: 0.5, drums: 0.45, guitar: 0.6 }[id];
    if (send) {
      let s = audio.createGain();
      s.gain.value = send;
      bus.connect(s).connect(room);
    }
  }
  let guitarIn = audio.createBiquadFilter(),
    body = audio.createConvolver(),
    air = audio.createBiquadFilter();
  guitarIn.type = "lowpass";
  guitarIn.frequency.value = 9000;
  // Acoustic steel-string body: the direct string sound plus the box's low air and top-plate modes.
  let modes = [
    [98, 0.0008, 0.09],
    [196, 0.00085, 0.06],
    [290, 0.00083, 0.05],
    [410, 0.0008, 0.04],
    [560, 0.00107, 0.03],
    [820, 0.00106, 0.02],
  ];
  let ir = synth(audio.sampleRate, 0.3, (t) =>
    modes.reduce(
      (s, [f, a, d]) =>
        s + a * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / d),
      0,
    ),
  );
  ir[0] += 1;
  let irBuf = audio.createBuffer(1, ir.length, audio.sampleRate);
  irBuf.getChannelData(0).set(ir);
  body.normalize = false;
  body.buffer = irBuf;
  air.type = "highshelf";
  air.frequency.value = 3200;
  air.gain.value = 2.5;
  let guitarOut = audio.createGain();
  guitarOut.gain.value = 4.5;
  guitarIn.connect(body).connect(air).connect(guitarOut).connect(mix.guitar);
  // Sampled strings already carry their body; only rumble is trimmed.
  let sampleIn = audio.createBiquadFilter();
  sampleIn.type = "highpass";
  sampleIn.frequency.value = 75;
  sampleIn.Q.value = 0.6;
  let sampleOut = audio.createGain();
  sampleOut.gain.value = GUITAR_LEVEL;
  sampleIn.connect(sampleOut).connect(mix.guitar);
  // Bass amp: trim rumble, a little low-end weight, less boxiness, gentle top roll-off and compression.
  let bassChain = [
    ["highpass", 38, 0.7, 0],
    ["peaking", 85, 0.9, 2.5],
    ["peaking", 320, 1.1, -3],
    ["lowpass", 3200, 0.6, 0],
  ].map(([type, f, q, gain]) => {
    let b = audio.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    b.gain.value = gain;
    return b;
  });
  let bassComp = audio.createDynamicsCompressor();
  bassComp.threshold.value = -20;
  bassComp.ratio.value = 4;
  bassComp.attack.value = 0.012;
  bassComp.release.value = 0.18;
  bassComp.knee.value = 8;
  let bassOut = audio.createGain();
  bassOut.gain.value = 1.5;
  let bassIn = bassChain[0];
  bassChain
    .reduce((a, b) => a.connect(b))
    .connect(bassComp)
    .connect(bassOut)
    .connect(mix.bass);
  updateMix();
  let sr = audio.sampleRate,
    kit = drumKit(sr),
    buffers = new WeakMap(),
    open = null,
    variant = 0,
    lastBass = null,
    ringing = [];
  let pickTick = normalize(
    biquad(
      biquad(
        synth(sr, 0.025, (t) => noise() * decay(t, 0.0035)),
        "hp",
        2200,
        0.7,
        sr,
      ),
      "lp",
      7500,
      0.7,
      sr,
    ),
    0.8,
  );
  let sweep = normalize(
    biquad(
      biquad(synth(sr, 0.2, noise), "hp", 1800, 0.7, sr),
      "lp",
      6500,
      0.7,
      sr,
    ),
    0.8,
  );
  function play(data, t, gain, dest, pan, stop, release = 0.025) {
    let buffer = buffers.get(data);
    if (!buffer) {
      buffer = audio.createBuffer(1, data.length, sr);
      buffer.getChannelData(0).set(data);
      buffers.set(data, buffer);
    }
    let s = audio.createBufferSource(),
      g = audio.createGain(),
      node = s.connect(g);
    s.buffer = buffer;
    g.gain.setValueAtTime(gain, t);
    if (pan && audio.createStereoPanner) {
      let p = audio.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(dest);
    s.start(t);
    if (stop < buffer.duration) {
      g.gain.setTargetAtTime(0, t + stop, release);
      s.stop(t + stop + release * 8);
    }
    g.source = s;
    return g;
  }
  function drum(e, t, remaining) {
    for (let h of e.hits) {
      let [level, pan] = DRUM_MIX[h.v],
        vel = h.vel * (0.92 + Math.random() * 0.16),
        at = t + (Math.random() - 0.5) * 0.006;
      if ((h.v === "h" || h.v === "p" || h.v === "o") && open) {
        open.gain.cancelScheduledValues(at);
        open.gain.setTargetAtTime(0, at, 0.012);
        open = null;
      }
      let g = play(kit[h.v], at, level * vel ** 1.5, mix.drums, pan, remaining);
      if (h.v === "o") open = g;
    }
  }
  function bass(e, t, remaining) {
    // One string at a time: a new note damps the previous one, and a firm pluck starts slightly sharp.
    let at = t + (Math.random() - 0.5) * 0.006,
      hard = e.vel > 0.8,
      vel = e.vel * (0.94 + Math.random() * 0.12);
    if (lastBass) {
      lastBass.gain.cancelScheduledValues(at);
      lastBass.gain.setTargetAtTime(0, at, 0.012);
    }
    let g = play(
      bassTone(sr, e.n, hard, variant++ % 2),
      at,
      0.6 * vel,
      bassIn,
      0,
      Math.min(e.d * unit * 0.92, remaining),
      0.035,
    );
    g.source.playbackRate.setValueAtTime(1 + (hard ? 0.005 : 0.0025), at);
    g.source.playbackRate.setTargetAtTime(1, at, 0.045);
    lastBass = g;
  }
  function sampled(note, at, gain, dest, pan, stop, release) {
    let list = guitarSamples.ready,
      k = Math.max(0, Math.min(list.length - 1, Math.round((note - 40) / 2))),
      { buffer, gain: norm } = list[k];
    let s = audio.createBufferSource(),
      g = audio.createGain(),
      node = s.connect(g);
    s.buffer = buffer;
    s.playbackRate.value = 2 ** ((note - 40 - 2 * k) / 12);
    g.gain.setValueAtTime(gain * norm, at);
    if (pan && audio.createStereoPanner) {
      let p = audio.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(dest);
    s.start(at);
    let end = buffer.duration / s.playbackRate.value;
    if (stop < end) {
      g.gain.setTargetAtTime(0, at + stop, release);
      s.stop(at + stop + release * 8);
    }
    g.source = s;
    return g;
  }
  function guitar(e, t, remaining) {
    let d = Math.min(e.d * unit, remaining),
      n = e.keys.length,
      strum = n > 2,
      real = !!guitarSamples?.ready,
      dest = real ? sampleIn : guitarIn;
    // Each stroke has its own tone: soft strums and palm mutes are darker.
    if (real) {
      dest = audio.createBiquadFilter();
      dest.type = "lowpass";
      dest.frequency.value = e.mute ? 1100 : 2400 + e.vel ** 2 * 9000;
      dest.Q.value = 0.5;
      dest.connect(sampleIn);
    } else if (e.mute) {
      dest = audio.createBiquadFilter();
      dest.type = "lowpass";
      dest.frequency.value = 1100;
      dest.connect(guitarIn);
    }
    // A pick sweeps across the strings: downstrokes take longer than upstrokes, loud ones are quicker.
    let span = strum
      ? ((e.dir < 0 ? 0.016 : 0.026) + n * 0.004) *
        (1.25 - e.vel * 0.4) *
        (0.85 + Math.random() * 0.3)
      : n > 1
        ? 0.012
        : 0;
    if (strum)
      ringing = ringing.filter((r) => {
        if (e.dir < 0 && !e.keys.includes(r.note)) return true;
        r.g.gain.cancelScheduledValues(t);
        r.g.gain.setTargetAtTime(0, t, 0.018);
        return false;
      });
    if (strum && !e.mute) {
      // The pick brushing across the strings: a soft noise swell for the length of the stroke.
      let g = play(
          sweep,
          t,
          0,
          real ? sampleOut : guitarOut,
          e.dir < 0 ? 0.12 : -0.12,
          span + 0.03,
          0.012,
        ),
        level = real ? (0.035 / GUITAR_LEVEL) * 4.5 * 0.6 : 0.035;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level * e.vel, t + span * 0.5);
      g.gain.linearRampToValueAtTime((level / 3) * e.vel, t + span + 0.02);
    }
    e.keys.forEach((note, k) => {
      // Downstrokes lean on the bass strings, upstrokes on the treble strings.
      let at =
          t + (n > 1 ? (span * k) / (n - 1) : 0) * (0.9 + Math.random() * 0.2),
        weight = strum
          ? e.dir < 0
            ? 0.8 + (0.3 * k) / n
            : 1.1 - (0.3 * k) / n
          : 1,
        vel = e.vel * weight * (0.88 + Math.random() * 0.24);
      let stop = Math.max(0.03, d - (at - t) + (strum ? 0.12 : 0)),
        g;
      if (real)
        g = sampled(
          note,
          at,
          (e.mute ? 0.16 : 0.22) * vel ** 1.3,
          dest,
          (k / n - 0.5) * 0.35,
          stop,
          0.06,
        );
      else
        g = play(
          pluck(
            sr,
            note,
            e.mute ? 0.35 : 0.84,
            0.13,
            Math.max(1.8, 5.2 - (note - 40) * 0.05),
            variant++ % 2,
          ),
          at,
          0.15 * vel,
          dest,
          (k / n - 0.5) * 0.35,
          stop,
          0.05,
        );
      if (strum && !e.mute) {
        ringing.push({ g, note });
        if (!real)
          play(pickTick, at, 0.03 * vel, guitarOut, (k / n - 0.5) * 0.35, 1);
      }
    });
  }
  let stringsIn = audio.createBiquadFilter();
  stringsIn.type = "highpass";
  stringsIn.frequency.value = 60;
  stringsIn.connect(mix.strings);
  // Bowed notes still sounding while the band follows a player, so they can wait under a fermata.
  let bows = [],
    ahead = 0.3;
  function bowed(n, t, d, level, attack, pan = 0) {
    let list = stringSamples.ready,
      k = Math.max(0, Math.min(list.length - 1, Math.round((n - 33) / 3))),
      v = list[k];
    let s = audio.createBufferSource(),
      g = audio.createGain(),
      node = s.connect(g);
    s.buffer = v.buffer;
    s.loop = true;
    s.loopStart = v.loopStart;
    s.loopEnd = v.loopEnd;
    s.playbackRate.value = 2 ** ((n - 33 - 3 * k) / 12);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(
      level * v.gain,
      t + Math.min(attack, d * 0.5),
    );
    g.gain.setValueAtTime(
      level * v.gain,
      t + Math.max(Math.min(attack, d * 0.5), d - 0.02),
    );
    g.gain.setTargetAtTime(0, t + d, 0.09);
    if (pan && audio.createStereoPanner) {
      let p = audio.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(stringsIn);
    s.start(t);
    s.stop(t + d + 0.7);
    if (ahead < 0.3)
      bows.push({
        s,
        g,
        level: level * v.gain,
        from: t + Math.min(attack, d * 0.5) + 0.01,
        end: t + d,
        beat: (t + d - origin) / unit,
      });
  }
  // The soprano line, played like a violin section over the backing.
  function melody(e, t, remaining) {
    let d = Math.min(e.d * unit, remaining);
    if (stringSamples?.ready) {
      bowed(e.n, t, d, STRINGS_LEVEL * 1.25, 0.07, 0.12);
      return;
    }
    let o = audio.createOscillator(),
      g = audio.createGain(),
      f = audio.createBiquadFilter(),
      vib = audio.createOscillator(),
      depth = audio.createGain();
    o.type = "sawtooth";
    o.frequency.value = 440 * 2 ** ((e.n - 69) / 12);
    f.type = "lowpass";
    f.frequency.value = Math.min(5000, o.frequency.value * 4);
    vib.frequency.value = 5.3;
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(8, t + Math.min(0.4, d * 0.7));
    vib.connect(depth).connect(o.detune);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.09, t + Math.min(0.06, d * 0.3));
    g.gain.setValueAtTime(0.09, t + Math.max(0.06, d - 0.02));
    g.gain.setTargetAtTime(0, t + d, 0.08);
    o.connect(f).connect(g).connect(stringsIn);
    o.start(t);
    vib.start(t);
    o.stop(t + d + 0.6);
    vib.stop(t + d + 0.6);
  }
  function pad(e, t) {
    if (stringSamples?.ready) {
      for (let n of e.keys)
        bowed(
          n,
          t,
          e.d * unit,
          STRINGS_LEVEL * (e.kind === "melody" ? 1 : 0.62),
          0.22,
          -0.12,
        );
      return;
    }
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
  let build = () => {
    let p = arrangeBand(seq, lo, end, line, bandOptions()),
      list = sustainStrings(p)
        .concat(p.extra)
        .sort((x, y) => x.t - y.t);
    list.bars = p.bars;
    bandLive = { plan: list, unit, pos: 0 };
    return list;
  };
  let plan = build(),
    i = 0,
    origin,
    version = bandVersion,
    horizon = 0,
    now = 0;
  // Entrance gates: tracks in `waits` sound only while the state is on. A planned bar sets the
  // first gate; each cue toggles the band at the next bar line that is not yet scheduled.
  let entry,
    initial,
    planned = [],
    cues = [],
    status = "";
  function regate() {
    entry = entranceOptions();
    planned = [];
    initial = true;
    if (!entry.waits.size) return;
    let bars = plan.bars.filter((b) => b.t > -0.0001),
      first = bars[0]?.no ?? 1;
    // A gate at a bar before the playback start decides how the band begins instead.
    let pre = -1,
      gate = (no, on) => {
        let b = bars.find((b) => b.no === no);
        if (b && b.t >= 0.0001) planned.push({ t: b.t, on });
        else if ((b || no < first) && no >= pre) {
          pre = no;
          initial = on;
        }
      };
    if (entry.mode !== "start") {
      initial = false;
      if (entry.mode === "bar") gate(entry.bar, true);
    }
    // A piano solo: the band drops out at one bar and, if set, comes back at a later one.
    if (entry.solo) {
      gate(entry.soloBar, false);
      if (entry.soloBack > entry.soloBar) gate(entry.soloBack, true);
    }
    planned.sort((x, y) => x.t - y.t);
  }
  let gates = () => [
    ...planned.filter((g) => !cues.length || g.t < cues[0].t),
    ...cues,
  ];
  function state(t) {
    let on = initial;
    for (let g of gates()) if (g.t <= t + 0.00001) on = g.on;
    return on;
  }
  function waits(kind) {
    return entry.waits.has(trackOf(kind));
  }
  // Strings may come in at their own bar, separate from the band entrance.
  let stringsAt = () => {
    let no = entry.strBar;
    if (no <= 1) return -Infinity;
    let bar = plan.bars.find((b) => b.no === no);
    return bar ? bar.t : no < (plan.bars[0]?.no ?? 1) ? -Infinity : Infinity;
  };
  regate();
  mix.cue = () => {
    if (!entry.waits.size) return false;
    let soonest = Math.max(horizon, now + 0.05) / unit,
      bar = plan.bars.find((b) => b.t >= soonest - 0.00001);
    if (!bar) return false;
    let on = !state(bar.t);
    cues = cues.filter((g) => g.t < bar.t);
    cues.push({ t: bar.t, on });
    return true;
  };
  function showState() {
    let text = "",
      on = state(now / unit),
      next = gates().find((g) => g.t * unit > now + 0.0001 && g.on !== on);
    if (
      (entry.waits.size && (entry.mode !== "start" || planned.length)) ||
      cues.length
    ) {
      let bar = next && plan.bars.find((b) => Math.abs(b.t - next.t) < 0.0001);
      let cue = entry.mode === "cue" || cues.length;
      text = next
        ? (next.on ? "Band comes in" : "Band drops out") + " at bar " + bar?.no
        : on
          ? "Band playing" + (cue ? " · cue to drop out" : "")
          : cue
            ? "Waiting · cue with " + CUE_NAMES[$("cueWith")?.value || "any"]
            : "Piano solo · band is out";
    }
    if (text !== status) {
      status = text;
      cueStatus(text);
    }
  }
  function click(e, t) {
    play(kit[e.first ? "r" : "p"], t, e.first ? 0.5 : 0.32, mix.master, 0, 1);
  }
  mix.master = master;
  // Flow: the player owns the clock. Called before every tick with the current length of a beat
  // and the moment beat zero would have fallen; `seek` moves the band to another beat.
  mix.retime = (u, start, seek) => {
    let t = audio.currentTime;
    ahead = 0.12;
    horizon *= u / unit;
    unit = u;
    origin = start;
    if (version !== bandVersion) {
      version = bandVersion;
      plan = build();
      regate();
      i = 0;
      while (i < plan.length && plan[i].t * unit < horizon) i++;
    }
    if (seek != null) {
      for (let b of bows)
        if (b.end > t) {
          b.g.gain.cancelScheduledValues(t);
          b.g.gain.setTargetAtTime(0, t, 0.05);
          b.s.stop(t + 0.5);
        }
      bows = [];
      cues = [];
      i = plan.findIndex((e) => e.t >= seek - 0.001);
      if (i < 0) i = plan.length;
      horizon = seek * unit;
      for (let e of plan)
        if (
          (e.kind === "pad" || e.kind === "melody") &&
          e.t < seek - 0.001 &&
          e.t + e.d > seek + 0.25 &&
          trackOn(e.kind) &&
          (!waits(e.kind) || state(seek)) &&
          seek >= stringsAt() - 0.001
        )
          (e.kind === "pad" ? pad : melody)(
            { ...e, d: e.t + e.d - seek },
            t,
            1e9,
          );
      return;
    }
    bows = bows.filter((b) => b.end > t);
    for (let b of bows) {
      let end = Math.max(t + 0.01, start + b.beat * unit);
      if (t < b.from || Math.abs(end - b.end) < 0.02) continue;
      b.g.gain.cancelScheduledValues(t);
      b.g.gain.setValueAtTime(b.level, t);
      b.g.gain.setTargetAtTime(0, end, 0.09);
      b.s.stop(end + 0.7);
      b.end = end;
    }
  };
  return (start, time, total) => {
    if (origin !== start) {
      origin = start;
      i = 0;
      horizon = 0;
      cues = [];
    }
    now = time;
    if (bandLive) bandLive.pos = time / unit;
    // Style changes take effect from the next unscheduled beat.
    if (version !== bandVersion) {
      version = bandVersion;
      plan = build();
      regate();
      i = 0;
      while (i < plan.length && plan[i].t * unit < horizon) i++;
    }
    while (i < plan.length && plan[i].t * unit < time + ahead) {
      let e = plan[i++],
        dt = e.t * unit;
      if (dt >= total || dt < time - 0.15) continue;
      // Following a player, a beat can already be a moment ago; play it now rather than in the past.
      let when =
        ahead < 0.3 ? Math.max(audio.currentTime, start + dt) : start + dt;
      if (e.kind === "click") {
        if (entry.click && entry.waits.size && !state(e.t)) click(e, when);
        continue;
      }
      if (!trackOn(e.kind)) continue;
      let held = waits(e.kind);
      if (e.cross) {
        if (held && state(e.t - 0.001) !== state(e.t))
          drum(e, when, total - dt);
        continue;
      }
      if (e.lead != null) {
        let next = plan.bars[e.lead + 1];
        if (held && next && !state(e.t) && state(next.t))
          drum(e, when, total - dt);
        continue;
      }
      if (trackOf(e.kind) === "strings" && e.t < stringsAt() - 0.0001) {
        let s = stringsAt();
        if (e.kind === "pad" && e.t + e.d > s + 0.25 && (!held || state(s)))
          pad({ ...e, d: e.t + e.d - s }, start + s * unit);
        continue;
      }
      if (held && !state(e.t)) {
        // A held chord can still enter part-way through when the band comes in.
        let g =
          e.kind === "pad" &&
          gates().find((g) => g.on && g.t > e.t && g.t < e.t + e.d - 0.25);
        if (g) pad({ ...e, d: e.t + e.d - g.t }, start + g.t * unit);
        continue;
      }
      if (e.kind === "pad") pad(e, when);
      else if (e.kind === "drum") drum(e, when, total - dt);
      else if (e.kind === "melody") melody(e, when, total - dt);
      else if (e.kind === "bass") bass(e, when, total - dt);
      else guitar(e, when, total - dt);
    }
    horizon = time + ahead;
    showState();
  };
}
