import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOCK_KEY, elapsed, noteLesson, readClock, restartClock, startTalkClock } from "../../presenter/client/talk-clock.ts";

/** A Storage stand-in backed by a Map. */
function memory(initial: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(initial));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  };
}

/** Storage that throws on every access (blocked site data). */
const throwing: Storage = {
  get length(): number {
    throw new Error("blocked");
  },
  clear: () => {
    throw new Error("blocked");
  },
  getItem: () => {
    throw new Error("blocked");
  },
  key: () => {
    throw new Error("blocked");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

const NONE = { talk: null, lesson: null, lessonId: null };

test("elapsed: m:ss under an hour, h:mm:ss after, 0:00 for anything that isn't a duration", () => {
  assert.equal(elapsed(0), "0:00");
  assert.equal(elapsed(7_000), "0:07");
  assert.equal(elapsed(7_999), "0:07");
  assert.equal(elapsed(59_999), "0:59");
  assert.equal(elapsed(60_000), "1:00");
  assert.equal(elapsed(12 * 60_000 + 30_000), "12:30");
  assert.equal(elapsed(59 * 60_000 + 59_000), "59:59");
  assert.equal(elapsed(3_600_000), "1:00:00");
  assert.equal(elapsed(3_600_000 + 2 * 60_000 + 3_000), "1:02:03");
  assert.equal(elapsed(-1), "0:00");
  assert.equal(elapsed(Number.NaN), "0:00");
  assert.equal(elapsed(Number.POSITIVE_INFINITY), "0:00");
  assert.equal(elapsed(Number.NEGATIVE_INFINITY), "0:00");
});

test("readClock: nothing stored is all null; a stored clock reads back", () => {
  assert.deepEqual(readClock(memory()), NONE);
  assert.deepEqual(readClock(null), NONE);
  const s = memory({ [CLOCK_KEY]: JSON.stringify({ talk: 1000, lesson: 2000, lessonId: "path-traversal" }) });
  assert.deepEqual(readClock(s), { talk: 1000, lesson: 2000, lessonId: "path-traversal" });
});

test("readClock: invalid stored values read as null", () => {
  assert.deepEqual(readClock(memory({ [CLOCK_KEY]: "not json" })), NONE);
  assert.deepEqual(readClock(memory({ [CLOCK_KEY]: "[1,2]" })), NONE);
  assert.deepEqual(readClock(memory({ [CLOCK_KEY]: "null" })), NONE);
  const bad = memory({ [CLOCK_KEY]: JSON.stringify({ talk: "1000", lesson: -5, lessonId: "Not An Id" }) });
  assert.deepEqual(readClock(bad), NONE);
  const mixed = memory({ [CLOCK_KEY]: `{"talk":1000,"lesson":1e400,"lessonId":7}` });
  assert.deepEqual(readClock(mixed), { talk: 1000, lesson: null, lessonId: null });
  const long = memory({ [CLOCK_KEY]: JSON.stringify({ talk: 1, lesson: 1, lessonId: "a".repeat(65) }) });
  assert.equal(readClock(long).lessonId, null);
  assert.equal(readClock(memory({ [CLOCK_KEY]: "x".repeat(5000) })).talk, null);
});

test("startTalkClock sets the talk and the lesson to now and keeps the lesson id", () => {
  const s = memory({ [CLOCK_KEY]: JSON.stringify({ talk: null, lesson: 5, lessonId: "csrf-get" }) });
  assert.deepEqual(startTalkClock(s, 9000), { talk: 9000, lesson: 9000, lessonId: "csrf-get" });
  assert.deepEqual(readClock(s), { talk: 9000, lesson: 9000, lessonId: "csrf-get" });
});

test("noteLesson keeps the lesson's start for the same id and restarts it for another", () => {
  const s = memory();
  assert.deepEqual(noteLesson(s, "path-traversal", 1000), { talk: null, lesson: 1000, lessonId: "path-traversal" });
  assert.deepEqual(noteLesson(s, "path-traversal", 5000), { talk: null, lesson: 1000, lessonId: "path-traversal" });
  assert.deepEqual(readClock(s), { talk: null, lesson: 1000, lessonId: "path-traversal" });
  startTalkClock(s, 6000);
  assert.deepEqual(noteLesson(s, "csrf-get", 8000), { talk: 6000, lesson: 8000, lessonId: "csrf-get" });
  assert.deepEqual(readClock(s), { talk: 6000, lesson: 8000, lessonId: "csrf-get" });
});

test("restartClock sets both to now and names the lesson when given one", () => {
  const s = memory({ [CLOCK_KEY]: JSON.stringify({ talk: 1, lesson: 2, lessonId: "csrf-get" }) });
  assert.deepEqual(restartClock(s, 7000, "path-traversal"), { talk: 7000, lesson: 7000, lessonId: "path-traversal" });
  assert.deepEqual(restartClock(s, 8000, null), { talk: 8000, lesson: 8000, lessonId: "path-traversal" });
  assert.deepEqual(readClock(s), { talk: 8000, lesson: 8000, lessonId: "path-traversal" });
});

test("a throwing storage reads as all null and never throws; the writers still return the clock they computed", () => {
  assert.deepEqual(readClock(throwing), NONE);
  assert.deepEqual(noteLesson(throwing, "path-traversal", 1000), { talk: null, lesson: 1000, lessonId: "path-traversal" });
  assert.deepEqual(startTalkClock(throwing, 2000), { talk: 2000, lesson: 2000, lessonId: null });
  assert.deepEqual(restartClock(throwing, 3000, "csrf-get"), { talk: 3000, lesson: 3000, lessonId: "csrf-get" });
  assert.deepEqual(noteLesson(null, "path-traversal", 1000), { talk: null, lesson: 1000, lessonId: "path-traversal" });
});
