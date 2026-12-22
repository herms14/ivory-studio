const fs = require("fs"),
  assert = require("node:assert/strict");
eval(fs.readFileSync("web/timing.js", "utf8"));
function bar(measure, meter, n, length, beats, offset = 0, tied = false) {
  return {
    measure: String(measure),
    meter,
    offset,
    beats,
    keys: [n],
    notes: [{ n, length, line: "Part 1 / staff 1 / voice 1", tied }],
  };
}
for (let meter of ["2/2", "4/4", "3/4", "6/8", "5/4", "7/8", "9/8"]) {
  let [a, b] = meter.split("/").map(Number),
    len = (a * 4) / b,
    following = bar(2, meter, 60, len, len);
  let input = [bar(1, meter, 62, len + 1, len + 1), following];
  let result = correctTiming(input);
  assert.equal(result.list[0].beats, len);
  assert.equal(result.list[0].notes[0].length, len);
  assert.equal(input[0].beats, len + 1);
  assert.equal(correctTiming(result.list).fixed.length, 0);
  for (let keep of [
    [bar(1, meter, 60, 1, 1), following],
    [bar(1, meter, 60, 1, len), following],
    [bar(1, meter, 60, len, len + 0.5), bar(2, meter, 62, 1, 1, 0.5)],
    [bar(1, meter, 60, len + 1, len + 1, 0, true), bar(2, meter, 60, 1, 1, 1)],
    [bar(1, meter, 60, len, 2 * len), bar(3, meter, 62, len, len)],
    [bar(1, meter, 60, len + 1, len + 1, 0, true), following],
  ])
    assert.deepEqual(correctTiming(keep).list, keep);
}
console.log(
  "7 meters, pickups, written rests, tied notes, multi-bar spans, idempotence passed",
);
