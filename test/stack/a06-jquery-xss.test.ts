// A06 jquery-xss: the shop's product page draws its reviews with the shared reviews.js on the jQuery each mode
// serves (Vulnerable 1.8.3, Naive 3.4.1, Fixed 3.7.1). The server's part is the same in every mode: it checks every
// review with parse5 against an allowlist and stores it unchanged. What jQuery then does with the link and the
// reviews is the browser's, so a06-components.spec.ts checks the landings; this file checks what the server does.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ORIGINS, a06Base, closeTraceCursors, cookiePair, demoFence, demoFences, getPage, inAttacker, postForm, resetA06Shop, shopSql, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";
import { JQUERY_CVES, JQUERY_LINK, JQUERY_PAYLOADS, JQUERY_PRICE, JQUERY_REFUSED, JQUERY_VERSIONS } from "./a06-payloads.ts";

const ID = "jquery-xss";
const LESSON = "A06/client-libraries/jquery-html.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a06Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" } as const; // secret-scan:allow
const SUMS = readFileSync(new URL("../../targets/shop/vendor/SHA256SUMS", import.meta.url), "utf8");

beforeEach(resetA06Shop);
afterEach(closeTraceCursors);

type Review = { id: number; author: string; body: string };
async function reviews(mode: Mode, cookie?: string): Promise<Review[]> {
  const r = await getPage(`${base(mode)}api/reviews?product=wool-blanket`, cookie);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  return JSON.parse(r.text) as Review[];
}
async function anna(mode: Mode): Promise<string> {
  const r = await postForm(`${base(mode)}login`, ANNA);
  assert.equal(r.status, 303, r.text.slice(0, 200));
  // The sign-in returns to the product page, where the review form is.
  assert.equal(r.location, "products/wool-blanket");
  assert.match(r.setCookies[0] ?? "", new RegExp(`Path=/v/${ID}/${mode}/`));
  return cookiePair(r);
}
const post = (mode: Mode, cookie: string, body: string) => postForm(`${base(mode)}products/wool-blanket/reviews`, { body }, cookie);
const productPage = (mode: Mode, cookie?: string) => getPage(`${base(mode)}products/wool-blanket`, cookie);
const signedIn = (r: PageResult) => /<input name="body"/.test(r.text);

test("the lesson's fences are the brief's: vulncheck and the link per part, Anna's sign-in and the two reviews", async () => {
  const signIn = [ANNA.customer, ANNA.secret];
  const { tag, kinugawa } = JQUERY_PAYLOADS;
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), ["vulnerable", "naive"].map((m) => `/opt/tools/vulncheck.py http://10.68.0.11:3000/v/jquery-xss/${m}/products/wool-blanket`));
  assert.deepEqual(await demoFences(LESSON, "victim-link"), [JQUERY_LINK, JQUERY_LINK, JQUERY_LINK]);
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, tag, kinugawa, ...signIn, kinugawa]);
});

test("vulncheck names each mode's jQuery from its script and lists the snapshot's CVEs for it", async () => {
  for (const mode of MODES) {
    const fence = (await demoFence(LESSON, "attacker-terminal", "/vulnerable/")).replace("/vulnerable/", `/${mode}/`);
    const r = await inAttacker([fence], 10_000);
    assert.equal(r.code, 0, r.stderr);
    const v = JQUERY_VERSIONS[mode];
    assert.match(r.stdout, new RegExp(`^jquery ${v.replace(/\./g, "\\.")} {2}\\(script /static/vendor/jquery-${v.replace(/\./g, "\\.")}\\.min\\.js\\)$`, "m"), r.stdout);
    const found = [...r.stdout.matchAll(/^ {2}(CVE-\d+-\d+) /gm)].map((m) => m[1]);
    assert.deepEqual(found, [...JQUERY_CVES[mode]], `${mode}: ${r.stdout}`);
    if (mode === "fixed") assert.match(r.stdout, /^ {2}no known advisories$/m);
    assert.doesNotMatch(r.stdout, /^lodash|^bash|^imagemagick/m, "only jQuery is on the page");
  }
});

