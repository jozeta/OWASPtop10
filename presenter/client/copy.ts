// Copy and send-to-terminal for command figures (figure.cmd > pre > code, with button[data-copy]
// and, for attacker-terminal commands, button[data-send]). Also the "current command" that C copies
// and H points at.
import { announce, flashLabel } from "./announce.ts";
import { sendResultText } from "./send-status.ts";

const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform);

let current: HTMLElement | null = null;

function commandText(fig: HTMLElement): string {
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
    flashLabel(button, IS_MAC ? "Press ⌘C" : "Press Ctrl+C", 6000);
  }
}

/** Moves focus into the attacker terminal's frame; without one, at least off the Send button. */
function focusTerminal(button: HTMLButtonElement): void {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-terminal]");
  if (frame) frame.focus();
  if (document.activeElement === button) button.blur();
}

async function sendFigure(fig: HTMLElement, button: HTMLButtonElement): Promise<void> {
  current = fig;
  button.disabled = true;
  let sent = false;
  try {
    const r = await fetch("/api/terminal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: commandText(fig) }),
    });
    flashLabel(button, sendResultText(r.status), 4000);
    // Sent: the presenter's next key is Enter in the terminal, so focus goes there. Left on this
    // button, Enter would only send the text a second time.
    if (r.status === 204) sent = true;
  } catch {
    flashLabel(button, "Not sent: the presenter didn't answer", 4000);
  } finally {
    button.disabled = false;
  }
  if (sent) focusTerminal(button);
}

function figures(): HTMLElement[] {
  const deck = document.querySelector("[data-deck]");
  const inDeck = deck ? [...deck.querySelectorAll<HTMLElement>("figure.cmd")] : [];
  return inDeck.length > 0 ? inDeck : [...document.querySelectorAll<HTMLElement>("figure.cmd")];
}

function currentFigure(): HTMLElement | undefined {
  if (current?.isConnected) return current;
  return figures()[0];
}

/** C: copies the command last used or focused, else the step's first command. */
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
}
