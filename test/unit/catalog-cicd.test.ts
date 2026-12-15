// The OWASP Top 10 CI/CD Security Risks lab: ten categories after the LLM lab. Three lessons of other labs are
// cross-listed into it (one home per lesson); its own lessons arrive with their tasks, and a category with none is
// "Coming soon".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { ALL_CATEGORIES, LABS, LAB_2025, LAB_API_2023, LAB_CICD, LAB_LLM_2025 } from "../../presenter/src/catalog/labs.ts";
import { OWASP_CICD_CATEGORIES } from "../../presenter/src/catalog/owasp-cicd-top10.ts";
import { CATEGORY_ID, categoryCode, categoryLabel, placeLabel } from "../../presenter/shared/category-label.ts";
import { listingIn, listingsOf, loadCatalog } from "../../presenter/src/content/load.ts";
import { createPublicApp } from "../../presenter/src/app.ts";
import { listen, makeDeps, VARS } from "../helpers/presenter.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;
const ICONS = new URL("../../presenter/public/icons/", import.meta.url).pathname;
const BASE = "https://owasp.org/www-project-top-10-ci-cd-security-risks/";

// Names and slugs as the OWASP project's pages write them (each URL fetched 2026-12-15: owasp.org answers 308 to
// owasp.github.io with the same path, whose page title is the name below).
const EXPECTED = [
  ["CICD-SEC-1", "Insufficient Flow Control Mechanisms", "CICD-SEC-01-Insufficient-Flow-Control-Mechanisms"],
  ["CICD-SEC-2", "Inadequate Identity and Access Management", "CICD-SEC-02-Inadequate-Identity-And-Access-Management"],
  ["CICD-SEC-3", "Dependency Chain Abuse", "CICD-SEC-03-Dependency-Chain-Abuse"],
  ["CICD-SEC-4", "Poisoned Pipeline Execution (PPE)", "CICD-SEC-04-Poisoned-Pipeline-Execution"],
  ["CICD-SEC-5", "Insufficient PBAC (Pipeline-Based Access Controls)", "CICD-SEC-05-Insufficient-PBAC"],
  ["CICD-SEC-6", "Insufficient Credential Hygiene", "CICD-SEC-06-Insufficient-Credential-Hygiene"],
  ["CICD-SEC-7", "Insecure System Configuration", "CICD-SEC-07-Insecure-System-Configuration"],
  ["CICD-SEC-8", "Ungoverned Usage of 3rd Party Services", "CICD-SEC-08-Ungoverned-Usage-of-3rd-Party-Services"],
  ["CICD-SEC-9", "Improper Artifact Integrity Validation", "CICD-SEC-09-Improper-Artifact-Integrity-Validation"],
  ["CICD-SEC-10", "Insufficient Logging and Visibility", "CICD-SEC-10-Insufficient-Logging-And-Visibility"],
] as const;

/** Each category's lessons, in teaching order: the cross-listings now, each lesson task adds its own. */
const LESSONS: Readonly<Record<string, readonly string[]>> = {
  "CICD-SEC-1": ["release-tag-bypass"],
  "CICD-SEC-2": ["stale-contractor-token"],
  "CICD-SEC-3": ["dependency-confusion"],
  "CICD-SEC-4": ["poisoned-pipeline"],
  "CICD-SEC-6": ["exposed-git"],
  "CICD-SEC-9": ["unsigned-update"],
  "CICD-SEC-10": ["history-rewrite-unlogged"],
};

/** The lab's own lessons, by their home category. */
const HOMES: Readonly<Record<string, readonly string[]>> = { "CICD-SEC-1": ["release-tag-bypass"], "CICD-SEC-2": ["stale-contractor-token"], "CICD-SEC-4": ["poisoned-pipeline"], "CICD-SEC-10": ["history-rewrite-unlogged"] };

/** The cross-listed lessons' homes (another lab's category). */
const CROSS_HOME: Readonly<Record<string, string>> = { "dependency-confusion": "A08", "exposed-git": "A05", "unsigned-update": "A08" };

