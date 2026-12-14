import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENDA_KEY, addLesson, agendaFile, agendaFileName, emptyAgenda, groupingFrom, moveItem, parseAgendaFile, positionOf,
  readAgenda, removeAt, rename, setActive, toggleMode, writeAgenda,
} from "../../presenter/client/agenda-model.ts";
import type { Agenda, IndexEntry, LessonIndex } from "../../presenter/client/agenda-model.ts";
import { readLessonIndex } from "../../presenter/client/lesson-index.ts";

const entry = (id: string, modes: IndexEntry["modes"], over: Partial<IndexEntry> = {}): IndexEntry => ({
  id, title: id, category: "A01", categoryName: "Broken Access Control", target: "portal", targetLabel: "Portal",
  places: [], modes, stage: true, resetBefore: false, ...over,
});
const E1 = entry("path-traversal", ["vulnerable", "naive", "fixed"]);
const E2 = entry("csrf-get", ["vulnerable", "naive", "fixed"]);
const E3 = entry("sqli-auth-bypass", ["vulnerable", "fixed"]);
const INDEX: LessonIndex = new Map([E1, E2, E3].map((e) => [e.id, e]));

const sample: Agenda = {
  name: "Monday talk",
  items: [{ id: "csrf-get", modes: ["vulnerable", "fixed"] }, { id: "sqli-auth-bypass", modes: ["vulnerable", "fixed"] }],
  active: false,
};
const file = (o: Record<string, unknown>) => JSON.stringify({ format: "the-broken-lab/agenda", version: 1, name: "t", lessons: [{ id: "csrf-get" }], ...o });
const refused = (text: string) => {
  const r = parseAgendaFile(text, INDEX);
  assert.equal(r.ok, false);
  return r.ok ? "" : r.error;
};

test("an agenda survives export and import; the file has the R2 shape", () => {
  const text = agendaFile({ ...sample, active: true });
  assert.ok(text.endsWith("}\n"));
  assert.deepEqual(Object.keys(JSON.parse(text)), ["format", "version", "name", "lessons"]);
  assert.ok(text.startsWith('{\n  "format": "the-broken-lab/agenda",\n  "version": 1,\n  "name": "Monday talk",\n  "lessons": [\n'));
  const r = parseAgendaFile(text, INDEX);
  assert.ok(r.ok);
  assert.deepEqual(r.agenda, sample);
});

test("the file name is a slug of the talk's name", () => {
  assert.equal(agendaFileName("CSRF & friends!"), "agenda-csrf-friends.json");
  assert.equal(agendaFileName(""), "agenda-talk.json");
  assert.equal(agendaFileName("!!!"), "agenda-talk.json");
  assert.equal(agendaFileName("x".repeat(100)), `agenda-${"x".repeat(40)}.json`);
});

test("import refuses the whole file with a plain sentence", () => {
  assert.equal(refused("nope"), "That file isn't an agenda: it isn't JSON.");
  assert.equal(refused(" ".repeat(16_385)), "That file is larger than 16 KB.");
  assert.equal(refused(file({ format: "other" })), "That file isn't an agenda from The Broken Lab.");
  assert.equal(refused(file({ version: 2 })), "That file isn't an agenda from The Broken Lab.");
  assert.equal(refused("[]"), "That file isn't an agenda from The Broken Lab.");
  assert.equal(refused(file({ x: 1 })), `"x" isn't part of an agenda file.`);
  assert.equal(refused(file({ lessons: [{ id: "csrf-get", x: 1 }] })), `"x" isn't part of an agenda file.`);
  const proto = '{"format":"the-broken-lab/agenda","version":1,"name":"t","lessons":[{"id":"csrf-get"}],"__proto__":{"a":1}}';
  assert.equal(refused(proto), `"__proto__" isn't part of an agenda file.`);
  assert.equal(refused(file({ lessons: [{ id: "csrf-get" }, { id: "nope" }] })), `Lesson 2: "nope" isn't a lesson in this lab.`);
  assert.equal(
    refused(file({ lessons: [{ id: "csrf-get" }, { id: "path-traversal" }, { id: "csrf-get" }] })),
    `Lesson 3: "csrf-get" is listed twice.`,
  );
  assert.equal(refused(file({ lessons: [] })), "An agenda lists 1 to 40 lessons.");
  assert.equal(refused(file({ lessons: Array.from({ length: 41 }, () => ({ id: "csrf-get" })) })), "An agenda lists 1 to 40 lessons.");
  assert.equal(refused(file({ lessons: "csrf-get" })), "An agenda lists 1 to 40 lessons.");
  const nameError = "The talk's name is at most 80 characters, on one line.";
  assert.equal(refused(file({ name: "x".repeat(81) })), nameError);
  assert.equal(refused(file({ name: "two\nlines" })), nameError);
  assert.equal(refused(file({ name: 7 })), nameError);
  assert.ok(parseAgendaFile(file({ name: "x".repeat(80) }), INDEX).ok);
});

