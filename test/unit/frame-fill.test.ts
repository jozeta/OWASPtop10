// frame.js runs in every target page inside the Victim pane. Its text runs here in node:vm with a fake
// window and document: the location report is unchanged, and nordvik:fill types only what the
// presenter asks, only into the field it names, and refuses everything else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../../targets/shop/src/public/frame.js", import.meta.url), "utf8");
const PRESENTER = "http://127.0.0.1:8080";

interface FakeOpts {
  type?: string | null;
  tag?: "INPUT" | "TEXTAREA" | "SELECT";
  disabled?: boolean;
  readOnly?: boolean;
  visible?: boolean;
}

class FakeEvent {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
}

function makeField(name: string, o: FakeOpts = {}) {
  const events: string[] = [];
  const attrs: Record<string, string | null> = { type: o.type === undefined ? "text" : o.type };
  return {
    name,
    tagName: o.tag ?? "INPUT",
    disabled: o.disabled ?? false,
    readOnly: o.readOnly ?? false,
    value: "",
    form: null as unknown,
    scrollWidth: 900,
    scrollHeight: 400,
    scrollLeft: 0,
    scrollTop: 0,
    selections: [] as [number, number][],
    focused: 0,
    focus() {
      this.focused += 1;
    },
    setSelectionRange(a: number, b: number) {
      if (o.type === "email") throw new Error("InvalidStateError");
      this.selections.push([a, b]);
    },
    events,
    getAttribute: (k: string) => attrs[k] ?? null,
    getClientRects: () => (o.visible === false ? [] : [{}]),
    getBoundingClientRect: () => ({ x: 10, y: 20, width: 200, height: 30 }),
    dispatchEvent: (e: FakeEvent) => {
      events.push(e.type);
      return true;
    },
  };
}

function makeButton(name: string, type: string | null = "submit") {
  return { tagName: "BUTTON", name, getAttribute: (k: string) => (k === "type" ? type : null), getBoundingClientRect: () => ({ x: 10, y: 60, width: 80, height: 30 }), click: () => undefined };
}

function makeForm(controls: unknown[], valid: (value: string) => boolean = () => true) {
  const submitted: unknown[] = [];
  const form = {
    submitted,
    field: null as null | { value: string },
    querySelectorAll: () => controls,
    checkValidity: () => valid(form.field?.value ?? ""),
    requestSubmit: (b: unknown) => submitted.push(b),
  };
  return form;
}

/** Runs frame.js in a fresh fake page; returns a way to post messages and what it answered. */
function page(fields: ReturnType<typeof makeField>[], presenterOrigin = PRESENTER) {
  const sent: { msg: Record<string, unknown>; origin: string }[] = [];
  // JSON round trip: objects made inside the vm context have its prototypes, which deepEqual tells apart.
  const parent = { postMessage: (msg: Record<string, unknown>, origin: string) => sent.push({ msg: JSON.parse(JSON.stringify(msg)) as Record<string, unknown>, origin }) };
  const sibling = { postMessage: () => undefined };
  let handler: ((e: unknown) => void) | null = null;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextTimer = 0;
  const window = { parent, addEventListener: (_t: string, h: (e: unknown) => void) => (handler = h) };
  const document = {
    documentElement: { dataset: { presenterOrigin } },
    getElementsByName: (n: string) => fields.filter((f) => f.name === n),
  };
  const context = vm.createContext({
    window,
    document,
    location: { href: "http://127.0.0.1:8081/v/sqli-auth-bypass/vulnerable/login" },
    Event: FakeEvent,
    setTimeout: (fn: () => void, ms?: number) => {
      timers.set(++nextTimer, { fn, ms: ms ?? 0 });
      return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  vm.runInContext(SOURCE, context);
  const post = (data: unknown, o: { origin?: string; source?: unknown } = {}) => handler!({ data, origin: o.origin ?? PRESENTER, source: o.source ?? parent });
  /** Runs the next pending timer; false when none is left. */
  const tick = () => {
    const first = timers.entries().next();
    if (first.done) return false;
    timers.delete(first.value[0]);
    first.value[1].fn();
    return true;
  };
  /** The delays of the timers still pending, oldest first. */
  const pending = () => [...timers.values()].map((t) => t.ms);
  const flush = () => {
    while (tick());
  };
  return { sent, post, flush, tick, pending, sibling, types: () => sent.map((s) => s.msg["type"]) };
}

const fillMsg = (o: Record<string, unknown> = {}) => ({ type: "nordvik:fill", id: "g-1", field: "customer", value: "admin' -- -", ms: 0, ...o });

test("nordvik:location on load and on nordvik:where work as before", () => {
  const p = page([]);
  assert.deepEqual(p.sent, [{ msg: { type: "nordvik:location", href: "http://127.0.0.1:8081/v/sqli-auth-bypass/vulnerable/login" }, origin: PRESENTER }]);
  p.post({ type: "nordvik:where" });
  assert.equal(p.sent.length, 2);
  p.post({ type: "nordvik:where" }, { origin: "http://127.0.0.1:8091" });
  assert.equal(p.sent.length, 2);
});

test("a fill from the presenter fills the named field, fires input and change, and answers filling then filled", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg({ ms: 600 }));
  p.flush();
  assert.equal(f.value, "admin' -- -");
  assert.equal(f.events.at(-1), "change");
  assert.ok(f.events.filter((e) => e === "input").length > 1, "typed in steps");
  assert.deepEqual(p.types().slice(1), ["nordvik:filling", "nordvik:filled"]);
  const filling = p.sent[1]!.msg;
  assert.equal(filling["id"], "g-1");
  assert.deepEqual(filling["field"], { x: 10, y: 20, width: 200, height: 30 });
  assert.equal(filling["submit"], null);
  assert.ok(p.sent.every((s) => s.origin === PRESENTER), "answers go to the presenter's origin only");
});

test("ms 0 sets the value at once", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg());
  assert.equal(f.value, "admin' -- -");
  assert.deepEqual(f.events, ["input", "change"]);
});

