// "Back shows the step as it was" (owner): at the end of each guided step the stage keeps a still of
// its view, and Back onto an earlier step shows that still with an "As it was" tag. Nothing re-runs and
// nothing is undone; the newest ended step shows the live view (guide-state.ts, showsStill).
//
// - The terminal: the pane's text from GET /api/terminal/screen (keys.py's read-only capture-pane), drawn
//   in the terminal's look from its SGR colours (ansi.ts), with spans and textContent only.
// - The Victim pane: the page's own frame.js serialises it on `nordvik:snapshot` (posted to the frame's
//   exact current origin, answered only from that frame and origin); this page posts the markup to
//   POST /api/snapshot, which checks it again and keeps it under a random id, and shows it in an
//   `<iframe sandbox="">` loading /api/snapshot/<id> (sandboxed, script-less, from the presenter's own
//   origin). This page never inserts that markup anywhere: it holds it only to pass it on.
//
// A still that is missing (an older step, a refused request, a page without frame.js) means the live
// view, with no tag. Reset and closing the stage forget them all (the server forgets them on Reset).
import { parseAnsi } from "./ansi.ts";
import { markRuns, renderRuns } from "./term-highlight.ts";
import { stepWait } from "./guide-plan.ts";
import type { StageView } from "./guide-plan.ts";
import { frameOrigin } from "./victim-address.ts";
import { PAGE_ID } from "./page-id.ts";

type Still = { kind: "victim"; id: string; address: string } | { kind: "terminal"; text: string; highlight?: string | undefined; command?: string | undefined };

const SNAPSHOT_WAIT_MS = 3000;
/** frame.js and the server cap a page at 512 KiB of UTF-8, so no more characters than that are passed on. */
const MAX_SNAPSHOT_CHARS = 512 * 1024;
const ID = /^[A-Za-z0-9_-]{32}$/;
const TAG = "As it was";
/** How long a terminal highlight shows over the live terminal, then its fade (instant under reduced motion). */
export const TERM_HIGHLIGHT_MS = 6000;
export const TERM_FADE_MS = 400;

const stills = new Map<number, Still>();
/** Changes on clearStills: a capture that started before it is not kept. */
let generation = 0;
let counter = 0;

interface Parts {
  victimFrame: HTMLIFrameElement;
  victimTag: HTMLElement;
  terminal: HTMLElement;
  terminalText: HTMLElement;
  terminalTag: HTMLElement;
  /** The terminal highlight's overlay: its own element, so hideStill never touches it (R12). */
  flash: HTMLElement;
  flashText: HTMLElement;
}
let parts: Parts | null = null;
/** The address bar's live text while a Victim still shows its own; null when the bar shows the live one. */
let liveAddress: { live: string; shown: string } | null = null;

function tag(): HTMLElement {
  const p = document.createElement("p");
  p.className = "still-tag";
  p.dataset["stillTag"] = "";
  p.textContent = TAG;
  p.hidden = true;
  return p;
}

/** Adds the still views (hidden) over the Victim frame and the terminal. Once, for a page with a stage. */
export function initStills(): void {
  const victimBox = document.querySelector<HTMLElement>(".victim-panel .victim-frame");
  const terminalBox = document.querySelector<HTMLElement>(".victim-panel .terminal-frame");
  if (parts || !victimBox || !terminalBox) return;
  const victimFrame = document.createElement("iframe");
  // No allow flags at all: no scripts, no forms, no navigation of anything, an opaque origin.
  victimFrame.setAttribute("sandbox", "");
  victimFrame.className = "still-frame";
  victimFrame.dataset["stillFrame"] = "";
  victimFrame.title = "The Victim pane as it was at the end of this step (a still picture)";
  victimFrame.tabIndex = -1;
  victimFrame.referrerPolicy = "no-referrer";
  victimFrame.hidden = true;
  const victimTag = tag();
  victimBox.append(victimFrame, victimTag);
  const terminal = document.createElement("div");
  terminal.className = "still-terminal";
  terminal.dataset["stillTerminal"] = "";
  terminal.hidden = true;
  const terminalText = document.createElement("pre");
  terminalText.setAttribute("aria-label", "The terminal as it was at the end of this step");
  terminal.append(terminalText);
  const terminalTag = tag();
  // The highlight's overlay: a marked copy of the screen over the live terminal for a few seconds. Decoration
  // (the live region says "Look at: …"), so hidden from assistive technology; no tag: it is the live view.
  const flash = document.createElement("div");
  flash.className = "still-terminal term-highlight";
  flash.dataset["termHighlight"] = "";
  flash.setAttribute("aria-hidden", "true");
  flash.hidden = true;
  const flashText = document.createElement("pre");
  flash.append(flashText);
  terminalBox.append(terminal, terminalTag, flash);
  parts = { victimFrame, victimTag, terminal, terminalText, terminalTag, flash, flashText };
}

