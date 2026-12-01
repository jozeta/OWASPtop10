// A05 clickjacking: Anna asked, through the portal, to see Erik's invoices, and the request waits on his Sharing
// requests page and on his Overview, each with an Accept button. The portal's mode decides the framing header
// (`frame-ancestors`): Vulnerable sends none, so the attacker's prize game (`csrf/prize`, the collector's) frames the
// requests page invisibly under its "Claim your prize" button, and the victim bot's real click accepts; Naive sends it
// on the Account pages only, so the same game is refused, and the Overview's card (`csrf/prize-overview`) still
// accepts; Fixed sends it on every answer, so both games show Chromium's error page and nothing changes (R24: the bot
// reports the frame's URL, so a click that missed can't pass for a refusal). The form's CSRF token is real in every
// mode: the click happens on the portal's own page, so it goes along.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a05Base, closeTraceCursors, compose, demoFences, portalBase, portalSignIn, portalSql, resetA05Portal, traceCursor } from "./helpers.ts";

const ID = "clickjacking";
const LESSON = "A05/clickjacking/hidden-frame.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a05Base(ID, mode);
const PRESENTER = new URL(ORIGINS.presenter).origin;
const FRAME_ANCESTORS = `frame-ancestors ${PRESENTER}`;
const REFUSED_FRAME = "frame: chrome-error://chromewebdata/";
const TOKEN = /<form id="request-accept" method="post" action="\/v\/clickjacking\/(?:vulnerable|naive|fixed)\/account\/sharing\/requests\/(\d+)\/accept" autocomplete="off">\s*<input type="hidden" name="csrf" value="([0-9a-f]{64})">/;
const ANNA_SEES = /Shared with you: Erik Lund, 3 invoices/;
const SHARED = /<p>Anna Berg can see your invoices\.<\/p>/;
const NOT_SHARED = /<p>Nobody else can see your invoices\.<\/p>/;

beforeEach(resetA05Portal);
afterEach(closeTraceCursors);

const erik = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "erik.lund", "lingonberry-2021"); // secret-scan:allow
const anna = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "anna.berg", "midsommar-pole-7"); // secret-scan:allow

const get = (url: string, cookie?: string) => fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(10_000) });
const post = (url: string, fields: Record<string, string>, cookie: string) =>
  fetch(url, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString(), signal: AbortSignal.timeout(10_000) });
const csp = (r: Response) => r.headers.get("content-security-policy");

/** The request's status in a mode's scope, and how many delegates the mode has. */
const requestStatus = async (mode: Mode) => (await portalSql(`SELECT status FROM a05_share_requests WHERE scope = 'clickjacking/${mode}' ORDER BY id`)).trim();
const delegates = async (mode: Mode) => Number((await portalSql(`SELECT count(*) FROM a05_delegates WHERE scope = 'clickjacking/${mode}'`)).trim());

/** The pending request's id and Erik's session token, as his requests page carries them. */
async function acceptForm(mode: Mode, cookie: string): Promise<{ id: string; csrf: string }> {
  const page = await get(`${base(mode)}account/sharing/requests`, cookie);
  const text = await page.text();
  assert.equal(page.status, 200, text);
  const m = TOKEN.exec(text);
  assert.ok(m, `${mode}: the requests page has the Accept form: ${text}`);
  return { id: m[1]!, csrf: m[2]! };
}

/** Has the victim bot play a prize page, POSTed from the presenter's nordvik address (the only one it accepts). */
async function play(mode: Mode, path: "csrf/prize" | "csrf/prize-overview"): Promise<string[]> {
  const body = JSON.stringify({ action: "erik-plays-attacker-game", path, variant: ID, mode });
  const r = await compose(
    "exec", "-T", "presenter", "node", "-e",
    `fetch("http://10.68.0.14:7002/run",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(body)},signal:AbortSignal.timeout(40000)}).then(async r=>{console.log("STATUS "+r.status);console.log(await r.text())},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`,
  );
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout.split("\n").slice(1).join("\n")) as { ok: boolean; log: string[] };
  assert.equal(result.ok, true, r.stdout);
  assert.deepEqual(result.log.slice(0, 3), [`signed in → /v/${ID}/${mode}/overview`, `opened ${path} → 200`, "clicked the prize button"], r.stdout);
  assert.equal(result.log.length, 4, r.stdout);
  return result.log;
}

