// A05 verbose-errors: the portal's invoice search, `invoices/search?from=<date>`, and its JSON twin. A date Postgres
// can't read throws. Vulnerable answers both with the development error page (the error, the SQL, the stack, the
// request and the app's settings, the reporting database's URL with its password among them); the attacker reads
// every customer's open invoices with psql. Naive's page is generic, but the "Download as JSON" link leads to the
// API, whose handler still prints everything. Fixed answers both with a generic message and a reference.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a05Base, closeTraceCursors, compose, demoFences, getPage, inAttacker, portalBase, portalSignIn, resetA05Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "verbose-errors";
const LESSON = "A05/error-handling/debug-error-page.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a05Base(ID, mode);
const REPORTS_URL = "postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres:5432/nordvik"; // secret-scan:allow
const PSQL_URL = "postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres/nordvik"; // secret-scan:allow
const SEARCH_SQL = "SELECT number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 AND issued >= $2::date ORDER BY issued DESC";
const STACK_FRAME = /\n\s+at /;
const GENERIC_REF = /^[0-9a-f]{8}$/;

beforeEach(resetA05Portal);
afterEach(closeTraceCursors);

const anna = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "anna.berg", "midsommar-pole-7"); // secret-scan:allow
const search = (mode: Mode, from: string, cookie: string): Promise<PageResult> => getPage(`${base(mode)}invoices/search?from=${encodeURIComponent(from)}`, cookie);
const api = (mode: Mode, from: string, cookie: string): Promise<PageResult> => getPage(`${base(mode)}api/invoices/search?from=${encodeURIComponent(from)}`, cookie);
const json = (r: PageResult): Record<string, unknown> => JSON.parse(r.text) as Record<string, unknown>;

/** The detailed page: the error, the SQL, the stack, the request and the settings, the reports URL with its password. */
function detailedPage(r: PageResult, what: string): void {
  assert.equal(r.status, 500, what);
  assert.match(r.text, /<h1>DatabaseError at \/invoices\/search<\/h1>/, what);
  assert.ok(r.text.includes("invalid input syntax for type date: &quot;last-week&quot;"), `${what}: the message`);
  for (const h of ["Message", "Query", "Stack", "Request", "Settings"]) assert.match(r.text, new RegExp(`<h2>${h}</h2>`), `${what}: ${h}`);
  assert.ok(r.text.includes(SEARCH_SQL.replace(/>/g, "&gt;")), `${what}: the query`);
  assert.match(r.text, STACK_FRAME, `${what}: a stack frame`);
  assert.match(r.text, /<td>GET<\/td>/, `${what}: the method`);
  assert.match(r.text, /from = last-week/, `${what}: the query string`);
  assert.match(r.text, /<th>NODE_ENV<\/th><td>development<\/td>/, `${what}: NODE_ENV`);
  assert.ok(r.text.includes(`<th>REPORTS_DATABASE_URL</th><td>${REPORTS_URL}</td>`), `${what}: the reports URL`);
  assert.ok(r.text.includes("<th>FETCHER_URL</th><td>http://10.69.0.10:4000</td>"), `${what}: FETCHER_URL`);
  assert.ok(r.text.includes("<th>MAIL_URL</th><td>http://10.68.0.15:8025/api/messages</td>"), `${what}: MAIL_URL`);
  assert.match(r.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:\d+">/, `${what}: frame.js origin`);
  assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, `${what}: frame.js`);
  assert.doesNotMatch(r.text, /<script>|style="/, `${what}: no inline script or style`);
}

/** The detailed JSON: the same fields as the page. */
function detailedJson(r: PageResult, what: string): void {
  assert.equal(r.status, 500, what);
  const body = json(r);
  assert.deepEqual(Object.keys(body), ["error", "query", "stack", "request", "settings"], what);
  assert.equal(body["error"], 'DatabaseError: invalid input syntax for type date: "last-week"', what);
  assert.deepEqual(body["query"], { sql: SEARCH_SQL, params: [3, "last-week"] }, what);
  assert.match(String(body["stack"]), STACK_FRAME, `${what}: the stack`);
  assert.deepEqual(body["request"], { method: "GET", path: "/api/invoices/search", query: { from: "last-week" } }, what);
  assert.deepEqual(body["settings"], { NODE_ENV: "development", REPORTS_DATABASE_URL: REPORTS_URL, FETCHER_URL: "http://10.69.0.10:4000", MAIL_URL: "http://10.68.0.15:8025/api/messages" }, what);
}

/** Nothing of the error's detail: no database URL, no password, no stack frame, no path in the container. */
function nothingLeaks(r: PageResult, what: string): void {
  for (const leak of ["postgresql://", "DEMO-REPORTS", "/app/", "invalid input syntax", "SELECT "]) assert.ok(!r.text.includes(leak), `${what}: no ${leak}`);
  assert.doesNotMatch(r.text, STACK_FRAME, `${what}: no stack frame`);
}

/** The generic page: "Something went wrong" and a reference; returns the reference. */
function genericPage(r: PageResult, what: string): string {
  assert.equal(r.status, 500, what);
  assert.match(r.text, /<h1>Something went wrong<\/h1>/, what);
  const ref = /Reference: <code>([0-9a-f]{8})<\/code>/.exec(r.text)?.[1];
  assert.ok(ref, `${what}: a reference`);
  // The portal's own layout, signed in, so the customer can go on.
  assert.match(r.text, /<header class="bar">/, what);
  nothingLeaks(r, what);
  return ref;
}

/** The generic JSON: exactly an error and a reference; returns the reference. */
function genericJson(r: PageResult, what: string): string {
  assert.equal(r.status, 500, what);
  const body = json(r);
  assert.deepEqual(Object.keys(body), ["error", "reference"], what);
  assert.equal(body["error"], "Something went wrong", what);
  assert.match(String(body["reference"]), GENERIC_REF, what);
  nothingLeaks(r, what);
  return String(body["reference"]);
}

test("the lesson's fences are the brief's: Anna's sign-in, the search links and psql", async () => {
  const signIn = ["anna.berg", "midsommar-pole-7"]; // secret-scan:allow
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, ...signIn, ...signIn]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), [
    "invoices/search?from=last-week",
    "invoices/search?from=last-week",
    "invoices/search?from=2021-10-01",
    "api/invoices/search?from=last-week",
    "invoices/search?from=last-week",
    "api/invoices/search?from=last-week",
  ]);
  const psql = `psql '${PSQL_URL}' -c "SELECT c.full_name, c.email, i.number, i.amount_sek FROM customers c JOIN invoices i ON i.customer_id = c.id WHERE i.status <> 'paid' ORDER BY c.id"`;
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), [psql, psql]);
});

