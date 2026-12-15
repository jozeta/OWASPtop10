import { test } from "node:test";
import assert from "node:assert/strict";
import { agendaMove, agendaPosition, firstMove, lessonHref } from "../../presenter/client/agenda-nav.ts";
import type { Agenda, IndexEntry, LessonIndex } from "../../presenter/client/agenda-model.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

const entry = (id: string, over: Partial<IndexEntry> = {}): IndexEntry => ({
  id,
  title: `Title of ${id}`,
  category: "A01",
  categoryName: "Broken Access Control",
  places: [],
  target: "portal",
  targetLabel: "customer portal",
  modes: ["vulnerable", "naive", "fixed"],
  stage: true,
  resetBefore: false,
  ...over,
});

const index: LessonIndex = new Map([
  ["one", entry("one")],
  ["two", entry("two", { stage: false })],
  ["three", entry("three", { resetBefore: true })],
  ["elsewhere", entry("elsewhere")],
]);

const agenda = (active = true): Agenda => ({
  name: "Talk",
  items: [
    { id: "one", modes: ["vulnerable", "fixed"] },
    { id: "two", modes: ["naive", "fixed"] },
    { id: "three", modes: ["fixed"] as Mode[] },
  ],
  active,
});

test("agendaPosition is 1-based in an active agenda, null otherwise", () => {
  assert.deepEqual(agendaPosition(agenda(), "one"), { position: 1, total: 3 });
  assert.deepEqual(agendaPosition(agenda(), "three"), { position: 3, total: 3 });
  assert.equal(agendaPosition(agenda(false), "one"), null);
  assert.equal(agendaPosition(agenda(), "elsewhere"), null);
});

test("next from item 1 of 3 opens item 2 at step 1 in its first planned mode", () => {
  assert.deepEqual(agendaMove(agenda(), index, "one", 1, false), {
    kind: "open",
    id: "two",
    title: "Title of two",
    href: "/v/two?step=1&mode=naive",
    stage: false,
    resetFirst: false,
  });
});

test("from the stage a move opens the Demo (step 2) when the lesson has a stage, step 1 when not", () => {
  const toThree = agendaMove(agenda(), index, "two", 1, true);
  assert.equal(toThree?.kind, "open");
  assert.equal(toThree?.href, "/v/three?step=2&mode=fixed");
  assert.equal(toThree?.kind === "open" && toThree.stage, true);
  const toTwo = agendaMove(agenda(), index, "one", 1, true);
  assert.equal(toTwo?.href, "/v/two?step=1&mode=naive");
  assert.equal(toTwo?.kind === "open" && toTwo.stage, false);
});

test("previous goes back one; previous from the first does nothing; next from the last ends the talk", () => {
  assert.equal(agendaMove(agenda(), index, "two", -1, false)?.href, "/v/one?step=1&mode=vulnerable");
  assert.equal(agendaMove(agenda(), index, "one", -1, false), null);
  assert.deepEqual(agendaMove(agenda(), index, "three", 1, false), { kind: "end", href: "/agenda" });
  assert.deepEqual(agendaMove(agenda(), index, "three", 1, true), { kind: "end", href: "/agenda" });
});

test("an inactive agenda, or a lesson outside it, moves nowhere", () => {
  for (const delta of [1, -1] as const) {
    assert.equal(agendaMove(agenda(false), index, "one", delta, false), null);
    assert.equal(agendaMove(agenda(), index, "elsewhere", delta, false), null);
    assert.equal(agendaMove(agenda(), index, "missing", delta, true), null);
  }
});

test("resetFirst mirrors the lesson's reset-before", () => {
  const m = agendaMove(agenda(), index, "two", 1, false);
  assert.equal(m?.kind === "open" && m.resetFirst, true);
  const back = agendaMove(agenda(), index, "three", -1, false);
  assert.equal(back?.kind === "open" && back.resetFirst, false);
});

test("a planned lesson the index no longer has moves nowhere", () => {
  const a: Agenda = { ...agenda(), items: [{ id: "one", modes: ["vulnerable"] }, { id: "gone", modes: ["fixed"] }] };
  assert.equal(agendaMove(a, index, "one", 1, false), null);
});

test("firstMove opens the first lesson's What in its first mode; nothing for an empty agenda", () => {
  assert.deepEqual(firstMove(agenda(false), index), {
    kind: "open",
    id: "one",
    title: "Title of one",
    href: "/v/one?step=1&mode=vulnerable",
    stage: true,
    resetFirst: false,
  });
  assert.equal(firstMove({ name: "", items: [], active: false }, index), null);
});

test("firstMove via the stage (Present this chain, P-F9) opens the first lesson's Demo", () => {
  assert.equal(firstMove(agenda(false), index, true)?.kind === "open" && firstMove(agenda(false), index, true)?.href, "/v/one?step=2&mode=vulnerable");
});

test("lessonHref: step 2 only via the stage into a lesson with one", () => {
  const item = { id: "one", modes: ["naive", "fixed"] as Mode[] };
  assert.equal(lessonHref(item, entry("one"), true), "/v/one?step=2&mode=naive");
  assert.equal(lessonHref(item, entry("one"), false), "/v/one?step=1&mode=naive");
  assert.equal(lessonHref(item, entry("one", { stage: false }), true), "/v/one?step=1&mode=naive");
});
