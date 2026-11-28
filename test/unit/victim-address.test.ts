import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptLocation, modePrefix, MAX_ADDRESS } from "../../presenter/client/victim-address.ts";

const ORIGIN = "http://127.0.0.1:8081";
const PREFIX = `${ORIGIN}/v/sqli-auth-bypass/vulnerable/`;
const msg = (href: unknown, type: unknown = "nordvik:location") => ({ type, href });

test("the mode prefix is the frame's /v/<variant>/<mode>/ path on its origin", () => {
  assert.equal(modePrefix(`${ORIGIN}/v/sqli-auth-bypass/vulnerable/login`, ORIGIN), PREFIX);
  assert.equal(modePrefix(`${ORIGIN}/v/sqli-auth-bypass/fixed/admin/orders`, ORIGIN), `${ORIGIN}/v/sqli-auth-bypass/fixed/`);
  assert.equal(modePrefix("http://evil.example/v/a/b/c", ORIGIN), null);
  assert.equal(modePrefix(`${ORIGIN}/static/x`, ORIGIN), null);
});

test("an address in the current mode is accepted", () => {
  assert.equal(acceptLocation(msg(`${PREFIX}admin`), PREFIX), `${PREFIX}admin`);
  assert.equal(acceptLocation(msg(PREFIX), PREFIX), PREFIX);
});

test("anything else is refused, including a late report from the previous mode", () => {
  const refused: unknown[] = [
    null,
    "nordvik:location",
    msg(`${PREFIX}x`, "other"),
    msg(42),
    msg(`${ORIGIN}/v/sqli-auth-bypass/fixed/login`), // the old document, after the switch
    msg(`${ORIGIN}/`),
    msg("http://127.0.0.1:80810/v/sqli-auth-bypass/vulnerable/x"), // a lookalike port
    msg("http://evil.example/v/x"),
    msg(`javascript:alert(1)//${PREFIX}`),
    msg(`${PREFIX}${"a".repeat(MAX_ADDRESS)}`),
    msg(`${PREFIX}x\ny`),
  ];
  for (const m of refused) assert.equal(acceptLocation(m, PREFIX), null, JSON.stringify(m));
});

test("the limit is 2048 characters", () => {
  assert.equal(MAX_ADDRESS, 2048);
  const longest = `${PREFIX}${"a".repeat(MAX_ADDRESS - PREFIX.length)}`;
  assert.equal(longest.length, MAX_ADDRESS);
  assert.equal(acceptLocation(msg(longest), PREFIX), longest);
});
