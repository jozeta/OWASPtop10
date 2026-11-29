// The guided presentation (projector mode, split layout, the Demo step): a walkthrough of the Demo
// where Next performs one step through the lesson's own controls, Back only moves the view back, and
// a decorative pointer travels to the control a step uses. The server renders the steps as plain
// data (views/variant.ts, guideView); this module moves the step's real figure.cmd into the guide
// card, so the real Send / Open in Victim / Run buttons are what acts, and calls the functions behind
// them. A victim step types its text into the page in the Victim pane (victim-fill.ts).
//
// Rules (owner): Back undoes nothing; a done step is never run twice; "Reset and replay to here" uses
// the existing Reset (its own confirmation) and then replays every step before the shown one.
import { announce } from "./announce.ts";
import { openAttackerFigure } from "./attacker-page.ts";
import { sendFigure } from "./copy.ts";
import { pointerPlan, typingMs } from "./guide-plan.ts";
import type { GuideWhere, Move, Spot } from "./guide-plan.ts";
import { hidePointer, pointTo } from "./guide-pointer.ts";
import { back, busy, cleared, finished, initialState, next, replayNext, startReplay } from "./guide-state.ts";
import type { GuideState } from "./guide-state.ts";
import { requestReset } from "./reset.ts";
import type { ResetOutcome } from "./reset.ts";
import { setMode } from "./switch.ts";
import { frameOrigin } from "./victim-address.ts";
import { fillReasonText, fillVictim } from "./victim-fill.ts";
import type { FillRect } from "./victim-fill.ts";
import { openLinkFigure } from "./victim-link.ts";
import { runFigure } from "./victim-run.ts";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

interface StepData {
  li: HTMLLIElement;
  where: GuideWhere;
  mode: Mode;
  section: string;
  caption: string;
  field?: string | undefined;
  submit?: string | undefined;
  text: string;
}

interface Parts {
  root: HTMLElement;
  start: HTMLButtonElement;
  deck: HTMLElement;
  intro: HTMLElement;
  count: HTMLElement;
  live: HTMLElement;
  next: HTMLButtonElement;
  back: HTMLButtonElement;
  replay: HTMLButtonElement;
  exit: HTMLButtonElement;
}

const PAGE_WAIT_MS = 5000;
const REPLAY_TRAVEL_MS = 250;
const WHERES: readonly string[] = ["victim", "victim-link", "victim-bot", "attacker-terminal", "attacker-web"];

let parts: Parts | null = null;
let steps: StepData[] = [];
let figures: HTMLElement[] = [];
const homes = new Map<HTMLElement, HTMLElement>();
let state: GuideState = initialState(0);
const failures = new Map<number, string>();
let isOpen = false;
let replayAsked = false;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const isMode = (v: string | undefined): v is Mode => (MODES as readonly string[]).includes(v ?? "");

function currentMode(): string {
  return document.querySelector<HTMLElement>(".victim-panel[data-current-mode]")?.dataset["currentMode"] ?? "";
}

