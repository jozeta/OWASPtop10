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

/**
 * A small process table that answers signals as Linux does: SIGSTOP stops a process (state T), SIGKILL makes it a
 * zombie (Z). A process in `forkers` that is running forks a new child (a forker too) every time the table is read.
 */
function kernel(rows: [number, number, string?][], forkers: number[] = [], immortal: number[] = []) {
  const procs = table(rows);
  const forking = new Set(forkers);
  const signals: string[] = [];
  let next = 1000;
  return {
    signals,
    procs,
    read: (): ReadonlyMap<number, Proc> => {
      for (const pid of [...forking]) {
        if (procs.get(pid)?.state !== "S") continue;
        const child = next++;
        procs.set(child, { ppid: pid, state: "S" });
        forking.add(child);
      }
      return new Map(procs);
    },
    kill: (pid: number, signal: "SIGSTOP" | "SIGKILL") => {
      signals.push(`${signal} ${pid}`);
      if (immortal.includes(pid)) return;
      const p = procs.get(pid);
      if (!p || p.state === "Z") throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      p.state = signal === "SIGSTOP" ? "T" : "Z";
    },
  };
}

test("sweep stops every stray first, so a fork loop can't outrun it, then kills them all: none is left", async () => {
  // A stray that forks on every read, and docker exec's tree beside it.
  const k = kernel([[1, 0], [10, 1], [50, 0], [51, 50]], [10]);
  const swept = await sweep({ self: 1, read: k.read, kill: k.kill, pauseMs: 0 });
  assert.equal(swept.left, 0);
  const lastStop = k.signals.findLastIndex((x) => x.startsWith("SIGSTOP"));
  const firstKill = k.signals.findIndex((x) => x.startsWith("SIGKILL"));
  assert.ok(lastStop < firstKill, `every stop before any kill: ${k.signals.join(", ")}`);
  for (const [pid, p] of k.procs) assert.ok([1, 50, 51].includes(pid) ? p.state === "S" : p.state === "Z", `${pid} ${p.state}`);
  assert.equal(swept.signalled, k.procs.size - 3);
});

test("sweep fails closed: a stray that outlives every round is reported as left", async () => {
  const k = kernel([[1, 0], [10, 1], [11, 1]], [], [11]);
  const swept = await sweep({ self: 1, read: k.read, kill: k.kill, pauseMs: 0 });
  assert.equal(swept.left, 1);
  assert.ok(k.signals.filter((x) => x === "SIGKILL 11").length >= 2, "it kept trying");
  // A stray that is gone before its signal (ESRCH) is fine.
  const gone = kernel([[1, 0], [10, 1, "Z"]]);
  assert.deepEqual(await sweep({ self: 1, read: gone.read, kill: gone.kill, pauseMs: 0 }), { signalled: 0, left: 0 });
});

test("sweep acts only as PID 1: anywhere else (this test's own process) it never reads or signals anything", async () => {
  let touched = false;
  assert.deepEqual(await sweep({ read: () => ((touched = true), table([[1, 0]])), kill: () => void (touched = true) }), { signalled: 0, left: 0 });
  assert.equal(touched, false);
});
