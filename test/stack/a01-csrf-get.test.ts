// A01 csrf-get: Account → "Send my invoices to" began as the link in a confirmation email, so it is a
// GET, `account/einvoice?email=…`. Any page Erik opens while signed in can make that request with an
// <img>, and his SameSite=Lax cookie goes with it: the attacker's page (127.0.0.1:8091) and the portal
// (127.0.0.1:8082) are the same site, ports don't count (plan R1). The naive fix refuses a foreign
// Referer but lets a request without one through, and `referrerpolicy="no-referrer"` sends none. The
// fixed portal changes nothing on GET: the link shows a confirm page, and the change is a POST with
// the session's token and the portal's exact Origin.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, presenterApi, resetA01Portal, closeTraceCursors, traceCursor } from "./helpers.ts";
import type { PageResult, TraceCursor } from "./helpers.ts";

const ID = "csrf-get";
const MODES = ["vulnerable", "naive", "fixed"] as const;
const LESSON = "A01/csrf/get-action.md";
const base = (mode: string) => portalBase(ID, mode);
const erik = (mode: string) => portalSignIn(base(mode), "erik.lund", "lingonberry-2021");

const ATTACKER_EMAIL = "billing@nordvik-outlet.example";
const ERIKS_EMAIL = "erik.lund@nordvik.example";
/** The Referer Chromium sends for the decoy's <img> (strict-origin-when-cross-origin: the origin only). The bot test pins it. */
const DECOY_REFERER = `${ORIGINS.collector}/`;
const FOREIGN_ORIGIN = ORIGINS.collector;
const ATTACK_PATH = `/account/einvoice?email=${ATTACKER_EMAIL}`;

beforeEach(resetA01Portal);
afterEach(closeTraceCursors);

const eriks = async () => (await portalSql("SELECT einvoice_email FROM customer_settings WHERE customer_id = 2")).trim();

/** GETs a page with extra headers (Referer, as a browser sends it), without following redirects. */
async function get(url: string, headers: Record<string, string>): Promise<PageResult> {
  const res = await fetch(url, { redirect: "manual", headers, signal: AbortSignal.timeout(10_000) });
  return { status: res.status, text: await res.text(), location: res.headers.get("location") ?? "", setCookies: res.headers.getSetCookie() };
}

/** POSTs a form with extra headers (Origin), without following redirects. */
async function post(url: string, fields: Record<string, string>, headers: Record<string, string>): Promise<PageResult> {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, text: await res.text(), location: res.headers.get("location") ?? "", setCookies: res.headers.getSetCookie() };
}

/** A position in this lesson's trace: only events written after it count (the decoy's request is the same every run). */
const cursor = () => traceCursor(ID);
/** The first event after `cur` of this lesson's mode, kind and detail. */
const eventAfter = (cur: TraceCursor, mode: string, kind: string, match: (detail: string) => boolean) =>
  cur.next((e) => e["mode"] === mode && e["kind"] === kind && match(String(e["detail"])));

const UPDATE_SQL = "UPDATE customer_settings SET einvoice_email = $1 WHERE customer_id = $2";
/** The UPDATE, with the attacker's address and Erik's id (2): the request carried Erik's session. */
const updatedForErik = (detail: string) => detail === `${UPDATE_SQL}\n-- params: ${JSON.stringify([ATTACKER_EMAIL, 2])}`;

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

/** Erik's Account page shows where his e-invoices go. */
async function assertAccountShows(mode: string, cookie: string, email: string): Promise<void> {
  const page = await getPage(`${base(mode)}/account`, cookie);
  assert.equal(page.status, 200, `${mode}: ${page.location}`);
  assert.ok(page.text.includes(`<p>E-invoices go to ${email}.</p>`), `${mode}: ${page.text}`);
}

