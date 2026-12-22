const fs = require("fs"),
  assert = require("node:assert");
const names = "C C# D D# E F F# G G# A A# B".split(" "),
  candidates = (e) => e.notes;
eval(fs.readFileSync("web/band.js", "utf8"));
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
  console.log(
    meter,
    plan.filter((x) => x.kick || x.snare).map((x) => x.t),
  );
}
let seq = Array.from({ length: 24 }, (_, i) => ({
  beats: 1,
  notes: [{ n: 60 + (i % 5), length: 1 }],
}));
for (let [lo, end] of [
  [0, seq.length],
  [7, 19],
]) {
  let plan = arrangeBand(seq, lo, end),
    len = seq.slice(lo, end).reduce((s, e) => s + e.beats, 0);
  assert(
    plan.every(
      (e) => e.t >= 0 && e.t < len && (!e.d || e.t + e.d <= len + 0.0001),
    ),
  );
  console.log(plan.length, len);
}
