import { test } from "node:test";
import assert from "node:assert/strict";
import { pointerPlan, typingMs } from "../../presenter/client/guide-plan.ts";

const show = (moves: ReturnType<typeof pointerPlan>) => moves.map((m) => `${m.gesture}:${m.spot}`);

test("pointerPlan: each kind's spots and gestures", () => {
  assert.deepEqual(show(pointerPlan("attacker-terminal", false)), ["click:send", "type:terminal"]);
  assert.deepEqual(show(pointerPlan("victim-link", true)), ["click:switch", "click:open-link", "move:address"]);
  assert.deepEqual(show(pointerPlan("victim-link", false)), ["click:open-link", "move:address"]);
  assert.deepEqual(show(pointerPlan("victim", false)), ["move:victim-frame", "type:victim-field"]);
  assert.deepEqual(show(pointerPlan("victim", true, true)), ["click:switch", "move:victim-frame", "type:victim-field", "click:victim-submit"]);
  assert.deepEqual(show(pointerPlan("victim-bot", false)), ["click:run", "move:run-status"]);
  assert.deepEqual(show(pointerPlan("attacker-web", false)), ["click:open-attacker", "move:address"]);
  // A mailbox opens like a link: its Open in Victim button is the same kind.
  assert.deepEqual(show(pointerPlan("victim-mail", false)), ["click:open-link", "move:address"]);
  assert.deepEqual(show(pointerPlan("attacker-web", true)), ["click:switch", "click:open-attacker", "move:address"]);
});

test("every move that clicks or types has a bubble", () => {
  for (const where of ["attacker-terminal", "victim-link", "victim", "victim-bot", "attacker-web"] as const) {
    for (const m of pointerPlan(where, true, true)) if (m.gesture !== "move") assert.ok(m.bubble && m.bubble.length > 0, `${where} ${m.spot}`);
  }
});

test("typingMs is 0 with reduced motion and bounded otherwise", () => {
  assert.equal(typingMs("anything", true), 0);
  assert.equal(typingMs("ab", false), 400);
  assert.equal(typingMs("x".repeat(40), false), 1000);
  assert.equal(typingMs("x".repeat(4000), false), 2500);
});
