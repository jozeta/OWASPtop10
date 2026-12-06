// The A08 Fixed matrix (Task 10): every lesson's Vulnerable and Naive payloads (a08-payloads.ts) aimed at its Fixed
// mode. Each answer is the Fixed refusal and the legitimate use (Review Focus 4) still works. Then a sweep over every
// A08 Fixed base: no answer or page holds `uid=`, `DEMO-DEPLOY` or "Back office · Orders" for Anna, and the collector's
// `fixed` callbacks stay empty. The stack pins (the stored internal tarballs, the portal's release signature) close it;
// the file pins are test/unit/a08-pins.test.ts. What a browser does with a swapped script is a08-integrity.spec.ts.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { ORIGINS, a08Base, closeTraceCursors, collectorLog, compose, getPage, inAttacker, portalSignIn, postForm, requireServices, resetA08Intranet, resetA08Portal, resetA08Shop, restoreShopUsers } from "./helpers.ts";
import { DEPENDENCY_CONFUSION as D, INSECURE_DESERIALIZATION, SCRIPT_WITHOUT_SRI, SCRIPT_WITHOUT_SRI_CONFIRMED, UNSIGNED_COOKIE, UNSIGNED_COOKIE_AGAIN, UNSIGNED_COOKIE_OFFICE, UNSIGNED_UPDATE, UNSIGNED_WEBHOOK, UNSIGNED_WEBHOOK_ANSWERS, UNSIGNED_WEBHOOK_AWAITING, UNSIGNED_WEBHOOK_PAID } from "./a08-payloads.ts";

const started = Date.now();
before(async () => {
  await requireServices(["vendors", "registry", "builder", "prefs", "agent"]);
  await restoreShopUsers();
});
after(() => console.log(`# a08 fixed matrix: ${((Date.now() - started) / 1000).toFixed(1)} s`));
afterEach(closeTraceCursors);

const ROOT = new URL("../../", import.meta.url);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" } as const; // secret-scan:allow
const ERIK = { user: "erik.lund", secret: "lingonberry-2021" } as const; // secret-scan:allow
const fixed = (id: string) => a08Base(id, "fixed");
/** What no Fixed answer may hold. */
const LEAKS = [/uid=\d+/, /DEMO-DEPLOY/, /Back office\s*·\s*Orders/];
const clean = (what: string, body: string) => {
  for (const rx of LEAKS) assert.doesNotMatch(body, rx, `${what}: ${rx}`);
};
const cookieOf = (r: { setCookies: string[] }) => r.setCookies.map((c) => c.split(";")[0]!).join("; ");

async function attacker(lines: string[], timeoutMs = 30_000): Promise<string> {
  const r = await inAttacker(lines, timeoutMs);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  return r.stdout;
}

/** The collector's callbacks for a mode, any method (the log is its last lines: read it close to the payload). */
async function callbacksOf(mode: string): Promise<string[]> {
  return (await collectorLog()).split("\n").filter((l) => new RegExp(` [A-Z]+ /oob/${mode}(/|\\s)`).test(l));
}
const fixedCallbacks = (): Promise<string[]> => callbacksOf("fixed");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits (at most `ms`) for a callback to reach the collector for the mode; the payload's callback is asynchronous. */
async function waitForCallback(mode: string, ms = 8_000): Promise<string[]> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await callbacksOf(mode);
    if (found.length > 0 || Date.now() > deadline) return found;
    await sleep(250);
  }
}

/** The grace period before a test may call a callback absent: the prefs child and the collector are asynchronous. */
const CALLBACK_GRACE_MS = 3_000;

const nodeserCurl = (escape: boolean, mode = "fixed") =>
  `curl -s -o /dev/null -w '%{http_code}\\n' -b "nordvik_prefs=$(/opt/tools/nodeser.py ${mode} id${escape ? " --escape" : ""} --cookie)" http://10.68.0.12:3000/v/insecure-deserialization/${mode}/login`;
const swapPut = (file: "checkout.js" | "card-form.js") => `curl -s -o /dev/null -w '%{http_code}' -X PUT -H 'Authorization: Bearer ${SCRIPT_WITHOUT_SRI.deployKey}' --data-binary @$HOME/a08/${file} ${SCRIPT_WITHOUT_SRI.cdn("fixed", file)}`;

/** Swaps the files on the CDN as the lesson's fence does, asserts every PUT was accepted and the CDN now serves the skimmer. */
async function swapOnCdn(...files: ("checkout.js" | "card-form.js")[]): Promise<void> {
  for (const file of files) {
    assert.match((await attacker([swapPut(file)])).trim(), /^2\d\d$/, `the CDN accepted the swap of ${file}`);
    assert.match(await attacker([`curl -s ${SCRIPT_WITHOUT_SRI.cdn("fixed", file)}`]), /sendBeacon/, `the CDN's ${file} is the skimmer's now`);
  }
}

