// The guided stage's pointer: a decorative, aria-hidden arrow over the page that travels to the control
// a step uses, as a person's mouse would (an eased curve, guide-pace.ts's pointerPath), rests on it, and
// clicks it (a ripple). It never takes input (pointer-events: none) and never decides anything: the
// step's action runs on its own. Under reduced motion it jumps and shows no ripple.
import { PACE, pointerPath } from "./guide-pace.ts";
import type { Point } from "./guide-pace.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the pointer's tip is now; null while it has not been shown since the stage opened. */
let at: Point | null = null;

function pointer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-guide-pointer]");
}

export function hidePointer(): void {
  const p = pointer();
  at = null;
  if (!p) return;
  p.hidden = true;
  p.classList.remove("is-click");
  for (const a of p.getAnimations()) a.cancel();
}

/**
 * The point of `rect` the tip goes to: across the middle, a little above the centre, so the arrow's
 * body (below and right of its tip) still covers the control.
 */
export function aimAt(rect: Rect): Point {
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height * 0.35) };
}

/** Where a pointer that isn't shown yet comes from: a little below and left of its first target. */
function startFor(to: Point): Point {
  return { x: Math.max(0, to.x - 160), y: to.y + 120 };
}

/** How far the pointer has to travel to `rect`, for travelMs. */
export function distanceTo(rect: Rect): number {
  const to = aimAt(rect);
  const from = at ?? startFor(to);
  return Math.hypot(to.x - from.x, to.y - from.y);
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const place = (p: Point) => `translate(${p.x}px, ${p.y}px)`;

/**
 * Moves the pointer to `rect` (in `travelMs`, along an eased curve), rests `restMs`, and for a click
 * plays the ripple. Resolves when it is done. Under reduced motion it jumps and shows no ripple.
 */
export async function pointTo(rect: Rect, gesture: "click" | "type", o: { reducedMotion: boolean; travelMs: number; restMs: number; skipClick?: () => boolean }): Promise<void> {
  const p = pointer();
  if (!p) return;
  const to = aimAt(rect);
  const from = at ?? startFor(to);
  at = to;
  p.hidden = false;
  p.classList.remove("is-click");
  for (const a of p.getAnimations()) a.cancel();
  p.style.transform = place(to);
  if (!o.reducedMotion && o.travelMs > 0 && typeof p.animate === "function") {
    const frames = pointerPath(from, to).map((pt) => ({ transform: place(pt) }));
    const move = p.animate(frames, { duration: o.travelMs, easing: "ease-in-out" });
    await move.finished.catch(() => undefined);
  }
  if (o.restMs > 0) await wait(o.restMs);
  if (gesture === "click" && !o.reducedMotion && o.skipClick?.() !== true) {
    p.classList.add("is-click");
    await wait(PACE.rippleMs);
    p.classList.remove("is-click");
  }
}
