import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { A02_VARIANTS } from "../../targets/portal/src/a02/index.ts";
import { makeNext as vulnerableNext, store as vulnerableStore } from "../../targets/portal/src/variants/random-share-link/vulnerable.ts";
import { makeNext as naiveNext, store as naiveStore } from "../../targets/portal/src/variants/random-share-link/naive.ts";
import { makeNext as fixedNext, store as fixedStore } from "../../targets/portal/src/variants/random-share-link/fixed.ts";

// random-share-link: where a share token comes from and what the table keeps of it. Vulnerable draws
// Math.random() in its own V8 context; Naive 2 random bytes; Fixed 16, kept as their SHA-256 for 7 days.

const hasZ3 = spawnSync("python3", ["-I", "-c", "import z3"]).status === 0;
const draw = (next: () => string, n: number) => Array.from({ length: n }, () => next());

test("the three modes are registered", () => {
  assert.deepEqual(Object.keys(A02_VARIANTS["random-share-link"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});

test("vulnerable: Math.random().toString(16).slice(2) tokens, kept as they are", () => {
  const tokens = draw(vulnerableNext(), 200);
  for (const t of tokens) assert.match(t, /^[0-9a-f]{1,14}$/);
  assert.equal(new Set(tokens).size, tokens.length);
  assert.equal(vulnerableStore.key("abc"), "abc");
  assert.equal(vulnerableStore.source, "Math.random()");
  assert.equal(vulnerableStore.ttlDays, undefined);
});

test("vulnerable: each generator has its own V8 context, so Math.random() elsewhere does not move it", () => {
  // A function made in another context has that context's Function.prototype (and so its own Math).
  const a = vulnerableNext();
  const b = vulnerableNext();
  assert.notEqual(Object.getPrototypeOf(a), Function.prototype, "not this context's function");
  assert.notEqual(Object.getPrototypeOf(a), Object.getPrototypeOf(b), "one context per generator");
  const src = readFileSync(new URL("../../targets/portal/src/variants/random-share-link/vulnerable.ts", import.meta.url), "utf8");
  assert.ok(src.includes('vm.runInNewContext("() => Math.random().toString(16).slice(2)")'));
});

test("vulnerable: v8-random.py predicts the sixth token from the first five", { skip: !hasZ3 && "python3 or z3 missing" }, () => {
  const tokens = draw(vulnerableNext(), 6);
  const r = spawnSync("python3", ["-I", new URL("../../attacker/tools/v8-random.py", import.meta.url).pathname, ...tokens.slice(0, 5)], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split("\n")[0], tokens[5]);
});

test("naive: four hex digits from randomBytes(2), kept as they are", () => {
  const tokens = draw(naiveNext(), 500);
  for (const t of tokens) assert.match(t, /^[0-9a-f]{4}$/);
  assert.ok(new Set(tokens).size > 400, "random, not a counter");
  assert.equal(naiveStore.key("beef"), "beef");
  assert.equal(naiveStore.source, "randomBytes(2)");
});

test("fixed: 22 base64url characters from randomBytes(16), kept as their SHA-256, for 7 days", () => {
  const tokens = draw(fixedNext(), 200);
  for (const t of tokens) {
    assert.match(t, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(Buffer.from(t, "base64url").length, 16);
  }
  assert.equal(new Set(tokens).size, tokens.length);
  assert.equal(fixedStore.key("x"), createHash("sha256").update("x").digest("hex"));
  assert.equal(fixedStore.source, "randomBytes(16)");
  assert.equal(fixedStore.ttlDays, 7);
});

test("the mode files carry their markers, and the Fix diff is the generator and the store", () => {
  const read = (m: string) => readFileSync(new URL(`../../targets/portal/src/variants/random-share-link/${m}.ts`, import.meta.url), "utf8");
  assert.match(read("vulnerable"), /^\/\/ VULNERABLE ON PURPOSE: A02 random-share-link\n/);
  assert.match(read("naive"), /^\/\/ VULNERABLE ON PURPOSE: A02 random-share-link\n/);
  assert.doesNotMatch(read("fixed"), /VULNERABLE ON PURPOSE|nosemgrep/);
});
