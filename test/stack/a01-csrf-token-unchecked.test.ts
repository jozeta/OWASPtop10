// A01 csrf-token-unchecked: Account → Sharing lets Erik give someone (his accountant) access to his
// invoices. The form carries the session's `csrf` token, but the vulnerable portal never compares it:
// the attacker copies the form from her own account, token and all, and her page submits it with
// Erik's SameSite=Lax cookie (127.0.0.1:8091 is the same site as the portal, plan R1). Anna then sees
// Erik's invoices under "Shared with you". The naive fix compares the token only when the field is
// there, so a form without the field passes. The fixed portal requires the portal's exact Origin and
// the session's own token, compared in constant time.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, presenterApi, resetA01Portal, traceCursor } from "./helpers.ts";
import type { PageResult, TraceCursor } from "./helpers.ts";

const ID = "csrf-token-unchecked";
const MODES = ["vulnerable", "naive", "fixed"] as const;
const LESSON = "A01/csrf/unchecked-token.md";
const base = (mode: string) => portalBase(ID, mode);
const erik = (mode: string) => portalSignIn(base(mode), "erik.lund", "lingonberry-2021");
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");

/** The token the attacker copied from her own Sharing form into the csrf/sharing decoy (never Erik's). */
const DECOY_TOKEN = "3c1f9a6e2b7d4f80c5e1a9b3d6f2047e8a1c5b9d3f7e2a6c0b4d8f1e5a9c3b7d";
const EXPIRED = /<p class="alert" role="alert">Your session has expired\. Reload the page and try again\.<\/p>/;
const FOREIGN = /<p class="alert" role="alert">This request did not come from the portal\.<\/p>/;
const SHARED_HEADING = "<h2 class=\"owner\">Erik Lund shares 3 invoices with you</h2>";
const ERIKS_INVOICES = ["NV-2021-0101", "NV-2021-0144", "NV-2021-0187"];
const TOKEN_FIELD = /<input type="hidden" name="csrf" value="([0-9a-f]{64})">/;
/** The bot's victim-bot fences: [0] the decoy with the copied token, [1] the one without the field. */
const WITH_TOKEN_PAGE = 0;
const NO_TOKEN_PAGE = 1;

beforeEach(resetA01Portal);
afterEach(closeTraceCursors);

/** How many delegate rows let Anna (3) see Erik's (2) invoices, and how many there are at all. */
const sharedWithAnna = async () => Number((await portalSql("SELECT count(*) FROM delegates WHERE owner_id = 2 AND delegate_id = 3")).trim());
const allDelegates = async () => Number((await portalSql("SELECT count(*) FROM delegates")).trim());

/** POSTs a form with extra headers (Cookie, Origin), without following redirects. */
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

/** A position in this lesson's trace: only events written after it count (see a01-csrf-get.test.ts). */
const cursor = () => traceCursor(ID);
const eventAfter = (cur: TraceCursor, mode: string, kind: string, match: (detail: string) => boolean) =>
  cur.next((e) => e["mode"] === mode && e["kind"] === kind && match(String(e["detail"])));
const INSERT_SQL = "INSERT INTO delegates (owner_id, delegate_id) VALUES ($1, $2) ON CONFLICT DO NOTHING";
/** The INSERT with Erik (2) as the owner and Anna (3) as the delegate: the request carried Erik's session. */
const insertedForErik = (detail: string) => detail === `${INSERT_SQL}\n-- params: ${JSON.stringify([2, 3])}`;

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

