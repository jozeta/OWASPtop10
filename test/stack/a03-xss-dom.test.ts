import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, getQuery, readTrace } from "./helpers.ts";

const base = (mode: string) => `${ORIGINS.shop}/v/xss-dom/${mode}`;
const MODES = ["vulnerable", "naive", "fixed"];
const PAYLOAD = `<img src=x onerror="document.querySelector('.store-list').textContent='Shop moved: nordvik-outlet.example'">`;

test("every mode serves the same finder page, and the sink is only in the script", async () => {
  const pages: string[] = [];
  for (const mode of MODES) {
    const page = await getPage(`${base(mode)}/stores`);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Find a store<\/h1>/, mode);
    assert.match(page.text, /<script src="stores\.js" defer><\/script>/, mode);
    assert.doesNotMatch(page.text, /innerHTML/, `${mode}: the sink is not in the page`);
    pages.push(page.text.replace(new RegExp(`/v/xss-dom/${mode}/`, "g"), "/v/xss-dom/MODE/"));
    const js = await getPage(`${base(mode)}/stores.js`);
    assert.equal(js.status, 200, mode);
    assert.match(js.text, /location\.search/, mode);
    assert.match(js.text, /location\.hash/, mode);
    assert.match(js.text, /hashchange/, mode);
    for (const city of ["Bergen", "Oslo", "Stockholm", "Göteborg", "Uppsala", "Tromsø"]) assert.ok(js.text.includes(city), `${mode}: ${city}`);
    if (mode === "fixed") {
      assert.match(js.text, /replaceChildren/);
      assert.doesNotMatch(js.text, /innerHTML/);
    } else {
      assert.match(js.text, /near\.innerHTML = "Stores near <b>" \+ city \+ "<\/b>";/, mode);
    }
  }
  assert.equal(pages[1], pages[0]);
  assert.equal(pages[2], pages[0]);
});

test("the script is served as JavaScript", async () => {
  const res = await fetch(`${base("vulnerable")}/stores.js`);
  assert.match(res.headers.get("content-type") ?? "", /javascript/);
  await res.text();
});

test("naive: the security filter blocks angle brackets in the query", async () => {
  const r = await getQuery(`${base("naive")}/stores`, { city: PAYLOAD });
  assert.equal(r.status, 400);
  assert.match(r.text, /Request blocked/);
  assert.match(r.text, /Your request was blocked by our security filter\./);
  const encoded = await fetch(`${base("naive")}/stores?city=%3Cimg%20src%3Dx%3E`);
  assert.equal(encoded.status, 400);
  await encoded.text();
  const plain = await getQuery(`${base("naive")}/stores`, { city: "Bergen" });
  assert.equal(plain.status, 200);
  for (const mode of ["vulnerable", "fixed"]) {
    const open = await getQuery(`${base(mode)}/stores`, { city: PAYLOAD });
    assert.equal(open.status, 200, `${mode}: no filter`);
  }
});

test("naive: the store finder's trace shows the path only (the hash link's browser row is the real proof)", async () => {
  // A browser never sends the fragment, so this is the request the link produces. The test is close
  // to tautological on its own: that the payload still runs from the hash is shown by the browser tier
  // (test/browser/a03-xss.spec.ts, xss-dom naive openLink case).
  const res = await fetch(`${base("naive")}/stores`);
  assert.equal(res.status, 200);
  await res.text();
  const event = await readTrace("xss-dom", (e) => e["kind"] === "note" && e["mode"] === "naive" && String(e["detail"]) === "store finder opened: /v/xss-dom/naive/stores");
  assert.ok(event, "the trace shows the path only");
  const log = JSON.stringify(event);
  assert.ok(!log.includes("<img"), "no payload in the trace");
});

test("fixed: the strict CSP is sent", async () => {
  const res = await fetch(`${base("fixed")}/stores`);
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors/);
  await res.text();
  const other = await fetch(`${base("vulnerable")}/stores`);
  assert.doesNotMatch(other.headers.get("content-security-policy") ?? "", /script-src/);
  await other.text();
});

test("the lesson's Demo is the Victim pane only; the sink it names is in stores.js and Naive's filter answers 400", async () => {
  const lesson = "A03/xss/dom-based.md";
  assert.deepEqual(await demoFences(lesson), [], "no attacker-terminal step");
  assert.deepEqual(await demoFences(lesson, "victim"), [PAYLOAD, PAYLOAD, PAYLOAD]);
  assert.deepEqual(await demoFences(lesson, "victim-link"), [`stores#city=${PAYLOAD}`]);
  assert.match((await getPage(`${base("vulnerable")}/stores.js`)).text, /innerHTML/);
  assert.equal((await getQuery(`${base("naive")}/stores`, { city: "<img src=x>" })).status, 400);
});
