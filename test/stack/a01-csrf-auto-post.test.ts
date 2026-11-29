// A01 csrf-auto-post: Account → "Refunds go to" is a POST form, so the developer thought no link could
// change it. The attacker's page submits a hidden form into a hidden frame the moment Erik opens it,
// with his SameSite=Lax cookie (127.0.0.1:8091 is the same site as the portal, plan R1). The portal's
// frame-ancestors keeps its answer from rendering in that frame, but the request has been handled. The
// naive fix makes the endpoint "JSON only": its parser reads any body as text and JSON.parses it, and
// an enctype="text/plain" form can spell JSON. The fixed portal needs application/json (which another
// origin can only send after a CORS preflight the portal never grants), its exact Origin and the
// session's token in an X-CSRF-Token header.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, presenterApi, resetA01Portal, closeTraceCursors, traceCursor } from "./helpers.ts";
import type { PageResult, TraceCursor } from "./helpers.ts";

const ID = "csrf-auto-post";
const MODES = ["vulnerable", "naive", "fixed"] as const;
const LESSON = "A01/csrf/auto-submit.md";
const base = (mode: string) => portalBase(ID, mode);
const erik = (mode: string) => portalSignIn(base(mode), "erik.lund", "lingonberry-2021");

const ATTACKER_IBAN = "SE00 9999 8888 7777 6666 5555";
const ERIKS_IBAN = "SE00 1111 2222 3333 4444 5555";
/** The body Chromium sends for the refund-json decoy's text/plain form, whitespace trimmed. */
const SPELLED_JSON = `{"iban":"${ATTACKER_IBAN}","pad":"="}`;
/** The bot's victim-bot fences: [0] the urlencoded decoy, [1] the text/plain one. */
const URLENCODED_PAGE = 0;
const TEXT_PLAIN_PAGE = 1;

beforeEach(resetA01Portal);
afterEach(closeTraceCursors);

const eriks = async () => (await portalSql("SELECT refund_iban FROM customer_settings WHERE customer_id = 2")).trim();

/** POSTs a raw body with the given headers, without following redirects. */
async function post(url: string, body: string, headers: Record<string, string>): Promise<PageResult & { csp: string }> {
  const res = await fetch(url, { method: "POST", redirect: "manual", headers, body, signal: AbortSignal.timeout(10_000) });
  return {
    status: res.status,
    text: await res.text(),
    location: res.headers.get("location") ?? "",
    setCookies: res.headers.getSetCookie(),
    csp: res.headers.get("content-security-policy") ?? "",
  };
}
const FORM = "application/x-www-form-urlencoded";
const formBody = (iban: string) => new URLSearchParams({ iban }).toString();
const jsonBody = (iban: string) => JSON.stringify({ iban });

/** A position in this lesson's trace: only events written after it count (see a01-csrf-get.test.ts). */
const cursor = () => traceCursor(ID);
/** The first event after `cur` of this lesson's mode, kind and detail. */
const eventAfter = (cur: TraceCursor, mode: string, kind: string, match: (detail: string) => boolean) =>
  cur.next((e) => e["mode"] === mode && e["kind"] === kind && match(String(e["detail"])));

const UPDATE_SQL = "UPDATE customer_settings SET refund_iban = $1 WHERE customer_id = $2";
/** The UPDATE, with the attacker's IBAN and Erik's id (2): the request carried Erik's session. */
const updatedForErik = (detail: string) => detail === `${UPDATE_SQL}\n-- params: ${JSON.stringify([ATTACKER_IBAN, 2])}`;

/** Has the victim bot (Erik, signed in to the portal) open the lesson's n-th victim-bot fence's attacker page. */
async function botRun(mode: string, index: number): Promise<{ log: string[] }> {
  const r = await presenterApi("/api/victim/run", { variant: ID, mode, step: 2, index });
  assert.equal(r.status, 200, r.text);
  const result = JSON.parse(r.text) as { ok: boolean; log: string[] };
  assert.equal(result.ok, true, r.text);
  assert.ok(result.log.includes(`signed in → /v/${ID}/${mode}/invoices`), r.text);
  assert.ok(result.log.includes("opened the attacker's page → 200"), r.text);
  assert.ok(result.log.includes("account → 200"), r.text);
  return result;
}

