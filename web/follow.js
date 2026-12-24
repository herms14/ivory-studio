let displayed = -1,
  activeMarks = [],
  stamp = "",
  cacheDoc,
  pageCache = new Map(),
  wakeLock,
  barTimer,
  wentFull = false;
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
          scale: Math.min(1800 / v.width, 2600 / v.height),
        });
      let canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport })
        .promise;
      return canvas;
    });
    job.catch(() => pageCache.delete(index));
    pageCache.set(index, job);
  }
  return pageCache.get(index);
}
// Two pages side by side like an open book: 1–2, 3–4, …
function spread() {
  let mode = $("layout")?.value || "auto";
  return (
    pages > 1 &&
    (mode === "2" ||
      (mode === "auto" && innerWidth > innerHeight && innerWidth >= 700))
  );
}
function firstShown(n) {
  return spread() ? n - (n % 2) : n;
}
function shownPages() {
  return spread() && pg + 1 < pages ? [pg, pg + 1] : [pg];
}
function pageLabel() {
  let s = shownPages();
  return (s.length > 1 ? s[0] + 1 + "–" + (s[1] + 1) : pg + 1) + " / " + pages;
}
async function displayPage(index) {
  let current = doc,
    list = shownPages();
  let images = await Promise.all(list.map(pageImage));
  if (doc !== current || pg !== index || $("pdf").hidden) return;
  if (shownPages().join() !== list.join()) return displayPage(index);
  img = images[0];
  displayed = index;
  loading = false;
  let canvases = [$("score"), $("score2")];
  canvases.forEach((c, i) => {
    let image = images[i];
    c.hidden = !image;
    if (!image) return;
    c.width = image.width;
    c.height = image.height;
    c.getContext("2d").drawImage(image, 0, 0);
  });
  $("pages").classList.toggle("two", list.length > 1);
  $("sheet").scrollTop = 0;
  $("sheet").scrollLeft = 0;
  let keep = new Set([
    ...list,
    ...list.map((n) => n + list.length),
    ...list.map((n) => n - list.length),
  ]);
  for (let n of pageCache.keys()) if (!keep.has(n)) pageCache.delete(n);
  for (let n = pg + list.length; n < Math.min(pages, pg + list.length * 2); n++)
    pageImage(n);
  $("pageNo").textContent = $("focusPage").textContent = pageLabel();
  if (seq.length) $("notice").textContent = followText();
  fit();
  paint();
}
function followText() {
  return seq.some((e) => e.notes?.some((n) => n.marks?.length))
    ? "Gold follows the score. Green marks sustained notes."
    : "No note positions saved. Select Read full score to try mapping this PDF.";
}
function moveTo(n) {
  if (n < 0 || n >= pages) return;
  pg = firstShown(n);
  $("pageNo").textContent = $("focusPage").textContent = pageLabel();
  if (sheet && sheet.page !== pg) {
    sheet.page = pg;
    saveSheet(sheet);
  }
  $("marks").replaceChildren();
  displayed = -1;
  Bridge.page(pg);
}
function turn(delta) {
  let n = pg + delta * shownPages().length;
  if (n < 0 || n >= pages) return;
  $("follow").checked = false;
  $("focusFollow").checked = false;
  moveTo(n);
}
function relayout() {
  if ($("layout")) localStorage.layout = $("layout").value;
  if ($("pdf").hidden || !pages) return;
  if (
    firstShown(pg) !== pg ||
    (displayed >= 0 && shownPages().length !== ($("score2").hidden ? 1 : 2))
  )
    moveTo(pg);
  else {
    fit();
    paint();
  }
}
function followNow() {
  if ($("pdf").hidden) return;
  $("focusFollow").checked = $("follow").checked;
  let target = activeMarks[0]?.page ?? pageNear(at);
  if ($("follow").checked && target != null && !shownPages().includes(target)) {
    moveTo(target);
    return;
  }
  paint();
}
// A note the reader couldn't place on the page still turns pages, using the closest placed note.
function pageNear(k) {
  for (let d = 0; d < seq.length; d++)
    for (let i of [k - d, k + d]) {
      let m = seq[i]?.notes?.find((n) => n.marks?.length);
      if (m) return m.marks[0][2];
    }
}
function zoom() {
  if (inFocus()) return;
  $("pages").classList.toggle("zoomed");
  paint();
}
// In focus mode pages are sized in pixels so the full page (or spread) fits the screen.
function fit() {
  let canvases = [$("score"), $("score2")].filter((c) => !c.hidden);
  if (!inFocus()) {
    for (let c of canvases) c.style.width = c.style.height = "";
    return;
  }
  let box = $("sheet"),
    gap = canvases.length > 1 ? 4 : 0;
  let s = Math.min(
    box.clientHeight / Math.max(...canvases.map((c) => c.height)),
    (box.clientWidth - gap) / canvases.reduce((a, c) => a + c.width, 0),
  );
  for (let c of canvases) {
    c.style.width = c.width * s + "px";
    c.style.height = c.height * s + "px";
  }
}
function paint() {
  if (!img || displayed !== pg || $("pdf").hidden) return;
  let layer = $("marks"),
    box = $("sheet"),
    list = shownPages(),
    canvases = [$("score"), $("score2")];
  layer.replaceChildren();
  if (typeof paintMemory === "function") paintMemory(list, canvases);
  let seen = new Set(),
    xs = [],
    ys = [];
  for (let m of activeMarks) {
    let c = canvases[list.indexOf(m.page)];
    if (!c || c.hidden) continue;
    let w = c.clientWidth,
      h = c.clientHeight,
      ox = c.offsetLeft,
      oy = c.offsetTop;
    for (let [x, y, size] of m.points) {
      let id = m.page + "," + x + "," + y;
      if (seen.has(id)) continue;
      seen.add(id);
      let dot = document.createElement("i"),
        r = Math.max(inFocus() ? 5 : 8, w * size * 0.94);
      dot.className = m.held ? "held" : "on";
      Object.assign(dot.style, {
        left: ox + x * w + "px",
        top: oy + y * h + "px",
        width: r * 2 + "px",
        height: r * 1.8 + "px",
      });
      layer.append(dot);
      if (!m.held || !xs.length) {
        xs.push(ox + x * w);
        ys.push(oy + y * h);
      }
    }
  }
  if (!xs.length || !$("follow").checked || inFocus()) return;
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
// Focus mode: only the music. Tap the left or right edge (or use a page-turn pedal) to turn; tap the middle for controls.
function inFocus() {
  return document.body?.classList.contains("focus");
}
async function enterFocus() {
  if ($("pdf").hidden) return;
  document.body.classList.add("focus");
  let el = document.documentElement,
    go = el.requestFullscreen || el.webkitRequestFullscreen;
  try {
    await go?.call(el);
  } catch {}
  wentFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
  try {
    wakeLock = await navigator.wakeLock?.request("screen");
  } catch {}
  hideBar();
  requestAnimationFrame(() => {
    fit();
    paint();
  });
}
function exitFocus() {
  if (!inFocus()) return;
  document.body.classList.remove("focus");
  hideBar();
  wentFull = false;
  let full = document.fullscreenElement || document.webkitFullscreenElement;
  if (full)
    (document.exitFullscreen || document.webkitExitFullscreen)
      ?.call(document)
      ?.catch?.(() => {});
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  requestAnimationFrame(() => {
    fit();
    paint();
  });
}
function showBar() {
  $("focusBar").classList.add("show");
  clearTimeout(barTimer);
  barTimer = setTimeout(hideBar, 3500);
}
function hideBar() {
  clearTimeout(barTimer);
  $("focusBar")?.classList.remove("show");
}
let touch = null;
function sheetDown(e) {
  if (inFocus() && !e.target.closest("#focusBar"))
    touch = { x: e.clientX, y: e.clientY, t: Date.now() };
}
function sheetUp(e) {
  if (!touch || !inFocus()) return;
  let dx = e.clientX - touch.x,
    dy = e.clientY - touch.y,
    quick = Date.now() - touch.t < 600;
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && quick) {
    turn(dx < 0 ? 1 : -1);
    return;
  }
  if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
  let side = e.clientX / innerWidth;
  if (side < 0.3) turn(-1);
  else if (side > 0.7) turn(1);
  else $("focusBar").classList.contains("show") ? hideBar() : showBar();
}
function fullChange() {
  if (
    !(document.fullscreenElement || document.webkitFullscreenElement) &&
    inFocus() &&
    wentFull
  )
    exitFocus();
  else {
    fit();
    paint();
  }
}
document.addEventListener?.("fullscreenchange", fullChange);
document.addEventListener?.("webkitfullscreenchange", fullChange);
document.addEventListener?.("visibilitychange", async () => {
  if (document.visibilityState === "visible" && inFocus() && !wakeLock)
    try {
      wakeLock = await navigator.wakeLock?.request("screen");
    } catch {}
});
addEventListener("keydown", (e) => {
  if (
    e.target.matches?.("textarea,input:not([type=checkbox]),select") ||
    $("editor")?.open ||
    $("pdf").hidden
  )
    return;
  if (e.key === "Escape" && inFocus()) {
    exitFocus();
    return;
  }
  if (!inFocus() && !["PageDown", "PageUp"].includes(e.key)) return;
  if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) {
    e.preventDefault();
    turn(1);
  } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) {
    e.preventDefault();
    turn(-1);
  }
});
addEventListener("resize", () => {
  if (!$("pdf").hidden && pages) relayout();
});