/** Erik's Sharing page and Anna's Shared with you, as they are now. */
async function assertShared(mode: Mode, shared: boolean): Promise<void> {
  const sharing = await get(`${base(mode)}account/sharing`, await erik(mode));
  const text = await sharing.text();
  assert.equal(sharing.status, 200, mode);
  assert.match(text, shared ? SHARED : NOT_SHARED, `${mode}: ${text}`);
  const theirs = await get(`${base(mode)}shared`, await anna(mode));
  const annaText = await theirs.text();
  assert.equal(theirs.status, 200, mode);
  if (shared) assert.match(annaText, ANNA_SEES, mode);
  else {
    assert.doesNotMatch(annaText, ANNA_SEES, mode);
    assert.match(annaText, /Nobody shares their invoices with you yet\./, mode);
  }
}

test("the lesson's fences are the brief's: the sign-ins, the build views, the bot's games and Erik's Sharing page", async () => {
  const signIn = ["erik.lund", "lingonberry-2021"]; // secret-scan:allow
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, ...signIn, ...signIn]);
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["csrf/prize-reveal", "csrf/prize-reveal", "csrf/prize-overview-reveal", "csrf/prize-reveal", "csrf/prize-overview-reveal"]);
  assert.deepEqual(await demoFences(LESSON, "victim-bot"), ["erik-plays-attacker-game csrf/prize", "erik-plays-attacker-game csrf/prize-overview"]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["account/sharing", "account/sharing"]);
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), []);
});

test("the seed: one pending request from Anna to Erik in each mode, and no delegates", async () => {
  const rows = (await portalSql("SELECT scope, owner_id, requester_id, status FROM a05_share_requests ORDER BY id")).trim().split("\n").map((l) => l.trim());
  assert.deepEqual(rows, ["clickjacking/vulnerable|2|3|pending", "clickjacking/naive|2|3|pending", "clickjacking/fixed|2|3|pending"]);
  assert.equal((await portalSql("SELECT count(*) FROM a05_delegates")).trim(), "0");
});

test("vulnerable: no frame-ancestors on any route", async () => {
  const cookie = await erik("vulnerable");
  for (const path of ["overview", "account/sharing/requests", "account/sharing", "shared", "login", "account/nothing", "nothing"]) {
    const r = await get(`${base("vulnerable")}${path}`, cookie);
    assert.equal(csp(r), null, `${path} (${r.status})`);
  }
  const out = await get(`${base("vulnerable")}overview`);
  assert.equal(out.status, 303);
  assert.equal(csp(out), null, "a redirect");
});

test("naive: frame-ancestors on /account/* only, none on /overview", async () => {
  const cookie = await erik("naive");
  for (const path of ["account/sharing/requests", "account/sharing", "account/nothing"]) {
    const r = await get(`${base("naive")}${path}`, cookie);
    assert.equal(csp(r), FRAME_ANCESTORS, `${path} (${r.status})`);
  }
  for (const path of ["overview", "shared", "login", "nothing"]) {
    const r = await get(`${base("naive")}${path}`, cookie);
    assert.equal(csp(r), null, `${path} (${r.status})`);
  }
  // The Overview's card has the same Accept button.
  const overview = await (await get(`${base("naive")}overview`, cookie)).text();
  assert.match(overview, /Anna Berg asks to see your invoices\.[\s\S]*<form id="overview-accept" method="post" action="\/v\/clickjacking\/naive\/overview\/requests\/\d+\/accept"/);
});

