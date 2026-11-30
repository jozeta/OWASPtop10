// A01 vertical-admin-api: the back office's "Open invoices" page has a Mark paid button that calls
// `POST api/admin/invoices/<number>/paid`. The page checks the admin role; the API only checks that
// someone is signed in, and the portal's one client bundle, `portal.js`, names it. The naive fix
// guards `/api/admin/` by path prefix in a global middleware, but Express routes ignore case. The
// fixed portal checks the role on the route itself.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import express from "express";
import { ORIGINS, attackerLines, compose, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, readTrace, resetA01Portal } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "vertical-admin-api";
const MODES = ["vulnerable", "naive", "fixed"] as const;
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");
const admin = (mode: string) => portalSignIn(base(mode), "admin", "nordvik-admin-demo-only"); // secret-scan:allow

beforeEach(resetA01Portal);

const ANNAS = "NV-2021-0192";
const statusOf = async (number: string) => (await portalSql(`SELECT status FROM invoices WHERE number = '${number}'`)).trim();
/** A value unique to this run, carried in the query string so the trace notes can be told apart (the history is never cleared). */
const marker = () => `m${100_000 + randomInt(1_000_000)}`;

/** What the Mark paid button (portal.js) and the lesson's curl send: the portal's Origin and a JSON body. */
const FROM_PORTAL = { origin: ORIGINS.portal, "content-type": "application/json" };

/** POSTs to the API as the Mark paid button and the lesson's curl do (or with `headers` instead). */
async function markPaid(mode: string, path: string, cookie?: string, headers: Record<string, string> = FROM_PORTAL, body = "{}"): Promise<PageResult> {
  const res = await fetch(`${base(mode)}/${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, text: await res.text(), location: res.headers.get("location") ?? "", setCookies: res.headers.getSetCookie() };
}

const json = (r: PageResult): unknown => JSON.parse(r.text);
const ADMINS_ONLY = { error: "Admins only." };

/** Anna's invoices page: her row's status badge. */
async function annasBadge(mode: string, cookie: string): Promise<string> {
  const page = await getPage(`${base(mode)}/invoices`, cookie);
  assert.equal(page.status, 200);
  const m = new RegExp(`${ANNAS}</td>.*?badge-([a-z]+)`).exec(page.text);
  assert.ok(m, "Anna's invoice is on her page");
  return m[1]!;
}

test("Express routes ignore case but req.path keeps it", async () => {
  // R6: the Naive mode depends on this. The router the portal runs is the one installed here (one lockfile).
  // Resolved as Node resolves it: the router the express imported here loads, wherever node_modules is.
  const fromExpress = createRequire(createRequire(import.meta.url).resolve("express"));
  const installed = (fromExpress("router/package.json") as { version: string }).version;
  const inPortal = await compose("exec", "-T", "portal", "node", "-p", "require('/app/node_modules/router/package.json').version");
  assert.equal(inPortal.code, 0, inPortal.stderr);
  assert.equal(inPortal.stdout.trim(), installed, "the portal runs the installed router");

  const app = express();
  const router = express.Router();
  router.post("/api/admin/invoices/:number/paid", (req, res) => {
    res.json({ path: req.path, number: req.params["number"] });
  });
  app.use("/v/x/naive", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const port = (server.address() as AddressInfo).port;
    for (const path of ["/api/admin/invoices/NV-1/paid", "/api/Admin/invoices/NV-1/paid", "/API/ADMIN/INVOICES/NV-1/PAID"]) {
      const r = await fetch(`http://127.0.0.1:${port}/v/X/Naive${path}`, { method: "POST" });
      assert.equal(r.status, 200, `router ${installed}: ${path} matches the lower-case route`);
      assert.deepEqual(await r.json(), { path, number: "NV-1" }, `router ${installed}: req.path keeps the case`);
      assert.equal(path.startsWith("/api/admin/"), path === "/api/admin/invoices/NV-1/paid");
    }
  } finally {
    server.close();
  }
});

