import { test } from "node:test";
import assert from "node:assert/strict";
import { perspectiveLabel, stagePlan, viewFor } from "../../presenter/client/guide-plan.ts";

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
