// A02 portal plumbing, against the running stack: no lesson is registered yet, so what can be proved
// here is that the new table exists with the portal's grants, the portal still serves, an A02 path
// that no variant registered is the portal's own 404, and the back office guard is unchanged for the
// existing variants (a01-vertical-admin-api.test.ts is the full proof).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a02Base, forgeJwt, getPage, portalBase, portalSignIn, portalSql, resetA02Portal } from "./helpers.ts";

beforeEach(resetA02Portal);

test("an unregistered A02 path is the portal's 404", async () => {
  for (const path of ["jwt-alg-none/vulnerable/api", "jwt-alg-none/fixed/api/v2/invoices", "random-share-link/naive/share/abcd", "ecb-prefs-cookie/vulnerable/preferences"]) {
    const r = await getPage(`${ORIGINS.portal}/v/${path}`);
    assert.equal(r.status, 404, path);
    assert.match(r.text, /Page not found/, path);
  }
  assert.ok(a02Base("jwt-alg-none", "fixed").endsWith("/v/jwt-alg-none/fixed/"));
});

test("share_links exists, empty, and the portal's role may only read and add rows", async () => {
  assert.equal((await portalSql("SELECT count(*) FROM share_links")).trim(), "0");
  const grants = (await portalSql("SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) FROM information_schema.role_table_grants WHERE grantee = 'portal' AND table_name = 'share_links'")).trim();
  assert.equal(grants, "INSERT,SELECT");
});

test("the back office guard is unchanged for an existing variant", async () => {
  const base = portalBase("vertical-admin-api", "fixed");
  const anna = await portalSignIn(base, "anna.berg", "midsommar-pole-7"); // secret-scan:allow
  const r = await fetch(`${base}/admin`, { redirect: "manual", headers: { cookie: anna } });
  assert.equal(r.status, 303);
  const admin = await portalSignIn(base, "admin", "nordvik-admin-demo-only"); // secret-scan:allow
  assert.equal((await fetch(`${base}/admin`, { redirect: "manual", headers: { cookie: admin } })).status, 200);
});

test("forgeJwt builds header.payload.signature, and an empty signature without a signer", () => {
  const t = forgeJwt({ alg: "none" }, { sub: "x" });
  const [h, p, s] = t.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h!, "base64url").toString()), { alg: "none" });
  assert.deepEqual(JSON.parse(Buffer.from(p!, "base64url").toString()), { sub: "x" });
  assert.equal(s, "");
  assert.equal(forgeJwt({}, {}, () => Buffer.from([1, 2, 3])).split(".")[2], Buffer.from([1, 2, 3]).toString("base64url"));
});
