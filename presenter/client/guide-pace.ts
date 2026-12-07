// The guided stage's pace: how a real person would use the app, slowly enough that the room follows.
// One place for every number, pure, unit-tested in Node (the design's "Pace" section). Tuning is one edit.

export const PACE = {
  travelMinMs: 700, travelMaxMs: 1000, travelFarPx: 1200,
  restMs: 300, rippleMs: 300, clickToTypeMs: 250, stepAsideMs: 200,
  humanCps: 9, jitter: 0.3, punctPauseMs: 120, beforeEnterMs: 400,
  humanChars: 40, fastCps: 25, longTextBudgetMs: 10_000, fillMaxTotalMs: 120_000,
  afterActionMs: 600, transitionMs: 300,
  reduced: { restMs: 100, clickToTypeMs: 0, beforeEnterMs: 150, afterActionMs: 300 },
} as const;

export interface Pauses { restMs: number; clickToTypeMs: number; beforeEnterMs: number; afterActionMs: number }
export interface Point { x: number; y: number }

/** A space or punctuation; keys.py uses the same class. */
export const PUNCT = /[ \t.,;:!?]/;

const round = (x: number): number => Math.floor(x + 0.5);

export function pauses(reducedMotion: boolean): Pauses {
  if (reducedMotion) return { ...PACE.reduced };
  return { restMs: PACE.restMs, clickToTypeMs: PACE.clickToTypeMs, beforeEnterMs: PACE.beforeEnterMs, afterActionMs: PACE.afterActionMs };
}

/** How long the pointer takes to travel `distancePx`: 700 ms close by up to 1000 ms far away; a jump when reduced. */
export function travelMs(distancePx: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  const t = Math.min(1, Math.max(0, distancePx) / PACE.travelFarPx);
  return Math.round(PACE.travelMinMs + (PACE.travelMaxMs - PACE.travelMinMs) * t);
}

/**
 * The wait before a field's first key: the longest travel, the rest, the click's ripple, the step aside off
 * the field and the click-to-type pause (reduced: no ripple and the step aside is a jump).
 */
export function leadInMs(reducedMotion: boolean): number {
  const p = pauses(reducedMotion);
  const aside = reducedMotion ? 0 : PACE.rippleMs + PACE.stepAsideMs;
  return travelMs(PACE.travelFarPx, reducedMotion) + p.restMs + aside + p.clickToTypeMs;
}

function humanDelays(chars: string[], rand: () => number): number[] {
  const base = 1000 / PACE.humanCps;
  return chars.map((_, i) => {
    const jitter = 1 + PACE.jitter * (2 * rand() - 1);
    const pause = i > 0 && PUNCT.test(chars[i - 1]!) ? PACE.punctPauseMs : 0;
    return round(base * jitter) + pause;
  });
}

/** One delay per code point: the wait before that key. */
export function typingDelays(text: string, o: { human: boolean; reducedMotion: boolean }, rand: () => number = Math.random): number[] {
  const chars = Array.from(text);
  if (o.reducedMotion) return chars.map(() => 0);
  if (o.human) {
    const all = humanDelays(chars, rand);
    if (all.reduce((s, n) => s + n, 0) <= PACE.fillMaxTotalMs) return all;
  }
  const head = humanDelays(chars.slice(0, PACE.humanChars), rand);
  const tailCount = chars.length - head.length;
  if (tailCount <= 0) return head;
  const headSum = head.reduce((s, n) => s + n, 0);
  const fastMs = round(1000 / PACE.fastCps);
  // The tail shares what is left of the 10 s budget: 40 ms a key at most, so the longest fence keys.py
  // takes (4096 characters) gets about 2 ms a key, and never less than 0 when the head alone is long.
  const tail = Math.max(0, Math.min(fastMs, Math.floor((PACE.longTextBudgetMs - headSum) / tailCount)));
  return [...head, ...Array<number>(tailCount).fill(tail)];
}

/** A quadratic Bezier from `from` to `to`; the control point sits off the midpoint, always to the same side. */
export function pointerPath(from: Point, to: Point, steps = 24): Point[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return Array.from({ length: steps + 1 }, () => ({ x: from.x, y: from.y }));
  const bend = Math.min(120, 0.15 * dist);
  const cx = (from.x + to.x) / 2 + (-dy / dist) * bend;
  const cy = (from.y + to.y) / 2 + (dx / dist) * bend;
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({ x: u * u * from.x + 2 * u * t * cx + t * t * to.x, y: u * u * from.y + 2 * u * t * cy + t * t * to.y });
  }
  return out;
}
