import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The lab's fake secrets are spelled DEMO-…-NOT-REAL. A lesson fence that carries one (verbose-errors' psql URL) can't
// carry a secret-scan:allow comment, since the fence is sent to the terminal as it is, so gitleaks allows the pattern.
const config = readFileSync(new URL("../../.gitleaks.toml", import.meta.url), "utf8");

test(".gitleaks.toml allows the DEMO-…-NOT-REAL fake values as well as secret-scan:allow lines", () => {
  const allowlist = /^\[allowlist\]$[\s\S]*?^regexes\s*=\s*\[(.*)\]\s*$/m.exec(config)?.[1] ?? "";
  assert.ok(allowlist.includes("'''secret-scan:allow'''"), allowlist);
  assert.ok(allowlist.includes("'''DEMO-[A-Z-]+-NOT-REAL'''"), allowlist);
  const pattern = new RegExp("DEMO-[A-Z-]+-NOT-REAL");
  assert.match("postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres/nordvik", pattern); // secret-scan:allow
  assert.doesNotMatch("postgresql://portal_reports:a-real-looking-password@postgres/nordvik", pattern);
});