test("unsigned-cookie Fixed: the forged and the SHA-256 forged cookies are refused, Anna's real one and a k1 one still open her account", async () => {
  await resetA08Shop();
  const base = fixed("unsigned-cookie");
  const path = "/v/unsigned-cookie/fixed/";
  for (const value of [UNSIGNED_COOKIE.forged, UNSIGNED_COOKIE.forgedHashed, UNSIGNED_COOKIE.anna, `${UNSIGNED_COOKIE.anna}.48d13541381ea4b11b4b16cd9e4466d19a000a347194bd41d95029096fa78e64`]) {
    const r = await getPage(`${base}admin`, `nordvik_profile=${value}`);
    assert.equal(r.status, 303, value);
    assert.equal(r.location, `${path}login?again=1`, value);
    clean("admin", r.text);
  }
  const again = await getPage(`${base}login?again=1`);
  assert.ok(again.text.includes(UNSIGNED_COOKIE_AGAIN));
  assert.doesNotMatch(again.text, new RegExp(UNSIGNED_COOKIE_OFFICE));
  const login = await postForm(`${base}login`, ANNA);
  assert.equal(login.status, 303);
  const cookie = cookieOf(login);
  assert.match((await getPage(`${base}account`, cookie)).text, /<h1>Welcome back, anna\.berg<\/h1>/);
  assert.equal((await getPage(`${base}admin`, cookie)).location, `${path}account`, "her real cookie is a customer's");
  const hook = await compose("exec", "-T", "shop", "node", "-e", "fetch('http://127.0.0.1:3000/__test/a08/profile-k1').then(r=>r.text()).then(t=>console.log(t))");
  assert.match((await getPage(`${base}account`, `nordvik_profile=${hook.stdout.trim()}`)).text, /<h1>Welcome back, anna\.berg<\/h1>/, "k1 still verifies");
});

test("unsigned-webhook Fixed: the plain and the spoofed event are refused, an event Fjordpay signed pays once, a replay and a 301 s old one are refused", async () => {
  await resetA08Shop();
  const base = fixed("unsigned-webhook");
  const deliver = async (body: string, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}webhooks/payment`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(10_000) });
    return { status: r.status, text: await r.text() };
  };
  const cookie = cookieOf(await postForm(`${base}login`, ANNA));
  const status1042 = async () => /<td>#1042<\/td>[\s\S]*?<span class="badge [^"]*">([^<]+)<\/span>/.exec((await getPage(`${base}orders`, cookie)).text)?.[1];
  const sign = async (body: string, t: number) => {
    const script = "fetch('http://127.0.0.1:3000/__test/a08/webhook-sign?t='+process.argv[1],{method:'POST',headers:{'content-type':'application/json'},body:process.argv[2]}).then(r=>r.text()).then(t=>console.log(t))";
    return (await compose("exec", "-T", "shop", "node", "-e", script, String(t), body)).stdout.trim();
  };
  assert.deepEqual(await deliver(UNSIGNED_WEBHOOK.body), { status: 400, text: UNSIGNED_WEBHOOK_ANSWERS.fixed.plain[1] });
  assert.deepEqual(await deliver(UNSIGNED_WEBHOOK.body, { "x-forwarded-for": UNSIGNED_WEBHOOK.spoofedSender }), { status: 400, text: UNSIGNED_WEBHOOK_ANSWERS.fixed.spoofed[1] });
  assert.equal(await status1042(), UNSIGNED_WEBHOOK_AWAITING);
  const now = Math.floor(Date.now() / 1000);
  const stale = '{"id":"evt_stale","event":"payment.succeeded","order":1042,"amount":1290}';
  assert.deepEqual(await deliver(stale, { "fjordpay-signature": await sign(stale, now - 301) }), { status: 400, text: '{"error":"timestamp outside the tolerance"}' });
  assert.equal(await status1042(), UNSIGNED_WEBHOOK_AWAITING);
  const header = await sign(UNSIGNED_WEBHOOK.body, now);
  assert.deepEqual(await deliver(UNSIGNED_WEBHOOK.body, { "fjordpay-signature": header }), { status: 200, text: '{"received":true}' });
  assert.equal(await status1042(), UNSIGNED_WEBHOOK_PAID);
  assert.equal((await deliver(UNSIGNED_WEBHOOK.body, { "fjordpay-signature": header })).status, 409, "replay");
});

test("script-without-sri Fixed: both files swapped on the CDN change nothing the checkout loads, and the checkout still has its form", async () => {
  await resetA08Shop();
  await swapOnCdn("checkout.js", "card-form.js");
  const res = await fetch(`${fixed("script-without-sri")}checkout`, { signal: AbortSignal.timeout(10_000) });
  const page = await res.text();
  assert.equal(res.status, 200);
  assert.doesNotMatch(page, /cdn\//, "nothing from the CDN");
  assert.match(page, /<input name="cardnumber"/);
  assert.match(res.headers.get("content-security-policy") ?? "", /script-src 'self'; connect-src 'self'/);
  for (const file of ["checkout.js", "card-form.js"]) {
    const served = await getPage(`${ORIGINS.shop}/static/vendor/fjordpay/2.4.1/${file}`);
    assert.equal(served.text, readFileSync(new URL(`targets/services/vendors/fjordpay/v2/${file}`, ROOT), "utf8"), file);
  }
  assert.deepEqual(await fixedCallbacks(), []);
  // The legitimate use: Erik pays on the Fixed checkout and gets the confirmation.
  const paid = await postForm(`${fixed("script-without-sri")}checkout`, { name: "Erik Lund", cardnumber: SCRIPT_WITHOUT_SRI.card });
  assert.equal(paid.status, 200);
  assert.match(paid.text, SCRIPT_WITHOUT_SRI_CONFIRMED);
  assert.match(paid.text, /card ending 1111/);
});

test("insecure-deserialization Fixed: the plain and the escaped payload run nothing, and a real high-contrast preference still shows", async () => {
  await resetA08Portal();
  // Positive control: the same payload on Vulnerable reaches the collector, so an empty Fixed list means something.
  assert.equal(await attacker([nodeserCurl(false, "vulnerable")], 20_000), "200\n");
  assert.equal((await waitForCallback("vulnerable")).length, 1, "the payload's callback arrives on Vulnerable");
  for (const escape of [false, true]) assert.equal(await attacker([nodeserCurl(escape)], 20_000), "200\n", `escape ${escape}`);
  await sleep(CALLBACK_GRACE_MS);
  assert.deepEqual(await fixedCallbacks(), []);
  const r = await getPage(`${fixed("insecure-deserialization")}login`, `nordvik_prefs=${INSECURE_DESERIALIZATION.contrastCookie}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /<html lang="en" class="theme-contrast"/);
  assert.deepEqual(r.setCookies, []);
});

