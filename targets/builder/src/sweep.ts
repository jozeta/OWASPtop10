// The process sweep (A08, lab plumbing outside every Fix diff; byte-identical in targets/builder/src and
// targets/agent/src). The server is its container's PID 1 (exec-form CMD, no init), so a process that leaves its step's
// group (`setsid`, Node's `detached`) is re-parented to the server when its parent ends: every process the server ever
// started, directly or not, is in the server's tree. `sweep` SIGSTOPs, then SIGKILLs every live process of that tree
// but the server, and reads /proc once more to say whether any is left (the callers then refuse to run). What `docker exec` starts (the healthcheck, a test) begins outside the
// container (parent 0), so it is spared; Linux's kill(-1) would not spare it. It acts only in a process that is PID 1
// (anywhere else, a unit test's runner say, the caller's tree is not one service's), and without /proc not at all.
// Killed orphans stay as zombies of the server (Node reaps only its own children) until Reset restarts the service;
// they hold a pid each, inside the container's pids limit.
import { readFileSync, readdirSync } from "node:fs";

export interface Proc {
  ppid: number;
  /** The state letter of /proc/<pid>/stat: R, S, D, Z, … */
  state: string;
}

/** Every process's parent and state, from `root` (/proc). */
export function readProcs(root = "/proc"): Map<number, Proc> {
  const procs = new Map<number, Proc>();
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return procs;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = readFileSync(`${root}/${entry}/stat`, "utf8");
      // The name is in parentheses and may hold either: the fields after the last ")" are the state, then the parent.
      const [state = "", ppid = ""] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (/^\d+$/.test(ppid)) procs.set(Number(entry), { ppid: Number(ppid), state });
    } catch {
      // Gone between the listing and the read.
    }
  }
  return procs;
}

/** The live processes descended from `self`, at any depth, not `self` itself. */
export function strays(procs: ReadonlyMap<number, Proc>, self: number): number[] {
  const out: number[] = [];
  for (const [pid, proc] of procs) {
    if (pid === self || proc.state === "Z") continue;
    const seen = new Set<number>();
    let parent = proc.ppid;
    while (parent !== self && procs.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = procs.get(parent)!.ppid;
    }
    if (parent === self) out.push(pid);
  }
  return out;
}

export interface SweepOptions {
  self?: number;
  read?: () => ReadonlyMap<number, Proc>;
  kill?: (pid: number, signal: "SIGSTOP" | "SIGKILL") => void;
  /** The wait between rounds, for a signal to take effect. */
  pauseMs?: number;
}

export interface Swept {
  /** How many processes were signalled. */
  signalled: number;
  /** How many live strays a last read still found: more than 0 means the sweep failed, and the caller refuses to run. */
  left: number;
}

const ROUNDS = 10;
/** Stopped (SIGSTOP) or traced: such a process can't fork any more. */
const STOPPED = new Set(["T", "t"]);

/**
 * Stops every stray first (SIGSTOP, round after round until none is left running, so none can fork while the sweep
 * runs), then kills them all (SIGKILL), then reads /proc once more. It fails closed: `left` says whether any stray
 * outlived it, and the builder and the agent then refuse their next build or install.
 */
export async function sweep(o: SweepOptions = {}): Promise<Swept> {
  if (o.self === undefined && process.pid !== 1) return { signalled: 0, left: 0 };
  const self = o.self ?? process.pid;
  const read = o.read ?? (() => readProcs());
  const kill = o.kill ?? ((pid: number, signal: "SIGSTOP" | "SIGKILL") => process.kill(pid, signal));
  const pause = () => new Promise((resolve) => setTimeout(resolve, o.pauseMs ?? 20));
  const signalled = new Set<number>();
  const send = (pid: number, signal: "SIGSTOP" | "SIGKILL") => {
    try {
      kill(pid, signal);
      signalled.add(pid);
    } catch {
      // Already gone.
    }
  };
  for (let round = 0; round < ROUNDS; round++) {
    const procs = read();
    const running = strays(procs, self).filter((pid) => !STOPPED.has(procs.get(pid)!.state));
    if (running.length === 0) break;
    for (const pid of running) send(pid, "SIGSTOP");
    await pause();
  }
  for (let round = 0; round < ROUNDS; round++) {
    const found = strays(read(), self);
    if (found.length === 0) break;
    for (const pid of found) send(pid, "SIGKILL");
    await pause();
  }
  return { signalled: signalled.size, left: strays(read(), self).length };
}
