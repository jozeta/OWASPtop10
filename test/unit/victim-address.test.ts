import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptLocation, MAX_ADDRESS } from "../../presenter/client/victim-address.ts";

const ORIGIN = "http://127.0.0.1:8081";
const msg = (href: unknown, type: unknown = "nordvik:location") => ({ type, href });

test("a Nordvik page's own address is accepted", () => {
  assert.equal(acceptLocation(msg(`${ORIGIN}/v/sqli-auth-bypass/vulnerable/admin`), ORIGIN), `${ORIGIN}/v/sqli-auth-bypass/vulnerable/admin`);
  assert.equal(acceptLocation(msg(`${ORIGIN}/`), ORIGIN), `${ORIGIN}/`);
});

test("anything else is refused", () => {
  const refused: unknown[] = [
    null,
    "nordvik:location",
    msg(`${ORIGIN}/x`, "other"),
    msg(42),
    msg(`${ORIGIN}`), // no path at all
    msg("http://127.0.0.1:80810/v/x"), // a lookalike port
    msg("http://evil.example/v/x"),
    msg(`javascript:alert(1)//${ORIGIN}/`),
    msg(`${ORIGIN}/${"a".repeat(MAX_ADDRESS)}`),
    msg(`${ORIGIN}/x\ny`),
  ];
  for (const m of refused) assert.equal(acceptLocation(m, ORIGIN), null, JSON.stringify(m));
});

test("the limit is 2048 characters", () => {
  assert.equal(MAX_ADDRESS, 2048);
  const longest = `${ORIGIN}/${"a".repeat(MAX_ADDRESS - ORIGIN.length - 1)}`;
  assert.equal(longest.length, MAX_ADDRESS);
  assert.equal(acceptLocation(msg(longest), ORIGIN), longest);
});
