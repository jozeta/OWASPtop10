// The A08 stand-ins as their neighbours see them. vendors (R10): Fjordpay's CDN at Host cdn.fjordpay.example on
// 10.68.0.18:80 refuses a PUT without Fjordpay's deploy key, to any path but its six, or over 64 KiB; the public npm
// registry (dependency-confusion) answers npm's own requests within the lab's bounds; its reset and its request count answer on loopback
// only, its /healthz on its network address too (the presenter's probe).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { VENDORS_RESET, closeTraceCursors, compose, inAttacker, requireServices, resetA08Shop } from "./helpers.ts";
import { SCRIPT_WITHOUT_SRI } from "./a08-payloads.ts";

before(() => requireServices(["vendors"]));
beforeEach(resetA08Shop);
afterEach(closeTraceCursors);

/** `curl` from the attacker box: the status code, then the body. */
async function curl(args: string): Promise<{ status: number; body: string }> {
  const r = await inAttacker([`curl -s -o /tmp/vendors-body -w '%{http_code}' ${args}; echo; cat /tmp/vendors-body; rm -f /tmp/vendors-body`], 10_000);
  assert.equal(r.code, 0, r.stderr);
  const nl = r.stdout.indexOf("\n");
  return { status: Number(r.stdout.slice(0, nl)), body: r.stdout.slice(nl + 1) };
}
const KEY = `-H 'Authorization: Bearer ${SCRIPT_WITHOUT_SRI.deployKey}'`;
const CHECKOUT = SCRIPT_WITHOUT_SRI.cdn("vulnerable", "checkout.js");

test("vendors: the CDN's six files answer by their name, and a GET of anything else is a 404", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    for (const file of ["checkout.js", "card-form.js"] as const) {
      const r = await curl(SCRIPT_WITHOUT_SRI.cdn(mode, file));
      assert.equal(r.status, 200, `${mode} ${file}`);
      assert.match(r.body, /^\/\*! Fjordpay (Checkout|Card Form) 2\.4\.1 /);
    }
  }
  for (const url of ["http://cdn.fjordpay.example/vulnerable/fjordpay/v2/", "http://cdn.fjordpay.example/fjordpay/v2/checkout.js", "http://10.68.0.18/vulnerable/fjordpay/v2/checkout.js"]) {
    assert.equal((await curl(url)).status, 404, url);
  }
});

test("vendors refuses a PUT without the key, with another one, to another path, over 64 KiB, or empty; nothing changes", async () => {
  for (const auth of ["", "-H 'Authorization: Bearer DEMO-SOMEONE-ELSE'"]) {
    const r = await curl(`-X PUT ${auth} --data-binary 'x' ${CHECKOUT}`);
    assert.equal(r.status, 401, auth);
  }
  for (const url of ["http://cdn.fjordpay.example/vulnerable/fjordpay/v2/skim.js", "http://cdn.fjordpay.example/vulnerable/other/checkout.js", "http://10.68.0.18/vulnerable/fjordpay/v2/checkout.js"]) {
    assert.equal((await curl(`-X PUT ${KEY} --data-binary 'x' ${url}`)).status, 404, url);
  }
  const big = await curl(`-X PUT ${KEY} --data-binary @<(head -c 65537 /dev/zero | tr '\\0' 'a') ${CHECKOUT}`);
  assert.equal(big.status, 413);
  assert.equal((await curl(`-X PUT ${KEY} --data-binary '' ${CHECKOUT}`)).status, 400);
  // With the key, but from another address on nordvik (the portal, where the prefs payloads' pivot would come from).
  // node:http, since fetch does not send a Host header of its own choosing.
  const other = await compose("exec", "-T", "portal", "node", "-e", `require("http").request({host:"10.68.0.18",port:80,path:"/vulnerable/fjordpay/v2/checkout.js",method:"PUT",headers:{host:"cdn.fjordpay.example",authorization:"Bearer ${SCRIPT_WITHOUT_SRI.deployKey}"}},(r)=>console.log(r.statusCode)).end("x")`);
  assert.equal(other.stdout.trim(), "403", other.stderr);
  assert.match((await curl(CHECKOUT)).body, /^\/\*! Fjordpay Checkout 2\.4\.1 /, "the file is still Fjordpay's");
});

test("vendors: the public npm registry (dependency-confusion) at registry.npmjs.example: Not found, the token, @nordvik, the size bound, publish documents only, and only on its own name", async () => {
  const npm = "http://registry.npmjs.example";
  const token = "-H 'Authorization: Bearer DEMO-NPM-TOKEN-NOT-REAL'"; // secret-scan:allow
  assert.deepEqual(await curl(`${npm}/nordvik-pdf-utils`), { status: 404, body: '{"error":"Not found"}\n' });
  assert.equal((await curl(`-X PUT -H 'Content-Type: application/json' --data-binary '{}' ${npm}/nordvik-pdf-utils`)).status, 401, "no token");
  assert.equal((await curl(`-X PUT ${token} -H 'Content-Type: application/json' --data-binary '{}' ${npm}/nordvik-pdf-utils`)).status, 400, "not a publish document");
  const scoped = await curl(`-X PUT ${token} -H 'Content-Type: application/json' --data-binary '{}' ${npm}/@nordvik%2fpdf-utils`);
  assert.equal(scoped.status, 403);
  assert.ok(scoped.body.includes('You do not have permission to publish \\"@nordvik/pdf-utils\\"'), scoped.body);
  const big = await curl(`-X PUT ${token} -H 'Content-Type: application/json' --data-binary @<(head -c 600000 /dev/zero | tr '\\0' a) ${npm}/nordvik-pdf-utils`);
  assert.equal(big.status, 413, "over 512 KiB");
  assert.equal((await curl(`-X DELETE ${token} ${npm}/nordvik-pdf-utils`)).status, 405);
  // The CDN's host serves no npm route, and the npm host none of the CDN's files.
  assert.equal((await curl("-H 'Host: cdn.fjordpay.example' http://10.68.0.18/nordvik-pdf-utils")).status, 404);
  assert.equal((await curl(`${npm}/vulnerable/fjordpay/v2/checkout.js`)).status, 404);
});

test("vendors: /__reset and /__count answer on its loopback listener only; /healthz on the network address too", async () => {
  assert.equal((await curl("-X POST http://10.68.0.18/__reset")).status, 404);
  assert.equal((await curl("-X POST -H 'Host: cdn.fjordpay.example' http://10.68.0.18/__reset")).status, 404);
  assert.equal((await curl("http://10.68.0.18/__count")).status, 404);
  const count = async () => Number((await compose("exec", "-T", "vendors", "node", "-e", "fetch('http://127.0.0.1:80/__count').then(r=>r.text()).then(t=>console.log(t))")).stdout.trim());
  const before = await count();
  const health = await curl("http://10.68.0.18/healthz");
  assert.deepEqual([health.status, health.body], [200, "ok"]);
  assert.equal(await count(), before, "the presenter's probe of /healthz is not a request a test counts");
  const r = await compose("exec", "-T", "vendors", "node", "-e", `fetch(${JSON.stringify(VENDORS_RESET)},{method:'POST'}).then(r=>r.text()).then(t=>console.log(t))`);
  assert.equal(r.stdout.trim(), "ok");
});
