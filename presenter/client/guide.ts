// The guided stage (projector mode, the Demo step, any width): a full-window walkthrough of the Demo's
// attack, like a simple slide deck. One attack, then the fix (owner, 2026-11-30): the stage runs only the
// Demo's Vulnerable part, every step in order, then shows one closing fix slide (the Fix step's text on
// the left, the real vulnerable → fixed diff on the right; static, no pointer, no still), then a recap
// slide (the lesson's summaries: Vulnerability, Exploit, Fix over the whole card). Naive and Fixed
// stay on the lesson page. Each attack slide is one Demo fence: the narration on the left (who acts, the
// step's title, why, and the command as a read-only block) and one live view on the right, the Victim
// pane or the attacker terminal, never both (pane-layout.ts's stageLayout: both stay laid out, the
// other one hidden and inert, so the terminal stays connected), and a change of view is a short slide
// transition (changeView). Next performs one step through the
// lesson's own controls; Back only moves the view back. The server renders the stage as plain data
// (views/variant.ts, stageView); this module moves the step's real figure.cmd into the narration, so
// the real Send / Open in Victim / Run buttons are what acts (their figcaption is hidden by CSS), and
// calls the functions behind them. A victim step types its text into the page (victim-fill.ts) at the
// human pace (guide-pace.ts) while the pointer clicks the field and the button (guide-pointer.ts); a link
// is typed into the address bar first (address-typing.ts), then opened by Open in Victim's own code.
// A terminal step waits for the terminal's page (terminalReady), the pointer clicks into it, and Send's
// type mode types the command at the same pace and runs it; Esc (closeGuide) stops it before Enter. A
// victim-bot step shows no pointer, only a status line saying what the victim's browser does.
//
// Rules (owner): Back undoes nothing; a done step is never run twice; "Reset and replay to here" uses
// the existing Reset (its own confirmation) and then replays every step before the shown one. Back shows
// the step as it was: each step's view is kept as a still when it ends (stills.ts), and an earlier ended
// step shows its still with an "As it was" tag; the newest one shows the live view. Every lesson shares
// one terminal, so after the stage opens (and after a Reset) the first terminal step clears it before it
// types (clearTerminal, only then: a stage with no terminal step never touches the shared pane); a refused
// clear (a command still runs) leaves it.
//
// A breach chain's lesson (Task 3, P-F8), when the viewer's talk is that chain (chain-talk.ts): the stage opens on the
// chapter's slide (a layer over the card, like the recap) before the intro, and on the chain's last chapter Next on the
// recap shows the breach slide (P-F12: the one place Next or Space on the recap moves). The server renders the slides
// of every chain that holds the lesson, hidden; this module shows the talk's chain only, and nothing runs on either.
//
// Every run (a step, a replay) carries the session's token. Closing the stage (Exit, Escape, P,
// pagehide) or opening it again changes the token, so a run still in flight stops at its next await:
// it acts on no target, moves no figure, and its end is not recorded.
import { splitAddress, typeAddress } from "./address-typing.ts";
import { agendaInfo, moveLesson } from "./agenda-bar.ts";
import { announce } from "./announce.ts";
import { figureAttackerUrl, openAttackerFigure } from "./attacker-page.ts";
import { sendFigure, stopTerminalTyping } from "./copy.ts";
import { PACE, leadInMs, pauses, travelMs, typingDelays } from "./guide-pace.ts";
import { armLoad, perspectiveLabel, stagePlan, stepAnnouncement, stepWait, stepWaitSeconds, viewFor } from "./guide-plan.ts";
import type { GuideWhere, StageView } from "./guide-plan.ts";
import { clearOf, distanceTo, hidePointer, pointerAt, pointerGeometry, pointTo, restAt, restBeside, restInCorner } from "./guide-pointer.ts";
import type { Rect } from "./guide-pointer.ts";
import { back, busy, cleared, finished, initialState, next, onBreach, onChapter, onClosing, onSummary, replayNext, showsStill, startReplay, toBreach } from "./guide-state.ts";
import { talkChapter } from "./chain-talk.ts";
import type { TalkChapter } from "./chain-talk.ts";
import type { GuideState } from "./guide-state.ts";
import { stageLayout } from "./pane-layout.ts";
import { requestReset, resetRunning } from "./reset.ts";
import type { ResetOutcome } from "./reset.ts";
import { singleKeysOn } from "./shortcut-setting.ts";
import { captureStill, clearStills, flashTerminal, hasStill, hideFlash, hideStill, initStills, showStill } from "./stills.ts";
import { setMode } from "./switch.ts";
import { frameOrigin } from "./victim-address.ts";
import { partAt } from "./presenter-channel.ts";
import { openPresenterWindowFromLesson } from "./presenter-window.ts";
import type { ChannelCommand, StageInfo } from "./presenter-channel.ts";
import { fillReasonText, fillVictim, stopFill } from "./victim-fill.ts";
import { HIGHLIGHT_WAIT_MS, highlightVictim } from "./victim-highlight.ts";
import { figureLinkUrl, openLinkFigure } from "./victim-link.ts";
import { actionLabel, runFigure } from "./victim-run.ts";
import { clearTerminal } from "./terminal-clear.ts";
import { terminalReady } from "./terminal-frame.ts";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

interface StepData {
  li: HTMLLIElement;
  /** 0-based index of the step's figure.cmd in the deck. */
  figure: number;
  where: GuideWhere;
  mode: Mode;
  section: string;
  caption: string;
  field?: string | undefined;
  submit?: string | undefined;
  /** The text the room should notice once the step is done (guide-<n>-highlight). */
  highlight?: string | undefined;
  /** Seconds this step's answer may take (guide-<n>-wait), in place of the stage's usual waits; undefined: those. */
  wait?: number | undefined;
  text: string;
}

interface Parts {
  root: HTMLElement;
  start: HTMLButtonElement;
  /** Beside the button: why the stage can't open. */
  startStatus: HTMLElement | null;
  deck: HTMLElement;
  intro: HTMLElement;
  count: HTMLElement;
  live: HTMLElement;
  next: HTMLButtonElement;
  back: HTMLButtonElement;
  replay: HTMLButtonElement;
  exit: HTMLButtonElement;
  more: HTMLButtonElement;
  menu: HTMLElement;
  pills: HTMLElement[];
  /** The fix slide: its narration, and its diff in the right-hand box. */
  fixNarration: HTMLElement;
  fixCode: HTMLElement;
  /** The recap slide's layer over the card (every lesson has one: data-closing="2"). */
  summary: HTMLElement;
  /** Every chain's chapter slide and breach slide for this lesson (layers like the recap), all hidden at first. */
  chapters: HTMLElement[];
  breaches: HTMLElement[];
}

/** What the right-hand side shows: a live view, the fix slide's diff, or a layer over the whole card (the recap, a chain's slides). */
type Shown = StageView | "fix" | "summary" | "chapter" | "breach";