test("each mode's page loads its pinned jQuery with SRI, and the served file has the pinned sha256", async () => {
  for (const mode of MODES) {
    const v = JQUERY_VERSIONS[mode];
    const file = `jquery-${v}.min.js`;
    const page = await productPage(mode);
    assert.equal(page.status, 200);
    const integrity = new RegExp(`# sri: (\\S+)\\n[0-9a-f]{64} {2}${file.replace(/\./g, "\\.")}`).exec(SUMS)?.[1];
    assert.ok(integrity, file);
    assert.ok(page.text.includes(`<script src="/static/vendor/${file}" integrity="${integrity}" crossorigin="anonymous" defer></script>`), `${mode}: ${page.text}`);
    assert.ok(page.text.includes('<script src="/static/a06/reviews.js" defer></script>'), mode);
    assert.ok(page.text.includes(`<p class="price">${JQUERY_PRICE}</p>`), mode);
    assert.ok(page.text.includes(JQUERY_PRICE));
    const res = await fetch(`${ORIGINS.shop}/static/vendor/${file}`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, file);
    assert.match(res.headers.get("content-type") ?? "", /javascript/);
    const bytes = Buffer.from(await res.arrayBuffer());
    const sha = createHash("sha256").update(bytes).digest("hex");
    assert.ok(SUMS.includes(`${sha}  ${file}\n`), `${file} served with sha256 ${sha}`);
    // The page's integrity value is the served file's own sha384, so the browser runs it.
    assert.equal(`sha384-${createHash("sha384").update(bytes).digest("base64")}`, integrity, `${file}: SRI`);
  }
  // Only the three pinned files are there.
  assert.equal((await fetch(`${ORIGINS.shop}/static/vendor/jquery-3.5.0.min.js`, { signal: AbortSignal.timeout(10_000) })).status, 404);
});

test("every mode: the seeded reviews come from api/reviews as stored, the deep link answers the same page", async () => {
  for (const mode of MODES) {
    const rows = await reviews(mode);
    assert.equal(rows.length, 2, mode);
    assert.ok(rows.some((r) => r.body === JQUERY_PAYLOADS.seeded), `${mode}: ${JSON.stringify(rows)}`);
    // The link is the browser's business: the server answers the ordinary product page, the id nowhere in it.
    const link = await getPage(new URL(JQUERY_LINK, base(mode)).href);
    assert.equal(link.status, 200);
    assert.doesNotMatch(link.text, /onerror/);
    assert.match(link.text, /<ul class="reviews" data-src="\/v\/jquery-xss\/[a-z]+\/api\/reviews\?product=wool-blanket"><\/ul>/);
  }
});

test("every mode: signed out, the product page offers a sign-in; Anna's sign-in returns to it with the review form", async () => {
  for (const mode of MODES) {
    const out = await productPage(mode);
    assert.ok(!signedIn(out), mode);
    assert.match(out.text, new RegExp(`<form method="post" action="/v/${ID}/${mode}/login"`));
    assert.match(out.text, /<input name="customer"/);
    assert.match(out.text, /<input name="secret" type="text" class="masked"/);
    const cookie = await anna(mode);
    assert.ok(signedIn(await productPage(mode, cookie)), mode);
  }
});

test("every mode: the plain onerror review is refused by the validator, and the trace says so", async () => {
  for (const mode of MODES) {
    const cookie = await anna(mode);
    const trace = await traceCursor(ID, "shop", mode);
    const r = await post(mode, cookie, JQUERY_PAYLOADS.tag);
    assert.equal(r.status, 400, `${mode}: ${r.text.slice(0, 300)}`);
    assert.ok(r.text.includes(`<p class="alert" role="alert">${JQUERY_REFUSED}</p>`), mode);
    assert.ok(signedIn(r), `${mode}: the form is still there`);
    await trace.next((e) => e["mode"] === mode && e["detail"] === "reviews: refused a review by anna.berg");
    assert.equal((await reviews(mode)).length, 2, `${mode}: nothing stored`);
  }
});