test("fixed: frame-ancestors on 200, 303, 404 and 500 answers", async () => {
  const cookie = await erik("fixed");
  const seen = new Set<number>();
  const expect = (r: Response, what: string) => {
    seen.add(r.status);
    assert.equal(csp(r), FRAME_ANCESTORS, `${what} (${r.status})`);
  };
  for (const path of ["overview", "account/sharing/requests", "account/sharing", "shared", "login", "", "invoices"]) expect(await get(`${base("fixed")}${path}`, cookie), path);
  for (const path of ["nothing", "account/nothing", "account/sharing/requests/1/accept"]) expect(await get(`${base("fixed")}${path}`, cookie), path);
  expect(await get(`${base("fixed")}overview`), "overview signed out");
  expect(await post(`${base("fixed")}login`, { customer: "erik.lund", secret: "lingonberry-2021" }, ""), "the sign-in"); // secret-scan:allow
  const { csrf } = await acceptForm("fixed", cookie);
  // An id no request can have (past Postgres's integer) is the portal's 404, never a database error.
  for (const id of ["9999999999", "2147483648", "1".repeat(40)]) {
    const tooBig = await post(`${base("fixed")}account/sharing/requests/${id}/accept`, { csrf }, cookie);
    assert.equal(tooBig.status, 404, id);
    expect(tooBig, `id ${id}`);
  }
  // A path Express cannot decode (not UTF-8; the gateway passes it) reaches the mode's error handler: the error page.
  const broken = await post(`${base("fixed")}account/sharing/requests/%E0%A4/accept`, { csrf }, cookie);
  assert.equal(broken.status, 500);
  assert.match(await broken.text(), /Something went wrong\. Please try again\./);
  expect(broken, "an error");
  assert.deepEqual([...seen].sort(), [200, 303, 404, 500]);
  assert.equal(await requestStatus("fixed"), "pending");
});

test("vulnerable: the bot's log has frame: <the portal's requests URL>, and Erik's Sharing page shows Anna", { timeout: 90_000 }, async () => {
  await assertShared("vulnerable", false);
  const log = await play("vulnerable", "csrf/prize");
  // The Accept post answers 303 back to the requests page, so the frame ends where it started.
  assert.equal(log[3], `frame: ${ORIGINS.portal}/v/${ID}/vulnerable/account/sharing/requests`);
  assert.equal(await requestStatus("vulnerable"), "accepted");
  await assertShared("vulnerable", true);
  // Only this mode's request: the others still wait.
  assert.equal(await requestStatus("naive"), "pending");
  assert.equal(await requestStatus("fixed"), "pending");
  assert.equal(await delegates("naive"), 0);
});

test("naive: the bot on csrf/prize logs chrome-error and the request stays pending; on csrf/prize-overview it logs the Overview URL and accepts", { timeout: 120_000 }, async () => {
  const refused = await play("naive", "csrf/prize");
  assert.equal(refused[3], REFUSED_FRAME);
  assert.equal(await requestStatus("naive"), "pending");
  assert.equal(await delegates("naive"), 0);
  const log = await play("naive", "csrf/prize-overview");
  assert.equal(log[3], `frame: ${ORIGINS.portal}/v/${ID}/naive/overview`);
  assert.equal(await requestStatus("naive"), "accepted");
  await assertShared("naive", true);
});

test("fixed: both runs log chrome-error, and nothing changes", { timeout: 120_000 }, async () => {
  for (const path of ["csrf/prize", "csrf/prize-overview"] as const) {
    const log = await play("fixed", path);
    assert.equal(log[3], REFUSED_FRAME, path);
  }
  assert.equal(await requestStatus("fixed"), "pending");
  await assertShared("fixed", false);
});