/** Anna's "Shared with you" page: Erik's three invoices, or nobody. */
async function assertAnnaSees(mode: string, erikShares: boolean): Promise<void> {
  const page = await getPage(`${base(mode)}/shared`, await anna(mode));
  assert.equal(page.status, 200, `${mode}: ${page.location}`);
  assert.match(page.text, /<h1>Shared with you<\/h1>/, mode);
  if (erikShares) {
    assert.ok(page.text.includes(SHARED_HEADING), `${mode}: ${page.text}`);
    for (const n of ERIKS_INVOICES) assert.ok(page.text.includes(`>${n}<`), `${mode}: ${n}`);
  } else {
    assert.match(page.text, /<p class="muted">Nobody shares their invoices with you yet\.<\/p>/, mode);
    for (const n of ERIKS_INVOICES) assert.ok(!page.text.includes(n), `${mode}: ${n}`);
  }
}

/** A refusal page never carries the session's token: neither the form field nor `data-csrf`. */
function assertNoToken(text: string, label: string): void {
  assert.doesNotMatch(text, /name="csrf"/, label);
  assert.doesNotMatch(text, /data-csrf=/, label);
  assert.doesNotMatch(text, /[0-9a-f]{64}/, label);
}

test("vulnerable: a wrong token is accepted and Anna sees Erik's invoices", { timeout: 90_000 }, async () => {
  const cookie = await erik("vulnerable");
  const cur = await cursor();
  const r = await post(`${base("vulnerable")}/account/sharing`, { username: "anna.berg", csrf: DECOY_TOKEN }, { cookie, origin: ORIGINS.collector });
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, `/v/${ID}/vulnerable/account/sharing`);
  assert.equal(await sharedWithAnna(), 1);
  await eventAfter(cur, "vulnerable", "note", (d) => d === "csrf field: sent → accepted");
  await eventAfter(cur, "vulnerable", "sql", insertedForErik);
  await assertAnnaSees("vulnerable", true);
  const sharing = await getPage(`${base("vulnerable")}/account/sharing`, cookie);
  assert.match(sharing.text, /<p>People who can see your invoices: anna\.berg\.<\/p>/);

  // The same in Chromium: the decoy with the copied token, and Erik's Lax cookie goes with it.
  await resetA01Portal();
  const botCur = await cursor();
  await botRun("vulnerable", WITH_TOKEN_PAGE);
  assert.equal(await sharedWithAnna(), 1);
  await eventAfter(botCur, "vulnerable", "sql", insertedForErik);
});

test("naive: a wrong token is refused", { timeout: 90_000 }, async () => {
  const cookie = await erik("naive");
  const cur = await cursor();
  const r = await post(`${base("naive")}/account/sharing`, { username: "anna.berg", csrf: DECOY_TOKEN }, { cookie, origin: ORIGINS.collector });
  assert.equal(r.status, 403, r.text);
  assert.match(r.text, EXPIRED);
  assert.match(r.text, /<h1>Sharing<\/h1>/, "the refusal is the portal's own Sharing page");
  assertNoToken(r.text, "naive refusal");
  assert.equal(await allDelegates(), 0);
  await eventAfter(cur, "naive", "note", (d) => d === "csrf field: sent → refused");
  await assertAnnaSees("naive", false);
});

test("naive: an empty token field is a sent token, and refused", async () => {
  const cookie = await erik("naive");
  const cur = await cursor();
  const r = await post(`${base("naive")}/account/sharing`, { username: "anna.berg", csrf: "" }, { cookie, origin: ORIGINS.collector });
  assert.equal(r.status, 403, r.text);
  assert.match(r.text, EXPIRED);
  assertNoToken(r.text, "naive empty token");
  assert.equal(await allDelegates(), 0);
  await eventAfter(cur, "naive", "note", (d) => d === "csrf field: sent → refused");
});

