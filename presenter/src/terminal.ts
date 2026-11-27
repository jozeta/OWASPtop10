// "Send to terminal": validates a lesson command and hands it to the attacker's keys service, which
// types it into the tmux session without pressing Enter.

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

export function createKeysClient(keysUrl: string, fetchImpl: typeof fetch = fetch): (text: string) => Promise<void> {
  const url = new URL("/send", keysUrl).toString();
  return async (text) => {
    const body = JSON.stringify({ text: validateTerminalText(text) });
    let res: Response;
    try {
      res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(5000) });
    } catch {
      throw new Error("the keys service isn't reachable");
    }
    if (!res.ok) throw new Error(`the keys service answered ${res.status}`);
  };
}
