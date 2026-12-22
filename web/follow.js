let displayed = -1,
  activeMarks = [],
  stamp = "",
  cacheDoc,
  pageCache = new Map();
function pageImage(index) {
  if (cacheDoc !== doc) {
    pageCache.clear();
    cacheDoc = doc;
  }
  if (!pageCache.has(index)) {
    let current = doc;
    let job = current.getPage(index + 1).then(async (page) => {
      let v = page.getViewport({ scale: 1 }),
        viewport = page.getViewport({
          scale: Math.min(1600 / v.width, 2400 / v.height),
        });
      let canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport })
        .promise;
      return canvas;
    });
    pageCache.set(index, job);
  }
  return pageCache.get(index);
}
async function displayPage(index) {
  let current = doc;
  let canvas = await pageImage(index);
  if (doc !== current || pg !== index || $("pdf").hidden) return;
  img = canvas;
  displayed = index;
  loading = false;
  let c = $("score");
  c.width = canvas.width;
  c.height = canvas.height;
  c.getContext("2d").drawImage(canvas, 0, 0);
  $("sheet").scrollTop = 0;
  $("sheet").scrollLeft = 0;
  for (let n of pageCache.keys())
    if (Math.abs(n - index) > 1) pageCache.delete(n);
  if (index + 1 < pages)
    pageImage(index + 1).catch(() => pageCache.delete(index + 1));
  if (seq.length) $("notice").textContent = followText();
  paint();
}
function followText() {
  return seq.some((e) => e.notes?.some((n) => n.marks?.length))
    ? "Gold follows the score. Green marks sustained notes."
    : "No note positions saved. Select Read full score to try mapping this PDF.";
}
function moveTo(n) {
  if (n < 0 || n >= pages) return;
  pg = n;
  $("pageNo").textContent = pg + 1 + " / " + pages;
  $("marks").replaceChildren();
  displayed = -1;
  Bridge.page(pg);
}
function turn(delta) {
  if (pg + delta < 0 || pg + delta >= pages) return;
  $("follow").checked = false;
  moveTo(pg + delta);
}
function followNow() {
  if ($("pdf").hidden) return;
  let target = activeMarks[0]?.page;
  if ($("follow").checked && target != null && target !== pg) {
    moveTo(target);
    return;
  }
  paint();
}
function paint() {
  if (!img || displayed !== pg || $("pdf").hidden) return;
  let layer = $("marks"),
    box = $("sheet"),
    c = $("score"),
    w = c.clientWidth,
    h = c.clientHeight;
  layer.replaceChildren();
  let seen = new Set(),
    xs = [],
    ys = [];
  for (let m of activeMarks)
    if (m.page === pg)
      for (let [x, y, size] of m.points) {
        let id = x + "," + y;
        if (seen.has(id)) continue;
        seen.add(id);
        let dot = document.createElement("i"),
          r = Math.max(8, w * size * 0.94);
        dot.className = m.held ? "held" : "on";
        Object.assign(dot.style, {
          left: x * w + "px",
          top: y * h + "px",
          width: r * 2 + "px",
          height: r * 1.8 + "px",
        });
        layer.append(dot);
        if (!m.held || !xs.length) {
          xs.push(x * w);
          ys.push(y * h);
        }
      }
  if (!xs.length || !$("follow").checked) return;
  let x = xs[0],
    y = (Math.min(...ys) + Math.max(...ys)) / 2;
  if (
    Math.min(...ys) < box.scrollTop + 24 ||
    Math.max(...ys) > box.scrollTop + box.clientHeight - 30
  )
    box.scrollTop = y - box.clientHeight * 0.46;
  if (x < box.scrollLeft + 26 || x > box.scrollLeft + box.clientWidth - 60)
    box.scrollLeft = x - box.clientWidth * 0.28;
}
function draw() {
  stamp = "";
  if (playing) return;
  activeMarks = [];
  for (let n of seq[at]?.notes || [])
    for (let [t, d, page, points] of n.marks || [])
      if (!t) activeMarks.push({ page, points });
  followNow();
}
function syncNotes(queue, index, time, unit) {
  if (index < 0) return;
  let list = [],
    keys = new Set(),
    i = index;
  while (i >= 0 && queue[i].until > time) {
    let { t, i: k } = queue[i--],
      e = seq[k],
      age = (time - t) / unit;
    for (let n of e.notes || e.keys.map((n) => ({ n, length: e.beats }))) {
      if (age < 0 || age >= n.length) continue;
      if (!duet || duet.events[k].notes.includes(n)) keys.add(n.n);
      for (let [start, d, page, points] of n.marks || [])
        if (age >= start && age < start + d)
          list.push({ page, points, held: k !== at && start === 0 });
    }
  }
  let sig = JSON.stringify([at, [...keys], list]);
  if (sig === stamp) return;
  stamp = sig;
  activeMarks = list;
  followNow();
  for (let b of $("keys").children) {
    let n = Number(b.dataset.note);
    b.classList.toggle("target", keys.has(n) && seq[at].keys.includes(n));
    b.classList.toggle("flash", keys.has(n) && !seq[at].keys.includes(n));
  }
}
addEventListener("resize", paint);
