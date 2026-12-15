import { test } from "node:test";
import assert from "node:assert/strict";
import { back, busy, cleared, closingIndex, finished, initialState, next, onBreach, onChapter, onClosing, onSummary, replayNext, showsStill, startReplay, toBreach } from "../../presenter/client/guide-state.ts";

test("the intro is index -1 and every step starts todo", () => {
  assert.deepEqual(initialState(3), { index: -1, status: ["todo", "todo", "todo"], replayTo: null, closing: 0, closingSeen: false, chapter: false, breach: false });
  assert.equal(initialState(2, 1).closing, 1);
  assert.equal(initialState(2, 2).closing, 2);
});

test("Next from the intro runs step 0; Next on a running step does nothing", () => {
  const { state, run } = next(initialState(3));
  assert.equal(run, 0);
  assert.equal(state.index, 0);
  assert.equal(state.status[0], "running");
  assert.ok(busy(state));
  assert.deepEqual(next(state), { state, run: null });
});

test("Back never undoes: Back then Next shows the done step without running it again", () => {
  let s = finished(next(initialState(3)).state, 0, true);
  s = next(s).state;
  s = finished(s, 1, true);
  s = back(s);
  assert.equal(s.index, 0);
  assert.deepEqual(s.status, ["done", "done", "todo"]);
  const r = next(s);
  assert.equal(r.run, null);
  assert.equal(r.state.index, 1);
  assert.equal(next(r.state).run, 2);
});

test("a failed step can be tried again with Next", () => {
  const s = finished(next(initialState(2)).state, 0, false);
  assert.equal(s.status[0], "failed");
  assert.equal(s.index, 0);
  const r = next(s);
  assert.equal(r.run, 0);
  assert.equal(r.state.status[0], "running");
});

test("Next at the last done step stays there", () => {
  let s = finished(next(initialState(1)).state, 0, true);
  const r = next(s);
  assert.equal(r.run, null);
  assert.equal(r.state.index, 0);
  s = r.state;
  assert.equal(s.index, 0);
});

test("Back from step 0 returns to the intro; Back at the intro stays; Back while running does nothing", () => {
  const running = next(initialState(2)).state;
  assert.equal(back(running), running);
  const s = finished(running, 0, true);
  assert.equal(back(s).index, -1);
  assert.equal(back(back(s)).index, -1);
});

test("cleared() after a Reset marks every step todo and keeps the view", () => {
  let s = finished(next(initialState(3)).state, 0, true);
  s = next(s).state;
  s = finished(s, 1, false);
  const c = cleared(s);
  assert.equal(c.index, 1);
  assert.deepEqual(c.status, ["todo", "todo", "todo"]);
});

test("cleared() keeps a step that is still running: a Reset's outcome never ends a step", () => {
  const s = next(next(finished(next(initialState(3)).state, 0, true)).state).state;
  assert.deepEqual(s.status, ["done", "running", "todo"]);
  const c = cleared(s);
  assert.deepEqual(c.status, ["todo", "running", "todo"]);
  assert.equal(busy(c), true);
});

test("replay runs 0..n-1 without stopping and lands on n, not run", () => {
  let s = { ...initialState(5), index: 3 };
  s = startReplay(s);
  assert.equal(s.replayTo, 3);
  assert.equal(s.index, -1);
  for (const i of [0, 1, 2]) {
    const r = replayNext(s);
    assert.equal(r.run, i);
    s = finished(r.state, i, true);
  }
  const end = replayNext(s);
  assert.equal(end.run, null);
  assert.equal(end.state.index, 3);
  assert.equal(end.state.replayTo, null);
  assert.deepEqual(end.state.status, ["done", "done", "done", "todo", "todo"]);
});

test("replay to the first step runs nothing and shows it", () => {
  const s = startReplay({ ...initialState(3), index: 0 });
  const r = replayNext(s);
  assert.equal(r.run, null);
  assert.equal(r.state.index, 0);
  assert.equal(r.state.replayTo, null);
});

test("replay stops at a failed step", () => {
  let s = startReplay({ ...initialState(4), index: 3 });
  let r = replayNext(s);
  s = finished(r.state, 0, true);
  r = replayNext(s);
  s = finished(r.state, 1, false);
  assert.equal(s.replayTo, null);
  assert.equal(s.index, 1);
  assert.equal(replayNext(s).run, null);
});

