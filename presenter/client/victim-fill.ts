// Types a lesson's payload into a field of the page in the Victim pane, for the guided presentation:
// posts `nordvik:fill` to the frame's exact current origin (never "*") and accepts answers only from
// that frame and origin. The page's frame.js does the typing and its own checks; this side shows only
// its own sentence for a refusal, never text from the frame.
import { frameOrigin } from "./victim-address.ts";

export const FILL_REASONS = ["bad-message", "no-field", "not-editable", "too-long", "no-submit", "invalid", "superseded", "no-answer", "no-page"] as const;
export type FillReason = (typeof FILL_REASONS)[number];
type PageReason = Exclude<FillReason, "no-answer" | "no-page">;
const PAGE_REASONS: readonly string[] = FILL_REASONS.filter((r) => r !== "no-answer" && r !== "no-page");

export interface FillRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FillReply =
  | { type: "nordvik:filling"; id: string; field: FillRect; submit: FillRect | null }
  | { type: "nordvik:filled"; id: string }
  | { type: "nordvik:fill-refused"; id: string; reason: PageReason };

const clamp = (n: number) => Math.min(10000, Math.max(0, n));

/** A finite rect from a frame's answer, clamped to 0..10000; null when it isn't one. */
export function rectOf(v: unknown): FillRect | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const nums = [o["x"], o["y"], o["width"], o["height"]];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [x, y, width, height] = nums as number[];
  return { x: clamp(x!), y: clamp(y!), width: clamp(width!), height: clamp(height!) };
}

/** A reply from frame.js, or null unless it is well formed and answers `id`. */
export function acceptFillReply(data: unknown, id: string): FillReply | null {
  if (typeof data !== "object" || data === null) return null;
  const o = data as Record<string, unknown>;
  if (o["id"] !== id) return null;
  if (o["type"] === "nordvik:filled") return { type: "nordvik:filled", id };
  if (o["type"] === "nordvik:fill-refused") {
    return typeof o["reason"] === "string" && PAGE_REASONS.includes(o["reason"]) ? { type: "nordvik:fill-refused", id, reason: o["reason"] as PageReason } : null;
  }
  if (o["type"] === "nordvik:filling") {
    const field = rectOf(o["field"]);
    const submit = o["submit"] === null ? null : rectOf(o["submit"]);
    if (field === null || (o["submit"] !== null && submit === null)) return null;
    return { type: "nordvik:filling", id, field, submit };
  }
  return null;
}

const REASON_TEXT: Record<FillReason, string> = {
  "bad-message": "Not typed: the page didn't understand the request.",
  "no-field": "Not typed: that page has no such field.",
  "not-editable": "Not typed: that field can't be typed into here.",
  "too-long": "Not typed: the text is too long for the page.",
  "no-submit": "Not typed: that page's form has no such button.",
  invalid: "Not typed: the form wouldn't accept it (another field is still empty).",
  superseded: "Not typed: a newer request replaced it.",
  "no-answer": "Not typed: the page in the Victim pane didn't answer.",
  "no-page": "Not typed: the Victim pane isn't showing a lab page yet.",
};

export function fillReasonText(reason: FillReason): string {
  return REASON_TEXT[reason];
}

/** A rect in the frame's viewport, moved onto the page and cut to the frame's box. */
export function pageRect(frame: FillRect, r: FillRect): FillRect {
  const x = Math.min(frame.x + r.x, frame.x + frame.width);
  const y = Math.min(frame.y + r.y, frame.y + frame.height);
  const right = Math.min(frame.x + r.x + r.width, frame.x + frame.width);
  const bottom = Math.min(frame.y + r.y + r.height, frame.y + frame.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

let counter = 0;
/** The fills still waiting for their answer: stopFill ends them. */
const pending = new Set<(result: { ok: false; reason: FillReason }) => void>();

/**
 * Stops a typing run in the Victim pane's page (the guide closed mid-step): the page types no
 * further keys and presses no button, and every fill still waiting ends with no-answer.
 */
export function stopFill(): void {
  const target = document.querySelector<HTMLIFrameElement>("iframe[data-victim]")?.contentWindow ?? null;
  const origin = frameOrigin();
  if (target && origin !== null) target.postMessage({ type: "nordvik:fill-stop" }, origin);
  for (const end of [...pending]) end({ ok: false, reason: "no-answer" });
}

export interface FillRequest {
  field: string;
  value: string;
  submit?: string | undefined;
  /** The whole typing run, spread over the value (frame.js caps it at 3000 ms); ignored with delays. */
  ms?: number;
  /** One wait per code point of the value, the human pace (frame.js's caps: 3000 ms first, 1000 ms each, 120 s in all). */
  delays?: number[] | undefined;
  /** The wait after the last key before the button is pressed (frame.js caps it at 3000 ms). */
  submitDelay?: number | undefined;
  /** Where the field (and the submit button) are on the page, when the page starts typing. */
  onFilling?: (r: { field: FillRect; submit: FillRect | null }) => void;
}

/** How long to wait for the page's answer: the typing, the wait before the submit, and 3 s. */
export function fillAnswerTimeoutMs(o: Pick<FillRequest, "ms" | "delays" | "submitDelay">): number {
  const typing = (o.delays ?? [o.ms ?? 0]).reduce((s, n) => s + n, 0);
  return typing + (o.submitDelay ?? 0) + 3000;
}

/** Types into the Victim pane's page. Resolves once the page has typed it (and pressed submit), or refused. */
export function fillVictim(o: FillRequest): Promise<{ ok: true } | { ok: false; reason: FillReason }> {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  const target = frame?.contentWindow ?? null;
  const origin = frameOrigin();
  if (!frame || !target || origin === null) return Promise.resolve({ ok: false, reason: "no-page" });
  counter += 1;
  const id = `fill-${counter}`;
  return new Promise((resolve) => {
    const end = (result: { ok: true } | { ok: false; reason: FillReason }) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      pending.delete(end);
      resolve(result);
    };
    pending.add(end);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== target || e.origin !== origin) return;
      const reply = acceptFillReply(e.data, id);
      if (reply === null) return;
      if (reply.type === "nordvik:filling") {
        const box = frame.getBoundingClientRect();
        o.onFilling?.({ field: pageRect(box, reply.field), submit: reply.submit ? pageRect(box, reply.submit) : null });
      } else if (reply.type === "nordvik:filled") end({ ok: true });
      else end({ ok: false, reason: reply.reason });
    };
    const timer = window.setTimeout(() => end({ ok: false, reason: "no-answer" }), fillAnswerTimeoutMs(o));
    window.addEventListener("message", onMessage);
    const msg: Record<string, unknown> = { type: "nordvik:fill", id, field: o.field, value: o.value, ms: o.ms ?? 0 };
    if (o.submit !== undefined) msg["submit"] = o.submit;
    if (o.delays !== undefined) msg["delays"] = o.delays;
    if (o.submitDelay !== undefined) msg["submitDelay"] = o.submitDelay;
    target.postMessage(msg, origin);
  });
}
