import { test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITIES, LANDING, landedOn, linkUrl, modeBase, parseRun, RunError } from "../../victim/src/actions.ts";

const base = modeBase(8081, "xss-keylogger", "naive");

test("the mode base is the shop's loopback URL the presenter's browser uses", () => {
  assert.equal(base, "http://127.0.0.1:8081/v/xss-keylogger/naive/");
});

test("erik-follows-link builds its URL under the base, on the login page", () => {
  assert.equal(linkUrl(base, "login?msg=x"), `${base}login?msg=x`);
  assert.equal(linkUrl(base, "login"), `${base}login`);
  // The URL parser encodes what a browser would.
  assert.equal(linkUrl(base, "login?msg=<script src=//127.0.0.1:8091/k.js></script>"), `${base}login?msg=%3Cscript%20src=//127.0.0.1:8091/k.js%3E%3C/script%3E`);
});

test("a path that resolves outside the mode's login page is refused", () => {
  for (const path of ["../vulnerable/login", "../../other/naive/login", "//evil.example/login", "/login", "http://127.0.0.1:8082/v/xss-keylogger/naive/login", "login/../admin", "%2e%2e/vulnerable/login", "loginx", "admin", "http://[bad"]) {
    assert.equal(linkUrl(base, path), null, path);
  }
});

test("the seeded identities are the shop's admin and Erik", () => {
  assert.deepEqual(IDENTITIES["admin"], { user: "admin", password: "nordvik-admin-demo-only" }); // secret-scan:allow
  assert.deepEqual(IDENTITIES["erik.lund"], { user: "erik.lund", password: "lingonberry-2021" }); // secret-scan:allow
});

test("parseRun takes a valid run and refuses everything else", () => {
  assert.deepEqual(parseRun({ action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" }), { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" });
  assert.deepEqual(parseRun({ action: "erik-follows-link", path: "login?msg=hi", variant: "xss-keylogger", mode: "vulnerable" }), {
    action: "erik-follows-link",
    path: "login?msg=hi",
    variant: "xss-keylogger",
    mode: "vulnerable",
  });
  for (const body of [
    null,
    [],
    "admin-reads-support",
    {},
    { action: "admin-reads-support", variant: "sqli-auth-bypass" },
    { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "bogus" },
    { action: "admin-reads-support", variant: "../x", mode: "fixed" },
    { action: "admin-reads-support", variant: "a".repeat(65), mode: "fixed" },
    { action: "admin-reads-support", variant: "Upper", mode: "fixed" },
    { action: "admin-reads-support", path: "login", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", path: "admin", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", path: "login?a=1 b", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", path: 5, variant: "x", mode: "fixed" },
    { action: "constructor", variant: "x", mode: "fixed" },
    { action: "erik-follows-link admin", variant: "x", mode: "fixed" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
});

test("CR1: a sign-in counts only when it lands on the user's own page, never back on login", () => {
  assert.equal(LANDING["admin"], "admin");
  assert.equal(LANDING["erik.lund"], "account");
  assert.equal(landedOn(base, `${base}admin`, "admin"), true);
  assert.equal(landedOn(base, `${base}account?x=1`, "account"), true);
  for (const url of [`${base}login`, `${base}login?msg=x`, `${base}account`, "http://127.0.0.1:8081/v/other/naive/admin", "not a url"]) {
    assert.equal(landedOn(base, url, "admin"), false, url);
  }
});