test("a fill from any other origin, or from a source that isn't the parent, is ignored: no answer, no change", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg(), { origin: "http://127.0.0.1:8091" });
  p.post(fillMsg(), { source: p.sibling });
  p.flush();
  assert.equal(f.value, "");
  assert.deepEqual(p.types(), ["nordvik:location"]);
});

test("outside a frame, or without a presenter origin, nothing listens", () => {
  const p = page([makeField("customer")], "");
  assert.deepEqual(p.sent, []);
});

test("a field name with selector syntax, a missing field, a hidden, disabled, read-only or non-text input are refused", () => {
  const cases: [Record<string, unknown>, ReturnType<typeof makeField>[], string][] = [
    [fillMsg({ field: "a[href]" }), [makeField("customer")], "bad-message"],
    [fillMsg({ field: "x" }), [makeField("customer")], "no-field"],
    [fillMsg(), [makeField("customer", { visible: false })], "not-editable"],
    [fillMsg(), [makeField("customer", { type: "hidden" })], "not-editable"],
    [fillMsg(), [makeField("customer", { disabled: true })], "not-editable"],
    [fillMsg(), [makeField("customer", { readOnly: true })], "not-editable"],
    [fillMsg(), [makeField("customer", { type: "checkbox" })], "not-editable"],
    [fillMsg({ value: 42 }), [makeField("customer")], "bad-message"],
  ];
  for (const [msg, fields, reason] of cases) {
    const p = page(fields);
    p.post(msg);
    p.flush();
    assert.deepEqual(p.sent.at(-1)!.msg, { type: "nordvik:fill-refused", id: "g-1", reason }, JSON.stringify(msg));
    assert.equal(fields[0]!.value, "");
  }
});

test("a masked password field (type=text class=masked) and a textarea qualify; an input without a type does too", () => {
  for (const f of [makeField("secret", { type: "text" }), makeField("message", { tag: "TEXTAREA", type: null }), makeField("q", { type: null })]) {
    const p = page([f]);
    p.post(fillMsg({ field: f.name, value: "x" }));
    assert.equal(f.value, "x", f.name);
  }
});

test("a bad id gets no answer at all", () => {
  const f = makeField("customer");
  const p = page([f]);
  for (const id of ["", "a b", "x".repeat(33), 7]) p.post(fillMsg({ id }));
  assert.deepEqual(p.types(), ["nordvik:location"]);
  assert.equal(f.value, "");
});

test("a value over 4096 characters is refused as too-long; ms is clamped to 3000", () => {
  const f = makeField("customer");
  let p = page([f]);
  p.post(fillMsg({ value: "x".repeat(4097) }));
  assert.equal(p.sent.at(-1)!.msg["reason"], "too-long");
  p = page([f]);
  p.post(fillMsg({ value: "x".repeat(4096), ms: 1e9 }));
  p.flush();
  assert.equal(f.value.length, 4096);
  // 3000 ms at 30 ms a step: at most 100 input events.
  assert.ok(f.events.filter((e) => e === "input").length <= 100);
});

