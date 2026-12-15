import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { CHAINS_DIR, loadCatalog } from "../../presenter/src/content/load.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;

// R16: the twenty-three lessons that say, or must say, "reset before you present" (A10:2025 adds fail-open-authorization
// and transfer-without-rollback, API4:2023 sms-cost-amplification, LLM07:2025 system-prompt-secret: ruling P-F13,
// LLM05:2025 chat-reply-xss: its stored chats, LLM06:2025 support-agent-refund: its refunds, LLM01:2025
// review-summary-injection: Anna's review and the summary it wrote; CICD-SEC-4 poisoned-pipeline: the pull request,
// its pipelines and production's release; CICD-SEC-1 release-tag-bypass: the pushed tag, main and production's release;
// CICD-SEC-2 stale-contractor-token: the pushed main and production's release; CICD-SEC-10 history-rewrite-unlogged:
// the rewritten main, production's release and the audit log).
const RESET_FIRST = [
  "attack-leaves-no-trace", "brute-force-no-alert", "coupon-stacking", "dependency-confusion",
  "gift-card-race", "lodash-pollution", "log-injection", "logs-deleted-after-rce",
  "points-after-refund", "reset-host-poisoning", "secrets-in-logs", "ssrf-gopher-redis",
  "fail-open-authorization", "transfer-without-rollback", "sms-cost-amplification", "system-prompt-secret",
  "chat-reply-xss", "support-agent-refund", "review-summary-injection", "poisoned-pipeline",
  "release-tag-bypass", "stale-contractor-token", "history-rewrite-unlogged",
];

const real = await loadCatalog(CONTENT, VARS);
const variants = real.flatMap((c) => c.variants);

async function markdownFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (dir !== CONTENT || e.name !== CHAINS_DIR) out.push(...(await markdownFiles(p))); // the breach chains are no lessons
    }
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}

test("resetBefore is on exactly the twenty-three lessons of R16", () => {
  const ids = variants.filter((v) => v.meta.resetBefore).map((v) => v.meta.id).sort();
  assert.deepEqual(ids, [...RESET_FIRST].sort());
});

test("a lesson whose prose says to reset before presenting has resetBefore", async () => {
  const says = /reset (?:it |the [a-z ]+ )?before (?:you )?present|before presenting this again|only a restart clears/i;
  const flagged = new Set(variants.filter((v) => v.meta.resetBefore).map((v) => v.meta.id));
  for (const file of await markdownFiles(CONTENT)) {
    const raw = await readFile(file, "utf8");
    const id = /^id: (\S+)$/m.exec(raw)?.[1];
    if (id && says.test(raw.replace(/\s+/g, " "))) assert.ok(flagged.has(id), `${id} says to reset first but has no reset-before`);
  }
});

test("the seeded lessons have notes for the what and at least one step", () => {
  for (const id of ["path-traversal", "sqli-auth-bypass", "ssrf-gopher-redis"]) {
    const notes = variants.find((v) => v.meta.id === id)?.meta.notes;
    assert.ok(notes?.what, `${id} has notes.what`);
    assert.ok(Object.keys(notes?.steps ?? {}).length >= 1, `${id} has a step note`);
  }
});
