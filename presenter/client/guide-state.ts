// The guided presentation's state: which step is shown (-1 is the intro card) and what each step's
// status is. Pure and immutable, so it is unit-tested in Node. The rules the owner decided:
// - Next runs the shown step's successor (or the shown step itself when it failed or is still todo);
//   a done step is shown again, never run twice;
// - Back only moves the view back: it undoes nothing and changes no status;
// - "Reset and replay to here" (after a Reset) runs every step before the shown one, then shows it, not run.
// A stage with closing slides (the fix after the attack, then the recap) has one more index for each,
// from status.length: Next reaches the first once the last step is done, the next one from there, nothing
// runs on them, and Back from the first shows the last step's still.

export type StepStatus = "todo" | "running" | "done" | "failed";

export interface GuideState {
  readonly index: number;
  readonly status: readonly StepStatus[];
  /** While replaying: the step to land on (0-based; status.length and on are the closing slides). */
  readonly replayTo: number | null;
  /** How many closing slides end the stage (0, 1 the fix, 2 the fix and the recap), from index status.length; they run nothing. */
  readonly closing: number;
  /** A closing slide has been shown since the last Reset: every step before it is a still. */
  readonly closingSeen: boolean;
}

export function initialState(total: number, closing = 0): GuideState {
  return { index: -1, status: Array.from({ length: total }, () => "todo"), replayTo: null, closing, closingSeen: false };
}

export const busy = (s: GuideState): boolean => s.status.includes("running");

/** The index of the first closing slide (the fix), or null without one. */
export const closingIndex = (s: GuideState): number | null => (s.closing > 0 ? s.status.length : null);

/** A closing slide (the fix or the recap) is the one shown. */
export const onClosing = (s: GuideState): boolean => s.index >= s.status.length && s.index < s.status.length + s.closing;

/** The recap, the second closing slide, is the one shown. */
export const onSummary = (s: GuideState): boolean => s.closing >= 2 && s.index === s.status.length + 1;

function withStatus(s: GuideState, index: number, status: StepStatus): readonly StepStatus[] {
  return s.status.map((x, i) => (i === index ? status : x));
}

/** Next: `run` is the index to perform now, or null (a done step shown again, the closing slide, busy, or at the end). */
export function next(s: GuideState): { state: GuideState; run: number | null } {
  if (busy(s) || s.replayTo !== null) return { state: s, run: null };
  const shown = s.status[s.index];
  // The shown step is still to do (or failed): Next performs it.
  if (s.index >= 0 && (shown === "todo" || shown === "failed")) {
    return { state: { ...s, status: withStatus(s, s.index, "running") }, run: s.index };
  }
  const to = s.index + 1;
  if (to >= s.status.length && to < s.status.length + s.closing) return { state: { ...s, index: to, closingSeen: true }, run: null };
  if (to >= s.status.length) return { state: s, run: null };
  if (s.status[to] === "done") return { state: { ...s, index: to }, run: null };
  return { state: { ...s, index: to, status: withStatus(s, to, "running") }, run: to };
}

/** Back: one step back in the view; never changes a status. Does nothing while a step runs. */
export function back(s: GuideState): GuideState {
  if (busy(s) || s.replayTo !== null || s.index < 0) return s;
  return { ...s, index: s.index - 1 };
}

/** A performed step ended. A failure during a replay stops the replay on that step. */
export function finished(s: GuideState, index: number, ok: boolean): GuideState {
  const status = withStatus(s, index, ok ? "done" : "failed");
  if (!ok && s.replayTo !== null) return { ...s, index, status, replayTo: null };
  return { ...s, status };
}

/**
 * After any Reset: the targets are back to their seed, so nothing counts as done. The view stays. A
 * step still running keeps running: only its own end (finished) may change it.
 */
export function cleared(s: GuideState): GuideState {
  return { ...s, status: s.status.map((x) => (x === "running" ? x : "todo")), closingSeen: false };
}

/** Starts a replay to the shown step (or closing slide): back to the intro, every status cleared. */
export function startReplay(s: GuideState): GuideState {
  return { ...s, index: -1, status: s.status.map(() => "todo"), replayTo: Math.max(0, s.index), closingSeen: false };
}

/**
 * Back shows the step as it was (owner): the shown step is a still when it has ended (done or failed)
 * and a later step has run or is running since, or the closing slide has been shown since, so the live
 * view shows a later moment. The newest ended step, the intro, the closing slide and a step still to do
 * show the live view.
 */
export function showsStill(s: GuideState): boolean {
  const shown = s.status[s.index];
  if (s.index < 0 || (shown !== "done" && shown !== "failed")) return false;
  return s.closingSeen || s.status.some((x, i) => i > s.index && x !== "todo");
}

/** The next replay step to perform, or null when the replay has reached its target (then shown, not run). */
export function replayNext(s: GuideState): { state: GuideState; run: number | null } {
  if (s.replayTo === null || busy(s)) return { state: s, run: null };
  const to = s.index + 1;
  // A replay to a closing slide runs every step, then lands on that slide.
  if (to >= Math.min(s.replayTo, s.status.length)) {
    return { state: { ...s, index: s.replayTo, replayTo: null, closingSeen: s.closingSeen || s.replayTo >= s.status.length }, run: null };
  }
  return { state: { ...s, index: to, status: withStatus(s, to, "running") }, run: to };
}
