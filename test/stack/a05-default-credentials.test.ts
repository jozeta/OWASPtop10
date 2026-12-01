// A05 default-credentials: Fjordprint Print Manager 4.2, the print server's web console on the intranet. Vulnerable
// still has both factory accounts (admin/admin, service/fjordprint), which the vendor's own Administrator's guide
// lists. Naive's setup wizard changed admin's password but never mentioned the hidden service account. Fixed ships no
// built-in accounts: only Henrik's named account, with the password he chose.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a05Base, closeTraceCursors, demoFences, getPage, postForm, resetA05Intranet, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "default-credentials";
const LESSON = "A05/default-credentials/print-server.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a05Base(ID, mode);
const REFUSED = "Wrong account name or password.";
const HENRIK_SECRET = "Lyktgubbe-Skrivare-77"; // secret-scan:allow
const NAIVE_ADMIN_SECRET = "Skrivare#Nordvik-2021"; // secret-scan:allow

beforeEach(resetA05Intranet);
afterEach(closeTraceCursors);

const signIn = (mode: Mode, account: string, secret: string): Promise<PageResult> => postForm(`${base(mode)}login`, { account, secret });
/** The FJORDPRINT session a sign-in hands out (the last Set-Cookie of that name, as a browser keeps it). */
function session(r: PageResult): string {
  const pair = r.setCookies.map((c) => c.split(";")[0]!).filter((c) => c.startsWith("FJORDPRINT=")).at(-1);
  assert.ok(pair, `a FJORDPRINT cookie: ${r.setCookies.join(" | ")}`);
  return pair;
}
async function signedIn(mode: Mode, account: string, secret: string): Promise<string> {
  const r = await signIn(mode, account, secret);
  assert.equal(r.status, 303, `${mode} ${account}: ${r.text.slice(0, 300)}`);
  assert.equal(r.location, `/v/${ID}/${mode}/queue`);
  return session(r);
}
function refused(r: PageResult, what: string): void {
  assert.equal(r.status, 200, what);
  assert.ok(r.text.includes(`<p class="alert" role="alert">${REFUSED}</p>`), `${what}: the refusal`);
  assert.match(r.text, /<form class="fp-signin" method="post" action="\/v\/default-credentials\/\w+\/login" autocomplete="off">/, `${what}: the form again`);
  assert.equal(r.setCookies.filter((c) => c.startsWith("FJORDPRINT=")).length, 0, `${what}: no session`);
  assert.equal(r.location, "", what);
}

const PAYSLIP = [/Nordvik AB · Payslip November 2021/, /Ingrid Sandberg · Chief executive officer · 98 500 SEK/, /Gustav Eklund · Head of finance · 71 200 SEK/, /Maja Lindqvist · Accountant · 43 900 SEK/];
const JOBS = [
  { id: 1041, line: "Board minutes 2021-11 · Management · 6 pages" },
  { id: 1042, line: "Payslips November 2021 · HR · 38 pages" },
  { id: 1043, line: "Supplier invoice FG-2021-1188 · Finance · 2 pages" },
];

async function queueShows(mode: Mode, cookie: string, account: string, role: string): Promise<void> {
  const q = await getPage(`${base(mode)}queue`, cookie);
  assert.equal(q.status, 200, `${mode}: queue`);
  assert.match(q.text, /<h1>Print queue<\/h1>/);
  assert.match(q.text, new RegExp(`Signed in as <strong>${account.replace(".", "\\.")}</strong> \\(${role}\\)`));
  for (const j of JOBS) {
    assert.match(q.text, new RegExp(`<a href="jobs/${j.id}">${j.id}</a>`), `${mode}: job ${j.id} linked`);
    assert.ok(q.text.includes(j.line), `${mode}: ${j.line}`);
  }
}
async function payslipsShow(mode: Mode, cookie: string): Promise<void> {
  const job = await getPage(`${base(mode)}jobs/1042`, cookie);
  assert.equal(job.status, 200, `${mode}: jobs/1042`);
  assert.match(job.text, /Payslips November 2021/);
  for (const line of PAYSLIP) assert.match(job.text, line, `${mode}: ${line}`);
}

