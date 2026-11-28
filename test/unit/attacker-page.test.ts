import { test } from "node:test";
import assert from "node:assert/strict";
import { attackerPageUrl } from "../../presenter/client/attacker-page.ts";

const COLLECTOR = "http://127.0.0.1:8091";

test("an attacker-web fence opens <collector>/<text>/<mode>", () => {
  assert.equal(attackerPageUrl("csrf/refund", COLLECTOR, "naive"), "http://127.0.0.1:8091/csrf/refund/naive");
  assert.equal(attackerPageUrl("phish/portal", COLLECTOR, "fixed"), "http://127.0.0.1:8091/phish/portal/fixed");
});

test("anything that could leave the attacker's pages is refused", () => {
  for (const text of ["csrf/refund?x=//evil", "csrf/../x", "/csrf/refund", "//evil/csrf/x", "http://evil/csrf/x", "csrf/Refund", "loot/x", "csrf/refund#x", " csrf/refund", "csrf/refund\n", ""]) {
    assert.equal(attackerPageUrl(text, COLLECTOR, "naive"), null, JSON.stringify(text));
  }
  // The mode comes from the page, but is checked too: it must be one plain segment.
  for (const mode of ["", "../x", "naive?x", "naive/x", "Naive"]) assert.equal(attackerPageUrl("csrf/refund", COLLECTOR, mode), null, JSON.stringify(mode));
  // An origin that isn't one (a trailing path, userinfo) builds nothing.
  for (const origin of ["", "http://127.0.0.1:8091/", "http://127.0.0.1:8091/x", "http://a@127.0.0.1:8091", "not a url"]) {
    assert.equal(attackerPageUrl("csrf/refund", origin, "naive"), null, JSON.stringify(origin));
  }
});
