import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYOUT_KEY, LAYOUTS, initPaneLayout, layoutFor, readLayout, revealAttacker, revealVictim, stageLayout, writeLayout } from "../../presenter/client/pane-layout.ts";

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

test("the stage's layout: its own view while it owns the panel, the remembered one otherwise", () => {
  assert.equal(layoutFor("victim", "both"), "victim");
  assert.equal(layoutFor("attacker", "victim"), "attacker");
  assert.equal(layoutFor(null, "attacker"), "attacker");
  assert.equal(layoutFor(null, "both"), "both");
});

test("the stage's layout is never remembered", () => {
  // A minimal panel: data-layout, two panes and the terminal frame.
  const attrs = (init: Record<string, string> = {}) => {
    const a = new Map(Object.entries(init));
    return {
      a,
      getAttribute: (k: string) => a.get(k) ?? null,
      removeAttribute: (k: string) => void a.delete(k),
      toggleAttribute: (k: string, on: boolean) => void (on ? a.set(k, "") : a.delete(k)),
    };
  };
  const victimPane = attrs();
  const attackerPane = attrs();
  const term = Object.defineProperty(Object.assign(attrs({ src: "about:blank" }), { dataset: { src: "http://terminal/" } }), "src", {
    set(v: string) {
      term.a.set("src", v);
    },
  });
  const parts: Record<string, unknown> = { ".pane-victim": victimPane, ".pane-attacker": attackerPane, "iframe[data-terminal][data-src]": term };
  const panel = { dataset: {} as Record<string, string>, querySelectorAll: () => [], querySelector: (sel: string) => parts[sel] ?? null };
  const g = globalThis as { document?: unknown };
  const before = g.document;
  g.document = { querySelector: (sel: string) => (sel === ".victim-panel" ? panel : null) };
  try {
    const s = store({ [LAYOUT_KEY]: "both" });
    let writes = 0;
    const spy = { getItem: s.getItem, setItem: (k: string, v: string) => { writes += 1; s.setItem(k, v); } };
    initPaneLayout(spy);
    assert.equal(panel.dataset["layout"], "both");
    stageLayout("victim");
    assert.equal(panel.dataset["layout"], "victim");
    // The stage connects the terminal and never disconnects it: the pane not shown is only inert.
    assert.equal(term.a.get("src"), "http://terminal/");
    assert.equal(attackerPane.a.has("inert"), true);
    assert.equal(victimPane.a.has("inert"), false);
    // While the stage owns the panel, Send and Open in Victim don't change it.
    revealVictim();
    stageLayout("attacker");
    revealAttacker();
    assert.equal(panel.dataset["layout"], "attacker");
    assert.equal(term.a.get("src"), "http://terminal/");
    assert.equal(victimPane.a.has("inert"), true);
    stageLayout("victim");
    assert.equal(term.a.get("src"), "http://terminal/", "the victim view keeps the terminal connected");
    stageLayout(null);
    assert.equal(victimPane.a.has("inert") || attackerPane.a.has("inert"), false);
    assert.equal(panel.dataset["layout"], "both");
    assert.equal(s.m.get(LAYOUT_KEY), "both");
    assert.equal(writes, 0);
  } finally {
    g.document = before;
  }
});
