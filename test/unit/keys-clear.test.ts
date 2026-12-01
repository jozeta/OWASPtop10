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

test("an idle pane is cleared: the prompt line, the screen, then the history", { skip }, () => {
  const out = py(`
calls = []
r = keys.clear_pane(lambda: "bash", lambda: "bash", lambda *a: calls.append(list(a)), lambda s: calls.append(["sleep", s]))
print(json.dumps({"result": r, "calls": calls}))`) as { result: string; calls: unknown[][] };
  assert.equal(out.result, "cleared");
  assert.deepEqual(out.calls, [
    ["send-keys", "-t", "=attack:", "C-e", "C-u"],
    ["send-keys", "-t", "=attack:", "C-l"],
    ["sleep", 0.3],
    ["clear-history", "-t", "=attack:"],
  ]);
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