/** Forgets every still and shows the live views (Reset, opening and closing the stage). */
export function clearStills(): void {
  generation += 1;
  stills.clear();
  hideStill();
}

/** Whether step `index` has a still kept (the live region says so before the slide has turned). */
export function hasStill(index: number): boolean {
  return stills.has(index);
}

/** Asks the page in the Victim pane for its snapshot: the markup, or null (refused, no page, no answer in `waitMs`, 3 s by default). */
function askSnapshot(waitMs = SNAPSHOT_WAIT_MS): Promise<string | null> {
  const target = document.querySelector<HTMLIFrameElement>("iframe[data-victim]")?.contentWindow ?? null;
  const origin = frameOrigin();
  if (!target || origin === null) return Promise.resolve(null);
  counter += 1;
  const id = `snap-${counter}`;
  return new Promise((resolve) => {
    const end = (html: string | null) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(html);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== target || e.origin !== origin) return;
      const d: unknown = e.data;
      if (typeof d !== "object" || d === null || (d as { id?: unknown }).id !== id) return;
      const { type, html } = d as { type?: unknown; html?: unknown };
      if (type === "nordvik:snapshot") end(typeof html === "string" && html.length <= MAX_SNAPSHOT_CHARS ? html : null);
      else if (type === "nordvik:snapshot-refused") end(null);
    };
    const timer = window.setTimeout(() => end(null), waitMs);
    window.addEventListener("message", onMessage);
    target.postMessage({ type: "nordvik:snapshot", id }, origin);
  });
}

async function json(r: Response | null): Promise<Record<string, unknown> | null> {
  if (!r?.ok) return null;
  const body: unknown = await r.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
}

/**
 * Keeps a still of `view` as step `index` ended (a newer one for the step replaces it). Resolves with
 * whether one was kept; never throws. Not kept when the stills were cleared meanwhile. `waitSeconds` (the
 * step's guide-<n>-wait) replaces the snapshot's usual wait for a page that answers slowly.
 */