const PAGE_WAIT_MS = 5000;
const WHERES: readonly string[] = ["victim", "victim-link", "victim-mail", "victim-bot", "attacker-terminal", "attacker-web"];
const FIELDS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

let parts: Parts | null = null;
let steps: StepData[] = [];
let figures: HTMLElement[] = [];
const homes = new Map<HTMLElement, HTMLElement>();
let state: GuideState = initialState(0);
/** The talk's chapter this lesson is (read at open), and its two slides; null outside a chain talk. */
let chapterInfo: TalkChapter | null = null;
let chapterLayer: HTMLElement | null = null;
let breachLayer: HTMLElement | null = null;
const failures = new Map<number, string>();
/** A done step's status line when it isn't plain "Done" (a terminal command that still runs). */
const notes = new Map<number, string>();
let isOpen = false;
let replayAsked = false;
/** Counts view changes: a newer one supersedes a transition still running (see changeView). */
let turn = 0;
/** The session's run token: open and close change it, so a run of an earlier session stops (see the top). */
let session = 0;
/** The running step's own stop: closeGuide aborts it, so a pointer move or the address typing ends at once. */
let stepAbort: AbortController | null = null;
/** The step whose terminal highlight shows over the terminal now (stills.ts, flashTerminal); null when none. */
let flashing: number | null = null;
/** Changes on every endFlash: a screen read that started before a Reset, Back or close shows nothing. */
let flashGen = 0;

/** Ends the terminal highlight's overlay, if one shows. Once ended it never shows again for that run. */
function endFlash(): void {
  flashGen += 1;
  flashing = null;
  hideFlash();
}
/** The terminal still holds what ran before this presentation (or before its Reset): the next terminal step clears it. */
let terminalStale = false;
/** That clear: a terminal step types only once it has answered. */
let terminalCleared: Promise<void> = Promise.resolve();
/** Ends that clear (its retries too) when the stage closes or opens again: it belongs to one session. */
let clearAbort: AbortController | null = null;

function abortClear(): void {
  clearAbort?.abort();
  clearAbort = null;
}
/** The Demo's payload step (the deck's data-copy-figure): typed entirely at the human pace. */
let copyFigureIndex = -1;
const NOT_LOADED = "Not done: the page in the Victim pane didn't load.";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const isMode = (v: string | undefined): v is Mode => (MODES as readonly string[]).includes(v ?? "");

function currentMode(): string {
  return document.querySelector<HTMLElement>(".victim-panel[data-current-mode]")?.dataset["currentMode"] ?? "";
}

export function guideOpen(): boolean {
  return isOpen;
}

/** G: opens the stage as its button does; false where there is none (not the Demo step) or it is already open. */
export function openGuide(): boolean {
  if (!parts || isOpen) return false;
  open();
  return isOpen;
}

// ---- figures: moved into the shown step's slot, put back before their placeholder ------------------

function returnHome(fig: HTMLElement): void {
  const home = homes.get(fig);
  if (home && fig.nextSibling !== home) home.before(fig);
}

function placeFigure(index: number): void {
  figures.forEach((fig, i) => {
    if (i !== index) returnHome(fig);
  });
  const fig = figures[index];
  const slot = steps[index]?.li.querySelector<HTMLElement>("[data-guide-slot]");
  if (!fig || !slot) return;
  if (!homes.has(fig)) {
    const home = document.createElement("span");
    home.hidden = true;
    home.dataset["guideHome"] = "";
    fig.before(home);
    homes.set(fig, home);
  }
  if (fig.parentElement !== slot) slot.append(fig);
}

// ---- what the stage shows -------------------------------------------------------------------------

function statusText(i: number): string {
  switch (state.status[i]) {
    case "done":
      return notes.get(i) ?? "Done";
    case "running":
      return "Running…";
    case "failed":
      return failures.get(i) ?? "That didn't work.";
    default:
      return "";
  }
}

/** The intro shows the first step's view and section, so the first Next changes nothing but the narration. */
function shownStep(): StepData | undefined {
  return steps[state.index] ?? steps[0];
}

/** The right-hand side of the shown slide: the recap, the fix slide's diff, or the step's live view. */
function shownView(): Shown | null {
  if (onChapter(state)) return "chapter";
  if (onBreach(state)) return "breach";
  if (onSummary(state)) return "summary";
  if (onClosing(state)) return "fix";
  const s = shownStep();
  return s ? viewFor(s.where) : null;
}

const TRANSITION = "data-stage-transition";

/** One view at a time: the panel's layout follows the step. A new view starts with no pointer on it. */
function applyView(view: Shown): void {
  if (!parts) return;
  if (parts.root.dataset["stageView"] !== view) hidePointer();
  parts.root.dataset["stageView"] = view;
  stageLayout(view);
}

/**
 * A change of perspective is a slide transition (about 300 ms): <html data-stage-transition="out">
 * fades the card and the live view out to the left, then the view (and, with `swap`, the narration)
 * changes, then "in" brings them in from the right, and the attribute goes. The same view changes
 * nothing but calls `swap`; under reduced motion the change is instant, with no attribute. A newer
 * call supersedes a transition still running: the older one stops at its next wait.
 */
export async function changeView(to: Shown, reduced: boolean, swap?: () => void): Promise<void> {
  if (!parts) return;
  const html = document.documentElement;
  const mine = ++turn;
  if (parts.root.dataset["stageView"] === to || reduced) {
    html.removeAttribute(TRANSITION);
    applyView(to);
    swap?.();
    return;
  }
  html.setAttribute(TRANSITION, "out");
  await wait(PACE.transitionMs / 2);
  if (mine !== turn || !isOpen) return;
  applyView(to);
  swap?.();
  html.setAttribute(TRANSITION, "in");
  await wait(PACE.transitionMs / 2);
  if (mine !== turn) return;
  html.removeAttribute(TRANSITION);
}

/** Shows the current step: its narration, and its view (a slide transition when the view changes). */
async function present(reduced = reducedMotion()): Promise<void> {
  const view = shownView();
  showControls();
  if (view) await changeView(view, reduced, show);
  else show();
}

/** The count: the attack's steps plus the closing slides (the fix, and the recap when there is one). */
const total = () => steps.length + state.closing;

/** The count and the bar's buttons, at once (the narration may wait for a transition's middle). */
function showControls(): void {
  if (!parts) return;
  const i = state.index;
  // The chain's slides are outside the lesson's count (P-F8): they say where the talk is instead.
  parts.count.textContent = onChapter(state) && chapterInfo ? `Chapter ${chapterInfo.n} of ${chapterInfo.total}` : onBreach(state) ? "The breach" : `Step ${i + 1} / ${total()}`;
  // Back does nothing on the first slide: the chapter's, else the intro.
  parts.back.setAttribute("aria-disabled", String(back(state) === state));
  // Next too, wherever it does nothing (a step runs, the breach, the recap of a lesson's last slide).
  parts.next.setAttribute("aria-disabled", String(busy(state) || next(state).state === state));
  // Reset and replay is the lesson's own: not on its intro, the chapter slide or the breach.
  parts.replay.setAttribute("aria-disabled", String(busy(state) || i < 0 || onBreach(state)));
}

