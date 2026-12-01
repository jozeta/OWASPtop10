// Copy and send-to-terminal for command figures (figure.cmd > pre > code, with button[data-copy]
// and, for attacker-terminal commands, button[data-send]). Also the "current command" that C copies
// and H points at.
import { announce, flashLabel } from "./announce.ts";
import { figureAttackerUrl } from "./attacker-page.ts";
import { revealAttacker } from "./pane-layout.ts";
import { sendOutcome } from "./send-status.ts";
import { figureLinkUrl } from "./victim-link.ts";

const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform);

let current: HTMLElement | null = null;

function commandText(fig: HTMLElement): string {
  // A victim-link (or a victim-mail's mailbox) is copied as the absolute URL it opens, so it can be pasted into any browser.
  if (fig.dataset["where"] === "victim-link" || fig.dataset["where"] === "victim-mail") {
    const url = figureLinkUrl(fig);
    if (url !== null) return url;
  }
  // So is an attacker-web page: the collector's absolute URL in the current mode.
  if (fig.dataset["where"] === "attacker-web") {
    const url = figureAttackerUrl(fig);
    if (url !== null) return url;
  }
  return (fig.querySelector("code")?.textContent ?? "").replace(/\n+$/, "");
}

function selectCode(fig: HTMLElement): void {
  const code = fig.querySelector("code");
  const sel = window.getSelection();
  if (!code || !sel) return;
  const range = document.createRange();
  range.selectNodeContents(code);
  sel.removeAllRanges();
  sel.addRange(range);
}

async function copyFigure(fig: HTMLElement): Promise<void> {
  const button = fig.querySelector<HTMLButtonElement>("button[data-copy]");
  if (!button) return;
  current = fig;
  try {
    if (!navigator.clipboard) throw new Error("no clipboard");
    await navigator.clipboard.writeText(commandText(fig));
    flashLabel(button, "Copied");
  } catch {
    // Clipboard refused (permission, or the page isn't focused): select the text for a manual copy.
    selectCode(fig);
    flashLabel(button, IS_MAC ? "Press ⌘C" : "Press Ctrl+C", 6000, "info");
  }
}

/**
 * After a successful Send: focus goes to "Go to the terminal". Enter there focuses the terminal, and
 * the next Enter runs the command. Left on Send, Enter would only send the text a second time; moved
 * into the terminal by itself, the presenter would lose the page's keys without asking.
 */
function focusTerminalButton(): void {
  document.querySelector<HTMLButtonElement>("button[data-terminal-focus]")?.focus();
}

/** How a control's action may treat focus: the guided presentation keeps it on its own Next. */
export interface ActOptions {
  /** Default true: move focus as the button's own click does. */
  moveFocus?: boolean;
  /** Send: type the command key by key and run it (a lesson's own command only; the guided stage). */
  type?: boolean;
  /** With `type`: skip the typing pace (reduced motion). */
  instant?: boolean;
}

/**
 * The type requests of this page still in flight, by run id: Stop names each, so the keys service ends
 * that run even when the stop reaches it before the type request does.
 */
const typing = new Set<string>();

// The presenter's 409 text for a run in progress (presenter/src/terminal.ts: BUSY_TYPING).
const BUSY_TYPING = "the terminal is busy typing";

/**
 * A fresh guided presentation's clean terminal: empties the shared pane's prompt line, screen and history,
 * so an earlier lesson's output never shows. Never rejects: a refusal (409, a command still running or a run
 * holding the terminal) or a failure leaves the terminal as it is.
 */