test("Back shows a still only on an ended step that a later step followed; the newest ended step is live", () => {
  const run = (s: ReturnType<typeof initialState>, ok = true) => {
    const r = next(s);
    return finished(r.state, r.run!, ok);
  };
  let s = run(run(run(initialState(4)))); // steps 0, 1, 2 done
  assert.equal(showsStill(s), false, "on the newest done step: live");
  s = back(s);
  assert.equal(s.index, 1);
  assert.equal(showsStill(s), true);
  s = back(back(s));
  assert.equal(s.index, -1);
  assert.equal(showsStill(s), false, "the intro: live");
  s = next(next(s).state).state;
  assert.equal(s.index, 1);
  assert.equal(showsStill(s), true);
  s = next(s).state;
  assert.equal(s.index, 2);
  assert.equal(showsStill(s), false, "Next onto the newest done step returns to live");
  // A failed step counts as ended; a running one is live.
  const failed = run(run(initialState(3)), false);
  assert.equal(showsStill(back(failed)), true);
  assert.equal(showsStill(failed), false);
  const running = next(run(initialState(3))).state;
  assert.equal(showsStill({ ...running, index: 0 }), true, "a step followed by a running one is a still");
  // After a Reset nothing has ended, so nothing is a still.
  assert.equal(showsStill(cleared(back(s))), false);
  // A replay lands on its target, not run: the step before it is the newest ended one, live.
  let r = startReplay({ ...s, index: 2 });
  for (let step = replayNext(r); step.run !== null; step = replayNext(r)) r = finished(step.state, step.run, true);
  r = replayNext(r).state;
  assert.equal(r.index, 2);
  assert.equal(showsStill(back(r)), false);
});

// ---- the closing slide (the guided stage's fix): index status.length, never run ---------------------

const runAll = (n: number, closing = 1) => {
  let s = initialState(n, closing);
  for (let i = 0; i < n; i++) {
    const r = next(s);
    s = finished(r.state, r.run!, true);
  }
  return s;
};

test("Next after the last done step shows the closing slide and runs nothing; Next there does nothing", () => {
  const s = runAll(2);
  assert.equal(s.index, 1);
  const r = next(s);
  assert.equal(r.run, null);
  assert.equal(r.state.index, 2, "the closing slide is one past the last step");
  assert.deepEqual(r.state.status, ["done", "done"]);
  assert.equal(r.state.closingSeen, true);
  assert.deepEqual(next(r.state), { state: r.state, run: null });
  // Without a closing slide the last step stays.
  assert.equal(next(finished(next(initialState(1)).state, 0, true)).state.index, 0);
});

test("the closing slide waits for the last step: a failed last step runs again first", () => {
  let s = initialState(1, 1);
  s = finished(next(s).state, 0, false);
  const r = next(s);
  assert.equal(r.run, 0, "Next tries the failed step again");
  assert.equal(r.state.index, 0);
});

test("Back from the closing slide shows the last step as a still; the closing slide itself is never a still", () => {
  const end = next(runAll(3)).state;
  assert.equal(showsStill(end), false);
  const b = back(end);
  assert.equal(b.index, 2);
  assert.equal(showsStill(b), true, "the last step, seen from the fix: its still");
  // Next on it goes back to the closing slide, running nothing.
  const r = next(b);
  assert.equal(r.run, null);
  assert.equal(r.state.index, 3);
  // Before the closing slide was shown, the newest step is live.
  assert.equal(showsStill(runAll(3)), false);
});

test("a Reset forgets that the closing slide was seen; a replay from it replays every step and lands on it", () => {
  const end = next(runAll(3)).state;
  const c = cleared(back(end));
  assert.equal(c.closingSeen, false);
  assert.equal(showsStill(c), false);
  let r = startReplay(end);
  assert.equal(r.replayTo, 3);
  assert.equal(r.closingSeen, false);
  const ran: number[] = [];
  for (let step = replayNext(r); step.run !== null; step = replayNext(r)) {
    ran.push(step.run);
    r = finished(step.state, step.run, true);
  }
  r = replayNext(r).state;
  assert.deepEqual(ran, [0, 1, 2], "the attack steps, each once");
  assert.equal(r.index, 3);
  assert.equal(r.replayTo, null);
  assert.equal(r.closingSeen, true);
  assert.equal(showsStill(back(r)), true);
});

// ---- two closing slides: the fix (status.length), then the recap (status.length + 1) ----------------

