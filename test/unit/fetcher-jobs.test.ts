import { test } from "node:test";
import assert from "node:assert/strict";
import { Jobs } from "../../targets/fetcher/src/jobs.ts";
import type { TraceLine } from "../../targets/fetcher/src/types.ts";

const line = (detail: string): TraceLine => ({ kind: "fetch", detail });
const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

test("a job's trace lines are handed over once its run has finished, and only once", async () => {
  const jobs = new Jobs({ max: 4, ttlMs: 5000 });
  const id = jobs.start(async () => later(20, [line("curl GET http://x/ → 200")]));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.deepEqual(await jobs.wait(id, 2000), [line("curl GET http://x/ → 200")]);
  assert.equal(await jobs.wait(id, 100), undefined, "taken: a second wait finds nothing");
  assert.equal(jobs.size, 0);
});

test("an unknown job is undefined; a job that outlasts the wait says so and stays for a later wait", async () => {
  const jobs = new Jobs({ max: 4, ttlMs: 5000 });
  assert.equal(await jobs.wait("00000000-0000-4000-8000-000000000000", 50), undefined);
  const id = jobs.start(async () => later(200, [line("late")]));
  assert.deepEqual(await jobs.wait(id, 20), [{ kind: "note", detail: "import: the fetch had not finished after 20 ms" }]);
  assert.deepEqual(await jobs.wait(id, 2000), [line("late")]);
});

test("a run that throws leaves a note, never an unhandled rejection or a message", async () => {
  const jobs = new Jobs({ max: 4, ttlMs: 5000 });
  const id = jobs.start(async () => {
    throw new Error("secret detail");
  });
  assert.deepEqual(await jobs.wait(id, 1000), [{ kind: "note", detail: "import: the fetch failed" }]);
});

test("the store is bounded: the oldest job is dropped past `max`, and a job expires after its time to live", async () => {
  const jobs = new Jobs({ max: 2, ttlMs: 60 });
  const [a, b, c] = [jobs.start(async () => [line("a")]), jobs.start(async () => [line("b")]), jobs.start(async () => [line("c")])];
  assert.equal(jobs.size, 2);
  assert.equal(await jobs.wait(a, 100), undefined, "a was dropped");
  assert.deepEqual(await jobs.wait(b, 100), [line("b")]);
  await later(120, 0);
  assert.equal(jobs.size, 0, "c expired");
  assert.equal(await jobs.wait(c, 10), undefined);
});

test("trace lines are capped (50) and each detail clipped (1000)", async () => {
  const jobs = new Jobs({ max: 2, ttlMs: 5000 });
  const id = jobs.start(async () => Array.from({ length: 80 }, () => line("x".repeat(2000))));
  const lines = (await jobs.wait(id, 1000))!;
  assert.equal(lines.length, 50);
  assert.equal(lines[0]!.detail.length, 1000);
});
