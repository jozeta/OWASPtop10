import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { clearIntranetTmp, collectorLog, compose, inAttacker, portalSql, resetA01Portal, shopSql, traceCursor } from "./helpers.ts";

/**
 * POSTs a run to the victim from inside the presenter's container, so the source is the presenter's
 * nordvik address (10.68.0.10), the only one the victim accepts. Prints `STATUS <n>` and the body.
 */
const runFromPresenter = (body: unknown) =>
  compose(
    "exec", "-T", "presenter", "node", "-e",
    `fetch("http://10.68.0.14:7002/run",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(JSON.stringify(body))},signal:AbortSignal.timeout(40000)}).then(async r=>{console.log("STATUS "+r.status);console.log(await r.text())},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`,
  );

const adminRun = { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" };

test("the presenter has the admin sign in for real through the loopback forwarder and open the support inbox", { timeout: 60_000 }, async () => {
  const r = await runFromPresenter(adminRun);
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout.split("\n").slice(1).join("\n")) as { ok: boolean; log: string[] };
  assert.equal(result.ok, true, r.stdout);
  assert.ok(result.log.includes("signed in → /v/sqli-auth-bypass/fixed/admin"), r.stdout);
  // That variant has no inbox: a real 404 from the shop, so there is no test-only code in the bot.
  assert.ok(result.log.includes("opened admin/support → 404"), r.stdout);
});

test("CR1: a failed sign-in fails the run instead of reporting success", { timeout: 60_000 }, async () => {
  // As the second-order lesson does: the admin's password is no longer the seeded one.
  await shopSql("UPDATE users SET password_hash = MD5('taken-over-cr1') WHERE username = 'admin'");
  try {
    const r = await runFromPresenter(adminRun);
    assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
    const result = JSON.parse(r.stdout.split("\n").slice(1).join("\n")) as { ok: boolean; log: string[] };
    assert.equal(result.ok, false, r.stdout);
    assert.equal(result.log.at(-1), "failed: the admin's sign-in failed — reset the shop", r.stdout);
    assert.ok(!result.log.some((l) => l.startsWith("opened admin/support")), "it never opens the inbox");
  } finally {
    await shopSql("UPDATE users SET password_hash = MD5('nordvik-admin-demo-only') WHERE username = 'admin'");
  }
});

test("a run from anywhere but the presenter is refused", async () => {
  const r = await inAttacker(["curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST http://10.68.0.14:7002/run -d '{}'"]);
  assert.equal(r.stdout.trim(), "403");
  const shop = await compose("exec", "-T", "shop", "node", "-e", `fetch("http://10.68.0.14:7002/run",{method:"POST",body:"{}"}).then(r=>console.log(r.status))`);
  assert.equal(shop.stdout.trim(), "403");
  const health = await inAttacker(["curl -s -m 5 -o /dev/null -w '%{http_code}' http://10.68.0.14:7002/healthz"]);
  assert.equal(health.stdout.trim(), "403");
});

test("a bad run from the presenter is a 400", async () => {
  for (const body of [{}, { ...adminRun, mode: "bogus" }, { ...adminRun, variant: "../x" }, { action: "erik-follows-link", path: "admin", variant: "x", mode: "fixed" }]) {
    const r = await runFromPresenter(body);
    assert.match(r.stdout, /^STATUS 400$/m, `${JSON.stringify(body)}: ${r.stdout}`);
  }
});

const CHUNKED_RUNS = 40;

test("CR7: an oversized run body gets its 413, with or without a Content-Length", { timeout: 60_000 }, async () => {
  // One body with a Content-Length, one streamed in chunks (no length, so the cap trips mid-read).
  const script = `const big = JSON.stringify({ action: "admin-reads-support", pad: "x".repeat(8000) });
const post = (body, extra) => fetch("http://10.68.0.14:7002/run", { method: "POST", headers: { "content-type": "application/json" }, body, ...extra, signal: AbortSignal.timeout(10000) })
  .then((r) => r.status + " " + r.headers.get("connection"), (e) => "FAILED " + (e.cause?.code ?? e.name));
const chunks = () => new ReadableStream({ start(c) { for (let i = 0; i < 8; i++) c.enqueue(new TextEncoder().encode(big.slice(i * 1001, (i + 1) * 1001))); c.close(); } });
// Several times: a server that closes while the client is still writing loses the 413 only now and then.
(async () => { console.log(await post(big, {})); for (let n = 0; n < ${CHUNKED_RUNS}; n++) console.log(await post(chunks(), { duplex: "half" })); })();`;
  const r = await compose("exec", "-T", "presenter", "node", "-e", script);
  assert.deepEqual(r.stdout.trim().split("\n"), Array(CHUNKED_RUNS + 1).fill("413 close"), r.stdout + r.stderr);
});