test("with two closing slides Next goes from the last step to the fix, then to the recap, then nothing", () => {
  const s = runAll(2, 2);
  const fix = next(s);
  assert.equal(fix.run, null);
  assert.equal(fix.state.index, 2);
  assert.equal(fix.state.closingSeen, true);
  assert.equal(onClosing(fix.state), true);
  assert.equal(onSummary(fix.state), false);
  assert.equal(closingIndex(fix.state), 2);
  const recap = next(fix.state);
  assert.equal(recap.run, null);
  assert.equal(recap.state.index, 3);
  assert.equal(onClosing(recap.state), true);
  assert.equal(onSummary(recap.state), true);
  assert.deepEqual(recap.state.status, ["done", "done"]);
  assert.deepEqual(next(recap.state), { state: recap.state, run: null });
  // One closing slide: the fix is the end, and there is no recap.
  const one = next(runAll(2, 1)).state;
  assert.equal(onSummary(one), false);
  assert.deepEqual(next(one), { state: one, run: null });
  assert.equal(closingIndex(initialState(2)), null);
});

test("Back from the recap shows the fix (live), and Back again the last step's still", () => {
  const recap = next(next(runAll(3, 2)).state).state;
  const fix = back(recap);
  assert.equal(fix.index, 3);
  assert.equal(onClosing(fix) && !onSummary(fix), true);
  assert.equal(showsStill(fix), false);
  assert.equal(showsStill(recap), false);
  const last = back(fix);
  assert.equal(showsStill(last), true);
  assert.equal(showsStill(back(last)), true, "every earlier ended step is a still once a closing slide was seen");
});

test("a replay from the recap replays every step and lands on the recap", () => {
  const recap = next(next(runAll(3, 2)).state).state;
  let r = startReplay(recap);
  assert.equal(r.replayTo, 4);
  const ran: number[] = [];
  for (let step = replayNext(r); step.run !== null; step = replayNext(r)) {
    ran.push(step.run);
    r = finished(step.state, step.run, true);
  }
  r = replayNext(r).state;
  assert.deepEqual(ran, [0, 1, 2]);
  assert.equal(r.index, 4);
  assert.equal(onSummary(r), true);
  assert.equal(r.closingSeen, true);
  assert.equal(r.replayTo, null);
  // From the fix of a two-slide stage, the replay lands on the fix.
  let f = startReplay(back(recap));
  for (let step = replayNext(f); step.run !== null; step = replayNext(f)) f = finished(step.state, step.run, true);
  f = replayNext(f).state;
  assert.equal(f.index, 3);
  assert.equal(onSummary(f), false);
  assert.equal(cleared(f).closingSeen, false);
});

// ---- breach chains (P-F8): the chapter slide at index -2 before the intro, the breach after the recap -----------

test("a chain lesson opens on its chapter slide (index -2); Next shows the intro, then runs step 0", () => {
  const s = initialState(3, 2, { chapter: true });
  assert.equal(s.index, -2);
  assert.equal(onChapter(s), true);
  assert.equal(onClosing(s), false);
  assert.equal(showsStill(s), false);
  const intro = next(s);
  assert.equal(intro.run, null);
  assert.equal(intro.state.index, -1);
  assert.equal(onChapter(intro.state), false);
  assert.equal(next(intro.state).run, 0);
  // Without the flag the stage opens on the intro, as before.
  assert.equal(initialState(3, 2).index, -1);
  assert.equal(onChapter(initialState(3, 2)), false);
});

test("Back from the intro shows the chapter slide; Back there does nothing; without a chapter Back on the intro does nothing", () => {
  const intro = next(initialState(2, 2, { chapter: true })).state;
  const chapter = back(intro);
  assert.equal(chapter.index, -2);
  assert.equal(onChapter(chapter), true);
  assert.equal(back(chapter), chapter);
  const plain = initialState(2, 2);
  assert.equal(back(plain), plain);
  // Back from step 0 is the intro, never the chapter.
  const step0 = finished(next(intro).state, 0, true);
  assert.equal(back(step0).index, -1);
});

test("the breach: Next on the last chapter's recap shows it; Next there does nothing; Back is the recap", () => {
  const recap = next(next(runAll2(3, { breach: true })).state).state;
  assert.equal(onSummary(recap), true);
  assert.equal(onBreach(recap), false);
  const r = next(recap);
  assert.equal(r.run, null);
  assert.equal(r.state.index, 5);
  assert.equal(onBreach(r.state), true);
  assert.equal(onClosing(r.state), false);
  assert.equal(onSummary(r.state), false);
  assert.equal(showsStill(r.state), false);
  assert.deepEqual(next(r.state), { state: r.state, run: null });
  const back1 = back(r.state);
  assert.equal(back1.index, 4);
  assert.equal(onSummary(back1), true);
  // Without the flag Next on the recap still does nothing.
  const plain = next(next(runAll(3, 2)).state).state;
  assert.deepEqual(next(plain), { state: plain, run: null });
});

