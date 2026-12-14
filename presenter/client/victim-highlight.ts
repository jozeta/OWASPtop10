// Marks the text the room should notice in the page in the Victim pane, for the guided stage: posts
// `nordvik:highlight` to the frame's exact current origin (never "*") and accepts answers only from that
// frame and origin. The page's frame.js does the marking, as text only, and its own checks; this side
// takes back no text from the frame, only a rect. A page that is still drawing (a result loading, a page
// that refreshes) may not have the text yet, so the stage asks again about every HIGHLIGHT_RETRY_MS, for at
// most HIGHLIGHT_WAIT_MS (F8); a page without frame.js (raw text, JSON) never answers, and that is "missing".
import { frameOrigin } from "./victim-address.ts";
import { pageRect, rectOf } from "./victim-fill.ts";
import type { FillRect } from "./victim-fill.ts";

export const HIGHLIGHT_WAIT_MS = 8000;
export const HIGHLIGHT_RETRY_MS = 300;

const REASONS: readonly string[] = ["bad-message", "not-found"];
type Reason = "bad-message" | "not-found";

export type HighlightReply = { type: "nordvik:highlighted"; id: string; rect: FillRect } | { type: "nordvik:highlight-refused"; id: string; reason: Reason };

/** A reply from frame.js, or null unless it is well formed and answers `id`. */
export function acceptHighlightReply(data: unknown, id: string): HighlightReply | null {
  if (typeof data !== "object" || data === null) return null;
  const o = data as Record<string, unknown>;
  if (o["id"] !== id) return null;
  if (o["type"] === "nordvik:highlighted") {
    const rect = rectOf(o["rect"]);
    return rect === null ? null : { type: "nordvik:highlighted", id, rect };
  }
  if (o["type"] === "nordvik:highlight-refused") {
    return typeof o["reason"] === "string" && REASONS.includes(o["reason"]) ? { type: "nordvik:highlight-refused", id, reason: o["reason"] as Reason } : null;
  }
  return null;
}

let counter = 0;

/**
 * Asks the Victim pane's page to mark `text`. Resolves with the mark's rect on the presenter's page (cut to
 * the frame's box) once the page has marked it, else `{ found: false }`: the page refused the text, never
 * had it within the wait (`waitMs`, HIGHLIGHT_WAIT_MS by default), never answered, or `signal` ended the wait.
 */
export function highlightVictim(text: string, o: { signal?: AbortSignal; waitMs?: number } = {}): Promise<{ found: true; rect: FillRect } | { found: false }> {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  if (!frame || o.signal?.aborted) return Promise.resolve({ found: false });
  counter += 1;
  const id = `highlight-${counter}`;
  return new Promise((resolve) => {
    let asked: { target: Window; origin: string } | null = null;
    let retry = 0;
    const end = (result: { found: true; rect: FillRect } | { found: false }) => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(deadline);
      window.clearTimeout(retry);
      o.signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = () => end({ found: false });
    // Each ask goes to the frame's origin of the moment (a navigation may have changed it), and only that answers.
    const ask = () => {
      const target = frame.contentWindow;
      const origin = frameOrigin();
      if (target && origin !== null) {
        asked = { target, origin };
        target.postMessage({ type: "nordvik:highlight", id, text }, origin);
      }
      retry = window.setTimeout(ask, HIGHLIGHT_RETRY_MS);
    };
    const onMessage = (e: MessageEvent) => {
      if (asked === null || e.source !== asked.target || e.origin !== asked.origin) return;
      const reply = acceptHighlightReply(e.data, id);
      if (reply === null) return;
      if (reply.type === "nordvik:highlighted") end({ found: true, rect: pageRect(frame.getBoundingClientRect(), reply.rect) });
      // The text itself is refused: asking again changes nothing. Not found: the next ask may find it.
      else if (reply.reason === "bad-message") end({ found: false });
    };
    const deadline = window.setTimeout(() => end({ found: false }), o.waitMs ?? HIGHLIGHT_WAIT_MS);
    window.addEventListener("message", onMessage);
    o.signal?.addEventListener("abort", onAbort);
    ask();
  });
}