test("one run at a time: a second concurrent run is a 409", { timeout: 60_000 }, async () => {
  const first = runFromPresenter(adminRun);
  await new Promise((r) => setTimeout(r, 1500));
  const second = await runFromPresenter(adminRun);
  const statuses = [(await first).stdout, second.stdout].map((s) => /^STATUS (\d+)$/m.exec(s)?.[1]).sort();
  assert.deepEqual(statuses, ["200", "409"]);
});

test("the bot's browser reaches the collector at 127.0.0.1:8091, the same URL as the presenter's browser", { timeout: 60_000 }, async () => {
  const probe = `probe-${randomUUID()}`;
  // The container's own Chromium, through its loopback forwarder (the gateway's 8091 denies nordvik).
  const script = `import("playwright").then(async ({ chromium }) => {
  const b = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
  try {
    const p = await b.newPage();
    // As a payload sends it: an image request (a navigation to a 204 would only abort).
    const answered = p.waitForResponse((r) => r.url().includes("${probe}"));
    await p.setContent('<img src="http://127.0.0.1:${process.env["COLLECTOR_PORT"] ?? "8091"}/c?${probe}">');
    console.log("STATUS " + (await answered).status());
  } finally { await b.close(); }
})`;
  const r = await compose("exec", "-T", "-w", "/app", "victim", "node", "-e", script);
  assert.match(r.stdout, /^STATUS 204$/m, r.stdout + r.stderr);
  assert.match(await collectorLog(), new RegExp(`GET /c\\?${probe}`));
});

const parseResult = (stdout: string) => JSON.parse(stdout.split("\n").slice(1).join("\n")) as { ok: boolean; log: string[] };

test("Erik signs in to the portal and opens an attacker page", { timeout: 60_000 }, async () => {
  await resetA01Portal();
  // Only events after this point count: the history is never cleared, and this run is the same every time.
  const cur = await traceCursor("csrf-get");
  try {
    const r = await runFromPresenter({ action: "erik-opens-attacker-page", path: "csrf/einvoice", variant: "csrf-get", mode: "fixed" });
    assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
    const result = parseResult(r.stdout);
    assert.equal(result.ok, true, r.stdout);
    // In this order: the sign-in lands on his invoices, then the attacker's page, then his Account page.
    assert.deepEqual(result.log, ["signed in → /v/csrf-get/fixed/invoices", "opened the attacker's page → 200", "account → 200"], r.stdout);
    // His browser really went there: the bot traces its top-level loads.
    const browser = (detail: string) => cur.next((e) => e["mode"] === "fixed" && e["kind"] === "browser" && e["detail"] === detail);
    await browser(`erik.lund's browser: GET http://127.0.0.1:${process.env["COLLECTOR_PORT"] ?? "8091"}/csrf/einvoice/fixed → 200`);
    await browser(`erik.lund's browser: GET http://127.0.0.1:${process.env["PORTAL_PORT"] ?? "8082"}/v/csrf-get/fixed/account → 200`);
  } finally {
    cur.close();
  }
});

test("CR1 on the portal: when Erik's password is not the seeded one, the run fails at the sign-in", { timeout: 60_000 }, async () => {
  // As a horizontal-password demo leaves it: the login page is there, but the sign-in stays on it.
  await portalSql("UPDATE customers SET password_hash = crypt('taken-over-cr1', gen_salt('bf', 8)) WHERE username = 'erik.lund'");
  try {
    const r = await runFromPresenter({ action: "erik-opens-attacker-page", path: "csrf/einvoice", variant: "csrf-get", mode: "vulnerable" });
    assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
    const result = parseResult(r.stdout);
    assert.equal(result.ok, false, r.stdout);
    assert.deepEqual(result.log, ["signed in → /v/csrf-get/vulnerable/login", "failed: Erik's sign-in failed — reset the portal"], r.stdout);
    // It never opened the decoy, so his address is untouched.
    assert.equal((await portalSql("SELECT einvoice_email FROM customer_settings WHERE customer_id = 2")).trim(), "erik.lund@nordvik.example");
  } finally {
    await resetA01Portal();
  }
});

