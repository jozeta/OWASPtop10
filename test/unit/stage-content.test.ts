// The stage's content across the catalog: every lesson's Recap names its CWE (the recap slide shows that link's
// text), every lesson carries its recap summaries, and every lesson marks its payoff with a highlight.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { attackSteps, recapCwe } from "../../presenter/src/content/guide.ts";
import { ContentError, parseVariant } from "../../presenter/src/content/parse.ts";
import type { Variant } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT = fileURLToPath(new URL("../../content/", import.meta.url));

/**
 * Lessons with no highlight yet, each with its reason; the test below fails once one gains a highlight, so the list
 * only shrinks. unsigned-update (A08 unsigned-auto-update.md): its update log fills about 5 s after the step, past the Victim highlight's
 * wait (Ruling T11-C1: the final wave raises the wait and adds 'bank-details.pdf').
 */
const NO_HIGHLIGHT_YET = ["unsigned-update"];

const lessons = async (): Promise<Variant[]> => (await loadCatalog(CONTENT, VARS)).flatMap((c) => c.variants);

test("recapCwe reads a line-wrapped CWE link in the Recap (gift-card-race)", async () => {
  const v = (await lessons()).find((l) => l.meta.id === "gift-card-race")!;
  assert.deepEqual(recapCwe(v), {
    text: "CWE-362: Concurrent Execution using Shared Resource with Improper Synchronization ('Race Condition')",
    href: "https://cwe.mitre.org/data/definitions/362.html",
  });
});

test("recapCwe: a Recap without a link to the lesson's own CWE is a ContentError", () => {
  const file = fileURLToPath(new URL("../fixtures/content/A03/sql-injection/auth-bypass.md", import.meta.url));
  const link = " [CWE-89: SQL Injection](https://cwe.mitre.org/data/definitions/89.html).";
  const source = readFileSync(file, "utf8");
  assert.ok(source.includes(link), "the fixture's Recap links its CWE");
  // A Recap with no link at all is refused at load (parseVariant reads the recap's CWE); a link to another CWE does not count either.
  const none = source.replace(link, "");
  assert.throws(() => parseVariant(none, "x.md"), (e: unknown) => e instanceof ContentError && /CWE-89/.test(e.reason));
  const other = source.replace(link, " See [CWE-79: XSS](https://cwe.mitre.org/data/definitions/79.html).");
  assert.throws(() => parseVariant(other, "x.md"), ContentError);
  const own = source.replace(link, " See [CWE-79: XSS](https://cwe.mitre.org/data/definitions/79.html) and [CWE-89:\n  SQL](https://cwe.mitre.org/data/definitions/89.html).");
  assert.deepEqual(recapCwe(parseVariant(own, "x.md")), { text: "CWE-89: SQL", href: "https://cwe.mitre.org/data/definitions/89.html" });
});

test("every lesson's Recap links its own CWE", async () => {
  const all = await lessons();
  assert.ok(all.length >= 82, `found ${all.length} lessons`);
  for (const v of all) assert.match(recapCwe(v).text, new RegExp(`^${v.meta.cwe}\\b`), v.meta.id);
});

test("every lesson carries the three summaries", async () => {
  for (const v of await lessons()) assert.ok(v.meta.summary, `${v.meta.id} has no summary-* keys`);
});

test("every lesson has a highlight on a step of the stage's attack", async () => {
  const all = await lessons();
  for (const id of NO_HIGHLIGHT_YET) assert.ok(all.some((v) => v.meta.id === id), `${id} exists`);
  for (const v of all) {
    const has = attackSteps(v).some((s) => s.highlight !== undefined);
    assert.equal(has, !NO_HIGHLIGHT_YET.includes(v.meta.id), `${v.meta.id}: ${has ? "has a highlight, so leave NO_HIGHLIGHT_YET" : "has no attack highlight"}`);
  }
});