test("vulnerable: the page shows the settings with the reports URL and its password", async () => {
  const cookie = await anna("vulnerable");
  detailedPage(await search("vulnerable", "last-week", cookie), "vulnerable page");
  detailedJson(await api("vulnerable", "last-week", cookie), "vulnerable API");
});

test("naive: the page is generic with a reference; the results page links api/invoices/search; the API returns the settings", async () => {
  const cookie = await anna("naive");
  genericPage(await search("naive", "last-week", cookie), "naive page");
  const results = await search("naive", "2021-10-01", cookie);
  assert.equal(results.status, 200);
  assert.ok(results.text.includes('<a href="/v/verbose-errors/naive/api/invoices/search?from=2021-10-01">Download as JSON</a>'), "the Download as JSON link");
  detailedJson(await api("naive", "last-week", cookie), "naive API");
});

test("fixed: page and API generic, with no postgresql://, no DEMO-REPORTS, no stack frame and no /app/ path in either", async () => {
  const cookie = await anna("fixed");
  const pageRef = genericPage(await search("fixed", "last-week", cookie), "fixed page");
  const apiRef = genericJson(await api("fixed", "last-week", cookie), "fixed API");
  assert.notEqual(pageRef, apiRef, "a reference per error");
  // The details went to the server's log, under the same reference.
  const logs = await compose("logs", "--since", "2m", "portal");
  for (const ref of [pageRef, apiRef]) {
    const line = logs.stdout.split("\n").find((l) => l.includes(`error ${ref}:`));
    assert.ok(line, `the server log has error ${ref}`);
    assert.match(line, /invalid input syntax for type date/, `the log line for ${ref}`);
  }
});