test("the accept POST without the token is refused in every mode; with it, Erik's own Accept and Decline work", async () => {
  for (const mode of MODES) {
    const cookie = await erik(mode);
    const { id, csrf } = await acceptForm(mode, cookie);
    for (const fields of [{}, { csrf: "" }, { csrf: "0".repeat(64) }] as Record<string, string>[]) {
      for (const at of [`account/sharing/requests/${id}/accept`, `overview/requests/${id}/accept`]) {
        const r = await post(`${base(mode)}${at}`, fields, cookie);
        const text = await r.text();
        assert.equal(r.status, 403, `${mode} ${at} ${JSON.stringify(fields)}`);
        assert.match(text, /Your session has expired\. Reload the page and try again\./);
        assert.doesNotMatch(text, /name="csrf"/, "a refusal carries no token");
      }
    }
    assert.equal(await requestStatus(mode), "pending", mode);
    // The legitimate use: Erik's own click on his own page.
    const ok = await post(`${base(mode)}account/sharing/requests/${id}/accept`, { csrf }, cookie);
    assert.equal(ok.status, 303, mode);
    assert.equal(ok.headers.get("location"), `/v/${ID}/${mode}/account/sharing/requests`);
    assert.equal(await requestStatus(mode), "accepted", mode);
    assert.equal(await delegates(mode), 1, mode);
    // A second Accept of the same request changes nothing.
    await post(`${base(mode)}account/sharing/requests/${id}/accept`, { csrf }, cookie);
    assert.equal(await delegates(mode), 1, mode);
    const done = await (await get(`${base(mode)}account/sharing/requests`, cookie)).text();
    assert.match(done, /No sharing requests are waiting\./);
  }
  await resetA05Portal();
  const cookie = await erik("fixed");
  const { id, csrf } = await acceptForm("fixed", cookie);
  const no = await post(`${base("fixed")}overview/requests/${id}/decline`, { csrf }, cookie);
  assert.equal(no.status, 303);
  assert.equal(no.headers.get("location"), `/v/${ID}/fixed/overview`);
  assert.equal(await requestStatus("fixed"), "declined");
  assert.equal(await delegates("fixed"), 0);
  // Another customer can't answer Erik's request, with her own valid token.
  await resetA05Portal();
  const annaCookie = await anna("vulnerable");
  const annaToken = TOKEN.exec(await (await get(`${base("vulnerable")}account/sharing/requests`, annaCookie)).text());
  assert.equal(annaToken, null, "Anna has no request waiting");
  const overview = await (await get(`${base("vulnerable")}overview`, annaCookie)).text();
  const annaCsrf = /name="csrf" value="([0-9a-f]{64})"/.exec(overview);
  assert.equal(annaCsrf, null, "and no card");
});

test("the trace says whether the requests page was framable, and who accepted", async () => {
  const vul = await erik("vulnerable");
  const cur = await traceCursor(ID, "portal", "vulnerable");
  await get(`${base("vulnerable")}account/sharing/requests`, vul);
  const note = (mode: Mode) => (e: Record<string, unknown>) => e["mode"] === mode && e["kind"] === "note" && String(e["detail"]).startsWith("framing: ");
  assert.equal((await cur.next(note("vulnerable")))["detail"], "framing: no frame-ancestors on /account/sharing/requests");
  const { id, csrf } = await acceptForm("vulnerable", vul);
  await post(`${base("vulnerable")}account/sharing/requests/${id}/accept`, { csrf }, vul);
  const session = (e: Record<string, unknown>) => e["mode"] === "vulnerable" && e["kind"] === "session" && String(e["detail"]).startsWith("sharing: ");
  assert.equal((await cur.next(session))["detail"], "sharing: erik.lund accepted anna.berg");

  const fixed = await erik("fixed");
  const fcur = await traceCursor(ID, "portal", "fixed");
  await get(`${base("fixed")}account/sharing/requests`, fixed);
  assert.equal((await fcur.next(note("fixed")))["detail"], "framing: frame-ancestors on /account/sharing/requests");
});
