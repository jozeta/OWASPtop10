import { test } from "node:test";
import assert from "node:assert/strict";
import { MODES } from "../../packages/trace/src/types.ts";

test("modes are vulnerable, naive and fixed", () => {
  assert.deepEqual(MODES, ["vulnerable", "naive", "fixed"]);
});