/** Erik's Account page shows where his refunds go. */
async function assertAccountShows(mode: string, cookie: string, iban: string): Promise<string> {
  const page = await getPage(`${base(mode)}/account`, cookie);
  assert.equal(page.status, 200, `${mode}: ${page.location}`);
  assert.ok(page.text.includes(`<p>Refunds go to ${iban}.</p>`), `${mode}: ${page.text}`);
  return page.text;
}

test("vulnerable: the auto-submitted form changes Erik's refund account", { timeout: 90_000 }, async () => {
  const cur = await cursor();
  await botRun("vulnerable", URLENCODED_PAGE);
  assert.equal(await eriks(), ATTACKER_IBAN);
  await eventAfter(cur, "vulnerable", "sql", updatedForErik);

  // By hand: the same urlencoded POST, with Erik's cookie and the decoy's Origin, is a 303 to Account.
  await resetA01Portal();
  const cookie = await erik("vulnerable");
  const r = await post(`${base("vulnerable")}/account/refund`, formBody(ATTACKER_IBAN), { cookie, origin: ORIGINS.collector, "content-type": FORM });
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, `/v/${ID}/vulnerable/account`);
  await assertAccountShows("vulnerable", cookie, ATTACKER_IBAN);
});

test("naive: a urlencoded form is refused as not JSON", { timeout: 90_000 }, async () => {
  const cur = await cursor();
  await botRun("naive", URLENCODED_PAGE);
  assert.equal(await eriks(), ERIKS_IBAN);
  await eventAfter(cur, "naive", "note", (d) => d === `body: not text (${FORM}) → Send JSON.`);

  const cookie = await erik("naive");
  const r = await post(`${base("naive")}/account/refund`, formBody(ATTACKER_IBAN), { cookie, origin: ORIGINS.collector, "content-type": FORM });
  assert.equal(r.status, 400, r.text);
  assert.match(r.text, /<p class="alert" role="alert">Send JSON\.<\/p>/);
  assert.match(r.text, /<h1>Account<\/h1>/, "a form gets the portal's own Account page");
  assert.equal(await eriks(), ERIKS_IBAN);
});

test("naive: a text/plain form spells JSON and passes", { timeout: 90_000 }, async () => {
  const cur = await cursor();
  await botRun("naive", TEXT_PLAIN_PAGE);
  assert.equal(await eriks(), ATTACKER_IBAN);
  // This pins Chromium's text/plain encoding: name, "=", value (and a line break, trimmed).
  await eventAfter(cur, "naive", "note", (d) => d === `body: ${SPELLED_JSON}`);
  await eventAfter(cur, "naive", "sql", updatedForErik);

  // By hand: the same body with a form's content type, and a broken JSON body is the same 400.
  await resetA01Portal();
  const cookie = await erik("naive");
  const url = `${base("naive")}/account/refund`;
  const broken = await post(url, "iban=SE00", { cookie, origin: ORIGINS.collector, "content-type": "text/plain" });
  assert.equal(broken.status, 400, broken.text);
  assert.match(broken.text, /Send JSON\./);
  const r = await post(url, `${SPELLED_JSON}\r\n`, { cookie, origin: ORIGINS.collector, "content-type": "text/plain" });
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, `/v/${ID}/naive/account`);
  await assertAccountShows("naive", cookie, ATTACKER_IBAN);
});

