import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_CATEGORIES, LABS, checkLabs } from "../../presenter/src/catalog/labs.ts";
import type { Lab } from "../../presenter/src/catalog/labs.ts";
import { listingsOf, loadCatalog } from "../../presenter/src/content/load.ts";
import { ContentError } from "../../presenter/src/content/parse.ts";
import { FIXTURE_LABS, VARS } from "../helpers/presenter.ts";

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));

test("loadCatalog sorts a category's lessons by order, not by file path", async () => {
  const a03 = (await loadCatalog(fx("content-ordered"), VARS, FIXTURE_LABS)).find((c) => c.id === "A03")!;
  assert.deepEqual(a03.variants.map((v) => v.meta.id), ["two", "one"]);
  assert.deepEqual(a03.variants.map((v) => v.meta.order), [1, 2]);
});

test("a lesson without order sorts after the ordered ones", async () => {
  const a03 = (await loadCatalog(fx("content-ordered-mixed"), VARS, FIXTURE_LABS)).find((c) => c.id === "A03")!;
  assert.deepEqual(a03.variants.map((v) => v.meta.id), ["ordered", "plain-a", "plain-b"]);
});

// Categories belong to labs: a second lab brings its own category, a folder no lab lists is an error.
const LESSON = (category: string) =>
  `---\nid: x-${category.toLowerCase()}\ncategory: ${category}\nvulnerability: v\ntitle: t\ntarget: shop\nentry: login\nmodes: vulnerable, fixed\ncwe: CWE-1\nseverity: 2\nseverity_reason: r\nsummary-vulnerability: v\nsummary-exploit: e\nsummary-fix: f\ncheatsheet: https://example.org\nsource: shop/src/variants/x\n---\n## What\n\n## Demo\n\n## Why\n\n## Fix\n\n## Recap\n\n[CWE-1](https://cwe.mitre.org/data/definitions/1.html)\n`;

const otherLab: Lab = {
  id: "other-lab",
  title: "Other lab",
  edition: "2027 edition",
  year: "2027",
  summary: "A second lab.",
  infoLinkLabel: "Read about it",
  listedAs: "other lab",
  groupingLabel: "Other lab",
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
    const cat = await loadCatalog(root, VARS, [...FIXTURE_LABS, otherLab]);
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
    await assert.rejects(loadCatalog(root, VARS, FIXTURE_LABS), (e: unknown) => e instanceof ContentError && /category folder "X01" is in no lab/.test(e.message));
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

test("the OWASP lab owns the ten categories and its link label; the 2025 lab's ten, the API lab's ten, the LLM lab's ten and the CI/CD lab's ten follow", () => {
  const owasp = LABS[0]!;
  assert.equal(owasp.infoLinkLabel, "Read about it on owasp.org");
  assert.deepEqual(owasp.categories.map((c) => c.id), ["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10"]);
  assert.deepEqual(ALL_CATEGORIES.map((c) => c.id), LABS.flatMap((l) => l.categories.map((c) => c.id)));
  assert.deepEqual(ALL_CATEGORIES.slice(10, 20).map((c) => c.id), owasp.categories.map((c) => `${c.id}-2025`));
  assert.deepEqual(ALL_CATEGORIES.slice(20, 30).map((c) => c.id), owasp.categories.map((_, i) => `API${i + 1}-2023`));
  assert.deepEqual(ALL_CATEGORIES.slice(30, 40).map((c) => c.id), owasp.categories.map((_, i) => `LLM${String(i + 1).padStart(2, "0")}-2025`));
  assert.deepEqual(ALL_CATEGORIES.slice(40).map((c) => c.id), owasp.categories.map((_, i) => `CICD-SEC-${i + 1}`));
});

// A category's lessons list cross-lists lessons by id: every id exists, each once per lab, and the category's own
// folder's lessons are all in it.
const listLab = (categories: Lab["categories"]): Lab => ({ ...otherLab, id: "list-lab", categories });
const listCat = (id: string, lessons?: string[]) => ({ id, name: `Category ${id}`, summary: "S.", infoUrl: `https://example.org/${id}`, icon: "a01", ...(lessons ? { lessons } : {}) });

test("a lessons id that doesn't exist is a ContentError", async () => {
  const root = await contentWith(["A03"]);
  try {
    await assert.rejects(loadCatalog(root, VARS, [...FIXTURE_LABS, listLab([listCat("Y01", ["x"])])]), (e: unknown) => e instanceof ContentError && e.reason === `unknown lesson "x" in Y01's lessons`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a lesson listed twice in one lab is a ContentError", async () => {
  const root = await contentWith(["A03"]);
  try {
    await assert.rejects(
      loadCatalog(root, VARS, [...FIXTURE_LABS, listLab([listCat("Y01", ["x-a03"]), listCat("Y02", ["x-a03"])])]),
      (e: unknown) => e instanceof ContentError && e.reason === `lesson "x-a03" is listed twice in lab list-lab: Y01 and Y02`,
    );
    const ok = await loadCatalog(root, VARS, [...FIXTURE_LABS, listLab([listCat("Y01", ["x-a03"])])]);
    const y = ok.find((c) => c.id === "Y01")!;
    assert.deepEqual(y.shown.map((v) => v.meta.id), ["x-a03"]);
    assert.equal(y.shown[0], ok.find((c) => c.id === "A03")!.variants[0]);
    assert.equal(y.live, true);
    assert.equal(y.variants.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a lesson in a category's folder but not in its lessons is a ContentError", async () => {
  const root = await contentWith(["A03", "X01"]);
  try {
    await assert.rejects(
      loadCatalog(root, VARS, [...FIXTURE_LABS, listLab([listCat("X01", [])])]),
      (e: unknown) => e instanceof ContentError && e.reason === `lesson "x-x01" is in content/X01 but not in its category's lessons`,
    );
    const ok = await loadCatalog(root, VARS, [...FIXTURE_LABS, listLab([listCat("X01", ["x-a03", "x-x01"])])]);
    assert.deepEqual(ok.find((c) => c.id === "X01")!.shown.map((v) => v.meta.id), ["x-a03", "x-x01"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Every other lab's listing of a lesson: its home lab's entries never count, the others in lab order.
test("listingsOf gives every listing outside the lesson's home lab, in lab order; each entry carries its lab's labels", async () => {
  const root = await contentWith(["A03", "X01"]);
  try {
    const second: Lab = { ...otherLab, categories: [listCat("X01", ["x-a03", "x-x01"])] };
    const third: Lab = { ...listLab([listCat("Y01", ["x-x01"]), listCat("Y02", ["x-a03"])]), listedAs: "third lab", groupingLabel: "Third" };
    const cat = await loadCatalog(root, VARS, [...FIXTURE_LABS, second, third]);
    assert.deepEqual(listingsOf(cat, "x-a03").map((c) => c.id), ["X01", "Y02"]);
    assert.deepEqual(listingsOf(cat, "x-x01").map((c) => c.id), ["Y01"]);
    assert.deepEqual(listingsOf(cat, "no-such-lesson"), []);
    const y02 = cat.find((c) => c.id === "Y02")!;
    assert.equal(y02.listedAs, "third lab");
    assert.equal(y02.groupingLabel, "Third");
    assert.equal(cat.find((c) => c.id === "A03")!.listedAs, "2021 edition");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
    () => loadCatalog(missing, VARS, FIXTURE_LABS),
    (err: unknown) => err instanceof ContentError && err.file === missing && /does not exist/.test(err.reason),
  );
});
