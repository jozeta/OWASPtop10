// The guided stage's pointer: a decorative, aria-hidden arrow over the page that travels to the control
// a step uses, as a person's mouse would (an eased curve, guide-pace.ts's pointerPath), rests on it, and
// clicks it (a ripple). It never takes input (pointer-events: none) and never decides anything: the
// step's action runs on its own. Under reduced motion it jumps and shows no ripple. After a click into
// something it then types into (a field, the address bar, the terminal) it steps aside (restBeside,
// restInCorner), so it never covers the text being typed.
import { PACE, pointerPath } from "./guide-pace.ts";
import type { Point } from "./guide-pace.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The pointer's square: its side and where its tip lies inside it (`.guide-pointer`: 2.25rem with margins
 * -0.25rem and -0.4rem, so the box starts 0.4rem left of and 0.25rem above the tip). The defaults are for a
 * 16 px root; the stage measures the element (pointerGeometry), since projector mode scales the root font.
 */
export interface PointerGeometry {
  size: number;
  tipX: number;
  tipY: number;
}

export const POINTER_PX = 36;
export const STEP_ASIDE_GAP_PX = 10;
export const POINTER_GEOMETRY: PointerGeometry = { size: POINTER_PX, tipX: 6.4, tipY: 4 };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));

/** The tip's point for a square whose top-left corner is (left, top). */
const tipOf = (left: number, top: number, g: PointerGeometry): Point => ({ x: left + g.tipX, y: top + g.tipY });

/**
 * Where the pointer rests beside `box` (a field or the address bar it just clicked): its square just below
 * the box (STEP_ASIDE_GAP_PX), above it when there is no room below, the tip near the box's left end
 * (min(24, half its width) in), and the whole square clamped inside `pane`. Returns the tip's point.
 */
export function restBeside(box: Rect, pane: Rect, g: PointerGeometry = POINTER_GEOMETRY): Point {
  const left = clamp(box.x + Math.min(24, box.width / 2) - g.tipX, pane.x, pane.x + pane.width - g.size);
  const below = box.y + box.height + STEP_ASIDE_GAP_PX;
  const top = below + g.size <= pane.y + pane.height ? below : box.y - STEP_ASIDE_GAP_PX - g.size;
  return tipOf(left, clamp(top, pane.y, pane.y + pane.height - g.size), g);
}

/** Where the pointer rests in a box it typed into as a whole (the terminal): 8 px inside its bottom-right corner. */
export function restInCorner(box: Rect, g: PointerGeometry = POINTER_GEOMETRY): Point {
  return tipOf(box.x + box.width - g.size - 8, box.y + box.height - g.size - 8, g);
}

/** Null when the pointer's square with its tip at `at` doesn't overlap `avoid`; else where it rests clear of it. */
export function clearOf(at: Point, avoid: Rect, pane: Rect, g: PointerGeometry = POINTER_GEOMETRY): Point | null {
  const x = at.x - g.tipX;
  const y = at.y - g.tipY;
  const apart = x + g.size <= avoid.x || avoid.x + avoid.width <= x || y + g.size <= avoid.y || avoid.y + avoid.height <= y;
  return apart ? null : restBeside(avoid, pane, g);
}

/** Where the pointer's tip is now; null while it has not been shown since the stage opened. */
let at: Point | null = null;

/** Where the pointer's tip is now (null while it isn't shown): a highlight moves it clear of the mark. */
export function pointerAt(): Point | null {
  return at;
}

function pointer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-guide-pointer]");
}

/** The pointer's measured square (its computed size and margins; the defaults when it can't be read). */
export function pointerGeometry(): PointerGeometry {
  const p = pointer();
  if (!p) return POINTER_GEOMETRY;
  const cs = getComputedStyle(p);
  const size = parseFloat(cs.width);
  const tipX = -parseFloat(cs.marginLeft);
  const tipY = -parseFloat(cs.marginTop);
  return [size, tipX, tipY].every(Number.isFinite) && size > 0 ? { size, tipX, tipY } : POINTER_GEOMETRY;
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

/**
 * Moves the pointer to the tip point `p` (in `travelMs`, along the same eased curve) without a click: the
 * step aside after a typing click. Under reduced motion (or with no travel) it jumps.
 */
export async function restAt(p: Point, o: { reducedMotion: boolean; travelMs: number }): Promise<void> {
  const el = pointer();
  if (!el || el.hidden) return;
  const from = at ?? p;
  at = p;
  for (const a of el.getAnimations()) a.cancel();
  el.style.transform = place(p);
  if (!o.reducedMotion && o.travelMs > 0 && typeof el.animate === "function") {
    const frames = pointerPath(from, p).map((pt) => ({ transform: place(pt) }));
    const move = el.animate(frames, { duration: o.travelMs, easing: "ease-in-out" });
    await move.finished.catch(() => undefined);
  }
}
