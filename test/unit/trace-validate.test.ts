import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTraceEvent } from "../../packages/trace/src/validate.ts";
import { TRACE_KINDS, TraceEventError } from "../../packages/trace/src/types.ts";
import { parseTraceData } from "../../presenter/client/trace-panel.ts";

const valid = { service: "shop", variant: "sqli-auth-bypass", mode: "vulnerable", kind: "sql", detail: "SELECT 1", at: 1700000000000 };

test("accepts a valid event and keeps only the known keys", () => {
  const out = parseTraceEvent({ ...valid, extra: "x" });
  assert.deepEqual(out, valid);
  assert.deepEqual(Object.keys(out).sort(), Object.keys(valid).sort());
});

test("accepts the nosql kind, on the server and in the presenter's client", () => {
  const nosql = { ...valid, variant: "nosqli-login-bypass", kind: "nosql", detail: 'members.findOne({"member":"erik.lund","code":{"$ne":null}})' };
  assert.deepEqual(parseTraceEvent(nosql), nosql);
  assert.deepEqual(parseTraceData(JSON.stringify(nosql)), nosql);
  assert.ok(TRACE_KINDS.includes("nosql"));
});

test("accepts the browser kind (the victim bot's requests), on the server and in the presenter's client", () => {
  const browser = { ...valid, service: "victim", kind: "browser", detail: "admin's browser: GET http://shop:3000/v/x/vulnerable/support → 200" };
  assert.deepEqual(parseTraceEvent(browser), browser);
  assert.deepEqual(parseTraceData(JSON.stringify(browser)), browser);
});

test("accepts markup in detail unchanged (escaping happens at render)", () => {
  const detail = "<img src=x onerror=alert(1)>";
  assert.equal(parseTraceEvent({ ...valid, detail }).detail, detail);
});

test("accepts a detail of exactly 4096 characters", () => {
  assert.equal(parseTraceEvent({ ...valid, detail: "a".repeat(4096) }).detail.length, 4096);
});

test("accepts a 64-character service", () => {
  assert.equal(parseTraceEvent({ ...valid, service: "a".repeat(64) }).service.length, 64);
});

test("drops an own __proto__ key and leaves Object.prototype untouched", () => {
  const out = parseTraceEvent(JSON.parse(`{"__proto__":{"polluted":1},"service":"shop","variant":"v","mode":"fixed","kind":"note","detail":"d","at":1}`));
  assert.equal(Object.hasOwn(out, "__proto__"), false);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
});

const bad: Array<[string, unknown]> = [
  ["unknown kind", { ...valid, kind: "rm" }],
  ["unknown mode", { ...valid, mode: "admin" }],
  ["path-like variant", { ...valid, variant: "../x" }],
  ["65-character service", { ...valid, service: "a".repeat(65) }],
  ["empty service", { ...valid, service: "" }],
  ["service with trailing newline", { ...valid, service: "shop\n" }],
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
