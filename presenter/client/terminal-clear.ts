// The attacker terminal is one tmux pane every lesson shares. A guided presentation clears it before its first
// terminal step (guide.ts), so an earlier lesson's output never shows. No DOM here: unit-tested with a fake fetch.

// The presenter's 409 text for a run in progress (presenter/src/terminal.ts: BUSY_TYPING).
export const BUSY_TYPING = "the terminal is busy typing";

const post = (fetchImpl: typeof fetch, body: unknown, { keepalive = false } = {}): Promise<Response> =>
  fetchImpl("/api/terminal/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive });

/**
 * A bare stop (exact Origin, as every send): ends whatever type run holds the terminal, this page's or not.
 * `keepalive`, so it still goes out when the page is closing.
 */
export function stopAnyTyping(fetchImpl: typeof fetch = fetch): Promise<void> {
  return post(fetchImpl, { stop: true }, { keepalive: true }).then(
    () => undefined,
    () => undefined,
  );
}

async function clearOnce(fetchImpl: typeof fetch): Promise<"done" | "busy"> {
  const r = await post(fetchImpl, { clear: true });
  if (r.status !== 409) return "done";
  const error = ((await r.json().catch(() => null)) as { error?: unknown } | null)?.error;
  return error === BUSY_TYPING ? "busy" : "done";
}

/**
 * Empties the shared pane's prompt line, screen and history. Never rejects. A run this page doesn't know holding
 * the terminal (409 busy: a reloaded or closed tab's) is stopped, and the clear is tried once more; a command still
 * running (409 "still running") or a failure leaves the terminal as it is. The retry waits `retryAfterMs`: a run
 * stopped while it waits for its command ends at keys.py's next poll (200 ms) and only then lets go of the terminal.
 */
export async function clearTerminal(fetchImpl: typeof fetch = fetch, retryAfterMs = 500): Promise<void> {
  try {
    if ((await clearOnce(fetchImpl)) === "busy") {
      await stopAnyTyping(fetchImpl);
      await new Promise<void>((resolve) => setTimeout(resolve, retryAfterMs));
      await clearOnce(fetchImpl);
    }
  } catch {
    // The terminal stays as it is; the stage goes on.
  }
}
