import { test } from "node:test";
import assert from "node:assert/strict";
import { PACE, leadInMs, pauses, pointerPath, travelMs, typingDelays } from "../../presenter/client/guide-pace.ts";

const human = { human: true, reducedMotion: false };
const fast = { human: false, reducedMotion: false };
const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);

test("the pace numbers are the design's", () => {
  assert.deepEqual(PACE, {
    travelMinMs: 700, travelMaxMs: 1000, travelFarPx: 1200,
    restMs: 300, rippleMs: 300, clickToTypeMs: 250, stepAsideMs: 200,
    humanCps: 9, jitter: 0.3, punctPauseMs: 120, beforeEnterMs: 400,
    humanChars: 40, fastCps: 25, longTextBudgetMs: 10_000, fillMaxTotalMs: 120_000,
    afterActionMs: 600, transitionMs: 300,
    reduced: { restMs: 100, clickToTypeMs: 0, beforeEnterMs: 150, afterActionMs: 300 },
  });
});

test("pointer travel: 700 ms close by, 1000 ms far away, 0 under reduced motion", () => {
  assert.equal(travelMs(0, false), 700);
  assert.equal(travelMs(600, false), 850);
  assert.equal(travelMs(1200, false), 1000);
  assert.equal(travelMs(5000, false), 1000);
  assert.equal(travelMs(600, true), 0);
});

test("typing: about 9 keys a second, +-30 % per key", () => {
  assert.deepEqual(typingDelays("abcd", human, () => 0.5), [111, 111, 111, 111]);
  assert.deepEqual(typingDelays("abcd", human, () => 0), [78, 78, 78, 78]);
  assert.deepEqual(typingDelays("abcd", human, () => 1), [144, 144, 144, 144]);
});

test("a space or punctuation makes the next key wait 120 ms longer", () => {
  assert.deepEqual(typingDelays("a b.c", human, () => 0.5), [111, 111, 231, 111, 231]);
});

test("after 40 characters a long text runs at 25 keys a second", () => {
  const d = typingDelays("a".repeat(100), fast, () => 0.5);
  assert.equal(d.length, 100);
  assert.ok(d.slice(0, 40).every((n) => n === 111));
  assert.ok(d.slice(40).every((n) => n === 40));
});

test("a long text ends within about 10 s", () => {
  const d = typingDelays("a".repeat(4096), fast, () => 1);
  assert.ok(sum(d) <= 10_000);
  assert.ok(d.every((n) => n >= 0));
  assert.ok(d.slice(0, 40).every((n) => n === 144));
});

test("the copy: payload is typed at the human pace throughout", () => {
  assert.ok(typingDelays("a".repeat(100), human, () => 0.5).every((n) => n === 111));
});

test("a human payload longer than 120 s falls back to the long-text rule", () => {
  const t = "a".repeat(1500);
  assert.deepEqual(typingDelays(t, human, () => 0.5), typingDelays(t, fast, () => 0.5));
});

test("reduced motion: the text appears at once and the pauses are shortened", () => {
  assert.ok(typingDelays("hello world", { human: true, reducedMotion: true }).every((n) => n === 0));
  assert.deepEqual(pauses(true), PACE.reduced);
  assert.deepEqual(pauses(false), { restMs: 300, clickToTypeMs: 250, beforeEnterMs: 400, afterActionMs: 600 });
  // The pointer's longest travel, its rest, the click's ripple, the step aside, then the click-to-type pause.
  assert.equal(leadInMs(false), 1000 + 300 + 250 + 300 + 200);
  assert.equal(leadInMs(true), 100);
});

test("one delay per code point", () => {
  assert.equal(typingDelays("é😀a", human).length, 3);
});

test("the pointer travels on a curve", () => {
  const p = pointerPath({ x: 0, y: 0 }, { x: 1000, y: 0 }, 24);
  assert.equal(p.length, 25);
  assert.deepEqual(p[0], { x: 0, y: 0 });
  assert.deepEqual(p[24], { x: 1000, y: 0 });
  const mid = Math.abs(p[12]!.y);
  assert.ok(mid > 0 && mid <= 120);
  const same = pointerPath({ x: 5, y: 7 }, { x: 5, y: 7 }, 10);
  assert.ok(same.every((q) => q.x === 5 && q.y === 7));
});

test("the human head is exactly 40 characters: 40 stay human, the 41st is fast", () => {
  assert.deepEqual(typingDelays("a".repeat(40), fast, () => 0.5), Array<number>(40).fill(111));
  const d = typingDelays("a".repeat(41), fast, () => 0.5);
  assert.deepEqual(d.slice(0, 40), Array<number>(40).fill(111));
  assert.equal(d[40], 40);
});

test("the fast text's human head still waits after punctuation", () => {
  const d = typingDelays(`a.b${"c".repeat(60)}`, fast, () => 0.5);
  assert.deepEqual(d.slice(0, 3), [111, 111, 231]);
  assert.ok(d.slice(40).every((n) => n === 40));
});

test("a human payload of up to 120 s stays human; one key more falls back", () => {
  // 111 ms a key at rand 0.5 and no punctuation: 1081 keys are 119 991 ms, 1082 are 120 102 ms.
  const under = typingDelays("a".repeat(1081), human, () => 0.5);
  assert.ok(under.every((n) => n === 111));
  assert.ok(sum(under) <= PACE.fillMaxTotalMs);
  const over = typingDelays("a".repeat(1082), human, () => 0.5);
  assert.ok(over.slice(40).every((n) => n < 111));
});

test("the pointer bends to one side of its direction of travel", () => {
  const right = pointerPath({ x: 0, y: 0 }, { x: 1000, y: 0 }, 24)[12]!;
  const left = pointerPath({ x: 1000, y: 0 }, { x: 0, y: 0 }, 24)[12]!;
  assert.ok(right.y > 0 && left.y < 0);
});