test("the back office's Open invoices page has a Mark paid button per invoice and loads portal.js", async () => {
  for (const mode of MODES) {
    const cookie = await admin(mode);
    const office = await getPage(`${base(mode)}/admin`, cookie);
    assert.equal(office.status, 200, mode);
    assert.match(office.text, new RegExp(`<a href="/v/${ID}/${mode}/admin/invoices">Open invoices</a>`), `${mode}: the back office links the page`);
    const r = await getPage(`${base(mode)}/admin/invoices`, cookie);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, /<h1>Open invoices<\/h1>/, mode);
    for (const n of ["NV-2021-0170", "NV-2021-0176", "NV-2021-0187", ANNAS]) {
      assert.match(r.text, new RegExp(`<button type="button" class="small" data-mark-paid="${n}">Mark paid</button>`), `${mode}: ${n}`);
    }
    assert.doesNotMatch(r.text, /NV-2021-0101/, `${mode}: paid invoices are not listed`);
    assert.equal(r.text.match(/data-mark-paid=/g)?.length, 4, `${mode}: the four due first, as many as fit the pane with the count line`);
    assert.match(r.text, /<p class="muted small" data-office-more>And 2 more open invoices\.<\/p>/, `${mode}: the two left out (NV-2021-0201, NV-2021-0205) are counted`);
    assert.match(r.text, /<script src="\.\.\/portal\.js" defer><\/script>/, mode);
    assert.doesNotMatch(r.text, /<script(?![^>]*\bsrc=)[^>]*>/, `${mode}: no inline script`);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, mode);
  }
});

test("the page checks the role: Anna gets 403, no session goes to sign in", async () => {
  for (const mode of MODES) {
    const cookie = await anna(mode);
    const r = await getPage(`${base(mode)}/admin/invoices`, cookie);
    assert.equal(r.status, 403, mode);
    assert.match(r.text, /<p class="alert" role="alert">You don&#39;t have access to this page\.<\/p>/, mode);
    assert.doesNotMatch(r.text, /data-mark-paid/, mode);
    const none = await getPage(`${base(mode)}/admin/invoices`);
    assert.equal(none.status, 303, mode);
    assert.match(none.location, /\/login$/, mode);
  }
});

test("portal.js is served to everyone and names the admin API", async () => {
  const bundles = new Set<string>();
  for (const mode of MODES) {
    const r = await getPage(`${base(mode)}/portal.js`);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, /const API = \{\s*markPaid: \(n\) => `api\/admin\/invoices\/\$\{n\}\/paid`,?\s*\}/, mode);
    bundles.add(r.text);
  }
  assert.equal(bundles.size, 1, "the same bundle in every mode");
});

test("vulnerable: a customer marks her own invoice paid", async () => {
  const cookie = await anna("vulnerable");
  assert.equal(await annasBadge("vulnerable", cookie), "open");
  const m = marker();
  const r = await markPaid("vulnerable", `api/admin/invoices/${ANNAS}/paid?run=${m}`, cookie);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(json(r), { number: ANNAS, status: "paid" });
  assert.equal(await statusOf(ANNAS), "paid");
  assert.equal(await annasBadge("vulnerable", cookie), "paid");
  const note = await readTrace(ID, (e) => e["mode"] === "vulnerable" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), /signed in as anna\.berg \(customer\) → allowed/);
});

test("naive: the prefix guard refuses /api/admin/", async () => {
  const cookie = await anna("naive");
  const m = marker();
  const r = await markPaid("naive", `api/admin/invoices/${ANNAS}/paid?run=${m}`, cookie);
  assert.equal(r.status, 403, r.text);
  assert.deepEqual(json(r), ADMINS_ONLY);
  assert.equal(await statusOf(ANNAS), "open");
  const note = await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), /anna\.berg is a customer → refused/);
});

test("naive: /api/Admin/ walks past it", async () => {
  const cookie = await anna("naive");
  const m = marker();
  const r = await markPaid("naive", `api/Admin/invoices/${ANNAS}/paid?run=${m}`, cookie);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(json(r), { number: ANNAS, status: "paid" });
  assert.equal(await statusOf(ANNAS), "paid");
  assert.equal(await annasBadge("naive", cookie), "paid");
  const note = await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "note" && String(e["detail"]).includes(m));
  assert.match(String(note["detail"]), new RegExp(`POST /api/Admin/invoices/${ANNAS}/paid\\?run=${m}: signed in as anna\\.berg \\(customer\\) → allowed`));
});

