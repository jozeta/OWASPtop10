// Presenter client entry: wires the deck, the mode switch, copy/send, Open in Victim (links and attacker pages) and Run, the trace strip, the terminal frame, Reset,
// projector mode (with its top-bar lesson layout) and the keyboard shortcuts. Loaded as a module (deferred), so the DOM is ready.
import { announce } from "./announce.ts";
import { initAgendaBar, moveLesson } from "./agenda-bar.ts";
import { initAgendaPage } from "./agenda-page.ts";
import { initChainStart } from "./chain-start.ts";
import { initAttackerPage } from "./attacker-page.ts";
import { copyCurrent, initCopy, toggleHint } from "./copy.ts";
import { goStep } from "./deck.ts";
import { initFrameProgress } from "./frame-progress.ts";
import { guideNextLesson, guideOpen, guideStep, initGuide, openGuide } from "./guide.ts";
import { handOffStage, takeHandOff } from "./guide-handoff.ts";
import { initLessonBar, syncLessonBar } from "./lesson-bar.ts";
import { initPresenterSync } from "./presenter-sync.ts";
import { initPresenterWindow, openPresenterWindowFromLesson } from "./presenter-window.ts";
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

/** True while projector mode is on only because G opened the stage: closing the stage turns it off again. */
let projectorForStage = false;

/** remember: false for the stage's own projector mode (G), which is never saved as the viewer's setting. */
function setProjector(on: boolean, remember = true): void {
  document.documentElement.toggleAttribute("data-projector", on);
  for (const b of document.querySelectorAll("[data-projector-toggle]")) b.setAttribute("aria-pressed", String(on));
  syncLessonBar();
  if (!remember) return;
  // The viewer chose (P or the button): that is the setting now, stage or not.
  projectorForStage = false;
  try {
    localStorage.setItem(PROJECTOR_KEY, on ? "1" : "0");
  } catch {
    // storage blocked: projector mode just isn't remembered
  }
}

/** The presenter window is the laptop's screen, never the projector's: no projector mode there, and P changes nothing. */
const onPresenterWindow = (): boolean => document.querySelector("section[data-presenter-window]") !== null;

function initProjector(): void {
  if (onPresenterWindow()) return;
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
  if (onPresenterWindow()) return false;
  const on = !document.documentElement.hasAttribute("data-projector");
  setProjector(on);
  announce(on ? "Projector mode on" : "Projector mode off");
  return true;
}

/**
 * G: the guided presentation. On the Demo step it opens as its button does; on another step of the
 * lesson it goes to the Demo (in the same mode) and opens there. Nothing while the stage is open.
 */
function openGuideByKey(): boolean {
  if (guideOpen()) return false;
  if (document.querySelector("[data-guide-start]")) return openStage();
  const demo = document.querySelector<HTMLAnchorElement>(".steps a[data-has-stage]");
  if (!demo || demo.getAttribute("aria-current") === "step") return false;
  handOffStage();
  location.assign(demo.href);
  return true;
}

/** The stage needs projector mode: G turns it on for the stage only, and closing the stage puts the viewer's setting back. */
function openStage(): boolean {
  if (!document.documentElement.hasAttribute("data-projector")) {
    setProjector(true, false);
    projectorForStage = true;
  }
  const opened = openGuide();
  if (!opened) stageClosed();
  return opened;
}

function stageClosed(): void {
  if (!projectorForStage) return;
  projectorForStage = false;
  setProjector(false, false);
  // The button that had focus is hidden again without projector mode.
  document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
}

/** On the Demo page after G on another step, or a talk's move from the stage: open the stage once. */
function openHandedOffStage(): void {
  if (takeHandOff() && document.querySelector("[data-guide-start]")) openStage();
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
    // Only on a lesson page (F2): moveLesson finds no lesson elsewhere and does nothing. On a chain's last recap the
    // next is the breach slide (P-F12).
    case "next-lesson":
      return guideNextLesson() || moveLesson(1);
    case "prev-lesson":
      return moveLesson(-1);
    case "presenter-window":
      return openPresenterWindowFromLesson();
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (!shouldHandleShortcut({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, target }, { singleKeys: singleKeysOn() })) return;
  // Arrow keys on a focused control (a link in the switch, a button) still move the deck; but
  // Shift+arrow belongs to text selection.
  if (e.shiftKey && e.key.startsWith("Arrow")) return;
  const action = actionFor(e.key, e.shiftKey);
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
initAgendaPage();
initAgendaBar();
initChainStart();
// After initReset: Reset's Escape handler runs first, so Escape on its confirmation doesn't also close the guide.
// Before onKey: while the stage is open its own keys (Space, Shift+R, Escape) are taken there first,
// and onKey skips a key the stage took (defaultPrevented), so Shift+R is never also R's Reset.
initGuide();
// After initGuide: the stage's pagehide (closeGuide) posts its closed state before this page's last, invisible one.
initPresenterSync();
// Before onKey: the presenter window takes its own ← →, Space and Shift+R first (F2).
initPresenterWindow();
document.addEventListener("presenter:guide-closed", stageClosed);
document.addEventListener("keydown", onKey);
openHandedOffStage();