test("import refuses bad modes naming the lesson and the mode", () => {
  assert.match(refused(file({ lessons: [{ id: "csrf-get", modes: [] }] })), /^Lesson 1: .*modes/);
  assert.match(refused(file({ lessons: [{ id: "csrf-get", modes: ["sideways"] }] })), /^Lesson 1: .*"sideways"/);
  assert.match(refused(file({ lessons: [{ id: "sqli-auth-bypass", modes: ["naive"] }] })), /^Lesson 1: .*"naive"/);
  assert.match(refused(file({ lessons: [{ id: "csrf-get", modes: ["fixed", "fixed"] }] })), /^Lesson 1: .*"fixed".*twice/);
  assert.match(refused(file({ lessons: [{ id: "csrf-get", modes: "fixed" }] })), /^Lesson 1: /);
});

test("a long id is shown cut to 64 characters with an ellipsis", () => {
  const long = "a".repeat(100);
  assert.equal(refused(file({ lessons: [{ id: long }] })), `Lesson 1: "${"a".repeat(64)}…" isn't a lesson in this lab.`);
});

test("modes are stored in the lesson's order; missing modes mean all of them", () => {
  const r = parseAgendaFile(file({ lessons: [{ id: "csrf-get", modes: ["fixed", "vulnerable"] }, { id: "path-traversal" }] }), INDEX);
  assert.ok(r.ok);
  assert.deepEqual(r.agenda.items, [
    { id: "csrf-get", modes: ["vulnerable", "fixed"] },
    { id: "path-traversal", modes: ["vulnerable", "naive", "fixed"] },
  ]);
});

function fakeStorage(initial: Record<string, string> = {}, throwOn: "get" | "set" | "" = ""): Storage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => { if (throwOn === "get") throw new Error("blocked"); return data.get(k) ?? null; },
    setItem: (k: string, v: string) => { if (throwOn === "set") throw new Error("full"); data.set(k, v); },
  } as unknown as Storage;
}

test("readAgenda drops ids this lab no longer has and keeps the rest", () => {
  const stored = JSON.stringify({ v: 1, name: "Old", active: true, items: [{ id: "csrf-get", modes: ["fixed"] }, { id: "gone", modes: ["fixed"] }, { id: "path-traversal", modes: ["vulnerable"] }] });
  const r = readAgenda(fakeStorage({ [AGENDA_KEY]: stored }), INDEX);
  assert.deepEqual(r.dropped, ["gone"]);
  assert.equal(r.remembered, true);
  assert.deepEqual(r.agenda, { name: "Old", active: true, items: [{ id: "csrf-get", modes: ["fixed"] }, { id: "path-traversal", modes: ["vulnerable"] }] });
});

