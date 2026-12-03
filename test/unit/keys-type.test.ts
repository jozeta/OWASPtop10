import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { typingDelays } from "../../presenter/client/guide-pace.ts";

// attacker/keys.py's type mode: the typing schedule is guide-pace's long-text rule, one key at a time,
// bounded in time, stoppable before its Enter. keys.py is imported (it does nothing until main()) in a
// python3 -I child, with recording fakes for tmux.

const keys = new URL("../../attacker/keys.py", import.meta.url).pathname;
const hasPython = spawnSync("python3", ["-I", "-c", "pass"]).status === 0;
const skip = !hasPython && "python3 missing";

/** Runs python `steps` (with `keys` = the module) and returns the JSON it prints last. */
function py(steps: string): unknown {
  const script = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("keys", ${JSON.stringify(keys)})
keys = importlib.util.module_from_spec(spec); spec.loader.exec_module(keys)
${steps}
`;
  const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
}

const RUN = `
calls = []
sleeps = []
def make(on_sleep=None):
    t = None
    def sleep(s):
        sleeps.append(round(s * 1000))
        if on_sleep: on_sleep(t, len(sleeps))
    t = keys.Typist(lambda s: calls.append(["keys", s]), lambda: calls.append(["enter"]), sleep, lambda: 0.5)
    return t
`;

test("keys.py's schedule is guide-pace's long-text rule", { skip }, () => {
  const texts = ["id", "curl -s http://10.68.0.13:8083/hr/policies?doc=../../etc/passwd", "a".repeat(300), "a".repeat(4096)];
  for (const r of [0, 0.5, 0.999]) {
    const got = py(`print(json.dumps({t: keys.schedule(t, lambda: ${r}) for t in ${JSON.stringify(texts)}}))`) as Record<string, number[]>;
    for (const t of texts) assert.deepEqual(got[t], typingDelays(t, { human: false, reducedMotion: false }, () => r), `${t.slice(0, 20)} at ${r}`);
  }
});

test("type mode types key by key, waits 400 ms, then presses Enter", { skip }, () => {
  const out = py(`${RUN}
t = make()
res = t.run("ls -la", False)
print(json.dumps({"res": res, "calls": calls, "sleeps": sleeps, "sched": keys.schedule("ls -la", lambda: 0.5)}))`) as { res: string; calls: string[][]; sleeps: number[]; sched: number[] };
  assert.equal(out.res, "done");
  assert.deepEqual(out.calls, [..."ls -la"].map((c) => ["keys", c]).concat([["enter"]]));
  assert.deepEqual(out.sleeps, [...out.sched, 400]);
});

test("keys under 10 ms join one send-keys call, and a 4096-character line ends within 10.4 s", { skip }, () => {
  const out = py(`${RUN}
t = make()
t.run("a" * 4096, False)
typed = "".join(c[1] for c in calls if c[0] == "keys")
print(json.dumps({"total": sum(sleeps), "n": sum(1 for c in calls if c[0] == "keys"), "typed": len(typed), "enter": calls[-1]}))`) as { total: number; n: number; typed: number; enter: string[] };
  assert.ok(out.total <= 10_400, `total ${out.total}`);
  assert.ok(out.n < 4096, `calls ${out.n}`);
  assert.equal(out.typed, 4096);
  assert.deepEqual(out.enter, ["enter"]);
});

test("instant types it all in one call, waits 150 ms, then Enter", { skip }, () => {
  const out = py(`${RUN}
t = make()
res = t.run("ls -la", True)
print(json.dumps({"res": res, "calls": calls, "sleeps": sleeps}))`) as { res: string; calls: string[][]; sleeps: number[] };
  assert.equal(out.res, "done");
  assert.deepEqual(out.calls, [["keys", "ls -la"], ["enter"]]);
  assert.deepEqual(out.sleeps, [150]);
});

test("stop before Enter: no further key and no Enter", { skip }, () => {
  const out = py(`${RUN}
t = make(lambda t, n: t.stop() if n == 3 else None)
res = t.run("ls -la", False)
print(json.dumps({"res": res, "calls": calls, "sleeps": sleeps}))`) as { res: string; calls: string[][]; sleeps: number[] };
  assert.equal(out.res, "stopped");
  assert.deepEqual(out.calls, [["keys", "l"], ["keys", "s"]]);
  assert.equal(out.sleeps.length, 3);
});

test("stop during the wait before Enter keeps the Enter back, and a stop with nothing running is harmless", { skip }, () => {
  const out = py(`${RUN}
t = make(lambda t, n: t.stop() if n == 7 else None)
res = t.run("ls -la", False)
t.stop()
res2 = t.run("id", True)
print(json.dumps({"res": res, "res2": res2, "calls": calls}))`) as { res: string; res2: string; calls: string[][] };
  assert.equal(out.res, "stopped");
  assert.equal(out.res2, "done", "an idle stop does not poison the next run");
  assert.equal(out.calls.filter((c) => c[0] === "enter").length, 1);
});

test("type mode keeps the text rules: one line, 1 to 4096, no controls", { skip }, () => {
  const out = py(`
print(json.dumps({
  "v": [keys.validate(x) for x in ["a\\nb", "", "x" * 4097, "a\\x1bb", "a\\tb"]],
  "p": [keys.parse_body(b) for b in [
    {"text": "x", "type": "yes"}, {"text": "x", "instant": 1, "type": True},
    {"stop": True, "text": "x"}, {"stop": False}, {"stop": True, "type": True}, [], None,
    {"text": "x"}, {"text": "x", "type": True}, {"text": "x", "type": True, "instant": True}, {"stop": True}]],
}))`) as { v: (string | null)[]; p: (unknown[] | null)[] };
  assert.deepEqual(out.v, [null, null, null, null, "a\tb"]);
  assert.deepEqual(out.p, [null, null, null, null, null, null, null, ["send", "x", false], ["type", "x", false], ["type", "x", true], ["stop", null, false]]);
});

test("a stop that arrives after begin() but before the first key is kept", { skip }, () => {
  const out = py(`${RUN}
t = make()
t.begin()
early = t.stop()
res = t.run("ls -la", False)
t.finish()
res2 = t.run("id", True)
print(json.dumps({"early": early, "res": res, "res2": res2, "calls": calls}))`) as { early: string; res: string; res2: string; calls: string[][] };
  assert.equal(out.early, "stopped");
  assert.equal(out.res, "stopped");
  assert.equal(out.res2, "done", "finish() clears the stop");
  assert.deepEqual(out.calls, [["keys", "id"], ["enter"]], "the stopped run typed nothing and pressed no Enter");
});

test("stop answers idle with nothing running, and late once Enter was pressed", { skip }, () => {
  const out = py(`${RUN}
t = make()
idle = t.stop()
t.begin()
t.run("id", True)
late = t.stop()
t.finish()
print(json.dumps({"idle": idle, "late": late, "enters": sum(1 for c in calls if c[0] == "enter")}))`) as { idle: string; late: string; enters: number };
  assert.equal(out.idle, "idle");
  assert.equal(out.late, "late");
  assert.equal(out.enters, 1);
});

test("Enter and the last stop check are one step: a stop during Enter waits and is late", { skip }, () => {
  const out = py(`${RUN}
import threading
answers = []
t = None
def slow_enter():
    th = threading.Thread(target=lambda: answers.append(t.stop()))
    th.start()
    import time; time.sleep(0.05)
    answers.append("enter-done")
    calls.append(["enter"])
    slow_enter.th = th
t = keys.Typist(lambda s: calls.append(["keys", s]), slow_enter, lambda s: None, lambda: 0.5)
t.begin()
res = t.run("id", True)
slow_enter.th.join()
print(json.dumps({"res": res, "answers": answers}))`) as { res: string; answers: string[] };
  assert.equal(out.res, "done");
  assert.deepEqual(out.answers, ["enter-done", "late"]);
});

test("a run past its wall-clock deadline never presses Enter", { skip }, () => {
  const out = py(`${RUN}
now = [0.0]
def sleep(s): now[0] += s
t = keys.Typist(lambda s: calls.append(["keys", s]), lambda: calls.append(["enter"]), sleep, lambda: 0.5, lambda: now[0], 0.3)
res = t.run("ls -la", False)
print(json.dumps({"res": res, "calls": calls}))`) as { res: string; calls: string[][] };
  assert.equal(out.res, "stopped");
  assert.ok(!out.calls.some((c) => c[0] === "enter"));
});

// Leftover text on the prompt (a Send the presenter never ran, half a line typed by hand) would be the
// start of the line a type run executes: the run clears the line first (C-e then C-u, keys, not text),
// and clears it again when the run is stopped, so a stopped run's keys never wait for a later Enter.
const CLEAR = `
calls = []
def make(on_sleep=None, fg=None):
    t = None
    n = [0]
    def sleep(s):
        n[0] += 1
        if on_sleep: on_sleep(t, n[0])
    t = keys.Typist(lambda s: calls.append(["keys", s]), lambda: calls.append(["enter"]), sleep, lambda: 0.5,
                    foreground=fg, clear_line=lambda: calls.append(["clear"]))
    return t
`;

test("type mode clears the prompt line before its first key", { skip }, () => {
  const out = py(`${CLEAR}
res = make().run("id", True)
print(json.dumps({"res": res, "calls": calls}))`) as { res: string; calls: string[][] };
  assert.equal(out.res, "done");
  assert.deepEqual(out.calls, [["clear"], ["keys", "id"], ["enter"]]);
});

test("a stopped type run clears the line it had typed, and never presses Enter", { skip }, () => {
  const out = py(`${CLEAR}
t = make(lambda t, n: t.stop() if n == 3 else None)
res = t.run("ls -la", False)
print(json.dumps({"res": res, "calls": calls}))`) as { res: string; calls: string[][] };
  assert.equal(out.res, "stopped");
  assert.deepEqual(out.calls, [["clear"], ["keys", "l"], ["keys", "s"], ["clear"]]);
});

test("a type run that finds a program in front clears nothing: its keys would go to that program", { skip }, () => {
  const out = py(`${CLEAR}
t = keys.Typist(lambda s: calls.append(["keys", s]), lambda: calls.append(["enter"]), lambda s: None, lambda: 0.5,
                foreground=lambda: "sleep", shell=lambda: "zsh", clear_line=lambda: calls.append(["clear"]))
res = t.run("id", True)
print(json.dumps({"res": res, "calls": calls}))`) as { res: string; calls: string[][] };
  assert.equal(out.res, "still-running");
  assert.deepEqual(out.calls, []);
});

test("keys.py's clear_line sends C-e then C-u as keys (no -l)", { skip }, () => {
  const out = py(`
sent = []
keys.tmux = lambda *a: sent.append(list(a))
keys.clear_line()
print(json.dumps(sent))`) as string[][];
  assert.deepEqual(out, [["send-keys", "-t", "=attack:", "C-e", "C-u"]]);
});

// tmux's command parser ends a command at an argument that ends in ";" (send-keys -l -- "a;" types "a", and a lone ";"
// types nothing), so the stage's key-by-key typing dropped every ";" of a command (the Shellshock payloads). A trailing
// ";" is sent escaped as "\;", which tmux types as ";" (measured with tmux 3.7c in the attacker image).
test("keys.py's send_keys escapes a trailing ; so tmux types it", { skip }, () => {
  const texts = [";", "a;", "a;b", "x\\;", ";;", "id", "() { :; };"];
  const out = py(`
sent = []
keys.tmux = lambda *a: sent.append(list(a))
for t in ${JSON.stringify(texts)}: keys.send_keys(t)
print(json.dumps([s[-1] for s in sent]))`) as string[];
  assert.deepEqual(out, ["\\;", "a\\;", "a;b", "x\\\\;", ";\\;", "id", "() { :; }\\;"]);
});