test("the lesson's fences are the brief's: the guide, the two factory accounts, and the payslips", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["docs/admin-guide", "jobs/1042", "jobs/1042"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["admin", "admin", "admin", "admin", "service", "fjordprint", "admin", "admin", "service", "fjordprint"]);
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), []);
});

test("vulnerable: the guide lists the defaults; admin/admin opens the queue; job 1042 shows the payslips", async () => {
  const login = await getPage(`${base("vulnerable")}login`);
  assert.equal(login.status, 200);
  assert.match(login.text, /Fjordprint Print Manager 4\.2 · <a href="\/v\/default-credentials\/vulnerable\/docs\/admin-guide">Administrator's guide<\/a>/);
  assert.match(login.text, /<input name="account" type="text"/);
  assert.match(login.text, /<input name="secret" type="text" class="masked"/);
  assert.equal(login.setCookies.length, 0, "the sign-in page starts no session");

  const guide = await getPage(`${base("vulnerable")}docs/admin-guide`);
  assert.equal(guide.status, 200);
  assert.match(guide.text, /<h2[^>]*>Default accounts<\/h2>/);
  assert.match(guide.text, /<td><code>admin<\/code><\/td><td><code>admin<\/code><\/td><td>Administrator<\/td>/);
  assert.match(guide.text, /<td><code>service<\/code><\/td><td><code>fjordprint<\/code><\/td><td>Service technician, for your Fjordprint partner<\/td>/);
  assert.match(guide.text, /Change these passwords during setup\./);
  // The guide carries the console's sign-in panel, so the next step types into it.
  assert.match(guide.text, /<input name="account" type="text"/);

  const cookie = await signedIn("vulnerable", "admin", "admin");
  await queueShows("vulnerable", cookie, "admin", "Administrator");
  await payslipsShow("vulnerable", cookie);
  // service/fjordprint works on Vulnerable as well.
  await queueShows("vulnerable", await signedIn("vulnerable", "service", "fjordprint"), "service", "Service technician");
});

test("naive: admin/admin is refused; service/fjordprint opens the queue as Service technician", async () => {
  refused(await signIn("naive", "admin", "admin"), "naive admin/admin");
  const cookie = await signedIn("naive", "service", "fjordprint");
  await queueShows("naive", cookie, "service", "Service technician");
  await payslipsShow("naive", cookie);
  // The admin password chosen in the setup wizard works.
  await queueShows("naive", await signedIn("naive", "admin", NAIVE_ADMIN_SECRET), "admin", "Administrator");
});

test("fixed: both refused; henrik.dahl with his own password opens the queue", async () => {
  refused(await signIn("fixed", "admin", "admin"), "fixed admin/admin");
  refused(await signIn("fixed", "service", "fjordprint"), "fixed service/fjordprint");
  refused(await signIn("fixed", "admin", NAIVE_ADMIN_SECRET), "fixed admin with naive's password");
  refused(await signIn("fixed", "henrik.dahl", "admin"), "fixed henrik.dahl with a factory password");
  const cookie = await signedIn("fixed", "henrik.dahl", HENRIK_SECRET);
  await queueShows("fixed", cookie, "henrik.dahl", "Administrator");
  await payslipsShow("fixed", cookie);
});

test("every mode: the queue and a job need a session of that mode; logout ends it", async () => {
  for (const mode of MODES) {
    for (const path of ["queue", "jobs/1042"]) {
      const r = await getPage(`${base(mode)}${path}`);
      assert.equal(r.status, 303, `${mode} ${path}`);
      assert.equal(r.location, `/v/${ID}/${mode}/login`, `${mode} ${path}`);
    }
  }
  // A Vulnerable session is worth nothing under Naive's base (its own store), even when sent there.
  const vulnerable = await signedIn("vulnerable", "admin", "admin");
  assert.equal((await getPage(`${base("naive")}queue`, vulnerable)).status, 303);
  // Unknown and malformed jobs are a 404 of the console.
  for (const path of ["jobs/999", "jobs/abc", "jobs/1042x", "nothing-here"]) {
    const r = await getPage(`${base("vulnerable")}${path}`, vulnerable);
    assert.equal(r.status, 404, path);
    assert.match(r.text, /Fjordprint/, path);
  }
  const out = await postForm(`${base("vulnerable")}logout`, {}, vulnerable);
  assert.equal(out.status, 303);
  assert.equal(out.location, `/v/${ID}/vulnerable/login`);
  assert.equal((await getPage(`${base("vulnerable")}queue`, vulnerable)).status, 303, "the old session is gone");
});

test("every FJORDPRINT cookie's Path is the mode's base", async () => {
  for (const [mode, account, secret] of [["vulnerable", "admin", "admin"], ["naive", "service", "fjordprint"], ["fixed", "henrik.dahl", HENRIK_SECRET]] as const) {
    const r = await signIn(mode, account, secret);
    assert.equal(r.status, 303, mode);
    const cookies = r.setCookies.filter((c) => c.startsWith("FJORDPRINT="));
    assert.ok(cookies.length > 0, mode);
    for (const c of cookies) {
      assert.match(c, new RegExp(`; path=/v/${ID}/${mode}/(;|$)`, "i"), `${mode}: ${c}`);
      assert.match(c, /; HttpOnly/i, `${mode}: ${c}`);
      assert.match(c, /; SameSite=Lax/i, `${mode}: ${c}`);
    }
  }
});

test("every Fjordprint page carries data-presenter-origin and /static/frame.js", async () => {
  const cookie = await signedIn("vulnerable", "admin", "admin");
  const pages: [string, PageResult][] = [
    ["login", await getPage(`${base("vulnerable")}login`)],
    ["refused", await signIn("vulnerable", "admin", "wrong")],
    ["docs/admin-guide", await getPage(`${base("vulnerable")}docs/admin-guide`)],
    ["queue", await getPage(`${base("vulnerable")}queue`, cookie)],
    ["jobs/1041", await getPage(`${base("vulnerable")}jobs/1041`, cookie)],
    ["jobs/1042", await getPage(`${base("vulnerable")}jobs/1042`, cookie)],
    ["jobs/1043", await getPage(`${base("vulnerable")}jobs/1043`, cookie)],
    ["jobs/999", await getPage(`${base("vulnerable")}jobs/999`, cookie)],
  ];
  for (const [name, r] of pages) {
    assert.match(r.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:\d+">/, name);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, name);
    assert.match(r.text, /<link rel="stylesheet" href="\/static\/fjordprint\.css">/, name);
    assert.doesNotMatch(r.text, /<script>|style="/, `${name}: no inline script or style`);
  }
  const css = await getPage(`${base("vulnerable").replace(/\/v\/.*$/, "")}/static/fjordprint.css`);
  assert.equal(css.status, 200);
  assert.doesNotMatch(css.text, /prefers-color-scheme:\s*dark/, "light only");
});

test("the trace notes the factory sign-ins and the refusal", async () => {
  const cur = await traceCursor(ID, "intranet", "vulnerable");
  await signIn("vulnerable", "admin", "admin");
  const admin = await cur.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note" && String(e["detail"]).startsWith("fjordprint:"));
  assert.equal(admin["detail"], "fjordprint: admin signed in with the factory password");

  // A cursor finds the first match after it, so each sign-in gets a cursor of its own.
  const naive = await traceCursor(ID, "intranet", "naive");
  await signIn("naive", "admin", "admin");
  const refusal = await naive.next((e) => e["mode"] === "naive" && e["kind"] === "note" && String(e["detail"]).startsWith("fjordprint:"));
  assert.equal(refusal["detail"], "fjordprint: sign-in refused for admin");
  const later = await traceCursor(ID, "intranet", "naive");
  await signIn("naive", "service", "fjordprint");
  const service = await later.next((e) => e["mode"] === "naive" && e["kind"] === "note" && String(e["detail"]).startsWith("fjordprint:"));
  assert.equal(service["detail"], "fjordprint: service signed in with the factory password");
});