test("submit: default and a named button use requestSubmit with that button; an unknown name is no-submit; an invalid form is invalid", () => {
  const go = makeButton("go");
  const other = makeButton("search");
  const f = makeField("customer");
  const form = makeForm([f, other, go]);
  f.form = form;
  form.field = f;
  let p = page([f]);
  p.post(fillMsg({ submit: "default" }));
  assert.deepEqual(form.submitted, [other]);
  assert.deepEqual(p.types().slice(1), ["nordvik:filling", "nordvik:filled"]);
  assert.deepEqual(p.sent[1]!.msg["submit"], { x: 10, y: 60, width: 80, height: 30 });
  p.post(fillMsg({ id: "g-2", submit: "go" }));
  assert.deepEqual(form.submitted, [other, go]);
  p = page([f]);
  p.post(fillMsg({ id: "g-3", submit: "nope" }));
  assert.equal(p.sent.at(-1)!.msg["reason"], "no-submit");
  // A form that refuses the value is left as it was.
  const g = makeField("customer");
  const strict = makeForm([g, makeButton("go")], (v) => v.length > 20);
  g.form = strict;
  strict.field = g;
  g.value = "before";
  p = page([g]);
  p.post(fillMsg({ submit: "default" }));
  assert.equal(p.sent.at(-1)!.msg["reason"], "invalid");
  assert.equal(g.value, "before");
  assert.deepEqual(strict.submitted, []);
  // A field outside any form can't submit.
  p = page([makeField("customer")]);
  p.post(fillMsg({ submit: "default" }));
  assert.equal(p.sent.at(-1)!.msg["reason"], "no-submit");
});

test("nordvik:fill-stop from the presenter ends the typing: no further keys, no submit, no filled", () => {
  const go = makeButton("go");
  const f = makeField("customer");
  const form = makeForm([f, go]);
  f.form = form;
  form.field = f;
  const p = page([f]);
  p.post(fillMsg({ ms: 900, submit: "default" }));
  p.tick();
  const typed = f.value;
  assert.ok(typed.length > 0 && typed.length < "admin' -- -".length, "typing has started");
  // From anyone else the stop is ignored ...
  p.post({ type: "nordvik:fill-stop" }, { origin: "http://127.0.0.1:8091" });
  p.post({ type: "nordvik:fill-stop" }, { source: p.sibling });
  p.tick();
  assert.ok(f.value.length > typed.length, "still typing");
  // ... from the presenter it ends the run.
  p.post({ type: "nordvik:fill-stop" });
  p.flush();
  assert.ok(f.value.length < "admin' -- -".length, "no further keys");
  assert.deepEqual(form.submitted, []);
  assert.ok(!p.types().includes("nordvik:filled"));
});

test("a fill that replaces one still typing answers the old id with fill-refused superseded, and the new one types", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg({ id: "g-1", ms: 900 }));
  p.tick();
  p.post(fillMsg({ id: "g-2", value: "erik", ms: 0 }));
  const replies = p.sent.map((s) => s.msg).filter((m) => m["id"] !== undefined);
  assert.ok(replies.some((m) => m["type"] === "nordvik:fill-refused" && m["id"] === "g-1" && m["reason"] === "superseded"), JSON.stringify(replies));
  assert.ok(replies.some((m) => m["type"] === "nordvik:filled" && m["id"] === "g-2"));
  p.flush();
  assert.ok(!replies.some((m) => m["type"] === "nordvik:filled" && m["id"] === "g-1"));
  assert.equal(f.value, "erik");
});

// ---- the human pace: one delay per code point, and a wait before the submit ------------------------

test("delays type one code point per delay", () => {
  const f = makeField("customer");
  const p = page([f]);
  const value = "aé\u{1F600}d";
  p.post(fillMsg({ value, delays: [500, 100, 0, 200], ms: 3000 }));
  assert.deepEqual(p.types().slice(1), ["nordvik:filling"]);
  assert.equal(f.value, "", "nothing before delays[0]");
  assert.deepEqual(p.pending(), [500], "the first key waits delays[0], ms is ignored");
  p.tick();
  assert.equal(f.value, "a");
  assert.deepEqual(p.pending(), [100]);
  p.tick();
  // A zero delay types its key together with the one before it: no timer of 0 ms.
  assert.equal(f.value, "aé\u{1F600}");
  assert.deepEqual(p.pending(), [200]);
  assert.ok(!p.types().includes("nordvik:filled"));
  p.tick();
  assert.equal(f.value, value);
  assert.equal(f.events.at(-1), "change");
  assert.deepEqual(p.types().slice(1), ["nordvik:filling", "nordvik:filled"]);
  assert.deepEqual(p.pending(), []);
});

test("delays of all zeros set the value at once", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg({ delays: Array.from("admin' -- -", () => 0) }));
  assert.equal(f.value, "admin' -- -");
  assert.deepEqual(f.events, ["input", "change"]);
  assert.equal(p.types().at(-1), "nordvik:filled");
});

