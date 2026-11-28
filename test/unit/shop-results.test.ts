import { test } from "node:test";
import assert from "node:assert/strict";
import { RESULTS_PER_PAGE, resultsList, searchPage } from "../../targets/shop/src/views.ts";

// A UNION puts any database value into a result cell, so every cell is untrusted text.
const EVIL = `<script>alert(1)</script> "q" 'a' &amp; <img src=x onerror=alert(2)>`;

test("resultsList escapes every cell, including a UNION's text in the price column", () => {
  const out = resultsList([{ name: EVIL, description: EVIL, price_sek: EVIL }], 1, 1).toString();
  assert.doesNotMatch(out, /<script|<img/i);
  assert.equal(out.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/g)?.length, 3, "name, description and price");
  assert.match(out, /&quot;q&quot; &#39;a&#39; &amp;amp; &lt;img/);
});

test("resultsList escapes the next link and says 'Showing a–b of N'", () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ name: `n${i}`, description: "d", price_sek: i }));
  const out = resultsList(rows, 1, 8, `search?q=${encodeURIComponent("x'\"<")}&page=2`).toString();
  assert.match(out, /Showing 1–6 of 8/);
  assert.equal(out.match(/<tr>/g)?.length, RESULTS_PER_PAGE);
  assert.match(out, /<a href="search\?q=x&#39;%22%3C&amp;page=2">Next<\/a>/);
  assert.match(resultsList(rows.slice(6), 2, 8).toString(), /Showing 7–8 of 8/);
  assert.doesNotMatch(resultsList(rows.slice(6), 2, 8).toString(), /Next/);
});

test("searchPage escapes the search text in the field", () => {
  const out = searchPage({ base: "/v/x/vulnerable" }, `"><script>alert(1)</script>`, "").toString();
  assert.doesNotMatch(out, /<script>alert/);
  assert.match(out, /value="&quot;&gt;&lt;script&gt;/);
});
