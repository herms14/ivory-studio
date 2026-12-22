const fs = require("fs"),
  assert = require("node:assert");
const names = "C C# D D# E F F# G G# A A# B".split(" "),
  candidates = (e) => e.notes;
eval(fs.readFileSync("web/band.js", "utf8"));
function check(events, line = "") {
  let plan = arrangeBand(events, 0, events.length, line),
    pads = plan.filter((e) => e.kind === "pad");
  let t = 0;
  for (let e of events) {
    let melody = Math.max(
      ...e.notes.filter((v) => !line || v.line === line).map((v) => v.n),
    );
    for (let v of e.notes.filter((v) => v.n === melody))
      for (let p of pads) {
        if (t + v.length <= p.t + 0.00001 || p.t + p.d <= t + 0.00001) continue;
        assert(p.keys.length >= 2);
        for (let n of p.keys) {
          assert(n <= v.n - 5);
          assert.notEqual(n % 12, v.n % 12);
        }
      }
    t += e.beats;
  }
  console.log(
    events.length,
    "steps",
    pads.length,
    "chords over",
    t,
    "beats",
    pads.slice(0, 3).map((p) => p.keys),
  );
  return pads;
}
let single = [60, 62, 64, 65, 67, 65, 64, 62, 60].map((n) => ({
  beats: 1,
  notes: [{ n, length: 1 }],
}));
check(single);
check(
  single.map((e) => ({
    beats: 1,
    notes: [...e.notes, { n: 48, length: 1 }, { n: 52, length: 1 }],
  })),
);
check(
  single.map((e) => ({
    beats: 1,
    notes: [
      { ...e.notes[0], line: "solo" },
      { n: 76, length: 1, line: "upper" },
      { n: 48, length: 1, line: "lower" },
    ],
  })),
  "solo",
);
let pads = check(Array(8).fill(single[0]));
assert(pads.length === 2);
assert(sustainStrings(pads).every((p) => p.d === 8));
check(
  Array.from({ length: 24 }, (_, i) => ({
    beats: 1,
    notes: [{ n: 60 + (i % 5), length: 1 }],
  })),
);
