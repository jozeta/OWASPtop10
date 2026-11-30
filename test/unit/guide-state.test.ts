import { test } from "node:test";
import assert from "node:assert/strict";
import { back, busy, cleared, finished, initialState, next, replayNext, showsStill, startReplay } from "../../presenter/client/guide-state.ts";

test("the intro is index -1 and every step starts todo", () => {
  assert.deepEqual(initialState(3), { index: -1, status: ["todo", "todo", "todo"], replayTo: null });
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
