import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYOUT_KEY, LAYOUTS, readLayout, writeLayout } from "../../presenter/client/pane-layout.ts";

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("the layouts are both panes, the Victim only and the Attacker only", () => {
  assert.deepEqual(LAYOUTS, ["both", "victim", "attacker"]);
  assert.equal(LAYOUT_KEY, "owasptop10.layout");
});

test("a saved layout is read back; anything else, or no storage, is both", () => {
  assert.equal(readLayout(store({ [LAYOUT_KEY]: "attacker" })), "attacker");
  assert.equal(readLayout(store({ [LAYOUT_KEY]: "victim" })), "victim");
  for (const bad of ["", "none", "BOTH", "<img>"]) assert.equal(readLayout(store({ [LAYOUT_KEY]: bad })), "both", bad);
  assert.equal(readLayout(store()), "both");
  assert.equal(readLayout(null), "both");
  const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(readLayout(throwing), "both");
  assert.doesNotThrow(() => writeLayout(throwing, "victim"));
});

test("writing stores the layout", () => {
  const s = store();
  writeLayout(s, "victim");
  assert.equal(s.m.get(LAYOUT_KEY), "victim");
});
