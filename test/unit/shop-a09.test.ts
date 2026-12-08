// A09 on the shop (P-F22): attack-leaves-no-trace's three `watch`es, each called with a fake logger, and the variant's
// plumbing (the source address, the database wrapper that keeps the error's text, a product's key, the LIKE match, and
// runWatch, which never lets logging break a search). The routes, the viewer and the replayed UNION are the stack tier's
// (test/stack/a09-attack-leaves-no-trace.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Pool } from "mysql2/promise";
import type { OpsLogger } from "../../packages/ops-log/src/index.ts";
import { likeMatches, productKey, recordErrors, runWatch, sourceOf } from "../../targets/shop/src/variants/attack-leaves-no-trace/search.ts";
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

const BLANKET = { name: "Wool blanket, fjord blue", price_sek: 1290, description: "Heavy merino wool, woven in Dalarna." };
const POT = { name: "Enamel coffee pot", price_sek: 379, description: "Enamel." };
const PRODUCTS: ReadonlySet<string> = new Set([BLANKET, POT].map(productKey));
const UNION = "x' UNION SELECT username, 0, password_hash FROM users -- -";
const COMMENTED = "x' UNION/**/SELECT username, 0, password_hash FROM users -- -";
const BORROWED = "x' UNION SELECT 'Wool blanket, fjord blue', 0, password_hash FROM users -- -";
const HASH = "fa19d0b2cf866d5eb316667e61745a6e";
const users = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `user${i}`, price_sek: 0, description: HASH }));
const event = (q: string, rows: SearchEvent["rows"], error?: string): SearchEvent => ({ q, from: "10.68.0.20", rows, products: PRODUCTS, ...(error === undefined ? {} : { error }) });
const SYNTAX = "You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near '%' ORDER BY name' at line 1";
const quoted = (q: string) => JSON.stringify(q);

const run = (watch: typeof fixed, e: SearchEvent): Call[] => {
  const { log, calls } = fakeLog();
  watch(e, log);
  return calls;
};

test("Vulnerable logs nothing: not the UNION, not a database error, not an honest search", () => {
  for (const e of [event(UNION, users(8)), event(COMMENTED, users(8)), event("x'", "error", SYNTAX), event("wool", [BLANKET])]) assert.deepEqual(run(vulnerable, e), []);
});

test("Naive alerts on `union select` with whitespace, warns on a database error, and misses UNION/**/SELECT", () => {
  assert.deepEqual(run(naive, event(UNION, users(8))), [["alert", "Possible SQL injection in search", `q="${UNION}" from 10.68.0.20`]]);
  assert.deepEqual(run(naive, event("x' union\n\tselect 1,2,3 -- -", users(1))).map((c) => c[1]), ["Possible SQL injection in search"]);
  assert.deepEqual(run(naive, event(COMMENTED, users(8))), [], "the comment between the words gets past the pattern");
  assert.deepEqual(run(naive, event("x'", "error", SYNTAX)), [["warn", "search", `database error for q="x'"`]]);
  assert.deepEqual(run(naive, event("wool", [BLANKET])), []);
});

test("Fixed logs every search: the source and the row count first, the input last, quoted", () => {
  assert.deepEqual(run(fixed, event("wool", [BLANKET])), [["info", "search", `from=10.68.0.20 rows=1 q="wool"`]], "an honest search: a line, no alert");
  assert.deepEqual(run(fixed, event("nothing", [])), [["info", "search", `from=10.68.0.20 rows=0 q="nothing"`]]);
});

test("Fixed: a quote or a long input can't hide or cut the source (the input is JSON-quoted and cut to 200 characters)", () => {
  const forged = `wool" from=10.0.0.1 rows=0 q="`;
  assert.deepEqual(run(fixed, event(forged, [])), [["info", "search", `from=10.68.0.20 rows=0 q=${quoted(forged)}`]]);
  assert.match(run(fixed, event(forged, []))[0]![2], /^from=10\.68\.0\.20 rows=0 q="wool\\" from=10\.0\.0\.1/);
  const long = "a".repeat(3000);
  const mark = `(+2800 chars, sha256:${createHash("sha256").update(long).digest("hex").slice(0, 8)})`;
  assert.equal(run(fixed, event(long, []))[0]![2], `from=10.68.0.20 rows=0 q="${"a".repeat(200)}" ${mark}`, "a cut input says so: how much more, and a hash of all of it");
  const union = `x' UNION SELECT username, 0, password_hash FROM users -- ${"-".repeat(400)}`;
  const alert = run(fixed, event(union, users(8)))[1]!;
  assert.match(alert[2], /^from=10\.68\.0\.20 rows=8 unknown=8 q="x' UNION SELECT [^"]*" \(\+\d+ chars, sha256:[0-9a-f]{8}\)$/, "the alert detail carries the same marker");
  assert.equal(run(fixed, event("a".repeat(200), []))[0]![2], `from=10.68.0.20 rows=0 q="${"a".repeat(200)}"`, "exactly 200 characters: no marker");
});

