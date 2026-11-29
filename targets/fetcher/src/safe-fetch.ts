// The hop loop every Fixed mode fetches with (R6). The mode file decides the policy (which host names,
// how many bytes); this loop does the same for each hop, so no later Fixed mode writes its own:
//   parse the URL → scheme http/https only (after parsing, so `HTTP:` and `FILE:` are what they are) →
//   no userinfo → the exact host name on the list, the default port → resolveChecked (every answer
//   checked) → getPinned (connects to that one address, never follows a redirect).
// A 3xx is followed by hand: its Location is resolved against the current URL and goes through every
// step again. At most MAX_HOPS redirects are followed; the next one is refused. One time budget
// covers all hops. A refusal happens before any connection, and no fetched body ever reaches an error.
import { getPinned, resolveChecked } from "./guard.ts";
import type { Pin, PinnedResponse } from "./guard.ts";
import type { TraceLine } from "./types.ts";

export const MAX_HOPS = 3;
export const TIMEOUT_MS = 3000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export interface SafeFetchPolicy {
  /** Exact, lower-case host names (no trailing dot): a fetch may only go to these. */
  hosts: readonly string[];
  /** The body cap: past it the socket is destroyed and the answer is `too-large`. */
  maxBytes: number;
  maxHops?: number;
  timeoutMs?: number;
  /**
   * The request to send: a GET without a body by default, or a POST with the caller's headers and body.
   * A redirect is followed by the HTTP rules: 301, 302 and 303 become a GET without the body (and without
   * its content-type), 307 and 308 repeat the request. Every hop goes through the same checks.
   */
  request?: { method: "GET" | "POST"; headers?: Record<string, string>; body?: string };
}

export interface SafeFetchDeps {
  resolve?: (host: string) => Promise<Pin | { refused: string }>;
  get?: typeof getPinned;
}

export type SafeFetchResult =
  | { kind: "ok"; url: URL; address: string; response: { status: number; headers: Record<string, string>; body: Buffer }; ms: number; trace: TraceLine[] }
  /**
   * `hop` is the request that was refused: 1 is the URL the caller gave, 2 and up a redirect Location.
   * `cause` is set for the two refusals that are not about a host: more redirects than the cap, a Location that is no URL.
   */
  | { kind: "refused"; hop: number; cause?: "too-many-redirects" | "bad-location"; trace: TraceLine[] }
  | { kind: "failed"; error: "timeout" | "too-large" | "connect"; trace: TraceLine[] };

