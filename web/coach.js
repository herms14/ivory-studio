const postLocal = async (path, data = {}) => {
  let r = await fetch(path, {
    method: "POST",
    headers: { "X-Ivory": "1", "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error("Request failed");
  return r.json();
};
function modelLabel(data) {
  if ("pairing" in data)
    $("pairTools").hidden = !data.pairing || location.hostname !== "127.0.0.1";
  $("localState").textContent = data.ready
    ? data.model +
      (data.vram
        ? " · " + (data.vram / 1073741824).toFixed(1) + " GiB GPU"
        : " · ready")
    : "Model offline";
}
async function checkLocal() {
  try {
    modelLabel(await (await fetch("/status")).json());
  } catch {
    $("localState").textContent = "PC offline";
  }
}
function excerpt() {
  let index = Math.min(at, seq.length - 1),
    e = seq[index],
    marks = e?.notes?.flatMap((n) => n.marks || []) || [];
  let spot = marks.find((m) => m[2] === pg)?.[3][0];
  let start = Math.max(0, index - 3),
    stop = Math.min(seq.length, index + 8);
  let data = seq
    .slice(start, stop)
    .map(
      (v, i) =>
        "Step " +
        (i + start + 1) +
        " " +
        explain(v) +
        " next attack after " +
        Number(v.beats.toFixed(3)) +
        " quarter beats" +
        (misses[start + i] ? " retries " + misses[start + i] : ""),
    )
    .join("\n");
  return {
    spot,
    passage:
      "Current step " +
      (index + 1) +
      ", quarter BPM " +
      $("bpm").value +
      ", correct " +
      good +
      ", retries " +
      wrong +
      ". Concert pitches. ♩ means quarter beats.\n" +
      (typeof takeFacts === "function" ? takeFacts() : "") +
      data,
  };
}
async function askCoach(mode) {
  let out = $("coachReply"),
    question = $("askText").value.trim();
  if (!seq.length) {
    out.textContent = "Choose a lesson or finish reading the score first.";
    return;
  }
  if (mode === "ask" && !question) {
    $("askText").focus();
    return;
  }
  let { spot, passage } = excerpt(),
    body = { mode, question, passage };
  if (mode === "review") {
    if ($("pdf").hidden || !img || displayed !== pg) {
      out.textContent = "Open My PDF and wait for a page to load.";
      return;
    }
    let w = Math.min(img.width, 1150),
      h = Math.min(img.height, 500);
    let cx = spot ? spot[0] * img.width : img.width / 2;
    let cy = spot
      ? spot[1] * img.height
      : (($("sheet").scrollTop + $("sheet").clientHeight / 2) * img.height) /
        $("score").clientHeight;
    let c = document.createElement("canvas");
    c.width = 700;
    c.height = Math.round((h * 700) / w);
    c.getContext("2d").drawImage(
      img,
      Math.max(0, Math.min(img.width - w, cx - w / 2)),
      Math.max(0, Math.min(img.height - h, cy - h / 2)),
      w,
      h,
      0,
      0,
      c.width,
      c.height,
    );
    body.image = c.toDataURL("image/jpeg", 0.91).split(",")[1];
    $("preview").src = "data:image/jpeg;base64," + body.image;
  }
  $("preview").hidden = mode !== "review";
  let title =
    (mode === "review"
      ? "Experimental visual check • The model misread staff positions in testing. Verify against the image.\n"
      : "") +
    "Step " +
    Math.min(at + 1, seq.length) +
    " · ";
  out.textContent = title + "Working on your PC…";
  let srcSeq = seq;
  $("actions").disabled = true;
  try {
    let result = await postLocal("/coach", body);
    modelLabel(result);
    out.textContent =
      srcSeq === seq
        ? title + (result.answer || "No response. Try a shorter question.")
        : "The piece changed. Ask again for this score.";
  } catch {
    out.textContent =
      "The local model did not respond. Check the PC and try again.";
  } finally {
    $("actions").disabled = false;
  }
}
async function pairDevice(disconnect = false) {
  let data = await postLocal(disconnect ? "/disconnect" : "/code");
  $("pairText").textContent = disconnect
    ? "All devices disconnected."
    : "Enter " +
      data.code +
      " in the browser on your other device within five minutes.";
}
addEventListener("DOMContentLoaded", () => {
  $("pairTools").hidden = location.hostname !== "127.0.0.1";
  $("localCoach").ontoggle = () => {
    if ($("localCoach").open) checkLocal();
  };
});
