import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { clearIntranetTmp, collectorLog, compose, inAttacker, portalSql, resetA01Portal, shopSql, traceCursor, waitHealthy } from "./helpers.ts";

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

// A02: the hotel Wi-Fi run. Before the cleartext lesson exists, a session is driven in the victim itself
// with the same launcher the action uses, against the portal's own names (home page and the lab CA).
const wifiSession = (urls: string[]) =>
  compose(
    "exec", "-T", "victim", "node", "--input-type=module", "-e",
    `const { launchWifiBrowser } = await import("/app/victim/src/browser.ts");
const ca = await (await fetch("http://10.68.0.12:3000/__tls/ca.crt")).text();
const w = await launchWifiBrowser(ca);
try {
  const page = await (await w.browser.newContext()).newPage();
  for (const u of ${JSON.stringify(urls)}) {
    const r = await page.goto(u).then((x) => String(x?.status()), (e) => "ERR " + String(e.message).split("\\n")[0]);
    console.log("VISIT " + u + " " + r);
  }
} finally { await w.dispose(); }`,
  );

/** Chromium processes (the probe itself never counts) and leftover per-run HOMEs in the victim, and its peak memory in MiB. */
async function victimFootprint(): Promise<{ chromes: number; homes: string[]; mib: number }> {
  const r = await compose(
    "exec", "-T", "victim", "node", "-e",
    `const fs=require("fs");let n=0;for(const p of fs.readdirSync("/proc").filter(x=>/^\\d+$/.test(x))){try{if(Number(p)!==process.pid&&fs.readFileSync("/proc/"+p+"/cmdline","utf8").includes("/ms-play"+"wright/"))n++}catch{}}
console.log(JSON.stringify({chromes:n,homes:fs.readdirSync("/home/node").filter(x=>x.startsWith("wifi-")),mib:Number(fs.readFileSync(fs.existsSync("/sys/fs/cgroup/memory.peak")?"/sys/fs/cgroup/memory.peak":"/sys/fs/cgroup/memory.current","utf8"))/1048576}))`,
  );
  return JSON.parse(r.stdout) as { chromes: number; homes: string[]; mib: number };
}

