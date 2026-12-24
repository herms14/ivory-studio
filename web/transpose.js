// Transposing: the Key menu beside the tempo moves the open piece to another key. Exercises and
// MusicXML move in the browser. A recording is written again and a PDF is engraved again by the PC.
// The original PDF is kept, so choosing its own key brings the first page back.
const keyPiece = () => {
  let i = $("piece").selectedIndex,
    rec = i === 5 ? sheet : i === 6 ? xmlSheet : null;
  return (
    rec || {
      seq: rawTiming || seq,
      shift: Number(localStorage["key" + i]) || 0,
      lesson: i,
    }
  );
};
let moving = false;
function keyMenu() {
  let p = keyPiece(),
    box = $("keyPick");
  $("keyBox").hidden = !p.seq?.length;
  if (!p.seq?.length) return;
  let all = p.seq.flatMap((e) => e.keys),
    low = Math.min(...all),
    high = Math.max(...all),
    now = p.shift || 0;
  box.replaceChildren(
    ...keyChoices(p).map((o) => {
      let k = Number(o.value);
      o.title = o.text;
      o.text =
        o.text.split(",")[0] +
        (k ? " " + (k > 0 ? "+" : "−") + Math.abs(k) : "");
      o.disabled = low + k - now < 21 || high + k - now > 108;
      return o;
    }),
  );
  box.value = now;
  box.disabled = moving;
}
const movedSeq = (list, by) =>
  list.map((e) => ({
    ...e,
    keys: e.keys.map((n) => n + by),
    fifths: (((((e.fifths || 0) + 7 * by + 5) % 12) + 12) % 12) - 5,
    ...(e.notes ? { notes: e.notes.map((n) => ({ ...n, n: n.n + by })) } : {}),
  }));
// Prints a scanned PDF in another key, always from the original. 0 brings the original back.
async function transposePdf(rec, shift) {
  let kept = rec.original
      ? await storage("readonly", (s) => s.get(rec.id + ":original"))
      : null,
    bytes = kept || (await storage("readonly", (s) => s.get(rec.id))),
    first = rec.original || { seq: rec.seq, pages: rec.pages };
  if (!bytes) throw Error("The original PDF is no longer in this browser.");
  if (shift) {
    let r = await fetch("/transpose", {
      method: "POST",
      headers: {
        "X-Ivory": "1",
        "X-Shift": String(shift),
        "X-Title": encodeURIComponent(rec.name),
      },
      body: bytes,
    });
    if (!r.ok)
      throw Error(
        r.status === 404
          ? "Restart Ivory Studio on the PC to transpose scores."
          : r.status === 503
            ? "Transposing a PDF needs Audiveris. See the local installation guide."
            : r.status === 413
              ? "This PDF is too large to transpose."
              : "The PC could not write this score in another key.",
      );
    let made = await r.json();
    if (made.error) throw Error(made.error);
    made.seq.forEach((e, i) =>
      e.notes.forEach((n, j) => {
        n.marks = made.marks[i + "." + j] || [];
      }),
    );
    if (!kept)
      await storage("readwrite", (s) => s.put(bytes, rec.id + ":original"));
    await storage("readwrite", (s) =>
      s.put(
        Uint8Array.from(atob(made.pdf), (c) => c.charCodeAt(0)).buffer,
        rec.id,
      ),
    );
    Object.assign(rec, {
      original: first,
      seq: made.seq,
      pages: made.pages,
      shift,
      page: 0,
    });
  } else if (rec.original) {
    await storage("readwrite", (s) => s.put(bytes, rec.id));
    Object.assign(rec, first, { shift: 0, page: 0 });
    delete rec.original;
    await saveSheet(rec);
    await storage("readwrite", (s) => s.delete(rec.id + ":original"));
  }
  await saveSheet(rec);
  if (docId === rec.id) {
    doc = null;
    docId = null;
  }
}
async function transposeTo(shift) {
  let p = keyPiece(),
    by = shift - (p.shift || 0);
  if (!by || moving || saving) {
    keyMenu();
    return;
  }
  let name = $("keyPick").selectedOptions[0].title.split(",")[0];
  stopPlay();
  if (p.lesson != null) {
    localStorage[id()] = JSON.stringify(movedSeq(p.seq, by));
    if (shift) localStorage["key" + p.lesson] = shift;
    else localStorage.removeItem("key" + p.lesson);
    loadPiece();
    say("Now in " + name + ".");
    return;
  }
  moving = saving = true;
  keyMenu();
  try {
    if (p.take) {
      say("Writing the sheet music in " + name + "…");
      if (!(await rewriteSheet(p, { easy: p.easy, shift })))
        throw Error(
          "The notes heard in this recording are no longer on the PC, so its key cannot change.",
        );
    } else if (p.kind === "pdf") {
      say(
        "Writing the sheet music in " +
          name +
          "… The first time can take a few minutes.",
      );
      await transposePdf(p, shift);
    } else {
      p.seq = movedSeq(p.seq, by);
      p.shift = shift;
      await saveSheet(p);
    }
    if (
      ((p.kind === "pdf" ? sheet : xmlSheet)?.id === p.id &&
        $("piece").selectedIndex === (p.kind === "pdf" ? 5 : 6)) ||
      p.take
    )
      openSheet(p);
    else sheetOptions();
    say("Now in " + name + ".");
  } catch (e) {
    say(
      e.message === "Failed to fetch"
        ? "The PC is offline, so the key could not be changed. Start Ivory Studio and try again."
        : e.message,
    );
  } finally {
    moving = saving = false;
    keyMenu();
  }
}
