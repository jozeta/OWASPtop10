import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// attacker/keys.py's type mode after Enter: the run ends only when the pane's foreground command is the
// shell again (bounded, then "running"), so the stage's still holds the command's output and a replay never
// types into a program that still runs. And a stop that names a run ends it even when it arrives first.

const keys = new URL("../../attacker/keys.py", import.meta.url).pathname;
const hasPython = spawnSync("python3", ["-I", "-c", "pass"]).status === 0;
const skip = !hasPython && "python3 missing";

function py(steps: string): unknown {
  const script = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("keys", ${JSON.stringify(keys)})
keys = importlib.util.module_from_spec(spec); spec.loader.exec_module(keys)
calls = []
now = [0.0]
def sleep(s): now[0] += s
def clock(): return now[0]
${steps}
`;
  const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
}

/** A fake foreground: the shell until Enter, then `cmd` until `runs_for` seconds after it, then the shell. */
const FG = `
entered_at = [None]
def enter():
    entered_at[0] = now[0]
    calls.append(["enter"])
def make_fg(cmd, runs_for):
    def fg():
        if entered_at[0] is None or now[0] - entered_at[0] >= runs_for: return "zsh"
        return cmd
    return fg
`;

test("after Enter the run waits until the shell is the foreground again, then is done", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=make_fg("sleep", 3.0))
res = t.run("sleep 3", True)
print(json.dumps({"res": res, "after": now[0] - entered_at[0]}))`) as { res: string; after: number };
  assert.equal(out.res, "done");
  assert.ok(out.after >= 3.0, `answered ${out.after} s after Enter`);
  assert.ok(out.after < 4.5, `not much later: ${out.after}`);
});

test("a quick command is done soon after Enter, once the shell has stayed the foreground", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=make_fg("id", 0.0))
res = t.run("id", True)
print(json.dumps({"res": res, "after": now[0] - entered_at[0]}))`) as { res: string; after: number };
  assert.equal(out.res, "done");
  assert.ok(out.after >= 0.5 && out.after <= 1.5, `${out.after}`);
});

test("a loop that is between two commands for a moment is not taken as done", { skip }, () => {
  const out = py(`${FG}
seq = iter(["curl", "zsh", "curl", "curl", "zsh", "zsh", "zsh", "zsh", "zsh"])
last = ["zsh"]
def fg():
    if entered_at[0] is None: return "zsh"
    last[0] = next(seq, "zsh")
    return last[0]
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=fg)
res = t.run("for d in a b; do curl x; done", True)
print(json.dumps({"res": res, "left": list(seq)}))`) as { res: string; left: string[] };
  assert.equal(out.res, "done");
  assert.ok(out.left.length <= 2, "it waited past the one shell sample between the two curls");
});

test("a command still running after the wait bound answers running", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=make_fg("john", 10_000), wait_s=90)
res = t.run("john x", True)
print(json.dumps({"res": res, "after": now[0] - entered_at[0], "wait": keys.WAIT_S}))`) as { res: string; after: number; wait: number };
  assert.equal(out.res, "running");
  assert.equal(out.wait, 90);
  assert.ok(out.after >= 90 && out.after < 92, `${out.after}`);
});

test("a stop while the command runs ends the wait at once (late: Enter was pressed)", { skip }, () => {
  const out = py(`${FG}
t = None
def sleep_stop(s):
    sleep(s)
    if entered_at[0] is not None and now[0] - entered_at[0] > 2: answers.append(t.stop())
answers = []
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep_stop, lambda: 0.5, clock, foreground=make_fg("sqlmap", 60))
res = t.run("sqlmap -u x", True)
print(json.dumps({"res": res, "after": now[0] - entered_at[0], "first": answers[0]}))`) as { res: string; after: number; first: string };
  assert.equal(out.res, "running");
  assert.equal(out.first, "late");
  assert.ok(out.after < 4, `${out.after}`);
});

