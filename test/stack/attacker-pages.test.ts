import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { ORIGINS, clearCollector, collectorLog, inAttacker } from "./helpers.ts";

// The attacker's pages on the collector (attacker/collector.py, attacker/pages), published on 8091:
// the CSRF decoys and the phishing look-alike of the A01 lessons, and ffuf with its wordlists.

const collector = new URL(ORIGINS.collector);
const get = (path: string, init: RequestInit = {}) => fetch(`${ORIGINS.collector}${path}`, { redirect: "manual", ...init, signal: AbortSignal.timeout(10_000) });

/** A raw GET, so the path goes out exactly as written (fetch normalises `..`). */
function raw(path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: collector.hostname, port: collector.port, path, headers: { host: collector.host }, timeout: 10_000 }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, headers: res.headers });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

beforeEach(clearCollector);

test("an attacker page is served for a known page and mode, with the portal's mode base", async () => {
  const res = await get("/csrf/refund/naive");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'none'; script-src 'self'; style-src 'self' http:\/\/127\.0\.0\.1:8082; font-src data:; img-src 'self' http:\/\/127\.0\.0\.1:8082; form-action 'self' http:\/\/127\.0\.0\.1:8082; frame-src 'self' http:\/\/127\.0\.0\.1:8082; base-uri 'none'(?:,|$)/);
  const page = await res.text();
  assert.ok(page.includes('action="http://127.0.0.1:8082/v/csrf-auto-post/naive/account/refund"'), "the mode's refund URL");
  assert.ok(page.includes(`data-presenter-origin="${ORIGINS.presenter}"`), "the presenter's origin");
  assert.doesNotMatch(page, /\{\{/, "every placeholder replaced");
  assert.match(await collectorLog(), /GET \/csrf\/refund\/naive$/m, "logged like any request");

  const phish = await (await get("/phish/portal/fixed")).text();
  assert.ok(phish.includes('href="http://127.0.0.1:8082/static/nordvik.css"'), "hotlinks the real portal's stylesheet");
  assert.ok(phish.includes('action="fixed"'), "posts to itself");
  const einvoice = await (await get("/csrf/einvoice/vulnerable")).text();
  assert.ok(einvoice.includes('src="http://127.0.0.1:8082/v/csrf-get/vulnerable/account/einvoice?email=billing@nordvik-outlet.example"'));
  const sharing = await (await get("/csrf/sharing-notoken/fixed")).text();
  assert.ok(sharing.includes('action="http://127.0.0.1:8082/v/csrf-token-unchecked/fixed/account/sharing"'));

  for (const script of ["/pages/autosubmit.js", "/pages/frame.js"]) {
    const js = await get(script);
    assert.equal(js.status, 200, script);
    assert.match(js.headers.get("content-type") ?? "", /^text\/javascript/, script);
  }
});

test("unknown pages, modes and traversal attempts are 404", async () => {
  // The gateway itself refuses a path that climbs above the root (400); the collector behind it 404s
  // the same raw path.
  const traversal = "/csrf/..%2f..%2fetc%2fpasswd/vulnerable";
  assert.ok([400, 404].includes((await raw(traversal)).status), `${traversal} through the gateway`);
  const direct = await inAttacker([`curl -s --path-as-is -o /dev/null -w '%{http_code}' 'http://10.68.0.20:8000${traversal}'`]);
  assert.equal(direct.stdout, "404", `${traversal} at the collector`);
  for (const path of [
    "/csrf/nope/vulnerable",
    "/csrf/refund/admin",
    "/csrf/..%2fcollector.py/vulnerable",
    "/csrf/refund",
    "/csrf/refund/naive/x",
    "/phish/einvoice/vulnerable",
    "/csrf/portal/vulnerable",
    "/pages/csrf-refund.html",
    "/pages/../collector.py",
    "/pages/nope.js",
  ]) {
    assert.equal((await raw(path)).status, 404, path);
  }
});

test("attacker pages may be framed by the presenter, the loot page by nobody", async () => {
  for (const path of ["/csrf/refund/vulnerable", "/phish/portal/naive", "/csrf/nope/vulnerable"]) {
    const csp = String((await raw(path)).headers["content-security-policy"] ?? "");
    assert.match(csp, new RegExp(`frame-ancestors ${ORIGINS.presenter.replaceAll(".", "\\.")}(?![\\w:])`), path);
    assert.doesNotMatch(csp, /frame-ancestors 'none'/, path);
  }
  // nginx merges the slashes before it picks a location: the page itself, framable, or a 404 is fine.
  const doubled = await raw("//csrf/refund/vulnerable");
  if (doubled.status !== 404) {
    assert.equal(doubled.status, 200, "//csrf/refund/vulnerable");
    assert.match(String(doubled.headers["content-security-policy"] ?? ""), new RegExp(`frame-ancestors ${ORIGINS.presenter.replaceAll(".", "\\.")}(?![\\w:])`), "//csrf/refund/vulnerable");
  }
  // An encoded climb out of /csrf/ to the log is not an attacker page: nobody may frame it.
  for (const path of ["/", "/log.txt", "/k.js", "/pages/frame.js", "/csrfx/refund/vulnerable", "/x/csrf/refund/vulnerable", "/csrf/%2e%2e/log.txt"]) {
    const csp = String((await raw(path)).headers["content-security-policy"] ?? "");
    assert.match(csp, /frame-ancestors 'none'/, path);
    assert.doesNotMatch(csp, /frame-ancestors http/, path);
  }
});

test("a phishing post is logged and sent back to the real portal", async () => {
  const res = await get("/phish/portal/vulnerable", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "customer=erik.lund&secret=x",
  });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "http://127.0.0.1:8082/v/open-redirect/vulnerable/invoices");
  assert.match(await collectorLog(), /POST \/phish\/portal\/vulnerable customer=erik\.lund&secret=x$/m);
  assert.equal((await get("/phish/portal/admin", { method: "POST", body: "a=b" })).status, 404, "unknown mode");
  assert.equal((await get("/csrf/refund/vulnerable", { method: "POST", body: "a=b" })).status, 404, "only the phishing page takes a post");
});

