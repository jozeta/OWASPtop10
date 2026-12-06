// The preferences service's reader (A08 insecure-deserialization, R5): every read runs in a fresh child process with
// the cookie's text on stdin and one JSON line on stdout, a minimal environment, a timeout that kills the child's whole
// process group, and a bound on reads at once. These tests run the reader with stand-in children (plain scripts, no
// permission model), and check the real child's command line and environment as values.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Busy, CHILD_ENV, READ_BOUNDS, childArgs, createReader } from "../../targets/prefs/src/read.ts";

const dir = mkdtempSync(join(tmpdir(), "prefs-read-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in child script; the reader runs `node <script> <mode>`. */
function child(name: string, body: string): string {
  const file = join(dir, `${name}.mjs`);
  writeFileSync(file, body);
  return file;
}
const reader = (script: string, o: { timeoutMs?: number; slots?: number; queue?: number } = {}) =>
  createReader({ timeoutMs: o.timeoutMs ?? 2_000, slots: o.slots ?? 2, queue: o.queue ?? 8, command: (mode) => [script, mode] });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("the bounds are R5's: 3 s per read, 2 at once, 8 waiting", () => {
  assert.deepEqual(READ_BOUNDS, { timeoutMs: 3_000, slots: 2, queue: 8 });
});

test("the child gets PATH and HOME only", () => {
  assert.deepEqual(CHILD_ENV, { PATH: "/usr/bin:/bin", HOME: "/tmp" });
});

test("the real child runs under the permission model: read access to the app and the vendor folder, child processes for the lesson, nothing else", () => {
  assert.deepEqual(childArgs("naive", "/app/targets/prefs/src/read-child.ts", "/app", "/opt/prefs-vendor"), [
    "--permission",
    "--allow-fs-read=/app",
    "--allow-fs-read=/opt/prefs-vendor",
    "--allow-child-process",
    "/app/targets/prefs/src/read-child.ts",
    "naive",
  ]);
});

test("the text goes in on stdin and the mode as the argument; one JSON line comes back", async () => {
  const s = child("echo", `let t = ""; for await (const c of process.stdin) t += c; process.stdout.write(JSON.stringify({ prefs: { theme: t === process.argv[2] ? "contrast" : "light", lang: "en" } }) + "\\n");`);
  assert.deepEqual(await reader(s).read("fixed", "fixed"), { kind: "read", prefs: { theme: "contrast", lang: "en" } });
  assert.deepEqual(await reader(s).read("fixed", "other"), { kind: "read", prefs: { theme: "light", lang: "en" } });
});

test("a refusal comes back as null prefs; anything that is not exactly the answer's shape is a failed read", async () => {
  assert.deepEqual(await reader(child("null", `process.stdout.write('{"prefs":null}\\n');`)).read("fixed", ""), { kind: "read", prefs: null });
  for (const [name, out] of [
    ["junk", "hello"],
    ["extra", '{"prefs":{"theme":"contrast","lang":"en","role":"admin"}}'],
    ["unknown", '{"prefs":{"theme":"blue","lang":"en"}}'],
    ["nothing", ""],
  ] as const) {
    assert.deepEqual(await reader(child(name, `process.stdout.write(${JSON.stringify(out)} + "\\n");`)).read("fixed", ""), { kind: "failed" }, name);
  }
  assert.deepEqual(await reader(child("exit1", `process.stdout.write('{"prefs":null}\\n'); process.exitCode = 1;`)).read("fixed", ""), { kind: "failed" }, "a non-zero exit");
});

test("the answer waits until the child has ended: a request it started still goes out (T3-C3)", async () => {
  const done = join(dir, "lingered");
  const s = child("linger", `import { writeFileSync } from "node:fs"; process.stdout.write('{"prefs":null}\\n'); setTimeout(() => writeFileSync(${JSON.stringify(done)}, "x"), 300);`);
  const started = Date.now();
  assert.deepEqual(await reader(s).read("fixed", ""), { kind: "read", prefs: null });
  assert.ok(Date.now() - started >= 280, "answered after the child's pending work");
  assert.equal(readFileSync(done, "utf8"), "x");
});

test("a child that never ends is killed at the timeout with its whole process group, a grandchild included", async () => {
  const pidFile = join(dir, "grandchild.pid");
  const s = child("hang", `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs"; const g = spawn("sleep", ["30"], { stdio: "ignore" }); writeFileSync(${JSON.stringify(pidFile)}, String(g.pid)); while (true) {}`);
  const started = Date.now();
  assert.deepEqual(await reader(s, { timeoutMs: 600 }).read("vulnerable", ""), { kind: "timeout" });
  const took = Date.now() - started;
  assert.ok(took >= 550 && took < 3_000, `ended at the timeout (${took} ms)`);
  const grandchild = Number(readFileSync(pidFile, "utf8"));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(grandchild), false, "the grandchild sleep is gone");
});

test("a grandchild left behind by a child that ended is killed with the group too", async () => {
  const pidFile = join(dir, "left.pid");
  const s = child("leave", `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs"; const g = spawn("sleep", ["30"], { stdio: "ignore" }); g.unref(); writeFileSync(${JSON.stringify(pidFile)}, String(g.pid)); process.stdout.write('{"prefs":null}\\n');`);
  assert.deepEqual(await reader(s).read("vulnerable", ""), { kind: "read", prefs: null });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(Number(readFileSync(pidFile, "utf8"))), false, "nothing of the read outlives it");
});