/** The victim bot's status over the Victim view: what the victim's browser is doing, until the run ends. */
function botStatus(text: string | null): void {
  const bot = parts?.root.querySelector<HTMLElement>("[data-stage-bot]");
  if (!bot) return;
  const token = ++botToken;
  if (text === null) {
    bot.hidden = true;
    bot.textContent = "";
    return;
  }
  // A status region is announced when its text changes while it is shown: show it empty first, and
  // set the words one frame later.
  bot.hidden = false;
  requestAnimationFrame(() => {
    if (token === botToken) bot.textContent = text;
  });
}
let botToken = 0;

function show(): void {
  if (!parts || !isOpen) return;
  const i = state.index;
  parts.intro.hidden = i !== -1;
  steps.forEach((s, j) => {
    s.li.hidden = j !== i;
    const line = s.li.querySelector<HTMLElement>("[data-guide-state]");
    if (line) {
      line.textContent = statusText(j);
      line.dataset["status"] = state.status[j] ?? "todo";
    }
  });
  // The fix slide: its narration and its diff (static: no figure, no pointer, no still). The recap: its layer,
  // over the whole card, whose narration and view are inert meanwhile (nothing under the layer takes focus).
  const summary = onSummary(state);
  const fix = onClosing(state) && !summary;
  const chapter = onChapter(state);
  const breach = onBreach(state);
  // The layer over the whole card, if one shows: the recap, or the talk's chapter or breach slide.
  const layer = summary ? parts.summary : chapter ? chapterLayer : breach ? breachLayer : null;
  const focused = document.activeElement;
  parts.summary.hidden = !summary;
  for (const el of [...parts.chapters, ...parts.breaches]) el.hidden = el !== layer;
  for (const under of parts.root.querySelectorAll<HTMLElement>(".stage-narration, [data-stage-box]")) under.toggleAttribute("inert", layer !== null);
  const wasFix = !parts.fixCode.hidden;
  parts.fixNarration.hidden = !fix;
  parts.fixCode.hidden = !fix;
  if (fix && !wasFix) scrollToChange(parts.fixCode);
  if (i >= 0 && !onClosing(state) && !breach) placeFigure(i);
  else figures.forEach(returnHome);
  // Focus in a part that just hid (the fix's diff box, the narration, the recap) is not dropped on body: it goes to
  // the recap's layer when that shows, else to Next.
  const closingPart = focused instanceof HTMLElement && focused.closest("[data-stage-fix-code], [data-guide-fix], [data-guide-summary], [data-guide-chapter], [data-guide-breach]") !== null;
  if (closingPart && !(focused as HTMLElement).checkVisibility({ visibilityProperty: true })) {
    if (layer) layer.focus({ preventScroll: true });
    else parts.next.focus({ preventScroll: true });
  } else if (layer && focused instanceof HTMLElement && focused.closest(".stage-narration, [data-stage-box]")) {
    layer.focus({ preventScroll: true });
  }
  // The terminal highlight shows only on its own step, live: any other step, a still or a closing slide ends it.
  if (flashing !== null && (flashing !== i || onClosing(state) || showsStill(state))) endFlash();
  // An earlier ended step shows its still (if it has one); anything else shows the live view.
  if (showsStill(state)) showStill(i);
  else hideStill();
  const part = chapter ? "chapter" : breach ? "breach" : summary ? "summary" : fix ? "fix" : "attack";
  for (const pill of parts.pills) {
    if (pill.dataset["stagePill"] === part) pill.setAttribute("aria-current", "step");
    else pill.removeAttribute("aria-current");
  }
  // The compact part the bar shows where the pills are hidden (phones); the pills carry it elsewhere.
  const pos = parts.root.querySelector<HTMLElement>("[data-stage-modepos]");
  if (pos) pos.textContent = chapter && chapterInfo ? `Chapter ${chapterInfo.n}/${chapterInfo.total}` : breach ? "Breach" : summary ? "Recap" : fix ? "Fix" : `Attack · ${i + 1}/${total()}`;
  showControls();
  stageChanged();
}

/** The stage moved, a step's status changed, or it opened or closed: presenter-sync.ts posts the new state. */
function stageChanged(): void {
  document.dispatchEvent(new Event("presenter:stage-changed"));
}

/** Where the stage is, for the presenter window (never any lesson text); null while it is closed. */
export function stageInfo(): StageInfo | null {
  if (!isOpen) return null;
  const index = state.index;
  const all = total();
  const part = partAt(index, all);
  const status = part === "attack" ? (state.status[index] ?? "todo") : "none";
  return { index, total: all, part, status, busy: busy(state) };
}

/** A command from the presenter window, run exactly as the stage's own button or key: false while the stage is closed. */
export function guideCommand(command: ChannelCommand): boolean {
  if (!isOpen) return false;
  if (command === "next") pressNext();
  else if (command === "back") pressBack();
  else {
    setMenu(false);
    pressReplay();
  }
  return true;
}

/**
 * The fix slide opens its diff three lines above its first change of code (the server marks it
 * data-first-code: the header comments every mode file changes come before it), not at the file's top;
 * the whole diff stays scrollable.
 */
function scrollToChange(code: HTMLElement): void {
  const box = code.querySelector<HTMLElement>(".stage-fix-scroll");
  const first = box?.querySelector<HTMLElement>(".diff-line[data-first-code]") ?? box?.querySelector<HTMLElement>(".diff-line.del, .diff-line.add");
  if (!box || !first) return;
  requestAnimationFrame(() => {
    const top = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    const line = parseFloat(getComputedStyle(first).lineHeight) || first.getBoundingClientRect().height;
    box.scrollTop = Math.max(0, top - 3 * line);
  });
}

function speak(): void {
  if (!parts || !isOpen) return;
  if (onChapter(state) && chapterLayer && chapterInfo) {
    parts.live.textContent = `Chapter ${chapterInfo.n} of ${chapterInfo.total}. ${chapterLayer.querySelector(".stage-chain-title")?.textContent ?? ""}. Press Next for the lesson.`;
    return;
  }
  if (onBreach(state) && breachLayer) {
    parts.live.textContent = `The breach. ${breachLayer.querySelector(".stage-chain-title")?.textContent ?? ""}`;
    return;
  }
  if (onSummary(state)) {
    parts.live.textContent = `Step ${total()} of ${total()}. The recap. ${parts.summary.querySelector(".stage-summary-title")?.textContent ?? ""}`;
    return;
  }
  if (onClosing(state)) {
    parts.live.textContent = `Step ${steps.length + 1} of ${total()}. The fix. ${parts.fixNarration.querySelector(".guide-caption")?.textContent ?? ""}`;
    return;
  }
  const s = steps[state.index];
  const asItWas = showsStill(state) && hasStill(state.index) ? " Shown as it was at the end of that step." : "";
  parts.live.textContent = s ? `Step ${state.index + 1} of ${total()}. ${s.section !== "" ? `${s.section}. ` : ""}${s.caption}${asItWas}` : `${steps.length} steps, then the fix and a recap. Press Next to start.`;
}

