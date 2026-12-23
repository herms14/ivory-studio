const fs = require("fs"),
  assert = require("node:assert");
const names = "C C# D D# E F F# G G# A A# B".split(" "),
  candidates = (e) => e.notes;
eval(fs.readFileSync("web/band.js", "utf8") + ";globalThis.STYLES=STYLES");
const has = (x, v) => x.hits.some((h) => h.v === v);
for (let [meter, beats, hits] of [
  ["4/4", 4, 8],
  ["3/4", 3, 6],
  ["6/8", 3, 6],
]) {
  let e = {
    beats,
    meter,
    notes: [60, 64, 67].map((n) => ({ n, length: beats })),
  };
  let plan = arrangeBand([e], 0, 1);
  assert.equal(plan.filter((x) => x.kind === "drum").length, hits);
  assert.equal(plan.find((x) => x.kind === "pad").label, "C");
  let first = plan.find((x) => x.kind === "drum");
  assert(
    first.t === 0 && has(first, "c") && has(first, "k"),
    "crash and kick open the first full bar",
  );
  assert(
    plan
      .filter((x) => x.kind === "bass")
      .every(
        (x) =>
          x.n % 12 === 0 || x.n % 12 === 7 || x.n % 12 === 11 || x.n % 12 === 1,
      ),
    meter + " bass uses root, fifth or approach",
  );
  console.log(
    meter,
    plan
      .filter((x) => x.kind === "drum" && (has(x, "k") || has(x, "s")))
      .map((x) => x.t),
  );
}
// Eight bars of C then G: fills land on bar 4 and 8 is the last bar, so only one fill.
let song = [];
for (let i = 0; i < 8; i++)
  song.push({
    beats: 4,
    meter: "4/4",
    offset: 0,
    measure: String(i + 1),
    notes: [
      { n: 72, length: 4 },
      ...(i % 2 ? [43, 47, 50] : [48, 52, 55]).map((n) => ({ n, length: 4 })),
    ],
  });
for (let style of Object.keys(STYLES))
  for (let fills of [0, 4, 8]) {
    let plan = arrangeBand(song, 0, 8, "", { style, fills }),
      len = 32;
    assert(
      plan.every(
        (e) => e.t >= 0 && e.t < len && (!e.d || e.t + e.d <= len + 0.0001),
      ),
      style + " stays inside the range",
    );
    let fillBar = plan.filter(
      (x) => x.kind === "drum" && x.t >= 13 && x.t < 16,
    );
    let crashes = plan
      .filter((x) => x.kind === "drum" && has(x, "c"))
      .map((x) => x.t);
    assert.deepEqual(
      crashes,
      fills === 4 ? [0, 16] : [0],
      style + " crashes after fills",
    );
    if (fills === 4)
      assert(
        fillBar.some(
          (x) =>
            x.hits.some((h) => "123".includes(h.v)) ||
            (!has(x, "h") && !has(x, "d")),
        ),
        style + " fill replaces the groove",
      );
    let bass = plan.filter((x) => x.kind === "bass"),
      guitar = plan.filter((x) => x.kind === "guitar");
    assert(
      bass.length >= 8 && guitar.length >= 8,
      style + " bass and guitar play every bar",
    );
    assert(
      bass.every((x) => x.n >= 28 && x.n <= 60),
      style + " bass register",
    );
    assert(
      guitar.every((x) => x.keys.length && Math.max(...x.keys) < 72),
      style + " guitar stays under the melody",
    );
    assert(
      bass
        .filter((x) => x.t % 4 === 0)
        .every((x) => x.n % 12 === ((x.t / 4) % 2 ? 7 : 0)),
      style + " bass lands on chord roots",
    );
  }
console.log(
  "6 styles × fills: ranges, crashes, fills, bass roots, guitar register passed",
);
let seq = Array.from({ length: 24 }, (_, i) => ({
  beats: 1,
  notes: [{ n: 60 + (i % 5), length: 1 }],
}));
for (let [lo, end] of [
  [0, seq.length],
  [7, 19],
])
  for (let style of Object.keys(STYLES)) {
    let plan = arrangeBand(seq, lo, end, "", { style }),
      len = seq.slice(lo, end).reduce((s, e) => s + e.beats, 0);
    assert(
      plan.every(
        (e) => e.t >= 0 && e.t < len && (!e.d || e.t + e.d <= len + 0.0001),
      ),
    );
    if (style === "pop") console.log(plan.length, len);
  }