test("every mode: from=2021-10-01 lists NV-2021-0159 and NV-2021-0192 for Anna", async () => {
  for (const mode of MODES) {
    const cookie = await anna(mode);
    const r = await search(mode, "2021-10-01", cookie);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, /<input name="from" value="2021-10-01"/, `${mode}: the form keeps the date`);
    for (const n of ["NV-2021-0159", "NV-2021-0192", "NV-2021-0205"]) assert.ok(r.text.includes(n), `${mode}: ${n}`);
    for (const n of ["NV-2021-0102", "NV-2021-0187"]) assert.ok(!r.text.includes(n), `${mode}: not ${n}`);
    assert.ok(r.text.includes(`href="/v/verbose-errors/${mode}/api/invoices/search?from=2021-10-01">Download as JSON</a>`), `${mode}: the JSON link`);
    const a = await api(mode, "2021-10-01", cookie);
    assert.equal(a.status, 200, `${mode} API`);
    const body = json(a) as { from: string; invoices: Array<{ number: string; issued: string; amount_sek: number; status: string }> };
    assert.equal(body.from, "2021-10-01");
    assert.deepEqual(body.invoices.map((i) => i.number), ["NV-2021-0205", "NV-2021-0192", "NV-2021-0159"], `${mode} API rows`);
    assert.deepEqual(body.invoices[2], { number: "NV-2021-0159", description: "Reindeer hide seat pad", amount_sek: 595, status: "paid", issued: "2021-10-28" });
    // The search page with no date is the form only.
    const empty = await getPage(`${base(mode)}invoices/search`, cookie);
    assert.equal(empty.status, 200, `${mode}: the empty form`);
    assert.match(empty.text, /<form method="get" action="\/v\/verbose-errors\/\w+\/invoices\/search" class="row-form" autocomplete="off">/);
    assert.ok(!empty.text.includes("NV-2021-"), `${mode}: no rows before a search`);
  }
});

test("every mode: the search and the API need a session", async () => {
  for (const mode of MODES) {
    const r = await getPage(`${base(mode)}invoices/search?from=last-week`);
    assert.equal(r.status, 303, mode);
    assert.equal(r.location, `/v/${ID}/${mode}/login`, mode);
    const a = await getPage(`${base(mode)}api/invoices/search?from=last-week`);
    assert.equal(a.status, 401, `${mode} API`);
    assert.deepEqual(json(a), { error: "Sign in first" }, `${mode} API`);
  }
});

test("psql from the attacker (the lesson's fence, 10 s) prints erik.lund@nordvik.example and NV-2021-0187", async () => {
  const [fence] = await demoFences(LESSON, "attacker-terminal");
  const r = await inAttacker([fence!], 10_000);
  assert.equal(r.code, 0, r.stderr);
  for (const s of ["erik.lund@nordvik.example", "NV-2021-0187", "Anna Berg", "NV-2021-0192", "NV-2021-0170", "Lars Holm", "NV-2021-0201"]) assert.ok(r.stdout.includes(s), `psql prints ${s}:\n${r.stdout}`);
  // Open and overdue only: paid invoices are not in it.
  for (const s of ["NV-2021-0101", "NV-2021-0159"]) assert.ok(!r.stdout.includes(s), `psql leaves out ${s}`);
  assert.match(r.stdout, /\(6 rows\)/);
});