// ---- performing one step --------------------------------------------------------------------------

/**
 * Waits until the page in the Victim frame has said where it is (after a src change or a submit), at
 * most `waitMs` (5 s, or the step's guide-<n>-wait). False when it never did. A step that needs the page (a mode switch, typing) fails then;
 * after a link or a submit the step has already acted, and a crafted link may open a raw response
 * (JSON, a file) that has no frame.js, so there the wait only paces the next step.
 */
async function pageReady(waitMs = PAGE_WAIT_MS): Promise<boolean> {
  const until = Date.now() + waitMs;
  // A navigation the page itself starts (a submit) clears the origin only at its next load: give it a moment.
  await wait(50);
  while (frameOrigin() === null && Date.now() < until) await wait(100);
  return frameOrigin() !== null;
}

/**
 * Listens for the next load of the Victim frame (a submit's answer) from now on; its `wait(ms)` waits at most that
 * long (5 s, or the step's guide-<n>-wait) from when it is called, after the typing and the submit (armLoad).
 */
function nextLoad(): ReturnType<typeof armLoad> | null {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  return frame ? armLoad(frame) : null;
}

/**
 * A victim step's keys at the human pace (guide-pace.ts): the first waits for the pointer to reach the
 * field and click it (leadInMs). frame.js refuses more than PACE.fillMaxTotalMs in all, so a payload
 * that would take longer at the human pace falls back to the long-text rule.
 */
function victimDelays(text: string, human: boolean, reduced: boolean): number[] {
  const make = (h: boolean) => {
    const d = typingDelays(text, { human: h, reducedMotion: reduced });
    if (d.length > 0) d[0] = leadInMs(reduced);
    return d;
  };
  const d = make(human);
  return d.reduce((s, n) => s + n, 0) <= PACE.fillMaxTotalMs ? d : make(false);
}

/** The visible part of the Victim pane's address bar, or null when it isn't shown (no target running). */
function addressRect(): Rect | null {
  const el = document.querySelector<HTMLElement>(".victim-address .address-url");
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
}

/** The Victim frame's box (the page the pointer rests on beside a field or the address bar). */
function victimPaneRect(): Rect | null {
  const r = document.querySelector<HTMLElement>("iframe[data-victim]")?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
}

/** The step aside after a typing click: a short move (PACE.stepAsideMs), a jump when reduced. */
const asideMs = (reduced: boolean) => (reduced ? 0 : PACE.stepAsideMs);

/** The terminal's box in the attacker view, or null when it isn't laid out. */
function terminalRect(): Rect | null {
  const r = document.querySelector<HTMLElement>(".pane-attacker .terminal-frame")?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
}

/**
 * Performs step i through the lesson's own controls. Returns whether it worked, or null when the
 * session ended meanwhile (the stage closed or opened again): then it stopped at that await and did
 * nothing more. A failure text is kept for the card.
 */
