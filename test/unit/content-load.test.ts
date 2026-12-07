import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_CATEGORIES, LABS, checkLabs } from "../../presenter/src/catalog/labs.ts";
import type { Lab } from "../../presenter/src/catalog/labs.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { ContentError } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));

test("loadCatalog sorts a category's lessons by order, not by file path", async () => {
  const a03 = (await loadCatalog(fx("content-ordered"), VARS)).find((c) => c.id === "A03")!;
  assert.deepEqual(a03.variants.map((v) => v.meta.id), ["two", "one"]);
  assert.deepEqual(a03.variants.map((v) => v.meta.order), [1, 2]);
});

test("a lesson without order sorts after the ordered ones", async () => {
  const a03 = (await loadCatalog(fx("content-ordered-mixed"), VARS)).find((c) => c.id === "A03")!;
  assert.deepEqual(a03.variants.map((v) => v.meta.id), ["ordered", "plain-a", "plain-b"]);
});

// Categories belong to labs: a second lab brings its own category, a folder no lab lists is an error.
const LESSON = (category: string) =>
  `---\nid: x-${category.toLowerCase()}\ncategory: ${category}\nvulnerability: v\ntitle: t\ntarget: shop\nentry: login\nmodes: vulnerable, fixed\ncwe: CWE-1\nseverity: 2\nseverity_reason: r\nsummary-vulnerability: v\nsummary-exploit: e\nsummary-fix: f\ncheatsheet: https://example.org\nsource: shop/src/variants/x\n---\n## What\n\n## Demo\n\n## Why\n\n## Fix\n\n## Recap\n\n[CWE-1](https://cwe.mitre.org/data/definitions/1.html)\n`;

const otherLab: Lab = {
  id: "other-lab",
  title: "Other lab",
  edition: "2027 edition",
  summary: "A second lab.",
  infoLinkLabel: "Read about it",
  categories: [{ id: "X01", name: "Example category", summary: "One.", infoUrl: "https://example.org/x01", icon: "a01" }],
};

async function contentWith(folders: string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "labs-"));
  for (const f of folders) {
    await mkdir(join(root, f, "group"), { recursive: true });
    await writeFile(join(root, f, "group", "lesson.md"), LESSON(f));
  }
  return root;
}

test("a second lab's own category loads, with its lab", async () => {
  const root = await contentWith(["A03", "X01"]);
  try {
    const cat = await loadCatalog(root, VARS, [...LABS, otherLab]);
    const x = cat.find((c) => c.id === "X01")!;
    assert.equal(x.labId, "other-lab");
    assert.equal(x.live, true);
    assert.equal(cat.find((c) => c.id === "A03")!.labId, "owasp-top10-2021");
    assert.equal(cat.length, 11);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a category folder that no lab lists is an error, not hidden", async () => {
  const root = await contentWith(["A03", "X01"]);
  try {
    await assert.rejects(loadCatalog(root, VARS), (e: unknown) => e instanceof ContentError && /category folder "X01" is in no lab/.test(e.message));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("labs are checked: unique lab ids and category ids across labs, and no empty lab", () => {
  assert.doesNotThrow(() => checkLabs([...LABS, otherLab]));
  assert.throws(() => checkLabs([...LABS, { ...otherLab, id: LABS[0]!.id }]), /duplicate lab id/);
  assert.throws(() => checkLabs([...LABS, { ...otherLab, categories: [{ ...otherLab.categories[0]!, id: "A01" }] }]), /category A01 is in two labs/);
  assert.throws(() => checkLabs([{ ...otherLab, categories: [] }]), /has no categories/);
});

test("the OWASP lab owns the ten categories and its link label", () => {
  const owasp = LABS[0]!;
  assert.equal(owasp.infoLinkLabel, "Read about it on owasp.org");
  assert.deepEqual(owasp.categories.map((c) => c.id), ["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10"]);
  assert.deepEqual(ALL_CATEGORIES.map((c) => c.id), owasp.categories.map((c) => c.id));
});

// docs/backlog.md lists the paused lessons; a live lesson must not send the reader to one.
test("no live lesson points to a paused lesson", async () => {
  const PAUSED = ["sqli-time-blind", "sqli-stacked-rce", "ssti-twig", "cmdi-reverse-shell"];
  const BANNED = [...PAUSED, "time-blind lesson", "which is the next lesson"];
  const root = fileURLToPath(new URL("../../content/", import.meta.url));
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith(".md"));
  assert.ok(files.length > 50, "found the lessons");
  for (const f of files) {
    const text = await readFile(join(root, f), "utf8");
    for (const b of BANNED) assert.ok(!text.includes(b), `${f} mentions "${b}"`);
  }
});

test("a missing content directory is a ContentError naming it, not a raw ENOENT and not ten empty categories", async () => {
  const missing = join(tmpdir(), "no-such-content-dir-for-the-broken-lab");
  await assert.rejects(
    () => loadCatalog(missing, VARS),
    (err: unknown) => err instanceof ContentError && err.file === missing && /does not exist/.test(err.reason),
  );
});
