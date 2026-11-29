// "Run" for victim-bot figures: asks the presenter (POST /api/victim/run) to have the victim bot do
// the lesson's action. The request names only the fence's position; the server takes the action from
// the lesson. The result comes from a browser that ran attacker-written pages, so it is shown as text.

const MAX_STATUS = 300;
const DOWN_TEXT = "The victim browser isn't running. Start it with: docker compose up -d victim";

function sentence(text: string): string {
  const t = text.trim().slice(0, MAX_STATUS);
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** A Run's outcome: whether the victim did it (the answer's own `ok`) and the status line (the log's last line, or why not). */
export function runResult(status: number, body: unknown): { ok: boolean; text: string } {
  const o = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (status === 200 && typeof o["ok"] === "boolean" && Array.isArray(o["log"])) {
    const last = o["log"].filter((l): l is string => typeof l === "string" && l.trim() !== "").at(-1);
    if (o["ok"]) return { ok: true, text: last === undefined ? "Done." : `Done: ${sentence(last)}` };
    return { ok: false, text: `The victim couldn't do that: ${sentence(last ?? "it gave up")}` };
  }
  if (status === 403) return { ok: false, text: "The victim couldn't do that: the presenter refused it (open the presenter at 127.0.0.1)." };
  const error = typeof o["error"] === "string" && o["error"] !== "" ? o["error"] : `the presenter answered ${status}`;
  return { ok: false, text: `The victim couldn't do that: ${sentence(error)}` };
}

/** The status line after a Run. */
export function runResultText(status: number, body: unknown): string {
  return runResult(status, body).text;
}

function statusLine(fig: HTMLElement): HTMLElement | null {
  return fig.querySelector<HTMLElement>("[data-run-status]");
}

/** The action's label as the figure shows it (the text before an optional path). */
export function actionLabel(fig: HTMLElement): string {
  return fig.querySelector(".cmd-bot")?.firstChild?.textContent?.trim() || "The victim is at work";
}

async function victimRunning(): Promise<boolean> {
  try {
    const r = await fetch("/api/status");
    const s = (await r.json()) as Record<string, unknown>;
    return s["victim"] !== false;
  } catch {
    return true; // unknown: let Run try, and say what happened
  }
}

function markDown(buttons: HTMLButtonElement[], down: boolean): void {
  for (const b of buttons) {
    const fig = b.closest<HTMLElement>("figure.cmd");
    const status = fig ? statusLine(fig) : null;
    if (down) {
      b.setAttribute("aria-disabled", "true");
      b.dataset["victimDown"] = "";
      if (status) status.textContent = DOWN_TEXT;
    } else if (b.dataset["victimDown"] !== undefined) {
      b.removeAttribute("aria-disabled");
      delete b.dataset["victimDown"];
      if (status) status.textContent = "";
    }
  }
}

function allButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>("button[data-run-victim]")];
}

/** Run: has the victim bot do the figure's action. True when it did (the victim's answer said ok). */
export async function runFigure(fig: HTMLElement, button: HTMLButtonElement): Promise<boolean> {
  // aria-disabled, not disabled (as Send does): a disabled button would drop focus to <body>.
  if (button.dataset["running"] !== undefined) return false;
  const status = statusLine(fig);
  if (button.dataset["victimDown"] !== undefined) {
    // It may have been started since the page loaded.
    const up = await victimRunning();
    markDown(allButtons(), !up);
    if (!up) return false;
  }
  const variant = document.querySelector<HTMLElement>("ol[data-trace][data-variant]")?.dataset["variant"];
  const mode = document.querySelector<HTMLElement>(".victim-panel[data-current-mode]")?.dataset["currentMode"];
  const index = Number(button.dataset["index"]);
  if (!variant || !mode || !Number.isInteger(index)) {
    if (status) status.textContent = "Couldn't start the victim: this page doesn't say which variant or mode it is showing.";
    return false;
  }

  button.dataset["running"] = "";
  button.setAttribute("aria-disabled", "true");
  if (status) status.textContent = `${actionLabel(fig)}…`;
  let result: { ok: boolean; text: string };
  try {
    const r = await fetch("/api/victim/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ variant, mode, step: 2, index }),
    });
    let body: unknown = null;
    try {
      body = await r.json();
    } catch {
      body = null;
    }
    result = runResult(r.status, body);
  } catch {
    result = { ok: false, text: "The victim couldn't do that: the presenter didn't answer." };
  } finally {
    delete button.dataset["running"];
    button.removeAttribute("aria-disabled");
  }
  if (status) status.textContent = result.text;
  return result.ok;
}

export function initVictimRun(): void {
  const buttons = allButtons();
  if (buttons.length === 0) return;
  void victimRunning().then((up) => {
    if (!up) markDown(buttons, true);
  });
  document.addEventListener("click", (e) => {
    const button = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-run-victim]");
    const fig = button?.closest<HTMLElement>("figure.cmd[data-where='victim-bot']");
    if (button && fig) void runFigure(fig, button);
  });
}
