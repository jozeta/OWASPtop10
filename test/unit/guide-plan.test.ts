import { test } from "node:test";
import assert from "node:assert/strict";
import { perspectiveLabel, stagePlan, stepAnnouncement, stepWait, stepWaitSeconds, viewFor } from "../../presenter/client/guide-plan.ts";

test("stepAnnouncement: the live region's end of a step, never a doubled stop", () => {
  assert.equal(stepAnnouncement(4, "Done"), "Step 4: Done");
  assert.equal(stepAnnouncement(4, "Done", "8.4."), "Step 4: Done. Look at: 8.4.");
  assert.equal(stepAnnouncement(4, "Done", "is placed."), "Step 4: Done. Look at: is placed.");
  assert.equal(stepAnnouncement(2, "Done", "reports"), "Step 2: Done. Look at: reports.");
  assert.equal(stepAnnouncement(2, "Done", "Thank you!"), "Step 2: Done. Look at: Thank you!");
  assert.equal(stepAnnouncement(3, "That didn't work.", "x"), "Step 3: That didn't work. Look at: x.");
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

test("stepWaitSeconds: reads a step's data-wait, 1 to 60 whole seconds, anything else none", () => {
  assert.equal(stepWaitSeconds("30"), 30);
  assert.equal(stepWaitSeconds("1"), 1);
  assert.equal(stepWaitSeconds("60"), 60);
  for (const bad of [undefined, "", "0", "61", "05", "1.5", "-3", "20s", "1e1"]) assert.equal(stepWaitSeconds(bad), undefined, String(bad));
});

test("stepWait: a step's own seconds replace the stage's default wait; without them the default stays", () => {
  assert.equal(stepWait(undefined, 5000), 5000);
  assert.equal(stepWait(undefined, 8000), 8000);
  assert.equal(stepWait(30, 5000), 30_000);
  assert.equal(stepWait(30, 8000), 30_000);
  assert.equal(stepWait(2, 8000), 2000, "shorter too: the lesson's number is the wait");
});
