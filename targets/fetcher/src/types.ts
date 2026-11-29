// The fetch worker's contract with the portal (Task 5) and with the A10 mode files.
import type { Mode } from "../../../packages/trace/src/types.ts";

export type { Mode };
export type Feature = "preview" | "logo" | "webhook" | "import";
export const FEATURES: readonly Feature[] = ["preview", "logo", "webhook", "import"];

export interface FetchRequest { variant: string; mode: Mode; feature: Feature; url: string; customer: string }
/** A line for the presenter's trace. The worker is off nordvik and posts none: the portal posts these. */
export interface TraceLine { kind: "fetch" | "note"; detail: string }
export type FetchResult =
  | { kind: "refused"; message: string; trace: TraceLine[] }
  | { kind: "preview"; title: string; description: string; snippet: string; host: string; trace: TraceLine[] }
  | { kind: "logo"; image?: { type: "image/png" | "image/jpeg" | "image/gif"; base64: string }; notImage?: { contentType: string; bytes: number; text?: string }; trace: TraceLine[] }
  | { kind: "webhook"; delivered?: { status: number; ms?: number; remoteIp?: string; body?: string }; failed?: { error: string }; trace: TraceLine[] }
  | { kind: "import"; queued: true; job?: string; trace: TraceLine[] };
export type FetchHandler = (req: FetchRequest) => Promise<FetchResult>;

/** Variant id → its mode handlers (`variants/index.ts`). */
export type Registry = Readonly<Record<string, Partial<Record<Mode, FetchHandler>>>>;
