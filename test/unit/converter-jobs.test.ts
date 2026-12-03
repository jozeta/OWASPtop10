// A06 imagemagick-file-read: the converter's job bound (the lab's, the same in every mode): two conversions at
// once, eight waiting, any more refused as busy; and the environment `magick` runs with.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Busy, MAGICK_ENV, createJobs } from "../../targets/converter/src/convert.ts";

test("two jobs run at once, the next eight wait in order, and the eleventh is refused as busy", async () => {
  const jobs = createJobs(2, 8);
  const started: number[] = [];
  const release: (() => void)[] = [];
  const runs = Array.from({ length: 10 }, (_, i) =>
    jobs.run(
      () =>
        new Promise<number>((resolve) => {
          started.push(i);
          release[i] = () => resolve(i);
        }),
    ),
  );
  await Promise.resolve();
  assert.deepEqual(started, [0, 1], "two run");
  assert.deepEqual(jobs.stats(), { running: 2, waiting: 8, started: 2, peakRunning: 2, peakWaiting: 8 });
  await assert.rejects(jobs.run(async () => 99), Busy, "the eleventh");
  release[0]!();
  assert.equal(await runs[0], 0);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, [0, 1, 2], "the first waiting job starts when one ends");
  for (let i = 1; i < 10; i++) {
    await new Promise((r) => setImmediate(r));
    release[i]!();
    assert.equal(await runs[i], i);
  }
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(jobs.stats().running, 0);
  assert.equal(jobs.stats().peakRunning, 2);
  jobs.resetPeaks();
  assert.deepEqual(jobs.stats(), { running: 0, waiting: 0, started: 10, peakRunning: 0, peakWaiting: 0 });
});

test("a job that throws frees its slot", async () => {
  const jobs = createJobs(1, 1);
  await assert.rejects(jobs.run(async () => Promise.reject(new Error("boom"))), /boom/);
  assert.equal(await jobs.run(async () => 7), 7);
});

test("magick gets a minimal environment: a fixed PATH, HOME on /tmp and the lab's policy folder, nothing else", () => {
  assert.deepEqual(MAGICK_ENV, { PATH: "/usr/bin:/bin", HOME: "/tmp", MAGICK_CONFIGURE_PATH: "/opt/converter/policy" });
});
