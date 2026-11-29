// Presenter client entry: wires the deck, the mode switch, copy/send, Open in Victim (links and attacker pages) and Run, the trace strip, the terminal frame, Reset,
// projector mode (with its top-bar lesson layout) and the keyboard shortcuts. Loaded as a module (deferred), so the DOM is ready.
import { announce } from "./announce.ts";
import { initAttackerPage } from "./attacker-page.ts";
import { copyCurrent, initCopy, toggleHint } from "./copy.ts";
import { goStep } from "./deck.ts";
import { initFrameProgress } from "./frame-progress.ts";
import { guideOpen, guideStep, initGuide, openGuide } from "./guide.ts";
import { initLessonBar, syncLessonBar } from "./lesson-bar.ts";
import { initReset, requestReset } from "./reset.ts";
import { readShortcutsOn, setSingleKeysOn, singleKeysOn, viewerStorage, writeShortcutsOn } from "./shortcut-setting.ts";
import { actionFor, shouldHandleShortcut } from "./shortcuts.ts";
import type { ShortcutAction } from "./shortcuts.ts";
import { initSeverity } from "./severity.ts";
import { initSwitch, setMode } from "./switch.ts";
import { initTerminalFrame } from "./terminal-frame.ts";
import { initTrace } from "./trace-panel.ts";
import { initVictimAddress } from "./victim-address.ts";
import { initPaneLayout } from "./pane-layout.ts";
import { initVictimLink } from "./victim-link.ts";
import { initVictimRun } from "./victim-run.ts";

const PROJECTOR_KEY = "owasptop10.projector";

function setProjector(on: boolean): void {
  document.documentElement.toggleAttribute("data-projector", on);
  for (const b of document.querySelectorAll("[data-projector-toggle]")) b.setAttribute("aria-pressed", String(on));
  syncLessonBar();
  try {
    localStorage.setItem(PROJECTOR_KEY, on ? "1" : "0");
  } catch {
    // storage blocked: projector mode just isn't remembered
  }
}

function initProjector(): void {
  let on = false;
  try {
    on = localStorage.getItem(PROJECTOR_KEY) === "1";
  } catch {
    on = false;
  }
  setProjector(on);
  for (const b of document.querySelectorAll("[data-projector-toggle]")) {
    b.addEventListener("click", () => setProjector(!document.documentElement.hasAttribute("data-projector")));
  }
}

function toggleProjector(): boolean {
  const on = !document.documentElement.hasAttribute("data-projector");
  setProjector(on);
  announce(on ? "Projector mode on" : "Projector mode off");
  return true;
}

/** G: the guided presentation, as its button opens it; projector mode comes on first, since the stage needs it. Nothing while it is open. */
function openGuideByKey(): boolean {
  if (guideOpen() || !document.querySelector("[data-guide-start]")) return false;
  if (!document.documentElement.hasAttribute("data-projector")) setProjector(true);
  return openGuide();
}

/** Turns the single-key shortcuts on or off: every switch follows, and aria-keyshortcuts only names live keys. */
function setSingleKeys(on: boolean, remember: boolean): void {
  setSingleKeysOn(on);
  for (const b of document.querySelectorAll("[data-shortcuts-toggle]")) b.setAttribute("aria-pressed", String(on));
  for (const el of document.querySelectorAll<HTMLElement>("[data-keyshortcuts]")) {
    const k = el.dataset["keyshortcuts"] ?? "";
    if (on) el.setAttribute("aria-keyshortcuts", k);
    else el.removeAttribute("aria-keyshortcuts");
  }
  if (remember) writeShortcutsOn(viewerStorage(), on);
}

function initShortcutsToggle(): void {
  setSingleKeys(readShortcutsOn(viewerStorage()), false);
  for (const b of document.querySelectorAll("[data-shortcuts-toggle]")) {
    b.addEventListener("click", () => {
      setSingleKeys(!singleKeysOn(), true);
      announce(singleKeysOn() ? "Single-key shortcuts on" : "Single-key shortcuts off");
    });
  }
}

function run(action: ShortcutAction): boolean {
  switch (action) {
    case "prev":
      return guideOpen() ? guideStep(-1) : goStep(-1);
    case "next":
      return guideOpen() ? guideStep(1) : goStep(1);
    case "mode-vulnerable":
      return setMode("vulnerable");
    case "mode-naive":
      return setMode("naive");
    case "mode-fixed":
      return setMode("fixed");
    case "reset":
      return requestReset();
    case "projector":
      return toggleProjector();
    case "hint":
      return toggleHint();
    case "copy":
      return copyCurrent();
    case "guide":
      return openGuideByKey();
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (!shouldHandleShortcut({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, target }, { singleKeys: singleKeysOn() })) return;
  // Arrow keys on a focused control (a link in the switch, a button) still move the deck; but
  // Shift+arrow belongs to text selection.
  if (e.shiftKey && e.key.startsWith("Arrow")) return;
  const action = actionFor(e.key);
  if (action && run(action)) e.preventDefault();
}

initLessonBar();
initProjector();
initShortcutsToggle();
initSwitch();
initSeverity();
initVictimAddress();
initFrameProgress();
initPaneLayout(viewerStorage());
initCopy();
initVictimLink();
initAttackerPage();
initVictimRun();
initTrace();
initTerminalFrame();
initReset();
// After initReset: Reset's Escape handler runs first, so Escape on its confirmation doesn't also close the guide.
// Before onKey: while the stage is open its own keys (Space, Shift+R, Escape) are taken there first,
// and onKey skips a key the stage took (defaultPrevented), so Shift+R is never also R's Reset.
initGuide();
document.addEventListener("keydown", onKey);