test("the CI/CD lab: its id, title, edition, year, labels and place after the LLM lab", () => {
  assert.equal(LAB_CICD, "owasp-cicd-top10");
  assert.deepEqual(LABS.map((l) => l.id), ["owasp-top10-2021", LAB_2025, LAB_API_2023, LAB_LLM_2025, LAB_CICD]);
  const lab = LABS[4]!;
  assert.equal(lab.title, "OWASP Top 10 CI/CD Security Risks lab");
  assert.equal(lab.edition, "2022 edition");
  assert.equal(lab.year, "2022");
  assert.equal(lab.listedAs, "CI/CD Top 10");
  assert.equal(lab.groupingLabel, "CI/CD Top 10");
  assert.equal(lab.infoLinkLabel, "Read about it on owasp.org");
  assert.ok(lab.summary.length > 40 && lab.summary.endsWith("."), "a summary sentence");
  assert.equal(lab.categories, OWASP_CICD_CATEGORIES);
});

test("its ten categories in order: ids, names, owasp.org infoUrls, an existing icon, a summary and its lessons", () => {
  assert.deepEqual(
    OWASP_CICD_CATEGORIES.map((c) => [c.id, c.name, c.infoUrl]),
    EXPECTED.map(([id, name, slug]) => [id, name, `${BASE}${slug}`]),
  );
  const icons = new Set(readdirSync(ICONS).map((f) => f.replace(/\.svg$/, "")));
  for (const c of OWASP_CICD_CATEGORIES) {
    assert.ok(icons.has(c.icon), `${c.id}: icon ${c.icon} is one of the existing icons`);
    assert.ok(c.summary.length > 20 && c.summary.endsWith("."), `${c.id}: a summary sentence`);
    assert.deepEqual(c.lessons, LESSONS[c.id] ?? [], `${c.id}: its lessons`);
    assert.ok(CATEGORY_ID.test(c.id), c.id);
  }
  const ids = ALL_CATEGORIES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "category ids are unique across labs");
  assert.deepEqual(ids.slice(40), EXPECTED.map(([id]) => id));
});

test("a CI/CD id is its own label and code (P-F12), and CATEGORY_ID takes CICD-SEC-1 to CICD-SEC-10 only", () => {
  assert.equal(categoryLabel("CICD-SEC-1"), "CICD-SEC-1");
  assert.equal(categoryLabel("CICD-SEC-10"), "CICD-SEC-10");
  assert.equal(categoryCode("CICD-SEC-4", "2022"), "CICD-SEC-4");
  assert.equal(categoryCode("CICD-SEC-10", "2022"), "CICD-SEC-10");
  // The other labs are unchanged.
  assert.equal(categoryCode("A10", "2021"), "A10:2021");
  assert.equal(categoryCode("LLM01-2025", "2025"), "LLM01:2025");
  for (const ok of ["CICD-SEC-1", "CICD-SEC-9", "CICD-SEC-10"]) assert.ok(CATEGORY_ID.test(ok), ok);
  for (const bad of ["CICD-SEC-", "CICD-SEC-100", "cicd-sec-1", "CICD-1", "CICD-SEC-1-2022", "CICD-SEC-1 ", "CICD-SEC-x", "CICD-SEC-0", "CICD-SEC-01", "CICD-SEC-11"]) {
    assert.ok(!CATEGORY_ID.test(bad), bad);
  }
  assert.equal(
    placeLabel({ category: "A08", categoryName: "Software and Data Integrity Failures", places: ["A08-2025", "CICD-SEC-9"] }),
    "A08 Software and Data Integrity Failures · A08:2025 · CICD-SEC-9",
  );
});

