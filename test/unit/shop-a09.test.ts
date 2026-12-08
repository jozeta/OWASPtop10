// A09 on the shop (P-F22): attack-leaves-no-trace's three `watch`es, each called with a fake logger, and the variant's
// plumbing (the source address, the database wrapper that keeps the error's text). The routes, the viewer and the
// replayed UNION are the stack tier's (test/stack/a09-attack-leaves-no-trace.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "mysql2/promise";
import type { OpsLogger } from "../../packages/ops-log/src/index.ts";
import { recordErrors, sourceOf } from "../../targets/shop/src/variants/attack-leaves-no-trace/search.ts";
import type { SearchEvent } from "../../targets/shop/src/variants/attack-leaves-no-trace/search.ts";
import { watch as vulnerable } from "../../targets/shop/src/variants/attack-leaves-no-trace/vulnerable.ts";
import { watch as naive } from "../../targets/shop/src/variants/attack-leaves-no-trace/naive.ts";
import { watch as fixed } from "../../targets/shop/src/variants/attack-leaves-no-trace/fixed.ts";

type Call = [kind: "info" | "warn" | "alert", a: string, b: string];

/** A logger that only remembers what it was told. */
function fakeLog(): { log: OpsLogger; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    log: {
      info: (component, message) => calls.push(["info", component, message]),
      warn: (component, message) => calls.push(["warn", component, message]),
      alert: (title, detail) => calls.push(["alert", title, detail]),
    },
  };
}

const PRODUCTS: ReadonlySet<string> = new Set(["Wool blanket, fjord blue", "Enamel coffee pot"]);
const UNION = "x' UNION SELECT username, 0, password_hash FROM users -- -";
const COMMENTED = "x' UNION/**/SELECT username, 0, password_hash FROM users -- -";
const users = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `user${i}`, price_sek: 0, description: "fa19d0b2cf866d5eb316667e61745a6e" }));
const honest = [{ name: "Wool blanket, fjord blue", price_sek: 1290, description: "Wool." }];
const event = (q: string, rows: SearchEvent["rows"], error?: string): SearchEvent => ({ q, from: "10.68.0.20", rows, products: PRODUCTS, ...(error === undefined ? {} : { error }) });
const SYNTAX = "You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near '%' ORDER BY name' at line 1";

const run = (watch: typeof fixed, e: SearchEvent): Call[] => {
  const { log, calls } = fakeLog();
  watch(e, log);
  return calls;
};

test("Vulnerable logs nothing: not the UNION, not a database error, not an honest search", () => {
  for (const e of [event(UNION, users(8)), event(COMMENTED, users(8)), event("x'", "error", SYNTAX), event("wool", honest)]) assert.deepEqual(run(vulnerable, e), []);
});

test("Naive alerts on `union select` with whitespace, warns on a database error, and misses UNION/**/SELECT", () => {
  assert.deepEqual(run(naive, event(UNION, users(8))), [["alert", "Possible SQL injection in search", `q="${UNION}" from 10.68.0.20`]]);
  assert.deepEqual(run(naive, event("x' union\n\tselect 1,2,3 -- -", users(1))).map((c) => c[1]), ["Possible SQL injection in search"]);
  assert.deepEqual(run(naive, event(COMMENTED, users(8))), [], "the comment between the words gets past the pattern");
  assert.deepEqual(run(naive, event("x'", "error", SYNTAX)), [["warn", "search", `database error for q="x'"`]]);
  assert.deepEqual(run(naive, event("wool", honest)), []);
});

test("Fixed logs every search with its input, row count and source", () => {
  assert.deepEqual(run(fixed, event("wool", honest)), [["info", "search", `q="wool" rows=1 from 10.68.0.20`]], "an honest search: a line, no alert");
  assert.deepEqual(run(fixed, event("nothing", [])), [["info", "search", `q="nothing" rows=0 from 10.68.0.20`]]);
});

test("Fixed alerts when a search returns rows that aren't products, however the payload is spelled", () => {
  for (const q of [UNION, COMMENTED]) {
    assert.deepEqual(run(fixed, event(q, users(8))), [
      ["info", "search", `q="${q}" rows=8 from 10.68.0.20`],
      ["alert", "Search returned rows that aren't products", `8 rows · q="${q}" · from 10.68.0.20`],
    ]);
  }
  // A product row next to injected ones still counts every row.
  assert.equal(run(fixed, event(UNION, [...honest, ...users(2)]))[1]![2], `3 rows · q="${UNION}" · from 10.68.0.20`);
});

test("Fixed alerts on a database error with the error's first 120 characters", () => {
  assert.deepEqual(run(fixed, event("x'", "error", SYNTAX)), [
    ["info", "search", `q="x'" rows=error from 10.68.0.20`],
    ["alert", "Search failed with a database error", `q="x'" · from 10.68.0.20 · ${SYNTAX.slice(0, 120)}`],
  ]);
  // No text recorded: the alert still names the input and the source.
  assert.deepEqual(run(fixed, event("x'", "error"))[1], ["alert", "Search failed with a database error", `q="x'" · from 10.68.0.20`]);
});

test("sourceOf: the socket's address without IPv4-mapped IPv6's prefix, '-' when there is none", () => {
  assert.equal(sourceOf("::ffff:10.68.0.20"), "10.68.0.20");
  assert.equal(sourceOf("10.68.0.20"), "10.68.0.20");
  assert.equal(sourceOf("::1"), "::1");
  assert.equal(sourceOf(undefined), "-");
});

test("recordErrors: the wrapped pool's query keeps a thrown error's message and rethrows it; a success keeps none", async () => {
  const boom = new Error("You have an error in your SQL syntax");
  const pool = { query: async (sql: string) => (sql === "bad" ? Promise.reject(boom) : [[{ name: "ok" }], []]) } as unknown as Pool;
  const wrapped = recordErrors(pool);
  assert.deepEqual(await wrapped.db.query("good"), [[{ name: "ok" }], []]);
  assert.equal(wrapped.error(), undefined);
  await assert.rejects(wrapped.db.query("bad"), (e) => e === boom);
  assert.equal(wrapped.error(), "You have an error in your SQL syntax");
});