// Plucked strings are tuned within a few cents.
for (let n of [36, 40, 52, 64, 76]) {
  let sr = 48000,
    wave = pluck(sr, n, 0.6, 0.17, 3, 0, 0.5),
    f = 440 * 2 ** ((n - 69) / 12),
    best = 0,
    lag = 0;
  for (let L = Math.floor((sr / f) * 0.9); L < (sr / f) * 1.1; L++) {
    let s = 0;
    for (let i = 2000; i < 12000; i++) s += wave[i] * wave[i + L];
    if (s > best) {
      best = s;
      lag = L;
    }
  }
  // Refine with parabolic interpolation around the best integer lag.
  let c = (L) => {
      let s = 0;
      for (let i = 2000; i < 12000; i++) s += wave[i] * wave[i + L];
      return s;
    },
    y0 = c(lag - 1),
    y1 = c(lag),
    y2 = c(lag + 1);
  let exact = lag + (y0 - y2) / (2 * (y0 - 2 * y1 + y2)),
    cents = 1200 * Math.log2(sr / exact / f);
  assert(
    Math.abs(cents) < 8,
    "note " + n + " is " + cents.toFixed(1) + " cents off",
  );
}
console.log("Pluck tuning passed");
// The bass is in tune across its range and starts without a click.
for (let n of [28, 36, 48, 60])
  for (let hard of [false, true]) {
    let sr = 48000,
      wave = bassTone(sr, n, hard, 0),
      f = 440 * 2 ** ((n - 69) / 12),
      best = 0,
      lag = 0;
    let c = (L) => {
      let s = 0;
      for (let i = 4000; i < 20000; i++) s += wave[i] * wave[i + L];
      return s;
    };
    for (let L = Math.floor((sr / f) * 0.9); L < (sr / f) * 1.1; L++) {
      let s = c(L);
      if (s > best) {
        best = s;
        lag = L;
      }
    }
    let y0 = c(lag - 1),
      y1 = c(lag),
      y2 = c(lag + 1),
      cents =
        1200 * Math.log2(sr / (lag + (y0 - y2) / (2 * (y0 - 2 * y1 + y2))) / f);
    assert(
      Math.abs(cents) < 4,
      "bass " + n + " is " + cents.toFixed(1) + " cents off",
    );
    assert(Math.abs(wave[0]) < 0.001 && wave.every(Number.isFinite));
  }
console.log("Bass tuning passed");
// Bars carry printed measure numbers for entrances; entrance extras stay out of the main plan.
for (let [lo, first] of [
  [0, 1],
  [2, 3],
]) {
  let plan = arrangeBand(song, lo, 8, "", { style: "pop", fills: 4 }),
    n = 8 - lo;
  assert.deepEqual(
    plan.bars.map((b) => b.no),
    Array.from({ length: n }, (_, k) => first + k),
  );
  assert.deepEqual(
    plan.bars.map((b) => b.t),
    Array.from({ length: n }, (_, k) => k * 4),
  );
  assert(
    plan.every((e) => !e.cross && e.lead == null && e.kind !== "click"),
    "main plan is unchanged",
  );
  assert.equal(plan.extra.filter((e) => e.cross).length, n);
  assert.equal(plan.extra.filter((e) => e.kind === "click").length, n * 4);
  assert.equal(
    plan.extra.filter((e) => e.kind === "click" && e.first).length,
    n,
  );
  let leads = plan.extra.filter((e) => e.lead != null);
  assert(
    leads.length &&
      leads.every(
        (e) => e.t >= plan.bars[e.lead].t && e.t < plan.bars[e.lead].t + 4,
      ),
    "lead-in fills sit inside their bar",
  );
}
let plain = song.map(({ measure, ...e }) => e);
assert.deepEqual(
  arrangeBand(plain, 0, 8, "", {}).bars.map((b) => b.no),
  [1, 2, 3, 4, 5, 6, 7, 8],
);
console.log("Entrance bars, cue crashes, lead-in fills and clicks passed");
// Guitar grips are the standard open shapes where they exist and stay playable elsewhere.
let chordOf = (root, third = 4, fifth = 7) => ({
  root,
  pcs: [root, (root + third) % 12, (root + fifth) % 12],
});
let shapes = {
  C: [chordOf(0), [48, 52, 55, 60, 64]],
  G: [chordOf(7), [43, 47, 50, 55, 59, 67]],
  D: [chordOf(2), [50, 57, 62, 66]],
  Am: [chordOf(9, 3), [45, 52, 57, 60, 64]],
  E: [chordOf(4), [40, 47, 52, 56, 59, 64]],
  Em: [chordOf(4, 3), [40, 47, 52, 55, 59, 64]],
};
for (let [name, [chord, want]] of Object.entries(shapes))
  assert.deepEqual(guitarShape(chord), want, name);
