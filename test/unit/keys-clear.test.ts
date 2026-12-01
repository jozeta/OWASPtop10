import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// attacker/keys.py's clear (a fresh guided presentation starts with a clean terminal): {"clear": true} on
// the same /send endpoint empties the prompt line, the screen and the history, but only while the pane's
// login shell is in front, so a running command is never interrupted. keys.py is imported (it does nothing
// until main()) in a python3 -I child, with fakes for tmux.

const keys = new URL("../../attacker/keys.py", import.meta.url).pathname;
const hasPython = spawnSync("python3", ["-I", "-c", "pass"]).status === 0;
const skip = !hasPython && "python3 missing";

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

test('only exactly {"clear": true} is a clear', { skip }, () => {
  const out = py(`
print(json.dumps([keys.parse_body(b) for b in [
  {"clear": True}, {"clear": False}, {"clear": 1}, {"clear": "true"}, {"clear": True, "text": "id"},
  {"clear": True, "type": True}, {"clear": True, "run": "run-12345678"}, {"clear": True, "stop": True}, {"clear": True, "screen": True},
]]))`);
  assert.deepEqual(out, [["clear", null, false], null, null, null, null, null, null, null, null]);
});

// The history size tmux reports after each poll, in order; the fake records each read as ["size"].
function clearCalls(sizes: (number | null)[]): { result: string; calls: unknown[][] } {
  return py(`
calls = []
sizes = ${JSON.stringify(sizes).replace(/null/g, "None")}
def size():
    calls.append(["size"])
    return sizes.pop(0) if sizes else 7
r = keys.clear_pane(lambda: "bash", lambda: "bash", lambda *a: calls.append(list(a)), lambda s: calls.append(["sleep", s]), size)
print(json.dumps({"result": r, "calls": calls}))`) as { result: string; calls: unknown[][] };
}
const CLEAR_START = [
  ["send-keys", "-t", "=attack:", "C-e", "C-u"],
  ["send-keys", "-t", "=attack:", "C-l"],
  ["clear-history", "-t", "=attack:"],
];
const poll = [
  ["sleep", 0.1],
  ["size"],
];

test("an idle pane is cleared: the prompt line, the screen, the history, then the history again once it is stable", { skip }, () => {
  // The shell redraws on C-l (tmux scrolls the cleared screen into the history): 0, then 3, then 3 again.
  const out = clearCalls([0, 3, 3]);
  assert.equal(out.result, "cleared");
  assert.deepEqual(out.calls, [...CLEAR_START, ...poll, ...poll, ...poll, ["clear-history", "-t", "=attack:"]]);
});

test("the history counts as stable only after the minimum wait, and the wait is bounded at about 1 s", { skip }, () => {
  // Stable at once (the shell hasn't drawn yet): it still waits two polls.
  assert.deepEqual(clearCalls([0, 0]).calls, [...CLEAR_START, ...poll, ...poll, ["clear-history", "-t", "=attack:"]]);
  // Never stable (or unreadable): at most ten polls, then the second clear-history all the same.
  const never = clearCalls([1, 2, 3, 4, 5, 6, null, 8, 9, 10, 11, 12]);
  assert.deepEqual(never.calls, [...CLEAR_START, ...Array.from({ length: 10 }, () => poll).flat(), ["clear-history", "-t", "=attack:"]]);
});

test("a pane with another program in front is left alone (still running)", { skip }, () => {
  const out = py(`
calls = []
r = keys.clear_pane(lambda: "sleep", lambda: "bash", lambda *a: calls.append(list(a)), lambda s: calls.append(["sleep", s]))
print(json.dumps({"result": r, "calls": calls}))`) as { result: string; calls: unknown[][] };
  assert.deepEqual(out, { result: "still-running", calls: [] });
});

test("a pane whose foreground or login shell tmux can't name is a tmux failure (502), not still running", { skip }, () => {
  const out = py(`
calls = []
res = [keys.clear_pane(f, s, lambda *a: calls.append(list(a)), lambda s: None) for f, s in [(lambda: None, lambda: "bash"), (lambda: "bash", lambda: None)]]
print(json.dumps({"results": res, "calls": calls}))`) as { results: string[]; calls: unknown[] };
  assert.deepEqual(out, { results: ["tmux-failed", "tmux-failed"], calls: [] });
  const src = readFileSync(keys, "utf8");
  assert.match(src.slice(src.indexOf("def do_POST")), /if result == "tmux-failed":\s*\n\s*return self\.reply\(502, \{"error": "tmux failed"\}\)/);
});

test("a named stop that arrives while a clear or a plain Send (no run id) holds the lock is kept for its run", { skip }, () => {
  const out = py(`
t = keys.Typist(lambda s: None, lambda: None, lambda s: None)
t.begin()  # a clear or a Send: the handler's begin(None)
answer = t.stop("run-12345678")
t.finish()
t.begin("run-12345678")
stopped = t._is_stopped()
t.finish()
print(json.dumps({"answer": answer, "stopped": stopped}))`);
  assert.deepEqual(out, { answer: "idle", stopped: true });
});

test("the handler's clear takes RUN_LOCK: a clear while a run holds it is busy", { skip }, () => {
  const src = readFileSync(keys, "utf8");
  const handler = src.slice(src.indexOf("def do_POST"));
  const lock = handler.indexOf("RUN_LOCK.acquire(blocking=False)");
  const clear = handler.indexOf('kind == "clear"');
  assert.ok(lock > 0 && clear > lock, "the clear is handled after RUN_LOCK is taken");
});