test("the typing keeps its own deadline; the wait after Enter does not count against it", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, 15, foreground=make_fg("hydra", 30))
res = t.run("hydra -I x", False)
print(json.dumps({"res": res, "enters": sum(1 for c in calls if c[0] == "enter")}))`) as { res: string; enters: number };
  assert.equal(out.res, "done");
  assert.equal(out.enters, 1);
});

test("Esc before the type request arrives: a stop that names the run keeps that run from starting", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=make_fg("id", 0))
early = t.stop("run-aaaaaaaa")
t.begin("run-aaaaaaaa")
res = t.run("id", True)
t.finish()
other = t.stop("run-bbbbbbbb")
t.begin("run-cccccccc")
res2 = t.run("id", True)
t.finish()
print(json.dumps({"early": early, "res": res, "other": other, "res2": res2, "calls": calls}))`) as { early: string; res: string; other: string; res2: string; calls: string[][] };
  assert.equal(out.early, "idle");
  assert.equal(out.res, "stopped");
  assert.equal(out.res2, "done", "a stop for another run does not stop this one");
  assert.deepEqual(out.calls, [["keys", "id"], ["enter"]], "the stopped run typed nothing");
});

test("parse_body and run_of: a run id is optional, a word of 8 to 64 characters", { skip }, () => {
  const out = py(`
print(json.dumps([[keys.parse_body(b), keys.run_of(b)] for b in [
  {"text": "x", "type": True, "run": "run-12345678"},
  {"stop": True, "run": "run-12345678"},
  {"stop": True},
  {"text": "x", "type": True, "run": "bad id!"},
  {"stop": True, "run": "short"},
  {"stop": True, "run": 5},
  {"text": "x", "run": "run-12345678"},
]]))`) as [unknown, unknown][];
  assert.deepEqual(out, [
    [["type", "x", false], "run-12345678"],
    [["stop", null, false], "run-12345678"],
    [["stop", null, false], null],
    [null, null],
    [null, null],
    [null, null],
    [null, "run-12345678"], // a plain Send may not carry a run: parse_body refuses the body
  ]);
});

test("a run that starts while another program is in front (a retry after running) types nothing: still running", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=lambda: "john", shell=lambda: "zsh")
res = t.run("john --show x", True)
print(json.dumps({"res": res, "calls": calls}))`) as { res: string; calls: string[][] };
  assert.equal(out.res, "still-running");
  assert.deepEqual(out.calls, [], "no key, no Enter");
});

test("the wait compares with the pane's login shell, not with whatever was in front at the start", { skip }, () => {
  const out = py(`${FG}
t = keys.Typist(lambda s: calls.append(["keys", s]), enter, sleep, lambda: 0.5, clock, foreground=make_fg("sleep", 3.0), shell=lambda: "zsh")
res = t.run("sleep 3", True)
print(json.dumps({"res": res, "after": now[0] - entered_at[0]}))`) as { res: string; after: number };
  assert.equal(out.res, "done");
  assert.ok(out.after >= 3.0, `${out.after}`);
});

test("login_shell is the name of the pane's first process (its pane_pid), read from /proc", { skip }, () => {
  const out = py(`
import os, tempfile
root = tempfile.mkdtemp()
os.makedirs(os.path.join(root, "4321"))
open(os.path.join(root, "4321", "comm"), "w").write("zsh\\n")
keys.PROC = root
class R:
    returncode = 0
    stdout = b"4321\\n"
seen = []
def run(args, **kw):
    seen.append(args)
    return R()
keys.subprocess.run = run
good = keys.login_shell()
R.stdout = b"not-a-pid\\n"
bad = keys.login_shell()
print(json.dumps({"good": good, "bad": bad, "args": seen[0]}))`) as { good: string; bad: string | null; args: string[] };
  assert.equal(out.good, "zsh");
  assert.equal(out.bad, null);
  assert.deepEqual(out.args, ["tmux", "display-message", "-p", "-t", "=attack:", "#{pane_pid}"]);
});