test("fixed: both are 403 and the row stays open", async () => {
  const cookie = await anna("fixed");
  for (const path of ["api/admin", "api/Admin", "API/ADMIN"]) {
    const m = marker();
    const r = await markPaid("fixed", `${path}/invoices/${ANNAS}/paid?run=${m}`, cookie);
    assert.equal(r.status, 403, `${path}: ${r.text}`);
    assert.deepEqual(json(r), ADMINS_ONLY, path);
    const note = await readTrace(ID, (e) => e["mode"] === "fixed" && e["kind"] === "note" && String(e["detail"]).includes(m) && String(e["detail"]).includes("role"));
    assert.match(String(note["detail"]), /role check: .* anna\.berg is a customer → refused/, path);
  }
  assert.equal(await statusOf(ANNAS), "open");
  assert.equal(await annasBadge("fixed", cookie), "open");
});

test("the API needs a session, and a number that is an open invoice", async () => {
  for (const mode of MODES) {
    for (const path of ["api/admin", "api/Admin"]) {
      const r = await markPaid(mode, `${path}/invoices/${ANNAS}/paid`);
      assert.ok(r.status === 401 || r.status === 403, `${mode} ${path}: ${r.status}`);
      assert.ok("error" in (json(r) as object), `${mode} ${path}`);
    }
    const cookie = await admin(mode);
    for (const bad of ["NV-9999-9999", "nv-2021-0192", "1%20OR%201=1", "NV-2021-0101"]) {
      const r = await markPaid(mode, `api/admin/invoices/${bad}/paid`, cookie);
      assert.equal(r.status, 404, `${mode} ${bad}: ${r.text}`);
      assert.deepEqual(json(r), { error: "We couldn't find that open invoice." }, `${mode} ${bad}`);
    }
  }
  assert.equal(await statusOf(ANNAS), "open");
  assert.equal(await statusOf("NV-2021-0101"), "paid");
});

test("SEC1: every mode refuses the admin API to another site's form, even with an admin's session", async () => {
  const n = "NV-2021-0187";
  const refusals: Array<[Record<string, string>, string, number, string]> = [
    // An auto-submitted form on the collector's page: a same-site POST, so the cookie goes with it.
    [{ origin: ORIGINS.collector, "content-type": "application/x-www-form-urlencoded" }, "x=1", 403, "This request came from another site."],
    [{ origin: ORIGINS.collector, "content-type": "text/plain" }, '{"x":"="}', 403, "This request came from another site."],
    [{ origin: ORIGINS.collector, "content-type": "application/json" }, "{}", 403, "This request came from another site."],
    [{ "content-type": "application/json" }, "{}", 403, "This request came from another site."],
    // The portal's Origin, but a form's body type.
    [{ origin: ORIGINS.portal, "content-type": "application/x-www-form-urlencoded" }, "x=1", 415, "Send JSON."],
    [{ origin: ORIGINS.portal, "content-type": "text/plain" }, "{}", 415, "Send JSON."],
    [{ origin: ORIGINS.portal }, "", 415, "Send JSON."],
  ];
  for (const mode of MODES) {
    const cookie = await admin(mode);
    for (const [headers, body, status, error] of refusals) {
      const label = `${mode} ${JSON.stringify(headers)}`;
      const r = await markPaid(mode, `api/admin/invoices/${n}/paid`, cookie, headers, body);
      assert.equal(r.status, status, `${label}: ${r.text}`);
      assert.deepEqual(json(r), { error }, label);
    }
    assert.equal(await statusOf(n), "open", mode);
  }
});

test("the admin still marks invoices paid in every mode", async () => {
  const numbers = { vulnerable: "NV-2021-0187", naive: "NV-2021-0170", fixed: "NV-2021-0176" } as const;
  for (const mode of MODES) {
    const cookie = await admin(mode);
    const n = numbers[mode];
    const r = await markPaid(mode, `api/admin/invoices/${n}/paid`, cookie);
    assert.equal(r.status, 200, `${mode}: ${r.text}`);
    assert.deepEqual(json(r), { number: n, status: "paid" }, mode);
    assert.equal(await statusOf(n), "paid", mode);
    const again = await markPaid(mode, `api/admin/invoices/${n}/paid`, cookie);
    assert.equal(again.status, 404, `${mode}: a paid invoice is not open any more`);
    const page = await getPage(`${base(mode)}/admin/invoices`, cookie);
    assert.doesNotMatch(page.text, new RegExp(`data-mark-paid="${n}"`), `${mode}: the page no longer lists it`);
  }
});

