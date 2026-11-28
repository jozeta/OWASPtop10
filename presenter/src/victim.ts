// "Run": asks the victim bot (headless Chromium on `nordvik`) to do one action from a lesson. The bot
// runs attacker-written JavaScript, so its answer is untrusted: it is checked, capped and shown as text.
import type { VictimResult, VictimRun } from "../../packages/trace/src/victim.ts";

/** How long one action may take: a page load, a sign-in and the payload's requests. */
export const VICTIM_TIMEOUT_MS = 30_000;
const MAX_LOG_LINES = 100;
const MAX_LOG_LINE = 1000;
const MAX_BODY = 256 * 1024;

export const UNREACHABLE = "the victim browser isn't reachable";
const BROWSER_FAILED = "the victim's browser failed";

/** `status` is set when the victim answered with one the presenter passes on (409: busy). */
export class VictimError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "VictimError";
    if (status !== undefined) this.status = status;
  }
}

class TooLarge extends Error {}

/** The body as text, refused (TooLarge) once it passes `max` bytes: by Content-Length, or while it streams. */
async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => {});
    throw new TooLarge();
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function checkResult(body: unknown): VictimResult {
  if (typeof body !== "object" || body === null) throw new VictimError("the victim answered something that isn't a result");
  const { ok, log } = body as { ok?: unknown; log?: unknown };
  if (typeof ok !== "boolean" || !Array.isArray(log) || !log.every((l) => typeof l === "string")) {
    throw new VictimError("the victim answered something that isn't a result");
  }
  // The last lines matter most: the status line shows the last one.
  return { ok, log: (log as string[]).slice(-MAX_LOG_LINES).map((l) => l.slice(0, MAX_LOG_LINE)) };
}

export function createVictimClient(
  victimUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = VICTIM_TIMEOUT_MS,
): (run: VictimRun) => Promise<VictimResult> {
  const url = new URL("/run", victimUrl).toString();
  return async (run) => {
    let res: Response;
    let text: string;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(run),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await readCapped(res, MAX_BODY);
    } catch (err) {
      if (err instanceof TooLarge) throw new VictimError("the victim's answer is too large");
      throw new VictimError(UNREACHABLE);
    }
    if (res.status === 409) throw new VictimError("the victim is busy", 409);
    // Reachable, but its Chromium did not start or broke (CR8): not the same as "isn't reachable".
    if (res.status >= 500) throw new VictimError(BROWSER_FAILED);
    if (!res.ok) throw new VictimError(`the victim answered ${res.status}`);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new VictimError("the victim answered something that isn't JSON");
    }
    return checkResult(body);
  };
}