export async function clearTerminal(): Promise<void> {
  try {
    await fetch("/api/terminal/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clear: true }) });
  } catch {
    // The terminal stays as it is; the stage goes on.
  }
}

/** A bare stop (exact Origin, as every send): ends whatever type run holds the terminal, this page's or not. */
function stopAnyTyping(): void {
  void fetch("/api/terminal/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stop: true }) }).catch(() => {});
}

/** Stops a type run of this page before its Enter. Does nothing when no type request is in flight. */
export function stopTerminalTyping(): void {
  for (const run of typing) {
    void fetch("/api/terminal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stop: true, run }),
    }).catch(() => {});
  }
}

/**
 * Send: types the figure's command into the attacker terminal. `sent` when the presenter took it (204, or a type
 * run's 200: typed and run, still running after the wait), with `note` for the guided step's status line.
 */
export async function sendFigure(fig: HTMLElement, button: HTMLButtonElement, opts: ActOptions = {}): Promise<{ sent: boolean; note: string | null }> {
  // aria-disabled, not disabled: a disabled button drops its focus to <body>, and a keyboard user
  // would start again from the top of the page when the Send fails.
  if (button.getAttribute("aria-disabled") === "true") return { sent: false, note: null };
  current = fig;
  button.setAttribute("aria-disabled", "true");
  let sent = false;
  let note: string | null = null;
  const run = opts.type ? `run-${crypto.randomUUID()}` : null;
  if (run !== null) typing.add(run);
  try {
    // A type request is answered once its command has ended (or still runs after 90 s: a 200).
    const r = await fetch("/api/terminal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(run !== null ? { text: commandText(fig), type: true, instant: opts.instant === true, run } : { text: commandText(fig) }),
    });
    const error = run !== null && r.status === 409 ? ((await r.json().catch(() => null)) as { error?: unknown } | null)?.error : null;
    // A 200 comes from a type run only: typed and run, still running after the wait. It counts as sent (the
    // step is done and Next moves on); the next type run is refused "still running" until Ctrl+C.
    const out = sendOutcome(r.status, error);
    // Busy with a run this page doesn't know (a reloaded tab's, whose run id is gone): stop it, so the
    // terminal isn't held until that run's wait ends. Next then tries again.
    if (error === BUSY_TYPING) stopAnyTyping();
    flashLabel(button, out.label, 4000, r.status === 204 ? "ok" : out.sent ? "info" : "fail");
    sent = out.sent;
    note = out.note;
  } catch {
    flashLabel(button, "Not sent: the presenter didn't answer", 4000, "fail");
  } finally {
    if (run !== null) typing.delete(run);
    button.removeAttribute("aria-disabled");
  }
  if (sent) {
    // The text is in the terminal now: show it, even if the viewer had chosen "Victim only".
    revealAttacker();
    if (opts.moveFocus !== false) focusTerminalButton();
  }
  return { sent, note };
}

function figures(): HTMLElement[] {
  const deck = document.querySelector("[data-deck]");
  const inDeck = deck ? [...deck.querySelectorAll<HTMLElement>("figure.cmd")] : [];
  return inDeck.length > 0 ? inDeck : [...document.querySelectorAll<HTMLElement>("figure.cmd")];
}

/**
 * The Demo's payload figure (the deck's data-copy-figure, from the lesson's copy: key). Found once at
 * load: the guided presentation later moves figures out of the deck, which would shift an index.
 */
let payload: HTMLElement | undefined;

function currentFigure(): HTMLElement | undefined {
  if (current?.isConnected) return current;
  if (payload?.isConnected) return payload;
  return figures()[0];
}

/** C: copies the command last used or focused, else the Demo's payload, else the step's first command. */
export function copyCurrent(): boolean {
  const fig = currentFigure();
  if (!fig) return false;
  void copyFigure(fig);
  return true;
}

/** H: highlights the step's commands (the payload hint) and moves focus to the current one. */
export function toggleHint(): boolean {
  const deck = document.querySelector<HTMLElement>("[data-deck]");
  if (!deck) return false;
  const on = deck.toggleAttribute("data-hint");
  const fig = currentFigure();
  if (!on) {
    announce("Hint hidden");
    return true;
  }
  if (!fig) {
    announce("This step has no commands to copy");
    return true;
  }
  current = fig;
  fig.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  fig.querySelector<HTMLButtonElement>("button[data-copy]")?.focus({ preventScroll: true });
  announce("Hint: the commands for this step are highlighted");
  return true;
}

export function initCopy(): void {
  document.addEventListener("click", (e) => {
    const button = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-copy], button[data-send]");
    const fig = button?.closest<HTMLElement>("figure.cmd");
    if (!button || !fig) return;
    if (button.hasAttribute("data-send")) void sendFigure(fig, button);
    else void copyFigure(fig);
  });
  document.addEventListener("focusin", (e) => {
    const fig = (e.target as Element | null)?.closest<HTMLElement>("figure.cmd");
    if (fig) current = fig;
  });
  const at = document.querySelector<HTMLElement>("[data-deck][data-copy-figure]")?.dataset["copyFigure"];
  if (at !== undefined && /^\d+$/.test(at)) payload = figures()[Number(at)];
}
