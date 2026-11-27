import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTraceEvent } from "../../packages/trace/src/validate.ts";
import { TraceEventError } from "../../packages/trace/src/types.ts";

const valid = { service: "shop", variant: "sqli-auth-bypass", mode: "vulnerable", kind: "sql", detail: "SELECT 1", at: 1700000000000 };

test("accepts a valid event and keeps only the known keys", () => {
  const out = parseTraceEvent({ ...valid, extra: "x" });
  assert.deepEqual(out, valid);
  assert.deepEqual(Object.keys(out).sort(), Object.keys(valid).sort());
});

test("accepts markup in detail unchanged (escaping happens at render)", () => {
  const detail = "<img src=x onerror=alert(1)>";
  assert.equal(parseTraceEvent({ ...valid, detail }).detail, detail);
});

test("accepts a detail of exactly 4096 characters", () => {
  assert.equal(parseTraceEvent({ ...valid, detail: "a".repeat(4096) }).detail.length, 4096);
});

const bad: Array<[string, unknown]> = [
  ["unknown kind", { ...valid, kind: "rm" }],
  ["unknown mode", { ...valid, mode: "admin" }],
  ["path-like variant", { ...valid, variant: "../x" }],
  ["uppercase service", { ...valid, service: "Shop" }],
  ["detail of 4097 characters", { ...valid, detail: "a".repeat(4097) }],
  ["non-string detail", { ...valid, detail: 5 }],
  ["NaN at", { ...valid, at: NaN }],
  ["Infinity at", { ...valid, at: Infinity }],
  ["string at", { ...valid, at: "1" }],
  ["null", null],
  ["array", [valid]],
  ["string", "x"],
];
for (const [name, input] of bad) {
  test(`rejects ${name}`, () => {
    assert.throws(() => parseTraceEvent(input), TraceEventError);
  });
}