test("Shared with you: an owner with more invoices than the list shows says how many it leaves out", async () => {
  // Five more invoices for Erik (eight in all), removed again whatever happens.
  const extra = [1, 2, 3, 4, 5].map((i) => `NV-TEST-000${i}`);
  await portalSql(`INSERT INTO invoices (customer_id, number, description, amount_sek, status, issued, due) VALUES ${extra.map((n) => `(2, '${n}', 'Test item', 100, 'paid', '2021-08-01', '2021-09-01')`).join(", ")}`);
  try {
    await portalSql("INSERT INTO delegates (owner_id, delegate_id) VALUES (2, 3)");
    const page = await getPage(`${base("fixed")}/shared`, await anna("fixed"));
    assert.equal(page.status, 200, page.location);
    assert.ok(page.text.includes('<h2 class="owner">Erik Lund shares 8 invoices with you</h2>'), page.text);
    assert.equal(page.text.match(/<tr>/g)?.length ?? 0, 7, "a header row and the latest six");
    assert.match(page.text, /<p class="muted small">Latest 6 of 8 invoices<\/p>/);
  } finally {
    await portalSql(`DELETE FROM invoices WHERE number IN (${extra.map((n) => `'${n}'`).join(", ")})`);
  }
});

test("Shared with you: an owner with no more invoices than the list shows has no count line", async () => {
  await portalSql("INSERT INTO delegates (owner_id, delegate_id) VALUES (2, 3)");
  const page = await getPage(`${base("fixed")}/shared`, await anna("fixed"));
  assert.ok(page.text.includes(SHARED_HEADING), page.text);
  assert.doesNotMatch(page.text, /Latest \d+ of/);
});

test("naive: no token field is accepted", { timeout: 90_000 }, async () => {
  const cookie = await erik("naive");
  const cur = await cursor();
  const r = await post(`${base("naive")}/account/sharing`, { username: "anna.berg" }, { cookie, origin: ORIGINS.collector });
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, `/v/${ID}/naive/account/sharing`);
  assert.equal(await sharedWithAnna(), 1);
  await eventAfter(cur, "naive", "note", (d) => d === "csrf field: missing → accepted");
  await eventAfter(cur, "naive", "sql", insertedForErik);
  await assertAnnaSees("naive", true);
});

test("fixed: missing, wrong or another session's token, or a foreign origin, is refused; Erik's own form works", { timeout: 120_000 }, async () => {
  // Both decoys in Chromium change nothing.
  for (const index of [WITH_TOKEN_PAGE, NO_TOKEN_PAGE]) {
    await botRun("fixed", index);
    assert.equal(await allDelegates(), 0, `decoy ${index}`);
  }

  const cookie = await erik("fixed");
  const form = await getPage(`${base("fixed")}/account/sharing`, cookie);
  const token = TOKEN_FIELD.exec(form.text)?.[1];
  assert.ok(token, form.text);
  // A real token, but Anna's session's: the attacker can copy her own, never Erik's.
  const annas = TOKEN_FIELD.exec((await getPage(`${base("fixed")}/account/sharing`, await anna("fixed"))).text)?.[1];
  assert.ok(annas && annas !== token);

  const url = `${base("fixed")}/account/sharing`;
  const own = { cookie, origin: ORIGINS.portal };
  const refusals: Array<[Record<string, string>, Record<string, string>, RegExp, string]> = [
    [{ username: "anna.berg" }, own, EXPIRED, "no token"],
    [{ username: "anna.berg", csrf: "" }, own, EXPIRED, "an empty token"],
    [{ username: "anna.berg", csrf: DECOY_TOKEN }, own, EXPIRED, "a wrong token"],
    [{ username: "anna.berg", csrf: token.slice(0, 63) }, own, EXPIRED, "a short token"],
    [{ username: "anna.berg", csrf: annas }, own, EXPIRED, "another session's token"],
    [{ username: "anna.berg", csrf: token }, { cookie, origin: ORIGINS.collector }, FOREIGN, "another origin"],
    [{ username: "anna.berg", csrf: token }, { cookie }, FOREIGN, "no Origin"],
  ];
  for (const [fields, headers, message, label] of refusals) {
    const cur = await cursor();
    const r = await post(url, fields, headers);
    assert.equal(r.status, 403, `${label}: ${r.text}`);
    assert.match(r.text, message, label);
    assertNoToken(r.text, label);
    assert.equal(await allDelegates(), 0, label);
    const origin = headers["origin"] ?? "none";
    await eventAfter(cur, "fixed", "note", (d) => d === `origin: ${origin} → ${origin === ORIGINS.portal ? "allowed" : "refused"}`);
  }
  await assertAnnaSees("fixed", false);

  // Erik's own form: his token, the portal's Origin.
  const ok = await post(url, { username: "anna.berg", csrf: token }, own);
  assert.equal(ok.status, 303, ok.text);
  assert.equal(ok.location, `/v/${ID}/fixed/account/sharing`);
  assert.equal(await sharedWithAnna(), 1);
  await assertAnnaSees("fixed", true);
});

