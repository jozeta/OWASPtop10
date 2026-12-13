// How categories and a lesson's place are shown to people: the label (A01:2025), never the raw id (A01-2025).
import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryLabel, placeLabel } from "../../presenter/shared/category-label.ts";

test("categoryLabel: a dated id reads A01:2025, a bare one as it is", () => {
  assert.equal(categoryLabel("A01-2025"), "A01:2025");
  assert.equal(categoryLabel("A10"), "A10");
});

test("placeLabel: the home's label and name, then the 2025 label when it differs", () => {
  assert.equal(
    placeLabel({ category: "A10", categoryName: "Server-Side Request Forgery", category2025: "A01-2025" }),
    "A10 Server-Side Request Forgery · A01:2025",
  );
  assert.equal(
    placeLabel({ category: "A05", categoryName: "Security Misconfiguration", category2025: "A10-2025" }),
    "A05 Security Misconfiguration · A10:2025",
  );
});

test("placeLabel: a lesson whose home is a 2025 category has no suffix", () => {
  assert.equal(
    placeLabel({ category: "A10-2025", categoryName: "Mishandling of Exceptional Conditions", category2025: "A10-2025" }),
    "A10:2025 Mishandling of Exceptional Conditions",
  );
});

test("placeLabel: without a 2025 listing, only the home", () => {
  assert.equal(placeLabel({ category: "A03", categoryName: "Injection" }), "A03 Injection");
  assert.equal(placeLabel({ category: "A03", categoryName: "Injection", category2025: "" }), "A03 Injection");
});
