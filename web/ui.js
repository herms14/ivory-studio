// The page shell: one side panel at a time, and the More menu.
const uiWide = () => matchMedia("(min-width:1100px)").matches;
let uiOpen = "";
function uiPanel(name = "") {
  if (name === uiOpen) name = "";
  let from = uiOpen;
  uiOpen = name;
  $("side").hidden = !name;
  document.body.classList.toggle("withSide", !!name);
  for (let p of document.querySelectorAll("[data-panel]")) {
    p.hidden = p.dataset.panel !== name;
    if (!p.hidden) $("sideTitle").textContent = p.dataset.title;
  }
  for (let t of document.querySelectorAll("[data-tab]"))
    t.setAttribute("aria-expanded", t.dataset.tab === name);
  if (name === "coach") checkLocal();
  $("side").scrollTop = 0;
  try {
    localStorage.panel = name;
  } catch {}
  // Hand the focus back to the tab that opened the panel.
  if (!name && $("side").contains(document.activeElement))
    document.querySelector("[data-tab=" + from + "]").focus();
  if (!$("pdf").hidden && !inFocus()) paint();
}
function uiMenu(open = $("menu").hidden) {
  $("menu").hidden = !open;
  $("menuBtn").setAttribute("aria-expanded", open);
}
addEventListener("pointerdown", (e) => {
  if (!$("menu").hidden && !e.target.closest("#menu,#menuBtn")) uiMenu(false);
});
addEventListener("keydown", (e) => {
  if (
    e.key !== "Escape" ||
    document.querySelector("dialog[open]") ||
    inFocus() ||
    !$("horizon").hidden
  )
    return;
  if (!$("menu").hidden) {
    uiMenu(false);
    $("menuBtn").focus();
  } else if (uiOpen && !playing) uiPanel();
});
// On a phone the key moves from the bar at the foot into Setup.
const uiPhone = matchMedia("(max-width:900px)");
function uiKey() {
  uiPhone.matches
    ? $("flowPart").parentElement.before($("keyBox"))
    : $("tempo").after($("keyBox"));
}
uiPhone.onchange = uiKey;
addEventListener("DOMContentLoaded", () => {
  uiKey();
  $("menu").addEventListener("click", (e) => {
    if (e.target.closest("button")) uiMenu(false);
  });
  if (
    uiWide() &&
    localStorage.panel &&
    document.querySelector(
      '[data-tab="' + CSS.escape(localStorage.panel) + '"]',
    )
  )
    uiPanel(localStorage.panel);
});