async function perform(i: number, replay: boolean, token: number): Promise<boolean | null> {
  const s = steps[i];
  const fig = figures[i];
  if (!s || !fig) return false;
  failures.delete(i);
  notes.delete(i);
  stepAbort?.abort();
  const stop = new AbortController();
  stepAbort = stop;
  const gone = () => token !== session || stop.signal.aborted;
  // A replay (and reduced motion) runs at the reduced pace: the pointer jumps and the text appears at once.
  const reduced = reducedMotion() || replay;
  const pace = pauses(reduced);
  const human = s.figure === copyFigureIndex;
  // A slow page (one a language model writes) gets the lesson's own wait for its answer.
  const pageMs = stepWait(s.wait, PAGE_WAIT_MS);
  // A step with nothing to click (the victim bot) shows no pointer.
  if (stagePlan(s.where, s.submit !== undefined).length === 0) hidePointer();
  const fail = (text: string): boolean => {
    failures.set(i, text);
    return false;
  };
  // A step of another section first switches the mode (no pointer: the stage shows one view).
  if (currentMode() !== s.mode) {
    if (!setMode(s.mode)) return fail("Couldn't switch the mode.");
    const ready = await pageReady(pageMs);
    if (gone()) return null;
    if (!ready) return fail(NOT_LOADED);
  }
  switch (s.where) {
    case "attacker-terminal": {
      const button = fig.querySelector<HTMLButtonElement>("button[data-send]");
      if (!button) return fail("This step has no Send button.");
      // The terminal shows every key only once its page has loaded (it stays connected after that).
      const ready = await terminalReady();
      if (gone()) return null;
      if (!ready) return fail("Not done: the terminal didn't connect.");
      // An earlier lesson's output is cleared before this one types (a refused clear leaves the terminal).
      await terminalCleared;
      if (gone()) return null;
      // As a person would: click into the terminal, then type. The click is a visual only; the keys
      // reach the shell through Send's type mode (keys.py types at the same pace as guide-pace.ts).
      const box = terminalRect();
      if (box) {
        await pointTo(box, "click", { reducedMotion: reduced, travelMs: travelMs(distanceTo(box), reduced), restMs: pace.restMs });
        if (gone()) return null;
        // Off the prompt it is about to type at: into the terminal's bottom-right corner.
        await restAt(restInCorner(box, pointerGeometry()), { reducedMotion: reduced, travelMs: asideMs(reduced) });
        if (gone()) return null;
        if (pace.clickToTypeMs > 0) await wait(pace.clickToTypeMs);
        if (gone()) return null;
      }
      // Typed key by key and run (Enter), so the room sees the command and its output.
      const out = await sendFigure(fig, button, { moveFocus: false, type: true, instant: reduced });
      if (gone()) return null;
      if (out.note !== null) notes.set(i, out.note);
      return out.sent ? true : fail(button.textContent ?? "Not sent.");
    }
    case "victim-link":
    case "victim-mail": // its Open in Victim is a victim-link's button (data-open-victim)
    case "attacker-web": {
      const attacker = s.where === "attacker-web";
      // As a person would: click the address bar and type the address (a visual only), then Enter,
      // which is Open in Victim's own code (it checks the URL again and loads the frame).
      const url = attacker ? figureAttackerUrl(fig) : figureLinkUrl(fig);
      const address = url === null ? null : splitAddress(url);
      const bar = address === null ? null : addressRect();
      if (address && bar) {
        await pointTo(bar, "click", { reducedMotion: reduced, travelMs: travelMs(distanceTo(bar), reduced), restMs: pace.restMs });
        if (gone()) return null;
        // Off the address it is about to type: just below the bar, in the Victim pane.
        const pane = victimPaneRect();
        if (pane) await restAt(restBeside(bar, pane, pointerGeometry()), { reducedMotion: reduced, travelMs: asideMs(reduced) });
        if (gone()) return null;
        if (pace.clickToTypeMs > 0) await wait(pace.clickToTypeMs);
        if (gone()) return null;
        // False only when stopped (then gone() is true) or the bar went away: the link still opens.
        await typeAddress({ ...address, delays: typingDelays(address.rest, { human, reducedMotion: reduced }), beforeEnterMs: pace.beforeEnterMs, signal: stop.signal });
        if (gone()) return null;
      }
      const opened = attacker ? openAttackerFigure(fig, null, { moveFocus: false }) : openLinkFigure(fig, null, { moveFocus: false });
      if (opened !== true) return fail(opened);
      await pageReady(pageMs); // see pageReady: a raw response never reports, and the link is open
      if (gone()) return null;
      return true;
    }
    case "victim-bot": {
      const button = fig.querySelector<HTMLButtonElement>("button[data-run-victim]");
      if (!button) return fail("This step has no Run button.");
      // Nothing to click: a calm status says what the victim's browser is doing until the run ends.
      hidePointer();
      botStatus(`${actionLabel(fig)}…`);
      let ran: boolean;
      try {
        ran = await runFigure(fig, button);
      } finally {
        if (!gone()) botStatus(null);
      }
      if (gone()) return null;
      return ran ? true : fail(fig.querySelector("[data-run-status]")?.textContent ?? "The victim couldn't do that.");
    }
    case "victim": {
      const ready = await pageReady(pageMs);
      if (gone()) return null;
      if (!ready) return fail(NOT_LOADED);
      // Listening before the submit, so its answer is never missed; the wait for it starts once the keys are typed.
      const loaded = s.submit !== undefined ? nextLoad() : null;
      // The page types the keys at the human pace and waits submitDelay before it presses the button;
      // meanwhile the pointer goes to the field, clicks it, steps aside, and after the last key goes to the button.
      // The page sets the timing (frame.js), the pointer follows it: delays[0] covers the pointer's
      // longest travel to the field, and submitDelay its longest travel to the button plus the rest.
      const delays = victimDelays(s.text, human, reduced);
      const typingMs = delays.reduce((sum, n) => sum + n, 0);
      const toSubmitMs = travelMs(PACE.travelFarPx, reduced);
      const submitDelay = s.submit !== undefined ? toSubmitMs + pace.restMs : undefined;
      // A fill the page refused (or that was replaced) never gets its button clicked by the pointer.
      let refused = false;
      const onFilling = (at: { field: Rect; submit: Rect | null }) => {
        const started = performance.now();
        void (async () => {
          await pointTo(at.field, "click", { reducedMotion: reduced, travelMs: travelMs(distanceTo(at.field), reduced), restMs: pace.restMs });
          if (gone() || refused) return;
          // Off the field before its first key (leadInMs counts the step aside), so the text stays in sight.
          const pane = victimPaneRect();
          if (pane) await restAt(restBeside(at.field, pane, pointerGeometry()), { reducedMotion: reduced, travelMs: asideMs(reduced) });
          if (gone() || refused || !at.submit || submitDelay === undefined) return;
          const left = typingMs - (performance.now() - started);
          if (left > 0) await wait(left);
          if (gone() || refused) return;
          // A refusal that arrives while the pointer is on its way to the button also cancels the click.
          await pointTo(at.submit, "click", { reducedMotion: reduced, travelMs: toSubmitMs, restMs: pace.restMs, skipClick: () => refused });
        })();
      };
      const r = await fillVictim({ field: s.field ?? "", value: s.text, submit: s.submit, delays, submitDelay, onFilling });
      if (!r.ok) refused = true;
      if (!r.ok || gone()) loaded?.cancel();
      if (gone()) return null;
      // Every refusal, a superseded fill included (its sentence is quiet), is a failed step with its sentence: Next is never blocked.
      if (!r.ok) return fail(fillReasonText(r.reason));
      if (loaded) await loaded.wait(pageMs);
      if (gone()) return null;
      return true;
    }
  }
}

/** Before a terminal step: clears what an earlier lesson (or the run before a Reset) left in the shared terminal, once. */
function clearStaleTerminal(i: number): void {
  if (!terminalStale || steps[i]?.where !== "attacker-terminal") return;
  terminalStale = false;
  abortClear();
  clearAbort = new AbortController();
  terminalCleared = clearTerminal({ signal: clearAbort.signal });
}

/**
 * After a Victim-view step that worked: asks the page to mark the step's highlight (frame.js), and records
 * on the step's item whether it showed (`data-highlight-state`, found or missing; the walk and the tests read
 * it). Not found changes nothing visible. A found mark under the pointer moves the pointer clear of it.
 * True when the mark shows. A terminal step's highlight is marked in a copy of the pane's screen (read once,
 * read-only) shown over the live terminal for a few seconds (stills.ts, flashTerminal).
 */
async function markResult(i: number, reduced: boolean): Promise<boolean> {
  const s = steps[i];
  if (!s || s.highlight === undefined) return false;
  if (viewFor(s.where) === "attacker") {
    const signal = stepAbort?.signal;
    const gen = flashGen;
    const res = await fetch("/api/terminal/screen", { cache: "no-store", ...(signal ? { signal } : {}) }).catch(() => null);
    const body: unknown = res?.ok ? await res.json().catch(() => null) : null;
    const text = typeof body === "object" && body !== null ? (body as { text?: unknown }).text : undefined;
    // A stop, Back or Reset meanwhile: nothing is shown or recorded for this run.
    if (signal?.aborted || gen !== flashGen) return false;
    // Only this step's output counts: the text after its own command line on the screen.
    const found = typeof text === "string" && flashTerminal(text, s.highlight, s.text.trim());
    if (found) flashing = i;
    s.li.dataset["highlightState"] = found ? "found" : "missing";
    return found;
  }
  const waitMs = stepWait(s.wait, HIGHLIGHT_WAIT_MS);
  const r = await highlightVictim(s.highlight, stepAbort ? { signal: stepAbort.signal, waitMs } : { waitMs });
  s.li.dataset["highlightState"] = r.found ? "found" : "missing";
  if (!r.found) return false;
  const at = pointerAt();
  const pane = victimPaneRect();
  const clear = at && pane ? clearOf(at, r.rect, pane, pointerGeometry()) : null;
  if (clear) await restAt(clear, { reducedMotion: reduced, travelMs: asideMs(reduced) });
  return true;
}

