import type { TraceEvent } from "./types.ts";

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
      const event: TraceEvent = { ...e, service, at: Date.now() };
      fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(timeoutMs),
      }).catch(() => {});
    } catch {
      // tracing must never break the target
    }
  };
}
