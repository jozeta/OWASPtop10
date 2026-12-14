// The OWASP Top 10 for LLM Applications (2025) lab: ten categories of its own, after the API Security lab. No
// lesson is cross-listed into it; until its lessons arrive every category is "Coming soon".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { ALL_CATEGORIES, LABS, LAB_2025, LAB_API_2023, LAB_LLM_2025 } from "../../presenter/src/catalog/labs.ts";
import { OWASP_LLM_2025_CATEGORIES } from "../../presenter/src/catalog/owasp-llm-2025.ts";
import { CATEGORY_ID, categoryCode, categoryLabel } from "../../presenter/shared/category-label.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { createPublicApp } from "../../presenter/src/app.ts";
import { listen, makeDeps, VARS } from "../helpers/presenter.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;
const ICONS = new URL("../../presenter/public/icons/", import.meta.url).pathname;

// Names and slugs as genai.owasp.org's 2025 list writes them (each URL fetched and checked, ruling P-F26).
const EXPECTED = [
  ["LLM01-2025", "Prompt Injection", "llm01-prompt-injection"],
  ["LLM02-2025", "Sensitive Information Disclosure", "llm022025-sensitive-information-disclosure"],
  ["LLM03-2025", "Supply Chain", "llm032025-supply-chain"],
  ["LLM04-2025", "Data and Model Poisoning", "llm042025-data-and-model-poisoning"],
  ["LLM05-2025", "Improper Output Handling", "llm052025-improper-output-handling"],
  ["LLM06-2025", "Excessive Agency", "llm062025-excessive-agency"],
  ["LLM07-2025", "System Prompt Leakage", "llm072025-system-prompt-leakage"],
  ["LLM08-2025", "Vector and Embedding Weaknesses", "llm082025-vector-and-embedding-weaknesses"],
  ["LLM09-2025", "Misinformation", "llm092025-misinformation"],
  ["LLM10-2025", "Unbounded Consumption", "llm102025-unbounded-consumption"],
] as const;

test("the LLM lab: its id, title, edition, year, labels and place after the API Security lab", () => {
  assert.equal(LAB_LLM_2025, "owasp-llm-top10-2025");
  assert.deepEqual(LABS.map((l) => l.id), ["owasp-top10-2021", LAB_2025, LAB_API_2023, LAB_LLM_2025]);
  const lab = LABS[3]!;
  assert.equal(lab.title, "OWASP Top 10 for LLM Applications lab");
  assert.equal(lab.edition, "2025 edition");
  assert.equal(lab.year, "2025");
  assert.equal(lab.listedAs, "LLM Top 10");
  assert.equal(lab.groupingLabel, "LLM Top 10 2025");
  assert.equal(lab.infoLinkLabel, "Read about it on genai.owasp.org");
  assert.ok(lab.summary.length > 40 && lab.summary.endsWith("."), "a summary sentence");
  assert.equal(lab.categories, OWASP_LLM_2025_CATEGORIES);
});

test("its ten categories in order: ids, names, genai.owasp.org infoUrls, an existing icon, a summary and an empty lessons list", () => {
  assert.deepEqual(
    OWASP_LLM_2025_CATEGORIES.map((c) => [c.id, c.name, c.infoUrl]),
    EXPECTED.map(([id, name, slug]) => [id, name, `https://genai.owasp.org/llmrisk/${slug}/`]),
  );
  const icons = new Set(readdirSync(ICONS).map((f) => f.replace(/\.svg$/, "")));
  for (const c of OWASP_LLM_2025_CATEGORIES) {
    assert.ok(c.infoUrl.startsWith("https://genai.owasp.org/llmrisk/"), c.id);
    assert.ok(icons.has(c.icon), `${c.id}: icon ${c.icon} is one of the existing icons`);
    assert.ok(c.summary.length > 20 && c.summary.endsWith("."), `${c.id}: a summary sentence`);
    assert.deepEqual(c.lessons, [], `${c.id}: no lessons yet`);
    assert.ok(CATEGORY_ID.test(c.id), c.id);
  }
  assert.equal(categoryLabel("LLM01-2025"), "LLM01:2025");
  assert.equal(categoryCode("LLM10-2025", "2025"), "LLM10:2025");
  const ids = ALL_CATEGORIES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "category ids are unique across labs");
  assert.deepEqual(ids.slice(30), EXPECTED.map(([id]) => id));
});

test("over the real content, every LLM category is an entry with nothing to show, and its page says Coming soon", async () => {
  const catalog = await loadCatalog(CONTENT, VARS);
  const ofLlm = catalog.filter((c) => c.labId === LAB_LLM_2025);
  assert.deepEqual(ofLlm.map((c) => c.id), EXPECTED.map(([id]) => id));
  for (const e of ofLlm) {
    assert.equal(e.live, false, e.id);
    assert.deepEqual(e.shown, [], e.id);
    assert.equal(e.label, categoryLabel(e.id));
  }
  const app = await listen(createPublicApp({ ...(await makeDeps()), catalog }));
  try {
    const r = await fetch(`${app.base}/c/LLM03-2025`);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.match(body, /<span class="badge">Coming soon<\/span>/);
    assert.match(body, /<p class="category-id">LLM03:2025<\/p>/);
    assert.match(body, /<title>LLM03:2025 Supply Chain · The Broken Lab<\/title>/);
    assert.match(body, /<a href="\/#lab-owasp-llm-top10-2025">OWASP Top 10 for LLM Applications lab<\/a>/);
    const home = await (await fetch(`${app.base}/`)).text();
    const section = /<section class="lab" id="lab-owasp-llm-top10-2025"[\s\S]*?<\/section>/.exec(home)?.[0] ?? "";
    assert.match(section, /<h2 class="lab-title" id="lab-owasp-llm-top10-2025-title">OWASP Top 10 for LLM Applications lab<\/h2>/);
    assert.equal(section.match(/<li class="cat /g)?.length, 10);
    assert.equal(section.match(/Coming soon/g)?.length, 10);
  } finally {
    await app.close();
  }
});