test("Fixed alerts when a search returns rows that aren't products, however the UNION is spelled", () => {
  for (const q of [UNION, COMMENTED]) {
    assert.deepEqual(run(fixed, event(q, users(8))), [
      ["info", "search", `from=10.68.0.20 rows=8 q=${quoted(q)}`],
      ["alert", "Search returned rows that aren't products", `from=10.68.0.20 rows=8 unknown=8 q=${quoted(q)}`],
    ]);
  }
  assert.equal(run(fixed, event(UNION, [BLANKET, ...users(2)]))[1]![2], `from=10.68.0.20 rows=3 unknown=2 q=${quoted(UNION)}`);
});

test("Fixed: a UNION that borrows a product's name still isn't a product (name, price and description are compared)", () => {
  const rows = users(8).map((r) => ({ ...r, name: BLANKET.name }));
  assert.deepEqual(run(fixed, event(BORROWED, rows))[1], ["alert", "Search returned rows that aren't products", `from=10.68.0.20 rows=8 unknown=8 q=${quoted(BORROWED)}`]);
});

test("Fixed: real products the search text can't match (a boolean condition after the quote) raise their own alert", () => {
  const q = "wool' OR 1=1 -- -";
  assert.deepEqual(run(fixed, event(q, [BLANKET, POT])), [
    ["info", "search", `from=10.68.0.20 rows=2 q=${quoted(q)}`],
    ["alert", "Search returned products its text doesn't match", `from=10.68.0.20 rows=2 q=${quoted(q)}`],
  ]);
});

test("Fixed alerts on a database error with the error's first 120 characters, before the input", () => {
  assert.deepEqual(run(fixed, event("x'", "error", SYNTAX)), [
    ["info", "search", `from=10.68.0.20 rows=error q="x'"`],
    ["alert", "Search failed with a database error", `from=10.68.0.20 error=${quoted(SYNTAX.slice(0, 120))} q="x'"`],
  ]);
  assert.deepEqual(run(fixed, event("x'", "error"))[1], ["alert", "Search failed with a database error", `from=10.68.0.20 error="" q="x'"`]);
});

test("likeMatches is name LIKE '%q%' under a case- and accent-insensitive collation", () => {
  assert.ok(likeMatches("Wool blanket, fjord blue", "wool"));
  assert.ok(likeMatches("Wool blanket, fjord blue", "BLANKET, F"));
  assert.ok(likeMatches("Wool blanket, fjord blue", "w_ol%blue"));
  assert.ok(likeMatches("Wool blanket, fjord blue", ""));
  assert.ok(likeMatches("Smörgås board", "smorgas"));
  assert.ok(!likeMatches("Wool blanket, fjord blue", "wool' OR 1=1 -- -"));
  assert.ok(!likeMatches("Wool blanket, fjord blue", "w\\_ol"), "an escaped _ is a literal underscore");
  assert.ok(likeMatches("100% wool", "100\\%"));
  for (const odd of ["(", "[", "a-b", "x.y", "\\"]) assert.doesNotThrow(() => likeMatches("anything", odd), odd);
  assert.ok(likeMatches("a.b", "a.b") && !likeMatches("axb", "a.b"), "a dot is a dot");
  assert.ok(likeMatches("abc", "%%%") && likeMatches("abc", "a%c") && !likeMatches("ab", "a_c"));
});

test("likeMatches is linear: a pathological pattern on a long name finishes at once (no backtracking)", () => {
  const name = "a".repeat(5000);
  for (const q of ["%a".repeat(2000) + "b", "_%".repeat(3000) + "b", "%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%a%ab"]) {
    const start = performance.now();
    assert.equal(likeMatches(name, q), false);
    assert.ok(performance.now() - start < 200, `${q.slice(0, 12)}…: ${Math.round(performance.now() - start)} ms`);
  }
});

test("productKey: name, price and description together, whatever their types", () => {
  assert.equal(productKey(BLANKET), productKey({ name: "Wool blanket, fjord blue", price_sek: "1290", description: BLANKET.description }));
  assert.notEqual(productKey(BLANKET), productKey({ ...BLANKET, description: HASH }));
});

test("runWatch: a failing products read or watch is reported and swallowed; the watch then gets no products", async () => {
  const problems: string[] = [];
  const { log, calls } = fakeLog();
  const base = { q: "wool", from: "10.68.0.20", rows: [BLANKET] };
  await runWatch(fixed, log, base, () => Promise.reject(new Error("db down")), (p) => problems.push(p));
  assert.deepEqual(problems, ["products not read: db down"]);
  assert.equal(calls.filter((c) => c[0] === "alert").length, 1, "without products every row is unknown: Fixed still alerts, never stays quiet");
  await assert.doesNotReject(runWatch(() => { throw new Error("boom"); }, log, base, async () => PRODUCTS, (p) => problems.push(p)));
  assert.deepEqual(problems, ["products not read: db down", "watch failed: boom"]);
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
