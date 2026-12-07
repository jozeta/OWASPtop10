// The stage's content across the catalog: every lesson's Recap names its CWE (the recap slide shows that link's
// text), and the categories in DONE carry their recap summaries on every lesson.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { recapCwe } from "../../presenter/src/content/guide.ts";
import { ContentError, parseVariant } from "../../presenter/src/content/parse.ts";
import type { Variant } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT = fileURLToPath(new URL("../../content/", import.meta.url));

/** Categories whose lessons must all carry the summary keys (each content task adds its own; Task 13 removes the list). */
const DONE: string[] = ["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08"];

/** The lessons the browser specs open the stage on: they carry summaries from the start, so no spec changes shape later. */
const STAGED = [
  "sqli-auth-bypass", "sqli-sqlmap", "path-traversal", "xss-cookie-theft", "idor-invoice-id", "csrf-get", "ecb-prefs-cookie",
  "brute-force-hydra", "predictable-reset-token", "csrf-token-unchecked", "session-fixation", "ssrf-gopher-redis", "shellshock-cgi",
];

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
  const source = readFileSync(file, "utf8");
  // The fixture's Recap has no link at all; a link to another CWE does not count either.
  assert.throws(() => recapCwe(parseVariant(source, "x.md")), (e: unknown) => e instanceof ContentError && /CWE-89/.test(e.reason));
  const other = source.replace("Never concatenate input into SQL.", "See [CWE-79: XSS](https://cwe.mitre.org/data/definitions/79.html).");
  assert.throws(() => recapCwe(parseVariant(other, "x.md")), ContentError);
  const own = source.replace("Never concatenate input into SQL.", "See [CWE-79: XSS](https://cwe.mitre.org/data/definitions/79.html) and [CWE-89:\n  SQL](https://cwe.mitre.org/data/definitions/89.html).");
  assert.deepEqual(recapCwe(parseVariant(own, "x.md")), { text: "CWE-89: SQL", href: "https://cwe.mitre.org/data/definitions/89.html" });
});

test("every lesson's Recap links its own CWE", async () => {
  const all = await lessons();
  assert.ok(all.length >= 82, `found ${all.length} lessons`);
  for (const v of all) assert.match(recapCwe(v).text, new RegExp(`^${v.meta.cwe}\\b`), v.meta.id);
});

test("the staged lessons, and every lesson of a DONE category, carry the three summaries", async () => {
  const all = await lessons();
  const want = all.filter((v) => STAGED.includes(v.meta.id) || DONE.includes(v.meta.category));
  assert.equal(want.filter((v) => STAGED.includes(v.meta.id)).length, STAGED.length, "every staged lesson exists");
  for (const v of want) assert.ok(v.meta.summary, `${v.meta.id} has no summary-* keys`);
});
