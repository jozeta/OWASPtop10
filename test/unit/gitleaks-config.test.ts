import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The lab's fake secrets are spelled DEMO-…-NOT-REAL. A lesson fence that carries one (verbose-errors' psql URL) can't
// carry a secret-scan:allow comment, since the fence is sent to the terminal as it is, so gitleaks allows the pattern,
// but only in the finding's own match: a real secret elsewhere on the same line is still reported.
const config = readFileSync(new URL("../../.gitleaks.toml", import.meta.url), "utf8");

/** The global [[allowlists]] tables, each as its key = value lines. */
const allowlists = (): Array<Record<string, string>> =>
  config
    .split(/^\[\[allowlists\]\]\s*$/m)
    .slice(1)
    .map((body) => Object.fromEntries([...body.split(/^\[/m)[0]!.matchAll(/^(\w+)\s*=\s*(.+)$/gm)].map((m) => [m[1]!, m[2]!.trim()])));

test(".gitleaks.toml: secret-scan:allow lines, and DEMO-…-NOT-REAL only in the match", () => {
  assert.doesNotMatch(config, /^\[allowlist\]\s*$/m, "the legacy [allowlist] can't sit beside [[allowlists]] (gitleaks 8.25+)");
  const lists = allowlists();
  const line = lists.find((l) => l["regexes"]?.includes("'''secret-scan:allow'''"));
  assert.ok(line, "an allowlist for the marker");
  assert.equal(line["regexTarget"], '"line"', "the marker is a comment, so it is found on the line");
  assert.ok(!line["regexes"]!.includes("NOT-REAL"), "the fake-value pattern is not line-wide");
  const demo = lists.find((l) => l["regexes"]?.includes("'''DEMO-[A-Z-]+-NOT-REAL'''"));
  assert.ok(demo, "an allowlist for DEMO-…-NOT-REAL");
  assert.equal(demo["regexTarget"], '"match"', "DEMO-…-NOT-REAL is allowed only in the finding's own match");
  const pattern = new RegExp("DEMO-[A-Z-]+-NOT-REAL");
  assert.match("postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres/nordvik", pattern); // secret-scan:allow
  assert.doesNotMatch("postgresql://portal_reports:a-real-looking-password@postgres/nordvik", pattern);
});