test("every mode: Kinugawa's review passes the validator and is stored byte for byte, newest first", async () => {
  for (const mode of MODES) {
    const cookie = await anna(mode);
    const trace = await traceCursor(ID, "shop", mode);
    const r = await post(mode, cookie, JQUERY_PAYLOADS.kinugawa);
    assert.equal(r.status, 303, `${mode}: ${r.text.slice(0, 300)}`);
    assert.equal(r.location, `/v/${ID}/${mode}/products/wool-blanket`);
    const rows = await reviews(mode);
    assert.equal(rows.length, 3, mode);
    assert.deepEqual({ author: rows[0]!.author, body: rows[0]!.body }, { author: "anna.berg", body: JQUERY_PAYLOADS.kinugawa });
    await trace.next((e) => e["mode"] === mode && e["detail"] === `reviews: stored review ${rows[0]!.id} by anna.berg`);
    const stored = (await shopSql(`SELECT HEX(body) FROM nordvik_a06.a06_reviews WHERE id = ${Number(rows[0]!.id)} AND scope = 'jquery-xss/${mode}' AND seed = false`)).trim();
    assert.equal(stored, Buffer.from(JQUERY_PAYLOADS.kinugawa, "utf8").toString("hex").toUpperCase(), mode);
  }
});

test("a review without a sign-in is not stored, and an empty one is refused", async () => {
  const anon = await post("naive", "", JQUERY_PAYLOADS.seeded);
  assert.equal(anon.status, 303);
  assert.equal((await reviews("naive")).length, 2);
  const cookie = await anna("naive");
  const empty = await post("naive", cookie, "   ");
  assert.equal(empty.status, 400);
  assert.match(empty.text, /Please write a review\./);
  assert.equal((await reviews("naive")).length, 2);
});

test("a scope keeps at most 50 posted reviews: the oldest go, the newest, the seed and the other modes stay", async () => {
  const count = async (scope: string, seed: boolean) => Number((await shopSql(`SELECT COUNT(*) FROM nordvik_a06.a06_reviews WHERE scope = '${scope}' AND seed = ${seed}`)).trim());
  const cookie = await anna("fixed");
  assert.equal((await post("vulnerable", await anna("vulnerable"), "Other mode.")).status, 303);
  for (let i = 1; i <= 55; i++) assert.equal((await post("fixed", cookie, `Review number ${i}.`)).status, 303, `review ${i}`);
  assert.equal(await count("jquery-xss/fixed", false), 50);
  assert.equal(await count("jquery-xss/fixed", true), 2, "the seed rows stay");
  assert.equal(await count("jquery-xss/vulnerable", false), 1, "another mode's review stays");
  assert.equal(await count("jquery-xss/naive", true), 2);
  const oldest = (await shopSql("SELECT body FROM nordvik_a06.a06_reviews WHERE scope = 'jquery-xss/fixed' AND seed = false ORDER BY id LIMIT 1")).trim();
  assert.equal(oldest, "Review number 6.");
  assert.equal((await reviews("fixed"))[0]!.body, "Review number 55.", "the newest is shown first");
});

test("reviews and sign-ins stay in their mode (R17)", async () => {
  const cookie = await anna("naive");
  assert.equal((await post("naive", cookie, JQUERY_PAYLOADS.kinugawa)).status, 303);
  assert.equal((await reviews("naive")).length, 3);
  assert.equal((await reviews("vulnerable")).length, 2, "Naive's review is not on Vulnerable");
  assert.equal((await reviews("fixed")).length, 2, "nor on Fixed");
  // Naive's session cookie means nothing to the other modes: their pages stay signed out, and a post is not stored.
  for (const mode of ["vulnerable", "fixed"] as const) {
    assert.ok(!signedIn(await productPage(mode, cookie)), mode);
    assert.equal((await post(mode, cookie, JQUERY_PAYLOADS.seeded)).status, 303);
    assert.equal((await reviews(mode)).length, 2, mode);
  }
  // A reset removes the review again and keeps the seed.
  await resetA06Shop();
  assert.equal((await reviews("naive")).length, 2);
});