export function guideOpen(): boolean {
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

// ---- what the card shows --------------------------------------------------------------------------

function statusText(i: number): string {
  switch (state.status[i]) {
    case "done":
      return "Done";
    case "running":
      return "Running…";
    case "failed":
      return failures.get(i) ?? "That didn't work.";
    default:
      return "";
  }
}

function show(): void {
  if (!parts) return;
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
  if (i >= 0) placeFigure(i);
  else figures.forEach(returnHome);
  parts.count.textContent = `Step ${i + 1} of ${steps.length}`;
  parts.back.setAttribute("aria-disabled", String(busy(state) || i < 0));
  parts.next.setAttribute("aria-disabled", String(busy(state)));
  parts.replay.setAttribute("aria-disabled", String(busy(state) || i < 0));
}

function speak(): void {
  if (!parts) return;
  const s = steps[state.index];
  parts.live.textContent = s ? `Step ${state.index + 1} of ${steps.length}. ${s.section !== "" ? `${s.section}. ` : ""}${s.caption}` : `${steps.length} steps. Press Next to start.`;
}

// ---- performing one step --------------------------------------------------------------------------

function rectOf(el: Element | null | undefined): DOMRect | null {
  return el ? el.getBoundingClientRect() : null;
}

function spotRect(spot: Spot, s: StepData, fig: HTMLElement): DOMRect | null {
  switch (spot) {
    case "switch":
      return rectOf(document.querySelector(`[data-switch] a[data-mode="${s.mode}"]`));
    case "send":
      return rectOf(fig.querySelector("button[data-send]"));
    case "open-link":
      return rectOf(fig.querySelector("button[data-open-victim]"));
    case "open-attacker":
      return rectOf(fig.querySelector("button[data-open-attacker]"));
    case "run":
      return rectOf(fig.querySelector("button[data-run-victim]"));
    case "run-status":
      return rectOf(fig.querySelector("[data-run-status]"));
    case "address":
      return rectOf(document.querySelector(".victim-address"));
    case "victim-frame":
      return rectOf(document.querySelector(".victim-frame"));
    case "terminal":
      return rectOf(document.querySelector(".terminal-frame"));
    default:
      return null;
  }
}

/** Waits until the page in the Victim frame has said where it is (after a src change or a submit), at most 5 s. */
async function pageReady(): Promise<void> {
  const until = Date.now() + PAGE_WAIT_MS;
  // A navigation the page itself starts (a submit) clears the origin only at its next load: give it a moment.
  await wait(50);
  while (frameOrigin() === null && Date.now() < until) await wait(100);
}

/** Waits for the next load of the Victim frame (a submit's answer), at most 5 s. */
function nextLoad(): Promise<void> {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  if (!frame) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      frame.removeEventListener("load", done);
      clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, PAGE_WAIT_MS);
    frame.addEventListener("load", done);
  });
}

async function move(m: Move, rect: DOMRect | FillRect | null, replay: boolean, ms?: number): Promise<void> {
  if (!rect) return;
  await pointTo(rect, m.gesture, { reducedMotion: reducedMotion(), ...(replay ? { travelMs: REPLAY_TRAVEL_MS } : {}), ...(ms !== undefined ? { typingMs: ms } : {}), ...(m.bubble !== undefined ? { bubble: m.bubble } : {}) });
}

