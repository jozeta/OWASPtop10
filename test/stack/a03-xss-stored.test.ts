import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getQuery, inAttacker, readTrace, resetXssRows, shopSql } from "./helpers.ts";

const base = (mode: string) => `${ORIGINS.shop}/v/xss-stored/${mode}`;
const NOTICE = "Shop moved: nordvik-outlet.example";
const IMG = `<img src=x onerror="document.querySelector('.stock').textContent='${NOTICE}'">`;

beforeEach(resetXssRows);
afterEach(resetXssRows);

const post = (mode: string, fields: Record<string, string>, id = 2) =>
  fetch(`${base(mode)}/product/${id}/reviews`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const page = async (mode: string, id = 2) => {
  const r = await getQuery(`${base(mode)}/product/${id}`, {});
  return r;
};

test("every mode: the product page shows the product and its two latest reviews, and a post redirects back", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const r = await page(mode);
    assert.equal(r.status, 200);
    assert.match(r.text, /<h1>Wool blanket, fjord blue<\/h1>/, mode);
    assert.match(r.text, /<p class="stock">In stock/, mode);
    assert.match(r.text, /Sofia N\./, mode);
    assert.match(r.text, /Lars/, mode);
    const res = await post(mode, { nickname: "Mallory", review: "Lovely and warm.", stars: "5" });
    assert.equal(res.status, 303, mode);
    assert.equal(new URL(res.headers.get("location") ?? "", base(mode) + "/product/2/reviews").pathname, `/v/xss-stored/${mode}/product/2`, mode);
    await res.text();
    const after = await page(mode);
    assert.match(after.text, /Mallory/, mode);
    assert.doesNotMatch(after.text, /Sofia N\./, `${mode}: only two reviews are shown`);
    await resetXssRows();
  }
});

test("a review is validated: stars 1-5, 1-500 characters, a numeric product", async () => {
  for (const fields of [
    { nickname: "a", review: "ok", stars: "0" },
    { nickname: "a", review: "ok", stars: "6" },
    { nickname: "a", review: "ok", stars: "x" },
    { nickname: "a", review: "", stars: "3" },
    { nickname: "a", review: "x".repeat(501), stars: "3" },
    { nickname: "", review: "ok", stars: "3" },
  ]) {
    const res = await post("vulnerable", fields);
    assert.equal(res.status, 400, JSON.stringify(fields).slice(0, 60));
    await res.text();
  }
  assert.equal((await post("vulnerable", { nickname: "a", review: "x".repeat(500), stars: "3" })).status, 303);
  // The nickname column holds 255 characters: a longer one is a clean 400 in every mode, not a 500.
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const res = await post(mode, { nickname: "n".repeat(256), review: "ok", stars: "3" });
    assert.equal(res.status, 400, mode);
    assert.match(await res.text(), /Nicknames can have at most (255|24) characters\./, mode);
  }
  assert.equal((await post("naive", { nickname: "n".repeat(255), review: "ok", stars: "3" })).status, 303);
  const bad = await getQuery(`${base("vulnerable")}/product/abc`, {});
  assert.ok(bad.status === 404 || bad.status === 400, String(bad.status));
  const missing = await getQuery(`${base("vulnerable")}/product/9999`, {});
  assert.equal(missing.status, 404);
});

test("vulnerable: a stored review comes back raw to the next visitor", async () => {
  const res = await post("vulnerable", { nickname: "Mallory", review: IMG, stars: "5" });
  assert.equal(res.status, 303);
  await res.text();
  const r = await page("vulnerable");
  assert.ok(r.text.includes("<span><img src=x onerror="), "raw tag in the review");
  const event = await readTrace("xss-stored", (e) => e["kind"] === "note" && e["mode"] === "vulnerable" && String(e["detail"]).startsWith("review stored: Mallory: "));
  assert.ok(event, "trace note");
});

test("naive: the text is escaped, but a nickname is not, and its length isn't checked on the server", async () => {
  const res = await post("naive", { nickname: "Mallory", review: IMG, stars: "5" });
  assert.equal(res.status, 303);
  await res.text();
  const r = await page("naive");
  assert.ok(r.text.includes("<span>&lt;img"), "the body is escaped");
  assert.ok(!r.text.includes("<img src=x"), "no raw tag");
  await resetXssRows();

  const [fence, ...more] = await demoFences("A03/xss/stored.md");
  assert.ok(fence);
  assert.deepEqual(more, [], "one attacker-terminal step: the curl that the form's maxlength can't stop");
  assert.deepEqual(await demoFences("A03/xss/stored.md", "victim"), ["Mallory", IMG, "Mallory", IMG, "Mallory", IMG]);
  assert.deepEqual(await demoFences("A03/xss/stored.md", "victim-link"), ["product/2"], "the landing after the curl, in the Victim pane");
  assert.ok(IMG.length > 24, "the payload is longer than the form's limit");
  const out = await inAttacker([fence]);
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stdout, /^303 ->/);
  const after = await page("naive");
  assert.ok(after.text.includes("<b><img src=x onerror="), "the nickname comes back raw");
  // The same stored nickname is text in Fixed.
  const fixed = await page("fixed");
  assert.ok(fixed.text.includes("<b>&lt;img src=x onerror="), "Fixed shows the curl nickname escaped inside <b>");
  assert.ok(!fixed.text.includes("<b><img"), "no raw tag in Fixed");
});

test("fixed: both are escaped, a long nickname is refused, and a strict CSP is sent", async () => {
  const res = await post("fixed", { nickname: "Mallory", review: IMG, stars: "5" });
  assert.equal(res.status, 303);
  await res.text();
  const long = await post("fixed", { nickname: IMG, review: "Lovely and warm.", stars: "5" });
  assert.equal(long.status, 400);
  assert.match(await long.text(), /Nicknames can have at most 24 characters\./);
  const shortTag = await post("fixed", { nickname: "<b onclick=x>", review: "hello", stars: "4" });
  assert.equal(shortTag.status, 303);
  await shortTag.text();
  const r = await page("fixed");
  assert.ok(r.text.includes("&lt;img"), "the body is escaped");
  assert.ok(r.text.includes("&lt;b onclick=x&gt;"), "a short nickname is escaped too");
  assert.ok(!r.text.includes("<img src=x") && !r.text.includes("<b onclick"), "no raw markup");
  const res2 = await fetch(`${base("fixed")}/product/2`);
  assert.match(res2.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  await res2.text();
});

test("Fixed shows the Vulnerable mode's stored payload as text", async () => {
  const res = await post("vulnerable", { nickname: "Mallory", review: IMG, stars: "5" });
  await res.text();
  const r = await page("fixed");
  assert.ok(r.text.includes("&lt;img src=x onerror="), "escaped");
  assert.ok(!r.text.includes("<img src=x"), "not raw");
});

test("Reset's cleanup: stored reviews are ids from 1001 and removable", async () => {
  const res = await post("vulnerable", { nickname: "Mallory", review: "temp", stars: "5" });
  await res.text();
  assert.match(await shopSql("SELECT COUNT(*) FROM reviews WHERE id >= 1001"), /^1/);
  await resetXssRows();
  assert.match(await shopSql("SELECT COUNT(*) FROM reviews WHERE id >= 1001"), /^0/);
});
