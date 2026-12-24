const library = import("./pdf.min.mjs").then((m) => {
  m.GlobalWorkerOptions.workerSrc = "./pdf.worker.min.mjs";
  return m;
});
let doc,
  docId,
  db,
  access,
  sheet = null,
  xmlSheet = null;
// Stores: pdf holds file bytes by sheet id; sheets holds name, pages, recognized notes and practice settings.
function storage(mode, fn, store = "pdf") {
  return new Promise((resolve, reject) => {
    let tx = db.transaction(store, mode),
      req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
const getSheet = (id) =>
  id && db
    ? storage("readonly", (s) => s.get(id), "sheets")
    : Promise.resolve();
function saveSheet(rec) {
  if (!db || !rec) return Promise.resolve();
  return storage("readwrite", (s) => s.put(rec), "sheets").catch(() =>
    say("Browser storage is full. Delete unused scores in Library."),
  );
}
async function digest(bytes) {
  if (crypto.subtle)
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  let h = 2166136261,
    a = new Uint8Array(bytes);
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619);
  return (h >>> 0).toString(16) + "-" + a.length;
}
const title = (name) =>
  String(name || "")
    .replace(/\.(pdf|mxl|musicxml|xml)$/i, "")
    .trim()
    .slice(0, 80) || "Untitled score";
function initBrowser() {
  let req = indexedDB.open("ivory", 2);
  req.onupgradeneeded = () => {
    let d = req.result;
    if (!d.objectStoreNames.contains("pdf")) d.createObjectStore("pdf");
    if (!d.objectStoreNames.contains("sheets"))
      d.createObjectStore("sheets", { keyPath: "id" });
  };
  req.onsuccess = async () => {
    db = req.result;
    try {
      await migrate();
    } catch {}
    sheet = (await getSheet(localStorage["sheet.pdf"])) || null;
    xmlSheet = (await getSheet(localStorage["sheet.xml"])) || null;
    sheetOptions();
    let last = Number(localStorage.piece);
    if ((last === 5 && sheet) || (last === 6 && xmlSheet)) {
      $("piece").selectedIndex = last;
      loadPiece();
    }
  };
  navigator.storage?.persist?.().catch(() => {});
  if (!navigator.requestMIDIAccess) statusMidi("MIDI unavailable");
}
// Version 1 kept a single PDF under 'current' and its notes in localStorage.
async function migrate() {
  let old = await storage("readonly", (s) => s.get("current"));
  if (old) {
    let id = "pdf-" + (await digest(old)),
      saved = localStorage.getItem("score5-0");
    if (!(await getSheet(id))) {
      let pages = Number(localStorage.pages) || (await openDoc(old)).numPages;
      await storage("readwrite", (s) => s.put(old, id));
      await storage(
        "readwrite",
        (s) =>
          s.put({
            id,
            kind: "pdf",
            name: "My PDF",
            pages,
            seq: saved ? JSON.parse(saved) : null,
            added: Date.now(),
            opened: Date.now(),
          }),
        "sheets",
      );
    }
    localStorage["sheet.pdf"] = id;
    await storage("readwrite", (s) => s.delete("current"));
  }
  for (let i = 0; i < Math.max(1, Number(localStorage.pages) || 0); i++)
    localStorage.removeItem("score5-" + i);
  localStorage.removeItem("pages");
  let xml = localStorage.getItem("score6-0");
  if (xml) {
    await storage(
      "readwrite",
      (s) =>
        s.put({
          id: "xml-legacy",
          kind: "xml",
          name: "MusicXML",
          seq: JSON.parse(xml),
          added: Date.now(),
          opened: Date.now(),
        }),
      "sheets",
    );
    localStorage["sheet.xml"] = "xml-legacy";
    localStorage.removeItem("score6-0");
  }
}
function sheetOptions() {
  let o = $("piece").options;
  o[5].hidden = !sheet;
  o[5].textContent = sheet ? sheet.name : "My PDF";
  o[6].hidden = !xmlSheet;
  o[6].textContent = xmlSheet ? xmlSheet.name : "MusicXML";
}
function openSheet(rec) {
  stopPlay();
  if (rec.kind === "pdf") {
    sheet = rec;
    localStorage["sheet.pdf"] = rec.id;
  } else {
    xmlSheet = rec;
    localStorage["sheet.xml"] = rec.id;
  }
  sheetOptions();
  $("piece").selectedIndex = rec.kind === "pdf" ? 5 : 6;
  loadPiece();
}
async function openDoc(bytes) {
  return (await library).getDocument({
    data: bytes.slice(0),
    isEvalSupported: false,
  }).promise;
}
async function loadFile(bytes, name) {
  try {
    if (bytes.byteLength > 50000000) throw Error();
    let id = "pdf-" + (await digest(bytes)),
      rec = await getSheet(id),
      next = await openDoc(bytes);
    if (!(await storage("readonly", (s) => s.count(id))))
      await storage("readwrite", (s) => s.put(bytes, id));
    if (!rec) {
      rec = {
        id,
        kind: "pdf",
        name: title(name),
        pages: next.numPages,
        seq: null,
        added: Date.now(),
      };
      await storage("readwrite", (s) => s.put(rec), "sheets");
    }
    if (rec.shift) {
      doc = null;
      docId = null;
    } else {
      doc = next;
      docId = id;
    }
    $("follow").checked = true;
    openSheet(rec);
    if (rec.seq?.length)
      say("Opened from your library. Notes were already read.");
  } catch (e) {
    fail(
      "Cannot read this PDF. Use an unlocked PDF under 50 MB and allow local browser storage.",
    );
  }
}
async function sample() {
  stopPlay();
  await loadFile(await (await fetch("./sample.pdf")).arrayBuffer(), "Sample");
}
async function showLibrary() {
  let box = $("libraryList"),
    list = db ? await storage("readonly", (s) => s.getAll(), "sheets") : [];
  box.replaceChildren();
  if (!list.length)
    box.textContent =
      "No saved scores yet. Import a PDF, open a MusicXML file or record some music.";
  for (let rec of list.sort(
    (a, b) => (b.opened || b.added) - (a.opened || a.added),
  )) {
    let row = document.createElement("div"),
      info = document.createElement("span"),
      name = document.createElement("b");
    row.className = "row";
    name.textContent = rec.name;
    let when = new Date(rec.opened || rec.added).toLocaleDateString();
    info.append(
      name,
      (rec.take ? "Heard from a recording · " : "") +
        (rec.kind === "pdf"
          ? rec.pages + " page" + (rec.pages === 1 ? "" : "s")
          : rec.take
            ? "no sheet music yet"
            : "MusicXML") +
        " · " +
        (rec.seq?.length
          ? rec.seq.length + " steps ready"
          : "notes not read yet") +
        " · " +
        when,
    );
    let open = document.createElement("button"),
      rename = document.createElement("button"),
      remove = document.createElement("button");
    open.className = "solid";
    open.textContent = "Open";
    rename.className = remove.className = "quiet";
    rename.textContent = "Rename";
    remove.textContent = "Delete";
    open.onclick = async () => {
      open.disabled = true;
      if (typeof freshen === "function" && (await freshen(rec)))
        setTimeout(
          () => say("The sheet music of this recording was improved."),
          300,
        );
      $("libraryBox").close();
      if (rec.kind === "pdf" && docId !== rec.id) {
        doc = null;
        docId = null;
      }
      openSheet(rec);
    };
    rename.onclick = () => {
      let n = prompt("Score name", rec.name);
      if (!n?.trim()) return;
      rec.name = title(n);
      saveSheet(rec);
      if (rec.take && rec.kind === "pdf") makeSheet(rec).catch(() => {});
      else if (rec.original) transposePdf(rec, rec.shift).catch(() => {});
      for (let r of [sheet, xmlSheet]) if (r?.id === rec.id) r.name = rec.name;
      sheetOptions();
      showLibrary();
    };
    remove.onclick = async () => {
      if (
        !confirm(
          "Delete " + rec.name + " and its saved notes from this browser?",
        )
      )
        return;
      await storage("readwrite", (s) => s.delete(rec.id), "sheets");
      await storage("readwrite", (s) => s.delete(rec.id));
      await storage("readwrite", (s) => s.delete(rec.id + ":original"));
      let shown = $("piece").selectedIndex;
      if (sheet?.id === rec.id) {
        sheet = null;
        doc = null;
        docId = null;
        localStorage.removeItem("sheet.pdf");
      }
      if (xmlSheet?.id === rec.id) {
        xmlSheet = null;
        localStorage.removeItem("sheet.xml");
      }
      sheetOptions();
      if ((shown === 5 && !sheet) || (shown === 6 && !xmlSheet)) {
        $("piece").selectedIndex = 0;
        loadPiece();
      }
      showLibrary();
    };
    row.append(info, open);
    if (rec.take && rec.seq?.length) {
      let pdf = document.createElement("button");
      pdf.className = "savePdf";
      pdf.textContent = "Save PDF";
      pdf.onclick = () => exportPdf(rec, pdf);
      row.append(pdf);
    }
    row.append(rename, remove);
    box.append(row);
  }
  if (!$("libraryBox").open) $("libraryBox").showModal();
}
function bindMidi() {
  if (typeof pianoOut !== "undefined") pianoOut.refresh();
  let inputs = Array.from(access.inputs.values()).filter(
    (i) => i.state === "connected",
  );
  statusMidi(inputs.length ? "MIDI · " + inputs[0].name : "Reconnect MIDI");
  let pedals = {};
  for (let i of inputs)
    i.onmidimessage = ({ data }) => {
      if (typeof geekMidi === "function") geekMidi(data);
      let type = data[0] & 240;
      // Pedals (CC67 soft, CC66 middle) and the outermost keys can cue the band during Listen.
      if (type === 176 && (data[1] === 67 || data[1] === 66)) {
        let down = data[2] >= 64,
          was = pedals[data[1]];
        pedals[data[1]] = down;
        if (down && !was) cueTrigger(data[1] === 67 ? "soft" : "middle");
        return;
      }
      if (type === 176 && data[1] === 64 && typeof flowPedal === "function")
        flowPedal(data[2] >= 64);
      if (
        (type === 128 || (type === 144 && !data[2])) &&
        typeof flowRelease === "function"
      )
        flowRelease(data[1]);
      if (type === 144 && data[2]) {
        if (
          (data[1] === 21 || data[1] === 108) &&
          cueTrigger(data[1] === 21 ? "a0" : "c8")
        )
          return;
        if (typeof pianoOut !== "undefined" && pianoOut.echo(data[1])) return;
        hit(data[1], true, data[2]);
      }
    };
}
const Bridge = {
  async scan() {
    if (!navigator.requestMIDIAccess)
      return say(
        "This browser lacks Web MIDI. You can still open scores and play music.",
      );
    try {
      access = await navigator.requestMIDIAccess();
      access.onstatechange = bindMidi;
      bindMidi();
      if (!access.inputs.size)
        say("No MIDI inputs found. Connect your keyboard and turn it on.");
    } catch {
      say("Allow MIDI in Chrome or Edge site settings, then reconnect.");
    }
  },
  pick() {
    let f = document.createElement("input");
    f.type = "file";
    f.accept = "application/pdf";
    f.onchange = async () => {
      if (f.files[0]) loadFile(await f.files[0].arrayBuffer(), f.files[0].name);
    };
    f.click();
  },
  async page(index) {
    try {
      let id = sheet?.id;
      if (!doc || docId !== id) {
        let bytes = await storage("readonly", (s) => s.get(id));
        if (sheet?.id !== id) return;
        doc = await openDoc(bytes);
        docId = id;
      }
      await displayPage(index);
    } catch {
      fail("Could not open page. Please reimport the PDF.");
    }
  },
};
addEventListener("keydown", (e) => {
  if (
    e.repeat ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.target.matches("textarea,input,select") ||
    $("editor").open
  )
    return;
  let key = "awsedftgyhujk".indexOf(e.key.toLowerCase());
  if (key >= 0 && e.key.length === 1)
    hit(60 + key - (e.shiftKey ? 12 : 0), false);
});
