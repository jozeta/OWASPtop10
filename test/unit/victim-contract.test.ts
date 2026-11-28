import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVictimCommand, VictimCommandError, VICTIM_ACTIONS } from "../../packages/trace/src/victim.ts";

test("an action without a path parses to just the action", () => {
  assert.deepEqual(parseVictimCommand("admin-reads-support"), { action: "admin-reads-support" });
});

test("an action with an allowed path keeps it", () => {
  assert.deepEqual(parseVictimCommand("erik-follows-link login?msg=hi"), { action: "erik-follows-link", path: "login?msg=hi" });
  assert.deepEqual(parseVictimCommand("erik-follows-link login"), { action: "erik-follows-link", path: "login" });
});

test("anything else is refused", () => {
  for (const text of [
    "admin-reads-support login",
    "erik-follows-link /login",
    "erik-follows-link login?a=1&b=2",
    "erik-follows-link admin",
    "erik-follows-link",
    "erik-follows-link login#x",
    "rm -rf",
    "",
    "constructor",
  ]) {
    assert.throws(() => parseVictimCommand(text), VictimCommandError, JSON.stringify(text));
  }
});

test("the portal actions take an attacker page or a portal login link", () => {
  assert.deepEqual(parseVictimCommand("erik-opens-attacker-page csrf/refund"), { action: "erik-opens-attacker-page", path: "csrf/refund" });
  assert.deepEqual(parseVictimCommand("erik-follows-portal-link login?next=//127.0.0.1:8091/phish/portal/naive"), {
    action: "erik-follows-portal-link",
    path: "login?next=//127.0.0.1:8091/phish/portal/naive",
  });
  for (const text of [
    "erik-opens-attacker-page phish/portal",
    "erik-opens-attacker-page csrf/../x",
    "erik-opens-attacker-page csrf/refund/fixed",
    "erik-opens-attacker-page //evil.example/csrf/x",
    "erik-opens-attacker-page",
    "erik-follows-portal-link login?next=a&b=c",
    "erik-follows-portal-link login",
    "erik-follows-portal-link login?next=x#y",
    "erik-follows-portal-link admin?next=x",
  ]) {
    assert.throws(() => parseVictimCommand(text), VictimCommandError, JSON.stringify(text));
  }
});

test("a portal login link's next is at most 500 characters", () => {
  const next = (n: number) => `erik-follows-portal-link login?next=${"a".repeat(n)}`;
  assert.deepEqual(parseVictimCommand(next(500)), { action: "erik-follows-portal-link", path: `login?next=${"a".repeat(500)}` });
  assert.throws(() => parseVictimCommand(next(501)), VictimCommandError);
  assert.throws(() => parseVictimCommand(next(0)), VictimCommandError);
});

test("every action names its target", () => {
  assert.equal(VICTIM_ACTIONS["admin-reads-support"].target, "shop");
  assert.equal(VICTIM_ACTIONS["erik-follows-link"].target, "shop");
  assert.equal(VICTIM_ACTIONS["erik-opens-attacker-page"].target, "portal");
  assert.equal(VICTIM_ACTIONS["erik-follows-portal-link"].target, "portal");
});

test("every action has a label for the presenter", () => {
  for (const a of Object.values(VICTIM_ACTIONS)) assert.ok(a.label.length > 0);
});