/** Forgets every step's highlight state (a new presentation, a Reset): a step marks again when it runs again. */
function clearHighlightStates(): void {
  endFlash();
  for (const s of steps) delete s.li.dataset["highlightState"];
}

/** Runs step i; false when the session ended meanwhile (nothing is recorded then). */
async function runStep(i: number, replay: boolean, token: number): Promise<boolean> {
  const reduced = reducedMotion() || replay;
  // Started before the slide turns to the terminal, so the old output is gone as soon as it can be.
  clearStaleTerminal(i);
  await present(reduced);
  if (token !== session) return false;
  speak();
  const ok = await perform(i, replay, token);
  if (ok === null || token !== session) return false;
  // The result the room should notice, marked in the page before the pause and the still (which keeps it).
  const marked = ok ? await markResult(i, reduced) : false;
  if (token !== session) return false;
  // A short pause before the step reports its end (and the next slide may turn), so the result is seen.
  await wait(pauses(reduced).afterActionMs);
  if (token !== session) return false;
  // The view as this step ended, for Back later. In the background: the next step need not wait, and a
  // Back that comes before it is kept shows the live view, then the still once it is (refreshStill).
  const view = viewFor(steps[i]!.where);
  const term = view === "attacker" && steps[i]!.highlight !== undefined;
  void captureStill(i, view, term ? steps[i]!.highlight : undefined, term ? steps[i]!.text.trim() : undefined, steps[i]!.wait).then((kept) => {
    if (kept && token === session) refreshStill(i);
  });
  state = finished(state, i, ok);
  show();
  // The outcome, for screen readers too: the card's status line is inside the stage's own region.
  if (parts) parts.live.textContent = stepAnnouncement(i + 1, statusText(i), marked ? steps[i]!.highlight : undefined);
  // Back to Next only when the presenter hasn't moved on meanwhile (focus on Next, or nowhere).
  const active = document.activeElement;
  if (parts && (active === null || active === document.body || active === parts.next)) parts.next.focus({ preventScroll: true });
  return true;
}

// ---- Next, Back, replay ---------------------------------------------------------------------------

/** ← and → while the stage is open (main.ts). */
export function guideStep(delta: -1 | 1): boolean {
  if (!isOpen) return false;
  if (delta === 1) void onNext();
  else onBack();
  return true;
}

async function onNext(): Promise<void> {
  const r = next(state);
  state = r.state;
  if (r.run === null) {
    void present();
    speak();
    return;
  }
  await runStep(r.run, false, session);
}

/** A still that has just been kept for step i shows at once when Back is already on that step. */
function refreshStill(i: number): void {
  if (isOpen && state.index === i && showsStill(state)) {
    showStill(i);
    speak();
  }
}

/** Back only moves (onto a step of the other view the slide turns too) and nothing runs: an earlier step shows its still. */
function onBack(): void {
  const before = state;
  state = back(state);
  if (state === before) return;
  void present();
  speak();
}

/** Back as its button does: nothing while it is disabled (a step is running, or the intro). */
function pressBack(): void {
  if (parts && parts.back.getAttribute("aria-disabled") !== "true") onBack();
}

/** Next as its button does: nothing while it is disabled (a step is running). */
function pressNext(): void {
  if (parts && parts.next.getAttribute("aria-disabled") !== "true") void onNext();
}

async function replay(): Promise<void> {
  const token = session;
  state = startReplay(state);
  for (;;) {
    const r = replayNext(state);
    state = r.state;
    if (r.run === null) break;
    if (!(await runStep(r.run, true, token))) return; // the stage closed: the replay ends here
    if (state.replayTo === null) break; // a failed step stopped the replay
  }
  // The step it lands on may use the other view: a replay turns at once.
  void present(true);
  speak();
}

/** The shown step's status line and the live region say `why` (a replay that didn't start). */
function sayOnCard(why: string): void {
  const line = steps[state.index]?.li.querySelector<HTMLElement>("[data-guide-state]");
  if (line) line.textContent = why;
  announce(why);
}

function pressReplay(): void {
  if (!parts || parts.replay.getAttribute("aria-disabled") === "true") return;
  // During a reset (one started from the Reset button, say) a press is not queued: the running
  // reset's end would otherwise start a replay nobody confirmed. It says so; press again after.
  if (resetRunning()) {
    sayOnCard("Already resetting. Press Reset and replay again when it has finished.");
    return;
  }
  replayAsked = true;
  requestReset();
}

function onReset(e: Event): void {
  if (!isOpen) return;
  const outcome = (e as CustomEvent<{ state: ResetOutcome }>).detail?.state;
  const asked = replayAsked;
  replayAsked = false;
  if (outcome === "done") {
    // The targets are back to their seed: nothing counts as done, except a step still running,
    // which only its own end may change (cleared keeps it). A replay never starts under a running step.
    // The stills show what is gone now: the server forgot them, and so does the stage.
    clearStills();
    clearHighlightStates();
    state = cleared(state);
    // Steps run again from here (a replay, or Next): the next terminal step starts on a clean terminal, so
    // the output of the run before the Reset doesn't show twice. Not under a running step: its output is new.
    if (!busy(state)) terminalStale = true;
    if (asked && !busy(state)) void replay();
    else {
      show();
      if (asked) sayOnCard("Not replayed: a step was still running. Press Reset and replay again.");
    }
    return;
  }
  // A reset that failed or met another one still reached the presenter, which forgot every still (and
  // the targets may be half reset): the stage forgets them too. Only a cancelled one changed nothing.
  if (outcome !== "cancelled") {
    clearStills();
    endFlash();
    show();
  }
  if (!asked) return;
  sayOnCard(outcome === "cancelled" ? "Not replayed: the reset was cancelled." : outcome === "busy" ? "Not replayed: a reset is already running." : "Not replayed: the reset failed.");
}

// ---- the bar's menu -------------------------------------------------------------------------------

function menuOpen(): boolean {
  return parts !== null && !parts.menu.hidden;
}

function setMenu(open: boolean, focusButton = false): void {
  if (!parts) return;
  parts.menu.hidden = !open;
  parts.more.setAttribute("aria-expanded", String(open));
  if (focusButton) parts.more.focus({ preventScroll: true });
}

// ---- open and close -------------------------------------------------------------------------------

function cannotOpen(why: string): void {
  if (parts?.startStatus) parts.startStatus.textContent = why;
}