test("the chapter and the breach are views only: no step runs, statuses stay, a replay from the breach lands on the recap", () => {
  const breach = next(next(next(runAll2(2, { chapter: true, breach: true })).state).state).state;
  assert.equal(onBreach(breach), true);
  assert.deepEqual(breach.status, ["done", "done"]);
  let r = startReplay(breach);
  assert.equal(r.replayTo, 3, "the recap, the last of the lesson's own slides");
  for (let step = replayNext(r); step.run !== null; step = replayNext(r)) r = finished(step.state, step.run, true);
  r = replayNext(r).state;
  assert.equal(onSummary(r), true);
  // A replay asked on the chapter slide lands on step 0, as from the intro.
  assert.equal(startReplay(initialState(2, 2, { chapter: true })).replayTo, 0);
  // A Reset keeps the view.
  assert.equal(cleared(breach).index, breach.index);
});

const runAll2 = (n: number, chain: { chapter?: boolean; breach?: boolean }) => {
  let s = initialState(n, 2, chain);
  if (onChapter(s)) s = next(s).state;
  for (let i = 0; i < n; i++) {
    const r = next(s);
    s = finished(r.state, r.run!, true);
  }
  return s;
};

test("N on the last chapter: toBreach shows the breach from any slide; nothing while a step runs or replays; no-op elsewhere", () => {
  // From the chapter slide, the intro, a step, the fix slide or the recap.
  let s = initialState(3, 2, { chapter: true, breach: true });
  assert.equal(onBreach(toBreach(s)), true);
  s = next(s).state; // the intro
  assert.equal(onBreach(toBreach(s)), true);
  const running = next(s).state;
  assert.equal(busy(running), true);
  assert.equal(toBreach(running), running, "a running step keeps the stage where it is");
  const step0 = finished(running, 0, true);
  const b = toBreach(step0);
  assert.equal(onBreach(b), true);
  assert.deepEqual(b.status, ["done", "todo", "todo"], "nothing runs, statuses stay");
  // Back from it skips the slides of an attack that didn't run: the newest done step (FW-1).
  assert.equal(back(b).index, 0);
  // Already there, or not a last chapter: unchanged.
  assert.equal(toBreach(b), b);
  const plain = initialState(3, 2, { chapter: true });
  assert.equal(toBreach(plain), plain);
  const replaying = startReplay(step0);
  assert.equal(toBreach(replaying), replaying);
});

test("FW-1: after N skipped steps, Back from the closing slides lands on the newest done step, never a todo one", () => {
  // N from the intro, then Back: nothing is done, so the intro.
  const intro = next(initialState(4, 2, { chapter: true, breach: true })).state;
  const fromIntro = toBreach(intro);
  const b1 = back(fromIntro);
  assert.equal(b1.index, -1, "the intro when no step is done");
  const r1 = next(b1);
  assert.equal(r1.run, 0, "Next then runs step 1, in order");
  // N from step 2 of 4, then Back three times: step 2, step 1, the intro.
  let s = intro;
  for (let i = 0; i < 2; i++) {
    const r = next(s);
    s = finished(r.state, r.run!, true);
  }
  assert.equal(s.index, 1);
  const b2 = toBreach(s);
  const back1 = back(b2);
  assert.equal(back1.index, 1, "the newest done step");
  assert.equal(showsStill(back1), true, "shown as it was");
  const back2 = back(back1);
  assert.equal(back2.index, 0);
  assert.equal(back(back2).index, -1);
  // Next from the newest done step runs the first todo step.
  assert.equal(next(back1).run, 2);
  // From the fix and the recap the same, once a step was skipped.
  const fix = { ...b2, index: 4 };
  const recap = { ...b2, index: 5 };
  assert.equal(back(fix).index, 1);
  assert.equal(back(recap).index, 1);
  // After a Reset on a closing slide nothing is done: Back is the intro.
  assert.equal(back(cleared(recap)).index, -1);
});

test("FW-1: with every step done, Back from the breach still walks the recap, the fix, then the last step", () => {
  const all = runAll2(3, { breach: true });
  const breach = next(next(next(all).state).state).state;
  assert.equal(onBreach(breach), true);
  const recap = back(breach);
  assert.equal(onSummary(recap), true);
  const fix = back(recap);
  assert.equal(fix.index, 3);
  assert.equal(back(fix).index, 2);
});
