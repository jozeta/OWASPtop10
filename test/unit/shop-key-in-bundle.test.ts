import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { clubScript, validSignature } from "../../targets/shop/src/variants/key-in-bundle/club.ts";
import { CLUB_CONFIG as vulnerableConfig, mode as vulnerable } from "../../targets/shop/src/variants/key-in-bundle/vulnerable.ts";
import { CLUB_CONFIG as naiveConfig, mode as naive } from "../../targets/shop/src/variants/key-in-bundle/naive.ts";
import { CLUB_CONFIG as fixedConfig, mode as fixed } from "../../targets/shop/src/variants/key-in-bundle/fixed.ts";
import { clubPage } from "../../targets/shop/src/views.ts";

// A02 key-in-bundle: the Club signing key, per mode (R8).
const KEY = "DEMO-CLUB-SIGNING-KEY-NOT-REAL"; // secret-scan:allow
const body = Buffer.from('{"member":"anna.berg","points":100000,"reason":"goodwill"}');
const sign = (key: string, raw: Buffer) => createHmac("sha256", key).update(raw).digest("hex");
const member = { id: 2, username: "anna.berg", role: "customer" };
const staff = { id: 1, username: "admin", role: "admin" };

test("validSignature: hex HMAC-SHA256 of the exact body bytes, nothing else", () => {
  assert.equal(validSignature(KEY, body, sign(KEY, body)), true);
  assert.equal(validSignature(KEY, body, sign(KEY, body).toUpperCase()), false, "lower-case hex only");
  assert.equal(validSignature(KEY, body, sign("another-key", body)), false);
  assert.equal(validSignature(KEY, Buffer.from(`${body} `), sign(KEY, body)), false);
  for (const bad of [undefined, "", "abc", "z".repeat(64), sign(KEY, body) + "00"]) assert.equal(validSignature(KEY, body, bad), false, String(bad));
});

test("vulnerable ships the fake key in CLUB_CONFIG and accepts a request signed with it", () => {
  assert.deepEqual(vulnerableConfig, { signingKey: KEY });
  assert.equal(vulnerable.config, vulnerableConfig);
  assert.equal(vulnerable.authorize({ raw: body, signature: sign(KEY, body), user: member }), true);
  assert.equal(vulnerable.authorize({ raw: body, signature: sign("x", body), user: member }), false);
  assert.equal(vulnerable.authorize({ raw: body, signature: undefined, user: staff }), false);
  assert.equal(vulnerable.configApi, undefined);
});

test("naive keeps the key out of CLUB_CONFIG and hands it out from the config API; the guard is the same", () => {
  assert.deepEqual(naiveConfig, {});
  assert.deepEqual(naive.configApi?.(), { signingKey: KEY });
  assert.equal(naive.authorize({ raw: body, signature: sign(KEY, body), user: member }), true);
  assert.equal(naive.authorize({ raw: body, signature: sign("x", body), user: member }), false);
});

test("fixed has no client key and no config route; only staff may change points, signature or not", () => {
  assert.deepEqual(fixedConfig, {});
  assert.equal(fixed.configApi, undefined);
  assert.equal(fixed.authorize({ raw: body, signature: sign(KEY, body), user: member }), false);
  assert.equal(fixed.authorize({ raw: body, signature: undefined, user: member }), false);
  assert.equal(fixed.authorize({ raw: body, signature: undefined, user: staff }), false, "no Origin, no content type");
  const ok = { raw: body, signature: undefined, user: staff, contentType: "application/json", origin: "http://127.0.0.1:8081", host: "127.0.0.1:8081" };
  assert.equal(fixed.authorize(ok), true);
  assert.equal(fixed.authorize({ ...ok, contentType: "application/json; charset=utf-8" }), true);
  assert.equal(fixed.authorize({ ...ok, contentType: "text/plain" }), false, "a form-reachable content type");
  assert.equal(fixed.authorize({ ...ok, contentType: undefined }), false);
  assert.equal(fixed.authorize({ ...ok, origin: "http://127.0.0.1:8091" }), false, "another port is another origin");
  assert.equal(fixed.authorize({ ...ok, origin: undefined }), false);
  assert.equal(fixed.authorize({ ...ok, origin: "null" }), false);
  assert.equal(fixed.authorize({ ...ok, user: member }), false);
  assert.equal(fixed.refusal, "Only Nordvik staff can change points.");
});

test("the served script is the config, inlined, then the shared app; its name is the first 8 hex of its SHA-256", () => {
  const app = readFileSync(new URL("../../targets/shop/src/public/club/app.js", import.meta.url), "utf8");
  const v = clubScript(vulnerableConfig);
  assert.equal(v.source, `const CLUB_CONFIG = {"signingKey":"${KEY}"};\n${app}`);
  assert.equal(v.name, `app.${createHash("sha256").update(v.source).digest("hex").slice(0, 8)}.js`);
  assert.match(v.name, /^app\.[0-9a-f]{8}\.js$/);
  assert.equal(clubScript(naiveConfig).source, `const CLUB_CONFIG = {};\n${app}`);
  assert.notEqual(clubScript(naiveConfig).name, v.name);
  assert.doesNotMatch(clubScript(fixedConfig).source, new RegExp(KEY));
});

test("the Club page shows the member's points and tier, loads its script, and signs out through the shop's own route", () => {
  const nav = { base: "/v/key-in-bundle/vulnerable", user: "anna.berg" };
  const page = clubPage(nav, { name: "Anna Berg", tier: "Gold", points: 104120, vouchers: [] }, { scriptSrc: "club/app.deadbeef.js", logoutAction: "/v/key-in-bundle/vulnerable/logout" });
  assert.match(page, /<script src="club\/app\.deadbeef\.js" defer><\/script>/);
  assert.match(page, /104 120 points/);
  assert.match(page, /action="\/v\/key-in-bundle\/vulnerable\/logout"/);
  assert.doesNotMatch(clubPage(nav, { name: "A", tier: "Gold", points: 1, vouchers: [] }), /<script src="club/);
});
