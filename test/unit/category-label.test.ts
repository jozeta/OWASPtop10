// How categories and a lesson's place are shown to people: the label (A01:2025, API1:2023), never the raw id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_ID, categoryCode, categoryLabel, placeLabel } from "../../presenter/shared/category-label.ts";
import { ALL_CATEGORIES } from "../../presenter/src/catalog/labs.ts";

test("categoryLabel: a dated id reads A01:2025 or API1:2023, a bare one as it is", () => {
  assert.equal(categoryLabel("A01-2025"), "A01:2025");
  assert.equal(categoryLabel("API1-2023"), "API1:2023");
  assert.equal(categoryLabel("A10"), "A10");
});

test("categoryLabel and CATEGORY_ID: the LLM lab's ids are LLM<two digits>-<year>, read LLM01:2025", () => {
  assert.equal(categoryLabel("LLM01-2025"), "LLM01:2025");
  assert.equal(categoryLabel("LLM10-2025"), "LLM10:2025");
  assert.equal(categoryCode("LLM07-2025", "2025"), "LLM07:2025");
  for (const ok of ["LLM01-2025", "LLM10-2025"]) assert.ok(CATEGORY_ID.test(ok), ok);
  for (const bad of ["LLM1-2025", "LLM001-2025", "LLM01", "llm01-2025", "LLM01-25"]) assert.ok(!CATEGORY_ID.test(bad), bad);
  assert.equal(categoryLabel("LLM1-2025"), "LLM1-2025");
});

test("categoryCode: a dated id keeps its own year, a bare one takes the lab's", () => {
  assert.equal(categoryCode("API10-2023", "2023"), "API10:2023");
  assert.equal(categoryCode("A10", "2021"), "A10:2021");
});

test("CATEGORY_ID accepts the labs' category ids and refuses anything else", () => {
  for (const ok of ["A01", "A01-2025", "API10-2023", "API1-2023"]) assert.ok(CATEGORY_ID.test(ok), ok);
  for (const bad of ["API0x", "a01", "API1-23", "A1", "", "A01-2025 ", "API100-2023", "x<y"]) assert.ok(!CATEGORY_ID.test(bad), bad);
});

test("placeLabel: the home's label and name, then each other place's label", () => {
  assert.equal(
    placeLabel({ category: "A10", categoryName: "Server-Side Request Forgery", places: ["A01-2025"] }),
    "A10 Server-Side Request Forgery · A01:2025",
  );
  assert.equal(
    placeLabel({ category: "A10", categoryName: "Server-Side Request Forgery", places: ["A01-2025", "API7-2023"] }),
    "A10 Server-Side Request Forgery · A01:2025 · API7:2023",
  );
  assert.equal(
    placeLabel({ category: "A05", categoryName: "Security Misconfiguration", places: ["A10-2025"] }),
    "A05 Security Misconfiguration · A10:2025",
  );
  assert.equal(
    placeLabel({ category: "A10-2025", categoryName: "Mishandling of Exceptional Conditions", places: ["API5-2023"] }),
    "A10:2025 Mishandling of Exceptional Conditions · API5:2023",
  );
});

test("placeLabel: the home itself among the places adds nothing", () => {
  assert.equal(
    placeLabel({ category: "A10-2025", categoryName: "Mishandling of Exceptional Conditions", places: ["A10-2025"] }),
    "A10:2025 Mishandling of Exceptional Conditions",
  );
});

test("placeLabel: without places, only the home", () => {
  assert.equal(placeLabel({ category: "A03", categoryName: "Injection" }), "A03 Injection");
  assert.equal(placeLabel({ category: "A03", categoryName: "Injection", places: [] }), "A03 Injection");
});

test("every lab's category ids match CATEGORY_ID, so the lesson index never drops a place", () => {
  assert.ok(ALL_CATEGORIES.length >= 40);
  for (const c of ALL_CATEGORIES) assert.ok(CATEGORY_ID.test(c.id), c.id);
});