test("ffuf and the wordlists are on the attacker box", async () => {
  const r = await inAttacker(["ffuf -V && wc -l /opt/wordlists/months-2021.txt && wc -l < /opt/wordlists/common-paths.txt && stat -c %a /opt/wordlists /opt/wordlists/months-2021.txt /opt/pages /opt/pages/frame.js"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /ffuf version/i);
  assert.match(r.stdout, /^12 \/opt\/wordlists\/months-2021\.txt$/m);
  const lines = r.stdout.trim().split("\n");
  assert.ok(Number(lines.at(-5)) >= 50, `common-paths has about 60 entries (${lines.at(-5)})`);
  assert.deepEqual(lines.slice(-4), ["555", "444", "555", "444"], "read-only pages and wordlists");
});

// A07 session fixation: pages that only redirect (no file), after logging or tossing a session id.
const PORTAL_SID = "a7".repeat(32);
const SSO_SID = "fixatedbyattacker7a7a7a7a7a7a7a7";

test("a chosen-sid link sends Erik to the portal with the attacker's sid", async () => {
  const res = await get("/phish/portal-sid/naive");
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), `${ORIGINS.portal}/v/session-id-in-url/naive/login?sid=${PORTAL_SID}`);
  assert.equal(res.headers.get("set-cookie"), null, "no cookie for the portal");
  const log = await collectorLog();
  assert.match(log, /GET \/phish\/portal-sid\/naive$/m);
  assert.match(log, new RegExp(`fixation: sid=${PORTAL_SID}$`, "m"));
});

test("a chosen SSO cookie is tossed for the intranet's mode path", async () => {
  const res = await get("/phish/sso/fixed");
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("set-cookie"), `NORDVIK_SSO=${SSO_SID}; Path=/v/session-fixation/fixed/; SameSite=Lax`);
  assert.equal(res.headers.get("location"), `${ORIGINS.intranet}/v/session-fixation/fixed/sso/login`);
  assert.match(String((await raw("/phish/sso/fixed")).headers["content-security-policy"] ?? ""), new RegExp(`frame-ancestors ${ORIGINS.presenter.replaceAll(".", "\\.")}(?![\\w:])`), "opens in the Victim pane");
  assert.match(await collectorLog(), new RegExp(`fixation: NORDVIK_SSO=${SSO_SID}$`, "m"));
});

