import { test } from "node:test";
import assert from "node:assert/strict";
import { composePsRows } from "../stack/helpers.ts";

// `docker compose ps --format json` prints one object per line (Compose 2.21 and later) or, in older releases,
// one JSON array; requireService and waitHealthy read both.
test("composePsRows reads one object per line, a single array, and nothing", () => {
  const a = { Service: "converter", Health: "healthy" };
  const b = { Service: "converter", Health: "starting" };
  assert.deepEqual(composePsRows(`${JSON.stringify(a)}\n${JSON.stringify(b)}\n`), [a, b]);
  assert.deepEqual(composePsRows(`${JSON.stringify([a, b])}\n`), [a, b]);
  assert.deepEqual(composePsRows("[]\n"), []);
  assert.deepEqual(composePsRows(""), []);
});
