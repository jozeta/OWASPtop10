import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getQuery, inAttacker, readTrace } from "./helpers.ts";

const variant = "xss-filter-bypass";
const base = (mode: string) => `${ORIGINS.shop}/v/${variant}/${mode}`;
const MOVED = "document.querySelector('.gift-to').textContent='Our shop has moved: nordvik-outlet.example'";
const BOLD = "<b>Grattis</b> på födelsedagen!";
const SCRIPT = "<script>document.title='x'</script>Hej";
const IMG = `<img src=x onerror="${MOVED}">`;
const SVG = `<svg/onload="${MOVED}">`;
const REFUSED = "Your message contains HTML we don&#39;t allow.";
const card = (mode: string, note: string, extra: Record<string, string> = {}) => getQuery(`${base(mode)}/giftcard`, { to: "Anna", amount: "500", note, ...extra });

test("the lesson's fences are the payloads the tests use", async () => {
  assert.deepEqual(await demoFences("A03/xss/filter-bypass.md", "victim"), ["Anna", SCRIPT, "Anna", IMG, "Anna", SVG]);
  assert.equal(
    (await demoFences("A03/xss/filter-bypass.md"))[0],
    `curl -s -G http://shop:3000/v/xss-filter-bypass/naive/giftcard -d to=Anna -d amount=500 --data-urlencode "note=<svg/onload=\\"${MOVED}\\">" | grep -o '<svg[^>]*>'`,
  );
});

test("every mode serves the designer: a form, then the card with the recipient before the note", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const empty = await getQuery(`${base(mode)}/giftcard`, {});
    assert.equal(empty.status, 200, mode);
    assert.match(empty.text, /<form method="get" action="\/v\/xss-filter-bypass\/\w+\/giftcard"/, mode);
    for (const name of ["to", "note", "amount"]) assert.match(empty.text, new RegExp(`name="${name}"`), `${mode}: ${name}`);
    assert.doesNotMatch(empty.text, /class="gift-card"/, mode);
    const r = await card(mode, "Happy birthday!");
    assert.match(r.text, /<p class="gift-to">For Anna<\/p><p class="gift-note">Happy birthday!<\/p><p class="gift-amount">500 SEK<\/p>/, mode);
  }
});

test("the recipient is escaped in every mode, and the amount is one of 250, 500, 1000", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const r = await getQuery(`${base(mode)}/giftcard`, { to: "<i>Anna</i>", note: "Hi", amount: "99999" });
    assert.match(r.text, /<p class="gift-to">For &lt;i&gt;Anna&lt;\/i&gt;<\/p>/, mode);
    assert.match(r.text, /<p class="gift-amount">500 SEK<\/p>/, mode);
    assert.match((await card(mode, "Hi", { amount: "1000" })).text, /1\s000 SEK/, mode);
  }
});

test("a note is at most 300 characters", async () => {
  const r = await card("fixed", "x".repeat(301));
  assert.match(r.text, /at most 300 characters/);
  assert.doesNotMatch(r.text, /class="gift-card"/);
  assert.match((await card("fixed", "x".repeat(300))).text, /class="gift-card"/);
});

test("any mode: <b> and <i> formatting works", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const r = await card(mode, BOLD);
    assert.ok(r.text.includes(`<p class="gift-note">${BOLD}</p>`), mode);
  }
});

test("vulnerable: script tags are stripped, but an event handler passes", async () => {
  const s = await card("vulnerable", SCRIPT);
  assert.ok(s.text.includes(`<p class="gift-note">document.title='x'Hej</p>`), s.text);
  assert.doesNotMatch(s.text, /<script>document/);
  const r = await card("vulnerable", IMG);
  assert.ok(r.text.includes(`<p class="gift-note">${IMG}</p>`), r.text);
  const event = await readTrace(variant, (e) => e["kind"] === "note" && e["mode"] === "vulnerable" && String(e["detail"]) === `gift note: ${IMG} → ${IMG}`);
  assert.ok(event);
  // Mixed case and a closing tag with spaces are stripped too: the filter is a real one.
  const mixed = await card("vulnerable", "<ScRiPt >1</ScRiPt >Hej");
  assert.ok(mixed.text.includes(`<p class="gift-note">1Hej</p>`), mixed.text);
});

test("naive: a whitespace-led on-attribute is refused, but a slash-separated one passes", async () => {
  const r = await card("naive", IMG);
  assert.ok(r.text.includes(REFUSED), r.text);
  assert.doesNotMatch(r.text, /class="gift-card"/);
  assert.doesNotMatch(r.text, /<img/);
  const tab = await card("naive", `<img\tsrc=x\tonerror="${MOVED}">`);
  assert.ok(tab.text.includes(REFUSED), "a tab is whitespace too");
  const plain = await card("naive", BOLD);
  assert.ok(plain.text.includes(`<b>Grattis</b>`));
  const refused = await readTrace(variant, (e) => e["kind"] === "note" && e["mode"] === "naive" && String(e["detail"]) === `gift note: ${IMG} → refused`);
  assert.ok(refused);
});

test("naive: the svg comes back raw", async () => {
  const r = await card("naive", SVG);
  assert.ok(r.text.includes(`<p class="gift-note">${SVG}</p>`), r.text);
  assert.doesNotMatch(r.text, /HTML we don/);
});

test("fixed: everything is encoded except b and i, and a strict CSP is sent", async () => {
  for (const note of [IMG, SVG, SCRIPT]) {
    const r = await card("fixed", note);
    assert.doesNotMatch(r.text, /<(img|svg|script>doc)/, note);
    assert.match(r.text, /&lt;/, note);
  }
  const svg = await card("fixed", SVG);
  assert.ok(svg.text.includes("&lt;svg/onload=&quot;document.querySelector(&#39;.gift-to&#39;)"), svg.text);
  const bold = await card("fixed", BOLD);
  assert.ok(bold.text.includes(`<p class="gift-note"><b>Grattis</b> på födelsedagen!</p>`), bold.text);
  const nested = await card("fixed", "<b onclick=x>hi</b><i>ok</i></I>");
  assert.ok(nested.text.includes("&lt;b onclick=x&gt;hi</b><i>ok</i>&lt;/I&gt;"), nested.text);
  const res = await fetch(`${base("fixed")}/giftcard?note=%3Cb%3Ex%3C%2Fb%3E`);
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self'/);
  await res.text();
});

test("the lesson's terminal command prints the raw svg tag", { timeout: 60_000 }, async () => {
  const out = await inAttacker(await demoFences("A03/xss/filter-bypass.md"));
  assert.equal(out.code, 0, out.stderr);
  assert.equal(out.stdout.trim(), SVG);
});
