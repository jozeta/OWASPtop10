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

test("every action has a label for the presenter", () => {
  for (const a of Object.values(VICTIM_ACTIONS)) assert.ok(a.label.length > 0);
});