function open(): void {
  if (!parts || isOpen || !document.documentElement.hasAttribute("data-projector")) return;
  // The deck has every Demo fence; the stage's steps are the attack's, each with its own figure.
  const all = [...parts.deck.querySelectorAll<HTMLElement>("figure.cmd")];
  if (steps.length === 0) return cannotOpen("The guided presentation can't start: this demo has no steps.");
  if (all.length !== Number(parts.root.dataset["fences"]) || steps.some((s) => !all[s.figure])) {
    return cannotOpen("The guided presentation can't start: the page's commands don't match its steps. Reload the page.");
  }
  figures = steps.map((s) => all[s.figure]!);
  if (parts.startStatus) parts.startStatus.textContent = "";
  session += 1;
  isOpen = true;
  // The talk's chain, if this lesson is its chapter (a stale marker or another talk: none): its slides, and the breach
  // on its last chapter.
  const id = document.querySelector<HTMLElement>("section.lesson[data-lesson]")?.dataset["lesson"];
  chapterInfo = id === undefined ? null : talkChapter(id);
  const mine = (el: HTMLElement, key: string) => chapterInfo !== null && el.dataset[key] === chapterInfo.chain.id;
  chapterLayer = parts.chapters.find((el) => mine(el, "guideChapter")) ?? null;
  breachLayer = chapterInfo !== null && chapterInfo.n === chapterInfo.total ? (parts.breaches.find((el) => mine(el, "guideBreach")) ?? null) : null;
  state = initialState(steps.length, 2, { chapter: chapterLayer !== null, breach: breachLayer !== null });
  failures.clear();
  notes.clear();
  clearStills();
  clearHighlightStates();
  // A fresh presentation starts with a clean terminal: the shared pane may hold another lesson's output.
  // Cleared by the first terminal step only, so a stage without one never wipes the shared pane.
  terminalStale = true;
  abortClear();
  terminalCleared = Promise.resolve();
  turn += 1;
  document.documentElement.removeAttribute(TRANSITION);
  botStatus(null);
  setMenu(false);
  document.documentElement.setAttribute("data-stage", "");
  parts.deck.hidden = true;
  parts.root.hidden = false;
  parts.start.setAttribute("aria-expanded", "true");
  showTalk();
  // The panes are laid out for the first step even under a chapter slide, so the intro changes nothing below it.
  if (steps[0]) applyView(viewFor(steps[0].where));
  const first = shownView();
  if (first) applyView(first);
  show();
  speak();
  parts.next.focus({ preventScroll: true });
}

/**
 * The talk, read once at open: "Lesson n of N" in the bar (hidden at 480 px and below), and the recap's Next lesson
 * (or End of the talk). Both stay hidden without a started agenda that lists this lesson.
 */
function showTalk(): void {
  if (!parts) return;
  const info = agendaInfo();
  const where = parts.root.querySelector<HTMLElement>("[data-stage-agenda]");
  const row = parts.root.querySelector<HTMLElement>("[data-guide-next-lesson-row]");
  const button = row?.querySelector<HTMLButtonElement>("button[data-guide-next-lesson]");
  if (where) {
    where.textContent = info === null ? "" : chapterInfo ? `Chapter ${chapterInfo.n} of ${chapterInfo.total}` : `Lesson ${info.position} of ${info.total}`;
    where.hidden = info === null;
  }
  if (row && button) {
    // In a chain: the next chapter, or on its last chapter the breach slide (P-F12).
    const open = info?.next?.kind === "open" ? info.next.title : null;
    button.textContent = breachLayer ? "The breach" : open !== null ? `${chapterInfo ? "Next chapter" : "Next lesson"}: ${open}` : "End of the talk";
    row.hidden = info === null;
  }
}

/**
 * N and the recap's Next lesson button: on a chain's last chapter, with the stage open and the breach slide not yet
 * shown, the next is the breach slide (P-F12, and T4-1 from any slide, so a stray N never skips the close); true then,
 * also while a step runs (nothing moves until it ends). Anywhere else false, and the caller moves to the next lesson
 * (on the breach slide that is the end of the talk).
 */
export function guideNextLesson(): boolean {
  if (!isOpen || !state.breach || onBreach(state)) return false;
  const before = state;
  state = toBreach(state);
  if (state !== before) {
    void present();
    speak();
  }
  return true;
}

export function closeGuide(): void {
  if (!parts || !isOpen) return;
  // Ends the session: a run in flight stops at its next await, and the page and terminal stop typing.
  session += 1;
  isOpen = false;
  replayAsked = false;
  stepAbort?.abort();
  stepAbort = null;
  stopFill();
  stopTerminalTyping();
  abortClear();
  clearStills();
  endFlash();
  for (const fig of figures) returnHome(fig);
  for (const home of homes.values()) home.remove();
  homes.clear();
  hidePointer();
  botStatus(null);
  setMenu(false);
  turn += 1;
  document.documentElement.removeAttribute(TRANSITION);
  parts.root.hidden = true;
  for (const el of [...parts.chapters, ...parts.breaches]) el.hidden = true;
  chapterInfo = null;
  chapterLayer = null;
  breachLayer = null;
  document.documentElement.removeAttribute("data-stage");
  stageLayout(null);
  parts.deck.hidden = false;
  parts.start.setAttribute("aria-expanded", "false");
  parts.live.textContent = "Guided presentation closed";
  parts.start.focus({ preventScroll: true });
  // main.ts: a projector mode that G turned on for the stage only goes off again.
  document.dispatchEvent(new Event("presenter:guide-closed"));
  stageChanged();
}

function readSteps(root: HTMLElement): StepData[] {
  const out: StepData[] = [];
  for (const li of root.querySelectorAll<HTMLLIElement>("li[data-guide-step]")) {
    const where = li.dataset["where"] ?? "";
    const mode = li.dataset["mode"];
    const figure = li.dataset["figure"] ?? "";
    if (!WHERES.includes(where) || !isMode(mode) || !/^\d+$/.test(figure)) return [];
    const label = li.querySelector<HTMLElement>(".guide-perspective");
    if (label) label.textContent = perspectiveLabel(where as GuideWhere);
    out.push({
      li,
      figure: Number(figure),
      where: where as GuideWhere,
      mode,
      section: li.querySelector(".guide-section")?.textContent ?? "",
      caption: li.dataset["caption"] ?? "",
      field: li.dataset["field"],
      submit: li.dataset["submit"],
      highlight: li.dataset["highlight"],
      wait: stepWaitSeconds(li.dataset["wait"]),
      text: "",
    });
  }
  return out;
}

// ---- the narration's fit: as large as the column allows -------------------------------------------

const FIT_MIN = 0.5;
const FIT_STEP = 0.05;

/**
 * Sets --fit on the narration (the CSS multiplies its type by it): 1 when the slide fits, stepped down
 * until it does, at most to 0.5 (the narration's padding and the command's height cap shrink with it; the command
 * and the why keep --fs-s). Run when what the narration holds or its size changes (a
 * ResizeObserver), and only then: changing --fit resizes the content too, and the key stops that loop.
 */