/** Performs step i through the lesson's own controls. Returns whether it worked; a failure text is kept for the card. */
async function perform(i: number, replay: boolean): Promise<boolean> {
  const s = steps[i];
  const fig = figures[i];
  if (!s || !fig) return false;
  failures.delete(i);
  const fail = (text: string): boolean => {
    failures.set(i, text);
    return false;
  };
  const plan = pointerPlan(s.where, currentMode() !== s.mode, s.submit !== undefined);
  let fillRects: { field: FillRect; submit: FillRect | null } | null = null;
  for (const m of plan) {
    if (m.spot === "switch") {
      await move(m, spotRect("switch", s, fig), replay);
      if (!setMode(s.mode)) return fail("Couldn't switch the mode.");
      await pageReady();
      continue;
    }
    if (m.spot === "victim-field") {
      await pageReady();
      let filling: (r: { field: FillRect; submit: FillRect | null }) => void = () => {};
      const started = new Promise<{ field: FillRect; submit: FillRect | null }>((resolve) => (filling = resolve));
      const ms = typingMs(s.text, reducedMotion() || replay);
      const loaded = s.submit !== undefined ? nextLoad() : Promise.resolve();
      const result = fillVictim({ field: s.field ?? "", value: s.text, submit: s.submit, ms, onFilling: filling });
      const first = await Promise.race([started, result.then(() => null)]);
      if (first) {
        fillRects = first;
        await move(m, first.field, replay, ms);
      }
      const r = await result;
      if (!r.ok) return fail(fillReasonText(r.reason));
      if (s.submit !== undefined) await loaded;
      continue;
    }
    if (m.spot === "victim-submit") {
      await move(m, fillRects?.submit ?? null, replay);
      await pageReady();
      continue;
    }
    if (m.gesture === "click") {
      const rect = spotRect(m.spot, s, fig);
      if (m.spot === "send") {
        const button = fig.querySelector<HTMLButtonElement>("button[data-send]");
        if (!button) return fail("This step has no Send button.");
        await move(m, rect, replay);
        const sent = sendFigure(fig, button, { moveFocus: false });
        const terminal = plan.find((x) => x.spot === "terminal");
        if (terminal) void move(terminal, spotRect("terminal", s, fig), replay, 800);
        if (!(await sent)) return fail(button.textContent ?? "Not sent.");
        continue;
      }
      if (m.spot === "open-link" || m.spot === "open-attacker") {
        const button = fig.querySelector<HTMLButtonElement>(m.spot === "open-link" ? "button[data-open-victim]" : "button[data-open-attacker]");
        if (!button) return fail("This step has no Open in Victim button.");
        await move(m, rect, replay);
        const opened = m.spot === "open-link" ? openLinkFigure(fig, button, { moveFocus: false }) : openAttackerFigure(fig, button, { moveFocus: false });
        if (!opened) return fail(button.textContent ?? "Not opened.");
        await pageReady();
        continue;
      }
      if (m.spot === "run") {
        const button = fig.querySelector<HTMLButtonElement>("button[data-run-victim]");
        if (!button) return fail("This step has no Run button.");
        await move(m, rect, replay);
        if (!(await runFigure(fig, button))) return fail(fig.querySelector("[data-run-status]")?.textContent ?? "The victim couldn't do that.");
        continue;
      }
    }
    if (m.spot === "terminal") continue; // played alongside the Send
    await move(m, spotRect(m.spot, s, fig), replay);
  }
  return true;
}

async function runStep(i: number, replay: boolean): Promise<void> {
  show();
  speak();
  const ok = await perform(i, replay);
  state = finished(state, i, ok);
  show();
  parts?.next.focus({ preventScroll: true });
}

// ---- Next, Back, replay ---------------------------------------------------------------------------

/** ← and → while the guide is open (main.ts). */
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
    show();
    speak();
    return;
  }
  await runStep(r.run, false);
}

function onBack(): void {
  const before = state;
  state = back(state);
  if (state === before) return;
  show();
  speak();
  // The pointer only moves to the step's first control: nothing is sent.
  const s = steps[state.index];
  const fig = figures[state.index];
  if (s && fig) {
    const first = pointerPlan(s.where, false, s.submit !== undefined)[0];
    if (first) void move({ ...first, gesture: "move" }, spotRect(first.spot, s, fig), false);
  }
}

async function replay(): Promise<void> {
  state = startReplay(state);
  for (;;) {
    const r = replayNext(state);
    state = r.state;
    if (r.run === null) break;
    await runStep(r.run, true);
    if (state.replayTo === null) break; // a failed step stopped the replay
  }
  show();
  speak();
}

function onReset(e: Event): void {
  if (!isOpen) return;
  const outcome = (e as CustomEvent<{ state: ResetOutcome }>).detail?.state;
  const asked = replayAsked;
  replayAsked = false;
  if (outcome === "done") {
    state = cleared(state);
    if (asked) void replay();
    else show();
    return;
  }
  if (!asked) return;
  const line = steps[state.index]?.li.querySelector<HTMLElement>("[data-guide-state]");
  const why = outcome === "cancelled" ? "Not replayed: the reset was cancelled." : outcome === "busy" ? "Not replayed: a reset is already running." : "Not replayed: the reset failed.";
  if (line) line.textContent = why;
  announce(why);
}

// ---- open and close -------------------------------------------------------------------------------

