// A01 missing-function-check: the back office has Export customers, `admin/customers/export`. The
// menu shows it to admins only, and that is the only check: `menu.js`, served to every signed-in page,
// lists the menu with `roles: ["admin"]` and filters it in the browser. The naive fix adds a secret
// `key` parameter, which the menu script needs for its link, so the key is in the same public file.
// The fixed portal checks the role on the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { A01_PORTAL_SEED, demoFences, getPage, inAttacker, portalBase, portalSignIn, readTrace } from "./helpers.ts";

const ID = "missing-function-check";
const MODES = ["vulnerable", "naive", "fixed"] as const;
const KEY = "nv-export-2021"; // secret-scan:allow
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");
const admin = (mode: string) => portalSignIn(base(mode), "admin", "nordvik-admin-demo-only"); // secret-scan:allow
/** A value unique to this run, carried in the query string so the trace notes can be told apart (the history is never cleared). */
const marker = () => `m${100_000 + randomInt(1_000_000)}`;
const EMAILS = A01_PORTAL_SEED.customers.map((c) => c.email);
const FORBIDDEN = /<p class="alert" role="alert">You don&#39;t have access to this page\.<\/p>/;

/** The export page shows every customer: a row each with the username, full name, email, city and open amount. */
function assertTable(text: string, label: string): void {
  assert.match(text, /<h1>Customer export<\/h1>/, label);
  for (const c of A01_PORTAL_SEED.customers) {
    assert.match(text, new RegExp(`<td[^>]*>${c.username.replace(".", "\\.")}</td><td[^>]*>${c.fullName}</td><td[^>]*>${c.email.replace(/\./g, "\\.")}</td><td[^>]*>${c.city}</td>`), `${label}: ${c.username}`);
  }
  // Anna's one open invoice (NV-2021-0192) is 636 SEK; Lars has two (1 047 + 348).
  assert.match(text, /anna\.berg@nordvik\.example<\/td><td[^>]*>Malmo<\/td><td class="num">636 SEK<\/td>/, label);
  assert.match(text, /lars\.holm@nordvik\.example<\/td><td[^>]*>Ostersund<\/td><td class="num">1 395 SEK<\/td>/, label);
  assert.match(text, /<a class="button" href="export\.csv[^"]*" download>Download CSV<\/a>/, label);
}

function assertRefused(r: { status: number; text: string }, label: string): void {
  assert.equal(r.status, 403, label);
  assert.match(r.text, FORBIDDEN, label);
  for (const e of EMAILS) assert.doesNotMatch(r.text, new RegExp(e.replace(/\./g, "\\.")), `${label}: ${e}`);
}

test("the invoices page loads menu.js, which adds its entries with textContent", async () => {
  for (const mode of MODES) {
    const cookie = await anna(mode);
    const r = await getPage(`${base(mode)}/invoices`, cookie);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, new RegExp(`<script src="/v/${ID}/${mode}/menu\\.js" defer></script>`), mode);
    assert.match(r.text, /<main data-role="customer">/, mode);
    assert.doesNotMatch(r.text, /<script(?![^>]*\bsrc=)[^>]*>/, `${mode}: no inline script`);
    const menu = await getPage(`${base(mode)}/menu.js`, cookie);
    assert.equal(menu.status, 200, mode);
    assert.match(menu.text, /textContent/, mode);
    assert.doesNotMatch(menu.text, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/, mode);
  }
});

test("vulnerable: any signed-in customer opens the export", async () => {
  const cookie = await anna("vulnerable");
  const menu = await getPage(`${base("vulnerable")}/menu.js`, cookie);
  assert.match(menu.text, /\{ href: "admin\/customers\/export", label: "Export customers", roles: \["admin"\] \}/);
  const m = marker();
  const r = await getPage(`${base("vulnerable")}/admin/customers/export?run=${m}`, cookie);
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assertTable(r.text, "vulnerable");
  const note = await readTrace(ID, (e) => e["mode"] === "vulnerable" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), new RegExp(`function check: GET /admin/customers/export\\?run=${m}: anna\\.berg \\(customer\\) → allowed`));
});

test("naive: without the key it is refused, and the key is in menu.js", async () => {
  const cookie = await anna("naive");
  const m = marker();
  const refused = await getPage(`${base("naive")}/admin/customers/export?run=${m}`, cookie);
  assertRefused(refused, "naive without the key");
  const note = await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), /anna\.berg \(customer\) → refused/);
  const wrong = await getPage(`${base("naive")}/admin/customers/export?key=nv-export-2020`, cookie);
  assertRefused(wrong, "naive with a wrong key");

  const menu = await getPage(`${base("naive")}/menu.js`, cookie);
  assert.equal(menu.status, 200);
  assert.match(menu.text, new RegExp(`\\{ href: "admin/customers/export\\?key=${KEY}", label: "Export customers", roles: \\["admin"\\] \\}`));
  const r = await getPage(`${base("naive")}/admin/customers/export?key=${KEY}`, cookie);
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assertTable(r.text, "naive with the key");
  assert.match(r.text, new RegExp(`href="export\\.csv\\?key=${KEY}"`), "the CSV link keeps the key");
});