/** A URL or header value as it goes into a trace line: no control characters, at most 120 characters. */
// eslint-disable-next-line no-control-regex -- the point is to remove control characters
const show = (s: string) => [...s.replace(/[\u0000-\u001f\u007f-\u009f]/g, "·")].slice(0, 120).join("") + (s.length > 120 ? "…" : "");
const size = (n: number) => (n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(1)} KB`);

/** Why `url` may not be fetched under `hosts`, or null when it may. */
export function urlRefusal(url: URL, hosts: readonly string[]): string | null {
  const scheme = url.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") return `the scheme ${scheme} is not allowed`;
  if (url.username !== "" || url.password !== "") return "userinfo in a link is not allowed";
  if (!hosts.includes(url.hostname)) return `${show(url.hostname)} is not an allowed host`;
  // Port 80 for http and 443 for https parse to "": anything left is a port the list does not name.
  if (url.port !== "") return `port ${url.port} is not allowed`;
  return null;
}

/** `p`, or `timeout` when it has not settled by `ms`. */
async function within<T>(ms: number, p: Promise<T>): Promise<T | "timeout"> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<"timeout">((resolve) => (timer = setTimeout(() => resolve("timeout"), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

export async function safeFetch(start: URL, policy: SafeFetchPolicy, deps: SafeFetchDeps = {}): Promise<SafeFetchResult> {
  const resolve = deps.resolve ?? ((host: string) => resolveChecked(host));
  const get = deps.get ?? getPinned;
  const maxHops = policy.maxHops ?? MAX_HOPS;
  // WHATWG URL lower-cases host names, so the list is compared lower-case too.
  const hosts = policy.hosts.map((h) => h.toLowerCase());
  const budget = policy.timeoutMs ?? TIMEOUT_MS;
  const began = Date.now();
  const trace: TraceLine[] = [];
  const note = (detail: string) => trace.push({ kind: "note", detail: `fixed: ${detail}` });
  let url = start;
  let request: NonNullable<SafeFetchPolicy["request"]> = policy.request ?? { method: "GET" };
  for (let hop = 1; ; hop++) {
    const label = hop === 1 ? "" : `hop ${hop} Location ${show(url.href)} `;
    const why = urlRefusal(url, hosts);
    if (why) {
      note(hop === 1 ? `${why} → refused` : `${label}→ refused (${why})`);
      return { kind: "refused", hop, trace };
    }
    const left = () => budget - (Date.now() - began);
    if (left() <= 0) return { kind: "failed", error: "timeout", trace };
    const pin = await within(left(), resolve(url.hostname));
    if (pin === "timeout") return { kind: "failed", error: "timeout", trace };
    if ("refused" in pin) {
      note(`${hop === 1 ? "" : label}${show(pin.refused)} → refused`);
      return { kind: "refused", hop, trace };
    }
    note(`${url.hostname} → ${pin.address} (pinned)`);
    const remaining = left();
    if (remaining <= 0) return { kind: "failed", error: "timeout", trace };
    const t0 = Date.now();
    // getPinned arms its own timer only once it has a slot, so the wait for a slot is bounded here too:
    // one budget covers queue, connect and transfer.
    const abandon = new AbortController();
    const answer = await within(remaining, get(url, pin, {
      signal: abandon.signal,
      timeoutMs: remaining,
      maxBytes: policy.maxBytes,
      method: request.method,
      ...(request.body === undefined ? {} : { body: request.body }),
      headers: { "user-agent": "nordvik-fetch-worker", accept: "text/html,*/*;q=0.5", ...request.headers },
    }));
    // Out of time while still queued for a slot: leave the queue, so the request never connects later.
    if (answer === "timeout") abandon.abort();
    const res: PinnedResponse = answer === "timeout" ? { error: "timeout" } : answer;
    if ("error" in res) {
      trace.push({ kind: "fetch", detail: `pinned ${request.method} ${show(url.href)} → ${pin.address} → ${res.error}, ${Date.now() - t0} ms` });
      return { kind: "failed", error: res.error, trace };
    }
    trace.push({ kind: "fetch", detail: `pinned ${request.method} ${show(url.href)} → ${pin.address} → ${res.status}, ${size(res.body.length)}` });
    if (!REDIRECTS.has(res.status) || res.location === undefined) {
      return { kind: "ok", url, address: pin.address, response: { status: res.status, headers: res.headers, body: res.body }, ms: Date.now() - began, trace };
    }
    if (hop > maxHops) {
      note(`hop ${hop + 1} Location ${show(res.location)} → refused (more than ${maxHops} redirects)`);
      return { kind: "refused", hop: hop + 1, cause: "too-many-redirects", trace };
    }
    // 301, 302 and 303 turn a POST into a GET without its body (what every client does); 307 and 308 repeat it.
    if (request.method === "POST" && ![307, 308].includes(res.status)) request = { method: "GET" };
    let next: URL;
    try {
      next = new URL(res.location, url);
    } catch {
      note(`hop ${hop + 1} Location ${show(res.location)} → refused (not a URL)`);
      return { kind: "refused", hop: hop + 1, cause: "bad-location", trace };
    }
    // Whatever the caller attached (an API key, a cookie, the event body) belongs to the origin it was
    // meant for: another origin, even another allowlisted one, gets a plain GET, and so does every later hop.
    if (next.origin !== url.origin) request = { method: "GET" };
    url = next;
  }
}
