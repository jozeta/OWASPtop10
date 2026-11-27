import { test } from "node:test";
import assert from "node:assert/strict";
import { TraceStore } from "../../presenter/src/trace/store.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";

const ev = (n: number, variant = "v"): TraceEvent => ({ service: "shop", variant, mode: "vulnerable", kind: "sql", detail: `q${n}`, at: n });

test("keeps the newest 200 per variant", () => {
  const s = new TraceStore();
  for (let i = 0; i < 250; i++) s.add(ev(i));
  s.add(ev(1, "other"));
  const r = s.recent("v");
  assert.equal(r.length, 200);
  assert.equal(r[0]!.at, 50);
  assert.equal(r[199]!.at, 249);
  assert.equal(s.recent("other").length, 1);
  assert.deepEqual(s.recent("none"), []);
});

test("subscribers get live events for their variant until they unsubscribe", () => {
  const s = new TraceStore();
  const got: number[] = [];
  const off = s.subscribe("v", (e) => got.push(e.at));
  s.add(ev(1));
  s.add(ev(2, "other"));
  off();
  s.add(ev(3));
  assert.deepEqual(got, [1]);
});

test("a throwing subscriber does not stop the others", () => {
  const s = new TraceStore();
  const got: number[] = [];
  s.subscribe("v", () => {
    throw new Error("boom");
  });
  s.subscribe("v", (e) => got.push(e.at));
  s.add(ev(1));
  assert.deepEqual(got, [1]);
});
