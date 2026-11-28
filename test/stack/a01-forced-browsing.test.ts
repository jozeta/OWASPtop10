// A01 forced-browsing: Finance exports a monthly customer report to `reports/2021-MM-customers.txt`
// for the accountant. No page links to it and it needs no sign-in. A wordlist finds `reports/`, whose
// listing names the files. The naive fix turns the listing off, but the names follow the month, so a
// months wordlist finds them. The fixed portal checks the role on every report and answers the
// portal's ordinary 404 to anyone else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { A01_PORTAL_SEED, demoFences, getPage, inAttacker, portalBase, portalSignIn, readTrace } from "./helpers.ts";

const ID = "forced-browsing";
const MONTHS = ["2021-09", "2021-10", "2021-11"];
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");
const admin = (mode: string) => portalSignIn(base(mode), "admin", "nordvik-admin-demo-only"); // secret-scan:allow
/** A value unique to this run, carried in the query string so the trace notes can be told apart (the history is never cleared). */
const marker = () => `m${100_000 + randomInt(1_000_000)}`;
const EMAILS = A01_PORTAL_SEED.customers.map((c) => c.email);
const re = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Fetches a report as text, with its content type. */
async function report(mode: string, month: string, cookie?: string, query = ""): Promise<{ status: number; type: string; text: string }> {
  const res = await fetch(`${base(mode)}/reports/${month}-customers.txt${query}`, { redirect: "manual", headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(10_000) });
  return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
}

/** The November report: its title, then a line per customer with the username, email, city and open amount. */
function assertReport(r: { status: number; type: string; text: string }, month: string, label: string): void {
  assert.equal(r.status, 200, `${label}: ${r.text.slice(0, 200)}`);
  assert.match(r.type, /^text\/plain/, label);
  const lines = r.text.split("\n");
  assert.equal(lines[0], `Nordvik customer report ${month}`, label);
  for (const c of A01_PORTAL_SEED.customers) {
    assert.match(r.text, new RegExp(`^${re(c.username)} +${re(c.email)} +${re(c.city)} +[0-9 ]+ SEK$`, "m"), `${label}: ${c.username}`);
  }
}

test("vulnerable: ffuf finds reports and the listing names the files", async () => {
  const fences = await demoFences("A01/forced-browsing/unlinked-pages.md");
  assert.equal(fences.length, 7, String(fences.length));
  for (const f of fences) assert.ok(!f.includes("\n"), "one line");
  const found = await inAttacker([fences[0]!]);
  assert.equal(found.code, 0, found.stderr);
  assert.match(found.stdout, /^reports$/m);
  const listing = await inAttacker([fences[1]!]);
  assert.equal(listing.code, 0, listing.stderr);
  assert.deepEqual(listing.stdout.trim().split("\n"), MONTHS.map((m) => `${m}-customers.txt`));

  for (const path of ["reports", "reports/"]) {
    const r = await getPage(`${base("vulnerable")}/${path}`);
    assert.equal(r.status, 200, path);
    assert.match(r.text, /<h1>Index of \/reports\/<\/h1>/, path);
    for (const m of MONTHS) assert.match(r.text, new RegExp(`<a href="/v/${ID}/vulnerable/reports/${m}-customers\\.txt">${m}-customers\\.txt</a>`), `${path}: ${m}`);
  }
});

test("vulnerable: a report needs no sign-in and lists every customer's email", async () => {
  const m = marker();
  const r = await report("vulnerable", "2021-11", undefined, `?run=${m}`);
  assertReport(r, "2021-11", "vulnerable");
  // Open amounts on the November report: Erik 414, Anna 636, Sofia 2 580 (overdue), Lars 1 047 + 348.
  assert.match(r.text, /^anna\.berg +anna\.berg@nordvik\.example +Malmo +636 SEK$/m);
  assert.match(r.text, /^lars\.holm +lars\.holm@nordvik\.example +Ostersund +1 395 SEK$/m);
  const note = await readTrace(ID, (e) => e["mode"] === "vulnerable" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), new RegExp(`reports: GET /reports/2021-11-customers\\.txt\\?run=${m}: no session → served`));
  // The fence prints the title and the customers.
  const fences = await demoFences("A01/forced-browsing/unlinked-pages.md");
  const shown = await inAttacker([fences[2]!]);
  assert.equal(shown.code, 0, shown.stderr);
  for (const e of EMAILS) assert.match(shown.stdout, new RegExp(re(e)), e);
  // A month with no report is a 404.
  assert.equal((await report("vulnerable", "2021-12")).status, 404);
  assert.equal((await report("vulnerable", "2021-13")).status, 404);
});