test("readAgenda drops bad modes and repeated ids item by item, and names them", () => {
  const items = [
    { id: "sqli-auth-bypass", modes: ["naive", "fixed"] }, // naive isn't a mode of it: keep fixed
    { id: "csrf-get", modes: ["naive", "naive"] }, // repeated mode: keep one
    { id: "path-traversal", modes: ["bogus"] }, // nothing valid: the item goes
    { id: "csrf-get", modes: ["fixed"] }, // repeated id: dropped
    { id: "path-traversal", modes: ["fixed"] },
  ];
  const r = readAgenda(fakeStorage({ [AGENDA_KEY]: JSON.stringify({ v: 1, name: "Keep", active: true, items }) }), INDEX);
  assert.deepEqual(r.agenda, { name: "Keep", active: true, items: [
    { id: "sqli-auth-bypass", modes: ["fixed"] }, { id: "csrf-get", modes: ["naive"] }, { id: "path-traversal", modes: ["fixed"] },
  ] });
  assert.deepEqual(r.dropped, ["path-traversal", "csrf-get"]);
  // Whole-or-nothing stays for a file.
  assert.equal(parseAgendaFile(file({ lessons: [{ id: "csrf-get" }, { id: "csrf-get" }] }), INDEX).ok, false);
});

test("readAgenda reads anything else invalid as empty, and never throws", () => {
  for (const bad of ["{oops", JSON.stringify({ v: 2, name: "", items: [], active: false }), JSON.stringify({ v: 1, name: 3, items: [], active: false }),
    JSON.stringify({ v: 1, name: "", items: "x", active: false })]) {
    const r = readAgenda(fakeStorage({ [AGENDA_KEY]: bad }), INDEX);
    assert.deepEqual(r, { agenda: emptyAgenda(), dropped: [], remembered: true });
  }
  assert.deepEqual(readAgenda(null, INDEX), { agenda: emptyAgenda(), dropped: [], remembered: false });
  assert.deepEqual(readAgenda(fakeStorage({}, "get"), INDEX), { agenda: emptyAgenda(), dropped: [], remembered: false });
  assert.deepEqual(readAgenda(fakeStorage(), INDEX), { agenda: emptyAgenda(), dropped: [], remembered: true });
});

test("writeAgenda stores the agenda and says false when it can't", () => {
  const s = fakeStorage();
  assert.equal(writeAgenda(s, sample), true);
  assert.deepEqual(readAgenda(s, INDEX).agenda, sample);
  assert.equal(writeAgenda(fakeStorage({}, "set"), sample), false);
  assert.equal(writeAgenda(null, sample), false);
});

test("edits return a new agenda, or the same object when nothing changes", () => {
  const a = emptyAgenda();
  const one = addLesson(a, E1);
  assert.notEqual(one, a);
  assert.deepEqual(one.items, [{ id: "path-traversal", modes: ["vulnerable", "naive", "fixed"] }]);
  assert.equal(addLesson(one, E1), one);
  const full: Agenda = { ...a, items: Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, modes: ["vulnerable"] })) };
  assert.equal(addLesson(full, E1), full);

  assert.equal(moveItem(sample, 0, -1), sample);
  assert.equal(moveItem(sample, 1, 1), sample);
  assert.equal(moveItem(sample, 5, 1), sample);
  assert.deepEqual(moveItem(sample, 0, 1).items.map((x) => x.id), ["sqli-auth-bypass", "csrf-get"]);
  assert.deepEqual(removeAt(sample, 0).items.map((x) => x.id), ["sqli-auth-bypass"]);
  assert.equal(removeAt(sample, 9), sample);

  const naiveOn = toggleMode(sample, 0, "naive", E2);
  assert.deepEqual(naiveOn.items[0]?.modes, ["vulnerable", "naive", "fixed"]);
  const single = toggleMode(toggleMode(sample, 0, "fixed", E2), 0, "vulnerable", E2);
  assert.deepEqual(single.items[0]?.modes, ["vulnerable"]);
  assert.equal(toggleMode(single, 0, "vulnerable", E2), single);
  assert.equal(toggleMode(sample, 1, "naive", E3), sample);

  assert.equal(rename(sample, "Monday talk"), sample);
  assert.equal(rename(sample, "  A\nB  ").name, "AB");
  assert.equal(rename(sample, "x".repeat(200)).name.length, 80);
  assert.equal(setActive(sample, false), sample);
  assert.equal(setActive(sample, true).active, true);
  assert.equal(positionOf(sample, "sqli-auth-bypass"), 1);
  assert.equal(positionOf(sample, "nope"), -1);
});

