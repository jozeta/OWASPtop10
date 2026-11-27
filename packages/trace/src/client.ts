import type { TraceEvent } from "./types.ts";

const MAX_DETAIL = 4096;

export type Tracer = (e: Omit<TraceEvent, "service" | "at">) => void;

/** Fire-and-forget tracer: never throws, never rejects, does nothing without an endpoint. */
export function createTracer(opts: {
  service: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Tracer {
  const { service, endpoint, fetchImpl = fetch, timeoutMs = 500 } = opts;
  return (e) => {
    if (endpoint === undefined) return;
    try {
      const detail = e.detail.length > MAX_DETAIL ? `${e.detail.slice(0, MAX_DETAIL - 1)}\u2026` : e.detail;
      const event: TraceEvent = { ...e, detail, service, at: Date.now() };
      fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(timeoutMs),
      })
        .then((r) => r.body?.cancel())
        .catch(() => {});
    } catch {
      // tracing must never break the target
    }
  };
}
