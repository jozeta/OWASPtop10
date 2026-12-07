import { test } from "node:test";
import assert from "node:assert/strict";
import { HIGHLIGHT_RETRY_MS, HIGHLIGHT_WAIT_MS, acceptHighlightReply } from "../../presenter/client/victim-highlight.ts";

const r = { x: 1, y: 2, width: 3, height: 4 };

test("acceptHighlightReply takes only its own id, the two answers, a finite rect and a known reason", () => {
  assert.deepEqual(acceptHighlightReply({ type: "nordvik:highlighted", id: "h-1", rect: r }, "h-1"), { type: "nordvik:highlighted", id: "h-1", rect: r });
  assert.deepEqual(acceptHighlightReply({ type: "nordvik:highlight-refused", id: "h-1", reason: "not-found" }, "h-1"), { type: "nordvik:highlight-refused", id: "h-1", reason: "not-found" });
  assert.deepEqual(acceptHighlightReply({ type: "nordvik:highlight-refused", id: "h-1", reason: "bad-message" }, "h-1"), { type: "nordvik:highlight-refused", id: "h-1", reason: "bad-message" });
  for (const bad of [
    null,
    "nordvik:highlighted",
    { type: "nordvik:highlighted", id: "h-2", rect: r },
    { type: "nordvik:highlighted", id: "h-1" },
    { type: "nordvik:highlighted", id: "h-1", rect: "here" },
    { type: "nordvik:highlighted", id: "h-1", rect: { x: Number.POSITIVE_INFINITY, y: 0, width: 1, height: 1 } },
    { type: "nordvik:highlighted", id: "h-1", rect: { x: 0, y: 0, width: 1 } },
    { type: "nordvik:highlight-refused", id: "h-1", reason: "because" },
    { type: "nordvik:highlight-refused", id: "h-1" },
    { type: "nordvik:filled", id: "h-1" },
    { type: "nordvik:snapshot", id: "h-1", html: "<mark>x</mark>" },
  ]) {
    assert.equal(acceptHighlightReply(bad, "h-1"), null, JSON.stringify(bad));
  }
});

test("a highlight's rect is clamped like a fill's (0..10000)", () => {
  assert.deepEqual(acceptHighlightReply({ type: "nordvik:highlighted", id: "h-1", rect: { x: -5, y: 2e6, width: 30, height: 12 } }, "h-1"), { type: "nordvik:highlighted", id: "h-1", rect: { x: 0, y: 10000, width: 30, height: 12 } });
});

test("the stage asks again about every 300 ms for at most 8 s (F8, T11-C1: the A08 update log fills about 5 s after its step)", () => {
  assert.equal(HIGHLIGHT_WAIT_MS, 8000);
  assert.equal(HIGHLIGHT_RETRY_MS, 300);
});
