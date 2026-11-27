import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseVariant, ContentError } from "../../presenter/src/content/parse.ts";
import { CATEGORIES } from "../../presenter/src/catalog/categories.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));
const good = fx("content/A03/sql-injection/auth-bypass.md");

test("CATEGORIES lists the ten 2021 categories in order", () => {
  assert.deepEqual(CATEGORIES.map((c) => c.id), ["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10"]);
  assert.deepEqual(CATEGORIES.map((c) => c.name), [
    "Broken Access Control", "Cryptographic Failures", "Injection", "Insecure Design",
    "Security Misconfiguration", "Vulnerable and Outdated Components",
    "Identification and Authentication Failures", "Software and Data Integrity Failures",
    "Security Logging and Monitoring Failures", "Server-Side Request Forgery",
  ]);
  for (const c of CATEGORIES) {
    assert.ok(c.owaspUrl.startsWith("https://owasp.org/Top10/"));
    assert.ok(c.summary.length > 10);
    assert.equal(c.icon, c.id.toLowerCase());
  }
  assert.equal(CATEGORIES[9]!.owaspUrl, "https://owasp.org/Top10/A10_2021-Server-Side_Request_Forgery_%28SSRF%29/");
  assert.equal(CATEGORIES[0]!.owaspUrl, "https://owasp.org/Top10/A01_2021-Broken_Access_Control/");
});

test("parseVariant reads the fixture", () => {
  const v = parseVariant(readFileSync(good, "utf8"), good);
  assert.equal(v.meta.id, "sqli-auth-bypass");
  assert.deepEqual(v.meta.modes, ["vulnerable", "naive", "fixed"]);
  assert.equal(v.steps.length, 5);
  assert.deepEqual(v.steps.map((s) => s.name), ["What", "Demo", "Why", "Fix", "Recap"]);
  assert.deepEqual(v.steps[1]!.commands, [
    { where: "victim", text: "admin' --" },
    { where: "attacker-terminal", text: `curl -s -d "user=admin'--&pass=x" http://shop/login` },
  ]);
});

test("each bad fixture throws ContentError naming the file and reason", () => {
  const reasons: Record<string, RegExp> = {
    "missing-key": /cwe/, "unknown-category": /category/, "out-of-order": /order|expected/i,
    "four-steps": /five|5|step/i, "bad-mode": /mode/, "bad-id": /id/,
  };
  const files = readdirSync(fx("bad")).filter((f) => f.endsWith(".md"));
  assert.equal(files.length, Object.keys(reasons).length);
  for (const f of files) {
    const p = fx(`bad/${f}`);
    assert.throws(() => parseVariant(readFileSync(p, "utf8"), p), (e: unknown) => {
      assert.ok(e instanceof ContentError);
      assert.ok(e.message.includes(f), `${f}: ${e.message}`);
      assert.match(e.message, reasons[f.replace(/\.md$/, "")]!);
      return true;
    });
  }
});

test("loadCatalog returns all ten categories; only A03 is live", async () => {
  const cat = await loadCatalog(fx("content"));
  assert.equal(cat.length, 10);
  const a03 = cat.find((c) => c.id === "A03")!;
  assert.equal(a03.live, true);
  assert.equal(a03.variants.length, 1);
  assert.deepEqual(cat.filter((c) => c.live).map((c) => c.id), ["A03"]);
});
