import { MODES, TRACE_KINDS, TraceEventError } from "./types.ts";
import type { Mode, TraceEvent, TraceKind } from "./types.ts";

const NAME = /^[a-z0-9-]{1,64}$/;
const MAX_DETAIL = 4096;

function name(value: unknown, field: string): string {
  if (typeof value !== "string" || !NAME.test(value)) throw new TraceEventError(`invalid ${field}`);
  return value;
}

/** Validates untrusted input and returns a clean event with only the known keys. */
export function parseTraceEvent(input: unknown): TraceEvent {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new TraceEventError("event must be an object");
  }
  const o = input as Record<string, unknown>;
  const service = name(o["service"], "service");
  const variant = name(o["variant"], "variant");
  if (!(MODES as readonly unknown[]).includes(o["mode"])) throw new TraceEventError("invalid mode");
  if (!(TRACE_KINDS as readonly unknown[]).includes(o["kind"])) throw new TraceEventError("invalid kind");
  const detail = o["detail"];
  if (typeof detail !== "string" || detail.length > MAX_DETAIL) throw new TraceEventError("invalid detail");
  const at = o["at"];
  if (typeof at !== "number" || !Number.isFinite(at)) throw new TraceEventError("invalid at");
  return { service, variant, mode: o["mode"] as Mode, kind: o["kind"] as TraceKind, detail, at };
}
