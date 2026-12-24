// Estimate staff lines by horizontal projection, then score notehead templates.
function readScore(p, w, h, mode) {
  let ink = (x, y) =>
    x >= 0 &&
    y >= 0 &&
    x < w &&
    y < h &&
    p[4 * (Math.round(y) * w + Math.round(x))] < 155
      ? 1
      : 0;
  let lines = [],
    start = -1,
    peak = 0,
    pos;
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) n += ink(x, y);
    if (n > w * 0.31) {
      if (start < 0) start = y;
      if (n > peak) {
        peak = n;
        pos = y;
      }
    } else if (start >= 0) {
      lines.push(pos);
      start = -1;
      peak = 0;
    }
  }
  let st = [];
  for (let i = 0; i + 4 < lines.length; i++) {
    let top = lines[i],
      d = (lines[i + 4] - top) / 4;
    if (
      d >= 6 &&
      d <= 55 &&
      lines.slice(i, i + 5).every((v, j) => Math.abs(v - top - j * d) < d * 0.2)
    ) {
      st.push({ top, d });
      i += 4;
    }
  }
  let out = [],
    notes = [],
    group = 0;
  st.forEach(({ top, d }, i) => {
    let bass = mode === "bass" || (mode === "pair" && i % 2 === 1);
    if (!bass || mode !== "pair") group++;
    let left = 0;
    for (; left < w; left++)
      if ([0, 1, 2, 3, 4].filter((k) => ink(left, top + k * d)).length >= 4)
        break;
    let candidates = [];
    for (let k = -4; k <= 12; k++) {
      let y = top + (k * d) / 2;
      for (
        let x = Math.floor(left + 4 * d);
        x < w - d;
        x += Math.max(1, Math.floor(d / 8))
      ) {
        let fill = 0,
          edge = 0,
          center = 0;
        for (let a of [-0.32, 0, 0.32])
          for (let b of [-0.25, 0.25])
            fill += ink(x + d * a, y + d * (b - a * 0.25));
        for (let a of [-0.35, 0, 0.35])
          for (let b of [-0.68, 0.68]) edge += ink(x + d * a, y + d * b);
        for (let a of [-0.83, 0.83])
          for (let b of [-0.25, 0.25]) edge += ink(x + d * a, y + d * b);
        if (fill >= 5 && edge <= 3) {
          for (let a of [-0.48, 0.48])
            for (let b of [-0.16, 0.16])
              center += ink(x + d * a, y + d * (b - a * 0.3));
          let degree = (bass ? 26 : 38) - k;
          candidates.push({
            x,
            y,
            d,
            group,
            n:
              12 * (Math.floor(degree / 7) + 1) +
              [0, 2, 4, 5, 7, 9, 11][degree % 7],
            score: fill * 3 + center - edge * 1.6,
          });
        }
      }
    }
    let keep = [];
    for (let c of candidates.sort((a, b) => b.score - a.score))
      if (
        !keep.some(
          (v) =>
            Math.abs(v.x - c.x) < d * 0.95 && Math.abs(v.y - c.y) < d * 0.85,
        )
      )
        keep.push(c);
    notes.push(...keep);
  });
  for (let c of notes.sort((a, b) => a.group - b.group || a.x - b.x)) {
    let last = out[out.length - 1];
    if (last && last.group === c.group && c.x - last.x < c.d * 0.68) {
      if (!last.keys.includes(c.n)) last.keys.push(c.n);
    } else out.push({ keys: [c.n], beats: 1, x: c.x, y: c.y, group: c.group });
  }
  return out;
}