test("fixed: the wrong type is 415, a missing token or a foreign origin is 403, the portal's own script works", { timeout: 120_000 }, async () => {
  for (const index of [URLENCODED_PAGE, TEXT_PLAIN_PAGE]) {
    await botRun("fixed", index);
    assert.equal(await eriks(), ERIKS_IBAN, `decoy ${index}`);
  }

  const cookie = await erik("fixed");
  const account = await assertAccountShows("fixed", cookie, ERIKS_IBAN);
  const token = /<main data-csrf="([0-9a-f]{64})">/.exec(account)?.[1];
  assert.ok(token, account);
  assert.match(account, new RegExp(`<script src="/v/${ID}/fixed/refund\\.js" defer></script>`));
  const url = `${base("fixed")}/account/refund`;
  const own = { cookie, origin: ORIGINS.portal, "content-type": "application/json", accept: "application/json" };
  const refusals: Array<[string, Record<string, string>, number, RegExp, string]> = [
    [formBody(ATTACKER_IBAN), { ...own, "content-type": FORM, "x-csrf-token": token }, 415, /Send JSON\./, "a form"],
    [SPELLED_JSON, { ...own, "content-type": "text/plain", "x-csrf-token": token }, 415, /Send JSON\./, "text/plain"],
    [jsonBody(ATTACKER_IBAN), own, 403, /This form has expired\. Open Account and try again\./, "no token"],
    [jsonBody(ATTACKER_IBAN), { ...own, "x-csrf-token": "0".repeat(64) }, 403, /This form has expired\./, "a wrong token"],
    [jsonBody(ATTACKER_IBAN), { ...own, "x-csrf-token": token.slice(0, 63) }, 403, /This form has expired\./, "a short token"],
    [jsonBody(ATTACKER_IBAN), { ...own, origin: ORIGINS.collector, "x-csrf-token": token }, 403, /This request came from another site\./, "another origin"],
    [jsonBody(ATTACKER_IBAN), { cookie, "content-type": "application/json", "x-csrf-token": token }, 403, /This request came from another site\./, "no Origin"],
  ];
  for (const [body, headers, status, message, label] of refusals) {
    const cur = await cursor();
    try {
      const r = await post(url, body, headers);
      assert.equal(r.status, status, `${label}: ${r.text}`);
      assert.match(r.text, message, label);
      // A refused form gets the Account page back, but never the session's token.
      assert.doesNotMatch(r.text, /data-csrf=|[0-9a-f]{64}/, `${label}: no token in the refusal`);
      assert.equal(await eriks(), ERIKS_IBAN, label);
      if (status === 415) await eventAfter(cur, "fixed", "note", (d) => d === `content-type: ${headers["content-type"]} → 415`);
    } finally {
      cur.close();
    }
  }
  // Another session's token is not Erik's.
  const anna = await portalSignIn(base("fixed"), "anna.berg", "midsommar-pole-7");
  const annas = /<main data-csrf="([0-9a-f]{64})">/.exec((await getPage(`${base("fixed")}/account`, anna)).text)?.[1];
  assert.ok(annas && annas !== token);
  const crossed = await post(url, jsonBody(ATTACKER_IBAN), { ...own, "x-csrf-token": annas });
  assert.equal(crossed.status, 403, crossed.text);
  assert.equal(await eriks(), ERIKS_IBAN);

  // What refund.js sends: JSON, the token, from the portal's origin.
  const ok = await post(url, jsonBody("SE00 1111 2222 3333 4444 0000"), { ...own, "x-csrf-token": token });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(JSON.parse(ok.text), { ok: true });
  await assertAccountShows("fixed", cookie, "SE00 1111 2222 3333 4444 0000");
});

test("the hidden frame never shows the portal's answer, but the row changed", { timeout: 90_000 }, async () => {
  const cur = await cursor();
  const { log } = await botRun("vulnerable", URLENCODED_PAGE);
  assert.ok(!log.some((l) => /fail|error/i.test(l)), log.join("\n"));
  assert.equal(await eriks(), ATTACKER_IBAN);
  // Erik's browser posted the form and followed the 303 to Account in the hidden frame…
  await eventAfter(cur, "vulnerable", "browser", (d) => d === `erik.lund's browser: POST ${base("vulnerable")}/account/refund → 303`);
  // …but every portal answer may be framed by the presenter only, so the frame showed nothing.
  const cookie = await erik("vulnerable");
  const r = await post(`${base("vulnerable")}/account/refund`, formBody(ATTACKER_IBAN), { cookie, "content-type": FORM });
  assert.equal(r.csp, `frame-ancestors ${ORIGINS.presenter}`);
  const page = await fetch(`${base("vulnerable")}/account`, { headers: { cookie } });
  assert.equal(page.headers.get("content-security-policy"), `frame-ancestors ${ORIGINS.presenter}`);
});

