export const MODES = ["vulnerable", "naive", "fixed"] as const;
export type Mode = (typeof MODES)[number];

export const TRACE_KINDS = ["sql", "nosql", "shell", "fetch", "session", "connection", "note", "browser"] as const;
export type TraceKind = (typeof TRACE_KINDS)[number];

/** What a target did, as reported to the presenter app. */
export interface TraceEvent {
  service: string;
  variant: string;
  mode: Mode;
  kind: TraceKind;
  detail: string;
  at: number;
}

export class TraceEventError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "TraceEventError";
  }
}