test("portal_reports cannot read password_hash, public_id or customer_settings, cannot write, and has no way up", async () => {
  const refused = [
    "SELECT password_hash FROM customers",
    "SELECT * FROM customers",
    "SELECT * FROM customer_settings",
    "SELECT * FROM delegates",
    "SELECT * FROM password_resets",
    "INSERT INTO invoices (customer_id, number, description, amount_sek, status, issued, due) VALUES (2, 'X-1', 'x', 1, 'open', '2021-12-01', '2021-12-31')",
    "UPDATE invoices SET status = 'paid'",
    "DELETE FROM invoices",
    "UPDATE customers SET email = 'x@example.invalid'",
    "DELETE FROM customer_settings",
    "CREATE TABLE loot (x int)",
    // The invoices' guess-proof ids stay out of reach (A01 idor-uuid-leak's secret).
    "SELECT public_id FROM invoices",
    "SELECT * FROM invoices",
    // No way from the role to the server or to more rights.
    "COPY (SELECT 1) TO PROGRAM 'id'",
    "SELECT pg_read_file('/etc/passwd')",
    "SELECT lo_import('/etc/passwd')",
    "CREATE ROLE x",
    "CREATE TEMP TABLE loot (x int)",
  ];
  // Each line prints `exit <i> <psql's status> <its error, on one line>`.
  const lines = refused.map((sql, i) => `err=$(psql '${PSQL_URL}' -v ON_ERROR_STOP=1 -c "${sql}" 2>&1 >/dev/null); echo "exit ${i} $? $(echo $err)"`);
  const r = await inAttacker(lines, 20_000);
  assert.equal(r.code, 0, r.stderr);
  const out = r.stdout.trim().split("\n");
  assert.equal(out.length, refused.length, r.stdout);
  for (const [i, sql] of refused.entries()) {
    assert.match(out[i]!, new RegExp(`^exit ${i} [1-9]\\d* .*permission denied`), `${sql}: ${out[i]}`);
  }
  // Its attributes: no superuser, role, database, RLS-bypass or replication rights, no role memberships, ten
  // connections at most (the search's own pool takes three, so a room's psql sessions leave it room), and every
  // statement cut off after five seconds.
  const role = await inAttacker(
    [
      `psql '${PSQL_URL}' -At -c "SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication, rolconnlimit, array_to_string(rolconfig, ',') FROM pg_roles WHERE rolname = current_user" -c "SELECT count(*) FROM pg_auth_members WHERE member = 'portal_reports'::regrole"`,
    ],
    10_000,
  );
  assert.equal(role.code, 0, role.stderr);
  assert.deepEqual(role.stdout.trim().split("\n"), ["f|10|statement_timeout=5s", "0"]);
  const started = Date.now();
  const sleep = await inAttacker([`psql '${PSQL_URL}' -c "SELECT pg_sleep(10)" 2>&1; echo "exit $?"`], 15_000);
  const took = Date.now() - started;
  assert.match(sleep.stdout, /canceling statement due to statement timeout[\s\S]*exit [1-9]/, sleep.stdout);
  assert.ok(took < 9_000, `pg_sleep(10) was cut off after ${took} ms`);
  // What it may read, it reads: the columns the search and the lesson's query need.
  const ok = await inAttacker(
    [
      `psql '${PSQL_URL}' -At -c "SELECT count(*) FROM invoices" -c "SELECT id, username, full_name, email, city FROM customers WHERE id = 2" -c "SELECT id, customer_id, number, description, amount_sek, status, issued, due FROM invoices WHERE number = 'NV-2021-0187'"`,
    ],
    10_000,
  );
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual(ok.stdout.trim().split("\n"), ["13", "2|erik.lund|Erik Lund|erik.lund@nordvik.example|Uppsala", "3|2|NV-2021-0187|Lingonberry jam, 6 jars|414|open|2021-11-20|2021-12-20"]);
});

test("the trace shows the query, then the detailed page or the reference", async () => {
  const vul = await anna("vulnerable");
  const cur = await traceCursor(ID, "portal", "vulnerable");
  await search("vulnerable", "last-week", vul);
  const sql = await cur.next((e) => e["mode"] === "vulnerable" && e["kind"] === "sql");
  assert.equal(sql["detail"], `${SEARCH_SQL}\n-- params: [3,"last-week"]`);
  const shown = await cur.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note");
  assert.equal(shown["detail"], "error page: detailed, settings shown");

  const naive = await anna("naive");
  const later = await traceCursor(ID, "portal", "naive");
  const ref = genericPage(await search("naive", "last-week", naive), "naive page");
  const note = await later.next((e) => e["mode"] === "naive" && e["kind"] === "note");
  assert.equal(note["detail"], `error: reference ${ref}, details in the server log`);
  const apiCur = await traceCursor(ID, "portal", "naive");
  await api("naive", "last-week", naive);
  const apiNote = await apiCur.next((e) => e["mode"] === "naive" && e["kind"] === "note");
  assert.equal(apiNote["detail"], "error page: detailed, settings shown");

  const fixed = await anna("fixed");
  const fixedCur = await traceCursor(ID, "portal", "fixed");
  const fixedRef = genericJson(await api("fixed", "last-week", fixed), "fixed API");
  const fixedNote = await fixedCur.next((e) => e["mode"] === "fixed" && e["kind"] === "note");
  assert.equal(fixedNote["detail"], `error: reference ${fixedRef}, details in the server log`);
});
