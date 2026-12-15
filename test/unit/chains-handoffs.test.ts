// Breach chains: a handoff is claimed only when the same value is really on both sides (Ruling S-1). The earlier
// lesson's stage attack shows it (a fence or a highlight), or, for a value only John's output prints, the seeds that
// produce it back it (Ruling S-4, P-F5); the later lesson's stage attack uses it (a fence). Only the stage's attack
// counts (attackSteps, P-F6): Naive and Fixed are never played in a chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAINS_DIR, loadCatalog } from "../../presenter/src/content/load.ts";
import type { CatalogEntry } from "../../presenter/src/content/load.ts";
import { loadChains } from "../../presenter/src/content/chains.ts";
import type { Handoff } from "../../presenter/src/content/chains.ts";
import { attackSteps } from "../../presenter/src/content/guide.ts";
import type { Variant } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CONTENT = join(ROOT, "content");
const catalog = await loadCatalog(CONTENT, VARS);
const chains = await loadChains(join(CONTENT, CHAINS_DIR), catalog);

/**
 * The seed files that set a target's demo passwords in plain text. The intranet has none: its staff accounts
 * (targets/intranet/data/staff-accounts.php) hold bcrypt hashes only, so they back no value (P-F5).
 */
const SEEDS: Record<string, readonly string[]> = {
  shop: ["targets/shop/db/init.sql", "targets/shop/src/a02/seed-passwords.ts"],
  portal: ["targets/portal/db/init.sql"],
  intranet: [],
};

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function lesson(id: string): Variant {
  for (const e of catalog as CatalogEntry[]) for (const v of e.variants) if (v.meta.id === id) return v;
  throw new Error(`no lesson ${id}`);
}

/** What the earlier lesson's stage attack puts on screen: its fences and its highlights. */
function shown(v: Variant): string[] {
  return attackSteps(v).flatMap((s) => (s.highlight ? [s.text, s.highlight] : [s.text]));
}

/** What the later lesson's stage attack types or sends: its fences (a victim fence is the field's value). */
function used(v: Variant): string[] {
  return attackSteps(v).map((s) => s.text);
}

/**
 * A value only a tool's output prints (John's cracked passwords) is backed when all three hold: it is a line of the
 * wordlist a from-fence names (`/opt/wordlists/<name>` is `attacker/wordlists/<name>`), and every seed file of the
 * from-lesson's target and of the to-lesson's target sets it.
 */
function seedBacked(value: string, from: Variant, to: Variant): string | null {
  const lists = new Set(shown(from).flatMap((t) => [...t.matchAll(/\/opt\/wordlists\/([\w.-]+)/g)].map((m) => m[1]!)));
  if (![...lists].some((name) => read(join("attacker/wordlists", name)).split("\n").includes(value))) {
    return `"${value}" is in no wordlist ${from.meta.id}'s attack names (${[...lists].join(", ") || "none"})`;
  }
  for (const v of [from, to]) {
    const seeds = SEEDS[v.meta.target] ?? [];
    if (seeds.length === 0) return `${v.meta.target} (${v.meta.id}) has no plain-text seeds to back "${value}"`;
    for (const seed of seeds) if (!read(seed).includes(value)) return `"${value}" is not seeded in ${seed}`;
  }
  return null;
}

/** null when the handoff is honest, else why not. */
function handoffProblem(h: Handoff): string | null {
  const from = lesson(h.from);
  const to = lesson(h.to);
  if (!used(to).some((t) => t.includes(h.value))) return `"${h.value}" is not used in ${h.to}'s stage attack`;
  if (shown(from).some((t) => t.includes(h.value))) return null;
  const seeds = seedBacked(h.value, from, to);
  return seeds === null ? null : `"${h.value}" is not shown in ${h.from}'s stage attack, and ${seeds}`;
}

test("the three chains declare handoffs", () => {
  assert.equal(chains.length, 3);
  for (const chain of chains) assert.ok(chain.chapters.some((c) => c.handoff), `${chain.id} claims no handoff`);
});

for (const chain of chains) {
  for (const chapter of chain.chapters) {
    if (chapter.handoff) {
      const h = chapter.handoff;
      test(`${chain.id} chapter ${chapter.n}: "${h.value}" really goes from ${h.from} to ${h.to}`, () => {
        assert.equal(handoffProblem(h), null);
      });
      test(`${chain.id} chapter ${chapter.n}: the story names the value it carries`, () => {
        assert.ok(chapter.story.includes(h.value), `the story should name "${h.value}": ${chapter.story}`);
      });
    } else if (chapter.n > 1) {
      test(`${chain.id} chapter ${chapter.n}: a link with no handoff says it is the story's`, () => {
        assert.match(chapter.story, /\bin the story\b/i);
      });
    }
  }
}

test("Anna's cracked password is backed by the seeds, since only John's output shows it", () => {
  const h = { value: "midsommar-pole-7", from: "md5-unsalted", to: "idor-invoice-id" };
  assert.ok(!shown(lesson("md5-unsalted")).some((t) => t.includes(h.value)), "not in a fence or highlight: the seed path decides");
  assert.equal(handoffProblem(h), null);
  assert.ok(chains.some((c) => c.chapters.some((ch) => ch.handoff?.value === h.value && ch.handoff.from === h.from)), "reused-password claims it");
});

test("the check refuses handoffs the lessons don't support", () => {
  // Only in the later lesson's prose and summary: its hydra run finds it again (P-F3).
  assert.match(handoffProblem({ value: "Kanelbulle1", from: "brute-force-hydra", to: "brute-force-no-alert" }) ?? "", /not used in brute-force-no-alert/);
  // Only in link-preview's prose: the fences use the host name (P-F3).
  assert.match(handoffProblem({ value: "10.69.0.20", from: "ssrf-port-scan", to: "ssrf-link-preview" }) ?? "", /not used in ssrf-link-preview/);
  // In brute-force-no-alert's Naive part only, which the stage never plays (P-F6).
  assert.match(handoffProblem({ value: "Vinter2021!", from: "password-spraying", to: "brute-force-no-alert" }) ?? "", /not used in brute-force-no-alert/);
  // The intranet's staff accounts are hashes: nothing seeds a shop password there (P-F5).
  assert.match(handoffProblem({ value: "midsommar-pole-7", from: "md5-unsalted", to: "rag-hr-leak" }) ?? "", /not used in rag-hr-leak/);
  // Used later, but neither shown earlier nor in a wordlist the earlier attack names.
  assert.match(handoffProblem({ value: "midsommar-pole-7", from: "sqli-union-enumeration", to: "idor-invoice-id" }) ?? "", /in no wordlist/);
  // Shown earlier by name only: the deploy token is an echo, never typed later.
  assert.match(handoffProblem({ value: "DEMO-DEPLOY-TOKEN-NOT-REAL", from: "ssrf-link-preview", to: "ssrf-gopher-redis" }) ?? "", /not used in ssrf-gopher-redis/);
});