// A process that left the group (a new session, setsid) is not killed with it, and may hold the child's stdout. The read
// must still end, and free its slot, instead of waiting for that pipe to close.
const holder = (name: string, pidFile: string, after: string) =>
  child(name, `import { spawn } from "node:child_process"; import { appendFileSync } from "node:fs"; const g = spawn("sleep", ["30"], { detached: true, stdio: ["ignore", "inherit", "inherit"] }); g.unref(); appendFileSync(${JSON.stringify(pidFile)}, g.pid + "\\n"); ${after}`);
const reap = (pidFile: string) => {
  let pids: number[] = [];
  try {
    pids = readFileSync(pidFile, "utf8").split("\n").filter(Boolean).map(Number);
  } catch {
    return;
  }
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
};

test("a timed-out read ends even when an escaped process still holds its pipes, and its slot is free again", async () => {
  const pidFile = join(dir, "holder-timeout.pid");
  const r = reader(holder("hold-timeout", pidFile, "while (true) {}"), { timeoutMs: 500, slots: 1, queue: 0 });
  try {
    const started = Date.now();
    assert.deepEqual(await r.read("vulnerable", ""), { kind: "timeout" });
    assert.ok(Date.now() - started < 2_000, `ended soon after the timeout (${Date.now() - started} ms)`);
    // The one slot is free: a second read starts instead of being refused as busy.
    assert.deepEqual(await r.read("vulnerable", ""), { kind: "timeout" });
  } finally {
    reap(pidFile);
  }
});

test("a read whose child has exited ends after a short grace, even when an escaped process still holds its pipes", async () => {
  const pidFile = join(dir, "holder-exit.pid");
  try {
    const started = Date.now();
    assert.deepEqual(await reader(holder("hold-exit", pidFile, `process.stdout.write('{"prefs":null}\\n');`), { timeoutMs: 5_000 }).read("fixed", ""), { kind: "read", prefs: null });
    assert.ok(Date.now() - started < 2_000, `did not wait for the held pipe (${Date.now() - started} ms)`);
  } finally {
    reap(pidFile);
  }
});

test("the child's environment is the reader's only", async () => {
  const envFile = join(dir, "env.json");
  process.env["PREFS_TEST_SECRET"] = "not-for-the-child";
  try {
    const s = child("env", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(envFile)}, JSON.stringify(process.env)); process.stdout.write('{"prefs":null}\\n');`);
    await reader(s).read("fixed", "");
    const seen = JSON.parse(readFileSync(envFile, "utf8")) as Record<string, string>;
    // macOS's CoreFoundation adds its own __CF_USER_TEXT_ENCODING to every process; Linux adds nothing.
    for (const k of Object.keys(seen)) if (k.startsWith("__CF_")) delete seen[k];
    assert.deepEqual(seen, CHILD_ENV);
  } finally {
    delete process.env["PREFS_TEST_SECRET"];
  }
});

test("past the running slots and the queue, a read is refused as busy", async () => {
  const s = child("slow", `setTimeout(() => process.stdout.write('{"prefs":null}\\n'), 400);`);
  const r = reader(s, { slots: 1, queue: 1 });
  const first = r.read("fixed", "");
  const second = r.read("fixed", "");
  await assert.rejects(r.read("fixed", ""), Busy);
  assert.deepEqual(await first, { kind: "read", prefs: null });
  assert.deepEqual(await second, { kind: "read", prefs: null });
});
