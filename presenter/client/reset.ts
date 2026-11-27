// Reset the lab: an in-page confirmation (no browser dialogs), then POST /api/reset for this
// variant's target. While a reset runs the button stays live: pressing it again asks the server,
// which answers 409 and the page says "Already resetting".
import { announce } from "./announce.ts";
import { clearTrace } from "./trace-panel.ts";

interface Parts {
  button: HTMLButtonElement;
  confirm: HTMLElement;
  yes: HTMLButtonElement;
  cancel: HTMLButtonElement;
  status: HTMLElement;
  variant: string;
}

let parts: Parts | null = null;
let running = false;

function setStatus(state: "running" | "done" | "busy" | "error", text: string): void {
  if (!parts) return;
  parts.status.dataset["state"] = state;
  parts.status.textContent = text;
}

function closeConfirm(returnFocus: boolean): void {
  if (!parts) return;
  parts.confirm.hidden = true;
  parts.button.setAttribute("aria-expanded", "false");
  if (returnFocus) parts.button.focus();
}

function openConfirm(): void {
  if (!parts) return;
  parts.confirm.hidden = false;
  parts.button.setAttribute("aria-expanded", "true");
  // Never the destructive button: a stray R followed by Enter must not reset the lab.
  parts.cancel.focus();
}

async function errorText(r: Response): Promise<string> {
  try {
    const body = (await r.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.length > 0) return body.error.slice(0, 200);
  } catch {
    // not JSON: fall through
  }
  return `the presenter answered ${r.status}`;
}

async function post(): Promise<void> {
  if (!parts) return;
  const first = !running;
  running = true;
  if (first) {
    parts.button.setAttribute("aria-busy", "true");
    setStatus("running", "Resetting… the containers are restarting.");
  }
  try {
    const r = await fetch("/api/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: { kind: "variant", id: parts.variant } }),
    });
    if (r.status === 409) {
      setStatus("busy", "Already resetting. It finishes in a moment.");
      announce("Already resetting");
      return;
    }
    if (r.status === 504) {
      setStatus("busy", "The reset is taking longer than expected; it may still finish.");
      return;
    }
    if (!r.ok) {
      setStatus("error", `Reset failed: ${await errorText(r)}.`);
      return;
    }
    if (!first) return;
    setStatus("done", "Reset done. The lab is back to its starting state.");
    clearTrace();
    const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
    if (frame) frame.setAttribute("src", frame.src); // setting src again reloads the frame
    else location.reload(); // the target was down when the page loaded: show it running now
  } catch {
    setStatus("error", "Reset failed: the presenter didn't answer.");
  } finally {
    if (first) {
      running = false;
      parts.button.removeAttribute("aria-busy");
    }
  }
}

/** R, or the Reset button: asks first; during a reset it goes straight to the server. */
export function requestReset(): boolean {
  if (!parts) return false;
  if (running) {
    void post();
    return true;
  }
  if (parts.confirm.hidden) openConfirm();
  else parts.cancel.focus();
  return true;
}

export function initReset(): void {
  const button = document.querySelector<HTMLButtonElement>("button[data-reset]");
  const root = button?.closest<HTMLElement>(".reset");
  const confirm = root?.querySelector<HTMLElement>("[data-reset-confirm]");
  const yes = confirm?.querySelector<HTMLButtonElement>("[data-reset-yes]");
  const cancel = confirm?.querySelector<HTMLButtonElement>("[data-reset-cancel]");
  const status = root?.querySelector<HTMLElement>("[data-reset-status]");
  const variant = button?.dataset["variant"];
  if (!button || !confirm || !yes || !cancel || !status || !variant) return;
  parts = { button, confirm, yes, cancel, status, variant };
  button.setAttribute("aria-expanded", "false");

  button.addEventListener("click", () => requestReset());
  cancel.addEventListener("click", () => closeConfirm(true));
  yes.addEventListener("click", () => {
    closeConfirm(true);
    void post();
  });
  confirm.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeConfirm(true);
    }
  });
}
