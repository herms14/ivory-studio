// Listen to music: record or choose a solo piano recording, have the PC write it down, and open it
// as a score. Also sends piano notes to a connected digital piano so the instrument plays itself.
const heardRec = () => {
  let i = $("piece").selectedIndex,
    r = i === 5 ? sheet : i === 6 ? xmlSheet : null;
  return r?.take ? r : null;
};
const originalTake = () => heardRec()?.take || null;
// The page that writes itself: sound goes to the PC about once a second and changed pages come back.
const live = {
  job: null,
  async start(audio, source, job) {
    this.stop();
    let me = (this.job = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      parts: [],
      have: 0,
      busy: false,
      off: false,
    });
    $("liveSheet").replaceChildren();
    $("liveSheet").hidden = true;
    job.live = "The sheet appears here after a few seconds.";
    try {
      await audio.audioWorklet.addModule("tap.js");
    } catch {
      job.live = "";
      return;
    }
    if (this.job !== me) return;
    let tap = new AudioWorkletNode(audio, "tap", { numberOfOutputs: 1 }),
      quiet = audio.createGain();
    quiet.gain.value = 0;
    source.connect(tap).connect(quiet).connect(audio.destination);
    tap.port.onmessage = (e) => {
      if (!me.off) me.parts.push(e.data);
    };
    me.timer = setInterval(() => this.send(me, audio.sampleRate, job), 700);
  },
  async send(me, rate, job) {
    if (me.busy || me.off || !me.parts.length) return;
    me.busy = true;
    let parts = me.parts.splice(0, 300);
    try {
      let r = await fetch("/live", {
        method: "POST",
        headers: {
          "X-Ivory": "1",
          "X-Live": me.id,
          "X-Rate": String(rate),
          "X-Have": String(me.have),
        },
        body: new Blob(parts),
      });
      if (!r.ok) throw Object.assign(Error(), { final: true });
      let m = await r.json();
      if (me.off) return;
      if (m.gone || m.error) throw Object.assign(Error(), { final: true });
      if (m.version > me.have) {
        me.have = m.version;
        this.show(m);
        job.live =
          m.notes +
          " notes, " +
          m.bars +
          " bars, " +
          m.meter +
          ", " +
          m.tempo +
          " BPM so far.";
      }
    } catch (e) {
      if (e.final) {
        me.off = true;
        clearInterval(me.timer);
        job.live =
          "The live sheet stopped, but the recording is fine. The sheet is written when you stop.";
      } else me.parts.unshift(...parts);
    } finally {
      me.busy = false;
    }
  },
  show(m) {
    let box = $("liveSheet"),
      end =
        box.hidden || box.scrollHeight - box.scrollTop - box.clientHeight < 90;
    box.hidden = false;
    while (box.children.length < m.count)
      box.append(document.createElement("div"));
    while (box.children.length > m.count) box.lastChild.remove();
    for (let [k, svg] of Object.entries(m.pages))
      if (box.children[k]) box.children[k].innerHTML = svg;
    if (end) box.scrollTop = box.scrollHeight;
  },
  stop(tell) {
    let me = this.job;
    this.job = null;
    if (!me) return;
    me.off = true;
    clearInterval(me.timer);
    if (tell)
      fetch("/live", {
        method: "POST",
        headers: { "X-Ivory": "1", "X-Live": me.id, "X-End": "1" },
        body: "0",
      }).catch(() => {});
  },
};
// Recordings written by an older version are written again from the notes heard then.
const WRITING = 4;
async function freshen(rec) {
  if (
    !rec?.take ||
    (rec.version || 0) >= WRITING ||
    !/^audio-[0-9a-f]{64}$/.test(rec.id)
  )
    return false;
  try {
    return await rewriteSheet(rec, rec);
  } catch {
    return false;
  }
}
// Writes a recording again from the notes heard then: name, easy (plainer arrangement), shift (semitones).
async function rewriteSheet(rec, { name = rec.name, easy = false, shift = 0 }) {
  let r = await fetch("/rewrite", {
    method: "POST",
    headers: { "X-Ivory": "1" },
    body: JSON.stringify({
      id: rec.id.slice(6),
      easy: !!easy,
      shift: shift || 0,
    }),
  });
  if (!r.ok)
    throw Error(
      r.status === 422
        ? "Restart Ivory Studio on the PC to change the arrangement or key."
        : "The PC could not write the sheet music.",
    );
  let made = await r.json();
  if (!made.seq) return false;
  let next = await makeSheet({
    ...rec,
    name,
    easy: !!easy,
    shift: shift || 0,
    seq: made.seq,
    bpm: Math.max(30, Math.min(200, made.tempo)),
    take: made.take,
    version: made.version,
  });
  Object.assign(rec, next);
  return true;
}
// Key names by number of sharps (positive) or flats, major and its relative minor.
const KEYS = {
  "-5": "D♭ / B♭m",
  "-4": "A♭ / Fm",
  "-3": "E♭ / Cm",
  "-2": "B♭ / Gm",
  "-1": "F / Dm",
  0: "C / Am",
  1: "G / Em",
  2: "D / Bm",
  3: "A / F♯m",
  4: "E / C♯m",
  5: "B / G♯m",
  6: "F♯ / D♯m",
};
function keyChoices(rec) {
  let heard =
      (rec.seq.find((e) => e.fifths != null)?.fifths ?? 0) * 7 -
      (rec.shift || 0),
    out = [];
  for (let k = 6; k > -6; k--)
    out.push(
      new Option(
        KEYS[(((((heard + k) * 7 + 5) % 12) + 12) % 12) - 5] +
          (k
            ? ", " +
              Math.abs(k) +
              " semitone" +
              (Math.abs(k) === 1 ? "" : "s") +
              (k > 0 ? " higher" : " lower")
            : rec.take
              ? ", as played"
              : ", as written"),
        k,
      ),
    );
  return out;
}
// Engraves a heard piece. It then behaves like any PDF in the library, with every note's place known.
async function makeSheet(rec) {
  let r = await fetch("/engrave", {
    method: "POST",
    headers: { "X-Ivory": "1" },
    body: JSON.stringify({ title: rec.name, seq: rec.seq, tempo: rec.bpm }),
  });
  if (!r.ok)
    throw Error(
      r.status === 404
        ? "Restart Ivory Studio on the PC to add sheet music."
        : "The PC could not write the sheet music.",
    );
  let made = await r.json();
  if (made.error) throw Error(made.error);
  let bytes = Uint8Array.from(atob(made.pdf), (c) => c.charCodeAt(0)).buffer;
  rec.seq.forEach((e, i) =>
    e.notes.forEach((n, j) => {
      n.marks = made.marks[i + "." + j] || [];
    }),
  );
  await storage("readwrite", (s) => s.put(bytes, rec.id));
  rec.kind = "pdf";
  rec.pages = made.pages;
  rec.reader = Infinity;
  await saveSheet(rec);
  if (docId === rec.id) {
    doc = null;
    docId = null;
  }
  if (xmlSheet?.id === rec.id) {
    xmlSheet = null;
    localStorage.removeItem("sheet.xml");
  }
  return rec;
}
// Asks for the title, arrangement and key before a PDF is saved. Resolves to null when cancelled.
let saving = false; // one sheet is written at a time
function askTitle(rec) {
  if (saving || $("titleBox").open) return Promise.resolve(null);
  let box = $("titleBox"),
    field = $("titleField");
  field.value = rec.name;
  $("sheetEasy").value = rec.easy ? "1" : "";
  $("sheetKey").replaceChildren(...keyChoices(rec));
  $("sheetKey").value = rec.shift || 0;
  $("sheetHow").hidden = !/^audio-[0-9a-f]{64}$/.test(rec.id);
  return new Promise((done) => {
    // Not the close event: the browser can drop it when dialogs open and close in quick succession.
    $("titleForm").onsubmit = (e) =>
      done({
        name: title(field.value.trim() || rec.name),
        easy: !!$("sheetEasy").value,
        shift: Number($("sheetKey").value),
        save: e.submitter?.value !== "update",
      });
    box.oncancel = $("titleCancel").onclick = () => {
      done(null);
      box.close();
    };
    box.showModal();
    field.select();
  });
}
// The title is engraved on the first page, so any change means writing the sheet again.
const sheetChanged = (rec, want) =>
  want.name !== rec.name ||
  want.easy !== !!rec.easy ||
  want.shift !== (rec.shift || 0);
