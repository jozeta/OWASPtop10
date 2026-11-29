// The portal's client for Nordvik's fetch worker (FETCHER_URL): the worker, not the portal, fetches
// the customer's links (R1), and it answers with the page it made of them plus the trace lines the
// portal posts for it (the worker is off `nordvik` and cannot reach the presenter). Ordinary, safe
// code: whatever comes back is untrusted, so it is checked field by field and clipped before any view
// sees it, and no failure (a refusal, a busy worker, a dead one) throws or hangs.
import type { Feature, FetchResult, TraceLine } from "../../../fetcher/src/types.ts";
import type { PortalDeps } from "../variants/index.ts";

/** The whole call, connect to last byte. */
export const CALL_TIMEOUT_MS = 5500;
const MAX_ANSWER = 1_500_000;
/** Fetched text the portal shows (a logo's text, a webhook's body): 2 KB at most. */
export const SHOWN_TEXT = 2048;
export const NOT_ANSWERING = "The link service is not answering.";
export const BUSY = "The link service is busy. Please try again in a moment.";

const refusal = (message: string, trace: TraceLine[] = []): FetchResult => ({ kind: "refused", message, trace });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** `s` cut to `max` UTF-16 units, without leaving half of a surrogate pair at the cut. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.charCodeAt(max - 1);
  return s.slice(0, cut >= 0xd800 && cut <= 0xdbff ? max - 1 : max);
}
const text = (v: unknown, max: number): string | undefined => (typeof v === "string" ? clip(v, max) : undefined);
const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e12 ? v : undefined);

function traceOf(v: unknown): TraceLine[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const lines: TraceLine[] = [];
  for (const line of v.slice(0, 50)) {
    if (!isObject(line)) return undefined;
    const detail = text(line["detail"], 1000);
    if (detail === undefined) return undefined;
    // Only the two kinds the worker has; anything else is shown as a note rather than trusted as a kind.
    lines.push({ kind: line["kind"] === "fetch" ? "fetch" : "note", detail });
  }
  return lines;
}

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The worker waits at most 10 s for a job; the portal gives it a second more, and at most 16 waits run at once. */
const JOB_CALL_TIMEOUT_MS = 11_000;
const MAX_JOB_WAITS = 16;
let jobWaits = 0;

const LOGO_TYPES = ["image/png", "image/jpeg", "image/gif"] as const;

/** The worker's answer if it has the shape the contract says, else undefined. Strings are clipped, never trusted. */
export function parseResult(v: unknown): FetchResult | undefined {
  if (!isObject(v)) return undefined;
  const trace = traceOf(v["trace"]);
  if (!trace) return undefined;
  switch (v["kind"]) {
    case "refused": {
      const message = text(v["message"], 500);
      return message === undefined ? undefined : { kind: "refused", message, trace };
    }
    case "preview": {
      const [title, description, snippet, host] = [text(v["title"], 300), text(v["description"], 600), text(v["snippet"], 1200), text(v["host"], 255)];
      return title === undefined || description === undefined || snippet === undefined || host === undefined ? undefined : { kind: "preview", title, description, snippet, host, trace };
    }
    case "logo": {
      const { image, notImage } = v as { image?: unknown; notImage?: unknown };
      if (image !== undefined) {
        if (!isObject(image) || !LOGO_TYPES.includes(image["type"] as (typeof LOGO_TYPES)[number]) || typeof image["base64"] !== "string" || image["base64"].length > MAX_ANSWER) return undefined;
        return { kind: "logo", image: { type: image["type"] as (typeof LOGO_TYPES)[number], base64: image["base64"] }, trace };
      }
      if (!isObject(notImage)) return undefined;
      const [contentType, bytes] = [text(notImage["contentType"], 100), count(notImage["bytes"])];
      if (contentType === undefined || bytes === undefined) return undefined;
      const body = notImage["text"] === undefined ? undefined : text(notImage["text"], SHOWN_TEXT);
      if (notImage["text"] !== undefined && body === undefined) return undefined;
      return { kind: "logo", notImage: { contentType, bytes, ...(body === undefined ? {} : { text: body }) }, trace };
    }
    case "webhook": {
      const { delivered, failed } = v as { delivered?: unknown; failed?: unknown };
      if (delivered !== undefined) {
        if (!isObject(delivered)) return undefined;
        const status = count(delivered["status"]);
        const ms = delivered["ms"] === undefined ? undefined : count(delivered["ms"]);
        // 0: the other side did not speak HTTP (a gopher:// answer).
        if (status === undefined || (status !== 0 && (status < 100 || status > 599)) || (delivered["ms"] !== undefined && ms === undefined)) return undefined;
        const remoteIp = delivered["remoteIp"] === undefined ? undefined : text(delivered["remoteIp"], 64);
        const body = delivered["body"] === undefined ? undefined : text(delivered["body"], SHOWN_TEXT);
        if ((delivered["remoteIp"] !== undefined && remoteIp === undefined) || (delivered["body"] !== undefined && body === undefined)) return undefined;
        return { kind: "webhook", delivered: { status, ...(ms === undefined ? {} : { ms }), ...(remoteIp === undefined ? {} : { remoteIp }), ...(body === undefined ? {} : { body }) }, trace };
      }
      if (!isObject(failed)) return undefined;
      const error = text(failed["error"], 500);
      return error === undefined ? undefined : { kind: "webhook", failed: { error }, trace };
    }
    case "import": {
      if (v["queued"] !== true) return undefined;
      // The job id only ever goes into a path: anything but a UUID is dropped, not trusted.
      const job = typeof v["job"] === "string" && JOB_ID.test(v["job"]) ? v["job"] : undefined;
      return { kind: "import", queued: true, ...(job === undefined ? {} : { job }), trace };
    }
    default:
      return undefined;
  }
}