test("naive: reports/ is a 404, but a guessed month is served", async () => {
  for (const path of ["reports", "reports/"]) {
    const r = await getPage(`${base("naive")}/${path}`);
    assert.equal(r.status, 404, path);
    assert.match(r.text, /<h1>Page not found<\/h1>/, path);
    assert.doesNotMatch(r.text, /customers\.txt/, path);
  }
  const m = marker();
  assertReport(await report("naive", "2021-10", undefined, `?run=${m}`), "2021-10", "naive");
  const note = await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), /no session → served/);
});

test("naive: the months wordlist finds all three", async () => {
  const fences = await demoFences("A01/forced-browsing/unlinked-pages.md");
  assert.equal(fences[3], fences[0]!.replace("/vulnerable/", "/naive/"), "the same wordlist against Naive");
  const paths = await inAttacker([fences[3]!]);
  assert.equal(paths.code, 0, paths.stderr);
  assert.match(paths.stdout, /^login$/m, "the portal's public pages still answer");
  assert.doesNotMatch(paths.stdout, /^reports$/m, "the listing is gone");
  const months = await inAttacker([fences[4]!]);
  assert.equal(months.code, 0, months.stderr);
  assert.deepEqual(months.stdout.trim().split("\n").sort(), MONTHS);
});

test("fixed: a visitor and a customer get the same 404 as a missing page, the admin gets the report", async () => {
  const missing = await getPage(`${base("fixed")}/no-such-page`);
  assert.equal(missing.status, 404);
  const customer = await anna("fixed");
  for (const [who, cookie] of [["visitor", undefined], ["customer", customer]] as const) {
    for (const path of ["reports", "reports/"]) {
      const r = await getPage(`${base("fixed")}/${path}`, cookie);
      assert.equal(r.status, 404, `${who} ${path}`);
      assert.equal(r.text, missing.text, `${who} ${path}`);
    }
    const m = marker();
    const r = await report("fixed", "2021-11", cookie, `?run=${m}`);
    assert.equal(r.status, 404, who);
    assert.equal(r.text, missing.text, who);
    for (const e of EMAILS) assert.ok(!r.text.includes(e), `${who}: ${e}`);
    const note = await readTrace(ID, (e) => e["mode"] === "fixed" && e["kind"] === "note" && String(e["detail"]).includes(m));
    assert.match(String(note["detail"]), who === "visitor" ? /no session → refused/ : /anna\.berg \(customer\) → refused/);
  }
  const office = await admin("fixed");
  for (const month of MONTHS) assertReport(await report("fixed", month, office), month, `fixed as admin ${month}`);
  assert.equal((await report("fixed", "2021-12", office)).status, 404, "an unknown month, even for the admin");
  assert.equal((await getPage(`${base("fixed")}/reports/`, office)).status, 404, "no listing, even for the admin");
  const fences = await demoFences("A01/forced-browsing/unlinked-pages.md");
  // The lesson's own Fixed fences: the same two wordlists, against Fixed.
  assert.equal(fences[5], fences[3]!.replace("/naive/", "/fixed/"));
  assert.equal(fences[6], fences[4]!.replace("/naive/", "/fixed/"));
  const paths = await inAttacker([fences[5]!]);
  assert.equal(paths.code, 0, paths.stderr);
  assert.deepEqual(paths.stdout.trim().split("\n").sort(), ["login", "reset"], "only the portal's public pages on Fixed");
  const months = await inAttacker([fences[6]!]);
  assert.equal(months.code, 0, months.stderr);
  assert.equal(months.stdout.trim(), "", "the months wordlist finds nothing on Fixed");
});