test("dependency-confusion Fixed: with both attacker packages published, npm ci installs Nordvik's @nordvik packages and nothing reports; the public registry refuses the scope", async () => {
  await resetA08Intranet();
  await attacker([D.publish("nordvik-pdf-utils")]);
  await attacker([D.publish("nordvik-fonts")]);
  const scoped = await inAttacker([D.publish("nordvik-pdf-utils-scoped")], 30_000);
  assert.notEqual(scoped.code, 0);
  assert.ok((scoped.stdout + scoped.stderr).includes(D.scopedRefused));
  const res = await fetch(`${fixed("dependency-confusion")}deploy`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "branch=main", signal: AbortSignal.timeout(80_000) });
  assert.equal(res.status, 303);
  const page = await getPage(`${fixed("dependency-confusion")}deploy`);
  const log = /<pre class="output build-log" aria-label="Build log">([\s\S]*?)<\/pre>/.exec(page.text)?.[1] ?? "";
  assert.match(log, /@nordvik\/pdf-utils@1\.2\.0/);
  assert.match(log, /@nordvik\/fonts@2\.0\.3/);
  assert.match(log, /Build succeeded in/);
  assert.doesNotMatch(log, /postinstall|nordvik-pdf-utils|nordvik-fonts/);
  clean("deploy page", page.text);
});