/** Posts the worker's trace lines for this mode's lesson, as `fetch` or `note` events. */
function relay(deps: PortalDeps, lines: TraceLine[]): void {
  for (const line of lines) deps.trace({ variant: deps.variant, mode: deps.mode, kind: line.kind, detail: line.detail });
}

const note = (deps: PortalDeps, detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

/** The answer's body, or undefined when it is longer than MAX_ANSWER. */
async function readCapped(res: Response): Promise<string | undefined> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_ANSWER) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Asks the worker to fetch `url` for `customer` in this mode's variant, and posts the trace lines it
 * returns. It never throws and never takes longer than CALL_TIMEOUT_MS: a busy worker (503), a dead
 * one, a variant it has not registered (404) and any answer that breaks the contract are all a
 * `refused` result with a message the page can show.
 */
export async function callFetcher(deps: PortalDeps, feature: Feature, url: string, customer: string): Promise<FetchResult> {
  const base = process.env["FETCHER_URL"];
  if (!base) return refusal(NOT_ANSWERING);
  try {
    const res = await fetch(`${base}/v/${deps.variant}/${deps.mode}/fetch`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ feature, url, customer }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    if (res.status === 503) {
      await res.body?.cancel();
      note(deps, "fetch worker: busy (503)");
      return refusal(BUSY);
    }
    if (res.status !== 200) {
      await res.body?.cancel();
      // An unregistered variant is a lesson that is not built yet: nothing to trace.
      if (res.status !== 404) note(deps, `fetch worker: answered ${res.status}`);
      return refusal(NOT_ANSWERING);
    }
    const body = await readCapped(res);
    let parsed: FetchResult | undefined;
    try {
      parsed = body === undefined ? undefined : parseResult(JSON.parse(body));
    } catch {
      parsed = undefined;
    }
    if (!parsed) {
      note(deps, "fetch worker: an answer that breaks the contract");
      return refusal(NOT_ANSWERING);
    }
    relay(deps, parsed.trace);
    return parsed;
  } catch (err) {
    note(deps, `fetch worker: ${err instanceof Error && err.name === "TimeoutError" ? "no answer in time" : "not reachable"}`);
    return refusal(NOT_ANSWERING);
  }
}

/**
 * After a blind import's page has gone out: asks the worker for the trace lines of that job's fetch
 * (it waits for the fetch to finish, 10 s at most) and posts them, so the presenter shows the outgoing
 * request although the customer's page never did. Never throws; beyond 16 waits at once it skips (a note).
 */
export async function relayJob(deps: PortalDeps, job: string): Promise<void> {
  const base = process.env["FETCHER_URL"];
  if (!base || !JOB_ID.test(job)) return;
  if (jobWaits >= MAX_JOB_WAITS) return note(deps, "fetch worker: import job: too many waits, trace skipped");
  jobWaits++;
  try {
    const res = await fetch(`${base}/job/${job}`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(JOB_CALL_TIMEOUT_MS) });
    if (res.status !== 200) {
      await res.body?.cancel();
      return note(deps, `fetch worker: import job: answered ${res.status}`);
    }
    const body = await readCapped(res);
    let lines: TraceLine[] | undefined;
    try {
      lines = body === undefined ? undefined : traceOf((JSON.parse(body) as Record<string, unknown>)["trace"]);
    } catch {
      lines = undefined;
    }
    if (!lines) return note(deps, "fetch worker: import job: an answer that breaks the contract");
    relay(deps, lines);
  } catch {
    note(deps, "fetch worker: import job: not reachable");
  } finally {
    jobWaits--;
  }
}