export async function captureStill(index: number, view: StageView, highlight?: string, command?: string, waitSeconds?: number): Promise<boolean> {
  const gen = generation;
  if (view === "attacker") {
    const body = await json(await fetch("/api/terminal/screen", { cache: "no-store" }).catch(() => null));
    const text = body?.["text"];
    if (typeof text !== "string" || gen !== generation) return false;
    stills.set(index, { kind: "terminal", text, highlight, command });
    return true;
  }
  const variant = document.querySelector<HTMLElement>("iframe[data-victim]")?.dataset["variant"];
  if (!variant) return false;
  const address = document.querySelector<HTMLElement>("[data-victim-address]")?.textContent ?? "";
  const html = await askSnapshot(stepWait(waitSeconds, SNAPSHOT_WAIT_MS));
  if (html === null || gen !== generation) return false;
  const res = await fetch("/api/snapshot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ page: PAGE_ID, variant, step: index, html }) }).catch(() => null);
  const id = (await json(res))?.["id"];
  if (typeof id !== "string" || !ID.test(id) || gen !== generation) return false;
  stills.set(index, { kind: "victim", id, address });
  return true;
}

function restoreAddress(): void {
  const bar = document.querySelector<HTMLElement>("[data-victim-address]");
  // The live bar may have moved on meanwhile (its own page reported): then its newer text stays.
  if (bar && liveAddress && bar.textContent === liveAddress.shown) bar.textContent = liveAddress.live;
  liveAddress = null;
}

/** The live views again: no still, no tag. */
export function hideStill(): void {
  if (!parts) return;
  parts.victimFrame.hidden = true;
  parts.victimTag.hidden = true;
  if (parts.victimFrame.getAttribute("src") !== null) parts.victimFrame.removeAttribute("src");
  parts.terminal.hidden = true;
  parts.terminalTag.hidden = true;
  parts.terminalText.replaceChildren();
  document.querySelector(".victim-panel")?.removeAttribute("data-still");
  restoreAddress();
}

/** Shows step `index`'s still with its tag; false (and the live view) when there is none. */
export function showStill(index: number): boolean {
  const still = stills.get(index);
  if (!parts || !still) {
    hideStill();
    return false;
  }
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (still.kind === "terminal") {
    hideStill();
    // The step's highlight stays marked in its still (S-O1); a text no longer on the screen is simply unmarked.
    const runs = parseAnsi(still.text);
    parts.terminalText.replaceChildren(...renderRuns(still.highlight === undefined ? runs : markRuns(runs, still.highlight, still.command).runs));
    parts.terminal.hidden = false;
    parts.terminalTag.hidden = false;
    revealMark(parts.terminal);
    panel?.setAttribute("data-still", "attacker");
    return true;
  }
  // The same still already shown keeps its frame (no reload); another one replaces it.
  const src = `/api/snapshot/${still.id}`;
  if (parts.victimFrame.getAttribute("src") !== src) {
    hideStill();
    parts.victimFrame.setAttribute("src", src);
  }
  parts.terminal.hidden = true;
  parts.terminalTag.hidden = true;
  parts.victimFrame.hidden = false;
  parts.victimTag.hidden = false;
  panel?.setAttribute("data-still", "victim");
  const bar = document.querySelector<HTMLElement>("[data-victim-address]");
  if (bar && still.address !== "") {
    if (liveAddress === null) liveAddress = { live: bar.textContent ?? "", shown: still.address };
    liveAddress.shown = still.address;
    bar.textContent = still.address;
  }
  return true;
}

let flashTimer: number | undefined;

/** Scrolls `box` (a terminal copy, its own scroller) so its mark is in view; the presenter's page never scrolls. */
function revealMark(box: HTMLElement): void {
  const m = box.querySelector<HTMLElement>("mark.stage-term-mark");
  if (!m) return;
  // The box is positioned, so it is the mark's offsetParent.
  if (m.offsetTop < box.scrollTop || m.offsetTop + m.offsetHeight > box.scrollTop + box.clientHeight) {
    box.scrollTop = m.offsetTop - (box.clientHeight - m.offsetHeight) / 2;
  }
  if (m.offsetLeft + m.offsetWidth > box.scrollLeft + box.clientWidth || m.offsetLeft < box.scrollLeft) {
    box.scrollLeft = Math.max(0, m.offsetLeft - 16);
  }
}

/**
 * Shows the screen `text` (the pane's read-only capture) over the live terminal with `highlight` marked, for
 * TERM_HIGHLIGHT_MS, then fades it out (at once under reduced motion). Returns whether the highlight was
 * found in the output of `command` (the step's command line; markRuns); not found shows nothing. A later flash
 * or hideFlash ends this one, so its timer never hides or re-shows anything else.
 * The copy is drawn in the still's font (.still-terminal pre, 15 px), not the live terminal's: its line breaks
 * are the screen's own (the pane's width), so at another font size its lines are wider or narrower than the
 * xterm under it, as in a still.
 */
export function flashTerminal(text: string, highlight: string, command?: string): boolean {
  hideFlash();
  if (!parts) return false;
  const marked = markRuns(parseAnsi(text), highlight, command);
  if (!marked.found) return false;
  const { flash, flashText } = parts;
  flashText.replaceChildren(...renderRuns(marked.runs));
  flash.hidden = false;
  // The newest lines at the bottom, as in the terminal itself, and the mark in view.
  flash.scrollTop = flash.scrollHeight;
  revealMark(flash);
  flashTimer = window.setTimeout(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      hideFlash();
      return;
    }
    flash.dataset["fading"] = "";
    flashTimer = window.setTimeout(hideFlash, TERM_FADE_MS);
  }, TERM_HIGHLIGHT_MS);
  return true;
}

/** Ends the terminal highlight's overlay at once (Back, another step, the closing slides, Reset, close). */
export function hideFlash(): void {
  if (flashTimer !== undefined) window.clearTimeout(flashTimer);
  flashTimer = undefined;
  if (!parts) return;
  parts.flash.hidden = true;
  delete parts.flash.dataset["fading"];
  parts.flashText.replaceChildren();
}