test("the lesson's Victim steps: Anna's sign-in, portal.js, My invoices, and Naive's sign-in", async () => {
  const LESSON = "A01/privilege-escalation/vertical.md";
  assert.deepEqual(await demoFences(LESSON, "victim"), ["anna.berg", "midsommar-pole-7", "anna.berg", "midsommar-pole-7"]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["portal.js", "invoices"]);
  // portal.js, opened in the Victim pane, names the admin API on its first lines.
  const bundle = await getPage(`${base("vulnerable")}/portal.js`);
  assert.equal(bundle.status, 200);
  assert.ok(bundle.text.split("\n").slice(0, 6).some((l) => l.includes("markPaid: (n) => `api/admin/invoices/${n}/paid`")), "the admin path is near the top");
});

test("the lesson's fences: Vulnerable pays one invoice, Naive is refused and then pays the second, Fixed refuses both, with no reset between", async () => {
  const fences = await demoFences("A01/privilege-escalation/vertical.md");
  assert.equal(fences.length, 8, String(fences.length));
  for (const f of fences) assert.ok(!f.includes("\n"), "one line");
  const of = (mode: string) => fences.filter((f) => f.includes(`vertical-admin-api/${mode}`));
  for (const mode of MODES) assert.equal(of(mode)[0], `/opt/tools/portal-login.py vertical-admin-api/${mode} anna.berg midsommar-pole-7`, mode);
  const vulnerable = await inAttacker(of("vulnerable"));
  assert.equal(vulnerable.code, 0, vulnerable.stderr);
  assert.deepEqual(attackerLines(vulnerable.stdout), ["anna.berg: 303 -> /v/vertical-admin-api/vulnerable/invoices  (~/vulnerable.jar: nordvik_portal_session)", '{"number":"NV-2021-0192","status":"paid"}']);
  assert.equal(await annasBadge("vulnerable", await anna("vulnerable")), "paid", "the Victim pane's My invoices");
  // No reset: Naive uses Anna's second open invoice.
  assert.equal(await statusOf("NV-2021-0205"), "open");
  const naive = await inAttacker(of("naive"));
  assert.equal(naive.code, 0, naive.stderr);
  assert.deepEqual(attackerLines(naive.stdout), ["anna.berg: 303 -> /v/vertical-admin-api/naive/invoices  (~/naive.jar: nordvik_portal_session)", '{"error":"Admins only."}', '{"number":"NV-2021-0205","status":"paid"}']);
  const page = await getPage(`${base("naive")}/invoices`, await anna("naive"));
  assert.match(page.text, /NV-2021-0205<\/td>.*?badge-paid/, "Naive's sign-in lands on My invoices with the second invoice paid");
  const fixed = await inAttacker(of("fixed"));
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.match(of("fixed")[1]!, /\/api\/admin\/invoices\//);
  assert.match(of("fixed")[2]!, /\/api\/Admin\/invoices\//);
  assert.deepEqual(attackerLines(fixed.stdout), ["anna.berg: 303 -> /v/vertical-admin-api/fixed/invoices  (~/fixed.jar: nordvik_portal_session)", '{"error":"Admins only."}', '{"error":"Admins only."}']);
});

test("fixed: the lesson's Fixed requests are refused on an open invoice too (after a reset)", async () => {
  const fixed = (await demoFences("A01/privilege-escalation/vertical.md")).filter((f) => f.includes("vertical-admin-api/fixed"));
  const r = await inAttacker(fixed);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n").slice(1), ['{"error":"Admins only."}', '{"error":"Admins only."}']);
  assert.equal(await statusOf("NV-2021-0205"), "open");
  assert.equal(await statusOf(ANNAS), "open");
});