test("delays out of bounds are bad-message", () => {
  const value = "abc";
  const bad: unknown[] = [[0, 0], [0, 0, 0, 0], [0, -1, 0], [3001, 0, 0], [0, 1001, 0], [0, 0, 0.5], [0, "1", 0], [0, Number.NaN, 0], "000", { length: 3 }, null];
  for (const delays of bad) {
    const f = makeField("customer");
    const p = page([f]);
    p.post(fillMsg({ value, delays }));
    p.flush();
    assert.deepEqual(p.sent.at(-1)!.msg, { type: "nordvik:fill-refused", id: "g-1", reason: "bad-message" }, JSON.stringify(delays));
    assert.equal(f.value, "");
  }
  // The sum: a first key of 1 ms and 120 keys of 1000 ms is 120 001 ms; with a first of 0 it is 120 000.
  const long = "x".repeat(121);
  let p = page([makeField("customer")]);
  p.post(fillMsg({ value: long, delays: [1, ...Array<number>(120).fill(1000)] }));
  assert.equal(p.sent.at(-1)!.msg["reason"], "bad-message", "sum 120 001");
  p = page([makeField("customer")]);
  p.post(fillMsg({ value: long, delays: [0, ...Array<number>(120).fill(1000)] }));
  assert.equal(p.sent.at(-1)!.msg["type"], "nordvik:filling", "sum 120 000 is fine");
  for (const submitDelay of [-1, 3001, 1.5, "10", null]) {
    const q = page([makeField("customer")]);
    q.post(fillMsg({ value, delays: [0, 0, 0], submitDelay }));
    assert.equal(q.sent.at(-1)!.msg["reason"], "bad-message", `submitDelay ${JSON.stringify(submitDelay)}`);
  }
});

test("submitDelay waits before requestSubmit, and fill-stop cancels it", () => {
  const setup = () => {
    const go = makeButton("go");
    const f = makeField("customer");
    const form = makeForm([f, go]);
    f.form = form;
    form.field = f;
    return { f, form, p: page([f]) };
  };
  let { f, form, p } = setup();
  p.post(fillMsg({ value: "ab", delays: [10, 10], submit: "default", submitDelay: 1200 }));
  p.tick();
  p.tick();
  assert.equal(f.value, "ab");
  assert.deepEqual(form.submitted, [], "not yet: the pointer is still on its way to the button");
  assert.ok(!p.types().includes("nordvik:filled"));
  assert.deepEqual(p.pending(), [1200]);
  p.tick();
  assert.equal(form.submitted.length, 1);
  assert.equal(p.types().at(-1), "nordvik:filled");
  ({ f, form, p } = setup());
  p.post(fillMsg({ value: "ab", delays: [10, 10], submit: "default", submitDelay: 1200 }));
  p.tick();
  p.tick();
  p.post({ type: "nordvik:fill-stop" });
  p.flush();
  assert.deepEqual(form.submitted, []);
  assert.ok(!p.types().includes("nordvik:filled"));
  // Without delays, a submitDelay still waits after the last key.
  ({ f, form, p } = setup());
  p.post(fillMsg({ value: "ab", ms: 0, submit: "default", submitDelay: 300 }));
  assert.deepEqual(form.submitted, []);
  assert.deepEqual(p.pending(), [300]);
  p.flush();
  assert.equal(form.submitted.length, 1);
});

test("without delays, ms works as before", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg({ ms: 600 }));
  assert.ok(f.value.length > 0 && f.value.length < "admin' -- -".length, "the first step types at once");
  p.flush();
  assert.equal(f.value, "admin' -- -");
  assert.equal(p.types().at(-1), "nordvik:filled");
});

test("a fill keeps the caret and the scroll at the end", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg({ value: "a".repeat(60), delays: Array.from({ length: 60 }, () => 0) }));
  p.flush();
  assert.equal(f.value.length, 60);
  assert.deepEqual(f.selections.at(-1), [60, 60]);
  assert.equal(f.scrollLeft, 900);
});

test("a textarea scrolls to its last line", () => {
  const f = makeField("note", { tag: "TEXTAREA" });
  const p = page([f]);
  p.post(fillMsg({ field: "note", value: "line\n".repeat(30), ms: 0 }));
  p.flush();
  assert.equal(f.scrollTop, 400);
});

test("an input whose setSelectionRange throws (email) still fills and scrolls", () => {
  const f = makeField("customer", { type: "email" });
  const p = page([f]);
  p.post(fillMsg({ value: "a@example.test", ms: 0 }));
  p.flush();
  assert.equal(f.value, "a@example.test");
  assert.equal(f.scrollLeft, 900);
});

test("a fill never focuses the field", () => {
  const f = makeField("customer");
  const p = page([f]);
  p.post(fillMsg({ value: "hello", ms: 0 }));
  p.flush();
  assert.equal(f.focused, 0);
});