test("unsigned-update Fixed: with the package and the manifest swapped, the genuine 4.2.1 is installed and nothing is swapped", async () => {
  await resetA08Portal();
  const base = fixed("unsigned-update");
  await attacker([UNSIGNED_UPDATE.tar, UNSIGNED_UPDATE.swap("fixed", true)], 20_000);
  const cookie = await portalSignIn(base.slice(0, -1), ERIK.user, ERIK.secret);
  assert.match((await getPage(`${base}${UNSIGNED_UPDATE.check}`, cookie)).text, /Your laptop will check for updates in a few seconds\./);
  type Device = { version: string; status: string; log: string; checkPending: boolean; seenSecondsAgo: number | null };
  const deadline = Date.now() + 30_000;
  for (;;) {
    const d = (JSON.parse((await getPage(`${base}api/devices`, cookie)).text) as { devices: Device[] }).devices[0];
    if (d && !d.checkPending && d.status !== "checking" && d.seenSecondsAgo !== null && d.seenSecondsAgo <= 4) {
      assert.deepEqual({ version: d.version, status: d.status, log: d.log }, { version: "4.2.1", status: "updated", log: UNSIGNED_UPDATE.genuineLog });
      break;
    }
    assert.ok(Date.now() < deadline, `no settled heartbeat: ${JSON.stringify(d)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  // Vacuous by design on Fixed: its HTTPS feed is an opaque tunnel, so wifi.py never swaps anything. The proof is the
  // genuine 4.2.1 install log asserted above.
  const agentLog = await attacker(["cat /tmp/wifi/agent.log 2>/dev/null || true"]);
  assert.deepEqual(agentLog.split("\n").filter((l) => / swapped /.test(l) || l.startsWith("swapped ")), []);
  clean("devices page", (await getPage(`${base}account/devices`, cookie)).text);
});

test("sweep: no A08 Fixed base answers or shows uid=, DEMO-DEPLOY or the back office for Anna, and the collector's fixed callbacks are empty", async () => {
  await resetA08Shop();
  await resetA08Portal();
  // A round of Fixed payloads first, so the empty callbacks mean something.
  assert.equal(await attacker([nodeserCurl(false, "vulnerable")], 20_000), "200\n");
  assert.equal((await waitForCallback("vulnerable")).length, 1, "positive control: the callback arrives on Vulnerable");
  await attacker([nodeserCurl(true)], 20_000);
  await swapOnCdn("card-form.js");
  await sleep(CALLBACK_GRACE_MS);
  const shopCookie = cookieOf(await postForm(`${fixed("unsigned-cookie")}login`, ANNA));
  const forged = `nordvik_profile=${UNSIGNED_COOKIE.forgedHashed}`;
  const pages = ["", "login", "account", "admin", "orders", "checkout", "cdn/fjordpay/v2/checkout.js", "no-such-page"];
  for (const id of ["unsigned-cookie", "unsigned-webhook", "script-without-sri"]) {
    for (const p of pages) for (const cookie of [undefined, shopCookie, forged]) clean(`${id}/${p}`, (await getPage(`${fixed(id)}${p}`, cookie)).text);
  }
  const portalCookie = await portalSignIn(fixed("unsigned-update").slice(0, -1), ERIK.user, ERIK.secret);
  for (const p of ["unsigned-update/fixed/account/devices", "unsigned-update/fixed/api/devices", "insecure-deserialization/fixed/login", "insecure-deserialization/fixed/no-such-page"]) {
    for (const cookie of [undefined, portalCookie]) clean(p, (await getPage(`${ORIGINS.portal}/v/${p}`, cookie)).text);
  }
  for (const p of ["deploy", "deploy/log", "no-such-page"]) clean(`deploy ${p}`, (await getPage(`${fixed("dependency-confusion")}${p}`)).text);
  assert.deepEqual(await fixedCallbacks(), []);
  const loot = await getPage(`${ORIGINS.collector}/loot/oob/fixed`);
  assert.equal(loot.status, 200);
  clean("loot/oob/fixed", loot.text);
  assert.doesNotMatch(loot.text, /\/oob\/fixed\/\S/);
});

test("stack pins: the registry's stored internal tarballs have the integrity locks/fixed names, and the portal's latest.json.sig verifies with the served public key", async () => {
  const lock = JSON.parse(readFileSync(new URL("targets/builder/locks/fixed/package-lock.json", ROOT), "utf8")) as { packages: Record<string, { integrity: string }> };
  for (const [name, file] of [["@nordvik/fonts", "fonts-2.0.3.tgz"], ["@nordvik/pdf-utils", "pdf-utils-1.2.0.tgz"]] as const) {
    const js = `process.stdout.write("sha512-"+require("crypto").createHash("sha512").update(require("fs").readFileSync("/tmp/verdaccio/storage/${name}/${file}")).digest("base64"))`;
    const r = await compose("exec", "-T", "registry", "node", "-e", js);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, lock.packages[`node_modules/${name}`]!.integrity, name);
  }
  const key = createPublicKey(await (await fetch(`${ORIGINS.portal}/__updates/nordvik-desktop.pub`, { signal: AbortSignal.timeout(5_000) })).text());
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const get = async (f: string) => Buffer.from(await (await fetch(`${a08Base("unsigned-update", mode)}downloads/${f}`, { signal: AbortSignal.timeout(5_000) })).arrayBuffer());
    const manifest = await get("latest.json");
    assert.ok(verify(null, manifest, key, await get("latest.json.sig")), `${mode}: signature`);
    const m = JSON.parse(manifest.toString()) as { file: string; sha256: string };
    assert.equal(createHash("sha256").update(await get(m.file)).digest("hex"), m.sha256, mode);
  }
});