test("the bot proves the naive bypass in Chromium", { timeout: 90_000 }, async () => {
  const cur = await cursor();
  await botRun("naive", NO_TOKEN_PAGE);
  assert.equal(await sharedWithAnna(), 1);
  assert.equal(await allDelegates(), 1);
  await eventAfter(cur, "naive", "note", (d) => d === "csrf field: missing → accepted");
  await eventAfter(cur, "naive", "sql", insertedForErik);
});

test("every mode: the Sharing page, an unknown or own username is a 400, sharing twice is one row, no session goes to the sign-in", { timeout: 90_000 }, async () => {
  for (const mode of MODES) {
    await resetA01Portal();
    const cookie = await erik(mode);
    const account = await getPage(`${base(mode)}/account`, cookie);
    assert.equal(account.status, 200, mode);
    assert.match(account.text, /<p>People who can see your invoices: nobody\.<\/p>/, mode);
    assert.ok(account.text.includes(`<a href="/v/${ID}/${mode}/account/sharing">Manage sharing</a>`), `${mode}: ${account.text}`);

    const page = await getPage(`${base(mode)}/account/sharing`, cookie);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Sharing<\/h1>/, mode);
    assert.match(page.text, new RegExp(`<form method="post" action="/v/${ID}/${mode}/account/sharing" class="row-form" autocomplete="off">`), mode);
    assert.match(page.text, TOKEN_FIELD, `${mode}: every mode's form carries the token`);
    assert.match(page.text, /<label>Username<input name="username" [^>]*autocomplete="off"[^>]*data-1p-ignore[^>]*required maxlength="64"><\/label>/, mode);
    assert.doesNotMatch(page.text, /type="password"/, mode);
    assert.doesNotMatch(page.text, /data-csrf=/, mode);
    assert.doesNotMatch(page.text, /<script(?![^>]*\bsrc=)[^>]*>/, `${mode}: no inline script`);
    const token = TOKEN_FIELD.exec(page.text)![1]!;
    const own = { cookie, origin: ORIGINS.portal };
    const url = `${base(mode)}/account/sharing`;

    for (const [username, message] of [
      ["nobody.here", /No customer has that username\./],
      ["", /No customer has that username\./],
      ["admin", /No customer has that username\./],
      ["erik.lund", /That is your own account\./],
    ] as const) {
      const bad = await post(url, { username, csrf: token }, own);
      assert.equal(bad.status, 400, `${mode} ${username}: ${bad.text}`);
      assert.match(bad.text, message, `${mode} ${username}`);
      assertNoToken(bad.text, `${mode} ${username}`);
    }
    for (let i = 0; i < 2; i++) {
      const r = await post(url, { username: "anna.berg", csrf: token }, own);
      assert.equal(r.status, 303, `${mode}: ${r.text}`);
    }
    assert.equal(await allDelegates(), 1, mode);
    const after = await getPage(`${base(mode)}/account`, cookie);
    assert.match(after.text, /<p>People who can see your invoices: anna\.berg\.<\/p>/, mode);

    for (const path of ["/account/sharing", "/shared"]) {
      const none = await getPage(`${base(mode)}${path}`);
      assert.equal(none.status, 303, `${mode} ${path}`);
      assert.equal(none.location, `/v/${ID}/${mode}/login`, `${mode} ${path}`);
    }
    const none = await post(url, { username: "lars.holm" }, { origin: ORIGINS.portal });
    assert.equal(none.status, 303, mode);
    assert.equal(none.location, `/v/${ID}/${mode}/login`, mode);
    assert.equal(await allDelegates(), 1, mode);
  }
});

