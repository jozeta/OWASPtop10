// The OWASP API Security Top 10 (2023) lab: ten categories that cross-list existing lessons by id (one home per
// lesson), plus the API lab's own lessons where the web lists have no counterpart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LABS, LAB_2025, LAB_API_2023, LAB_CICD, LAB_LLM_2025 } from "../../presenter/src/catalog/labs.ts";
import { OWASP_API_2023_CATEGORIES } from "../../presenter/src/catalog/owasp-api-2023.ts";
import { categoryLabel } from "../../presenter/shared/category-label.ts";
import { listingsOf, loadCatalog } from "../../presenter/src/content/load.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;

const EXPECTED = [
  ["API1-2023", "Broken Object Level Authorization", "0xa1-broken-object-level-authorization", "a01"],
  ["API2-2023", "Broken Authentication", "0xa2-broken-authentication", "a07"],
  ["API3-2023", "Broken Object Property Level Authorization", "0xa3-broken-object-property-level-authorization", "a01"],
  ["API4-2023", "Unrestricted Resource Consumption", "0xa4-unrestricted-resource-consumption", "a04"],
  ["API5-2023", "Broken Function Level Authorization", "0xa5-broken-function-level-authorization", "a01"],
  ["API6-2023", "Unrestricted Access to Sensitive Business Flows", "0xa6-unrestricted-access-to-sensitive-business-flows", "a04"],
  ["API7-2023", "Server Side Request Forgery", "0xa7-server-side-request-forgery", "a10"],
  ["API8-2023", "Security Misconfiguration", "0xa8-security-misconfiguration", "a05"],
  ["API9-2023", "Improper Inventory Management", "0xa9-improper-inventory-management", "a06"],
  ["API10-2023", "Unsafe Consumption of APIs", "0xaa-unsafe-consumption-of-apis", "a08"],
] as const;

test("the API Security lab: its id, title, edition, year, labels and place after the 2025 lab", () => {
  assert.equal(LAB_API_2023, "owasp-api-top10-2023");
  assert.deepEqual(LABS.map((l) => l.id), ["owasp-top10-2021", LAB_2025, LAB_API_2023, LAB_LLM_2025, LAB_CICD]);
  const lab = LABS[2]!;
  assert.equal(lab.title, "OWASP API Security Top 10 lab");
  assert.equal(lab.edition, "2023 edition");
  assert.equal(lab.year, "2023");
  assert.equal(lab.infoLinkLabel, "Read about it on owasp.org");
  assert.equal(lab.listedAs, "API Security Top 10");
  assert.equal(lab.groupingLabel, "API Security 2023");
  assert.equal(
    lab.summary,
    "The ten categories of the OWASP API Security Top 10 (2023): the OWASP labs' attacks on Nordvik's APIs, listed under their API number, and new lessons where the API list has no web counterpart.",
  );
  assert.equal(lab.categories, OWASP_API_2023_CATEGORIES);
});

test("its ten categories: ids, names, infoUrls, icons, a summary sentence and a lessons list each", () => {
  assert.deepEqual(
    OWASP_API_2023_CATEGORIES.map((c) => [c.id, c.name, c.infoUrl, c.icon]),
    EXPECTED.map(([id, name, slug, icon]) => [id, name, `https://owasp.org/API-Security/editions/2023/en/${slug}/`, icon]),
  );
  for (const c of OWASP_API_2023_CATEGORIES) {
    assert.ok(c.summary.length > 20 && c.summary.endsWith("."), `${c.id}: a summary sentence`);
    assert.ok(Array.isArray(c.lessons), `${c.id}: a lessons list`);
  }
  assert.equal(OWASP_API_2023_CATEGORIES[0]!.summary, "An API returns or changes an object by the id the caller sends, without checking it is theirs.");
  assert.equal(OWASP_API_2023_CATEGORIES[9]!.summary, "The API trusts what a third party sends it without checking who sent it.");
  assert.equal(categoryLabel("API10-2023"), "API10:2023");
});

const catalog = await loadCatalog(CONTENT, VARS);
const ofApi = catalog.filter((c) => c.labId === LAB_API_2023);

test("over the real content, the API categories' lists resolve, in order, each lesson once", () => {
  assert.deepEqual(ofApi.map((c) => c.shown.length), [2, 6, 3, 1, 3, 4, 8, 2, 1, 1]);
  const listed = ofApi.flatMap((c) => c.shown.map((v) => v.meta.id));
  const homes = new Set(catalog.flatMap((c) => c.variants.map((v) => v.meta.id)));
  for (const id of listed) {
    assert.ok(homes.has(id), `${id} exists`);
    assert.equal(listed.filter((x) => x === id).length, 1, `${id} appears once in the lab`);
  }
  for (const c of OWASP_API_2023_CATEGORIES) {
    const entry = ofApi.find((e) => e.id === c.id)!;
    assert.deepEqual(entry.shown.map((v) => v.meta.id), [...c.lessons!], `${c.id}: every listed id resolves, in order`);
  }
  const a10 = catalog.find((c) => c.id === "A10")!;
  assert.deepEqual(ofApi.find((c) => c.id === "API7-2023")!.shown.map((v) => v.meta.id), a10.variants.map((v) => v.meta.id));
});

test("an API entry's lessons are their homes' own Variant objects, and the homes stay 100", () => {
  const byId = new Map(catalog.flatMap((c) => c.variants.map((v) => [v.meta.id, v] as const)));
  for (const c of ofApi) for (const v of c.shown) assert.ok(byId.get(v.meta.id) === v, `${c.id}: ${v.meta.id}`);
  const ids = catalog.flatMap((c) => c.variants).map((v) => v.meta.id);
  assert.equal(ids.length, 100);
  assert.equal(new Set(ids).size, 100);
});

test("listingsOf names every lab's listing outside the home, in lab order", () => {
  const places = (id: string) => listingsOf(catalog, id).map((e) => e.id);
  assert.deepEqual(places("idor-invoice-id"), ["A01-2025", "API1-2023"]);
  assert.deepEqual(places("fail-open-authorization"), ["API5-2023"]);
  assert.deepEqual(places("token-in-localstorage"), ["A04-2025"]);
  assert.deepEqual(places("unsigned-update"), ["A08-2025", "CICD-SEC-9"]);
  assert.deepEqual(places("ssrf-link-preview"), ["A01-2025", "API7-2023"]);
  // The API lab's own lesson: its home is API4, and no other lab lists it (builder answer 5).
  assert.deepEqual(places("sms-cost-amplification"), []);
  assert.deepEqual(ofApi.find((c) => c.id === "API4-2023")!.variants.map((v) => v.meta.id), ["sms-cost-amplification"]);
  assert.deepEqual(places("shadow-api-version"), []);
  assert.deepEqual(ofApi.find((c) => c.id === "API9-2023")!.variants.map((v) => v.meta.id), ["shadow-api-version"]);
  const api1 = ofApi[0]!;
  assert.equal(api1.label, "API1:2023");
  assert.equal(api1.code, "API1:2023");
  assert.equal(api1.listedAs, "API Security Top 10");
  assert.equal(api1.live, true);
});
