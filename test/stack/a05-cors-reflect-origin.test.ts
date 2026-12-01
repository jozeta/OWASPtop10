// A05 cors-reflect-origin: the portal's account API (`api/account`, read by the Overview's account widget) answers
// cross-origin requests by its mode's CORS policy. Vulnerable echoes any Origin with credentials, on the preflight and
// on the answer; Naive checks the origin on the preflight only, so a simple request (no X-Requested-With, no
// preflight) still gets the echo; Fixed allows exactly the partner dashboard's origin on every answer. The attacker's
// refund-check pages (`csrf/cors-account`, `cors-account-simple`) are the collector's; the browser side is in the A05
// browser rows. These tests speak to the portal through the gateway with explicit Origin headers.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a05Base, closeTraceCursors, demoFences, portalBase, portalSignIn, resetA05Portal, traceCursor } from "./helpers.ts";

const ID = "cors-reflect-origin";
const LESSON = "A05/cors/reflected-origin.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a05Base(ID, mode);
const ATTACKER = ORIGINS.collector;
const PARTNER = "https://partners.nordvik.example";
const ERIK = { customer: "erik.lund", name: "Erik Lund", email: "erik.lund@nordvik.example", city: "Uppsala", refundAccount: "SE00 1111 2222 3333 4444 5555", openInvoices: 1 };

beforeEach(resetA05Portal);
afterEach(closeTraceCursors);

const erik = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "erik.lund", "lingonberry-2021"); // secret-scan:allow

/** A browser's preflight for the widget's request: GET with X-Requested-With. */
const preflight = (mode: Mode, origin: string, path = "api/account") =>
  fetch(`${base(mode)}${path}`, { method: "OPTIONS", redirect: "manual", headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-requested-with" }, signal: AbortSignal.timeout(10_000) });
/** A credentialed GET, as a page's `fetch(…, { credentials: "include" })` sends it. */
const get = (mode: Mode, cookie: string, origin?: string, path = "api/account") =>
  fetch(`${base(mode)}${path}`, { redirect: "manual", headers: { cookie, ...(origin ? { origin } : {}) }, signal: AbortSignal.timeout(10_000) });
const cors = (r: Response) => ({ origin: r.headers.get("access-control-allow-origin"), credentials: r.headers.get("access-control-allow-credentials") });
const NONE = { origin: null, credentials: null };

test("the lesson's fences are the brief's: Erik's sign-in in each part, the refund pages and the callbacks", async () => {
  const signIn = ["erik.lund", "lingonberry-2021"]; // secret-scan:allow
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, ...signIn, ...signIn]);
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["csrf/cors-account", "loot/oob", "csrf/cors-account", "csrf/cors-account-simple", "loot/oob", "csrf/cors-account", "csrf/cors-account-simple"]);
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), []);
});

test("vulnerable: OPTIONS and GET echo http://127.0.0.1:8091 with credentials", async () => {
  const cookie = await erik("vulnerable");
  const pre = await preflight("vulnerable", ATTACKER);
  assert.equal(pre.status, 204);
  assert.deepEqual(cors(pre), { origin: ATTACKER, credentials: "true" });
  assert.equal(pre.headers.get("access-control-allow-headers"), "X-Requested-With");
  assert.equal(pre.headers.get("access-control-allow-methods"), "GET");
  assert.equal(pre.headers.get("access-control-max-age"), "0");
  assert.equal(pre.headers.get("vary"), "Origin");
  const r = await get("vulnerable", cookie, ATTACKER);
  assert.equal(r.status, 200);
  assert.deepEqual(cors(r), { origin: ATTACKER, credentials: "true" });
  assert.equal(r.headers.get("vary"), "Origin");
  assert.deepEqual(await r.json(), ERIK);
});

test("naive: OPTIONS from 8091 has no ACAO, GET echoes it", async () => {
  const cookie = await erik("naive");
  const pre = await preflight("naive", ATTACKER);
  assert.equal(pre.status, 204);
  assert.deepEqual(cors(pre), NONE);
  assert.equal(pre.headers.get("access-control-allow-headers"), null);
  assert.equal(pre.headers.get("vary"), "Origin");
  const r = await get("naive", cookie, ATTACKER);
  assert.equal(r.status, 200);
  assert.deepEqual(cors(r), { origin: ATTACKER, credentials: "true" });
  assert.deepEqual(await r.json(), ERIK);
  // The partner's preflight is allowed, as before the fix.
  assert.deepEqual(cors(await preflight("naive", PARTNER)), { origin: PARTNER, credentials: "true" });
});

test("fixed: neither echoes 8091; the partner origin gets ACAO and Vary: Origin on OPTIONS and GET", async () => {
  const cookie = await erik("fixed");
  const pre = await preflight("fixed", ATTACKER);
  assert.deepEqual(cors(pre), NONE);
  assert.equal(pre.headers.get("vary"), "Origin");
  const r = await get("fixed", cookie, ATTACKER);
  assert.equal(r.status, 200, "the API still answers; the browser keeps the answer from the page");
  assert.deepEqual(cors(r), NONE);
  assert.equal(r.headers.get("vary"), "Origin");
  // The legitimate use: the partner dashboard's origin, on the preflight and on the answer.
  const ppre = await preflight("fixed", PARTNER);
  assert.equal(ppre.status, 204);
  assert.deepEqual(cors(ppre), { origin: PARTNER, credentials: "true" });
  assert.equal(ppre.headers.get("access-control-allow-headers"), "X-Requested-With");
  assert.equal(ppre.headers.get("vary"), "Origin");
  const pr = await get("fixed", cookie, PARTNER);
  assert.deepEqual(cors(pr), { origin: PARTNER, credentials: "true" });
  assert.equal(pr.headers.get("vary"), "Origin");
  assert.deepEqual(await pr.json(), ERIK);
});

