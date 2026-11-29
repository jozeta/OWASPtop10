import { test } from "node:test";
import assert from "node:assert/strict";
import { perspectiveLabel, pointerPlan, stagePlan, typingMs, viewFor } from "../../presenter/client/guide-plan.ts";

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

test("stagePlan: the pointer only goes to the right-hand view", () => {
  const s = (m: ReturnType<typeof stagePlan>) => m.map((x) => `${x.gesture}:${x.spot}`);
  assert.deepEqual(s(stagePlan("victim")), ["click:victim-field", "type:victim-field"]);
  assert.deepEqual(s(stagePlan("victim", true)), ["click:victim-field", "type:victim-field", "click:victim-submit"]);
  for (const w of ["victim-link", "victim-mail", "attacker-web"] as const) assert.deepEqual(s(stagePlan(w)), ["click:address", "type:address"]);
  assert.deepEqual(s(stagePlan("attacker-terminal")), ["click:terminal", "type:terminal"]);
  assert.deepEqual(s(stagePlan("victim-bot")), []);
});

test("viewFor: only a terminal step uses the attacker view", () => {
  assert.equal(viewFor("attacker-terminal"), "attacker");
  for (const w of ["victim", "victim-link", "victim-mail", "victim-bot", "attacker-web"] as const) assert.equal(viewFor(w), "victim");
});

test("a Demo without a terminal step never needs the attacker view", () => {
  const demo = ["victim", "victim-link", "victim-bot", "attacker-web", "victim-mail"] as const;
  assert.ok(demo.every((w) => viewFor(w) === "victim"));
});

test("perspectiveLabel names who acts and where", () => {
  for (const w of ["victim", "victim-link", "victim-mail"] as const) assert.equal(perspectiveLabel(w), "Victim · the browser");
  assert.equal(perspectiveLabel("attacker-terminal"), "Attacker · terminal");
  assert.equal(perspectiveLabel("attacker-web"), "Attacker · web page");
  assert.equal(perspectiveLabel("victim-bot"), "Victim · automatic");
});