function open(): void {
  if (!parts || isOpen || document.documentElement.dataset["lessonBar"] !== "split") return;
  figures = [...parts.deck.querySelectorAll<HTMLElement>("figure.cmd")];
  if (figures.length !== steps.length || steps.length === 0) return;
  isOpen = true;
  state = initialState(steps.length);
  failures.clear();
  parts.deck.hidden = true;
  parts.root.hidden = false;
  parts.start.setAttribute("aria-expanded", "true");
  show();
  speak();
  parts.next.focus({ preventScroll: true });
}

export function closeGuide(): void {
  if (!parts || !isOpen) return;
  isOpen = false;
  replayAsked = false;
  for (const fig of figures) returnHome(fig);
  for (const home of homes.values()) home.remove();
  homes.clear();
  hidePointer();
  parts.root.hidden = true;
  parts.deck.hidden = false;
  parts.start.setAttribute("aria-expanded", "false");
  parts.live.textContent = "";
  parts.start.focus({ preventScroll: true });
}

function readSteps(root: HTMLElement): StepData[] {
  const out: StepData[] = [];
  for (const li of root.querySelectorAll<HTMLLIElement>("li[data-guide-step]")) {
    const where = li.dataset["where"] ?? "";
    const mode = li.dataset["mode"];
    if (!WHERES.includes(where) || !isMode(mode)) return [];
    out.push({
      li,
      where: where as GuideWhere,
      mode,
      section: li.querySelector(".guide-section")?.textContent ?? "",
      caption: li.querySelector(".guide-caption")?.textContent ?? "",
      field: li.dataset["field"],
      submit: li.dataset["submit"],
      text: "",
    });
  }
  return out;
}

export function initGuide(): void {
  const root = document.querySelector<HTMLElement>("[data-guide]");
  const start = document.querySelector<HTMLButtonElement>("[data-guide-start]");
  const deck = document.querySelector<HTMLElement>("[data-deck]");
  const q = <T extends HTMLElement>(sel: string) => root?.querySelector<T>(sel) ?? null;
  const intro = q<HTMLElement>("[data-guide-intro]");
  const count = q<HTMLElement>("[data-guide-count]");
  const live = q<HTMLElement>("[data-guide-live]");
  const nextB = q<HTMLButtonElement>("button[data-guide-next]");
  const backB = q<HTMLButtonElement>("button[data-guide-back]");
  const replayB = q<HTMLButtonElement>("button[data-guide-replay]");
  const exit = q<HTMLButtonElement>("button[data-guide-exit]");
  if (!root || !start || !deck || !intro || !count || !live || !nextB || !backB || !replayB || !exit) return;
  parts = { root, start, deck, intro, count, live, next: nextB, back: backB, replay: replayB, exit };
  steps = readSteps(root);
  // A step's text is its figure's code, as Copy and Send read it.
  const figs = [...deck.querySelectorAll<HTMLElement>("figure.cmd")];
  steps.forEach((s, i) => (s.text = (figs[i]?.querySelector("code")?.textContent ?? "").replace(/\n+$/, "")));

  start.addEventListener("click", open);
  exit.addEventListener("click", closeGuide);
  nextB.addEventListener("click", () => {
    if (nextB.getAttribute("aria-disabled") !== "true") void onNext();
  });
  backB.addEventListener("click", () => {
    if (backB.getAttribute("aria-disabled") !== "true") onBack();
  });
  replayB.addEventListener("click", () => {
    if (replayB.getAttribute("aria-disabled") === "true") return;
    replayAsked = true;
    requestReset();
  });
  document.addEventListener("presenter:reset", onReset);
  // Escape closes the guide, unless something else (the Reset confirmation) already took it.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen && !e.defaultPrevented) {
      e.preventDefault();
      closeGuide();
    }
  });
  // Projector mode off, or a window too narrow for the split layout: the guide closes.
  new MutationObserver(() => {
    if (isOpen && document.documentElement.dataset["lessonBar"] !== "split") closeGuide();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lesson-bar"] });
  window.addEventListener("pagehide", closeGuide);
}