test("fixed: null, look-alike origins, a trailing slash, upper case and 404 paths are never echoed", async () => {
  const cookie = await erik("fixed");
  const origins = ["null", "http://127.0.0.1:8082.evil.example", `${PARTNER}/`, PARTNER.toUpperCase(), "http://partners.nordvik.example", `${PARTNER}.evil.example`, ORIGINS.portal, ATTACKER];
  for (const origin of origins) {
    for (const path of ["api/account", "api/nothing", "nothing", "overview"]) {
      assert.deepEqual(cors(await preflight("fixed", origin, path)), NONE, `OPTIONS ${path} from ${origin}`);
      const r = await get("fixed", cookie, origin, path);
      assert.deepEqual(cors(r), NONE, `GET ${path} from ${origin}`);
    }
  }
  // Signed out (401) and the 404s under the API carry Vary: Origin too.
  const out = await fetch(`${base("fixed")}api/account`, { headers: { origin: PARTNER } });
  assert.equal(out.status, 401);
  assert.deepEqual(await out.json(), { error: "Sign in first." });
  assert.equal(out.headers.get("vary"), "Origin");
  assert.deepEqual(cors(out), { origin: PARTNER, credentials: "true" });
  const missing = await get("fixed", cookie, PARTNER, "api/nothing");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("vary"), "Origin");
});

test("every mode: Erik's own Overview reads his account, and the API needs a session", async () => {
  for (const mode of MODES) {
    const cookie = await erik(mode);
    const own = await get(mode, cookie);
    assert.equal(own.status, 200, mode);
    assert.deepEqual(await own.json(), ERIK, mode);
    assert.deepEqual(cors(own), NONE, `${mode}: a same-origin call has no CORS headers`);
    const overview = await fetch(`${base(mode)}overview`, { headers: { cookie } });
    const html = await overview.text();
    assert.equal(overview.status, 200, mode);
    assert.match(html, /<h1>Welcome back, erik\.lund<\/h1>/);
    assert.match(html, /<script src="\/static\/a05\/account-widget\.js" defer><\/script>/);
    const out = await fetch(`${base(mode)}api/account`);
    assert.equal(out.status, 401, mode);
    assert.deepEqual(await out.json(), { error: "Sign in first." }, mode);
    const widget = await fetch(`${ORIGINS.portal}/static/a05/account-widget.js`);
    assert.equal(widget.status, 200);
    assert.match(widget.headers.get("content-type") ?? "", /javascript/);
  }
});

test("the trace names the origin and what the policy decided", async () => {
  const vul = await erik("vulnerable");
  const cur = await traceCursor(ID, "portal", "vulnerable");
  await preflight("vulnerable", ATTACKER);
  await get("vulnerable", vul, ATTACKER);
  // A cursor's next() finds the first match after the cursor, so each line is matched by what it is about.
  const notes = (mode: Mode, about: string, origin = ATTACKER) => (e: Record<string, unknown>) => e["mode"] === mode && e["kind"] === "note" && String(e["detail"]).startsWith(`cors: ${about} from ${origin} `);
  assert.equal((await cur.next(notes("vulnerable", "preflight")))["detail"], `cors: preflight from ${ATTACKER} → allowed`);
  assert.equal((await cur.next(notes("vulnerable", "GET api/account")))["detail"], `cors: GET api/account from ${ATTACKER} → allowed with credentials`);

  const naive = await erik("naive");
  const ncur = await traceCursor(ID, "portal", "naive");
  await preflight("naive", ATTACKER);
  await get("naive", naive, ATTACKER);
  assert.equal((await ncur.next(notes("naive", "preflight")))["detail"], `cors: preflight from ${ATTACKER} → refused (not on the list)`);
  assert.equal((await ncur.next(notes("naive", "GET api/account")))["detail"], `cors: GET api/account from ${ATTACKER} → allowed with credentials`);

  const fixed = await erik("fixed");
  const fcur = await traceCursor(ID, "portal", "fixed");
  await preflight("fixed", ATTACKER);
  await get("fixed", fixed, ATTACKER);
  await get("fixed", fixed, PARTNER);
  assert.equal((await fcur.next(notes("fixed", "preflight")))["detail"], `cors: preflight from ${ATTACKER} → refused (not on the list)`);
  assert.equal((await fcur.next(notes("fixed", "GET api/account")))["detail"], `cors: GET api/account from ${ATTACKER} → refused (not on the list)`);
  assert.equal((await fcur.next(notes("fixed", "GET api/account", PARTNER)))["detail"], `cors: GET api/account from ${PARTNER} → allowed with credentials`);
});