test("CR1 on the portal: when Erik can't sign in, the run fails before any attacker page", { timeout: 60_000 }, async () => {
  // No such portal variant: the mode's login page is the portal's 404, so there is nothing to sign in to.
  const r = await runFromPresenter({ action: "erik-opens-attacker-page", path: "csrf/einvoice", variant: "no-such-variant", mode: "fixed" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, false, r.stdout);
  assert.equal(result.log.at(-1), "failed: Erik's sign-in failed — the portal's login page answered 404", r.stdout);
  assert.ok(!result.log.some((l) => l.startsWith("opened the attacker's page")), "it never opens the attacker page");
});

test("a bad portal run from the presenter is a 400", async () => {
  for (const body of [
    { action: "erik-opens-attacker-page", path: "phish/portal", variant: "csrf-get", mode: "fixed" },
    { action: "erik-opens-attacker-page", path: "csrf/../x", variant: "csrf-get", mode: "fixed" },
    { action: "erik-follows-portal-link", path: "login?next=a&b=c", variant: "open-redirect", mode: "fixed" },
  ]) {
    const r = await runFromPresenter(body);
    assert.match(r.stdout, /^STATUS 400$/m, `${JSON.stringify(body)}: ${r.stdout}`);
  }
});

test("erik-follows-portal-link fails when the sign-in lands on the portal's login page, even without an error", { timeout: 60_000 }, async () => {
  await resetA01Portal();
  // Vulnerable takes any `next`: `login` sends a good sign-in back to the sign-in form, with no alert on it.
  const r = await runFromPresenter({ action: "erik-follows-portal-link", path: "login?next=login", variant: "open-redirect", mode: "vulnerable" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, false, r.stdout);
  assert.deepEqual(result.log, ["failed: Erik's sign-in failed — reset the portal"], r.stdout);
});

test("Henrik follows the attacker's link and signs in", { timeout: 60_000 }, async () => {
  // A session file left by an earlier sign-in with the same chosen id would make the link land signed in.
  await clearIntranetTmp();
  const r = await runFromPresenter({ action: "henrik-follows-attacker-link", path: "phish/sso", variant: "session-fixation", mode: "vulnerable" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, true, r.stdout);
  // The link led to the intranet's sign-on, and his sign-in landed on the directory.
  assert.deepEqual(result.log, ["signed in → /v/session-fixation/vulnerable/"], r.stdout);
});

test("Henrik follows the attacker's issued-id link on Naive and signs in with that id", { timeout: 60_000 }, async () => {
  await clearIntranetTmp();
  const r = await runFromPresenter({ action: "henrik-follows-attacker-link", path: "phish/sso-issued", variant: "session-fixation", mode: "naive" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, true, r.stdout);
  assert.deepEqual(result.log, ["signed in → /v/session-fixation/naive/"], r.stdout);
  // The id the collector logged is now Henrik's session.
  const id = [...(await collectorLog()).matchAll(/fixation: NORDVIK_SSO=([A-Za-z0-9,-]+)$/gm)].at(-1)?.[1];
  assert.ok(id, "the collector logged the issued id");
  const home = await inAttacker([`curl -s -b 'NORDVIK_SSO=${id}' http://intranet:8080/v/session-fixation/naive/`]);
  assert.match(home.stdout, /Signed in as <strong>henrik\.dahl<\/strong>/);
});

test("Erik follows the attacker's issued-sid link on Naive and signs in with that sid", { timeout: 60_000 }, async () => {
  await resetA01Portal();
  const r = await runFromPresenter({ action: "erik-follows-attacker-link", path: "phish/portal-sid-issued", variant: "session-id-in-url", mode: "naive" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, true, r.stdout);
  // The link led to the portal's sign-in with the sid the collector logged, and his sign-in kept it.
  const sid = [...(await collectorLog()).matchAll(/fixation: sid=([0-9a-f]{64})$/gm)].at(-1)?.[1];
  assert.ok(sid, "the collector logged the issued sid");
  assert.deepEqual(result.log, [`signed in → /v/session-id-in-url/naive/invoices?sid=${sid}`], r.stdout);
  const page = await inAttacker([`curl -s "http://portal:3000/v/session-id-in-url/naive/invoices?sid=${sid}" | grep -o 'Welcome back, [^<]*'`]);
  assert.equal(page.stdout.trim(), "Welcome back, erik.lund");
});

test("an attacker link that leads anywhere but the mode's sign-in page fails the run before any sign-in", { timeout: 60_000 }, async () => {
  // The collector's link always goes to the session-id-in-url lesson's login: for another variant
  // that is off the mode's base, so Erik never types anything.
  const r = await runFromPresenter({ action: "erik-follows-attacker-link", path: "phish/portal-sid", variant: "no-such-variant", mode: "fixed" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, false, r.stdout);
  assert.equal(result.log.length, 1, r.stdout);
  const portal = `http://127.0.0.1:${process.env["PORTAL_PORT"] ?? "8082"}`;
  assert.ok(result.log[0]!.startsWith(`failed: the link did not lead to the sign-in page → ${portal}/v/session-id-in-url/fixed/login?sid=`), r.stdout);
});
