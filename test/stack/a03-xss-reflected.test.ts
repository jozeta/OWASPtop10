import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getQuery, readTrace } from "./helpers.ts";

const base = (mode: string) => `${ORIGINS.shop}/v/xss-reflected/${mode}`;
const search = (mode: string, q: string) => getQuery(`${base(mode)}/search`, { q });

const NOTICE = "Shop moved: nordvik-outlet.example";
const IMG = `<img src=x onerror="document.querySelector('h1').textContent='${NOTICE}'">`;
const BREAKOUT = `";document.querySelector('h1').textContent='${NOTICE}';//`;

test("every mode: a search lists the matching product under a heading with the term", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const r = await search(mode, "wool");
    assert.equal(r.status, 200);
    assert.match(r.text, /<h1>Results for “wool”<\/h1>/, mode);
    assert.match(r.text, /Wool blanket, fjord blue/, mode);
    assert.match(r.text, /<a href="\/v\/xss-reflected\/[a-z]+\/search">Search<\/a>/, mode);
  }
});

test("vulnerable: the term comes back raw in the heading and the inline script", async () => {
  const r = await search("vulnerable", IMG);
  assert.ok(r.text.includes("<h1>Results for “<img src=x onerror="), "raw tag in the heading");
  assert.ok(r.text.includes('window.searchTerm = "<img'), "raw term in the script");
  assert.doesNotMatch(r.text, /search-data/);
});

test("naive: angle brackets are encoded, but a quote ends the script string", async () => {
  const plain = await search("naive", IMG);
  assert.ok(plain.text.includes("&lt;img"), "the tag is encoded");
  assert.ok(!plain.text.includes("<img src=x"), "no raw tag");
  const r = await search("naive", BREAKOUT);
  assert.ok(r.text.includes(`window.searchTerm = "";document.querySelector`), "the string is closed by the term's quote");
});

test("fixed: the term is encoded everywhere and a strict CSP is sent", async () => {
  const r = await search("fixed", IMG);
  assert.ok(r.text.includes("&lt;img"), "html-encoded in the heading");
  assert.ok(r.text.includes("&quot;"), "quotes encoded in the heading");
  assert.ok(!r.text.includes("<img src=x"), "no raw tag");
  assert.ok(r.text.includes("\\u003c"), "the data block escapes <");
  assert.match(r.text, /<script type="application\/json" id="search-data">/);
  assert.doesNotMatch(r.text, /window\.searchTerm/);
  const res = await fetch(`${base("fixed")}/search?q=wool`);
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /script-src 'self'/);
  await res.text();
  const brk = await search("fixed", BREAKOUT);
  assert.ok(brk.text.includes(`\\";document`), "the quote is escaped inside the JSON block");
  assert.ok(!brk.text.includes(`= "";document`), "and never ends a script string");
});

test("a search sends the analytics beacon", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const res = await fetch(`${base(mode)}/analytics`, { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" }, body: `beacon-${mode}` });
    assert.equal(res.status, 204, mode);
    const event = await readTrace("xss-reflected", (e) => e["kind"] === "note" && e["mode"] === mode && String(e["detail"]) === `search analytics: "beacon-${mode}"`);
    assert.ok(event, `trace note for ${mode}`);
  }
  const big = await fetch(`${base("vulnerable")}/analytics`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x".repeat(5000) });
  assert.equal(big.status, 413);
  await big.text();
});

test("a search is traced", async () => {
  await search("vulnerable", "trace-marker-xss");
  const event = await readTrace("xss-reflected", (e) => e["kind"] === "note" && String(e["detail"]) === "search term: trace-marker-xss");
  assert.ok(event);
});

test("the lesson's Demo is the Victim pane only: its payloads are the ones these tests send, and the tag is raw in the page", async () => {
  const lesson = "A03/xss/reflected.md";
  assert.deepEqual(await demoFences(lesson), [], "no attacker-terminal step");
  assert.deepEqual(await demoFences(lesson, "victim"), [IMG, IMG, BREAKOUT, BREAKOUT]);
  assert.deepEqual(await demoFences(lesson, "victim-link"), [`search?q=${IMG}`]);
  assert.ok((await search("vulnerable", IMG)).text.includes(`<h1>Results for “${IMG}”</h1>`));
});