// lesson-index.ts: a stub ParentNode with the hidden list's items, no DOM needed.
const li = (dataset: Record<string, string | undefined>) => ({ dataset });
const stub = (items: unknown[]) => ({ querySelectorAll: (sel: string) => (sel === "[data-lesson-index] > li" ? items : []) }) as unknown as ParentNode;
const row = (over: Record<string, string | undefined> = {}) => ({
  id: "csrf-get", title: "CSRF via GET", category: "A01", categoryName: "Broken Access Control", target: "portal",
  targetLabel: "Portal", modes: "vulnerable,naive,fixed", stage: "true", resetBefore: "true", ...over,
});

test("readLessonIndex reads each entry and skips a bad id or an unknown mode", () => {
  const idx = readLessonIndex(stub([
    li(row()),
    li(row({ id: "Bad_ID" })),
    li(row({ id: "x".repeat(65) })),
    li(row({ id: "sideways", modes: "vulnerable,sideways" })),
    li(row({ id: "empty-modes", modes: "" })),
    li(row({ id: "no-reset", stage: "false", modes: "vulnerable,fixed", resetBefore: undefined })),
  ]));
  assert.deepEqual([...idx.keys()], ["csrf-get", "no-reset"]);
  assert.deepEqual(idx.get("csrf-get"), {
    id: "csrf-get", title: "CSRF via GET", category: "A01", categoryName: "Broken Access Control", places: [],
    target: "portal", targetLabel: "Portal", modes: ["vulnerable", "naive", "fixed"], stage: true, resetBefore: true,
  });
  const second = idx.get("no-reset");
  assert.equal(second?.resetBefore, false);
  assert.equal(second?.stage, false);
  assert.deepEqual(second?.modes, ["vulnerable", "fixed"]);
});

test("readLessonIndex reads every other lab's place in order, dropping malformed and repeated ids", () => {
  const idx = readLessonIndex(stub([
    li(row({ id: "ssrf-link-preview", category: "A10", categoryName: "Server-Side Request Forgery", places: "A01-2025 API7-2023" })),
    li(row({ id: "messy", places: "A01-2025 x<y api1-2023  A01-2025 API1-2023" })),
    li(row({ id: "plain" })),
  ]));
  assert.deepEqual(idx.get("ssrf-link-preview")?.places, ["A01-2025", "API7-2023"]);
  assert.deepEqual(idx.get("messy")?.places, ["A01-2025", "API1-2023"]);
  assert.deepEqual(idx.get("plain")?.places, []);
  const many = readLessonIndex(stub([li(row({ places: Array.from({ length: 12 }, (_, i) => `API${i + 1}-2023`).join(" ") }))]));
  assert.equal(many.get("csrf-get")?.places.length, 8, "at most 8 places");
});

test("groupingFrom: a known lab id is kept, the old edition values map, anything else is the first lab's", () => {
  const labs = ["owasp-top10-2021", "owasp-top10-2025", "owasp-api-top10-2023"];
  assert.equal(groupingFrom("2025", labs), "owasp-top10-2025");
  assert.equal(groupingFrom("2021", labs), "owasp-top10-2021");
  assert.equal(groupingFrom("owasp-api-top10-2023", labs), "owasp-api-top10-2023");
  assert.equal(groupingFrom("owasp-top10-2025", labs), "owasp-top10-2025");
  assert.equal(groupingFrom("garbage", labs), "owasp-top10-2021");
  assert.equal(groupingFrom("__proto__", labs), "owasp-top10-2021");
  assert.equal(groupingFrom("constructor", labs), "owasp-top10-2021");
  assert.equal(groupingFrom(null, labs), "owasp-top10-2021");
  // A legacy value whose lab isn't on the page is the first lab's.
  assert.equal(groupingFrom("2025", ["owasp-top10-2021"]), "owasp-top10-2021");
});

test("a missing or non-true data-reset-before reads as false; an empty page gives an empty index", () => {
  const idx = readLessonIndex(stub([li(row({ resetBefore: "yes" })), li(row({ id: "b", resetBefore: "false" }))]));
  assert.equal(idx.get("csrf-get")?.resetBefore, false);
  assert.equal(idx.get("b")?.resetBefore, false);
  assert.equal(readLessonIndex(stub([])).size, 0);
});