test("fixed: only the admin", async () => {
  const cookie = await anna("fixed");
  for (const query of ["", `?key=${KEY}`]) {
    const m = marker();
    const r = await getPage(`${base("fixed")}/admin/customers/export${query}${query ? "&" : "?"}run=${m}`, cookie);
    assertRefused(r, `fixed ${query || "without the key"}`);
    const note = await readTrace(ID, (e) => e["mode"] === "fixed" && e["kind"] === "note" && String(e["detail"]).includes(m));
    assert.match(String(note["detail"]), /anna\.berg \(customer\) → refused/);
  }
  for (const mode of MODES) {
    const office = await admin(mode);
    const r = await getPage(`${base(mode)}/admin/customers/export${mode === "naive" ? `?key=${KEY}` : ""}`, office);
    assert.equal(r.status, 200, mode);
    assertTable(r.text, `${mode} as admin`);
    const back = await getPage(`${base(mode)}/admin`, office);
    assert.match(back.text, new RegExp(`<a href="/v/${ID}/${mode}/admin/customers/export${mode === "naive" ? `\\?key=${KEY}` : ""}">Export customers</a>`), `${mode}: the back office links it`);
  }
});

test("fixed: a customer's menu.js names no admin route", async () => {
  const cookie = await anna("fixed");
  const menu = await getPage(`${base("fixed")}/menu.js`, cookie);
  assert.equal(menu.status, 200);
  assert.doesNotMatch(menu.text, /admin/);
  assert.doesNotMatch(menu.text, /nv-export/);
  const none = await getPage(`${base("fixed")}/menu.js`);
  assert.doesNotMatch(none.text, /admin/, "nor without a session");
  const office = await admin("fixed");
  const adminMenu = await getPage(`${base("fixed")}/menu.js`, office);
  assert.match(adminMenu.text, /\{ href: "admin\/customers\/export", label: "Export customers", roles: \["admin"\] \}/, "the admin's menu has it");
});

test("the CSV route has the same check", async () => {
  const csv = async (mode: string, query: string, cookie: string) => {
    const res = await fetch(`${base(mode)}/admin/customers/export.csv${query}`, { redirect: "manual", headers: { cookie }, signal: AbortSignal.timeout(10_000) });
    return { status: res.status, type: res.headers.get("content-type") ?? "", disposition: res.headers.get("content-disposition") ?? "", text: await res.text() };
  };
  const assertCsv = (r: Awaited<ReturnType<typeof csv>>, label: string) => {
    assert.equal(r.status, 200, label);
    assert.match(r.type, /^text\/csv/, label);
    assert.match(r.disposition, /^attachment; filename="nordvik-customers\.csv"$/, label);
    const lines = r.text.trim().split("\r\n");
    assert.equal(lines[0], "username,full_name,email,city,open_sek", label);
    assert.equal(lines.length, 6, label);
    assert.ok(lines.includes('"anna.berg","Anna Berg","anna.berg@nordvik.example","Malmo",636'), `${label}: ${lines.join(" | ")}`);
  };
  const refused = (r: Awaited<ReturnType<typeof csv>>, label: string) => {
    assert.equal(r.status, 403, label);
    for (const e of EMAILS) assert.ok(!r.text.includes(e), `${label}: ${e}`);
  };
  assertCsv(await csv("vulnerable", "", await anna("vulnerable")), "vulnerable");
  const naive = await anna("naive");
  refused(await csv("naive", "", naive), "naive without the key");
  assertCsv(await csv("naive", `?key=${KEY}`, naive), "naive with the key");
  const fixed = await anna("fixed");
  refused(await csv("fixed", "", fixed), "fixed");
  refused(await csv("fixed", `?key=${KEY}`, fixed), "fixed with the key");
  assertCsv(await csv("fixed", "", await admin("fixed")), "fixed as admin");
  for (const mode of MODES) {
    const none = await fetch(`${base(mode)}/admin/customers/export.csv`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
    assert.equal(none.status, 303, `${mode}: no session goes to sign in`);
  }
});

test("the lesson's fences read the export on vulnerable and naive, and meet 403s on fixed", async () => {
  const fences = await demoFences("A01/function-level/hidden-admin-route.md");
  assert.equal(fences.length, 11, String(fences.length));
  for (const f of fences) assert.ok(!f.includes("\n"), "one line");
  const vulnerable = await inAttacker(fences.slice(0, 3));
  assert.equal(vulnerable.code, 0, vulnerable.stderr);
  assert.match(vulnerable.stdout, /^303 -> .*\/v\/missing-function-check\/vulnerable\/invoices$/m);
  assert.match(vulnerable.stdout, /^admin\/customers\/export$/m);
  for (const e of EMAILS) assert.match(vulnerable.stdout, new RegExp(`^${e.replace(/\./g, "\\.")}$`, "m"), `vulnerable: ${e}`);
  const naive = await inAttacker(fences.slice(3, 7));
  assert.equal(naive.code, 0, naive.stderr);
  assert.match(naive.stdout, /^403$/m);
  assert.match(naive.stdout, new RegExp(`^admin/customers/export\\?key=${KEY}$`, "m"));
  for (const e of EMAILS) assert.match(naive.stdout, new RegExp(`^${e.replace(/\./g, "\\.")}$`, "m"), `naive: ${e}`);
  for (const f of fences.slice(7)) assert.match(f, /\/v\/missing-function-check\/fixed\//);
  const fixed = await inAttacker(fences.slice(7));
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.deepEqual(fixed.stdout.trim().split("\n"), ["403", "403", "403"], "without the key, with it, and the CSV");
});