function initFit(root: HTMLElement): void {
  const narration = root.querySelector<HTMLElement>(".stage-narration");
  if (!narration || typeof ResizeObserver === "undefined") return;
  let key = "";
  const fit = () => {
    if (root.hidden) {
      key = "";
      return;
    }
    const shown = narration.querySelector<HTMLElement>("li[data-guide-step]:not([hidden])");
    const fix = narration.querySelector<HTMLElement>("[data-guide-fix]:not([hidden])");
    const now = [
      shown?.dataset["n"] ?? (fix ? "fix" : "intro"),
      shown?.querySelector("[data-guide-slot]")?.childElementCount ?? 0,
      shown?.querySelector("[data-guide-state]")?.textContent?.length ?? 0,
      narration.clientWidth,
      narration.clientHeight,
    ].join("|");
    if (now === key) return;
    key = now;
    let f = 1;
    narration.style.setProperty("--fit", "1");
    while (narration.scrollHeight > narration.clientHeight + 1 && f > FIT_MIN + 1e-9) {
      f = Math.max(FIT_MIN, f - FIT_STEP);
      narration.style.setProperty("--fit", f.toFixed(2));
    }
  };
  const observer = new ResizeObserver(fit);
  observer.observe(narration);
  for (const part of narration.children) observer.observe(part);
}

/** A key typed into a field or editable content is the field's. */
function inField(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || FIELDS.has(t.tagName));
}

/** The stage's own keys; registered before main.ts's onKey, which skips a key taken here. */
function onKey(e: KeyboardEvent): void {
  if (!isOpen || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "Escape") {
    // The Reset confirmation took it first (reset.ts); then the menu; then the stage.
    e.preventDefault();
    if (menuOpen()) setMenu(false, true);
    else closeGuide();
    return;
  }
  if (!singleKeysOn() || inField(e.target)) return;
  if (e.key === " " && !e.shiftKey) {
    // On a focused button or link Space is its own click: Next's is Next, and no other is a second one.
    if (e.target instanceof Element && e.target.closest("button, a[href], summary")) return;
    e.preventDefault();
    pressNext();
  } else if (e.key === "R" && e.shiftKey) {
    e.preventDefault();
    setMenu(false);
    pressReplay();
  }
}

/** A click on the stage's backdrop or the narration is Next; not on a control, the bar, or a text selection. */
function onStageClick(e: MouseEvent): void {
  if (!parts || !isOpen || e.button !== 0) return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t || t.closest("button, a[href], input, textarea, select, summary, label, .stage-bar")) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.toString().trim() !== "") return;
  if (t === parts.root || t.closest(".stage-narration") || t.classList.contains("stage-card")) pressNext();
}

export function initGuide(): void {
  const root = document.querySelector<HTMLElement>("[data-guide]");
  const start = document.querySelector<HTMLButtonElement>("[data-guide-start]");
  const deck = document.querySelector<HTMLElement>("[data-deck]");
  const q = <T extends HTMLElement>(sel: string) => root?.querySelector<T>(sel) ?? null;
  const intro = q<HTMLElement>("[data-guide-intro]");
  const count = q<HTMLElement>("[data-guide-count]");
  // Outside the stage, so it is still read when the stage hides (Exit).
  const live = document.querySelector<HTMLElement>("[data-guide-live]");
  const startStatus = document.querySelector<HTMLElement>("[data-guide-start-status]");
  const nextB = q<HTMLButtonElement>("button[data-guide-next]");
  const backB = q<HTMLButtonElement>("button[data-guide-back]");
  const replayB = q<HTMLButtonElement>("button[data-guide-replay]");
  const exit = q<HTMLButtonElement>("button[data-guide-exit]");
  const more = q<HTMLButtonElement>("button[data-stage-menu]");
  const menu = q<HTMLElement>("#stage-menu");
  const fixNarration = q<HTMLElement>("[data-guide-fix]");
  const fixCode = q<HTMLElement>("[data-stage-fix-code]");
  if (!root || !start || !deck || !intro || !count || !live || !nextB || !backB || !replayB || !exit || !more || !menu || !fixNarration || !fixCode) return;
  const pills = [...root.querySelectorAll<HTMLElement>("[data-stage-pill]")];
  // The recap, the second of the two closing slides every stage ends with.
  const summary = q<HTMLElement>("[data-guide-summary]");
  if (!summary) return;
  const chapters = [...root.querySelectorAll<HTMLElement>("[data-guide-chapter]")];
  const breaches = [...root.querySelectorAll<HTMLElement>("[data-guide-breach]")];
  parts = { root, start, startStatus, deck, intro, count, live, next: nextB, back: backB, replay: replayB, exit, more, menu, pills, fixNarration, fixCode, summary, chapters, breaches };
  steps = readSteps(root);
  // A step's text is its figure's code, as Copy and Send read it.
  const figs = [...deck.querySelectorAll<HTMLElement>("figure.cmd")];
  steps.forEach((s) => (s.text = (figs[s.figure]?.querySelector("code")?.textContent ?? "").replace(/\n+$/, "")));
  const copyAt = deck.dataset["copyFigure"];
  copyFigureIndex = copyAt !== undefined && /^\d+$/.test(copyAt) ? Number(copyAt) : -1;

  start.addEventListener("click", open);
  exit.addEventListener("click", closeGuide);
  nextB.addEventListener("click", pressNext);
  backB.addEventListener("click", pressBack);
  more.addEventListener("click", () => setMenu(!menuOpen()));
  replayB.addEventListener("click", () => {
    setMenu(false);
    pressReplay();
  });
  root.addEventListener("click", onStageClick);
  // The recap's Next lesson: the talk's next lesson, its Demo with the stage open (R6).
  q<HTMLButtonElement>("button[data-guide-next-lesson]")?.addEventListener("click", () => {
    if (!guideNextLesson()) moveLesson(1, true);
  });
  // The breach slide's End of the talk: the talk's end (the Agenda page), as Next lesson past the last one.
  for (const b of root.querySelectorAll<HTMLButtonElement>("button[data-guide-end-talk]")) b.addEventListener("click", () => moveLesson(1, true));
  // The presenter window on this lesson (R15): notes, the next step and the clock on the laptop.
  q<HTMLButtonElement>("button[data-guide-presenter-window]")?.addEventListener("click", () => {
    setMenu(false);
    openPresenterWindowFromLesson();
  });
  // Focus leaving the menu (Tab past it, a click elsewhere) closes it.
  more.parentElement?.addEventListener("focusout", (e) => {
    const to = e.relatedTarget;
    if (menuOpen() && !(to instanceof Node && more.parentElement?.contains(to))) setMenu(false);
  });
  initFit(root);
  initStills();
  // A click anywhere outside the menu closes it.
  document.addEventListener("click", (e) => {
    if (menuOpen() && !(e.target instanceof Element && e.target.closest(".stage-more"))) setMenu(false);
  });
  document.addEventListener("presenter:reset", onReset);
  document.addEventListener("keydown", onKey);
  // Projector mode off: the stage closes.
  new MutationObserver(() => {
    if (isOpen && !document.documentElement.hasAttribute("data-projector")) closeGuide();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-projector"] });
  window.addEventListener("pagehide", closeGuide);
}
