const fuzz = 1e-5;
let rawTiming = null,
  repairs = [];
function measured(e) {
  let m = /^(\d+)\/(\d+)$/.exec(e?.meter);
  return m && Number(m[2]) ? (4 * Number(m[1])) / Number(m[2]) : 0;
}
function spans(events) {
  let out = [];
  for (let i = 0; i < events.length; ) {
    let start = i,
      e = events[i++];
    if (!e.measure || !Number.isFinite(e.offset)) continue;
    while (
      i < events.length &&
      events[i].measure === e.measure &&
      events[i].offset > events[i - 1].offset
    )
      i++;
    let last = events[i - 1],
      next = events[i],
      expected = measured(e);
    let actual = last.offset + last.beats - (next?.offset || 0);
    out.push({
      start,
      i,
      e,
      last,
      next,
      expected,
      actual,
      delta: Number(next?.measure) - Number(e.measure),
    });
  }
  return out;
}
function correctTiming(events) {
  let fixed = [],
    list = events.slice();
  for (let { start, i, e, last, next, expected, actual, delta } of spans(
    events,
  ).reverse()) {
    if (
      !expected ||
      delta !== 1 ||
      actual <= expected + fuzz ||
      last.offset >= expected - fuzz ||
      e.freeTime ||
      !next
    )
      continue;
    let extra = actual - expected;
    let group = events.slice(start, i),
      records = group.flatMap((x) =>
        x.notes.map((n) => ({ pos: x.offset, n })),
      );
    // Only repair excess that is accounted for by an overlong, untied note.
    if (
      !records.some(
        (r) => !r.n.tied && Math.abs(r.pos + r.n.length - actual) < fuzz,
      )
    )
      continue;
    let streams = new Map();
    for (let r of records) {
      if (!streams.has(r.n.line)) streams.set(r.n.line, []);
      streams.get(r.n.line).push(r);
    }
    // A displaced duplicate line sometimes pushes a simultaneous bass chord late too.
    let moved = false;
    for (let line of streams.values()) {
      if (moved || line.length < 3 || line.some((r) => r.n.tied)) continue;
      for (let ref of streams.values()) {
        if (
          ref === line ||
          ref.length < line.length ||
          Math.abs(ref.at(-1).pos + ref.at(-1).n.length - expected) > fuzz
        )
          continue;
        if (
          !line.every(
            (r, j) =>
              r.n.n === ref[j].n.n &&
              Math.abs(r.n.length - ref[j].n.length) < fuzz &&
              Math.abs(r.pos - ref[j].pos - extra) < fuzz,
          )
        )
          continue;
        let begin = line[0].pos;
        for (let r of records)
          if (
            r.pos >= begin - fuzz &&
            r.n.line.split(" / ")[0] === line[0].n.line.split(" / ")[0] &&
            (line.includes(r) || Math.abs(r.pos + r.n.length - actual) < fuzz)
          )
            r.pos -= extra;
        moved = true;
        break;
      }
    }
    let groups = new Map();
    for (let { pos, n } of records) {
      let offset =
        group.find((x) => Math.abs(x.offset - pos) < fuzz)?.offset ?? pos;
      let row = groups.get(offset) || { ...e, offset, notes: [], keys: [] };
      let remaining = expected - offset;
      if (!n.tied && n.length > remaining + fuzz) {
        let length = remaining;
        n = {
          ...n,
          length,
          kind:
            {
              1: "quarter",
              1.5: "dotted quarter",
              2: "half",
              3: "dotted half",
            }[length] || "note",
        };
        if (n.marks)
          n.marks = n.marks.map(([t, d, ...rest]) => [
            t,
            Math.min(d, length - t),
            ...rest,
          ]);
      }
      row.notes.push(n);
      if (!row.keys.includes(n.n)) row.keys.push(n.n);
      groups.set(offset, row);
    }
    let rows = [...groups.values()].sort((a, b) => a.offset - b.offset);
    if (Math.abs(rows[0].offset - e.offset) > fuzz) continue;
    rows.forEach(
      (x, j) =>
        (x.beats = (rows[j + 1]?.offset ?? expected + next.offset) - x.offset),
    );
    list.splice(start, i - start, ...rows);
    fixed.unshift({ bar: e.measure, extra, moved });
  }
  return { list, fixed };
}
function applyTiming(source) {
  rawTiming = source;
  let { list, fixed } = correctTiming(source);
  repairs = fixed;
  $("timing").open = false;
  $("timingTitle").textContent =
    "Check bar timing" +
    (fixed.length ? " · " + fixed.length + " corrections available" : "");
  $("autoTiming").disabled = !fixed.length;
  return $("autoTiming").checked ? list : source;
}
function toggleTiming() {
  stopPlay();
  let panel = $("timing");
  seq = applyTiming(rawTiming);
  lo = 0;
  end = seq.length;
  reset();
  panel.open = true;
  inspectBars();
}
function inspectBars() {
  let panel = $("bars");
  panel.replaceChildren();
  let rows = spans(seq);
  let summary = document.createElement("p");
  summary.textContent = rows.length
    ? rows.length +
      " bars with note attacks checked. " +
      (repairs.length
        ? ($("autoTiming").checked
            ? "Corrected"
            : "Original timing shown for") +
          " bars " +
          repairs.map((r) => r.bar).join(", ") +
          "."
        : "No automatic corrections.")
    : "Select an imported score to review timing.";
  panel.append(summary);
  for (let { start, i, e, last, next, expected, actual, delta } of rows) {
    let button = document.createElement("button"),
      fmt = (v) => Math.round(v * 1000) / 1000;
    let tail = seq
      .slice(Math.max(start, i - 3), i)
      .map((x) => label(x))
      .join(" → ");
    let changed = repairs.find((r) => r.bar === e.measure);
    let info =
      delta > 1
        ? "spans " + delta + " bars"
        : fmt(actual) + " / " + (expected || "?") + " quarter beats";
    button.textContent =
      "Bar " +
      e.measure +
      " · " +
      info +
      " · " +
      tail +
      " → " +
      (next ? label(next) : "end") +
      (changed && $("autoTiming").checked
        ? " · shortened by " +
          fmt(changed.extra) +
          (changed.moved ? " · aligned parts" : "")
        : "");
    button.onclick = () => {
      stopPlay();
      lo = Math.max(0, i - 3);
      end = Math.min(seq.length, i + 2);
      reset();
      say(
        "Press Listen to check this transition. Choose All bars to restore the full score.",
      );
    };
    panel.append(button);
  }
}
