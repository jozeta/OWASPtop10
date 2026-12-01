// The attacker terminal is one tmux pane every lesson shares. A guided presentation clears it before its first
// terminal step (guide.ts), so an earlier lesson's output never shows. No DOM here: unit-tested with a fake fetch.

// The presenter's 409 text for a run in progress (presenter/src/terminal.ts: BUSY_TYPING).
export const BUSY_TYPING = "the terminal is busy typing";

/** A busy clear's waits before each try again: about 3 s in all. */
export const CLEAR_BACKOFF_MS: readonly number[] = [250, 500, 1000, 1500];

const post = (fetchImpl: typeof fetch, body: unknown, init: RequestInit = {}): Promise<Response> =>
  fetchImpl("/api/terminal/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...init });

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

async function clearOnce(fetchImpl: typeof fetch, signal: AbortSignal | undefined): Promise<"done" | "busy"> {
  const r = await post(fetchImpl, { clear: true }, signal ? { signal } : {});
  if (r.status !== 409) return "done";
  const error = ((await r.json().catch(() => null)) as { error?: unknown } | null)?.error;
  return error === BUSY_TYPING ? "busy" : "done";
}

export interface ClearOptions {
  /** Aborted when the stage closes or opens again: nothing more is sent, and a request in flight is dropped. */
  signal?: AbortSignal | undefined;
  fetchImpl?: typeof fetch;
  backoffMs?: readonly number[];
}

/**
 * Empties the shared pane's prompt line, screen and history. Never rejects. While another run holds the terminal
 * (409 busy) it waits and tries again (CLEAR_BACKOFF_MS); it never stops that run, which may be another tab's live
 * one (a closing page's own run is stopped by its keepalive stop). A command still running (409 "still running")
 * or a failure leaves the terminal as it is.
 */
export async function clearTerminal({ signal, fetchImpl = fetch, backoffMs = CLEAR_BACKOFF_MS }: ClearOptions = {}): Promise<void> {
  try {
    for (let i = 0; ; i++) {
      if (signal?.aborted) return;
      if ((await clearOnce(fetchImpl, signal)) === "done") return;
      const wait = backoffMs[i];
      if (wait === undefined || signal?.aborted) return;
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
    }
  } catch {
    // The terminal stays as it is; the stage goes on.
  }
}
