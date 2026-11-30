// The keys service's type mode waits for the command it ran to end (attacker/keys.py, WAIT_S): the
// answer arrives only after the command, so the guided stage's still (the screen read right after it)
// holds the command's output, and a replay never types into a program that still runs.
// The keys service listens on the attacker's `front` address only; the test asks it from inside the
// attacker container, as the presenter would.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose } from "./helpers.ts";

const KEYS = "http://10.67.0.20:7001/send";

/** POSTs `body` to the keys service from the attacker box; returns the status, the body and the seconds it took. */
async function keys(body: unknown): Promise<{ status: number; body: string; seconds: number }> {
  const py = `
import json, sys, time, urllib.request, urllib.error
req = urllib.request.Request(${JSON.stringify(KEYS)}, data=sys.argv[1].encode(), headers={"content-type": "application/json"})
t = time.monotonic()
try:
    r = urllib.request.urlopen(req, timeout=120); status, text = r.status, r.read().decode()
except urllib.error.HTTPError as e:
    status, text = e.code, e.read().decode()
print(json.dumps({"status": status, "body": text, "seconds": time.monotonic() - t}))`;
  const r = await compose("exec", "-T", "attacker", "python3", "-I", "-c", py, JSON.stringify(body));
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!) as { status: number; body: string; seconds: number };
}

async function clearLine(): Promise<void> {
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u", "C-l");
  await new Promise((r) => setTimeout(r, 300));
  await compose("exec", "-T", "attacker", "tmux", "clear-history", "-t", "=attack:");
}

test("a typed command that runs about 3 s is answered after it ends, and the screen then holds its output", { timeout: 60_000 }, async () => {
  await clearLine();
  const marker = `KEYS-WAIT-${Date.now()}`;
  const typed = await keys({ text: `sleep 3; echo ${marker}-OUT`, type: true, instant: true, run: "run-stacktest-1" });
  assert.equal(typed.status, 204, typed.body);
  assert.ok(typed.seconds >= 3, `answered after ${typed.seconds} s, before the command ended`);
  assert.ok(typed.seconds < 8, `answered ${typed.seconds} s later`);
  const screen = await keys({ screen: true });
  assert.equal(screen.status, 200);
  assert.match((JSON.parse(screen.body) as { text: string }).text, new RegExp(`${marker}-OUT`), "the output is on the screen when the answer arrives");
  await clearLine();
});

test("a type run while an earlier command still runs (a retry after running) is refused: nothing is typed into it", { timeout: 60_000 }, async () => {
  await clearLine();
  // An earlier run's command, still in front of the shell.
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "-l", "--", "sleep 8");
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "Enter");
  await new Promise((r) => setTimeout(r, 800));
  const typed = await keys({ text: "echo TYPED-INTO-SLEEP", type: true, instant: true, run: `run-stacktest-${Date.now()}` });
  assert.equal(typed.status, 409, typed.body);
  assert.deepEqual(JSON.parse(typed.body), { error: "still running" });
  assert.ok(typed.seconds < 2, "refused at once, not after a wait");
  const screen = (JSON.parse((await keys({ screen: true })).body) as { text: string }).text;
  assert.doesNotMatch(screen, /TYPED-INTO-SLEEP/);
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-c");
  await new Promise((r) => setTimeout(r, 500));
  // The shell is back in front: the same run now types and runs.
  const after = await keys({ text: "echo SHELL-BACK", type: true, instant: true, run: `run-stacktest-${Date.now()}b` });
  assert.equal(after.status, 204, after.body);
  await clearLine();
});

test("a stop that names a run before the run arrives keeps it from typing anything", { timeout: 30_000 }, async () => {
  await clearLine();
  const run = `run-stacktest-${Date.now()}`;
  assert.equal((await keys({ stop: true, run })).status, 204);
  const typed = await keys({ text: "echo SHOULD-NOT-BE-TYPED", type: true, instant: true, run });
  assert.equal(typed.status, 409);
  assert.deepEqual(JSON.parse(typed.body), { error: "stopped" });
  const screen = (JSON.parse((await keys({ screen: true })).body) as { text: string }).text;
  assert.doesNotMatch(screen, /SHOULD-NOT-BE-TYPED/);
  await clearLine();
});

const ESC = String.fromCharCode(27);
const plain = (screen: string): string[] => screen.split(ESC).map((part, i) => (i === 0 ? part : part.replace(/^\[[0-9;]*m/, ""))).join("").split("\n").map((l) => l.trimEnd());

test("leftover text on the prompt plus a type run runs exactly the lesson's command", { timeout: 30_000 }, async () => {
  await clearLine();
  const marker = `KEYS-CLEAR-${Date.now()}`;
  // Text a Send left on the prompt, never run, with the cursor inside it: without the clear it would be
  // part of the typed line.
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "-l", "--", "echo LEFTOVER-");
  await new Promise((r) => setTimeout(r, 300));
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "Left", "Left", "Left");
  const typed = await keys({ text: `echo ${marker}`, type: true, instant: true, run: `run-stacktest-${Date.now()}` });
  assert.equal(typed.status, 204, typed.body);
  const screen = (JSON.parse((await keys({ screen: true })).body) as { text: string }).text;
  assert.ok(plain(screen).includes(marker), `the output line is exactly the marker:\n${screen}`);
  assert.doesNotMatch(screen, /LEFTOVER/, "the leftover text was cleared before typing");
  await clearLine();
});

test("a stopped type run leaves an empty prompt: its keys never wait for a later Enter", { timeout: 30_000 }, async () => {
  await clearLine();
  const run = `run-stacktest-${Date.now()}`;
  const typing = keys({ text: `echo STOPPED-RUN-KEYS-${"x".repeat(30)}`, type: true, run });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await keys({ stop: true, run })).status, 204);
  const typed = await typing;
  assert.equal(typed.status, 409, typed.body);
  await new Promise((r) => setTimeout(r, 300));
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "Enter");
  await new Promise((r) => setTimeout(r, 500));
  const screen = (JSON.parse((await keys({ screen: true })).body) as { text: string }).text;
  assert.ok(!plain(screen).some((l) => l.startsWith("STOPPED-RUN-KEYS")), `nothing of the stopped run ran:\n${screen}`);
  await clearLine();
});