test("every mode: the Account page's own refund form; a bad IBAN is a 400; no session goes to the sign-in", async () => {
  for (const mode of MODES) {
    await resetA01Portal();
    const cookie = await erik(mode);
    const page = await assertAccountShows(mode, cookie, ERIKS_IBAN);
    assert.match(page, new RegExp(`<form method="post" action="/v/${ID}/${mode}/account/refund" class="row-form" autocomplete="off"[^>]*>`), mode);
    assert.match(page, /<label>Refund to<input name="iban" value="SE00 1111 2222 3333 4444 5555" [^>]*autocomplete="off"[^>]*data-1p-ignore[^>]*required maxlength="34"><\/label>/, mode);
    assert.doesNotMatch(page, /type="password"/, mode);
    assert.doesNotMatch(page, /<script(?![^>]*\bsrc=)[^>]*>/, `${mode}: no inline script`);
    if (mode === "vulnerable") assert.doesNotMatch(page, /refund\.js/);
    else assert.match(page, new RegExp(`<script src="/v/${ID}/${mode}/refund\\.js" defer></script>`), mode);
    assert.equal(/data-csrf=/.test(page), mode === "fixed", `${mode}: only fixed carries the token`);

    const url = `${base(mode)}/account/refund`;
    const own: Record<string, string> = mode === "vulnerable"
      ? { cookie, origin: ORIGINS.portal, "content-type": FORM }
      : { cookie, origin: ORIGINS.portal, "content-type": "application/json", accept: "application/json" };
    if (mode === "fixed") own["x-csrf-token"] = /data-csrf="([0-9a-f]{64})"/.exec(page)![1]!;
    const body = (iban: string) => (mode === "vulnerable" ? formBody(iban) : jsonBody(iban));
    for (const iban of ["", "SE00", "DE00 1111 2222 3333 4444 5555", `SE00 1111 2222 3333 4444 5555 6666`]) {
      const bad = await post(url, body(iban), own);
      assert.equal(bad.status, 400, `${mode} ${iban}: ${bad.text}`);
      assert.match(bad.text, /Enter a Swedish IBAN: SE and 22 digits\./, `${mode} ${iban}`);
    }
    const r = await post(url, body("SE00 1111 2222 3333 4444 0000"), own);
    if (mode === "vulnerable") {
      assert.equal(r.status, 303, r.text);
      assert.equal(r.location, `/v/${ID}/${mode}/account`);
    } else {
      assert.equal(r.status, 200, `${mode}: ${r.text}`);
      assert.deepEqual(JSON.parse(r.text), { ok: true });
    }
    await assertAccountShows(mode, cookie, "SE00 1111 2222 3333 4444 0000");

    // No session: a form goes to the sign-in page, a JSON request gets a 401 it can read.
    const noForm = await post(url, formBody(ATTACKER_IBAN), { origin: ORIGINS.portal, "content-type": FORM });
    assert.equal(noForm.status, 303, `${mode} form: ${noForm.text}`);
    assert.equal(noForm.location, `/v/${ID}/${mode}/login`, mode);
    const noJson = await post(url, jsonBody(ATTACKER_IBAN), { origin: ORIGINS.portal, "content-type": "application/json", accept: "application/json" });
    assert.equal(noJson.status, 401, `${mode} JSON: ${noJson.text}`);
    assert.deepEqual(JSON.parse(noJson.text), { error: "Sign in first." }, mode);
    const script = await fetch(`${base(mode)}/refund.js`);
    assert.equal(script.status, mode === "vulnerable" ? 404 : 200, mode);
  }
  assert.equal(await eriks(), "SE00 1111 2222 3333 4444 0000");
});

test("the lesson's fences: the decoys are the lesson's, and each mode has its own", async () => {
  const terminal = await demoFences(LESSON);
  assert.deepEqual(terminal, ["curl -s http://10.68.0.20:8000/csrf/refund/vulnerable | grep -A6 '<form'", "curl -s http://10.68.0.20:8000/csrf/refund-json/naive | grep -A7 '<form'"]);
  const plain = await inAttacker([terminal[0]!]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.ok(plain.stdout.includes(`name="iban" value="${ATTACKER_IBAN}"`), plain.stdout);
  assert.doesNotMatch(plain.stdout, /\{\{portal\}\}/);
  assert.match(plain.stdout.trim(), /<\/form>$/, "the whole form");
  const shown = await inAttacker([terminal[1]!]);
  assert.equal(shown.code, 0, shown.stderr);
  assert.ok(shown.stdout.includes('enctype="text/plain"'), shown.stdout);
  assert.ok(shown.stdout.includes(`name='{"iban":"${ATTACKER_IBAN}","pad":"' value='"}'`), shown.stdout);
  assert.doesNotMatch(shown.stdout, /\{\{portal\}\}/);
  assert.match(shown.stdout.trim(), /<\/form>$/, "the whole form");
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["csrf/refund", "csrf/refund", "csrf/refund-json", "csrf/refund", "csrf/refund-json"]);
  assert.deepEqual(await demoFences(LESSON, "victim-bot"), ["erik-opens-attacker-page csrf/refund", "erik-opens-attacker-page csrf/refund-json"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["erik.lund", "lingonberry-2021"]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["account", "account", "account", "account"]);
});