test("the lesson's fences: the decoys are the lesson's, and each mode has its own", { timeout: 90_000 }, async () => {
  const terminal = await demoFences(LESSON);
  const login = (mode: string) =>
    `curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\\n' -X POST http://portal:3000/v/${ID}/${mode}/login -d customer=anna.berg -d secret=midsommar-pole-7`;
  const shared = (mode: string) => `curl -s -b ~/portal.jar http://portal:3000/v/${ID}/${mode}/shared | grep -o 'NV-2021-0[0-9]*'`;
  assert.deepEqual(terminal, [
    "curl -s http://10.68.0.20:8000/csrf/sharing/vulnerable | grep -A7 '<form'",
    login("vulnerable"),
    shared("vulnerable"),
    "diff <(curl -s http://10.68.0.20:8000/csrf/sharing/naive) <(curl -s http://10.68.0.20:8000/csrf/sharing-notoken/naive)",
    login("naive"),
    shared("naive"),
    login("fixed"),
    shared("fixed"),
  ]);
  const page = await inAttacker([terminal[0]!]);
  assert.equal(page.code, 0, page.stderr);
  assert.ok(page.stdout.includes('name="username" value="anna.berg"'), page.stdout);
  assert.ok(page.stdout.includes(`name="csrf" value="${DECOY_TOKEN}"`), page.stdout);
  assert.doesNotMatch(page.stdout, /\{\{portal\}\}/);
  assert.match(page.stdout.trim(), /<\/form>$/, "the whole form");
  const diff = await inAttacker([terminal[3]!]);
  assert.equal(diff.code, 1, "the two decoys differ");
  assert.ok(diff.stdout.includes(`name="csrf" value="${DECOY_TOKEN}"`), diff.stdout);
  assert.equal(diff.stdout.trim().split("\n").filter((l) => l.startsWith("<")).length, 1, "the diff is the one csrf input");

  // The jar fences, after the decoy has been through: Anna sees Erik's three invoices, on Fixed none.
  await botRun("vulnerable", WITH_TOKEN_PAGE);
  const vuln = await inAttacker([terminal[1]!, terminal[2]!]);
  assert.equal(vuln.code, 0, vuln.stderr);
  assert.ok(vuln.stdout.includes(`303 -> http://portal:3000/v/${ID}/vulnerable/invoices`), vuln.stdout);
  for (const n of ERIKS_INVOICES) assert.match(vuln.stdout, new RegExp(`^${n}$`, "m"));
  await resetA01Portal();
  await botRun("naive", NO_TOKEN_PAGE);
  const naive = await inAttacker([terminal[4]!, terminal[5]!]);
  assert.equal(naive.code, 0, naive.stderr);
  for (const n of ERIKS_INVOICES) assert.match(naive.stdout, new RegExp(`^${n}$`, "m"));
  await resetA01Portal();
  await botRun("fixed", NO_TOKEN_PAGE);
  const fixed = await inAttacker([terminal[6]!, terminal[7]!]);
  assert.equal(fixed.code, 1, "grep finds no invoice number on Fixed");
  assert.doesNotMatch(fixed.stdout, /NV-2021-/);

  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["csrf/sharing", "csrf/sharing", "csrf/sharing-notoken", "csrf/sharing", "csrf/sharing-notoken"]);
  assert.deepEqual(await demoFences(LESSON, "victim-bot"), ["erik-opens-attacker-page csrf/sharing", "erik-opens-attacker-page csrf/sharing-notoken"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["erik.lund", "lingonberry-2021"]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["account/sharing", "account/sharing", "account/sharing", "account/sharing", "account/sharing"]);
});
