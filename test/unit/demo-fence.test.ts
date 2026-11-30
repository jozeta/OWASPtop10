import { test } from "node:test";
import assert from "node:assert/strict";
import { demoFence } from "../stack/helpers.ts";

const LESSON = "A10/port-scanning/webhook-test.md";

test("demoFence picks the one Demo fence of a kind that matches a string or a RegExp", async () => {
  assert.equal(await demoFence(LESSON, "attacker-terminal", "sweep.py hosts"), "/opt/tools/sweep.py hosts vulnerable");
  assert.equal(await demoFence(LESSON, "attacker-terminal", /ports naive$/), "/opt/tools/sweep.py ports naive");
  // A global or sticky flag would make RegExp.test stateful across fences; demoFence drops it.
  assert.equal(await demoFence(LESSON, "attacker-terminal", /ports naive$/gy), "/opt/tools/sweep.py ports naive");
});

test("demoFence throws, naming the lesson and the pattern, when no fence or several match", async () => {
  await assert.rejects(demoFence(LESSON, "attacker-terminal", "no such fence"), /webhook-test\.md: expected one attacker-terminal Demo fence matching no such fence, found 0/);
  await assert.rejects(demoFence(LESSON, "attacker-terminal", "sweep.py ports"), /found 2/);
  await assert.rejects(demoFence(LESSON, "victim-mail", "sweep.py"), /found 0/);
});