async function retitle(rec, want) {
  if (!sheetChanged(rec, want)) return;
  let old = rec.name,
    name = want.name;
  if (want.easy !== !!rec.easy || want.shift !== (rec.shift || 0)) {
    if (!(await rewriteSheet(rec, want)))
      throw Error(
        "The notes heard in this recording are no longer on the PC, so only its title can change.",
      );
  } else if (((rec.name = name), rec.kind === "pdf"))
    try {
      await makeSheet(rec);
    } catch (e) {
      rec.name = old;
      throw e;
    }
  let open = heardRec()?.id === rec.id;
  if (open) openSheet(rec);
  else sheetOptions();
}
// From the library: writes the sheet first if this recording has none yet.
async function exportPdf(rec, button) {
  let want = await askTitle(rec);
  if (!want) return;
  let text = button.textContent;
  saving = true;
  button.disabled = true;
  button.textContent = "Writing…";
  try {
    let better = await freshen(rec);
    if (better && heardRec()?.id === rec.id) openSheet(rec);
    await retitle(rec, want);
    if (rec.kind !== "pdf") {
      let open = heardRec()?.id === rec.id;
      await makeSheet(rec);
      if (open) openSheet(rec);
      else sheetOptions();
    }
    if (want.save) await downloadPdf(rec);
    button.textContent = want.save ? "Saved ✓" : "Updated ✓";
  } catch (e) {
    button.textContent =
      e.message === "Failed to fetch" ? "PC is offline" : "Could not save";
    if (e.message !== "Failed to fetch") say(e.message);
  } finally {
    saving = false;
  }
  setTimeout(() => {
    button.textContent = text;
    button.disabled = false;
    if ($("libraryBox").open) showLibrary();
  }, 2500);
}
async function savePdf() {
  let rec = heardRec();
  if (!rec) {
    if ($("piece").selectedIndex === 5 && sheet?.shift) {
      await downloadPdf(sheet);
      say("Saved as " + pdfName(sheet));
    }
    return;
  }
  if (await freshen(rec)) {
    openSheet(rec);
    say("The sheet music was improved.");
  }
  if (rec.kind !== "pdf") {
    $("flowPdf").disabled = true;
    $("flowPdf").textContent = "Writing…";
    try {
      openSheet(await makeSheet(rec));
      say(
        "Your sheet music is ready. Save it as a PDF, or practice from it here.",
      );
    } catch (e) {
      say(
        e.message === "Failed to fetch"
          ? "The PC is offline. Start Ivory Studio and try again."
          : e.message,
      );
      $("flowPdf").textContent = "Make sheet music";
    }
    $("flowPdf").disabled = false;
    return;
  }
  let want = await askTitle(rec);
  if (!want) return;
  saving = true;
  try {
    if (sheetChanged(rec, want)) say("Writing the sheet music…");
    await retitle(rec, want);
    if (want.save) await downloadPdf(rec);
    say(want.save ? "Saved as " + pdfName(rec) : "The sheet music is updated.");
  } catch (e) {
    say(
      e.message === "Failed to fetch"
        ? "The PC is offline, so the sheet music could not be changed. Start Ivory Studio and try again."
        : e.message,
    );
  } finally {
    saving = false;
  }
}
const pdfName = (rec) => rec.name.replace(/[\\/:*?"<>|]+/g, "-") + ".pdf";
async function downloadPdf(rec) {
  let bytes = await storage("readonly", (s) => s.get(rec.id)),
    a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  a.download = pdfName(rec);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const hearing = { rec: null, busy: false };
const HEAR_INTRO =
  "Record a solo piano piece, or choose a recording. The PC writes the sheet music while you record and finishes it when you stop. Up to 15 minutes.";
// Which input to use is remembered on this device and shared with the live microphone mode.
// Ids change when site data is cleared or a mic is replugged, so the name is kept too. With no
// choice made, the Wave:3 is used where it exists; other devices use their own default.
const DEFAULT_MIC = /elgato wave/i,
  micName = (t) => String(t || "").replace(/\(\d+- /, "(");
async function micInputs() {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) =>
        d.kind === "audioinput" && d.label && d.deviceId !== "communications",
    );
  } catch {
    return [];
  }
}
function pickMic(list) {
  let real = list.filter((d) => d.deviceId !== "default");
  return (
    list.find((d) => d.deviceId === localStorage.micId) ||
    real.find(
      (d) =>
        localStorage.micLabel &&
        micName(d.label) === micName(localStorage.micLabel),
    ) ||
    (localStorage.micId === "default"
      ? null
      : real.find((d) => DEFAULT_MIC.test(d.label))) ||
    null
  );
}
const micStream = (id) =>
  navigator.mediaDevices.getUserMedia({
    audio: {
      ...(id ? { deviceId: { exact: id } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
async function openMic() {
  let want = pickMic(await micInputs()),
    stream;
  try {
    stream = await micStream(want?.deviceId);
  } catch (e) {
    if (!want || e.name === "NotAllowedError") throw e;
    return micStream();
  }
  if (want) return stream;
  // Names are hidden until the first permission, so look again now that it is granted.
  want = pickMic(await micInputs());
  if (
    !want ||
    want.deviceId === stream.getAudioTracks()[0].getSettings?.().deviceId
  )
    return stream;
  try {
    let better = await micStream(want.deviceId);
    stream.getTracks().forEach((t) => t.stop());
    return better;
  } catch {
    return stream;
  }
}
async function listMics(current) {
  let list = await micInputs();
  $("listenMicRow").hidden = !list.length;
  $("listenMic").replaceChildren(
    ...list.map((d) => new Option(d.label, d.deviceId)),
  );
  let want = current || pickMic(list)?.deviceId || "default";
  if (list.some((d) => d.deviceId === want)) $("listenMic").value = want;
}
async function chooseMic(id) {
  localStorage.micId = id;
  localStorage.micLabel =
    id === "default" ? "" : $("listenMic").selectedOptions[0]?.text || "";
  // Switching while recording starts again on the new input.
  if (hearing.rec) {
    let job = hearing.rec;
    job.drop = job.again = true;
    job.recorder.stop();
  }
}
const SILENT = 6e-5;
function openListen() {
  stopPlay();
  render();
  listMics();
  if (!hearing.busy && !hearing.rec) listenState("idle", HEAR_INTRO);
  if (!$("listenBox").open) $("listenBox").showModal();
}
function listenState(state, text) {
  $("listenSay").textContent = text;
  if (state === "idle") {
    $("liveSheet").hidden = true;
    $("liveSheet").replaceChildren();
  }
  $("listenMeter").hidden = state === "idle";
  $("listenMeter").classList.toggle("busy", state === "busy");
  face(
    "listenRec",
    state === "recording" ? "stop" : "record",
    state === "recording" ? "Stop and write it down" : "Record",
  );
  $("listenRec").disabled = $("listenFile").disabled = state === "busy";
  if (state === "recording") $("listenFile").disabled = true;
  $("listenClose").textContent =
    state === "recording" ? "Discard" : state === "busy" ? "Hide" : "Close";
}
function closeListen() {
  if (hearing.rec) {
    hearing.rec.drop = true;
    hearing.rec.recorder.stop();
  }
  $("listenBox").close();
}
addEventListener("DOMContentLoaded", () =>
  $("listenBox").addEventListener("cancel", () => {
    if (hearing.rec) {
      hearing.rec.drop = true;
      hearing.rec.recorder.stop();
    }
  }),
);
async function toggleRecord() {
  if (hearing.rec) {
    hearing.rec.recorder.stop();
    return;
  }
  if (hearing.busy) return;
  let stream;
  try {
    stream = await openMic();
  } catch {
    listenState(
      "idle",
      "The microphone is blocked or missing. Allow it in the site settings, or choose an audio file.",
    );
    return;
  }
  let track = stream.getAudioTracks()[0],
    label = track.label;
  await listMics(track.getSettings?.().deviceId);
  let type = ["audio/webm;codecs=opus", "audio/mp4"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    ),
    recorder = new MediaRecorder(stream, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: 256000,
    });
  let audio = new AudioContext(),
    meter = audio.createAnalyser(),
    x = new Float32Array(2048),
    parts = [],
    began = performance.now(),
    loud = 0,
    top = 0,
    job = (hearing.rec = { recorder, drop: false });
  audio.resume().catch(() => {});
  let source = audio.createMediaStreamSource(stream);
  source.connect(meter);
  live.start(audio, source, job);
  let awake = null;
  navigator.wakeLock
    ?.request("screen")
    .then((w) => {
      if (hearing.rec === job) awake = w;
      else w.release();
    })
    .catch(() => {});
  recorder.ondataavailable = (e) => {
    if (e.data.size) parts.push(e.data);
  };
  recorder.onstop = async () => {
    hearing.rec = null;
    live.stop(true);
    awake?.release().catch(() => {});
    stream.getTracks().forEach((t) => t.stop());
    audio.close();
    if (job.again) {
      toggleRecord();
      return;
    }
    if (job.drop) {
      listenState("idle", HEAR_INTRO);
      return;
    }
    if (top < SILENT && audio.metered) {
      listenState(
        "idle",
        "No sound came from " +
          label +
          ". Choose another microphone above and record again.",
      );
      return;
    }
    if (performance.now() - began < 2500) {
      listenState("idle", "That was too short. Record at least a few seconds.");
      return;
    }
    hearAudio(
      await new Blob(parts, { type: recorder.mimeType }).arrayBuffer(),
      "Recording " +
        new Date().toLocaleString([], {
          dateStyle: "medium",
          timeStyle: "short",
        }),
    );
  };
  recorder.start(1000);
  let watch = () => {
    if (hearing.rec !== job) return;
    meter.getFloatTimeDomainData(x);
    let peak = 0;
    for (let v of x) peak = Math.max(peak, Math.abs(v));
    loud = Math.max(peak, loud * 0.93);
    top = Math.max(top, peak);
    audio.metered ||= audio.state === "running";
    let s = Math.floor((performance.now() - began) / 1000);
    $("listenMeter").firstElementChild.style.transform =
      "scaleX(" +
      Math.max(0, Math.min(1, 1 + Math.log10(loud + 1e-9) / 3.6)) +
      ")";
    let text =
      "Recording " +
      Math.floor(s / 60) +
      ":" +
      String(s % 60).padStart(2, "0") +
      (peak > 0.98
        ? ". Too loud: move the microphone back."
        : top < SILENT && s > 1
          ? ". Nothing is coming from " + label + ". Choose another microphone."
          : loud < 0.002 && s > 2
            ? ". Quiet, but usable. Closer to the music is better."
            : ". " + (job.live || "Stop when the music ends."));
    if ($("listenSay").textContent !== text) $("listenSay").textContent = text;
    if (s >= 900) recorder.stop();
    else setTimeout(watch, 60);
  };
  listenState("recording", "Recording…");
  watch();
}
function pickAudio() {
  let f = document.createElement("input");
  f.type = "file";
  f.accept = "audio/*,video/mp4,.flac,.ogg,.opus,.m4a";
  f.onchange = async () => {
    let file = f.files[0];
    if (!file) return;
    if (file.size > 100000000) {
      listenState("idle", "That file is over 100 MB. Use an MP3 or M4A copy.");
      return;
    }
    hearAudio(await file.arrayBuffer(), file.name.replace(/\.\w{2,5}$/, ""));
  };
  f.click();
}
async function hearAudio(data, name) {
  if (hearing.busy) return;
  let id = "audio-" + (await digest(data)),
    old = await getSheet(id);
  if (old?.seq?.length) {
    await freshen(old);
    if (old.take && old.kind !== "pdf") await makeSheet(old).catch(() => {});
    listenState("idle", HEAR_INTRO);
    $("listenBox").close();
    openSheet(old);
    say("Opened from your library. This recording was already written down.");
    return;
  }
  hearing.busy = true;
  let began = Date.now(),
    step = "sending to the PC";
  let show = () =>
    listenState(
      "busy",
      "Working on it: " +
        step +
        " (" +
        Math.round((Date.now() - began) / 1000) +
        " s). You can hide this and carry on.",
    );
  show();
  let poll = setInterval(async () => {
    show();
    try {
      let s = await (await fetch("/stats", { cache: "no-store" })).json();
      if (hearing.busy && s.job?.state === "reading" && s.job.step)
        step = s.job.step;
    } catch {}
  }, 1500);
  try {
    let r = await fetch("/listen", {
      method: "POST",
      headers: { "X-Ivory": "1" },
      body: data,
    });
    if (!r.ok)
      throw Error(
        r.status === 404
          ? "Restart Ivory Studio on the PC to add listening."
          : "The PC could not process that recording.",
      );
    let result = await r.json();
    if (result.error) throw Error(result.error);
    let rec = {
      id,
      kind: "xml",
      name: title(name),
      seq: result.seq,
      bpm: Math.max(30, Math.min(200, result.tempo)),
      take: result.take,
      version: result.version,
      stats: result.stats,
      added: Date.now(),
    };
    await saveSheet(rec);
    step = "writing the sheet music";
    show();
    let failed = "";
    try {
      await makeSheet(rec);
    } catch {
      failed =
        " The sheet music could not be written; press Make sheet music to try again.";
    }
    hearing.busy = false;
    listenState("idle", HEAR_INTRO);
    let text =
      "I heard " +
      result.take.length +
      " notes in " +
      result.meter +
      " at about " +
      result.tempo +
      " BPM." +
      (result.trimmed
        ? " I left out the last " +
          result.trimmed +
          " seconds, which came after the piece ended."
        : "") +
      failed;
    if (!playing) {
      $("listenBox").close();
      openSheet(rec);
      say(
        text +
          " Play the original to compare, or press Play along to learn it.",
      );
      $("flowHint").textContent =
        text +
        " Play the original to hear it back, or press Play along and learn it. Check the rhythm: it is harder to hear than the notes.";
    } else say(rec.name + " is ready in your library. " + text);
  } catch (e) {
    hearing.busy = false;
    listenState(
      "idle",
      e.message === "Failed to fetch"
        ? "The PC is offline. Start Ivory Studio and try again."
        : e.message,
    );
  } finally {
    clearInterval(poll);
  }
}
// ---- Your own piano as the speaker ----
// Note-offs are held here until due, because a queued MIDI message cannot be taken back.
const pianoOut = {
  port: null,
  held: [],
  sent: new Map(),
  freed: new Map(),
  timer: 0,
  refresh() {
    let list = [...(access?.outputs?.values() || [])].filter(
        (o) => o.state === "connected",
      ),
      pick = $("pianoPort"),
      want = localStorage.pianoPort || "";
    pick.replaceChildren(
      new Option("this device", ""),
      ...list.map((o) => new Option(o.name, o.name)),
    );
    if (!list.length) {
      let o = new Option("my piano (connect USB MIDI first)", "none");
      o.disabled = true;
      pick.add(o);
    }
    this.port = list.find((o) => o.name === want) || null;
    pick.value = this.port ? want : "";
  },
  choose(name) {
    this.stop();
    localStorage.pianoPort = name;
    this.refresh();
    if (this.port) {
      this.play({ currentTime: 0 }, null, 60, 0.05, 0.5, 0.6);
      say(
        "Piano notes now sound on " +
          name +
          ". You should have heard middle C from it.",
      );
    }
  },
  play(audio, dest, n, t, d, vel) {
    if (!this.port) return false;
    if (typeof mix !== "undefined" && mix && dest && dest === mix.piano) {
      if (!$("piano").checked) return true;
      vel *= Number($("pianoVol").value) / 85;
    }
    let v = Math.round(Math.max(1, Math.min(127, vel * 115)));
    if (vel <= 0) return true;
    let at =
      performance.now() +
      Math.max(0, (t - audio.currentTime + (audio.outputLatency || 0)) * 1000);
    // The same key again: lift it just before it is struck.
    this.held = this.held.filter((h) => {
      if (h.n !== n) return true;
      if (h.off > at - 12) this.send([128, n, 0], Math.max(h.on + 15, at - 12));
      else this.send([128, n, 0], h.off);
      return false;
    });
    // A release already on its way must not cut the new note.
    at = Math.max(at, (this.freed.get(n) ?? -9) + 3);
    this.send([144, n, v], at);
    this.held.push({ n, on: at, off: at + Math.max(40, d * 1000) });
    this.sent.set(n, at);
    if (!this.timer) this.timer = setInterval(() => this.lift(), 12);
    return true;
  },
  send(m, at) {
    if (m[0] === 128) this.freed.set(m[1], at);
    try {
      this.port.send(m, at);
    } catch {
      this.port = null;
      $("pianoPort").value = "";
      say(
        "The piano was disconnected. Piano notes sound on this device again.",
      );
    }
  },
  lift() {
    let now = performance.now();
    this.held = this.held.filter((h) => {
      if (h.off > now + 20) return true;
      if (this.port) this.send([128, h.n, 0], h.off);
      return false;
    });
    if (!this.held.length) {
      clearInterval(this.timer);
      this.timer = 0;
    }
  },
  // Attacks are queued up to 0.3 s ahead, so lift every key now and again once those have sounded.
  stop() {
    if (!this.held.length) return;
    let now = performance.now();
    if (this.port)
      for (let h of this.held) {
        if (!this.port) break;
        this.send([128, h.n, 0], now);
        if (h.on > now) this.send([128, h.n, 0], h.on + 30);
      }
    this.held = [];
  },
  // Some pianos report back the notes they are sent.
  echo(n) {
    let at = this.sent.get(n);
    return !!this.port && at != null && Math.abs(performance.now() - at) < 45;
  },
};
addEventListener("DOMContentLoaded", () => pianoOut.refresh());
