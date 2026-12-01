// "Send to terminal": validates a lesson command and hands it to the attacker's keys service, which
// types it into the tmux session. Send never presses Enter; type mode (the guided presentation) types
// the command key by key and then presses Enter, and the route allows it for a lesson's own command only.

export const MAX_TERMINAL_TEXT = 4096;

/** The text can't be typed into the terminal (the caller's input is wrong, not the service). */
export class TerminalTextError extends Error {}

/** 1..4096 characters; no CR, LF or other C0 controls except tab, no DEL or C1 controls, no lone surrogates. */
export function validateTerminalText(text: unknown): string {
  if (typeof text !== "string") throw new TerminalTextError("text must be a string");
  if (text.length === 0) throw new TerminalTextError("text must not be empty");
  if (text.length > MAX_TERMINAL_TEXT) throw new TerminalTextError(`text must be at most ${MAX_TERMINAL_TEXT} characters`);
  // eslint-disable-next-line no-control-regex -- the point is to detect control characters
  if (/[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/.test(text)) throw new TerminalTextError("text must not contain line breaks or control characters");
  if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text)) throw new TerminalTextError("text must be valid Unicode");
  return text;
}

/** The keys service is busy typing (or the typing was stopped before its Enter): nothing was sent. */
export class TerminalBusyError extends Error {}

export interface KeysClient {
  /** Types the text into the terminal; no Enter. */
  send(text: string): Promise<void>;
  /**
   * Types the text key by key, presses Enter (the guided presentation) and waits until the command has
   * ended: `running` is true when it still ran after keys.py's wait (90 s). The caller checks it is a
   * lesson's own command. `run` is the page's id for the run, so a stop that arrives first still ends it.
   */
  type(text: string, o: { instant: boolean; run?: string | undefined }): Promise<{ running: boolean }>;
  /** Stops a type run before its Enter (the one `run` names, even when it hasn't begun yet); fine when nothing runs. */
  stop(run?: string): Promise<void>;
  /**
   * Empties the pane's prompt line, screen and history (a fresh guided presentation), only while the login
   * shell is in front: a TerminalBusyError when another program runs ("still running") or a run holds it (busy).
   */
  clear(): Promise<void>;
  /** The pane's text with its SGR colours (keys.py's read-only capture-pane), at most MAX_SCREEN characters. */
  screen(): Promise<string>;
}

/** The terminal still's text: keys.py sends at most 64 KiB; the presenter keeps at most this many characters of it. */
export const MAX_SCREEN = 64 * 1024;

/** The 409 text when another send or type run holds the terminal (the page then sends a bare stop for it). */
export const BUSY_TYPING = "the terminal is busy typing";

/** A run id: the page names its type run, and the stop that ends it, with one of these. */
export const RUN_ID = /^[A-Za-z0-9-]{8,64}$/;

const SEND_TIMEOUT_MS = 5000;
// A type run: keys.py's typing (at most 15 s) and then its wait for the command to end (at most 90 s),
// plus the tmux calls.
export const TYPE_TIMEOUT_MS = 120_000;

export function createKeysClient(keysUrl: string, fetchImpl: typeof fetch = fetch): KeysClient {
  const url = new URL("/send", keysUrl).toString();
  async function post(body: unknown, timeoutMs: number): Promise<Response> {
    let res: Response;
    try {
      res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new Error("the keys service isn't reachable");
    }
    if (res.status === 409) {
      const error = ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error;
      // "still running": another program is in front of the shell (a command an earlier run left running).
      throw new TerminalBusyError(error === "stopped" ? "the typing was stopped" : error === "still running" ? "the command before is still running" : BUSY_TYPING);
    }
    if (!res.ok) throw new Error(`the keys service answered ${res.status}`);
    return res;
  }
  const stopBody = (run?: string) => (run === undefined ? { stop: true } : { stop: true, run });
  return {
    send: async (text) => {
      await post({ text: validateTerminalText(text) }, SEND_TIMEOUT_MS);
    },
    type: async (text, o) => {
      const body = { text: validateTerminalText(text), type: true, instant: o.instant, ...(o.run !== undefined ? { run: o.run } : {}) };
      let res: Response;
      try {
        res = await post(body, TYPE_TIMEOUT_MS);
      } catch (err) {
        // Not heard back (timeout, abort, a broken connection): the run may still be going, so stop it
        // before its Enter. A busy or stopped answer needs none.
        if (!(err instanceof TerminalBusyError)) await post(stopBody(o.run), SEND_TIMEOUT_MS).catch(() => {});
        throw err;
      }
      if (res.status === 204) return { running: false };
      return { running: ((await res.json().catch(() => null)) as { running?: unknown } | null)?.running === true };
    },
    stop: async (run) => {
      await post(stopBody(run), SEND_TIMEOUT_MS);
    },
    clear: async () => {
      await post({ clear: true }, SEND_TIMEOUT_MS);
    },
    screen: async () => {
      let res: Response;
      try {
        res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ screen: true }), signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
      } catch {
        throw new Error("the keys service isn't reachable");
      }
      if (!res.ok) throw new Error(`the keys service answered ${res.status}`);
      const text = ((await res.json().catch(() => null)) as { text?: unknown } | null)?.text;
      if (typeof text !== "string") throw new Error("the keys service sent an unexpected answer");
      return text.length > MAX_SCREEN ? text.slice(-MAX_SCREEN) : text;
    },
  };
}
