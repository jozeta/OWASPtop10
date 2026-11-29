import { test } from "node:test";
import assert from "node:assert/strict";
import { FILL_REASONS, acceptFillReply, fillAnswerTimeoutMs, fillReasonText, pageRect } from "../../presenter/client/victim-fill.ts";

const r = { x: 1, y: 2, width: 3, height: 4 };

test("acceptFillReply takes only well-formed replies with the expected id", () => {
  assert.deepEqual(acceptFillReply({ type: "nordvik:filling", id: "g-1", field: r, submit: null }, "g-1"), { type: "nordvik:filling", id: "g-1", field: r, submit: null });
  assert.deepEqual(acceptFillReply({ type: "nordvik:filling", id: "g-1", field: r, submit: r }, "g-1")?.type, "nordvik:filling");
  assert.deepEqual(acceptFillReply({ type: "nordvik:filled", id: "g-1" }, "g-1"), { type: "nordvik:filled", id: "g-1" });
  assert.deepEqual(acceptFillReply({ type: "nordvik:fill-refused", id: "g-1", reason: "no-field" }, "g-1"), { type: "nordvik:fill-refused", id: "g-1", reason: "no-field" });
  for (const bad of [
    null,
    "nordvik:filled",
    { type: "nordvik:filled", id: "g-2" },
    { type: "nordvik:other", id: "g-1" },
    { type: "nordvik:fill-refused", id: "g-1", reason: "because" },
    { type: "nordvik:fill-refused", id: "g-1", reason: "no-answer" },
    { type: "nordvik:filling", id: "g-1", field: { x: Number.NaN, y: 0, width: 1, height: 1 }, submit: null },
    { type: "nordvik:filling", id: "g-1", field: "here", submit: null },
    { type: "nordvik:filling", id: "g-1", field: r, submit: "there" },
  ]) {
    assert.equal(acceptFillReply(bad, "g-1"), null, JSON.stringify(bad));
  }
});

test("a reply's rects are clamped to 0..10000", () => {
  const out = acceptFillReply({ type: "nordvik:filling", id: "g-1", field: { x: -50, y: 1e9, width: 20, height: 5 }, submit: null }, "g-1");
  assert.deepEqual(out, { type: "nordvik:filling", id: "g-1", field: { x: 0, y: 10000, width: 20, height: 5 }, submit: null });
});

test("fillReasonText has a fixed sentence for every reason", () => {
  for (const reason of FILL_REASONS) {
    const t = fillReasonText(reason);
    assert.ok(t.startsWith("Not typed: "), reason);
    assert.equal(fillReasonText(reason), t);
  }
  assert.equal(fillReasonText("no-field"), "Not typed: that page has no such field.");
  assert.equal(new Set(FILL_REASONS.map(fillReasonText)).size, FILL_REASONS.length);
});

test("pageRect puts a frame-relative rect on the page, clamped to the frame", () => {
  const frame = { x: 500, y: 100, width: 400, height: 300 };
  assert.deepEqual(pageRect(frame, { x: 10, y: 20, width: 100, height: 30 }), { x: 510, y: 120, width: 100, height: 30 });
  // Past the frame's right and bottom edges: cut to the frame.
  assert.deepEqual(pageRect(frame, { x: 350, y: 290, width: 100, height: 30 }), { x: 850, y: 390, width: 50, height: 10 });
});

test("a superseded refusal is accepted, and its sentence is quiet: it does not say the page failed to answer", () => {
  assert.deepEqual(acceptFillReply({ type: "nordvik:fill-refused", id: "g-1", reason: "superseded" }, "g-1"), { type: "nordvik:fill-refused", id: "g-1", reason: "superseded" });
  assert.ok(FILL_REASONS.includes("superseded"));
  assert.doesNotMatch(fillReasonText("superseded"), /answer/);
  assert.equal(fillReasonText("superseded"), "Not typed: a newer request replaced it.");
});

test("guide.ts turns every fill refusal, superseded included, into a failed step with its sentence (never a silent end that could block Next)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../presenter/client/guide.ts", import.meta.url), "utf8");
  assert.match(src, /if \(!r\.ok\) return fail\(fillReasonText\(r\.reason\)\);/);
  assert.doesNotMatch(src, /superseded"\s*\?\s*null/);
});

test("the answer timeout covers the delays and the submit delay", () => {
  assert.equal(fillAnswerTimeoutMs({ ms: 600 }), 3600);
  assert.equal(fillAnswerTimeoutMs({}), 3000);
  assert.equal(fillAnswerTimeoutMs({ ms: 600, delays: [1550, 110, 120] }), 1780 + 3000, "delays replace ms");
  assert.equal(fillAnswerTimeoutMs({ delays: [1550, 110], submitDelay: 1100 }), 1660 + 1100 + 3000);
  assert.equal(fillAnswerTimeoutMs({ ms: 0, submitDelay: 400 }), 3400);
});