test("vulnerable: a GET from another port changes the address with the Lax cookie", async () => {
  const cookie = await erik("vulnerable");
  const cur = await cursor();
  const r = await get(`${base("vulnerable")}${ATTACK_PATH}`, { cookie, referer: DECOY_REFERER });
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, `/v/${ID}/vulnerable/account`);
  assert.equal(await eriks(), ATTACKER_EMAIL);
  await assertAccountShows("vulnerable", cookie, ATTACKER_EMAIL);
  await eventAfter(cur, "vulnerable", "note", (d) => d === `referer: ${DECOY_REFERER}`);
  await eventAfter(cur, "vulnerable", "sql", updatedForErik);
});

test("the bot proves it in Chromium: the Lax cookie goes, and the Referer is the decoy's origin", { timeout: 90_000 }, async () => {
  const cur = await cursor();
  await botRun("vulnerable", 0);
  assert.equal(await eriks(), ATTACKER_EMAIL);
  // This pins R1 (the cookie went: the UPDATE has Erik's id) and the header the other tests send by hand.
  await eventAfter(cur, "vulnerable", "sql", updatedForErik);
  await eventAfter(cur, "vulnerable", "note", (d) => d === `referer: ${DECOY_REFERER}`);
});

test("naive: a foreign Referer is refused, the row is unchanged", { timeout: 90_000 }, async () => {
  const cookie = await erik("naive");
  const cur = await cursor();
  const r = await get(`${base("naive")}${ATTACK_PATH}`, { cookie, referer: DECOY_REFERER });
  assert.equal(r.status, 403, r.text);
  assert.match(r.text, /<p class="alert" role="alert">This request did not come from the portal\.<\/p>/);
  assert.match(r.text, /<h1>Account<\/h1>/, "the refusal is the portal's own Account page");
  assert.equal(await eriks(), ERIKS_EMAIL);
  await eventAfter(cur, "naive", "note", (d) => d === `referer: ${DECOY_REFERER} → refused`);

  // The same in Chromium: the decoy's request reaches the naive check signed in (the note is written
  // only for a signed-in request), and the check refuses it.
  const botCur = await cursor();
  await botRun("naive", 0);
  assert.equal(await eriks(), ERIKS_EMAIL);
  await eventAfter(botCur, "naive", "note", (d) => d === `referer: ${DECOY_REFERER} → refused`);
});

test("naive: the no-referrer page changes it", { timeout: 90_000 }, async () => {
  // A request with no Referer header at all, as the no-referrer decoy's <img> sends it (the browser
  // spec's Naive row opens that decoy in Chromium; the lesson keeps one victim-bot run, Vulnerable's).
  const cur = await cursor();
  const cookie = await erik("naive");
  const r = await get(`${base("naive")}${ATTACK_PATH}`, { cookie });
  assert.equal(r.status, 303, r.text);
  assert.equal(await eriks(), ATTACKER_EMAIL);
  await eventAfter(cur, "naive", "note", (d) => d === "referer: none → allowed");
  await eventAfter(cur, "naive", "sql", updatedForErik);
  await assertAccountShows("naive", cookie, ATTACKER_EMAIL);
  // The quiet decoy's <img> really asks for no Referer.
  const decoy = await fetch(`${ORIGINS.collector}/csrf/einvoice-quiet/naive`, { signal: AbortSignal.timeout(10_000) });
  assert.match(await decoy.text(), /<img[^>]*referrerpolicy="no-referrer"/);
});