test("over the real content: release-tag-bypass at home in CICD-SEC-1, stale-contractor-token in CICD-SEC-2, poisoned-pipeline in CICD-SEC-4, history-rewrite-unlogged in CICD-SEC-10, three cross-listings, the same Variant objects as their homes, the rest Coming soon", async () => {
  const catalog = await loadCatalog(CONTENT, VARS);
  const ofCicd = catalog.filter((c) => c.labId === LAB_CICD);
  assert.deepEqual(ofCicd.map((c) => c.id), EXPECTED.map(([id]) => id));
  const byId = new Map(catalog.flatMap((c) => c.variants.map((v) => [v.meta.id, v] as const)));
  for (const e of ofCicd) {
    const listed = LESSONS[e.id] ?? [];
    assert.equal(e.live, listed.length > 0, e.id);
    assert.deepEqual(e.shown.map((v) => v.meta.id), listed, e.id);
    for (const v of e.shown) assert.ok(byId.get(v.meta.id) === v, `${e.id}: ${v.meta.id} is its home's Variant`);
    assert.deepEqual(e.variants.map((v) => v.meta.id), HOMES[e.id] ?? [], `${e.id}: the lessons whose home it is`);
    assert.equal(e.label, e.id);
    assert.equal(e.code, e.id);
    assert.equal(e.listedAs, "CI/CD Top 10");
  }
  for (const [id, home] of Object.entries(CROSS_HOME)) {
    assert.equal(catalog.find((c) => c.variants.some((v) => v.meta.id === id))!.id, home, `${id} keeps its home`);
    assert.equal(listingIn(catalog, LAB_CICD, id)!.id, Object.keys(LESSONS).find((k) => LESSONS[k]!.includes(id)));
  }
  assert.deepEqual(listingsOf(catalog, "dependency-confusion").map((e) => e.id), ["A03-2025", "CICD-SEC-3"]);
  assert.deepEqual(listingsOf(catalog, "exposed-git").map((e) => e.id), ["A02-2025", "CICD-SEC-6"]);
  assert.deepEqual(listingsOf(catalog, "unsigned-update").map((e) => e.id), ["A08-2025", "CICD-SEC-9"]);

  const app = await listen(createPublicApp({ ...(await makeDeps()), catalog }));
  try {
    const sec5 = await (await fetch(`${app.base}/c/CICD-SEC-5`)).text();
    assert.match(sec5, /<span class="badge">Coming soon<\/span>/);
    assert.match(sec5, /<p class="category-id">CICD-SEC-5<\/p>/);
    assert.match(sec5, /<title>CICD-SEC-5 Insufficient PBAC \(Pipeline-Based Access Controls\) · The Broken Lab<\/title>/);
    assert.match(sec5, /<a href="\/#lab-owasp-cicd-top10">OWASP Top 10 CI\/CD Security Risks lab<\/a>/);
    const sec1 = await (await fetch(`${app.base}/c/CICD-SEC-1`)).text();
    assert.doesNotMatch(sec1, /Coming soon/);
    assert.match(sec1, /href="\/v\/release-tag-bypass"/);
    assert.doesNotMatch(sec1, /<p class="variant-origin">/, "its own lesson, not a cross-listing");
    const sec2 = await (await fetch(`${app.base}/c/CICD-SEC-2`)).text();
    assert.doesNotMatch(sec2, /Coming soon/);
    assert.match(sec2, /href="\/v\/stale-contractor-token"/);
    assert.doesNotMatch(sec2, /<p class="variant-origin">/, "its own lesson, not a cross-listing");
    const sec10 = await (await fetch(`${app.base}/c/CICD-SEC-10`)).text();
    assert.doesNotMatch(sec10, /Coming soon/);
    assert.match(sec10, /href="\/v\/history-rewrite-unlogged"/);
    assert.doesNotMatch(sec10, /<p class="variant-origin">/, "its own lesson, not a cross-listing");
    const sec3 = await (await fetch(`${app.base}/c/CICD-SEC-3`)).text();
    assert.doesNotMatch(sec3, /Coming soon/);
    assert.match(sec3, /href="\/v\/dependency-confusion"/);
    assert.match(sec3, /<p class="variant-origin">From A08:2021 /);
    const lesson = await (await fetch(`${app.base}/v/unsigned-update`)).text();
    assert.match(lesson, /<p class="lesson-also">In the CI\/CD Top 10: <a href="\/c\/CICD-SEC-9">CICD-SEC-9 Improper Artifact Integrity Validation<\/a><\/p>/);
    const home = await (await fetch(`${app.base}/`)).text();
    const section = /<section class="lab" id="lab-owasp-cicd-top10"[\s\S]*?<\/section>/.exec(home)?.[0] ?? "";
    assert.match(section, /<h2 class="lab-title" id="lab-owasp-cicd-top10-title">OWASP Top 10 CI\/CD Security Risks lab<\/h2>/);
    assert.match(section, /<p class="lab-edition">2022 edition<\/p>/);
    assert.equal(section.match(/<li class="cat /g)?.length, 10);
    assert.equal(section.match(/Coming soon/g)?.length, 3);
    const agenda = await (await fetch(`${app.base}/agenda`)).text();
    assert.match(agenda, /<input type="radio" name="agenda-grouping" id="agenda-grouping-owasp-cicd-top10" value="owasp-cicd-top10"><label for="agenda-grouping-owasp-cicd-top10">CI\/CD Top 10<\/label>/);
  } finally {
    await app.close();
  }
});
