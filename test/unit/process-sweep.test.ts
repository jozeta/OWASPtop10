// A08: the process sweep of the two services that run a package's code (the builder's builds, the agent's installs).
// Each server is its container's PID 1, so a process that left its step's group (`setsid`, Node's `detached`) is
// re-parented to the server: the sweep kills every live process descended from the server, and spares what
// `docker exec` started (a healthcheck, a test), whose tree starts outside the container (parent 0). The two services'
// copies are byte-identical (each image copies only its own src/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProcs, strays, sweep } from "../../targets/builder/src/sweep.ts";
import type { Proc } from "../../targets/builder/src/sweep.ts";

test("the builder's and the agent's sweep.ts are the same file", () => {
  assert.equal(readFileSync("targets/agent/src/sweep.ts", "utf8"), readFileSync("targets/builder/src/sweep.ts", "utf8"));
});

test("readProcs reads each process's parent and state from /proc/<pid>/stat, also when its name holds spaces and parentheses", () => {
  const root = mkdtempSync(join(tmpdir(), "proc-"));
  try {
    const stat = (pid: number, line: string) => {
      mkdirSync(join(root, String(pid)));
      writeFileSync(join(root, String(pid), "stat"), line);
    };
    stat(1, "1 (node) S 0 1 1 0 -1 4194560 1 0 0 0");
    stat(40, "40 (sh) S 1 40 40 0 -1 4194304 1 0 0 0");
    stat(41, "41 (a (b) c) R 40 40 40 0 -1 4194304 1 0 0 0");
    stat(42, "42 (sleep) Z 1 42 42 0 -1 4194304 1 0 0 0");
    mkdirSync(join(root, "self"));
    mkdirSync(join(root, "77")); // gone before its stat was read
    assert.deepEqual(
      [...readProcs(root)].sort(([a], [b]) => a - b),
      [
        [1, { ppid: 0, state: "S" }],
        [40, { ppid: 1, state: "S" }],
        [41, { ppid: 40, state: "R" }],
        [42, { ppid: 1, state: "Z" }],
      ],
    );
    assert.deepEqual([...readProcs(join(root, "missing"))], [], "no /proc (not Linux): nothing");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const table = (rows: [number, number, string?][]): Map<number, Proc> => new Map(rows.map(([pid, ppid, state = "S"]) => [pid, { ppid, state }]));

test("strays: every live process descended from the server, at any depth; not the server, not a zombie, not what docker exec started", () => {
  const procs = table([
    [1, 0], // the server
    [10, 1], // a build step, or a process that left its group and was re-parented to PID 1
    [11, 10],
    [12, 11],
    [13, 1, "Z"], // killed already, waiting to be reaped
    [50, 0], // docker exec: a healthcheck or a test
    [51, 50],
    [52, 51],
  ]);
  assert.deepEqual(strays(procs, 1).sort((a, b) => a - b), [10, 11, 12]);
  assert.deepEqual(strays(table([[1, 0], [50, 0]]), 1), []);
  // A parent missing from the table (it ended between reads) or a loop never counts as the server's.
  assert.deepEqual(strays(table([[1, 0], [20, 99], [30, 31], [31, 30]]), 1), []);
});

test("sweep kills the strays and reads again until none is left, at most a few rounds", async () => {
  const killed: number[] = [];
  let reads = 0;
  // A stray that forked once more while the first round ran.
  const rounds = [table([[1, 0], [10, 1], [50, 0]]), table([[1, 0], [10, 1, "Z"], [11, 1], [50, 0]]), table([[1, 0], [10, 1, "Z"], [11, 1, "Z"], [50, 0]])];
  const n = await sweep({ self: 1, read: () => rounds[Math.min(reads++, rounds.length - 1)]!, kill: (pid) => void killed.push(pid), pauseMs: 0 });
  assert.equal(n, 2);
  assert.deepEqual(killed, [10, 11]);
  assert.equal(reads, 3);
  // One that never dies: the sweep gives up after its rounds instead of spinning.
  let forever = 0;
  await sweep({ self: 1, read: () => table([[1, 0], [10, 1]]), kill: () => void forever++, pauseMs: 0 });
  assert.ok(forever >= 2 && forever <= 10, `${forever} rounds`);
  // Not PID 1 (this test's own process): the default sweep never reads or kills anything.
  let touched = false;
  assert.equal(await sweep({ read: () => ((touched = true), table([[1, 0]])), kill: () => void (touched = true) }), 0);
  assert.equal(touched, false);
  // A kill that fails (the process is already gone) is fine.
  await sweep({ self: 1, read: (() => { let i = 0; return () => (i++ === 0 ? table([[1, 0], [10, 1]]) : table([[1, 0]])); })(), kill: () => { throw Object.assign(new Error("ESRCH"), { code: "ESRCH" }); }, pauseMs: 0 });
});