for (let root = 0; root < 12; root++)
  for (let third of [3, 4]) {
    let v = guitarVoicing(chordOf(root, third), "full", 72);
    assert(
      v.length >= 4 &&
        v[0] % 12 === root &&
        Math.max(...v) < 72 &&
        v.every((n, i) => !i || n > v[i - 1]),
      "grip for " + root + "/" + third + ": " + v,
    );
  }
console.log(
  "Guitar grips: open C, G, D, Am, E, Em and playable shapes in every key passed",
);
// Acoustic strum is the default in every groove: full chords, down and up strokes, no picking or chugs.
for (let style of Object.keys(STYLES)) {
  let g = arrangeBand(song, 0, 8, "", { style }).filter(
    (x) => x.kind === "guitar",
  );
  assert(
    g.length >= 16 && g.every((x) => x.keys.length >= 3 && !x.mute),
    style + " strums full chords",
  );
  assert(
    g.some((x) => x.dir < 0) &&
      g.filter((x) => x.dir > 0).every((x) => x.keys.length >= 4),
    style + " has up and down strokes",
  );
}
assert(
  arrangeBand(song, 0, 8, "", { style: "ballad", guitar: "groove" }).some(
    (x) => x.kind === "guitar" && x.keys.length === 1,
  ),
  "groove style keeps the ballad picking",
);
console.log(
  "Acoustic strum in every groove; groove style keeps its own guitar part",
);
// Romantic grooves: soft levels, brushes in the brush ballad, fingerpicking on request.
for (let style of ["romantic", "slow68", "brushes", "power"]) {
  let p = arrangeBand(song, 0, 8, "", { style }),
    d = p.filter((x) => x.kind === "drum");
  assert(
    d.length && p.some((x) => x.kind === "bass"),
    style + " plays drums and bass",
  );
}
let br = arrangeBand(song, 0, 8, "", { style: "brushes" })
  .filter((x) => x.kind === "drum")
  .flatMap((x) => x.hits.map((h) => h.v));
assert(
  br.includes("w") &&
    br.includes("t") &&
    !br.includes("s") &&
    !br.includes("h"),
  "brush ballad uses brushes, not sticks",
);
let soft = Math.max(
  ...arrangeBand(song, 0, 8, "", { style: "romantic" })
    .filter((x) => x.kind === "drum")
    .flatMap((x) => x.hits.filter((h) => h.v !== "c").map((h) => h.vel)),
);
assert(soft < 0.65, "romantic ballad drums stay soft");
for (let style of ["romantic", "slow68", "pop"]) {
  let g = arrangeBand(song, 0, 8, "", { style, guitar: "finger" }).filter(
    (x) => x.kind === "guitar",
  );
  assert(
    g.length >= 24 && g.every((x) => x.keys.length === 1),
    style + " fingerpicks single notes",
  );
}
console.log(
  "Romantic grooves: soft ballad, 6/8 soul, brushes, power ballad and fingerpicked guitar passed",
);