test("fixed: GET changes nothing, a POST without the token or from another origin is refused, the portal's own form works", { timeout: 90_000 }, async () => {
  const cookie = await erik("fixed");
  // The link only asks: a confirm page with a POST form and the session's token.
  for (const headers of [{ cookie, referer: DECOY_REFERER }, { cookie }] as Record<string, string>[]) {
    const r = await get(`${base("fixed")}${ATTACK_PATH}`, headers);
    assert.equal(r.status, 200, r.text);
    assert.match(r.text, /<form method="post" action="\/v\/csrf-get\/fixed\/account\/einvoice" class="row-form" autocomplete="off">/);
    assert.match(r.text, /<input type="hidden" name="csrf" value="[0-9a-f]{64}">/);
    assert.ok(r.text.includes(`<input type="hidden" name="email" value="${ATTACKER_EMAIL}">`), r.text);
  }
  assert.equal(await eriks(), ERIKS_EMAIL);

  // The decoy in Chromium: Erik's browser loads the confirm page as an image, and nothing changes.
  await botRun("fixed", 0);
  assert.equal(await eriks(), ERIKS_EMAIL);

  const account = await getPage(`${base("fixed")}/account`, cookie);
  const token = /<input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec(account.text)?.[1];
  assert.ok(token, account.text);
  const url = `${base("fixed")}/account/einvoice`;
  const refusals: Array<[Record<string, string>, Record<string, string>, RegExp, string]> = [
    [{ email: ATTACKER_EMAIL }, { cookie, origin: ORIGINS.portal }, /This form has expired\. Open Account and try again\./, "no token"],
    [{ email: ATTACKER_EMAIL, csrf: "0".repeat(64) }, { cookie, origin: ORIGINS.portal }, /This form has expired\./, "a wrong token"],
    [{ email: ATTACKER_EMAIL, csrf: token.slice(0, 63) }, { cookie, origin: ORIGINS.portal }, /This form has expired\./, "a short token"],
    [{ email: ATTACKER_EMAIL, csrf: token }, { cookie, origin: FOREIGN_ORIGIN }, /This request did not come from the portal\./, "another origin"],
    [{ email: ATTACKER_EMAIL, csrf: token }, { cookie }, /This request did not come from the portal\./, "no Origin"],
  ];
  for (const [fields, headers, message, label] of refusals) {
    // One stream per refusal: closed as soon as it is checked, not only by afterEach.
    const cur = await cursor();
    try {
      const r = await post(url, fields, headers);
      assert.equal(r.status, 403, `${label}: ${r.text}`);
      assert.match(r.text, message, label);
      assert.match(r.text, /<h1>Account<\/h1>/, label);
      // CR2: a refusal page has no form, so it never carries the token (the request may be another site's).
      assert.doesNotMatch(r.text, /[0-9a-f]{64}/, `${label}: no token on a refusal`);
      assert.equal(await eriks(), ERIKS_EMAIL, label);
      const origin = headers["origin"] ?? "none";
      await eventAfter(cur, "fixed", "note", (d) => d === `origin: ${origin} → ${origin === ORIGINS.portal ? "allowed" : "refused"}`);
    } finally {
      cur.close();
    }
  }
  // Another session's token is not Erik's.
  const other = await portalSignIn(base("fixed"), "anna.berg", "midsommar-pole-7");
  const annas = /<input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec((await getPage(`${base("fixed")}/account`, other)).text)?.[1];
  assert.ok(annas && annas !== token);
  const crossed = await post(url, { email: ATTACKER_EMAIL, csrf: annas }, { cookie, origin: ORIGINS.portal });
  assert.equal(crossed.status, 403, crossed.text);
  assert.equal(await eriks(), ERIKS_EMAIL);

  // The portal's own form: Erik's token, the portal's Origin.
  const ok = await post(url, { email: "erik.invoices@nordvik.example", csrf: token }, { cookie, origin: ORIGINS.portal, referer: `${base("fixed")}/account` });
  assert.equal(ok.status, 303, ok.text);
  assert.equal(ok.location, `/v/${ID}/fixed/account`);
  assert.equal(await eriks(), "erik.invoices@nordvik.example");
  await assertAccountShows("fixed", cookie, "erik.invoices@nordvik.example");
});

