import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { VARS } from "../helpers/presenter.ts";

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));

test("loadCatalog sorts a category's lessons by order, not by file path", async () => {
  const a03 = (await loadCatalog(fx("content/ordered"), VARS)).find((c) => c.id === "A03")!;
  assert.deepEqual(a03.variants.map((v) => v.meta.id), ["two", "one"]);
  assert.deepEqual(a03.variants.map((v) => v.meta.order), [1, 2]);
});

test("a lesson without order sorts after the ordered ones", async () => {
  const a03 = (await loadCatalog(fx("content/ordered-mixed"), VARS)).find((c) => c.id === "A03")!;
  assert.deepEqual(a03.variants.map((v) => v.meta.id), ["ordered", "plain-a", "plain-b"]);
});
