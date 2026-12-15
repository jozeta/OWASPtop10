// The OWASP Top 10:2025 lab: its ten categories cross-list the 2021 lab's lessons by id (one home per lesson).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LABS, LAB_2025, LAB_API_2023, LAB_CICD, LAB_LLM_2025 } from "../../presenter/src/catalog/labs.ts";
import { OWASP_TOP10_2025_CATEGORIES } from "../../presenter/src/catalog/owasp-top10-2025.ts";
import { categoryCode, categoryLabel } from "../../presenter/shared/category-label.ts";
import { listingIn, loadCatalog } from "../../presenter/src/content/load.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;

const EXPECTED = [
  ["A01-2025", "Broken Access Control", "A01_2025-Broken_Access_Control", "a01"],
  ["A02-2025", "Security Misconfiguration", "A02_2025-Security_Misconfiguration", "a05"],
  ["A03-2025", "Software Supply Chain Failures", "A03_2025-Software_Supply_Chain_Failures", "a06"],
  ["A04-2025", "Cryptographic Failures", "A04_2025-Cryptographic_Failures", "a02"],
  ["A05-2025", "Injection", "A05_2025-Injection", "a03"],
  ["A06-2025", "Insecure Design", "A06_2025-Insecure_Design", "a04"],
  ["A07-2025", "Authentication Failures", "A07_2025-Authentication_Failures", "a07"],
  ["A08-2025", "Software or Data Integrity Failures", "A08_2025-Software_or_Data_Integrity_Failures", "a08"],
  ["A09-2025", "Security Logging & Alerting Failures", "A09_2025-Security_Logging_and_Alerting_Failures", "a09"],
  ["A10-2025", "Mishandling of Exceptional Conditions", "A10_2025-Mishandling_of_Exceptional_Conditions", "a10-2025"],
] as const;

test("the 2025 lab: its place, title, year and ten categories", () => {
  assert.deepEqual(LABS.map((l) => l.id), ["owasp-top10-2021", LAB_2025, LAB_API_2023, LAB_LLM_2025, LAB_CICD]);
  assert.equal(LAB_2025, "owasp-top10-2025");
  const lab = LABS[1]!;
  assert.equal(lab.title, "OWASP Top 10:2025 lab");
  assert.equal(lab.edition, "2025 edition");
  assert.equal(lab.year, "2025");
  assert.equal(LABS[0]!.year, "2021");
  assert.equal(lab.infoLinkLabel, "Read about it on owasp.org");
  assert.equal(lab.categories, OWASP_TOP10_2025_CATEGORIES);
  assert.deepEqual(
    OWASP_TOP10_2025_CATEGORIES.map((c) => [c.id, c.name, c.infoUrl, c.icon]),
    EXPECTED.map(([id, name, slug, icon]) => [id, name, `https://owasp.org/Top10/2025/${slug}/`, icon]),
  );
  for (const c of OWASP_TOP10_2025_CATEGORIES) {
    assert.ok(c.summary.length > 20 && c.summary.endsWith("."), `${c.id}: a summary sentence`);
    assert.ok(Array.isArray(c.lessons), `${c.id}: a lessons list`);
  }
});

test("categoryLabel and categoryCode", () => {
  assert.equal(categoryLabel("A01-2025"), "A01:2025");
  assert.equal(categoryLabel("A10-2025"), "A10:2025");
  assert.equal(categoryLabel("A01"), "A01");
  assert.equal(categoryCode("A10", "2021"), "A10:2021");
  assert.equal(categoryCode("A01-2025", "2025"), "A01:2025");
});

const catalog = await loadCatalog(CONTENT, VARS);
const of2025 = catalog.filter((c) => c.labId === LAB_2025);
const of2021 = catalog.filter((c) => c.labId === "owasp-top10-2021");

test("over the real content, the 2025 categories list every 2021 lesson exactly once", () => {
  assert.deepEqual(of2025.map((c) => c.shown.length), [21, 7, 5, 9, 16, 7, 11, 5, 5, 3]);
  const homes2021 = of2021.flatMap((c) => c.variants.map((v) => v.meta.id));
  const listed = of2025.flatMap((c) => c.shown.map((v) => v.meta.id));
  for (const id of homes2021) assert.equal(listed.filter((x) => x === id).length, 1, id);
  assert.equal(new Set(listed).size, listed.length);
  for (const c of OWASP_TOP10_2025_CATEGORIES) {
    const entry = of2025.find((e) => e.id === c.id)!;
    assert.deepEqual(entry.shown.map((v) => v.meta.id), [...c.lessons!], `${c.id}: every listed id resolves, in order`);
  }
  assert.equal(of2025[0]!.shown[13]!.meta.id, "ssrf-link-preview");
  assert.deepEqual(of2025.find((c) => c.id === "A10-2025")!.shown.map((v) => v.meta.id), ["verbose-errors", "fail-open-authorization", "transfer-without-rollback"]);
});

test("a cross-listed lesson is its home's own Variant object, and is counted once", () => {
  // A lesson whose home is a 2025 category (fail-open-authorization) is its own home's object too.
  const byId = new Map(catalog.flatMap((c) => c.variants.map((v) => [v.meta.id, v] as const)));
  for (const c of of2025) for (const v of c.shown) assert.ok(byId.get(v.meta.id) === v, `${c.id}: ${v.meta.id}`);
  const ids = catalog.flatMap((c) => c.variants).map((v) => v.meta.id);
  assert.equal(ids.length, 100);
  assert.equal(new Set(ids).size, 100);
});

test("catalog entries carry the label, the code and live from shown", () => {
  const a01 = of2025[0]!;
  assert.equal(a01.label, "A01:2025");
  assert.equal(a01.code, "A01:2025");
  assert.equal(a01.live, true);
  assert.equal(a01.variants.length, 0);
  const a10 = of2021.find((c) => c.id === "A10")!;
  assert.equal(a10.label, "A10");
  assert.equal(a10.code, "A10:2021");
  assert.equal(a10.shown, a10.variants);
});

test("listingIn finds the entry of a lab whose shown holds the lesson", () => {
  assert.equal(listingIn(catalog, LAB_2025, "ssrf-link-preview")?.id, "A01-2025");
  assert.equal(listingIn(catalog, LAB_2025, "verbose-errors")?.id, "A10-2025");
  assert.equal(listingIn(catalog, "owasp-top10-2021", "verbose-errors")?.id, "A05");
  assert.equal(listingIn(catalog, LAB_2025, "no-such-lesson"), undefined);
});