test("A02: a Wi-Fi session leaves its plain requests in the attacker's capture, and HTTPS only as a tunnel", { timeout: 90_000 }, async () => {
  const plain = randomUUID();
  const secure = randomUUID();
  const r = await wifiSession([`http://portal.nordvik.example/?m=${plain}`, `https://portal.nordvik.example/?m=${secure}`]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  // The lab CA is trusted (the HTTPS page loads with no certificate error) and the proxy is the only way out.
  assert.match(r.stdout, new RegExp(`VISIT http://portal.nordvik.example/\\?m=${plain} \\d{3}`), r.stdout);
  assert.match(r.stdout, new RegExp(`VISIT https://portal.nordvik.example/\\?m=${secure} \\d{3}`), r.stdout);
  const cap = (await inAttacker(["cat /tmp/wifi/capture.log"])).stdout;
  assert.match(cap, new RegExp(`> GET http://portal.nordvik.example/\\?m=${plain} HTTP/1.1`), "the plain request is in the capture");
  assert.match(cap, /^--- \S+ 10\.68\.0\.14 → portal\.nordvik\.example:443 \(CONNECT, encrypted\)$/m, "the HTTPS request is a tunnel");
  assert.ok(!cap.includes(secure), "nothing of the tunnelled request is readable");
});

test("A02 review focus 5: three Wi-Fi sessions back to back leave no Chromium, no HOME, and the victim under 900 MiB", { timeout: 180_000 }, async () => {
  const before = await victimFootprint();
  for (let i = 0; i < 3; i++) {
    const r = await wifiSession([`http://portal.nordvik.example/?run=${i}`]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
  }
  const after = await victimFootprint();
  assert.equal(after.chromes, before.chromes, `Chromium processes: ${JSON.stringify({ before, after })}`);
  assert.deepEqual(after.homes, [], "no per-run HOME is left");
  assert.ok(after.mib < 900, `victim peak memory ${after.mib} MiB`);
});

test("A02: nothing of a Wi-Fi session goes around the proxy, not even to the victim's own loopback forwarders", { timeout: 90_000 }, async () => {
  const portalPort = process.env["PORTAL_PORT"] ?? "8082";
  // The control: straight from the victim, the same loopback address answers 200 (so a 403 below is the proxy's).
  const direct = await compose("exec", "-T", "victim", "node", "-e", `fetch("http://127.0.0.1:${portalPort}/").then((r) => console.log("DIRECT " + r.status))`);
  assert.match(direct.stdout, /DIRECT 200/, direct.stdout + direct.stderr);
  const r = await wifiSession([`http://127.0.0.1:${portalPort}/`, "http://10.68.0.12:3000/", "http://10.68.0.20:8000/"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  // The proxy refuses every one of them (403) or the browser gives up: a 200 or a redirect would be the target answering directly.
  const visits = r.stdout.split("\n").filter((l) => l.startsWith("VISIT "));
  assert.equal(visits.length, 3, r.stdout);
  for (const v of visits) assert.match(v, / (403|ERR .*)$/, v);
});

test("A02: a normal (non-Wi-Fi) Chromium does not trust the lab CA", { timeout: 60_000 }, async () => {
  const r = await compose(
    "exec", "-T", "victim", "node", "--input-type=module", "-e",
    `const { chromium } = await import("playwright");
const b = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
try { const p = await b.newPage(); console.log("RESULT " + await p.goto("https://portal.nordvik.example/").then((x) => "loaded " + x?.status(), (e) => String(e.message).split("\\n")[0])); } finally { await b.close(); }`,
  );
  assert.match(r.stdout, /^RESULT .*ERR_CERT_AUTHORITY_INVALID/m, r.stdout + r.stderr);
});

test("A02: a run that runs out of budget while its browser is still starting leaves no Chromium and no HOME", { timeout: 90_000 }, async () => {
  const before = await victimFootprint();
  const r = await compose(
    "exec", "-T", "victim", "node", "--input-type=module", "-e",
    `const { runAction } = await import("/app/victim/src/actions.ts");
const res = await runAction(undefined, { action: "erik-signs-in-on-wifi", variant: "cleartext-login", mode: "vulnerable" }, () => {}, { shop: 8081, portal: 8082, intranet: 8083, collector: 8091 }, 30);
console.log("RESULT " + JSON.stringify(res));`,
  );
  assert.match(r.stdout, /"ok":false/, r.stdout + r.stderr);
  assert.match(r.stdout, /ran out of time after 0\.03 s/, r.stdout);
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const after = await victimFootprint();
  assert.equal(after.chromes, before.chromes, "no Chromium is left");
  assert.deepEqual(after.homes, [], "no per-run HOME is left");
});

test("A02: a Wi-Fi run is ok:false when the proxy is down, and cleans up after itself", { timeout: 120_000 }, async () => {
  const before = await victimFootprint();
  // wifi.py is started by the attacker's entrypoint: stopped here, and brought back by restarting the box.
  const stopped = await inAttacker(["for p in /proc/[0-9]*; do grep -qaE '/opt/[w]ifi[.]py' $p/cmdline 2>/dev/null && kill ${p#/proc/}; done; sleep 1; ! (echo > /dev/tcp/10.68.0.20/3128) 2>/dev/null"]);
  assert.equal(stopped.code, 0, `wifi.py was stopped: ${stopped.stdout}${stopped.stderr}`);
  try {
    const r = await runFromPresenter({ action: "erik-signs-in-on-wifi", variant: "cleartext-login", mode: "vulnerable" });
    assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
    const result = parseResult(r.stdout);
    assert.equal(result.ok, false, r.stdout);
    assert.match(result.log.at(-1)!, /^failed: the hotel Wi-Fi did not answer — /, r.stdout);
    const after = await victimFootprint();
    assert.equal(after.chromes, before.chromes, "no Chromium is left");
    assert.deepEqual(after.homes, [], "no per-run HOME is left");
  } finally {
    await compose("restart", "attacker");
    await waitHealthy("attacker");
    const back = await inAttacker(["for i in $(seq 40); do (echo > /dev/tcp/10.68.0.20/3128) 2>/dev/null && exit 0; sleep 1; done; exit 1"], 60_000);
    assert.equal(back.code, 0, "the proxy listens again on :3128");
  }
});

test("A05: Erik signs in, opens the prize game, and the bot really clicks the bait; the log names the page and the frame's final URL", { timeout: 60_000 }, async () => {
  await resetA01Portal();
  // The sign-in is the lesson mode's (any portal variant signs Erik in the same way); the page frames the
  // clickjacking lesson's requests page for that mode, whatever it answers.
  const r = await runFromPresenter({ action: "erik-plays-attacker-game", path: "csrf/prize", variant: "csrf-token-unchecked", mode: "vulnerable" });
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = parseResult(r.stdout);
  assert.equal(result.ok, true, r.stdout);
  assert.equal(result.log[0], "signed in → /v/csrf-token-unchecked/vulnerable/invoices", r.stdout);
  assert.equal(result.log[1], "opened csrf/prize → 200", r.stdout);
  assert.equal(result.log[2], "clicked the prize button", r.stdout);
  // Until Task 11 mounts the clickjacking variant, the portal answers that page with its site-wide
  // frame-ancestors (the presenter only), so Chromium refuses the frame: the bot reports its error page (R24).
  // Task 11's tests cover the frame that loads (the portal's own URL).
  assert.equal(result.log[3], "frame: chrome-error://chromewebdata/", r.stdout);
  assert.equal(result.log.length, 4, r.stdout);
});

test("A05: the prize game's build views and other decoys are not the bot's to open (400)", async () => {
  for (const path of ["csrf/prize-reveal", "csrf/prize-overview-reveal", "csrf/sharing", "loot/oob"]) {
    const r = await runFromPresenter({ action: "erik-plays-attacker-game", path, variant: "clickjacking", mode: "vulnerable" });
    assert.match(r.stdout, /^STATUS 400$/m, `${path}: ${r.stdout}`);
  }
});
