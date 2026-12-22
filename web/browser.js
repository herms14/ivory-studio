const library = import("./pdf.min.mjs").then((m) => {
  m.GlobalWorkerOptions.workerSrc = "./pdf.worker.min.mjs";
  return m;
});
let doc, db, access;
function storage(mode, fn) {
  return new Promise((resolve, reject) => {
    let tx = db.transaction("pdf", mode),
      req = fn(tx.objectStore("pdf"));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
async function initBrowser() {
  let req = indexedDB.open("ivory", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("pdf");
  req.onsuccess = () => {
    db = req.result;
  };
  if (window.TabletMidi) TabletMidi.scan();
  else if (!navigator.requestMIDIAccess)
    statusMidi("Use Chrome or Edge for MIDI");
}
async function openDoc(bytes) {
  return (await library).getDocument({
    data: bytes.slice(0),
    isEvalSupported: false,
  }).promise;
}
async function loadFile(bytes) {
  try {
    if (bytes.byteLength > 50000000) throw Error();
    let next = await openDoc(bytes);
    await storage("readwrite", (s) => s.put(bytes, "current"));
    doc = next;
    imported(doc.numPages);
  } catch (e) {
    fail(
      "Cannot read this PDF. Use an unlocked PDF under 50 MB and allow local browser storage.",
    );
  }
}
async function sample() {
  if (pages && !confirm("Replace the saved PDF with the sample?")) return;
  stopPlay();
  await loadFile(await (await fetch("./sample.pdf")).arrayBuffer());
}
function bindMidi() {
  let inputs = Array.from(access.inputs.values()).filter(
    (i) => i.state === "connected",
  );
  statusMidi(inputs.length ? "MIDI · " + inputs[0].name : "Reconnect MIDI");
  for (let i of inputs)
    i.onmidimessage = ({ data }) => {
      if ((data[0] & 240) === 144 && data[2]) hit(data[1], true);
    };
}
const Bridge = {
  async scan() {
    if (window.TabletMidi) return TabletMidi.scan();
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
      if (f.files[0]) loadFile(await f.files[0].arrayBuffer());
    };
    f.click();
  },
  async page(index) {
    try {
      if (!doc)
        doc = await openDoc(await storage("readonly", (s) => s.get("current")));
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
