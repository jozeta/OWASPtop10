// The presenter channel's protocol: parseChannelMessage accepts exactly the three message shapes with bounded
// values, and refuses anything else (null), so nothing a page or a window posts can carry more than it says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNEL, MAX_STAGE_STEPS, STALE_MS, STATE_EVERY_MS, parseChannelMessage } from "../../presenter/client/presenter-channel.ts";
import { PAGE_FORM } from "../../presenter/shared/page-id.ts";
import { SNAPSHOT_PAGE } from "../../presenter/src/snapshot.ts";

const PAGE = "page-0f8fad5b-d9cb-469f-a165-70867728950e";

const stage = (over: Record<string, unknown> = {}) => ({ index: 0, total: 5, part: "attack", status: "todo", busy: false, ...over });
const state = (over: Record<string, unknown> = {}) => ({
  v: 1,
  type: "state",
  page: PAGE,
  visible: true,
  lesson: "path-traversal",
  step: 2,
  mode: "vulnerable",
  stage: stage(),
  at: 1765000000000,
  ...over,
});
const command = (over: Record<string, unknown> = {}) => ({ v: 1, type: "command", to: PAGE, command: "next", ...over });
const hello = (over: Record<string, unknown> = {}) => ({ v: 1, type: "hello", ...over });
/** A copy of `m` without the key `key`. */
const without = (m: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== key));

test("the constants", () => {
  assert.equal(CHANNEL, "owasptop10.presenter");
  assert.equal(STATE_EVERY_MS, 2000);
  assert.equal(STALE_MS, 6000);
  assert.equal(MAX_STAGE_STEPS, 64);
});

test("one page-id form: the snapshot store's is the shared one, and the page id matches it", () => {
  assert.equal(SNAPSHOT_PAGE, PAGE_FORM);
  assert.match(PAGE, PAGE_FORM);
});

test("a valid message of each type parses to itself", () => {
  for (const m of [state(), state({ stage: null }), state({ visible: false, mode: "fixed", step: 5, at: 0 }), command(), command({ command: "back" }), command({ command: "replay" }), hello()]) {
    assert.deepEqual(parseChannelMessage(m), m);
  }
});

test("every stage part, at its own index", () => {
  const ok = [
    stage({ index: -1, part: "intro", status: "none" }),
    stage({ index: 0, part: "attack", status: "running", busy: true }),
    stage({ index: 2, part: "attack", status: "done" }),
    stage({ index: 2, part: "attack", status: "failed" }),
    stage({ index: 3, part: "fix", status: "none" }),
    stage({ index: 4, part: "summary", status: "none" }),
    stage({ index: 0, total: 3, part: "attack" }),
    stage({ index: 63, total: 64, part: "summary", status: "none" }),
    // Breach chains (P-F10): the chapter slide is index -2, the breach slide index = total.
    stage({ index: -2, part: "chapter", status: "none" }),
    stage({ index: 5, part: "breach", status: "none" }),
    stage({ index: 64, total: 64, part: "breach", status: "none" }),
  ];
  for (const s of ok) assert.notEqual(parseChannelMessage(state({ stage: s })), null, JSON.stringify(s));
});

test("refused: extra or missing keys, another version, unknown types and commands", () => {
  const bad: unknown[] = [
    state({ extra: 1 }),
    command({ extra: 1 }),
    hello({ extra: 1 }),
    without(state(), "at"),
    without(command(), "to"),
    without(hello(), "v"),
    state({ v: 2 }),
    command({ v: 2 }),
    hello({ v: 2 }),
    hello({ v: "1" }),
    hello({ type: "goodbye" }),
    command({ command: "reset" }),
    command({ command: "next lesson" }),
  ];
  for (const m of bad) assert.equal(parseChannelMessage(m), null, JSON.stringify(m));
});

test("refused: a page or to of 15 or 65 characters, or with a slash", () => {
  for (const id of ["a".repeat(15), "a".repeat(65), "page-0f8fad5b/d9cb-469f", "", 42]) {
    assert.equal(parseChannelMessage(state({ page: id })), null, String(id));
    assert.equal(parseChannelMessage(command({ to: id })), null, String(id));
  }
  assert.notEqual(parseChannelMessage(state({ page: "a".repeat(16) })), null);
  assert.notEqual(parseChannelMessage(command({ to: "a".repeat(64) })), null);
});

test("refused: a bad lesson, step, mode, visible or at", () => {
  const bad = [
    state({ lesson: "Path-traversal" }),
    state({ lesson: "a".repeat(65) }),
    state({ lesson: "" }),
    state({ lesson: "path_traversal" }),
    state({ step: 0 }),
    state({ step: 6 }),
    state({ step: 2.5 }),
    state({ step: "2" }),
    state({ mode: "broken" }),
    state({ visible: "true" }),
    state({ at: Number.NaN }),
    state({ at: Number.POSITIVE_INFINITY }),
    state({ at: -1 }),
    state({ at: "1" }),
  ];
  for (const m of bad) assert.equal(parseChannelMessage(m), null, JSON.stringify(m));
  assert.notEqual(parseChannelMessage(state({ lesson: "a".repeat(64) })), null);
});

test("refused: a stage out of range, or whose part disagrees with its index", () => {
  const bad = [
    stage({ total: 65, index: 0 }),
    stage({ total: 2, index: 0, part: "fix" }),
    stage({ total: 2, index: -1, part: "intro", status: "none" }),
    stage({ index: -2 }),
    stage({ index: 5 }),
    stage({ index: 1.5 }),
    stage({ index: -1, part: "attack" }),
    stage({ index: 0, part: "intro" }),
    stage({ index: 3, part: "attack" }),
    stage({ index: 3, part: "summary", status: "none" }),
    stage({ index: 4, part: "fix", status: "none" }),
    stage({ index: 2, part: "fix", status: "none" }),
    stage({ part: "demo" }),
    stage({ index: -3, part: "chapter", status: "none" }),
    stage({ index: -2, part: "intro", status: "none" }),
    stage({ index: -1, part: "chapter", status: "none" }),
    stage({ index: 0, part: "chapter", status: "none" }),
    stage({ index: 6, part: "breach", status: "none" }),
    stage({ index: 4, part: "breach", status: "none" }),
    stage({ index: 3, part: "breach", status: "none" }),
    stage({ index: 5, part: "summary", status: "none" }),
    stage({ status: "paused" }),
    stage({ busy: 1 }),
    stage({ extra: true }),
    without(stage(), "busy"),
    [],
    "stage",
  ];
  for (const s of bad) assert.equal(parseChannelMessage(state({ stage: s })), null, JSON.stringify(s));
});

test("refused: not a plain object", () => {
  const nullProto = Object.assign(Object.create(null) as object, hello());
  const ownProto = JSON.parse('{"v":1,"type":"hello","__proto__":{"x":1}}') as unknown;
  class Hello {
    v = 1;
    type = "hello";
  }
  for (const m of [[], [hello()], null, undefined, "hello", 1, true, nullProto, ownProto, new Hello()]) {
    assert.equal(parseChannelMessage(m), null, Object.prototype.toString.call(m));
  }
  // A stage that is not a plain object either.
  assert.equal(parseChannelMessage(state({ stage: Object.assign(Object.create(null) as object, stage()) })), null);
});