test("unknown pages and modes stay 404", async () => {
  for (const path of ["/phish/sso/admin", "/phish/sso-x/naive", "/phish/portal-sid/naive/x", "/phish/portal-sid-issued/x", "/csrf/sso/naive"]) {
    assert.equal((await raw(path)).status, 404, path);
  }
  assert.equal((await get("/phish/sso/naive", { method: "POST", body: "a=b" })).status, 404, "the redirect pages take no post");
  assert.doesNotMatch(await collectorLog(), /fixation:/, "nothing logged as a fixation");
});

test("the portal's issued page logs the sid the portal issued", async () => {
  const sid = await get("/phish/portal-sid-issued/vulnerable");
  assert.equal(sid.status, 303);
  const issued = /[?&]sid=([0-9a-f]{64})$/.exec(sid.headers.get("location") ?? "")?.[1];
  assert.ok(issued && issued !== PORTAL_SID, "a sid the portal issued");
  assert.equal(sid.headers.get("location"), `${ORIGINS.portal}/v/session-id-in-url/vulnerable/login?sid=${issued}`);
  assert.match(await collectorLog(), new RegExp(`fixation: sid=${issued}$`, "m"));
});

test("the intranet's issued page tosses and logs an id the intranet issued", async () => {
  const sso = await get("/phish/sso-issued/vulnerable");
  assert.equal(sso.status, 303);
  const cookie = /^NORDVIK_SSO=([A-Za-z0-9,-]{22,128}); Path=\/v\/session-fixation\/vulnerable\/; SameSite=Lax$/.exec(sso.headers.get("set-cookie") ?? "")?.[1];
  assert.ok(cookie && cookie !== SSO_SID, "an id the intranet issued");
  assert.equal(sso.headers.get("location"), `${ORIGINS.intranet}/v/session-fixation/vulnerable/sso/login`);
  assert.match(await collectorLog(), new RegExp(`fixation: NORDVIK_SSO=${cookie}$`, "m"));
  // A real session of that mode: the intranet takes it back even in strict mode.
  const naive = await get("/phish/sso-issued/naive");
  const id = /^NORDVIK_SSO=([A-Za-z0-9,-]{22,128});/.exec(naive.headers.get("set-cookie") ?? "")?.[1];
  assert.ok(id, naive.headers.get("set-cookie") ?? "no cookie");
  const login = await fetch(`${ORIGINS.intranet}/v/session-fixation/naive/sso/login`, { headers: { cookie: `NORDVIK_SSO=${id}` }, redirect: "manual" });
  assert.equal(login.status, 200);
  assert.deepEqual(login.headers.getSetCookie(), [], "strict mode keeps an id it issued");
});

test("an issued page without a target id is a plain 502 and logs no fixation", async () => {
  // The session-id-in-url lesson's Fixed mode keeps its session in a cookie, so it never issues a
  // sid: the portal answers its sign-in, but with no sid in a Location for the collector to pass on.
  const signIn = await fetch(`${ORIGINS.portal}/v/session-id-in-url/fixed/login`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  assert.ok(signIn.status < 500, `the portal answers (${signIn.status})`);
  assert.doesNotMatch(signIn.headers.get("location") ?? "", /[?&]sid=/, "Fixed issues no sid in a link");
  const res = await get("/phish/portal-sid-issued/fixed");
  assert.equal(res.status, 502);
  assert.equal(await res.text(), "The page could not be loaded.");
  assert.doesNotMatch(await collectorLog(), /fixation:/);
});

test("hydra and the A07 wordlists are on the attacker box", async () => {
  const r = await inAttacker(["hydra -h | head -1 && wc -l < /opt/wordlists/codes-3.txt && stat -c %a /opt/wordlists/fjallgear-leak.txt"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Hydra/);
  assert.deepEqual(r.stdout.trim().split("\n").slice(-2), ["1000", "444"]);
});