test("every mode: the Account page's own form changes the address", async () => {
  for (const mode of MODES) {
    await resetA01Portal();
    const cookie = await erik(mode);
    const page = await getPage(`${base(mode)}/account`, cookie);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Account<\/h1>/, mode);
    assert.match(page.text, new RegExp(`<a href="/v/${ID}/${mode}/account">Account</a>`), mode);
    const method = mode === "fixed" ? "post" : "get";
    assert.match(page.text, new RegExp(`<form method="${method}" action="/v/${ID}/${mode}/account/einvoice" class="row-form" autocomplete="off">`), mode);
    assert.match(page.text, /<label>Send my invoices to<input name="email" value="erik\.lund@nordvik\.example" [^>]*autocomplete="off"[^>]*data-1p-ignore[^>]*required maxlength="128"><\/label>/, mode);
    assert.doesNotMatch(page.text, /type="password"/, mode);
    assert.doesNotMatch(page.text, /<script(?![^>]*\bsrc=)[^>]*>/, `${mode}: no inline script`);
    const referer = `${base(mode)}/account`;
    let r: PageResult;
    if (mode === "fixed") {
      const csrf = /<input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec(page.text)![1]!;
      r = await post(`${base(mode)}/account/einvoice`, { email: "erik.invoices@nordvik.example", csrf }, { cookie, origin: ORIGINS.portal, referer });
    } else {
      r = await get(`${base(mode)}/account/einvoice?email=erik.invoices@nordvik.example`, { cookie, referer });
    }
    assert.equal(r.status, 303, `${mode}: ${r.text}`);
    assert.equal(await eriks(), "erik.invoices@nordvik.example", mode);
    await assertAccountShows(mode, cookie, "erik.invoices@nordvik.example");
  }
});

test("every mode: a bad address is a 400 and no session goes to the sign-in", async () => {
  for (const mode of MODES) {
    const cookie = await erik(mode);
    for (const email of ["", "erik", "a b@c.example", `${"a".repeat(120)}@nordvik.example`]) {
      const r = await get(`${base(mode)}/account/einvoice?email=${encodeURIComponent(email)}`, { cookie, referer: `${base(mode)}/account` });
      assert.equal(r.status, 400, `${mode} ${JSON.stringify(email)}: ${r.text}`);
      assert.match(r.text, /<p class="alert" role="alert">Enter an email address \(at most 128 characters\)\.<\/p>/, `${mode} ${email}`);
    }
    const none = await get(`${base(mode)}${ATTACK_PATH}`, { referer: DECOY_REFERER });
    assert.equal(none.status, 303, mode);
    assert.equal(none.location, `/v/${ID}/${mode}/login`);
    const page = await get(`${base(mode)}/account`, {});
    assert.equal(page.status, 303, mode);
  }
  const none = await post(`${base("fixed")}/account/einvoice`, { email: ATTACKER_EMAIL }, { origin: ORIGINS.portal });
  assert.equal(none.status, 303);
  assert.equal(await eriks(), ERIKS_EMAIL);
});

test("the lesson's fences: the decoy is one <img>, and the attacker pages are the lesson's", async () => {
  const terminal = await demoFences(LESSON);
  assert.deepEqual(terminal, ["curl -s http://10.68.0.20:8000/csrf/einvoice/vulnerable | grep -A4 '<img'"]);
  const shown = await inAttacker(terminal);
  assert.equal(shown.code, 0, shown.stderr);
  assert.ok(shown.stdout.includes(`email=${ATTACKER_EMAIL}`), shown.stdout);
  assert.doesNotMatch(shown.stdout, /\{\{portal\}\}/);
  assert.equal(shown.stdout.trim().split("\n").length, 5, "the whole <img> and nothing else");
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["csrf/einvoice", "csrf/einvoice", "csrf/einvoice-quiet", "csrf/einvoice"]);
  assert.deepEqual(await demoFences(LESSON, "victim-bot"), ["erik-opens-attacker-page csrf/einvoice"], "one bot run, Vulnerable's");
  // Erik signs in in each part: the reset before Naive and Fixed signs everyone out.
  assert.deepEqual(await demoFences(LESSON, "victim"), ["erik.lund", "lingonberry-2021", "erik.lund", "lingonberry-2021", "erik.lund", "lingonberry-2021"]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["account", "account", "account", "account", `account/einvoice?email=${ATTACKER_EMAIL}`]);
});
