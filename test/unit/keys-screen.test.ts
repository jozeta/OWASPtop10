import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// attacker/keys.py's screen read (Back on a terminal step): {"screen": true} on the same /send endpoint
// answers the pane's text from a read-only `tmux capture-pane -p -e`, cut to its last 64 KiB. keys.py is
// imported (it does nothing until main()) in a python3 -I child, with a fake for tmux.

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
  const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
}

test('only exactly {"screen": true} is a screen read', { skip }, () => {
  const out = py(`
print(json.dumps([keys.parse_body(b) for b in [
  {"screen": True}, {"screen": False}, {"screen": 1}, {"screen": True, "text": "id"}, {"screen": True, "type": True}, {"screen": "true"},
]]))`);
  assert.deepEqual(out, [["screen", null, false], null, null, null, null, null]);
});

test("the screen is read with a read-only capture-pane of the attack pane, colours kept", { skip }, () => {
  const out = py(`
calls = []
class R:
    returncode = 0
    stdout = b"\\x1b[31mroot\\x1b[0m$ id\\nuid=0(root)\\n"
def run(args, **kw):
    calls.append(args)
    return R()
keys.subprocess.run = run
print(json.dumps({"text": keys.capture_screen(), "calls": calls}))`) as { text: string; calls: string[][] };
  assert.equal(out.text, "\u001b[31mroot\u001b[0m$ id\nuid=0(root)\n");
  assert.deepEqual(out.calls, [["tmux", "capture-pane", "-p", "-e", "-t", "=attack:"]]);
});

test("a huge screen is cut to its last 64 KiB at a line start, and bad UTF-8 is replaced", { skip }, () => {
  const out = py(`
big = (b"x" * 100 + b"\\n") * 2000 + b"last line \\xff\\n"
print(json.dumps({"text": keys.bound_screen(big), "max": keys.MAX_SCREEN}))`) as { text: string; max: number };
  assert.equal(out.max, 64 * 1024);
  assert.ok(Buffer.byteLength(out.text) <= 64 * 1024);
  assert.ok(out.text.endsWith("last line �\n"));
  assert.match(out.text, /^x{100}\n/, "starts at a line, not inside an escape sequence");
});

test("a failed capture is an OSError (the handler answers 502)", { skip }, () => {
  const out = py(`
class R:
    returncode = 1
    stdout = b""
keys.subprocess.run = lambda args, **kw: R()
try:
    keys.capture_screen()
    print(json.dumps("no error"))
except OSError:
    print(json.dumps("OSError"))`);
  assert.equal(out, "OSError");
});
