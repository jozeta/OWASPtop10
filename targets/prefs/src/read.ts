// How the preferences service reads a cookie (A08 insecure-deserialization, R5). Lab plumbing, the same in every mode
// and outside the lesson's Fix diff: what differs per mode is the reader read-child.ts calls.
//  - Every read runs in a fresh child, `node --permission … read-child.ts <mode>`: read access to the app and the
//    vendor folder, child processes (the lesson's payload runs `id`), no writes, no workers. The text goes in on stdin,
//    one JSON line `{"prefs": …}` comes back on stdout.
//  - Its environment is PATH and HOME only: nothing of the service's own.
//  - It runs in a process group of its own (detached), which is killed whole at 3 s, and again once the child has
//    ended, so nothing a payload started in that group outlives its read. The answer waits for the child to end: a
//    request the child started (the payload's callback) still goes out (T3-C3). A process that left the group (a new
//    session) is out of that kill's reach; its hold on the child's pipes is cut, so it can't keep a read slot taken.
//  - At most 2 reads run at once and 8 wait; any more is refused as busy.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isPrefs } from "./prefs.ts";
import type { Prefs } from "./prefs.ts";

export const READ_BOUNDS = { timeoutMs: 3_000, slots: 2, queue: 8 } as const;
export const CHILD_ENV: Readonly<Record<string, string>> = { PATH: "/usr/bin:/bin", HOME: "/tmp" };
/** How long the pipes may stay open after the child exited (its last output still on its way), then they are closed. */
const EXIT_GRACE_MS = 250;
/** Bytes of the child's stdout kept: one answer line is far shorter. */
const MAX_OUTPUT = 4 * 1024;

const CHILD = fileURLToPath(new URL("./read-child.ts", import.meta.url));
/** The image's /app (the repository root there): its package.json and the service's own source. */
const APP_ROOT = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
const VENDOR = "/opt/prefs-vendor";

/** The real child's command line after `node`. */
export function childArgs(mode: string, child = CHILD, appRoot = APP_ROOT, vendor = VENDOR): string[] {
  return ["--permission", `--allow-fs-read=${appRoot}`, `--allow-fs-read=${vendor}`, "--allow-child-process", child, mode];
}

/** Every slot and queue place is taken. */
export class Busy extends Error {
  constructor() {
    super("The preferences service is busy. Try again in a moment.");
  }
}

export type ReadOutcome = { kind: "read"; prefs: Prefs | null } | { kind: "timeout" } | { kind: "failed" };

/** The child's answer line: `{"prefs":null}` or `{"prefs":<exactly a Prefs>}`; anything else is undefined. */
function answerOf(stdout: string): Prefs | null | undefined {
  const line = stdout.split("\n")[0] ?? "";
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).join() !== "prefs") return undefined;
  const prefs = (value as { prefs: unknown }).prefs;
  return prefs === null ? null : isPrefs(prefs) ? { theme: prefs.theme, lang: prefs.lang } : undefined;
}

/** Kills a process group; one that is already gone is fine. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // ESRCH: nothing left in the group.
  }
}

function runChild(args: string[], text: string, timeoutMs: number): Promise<ReadOutcome> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: CHILD_ENV, cwd: "/tmp", detached: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    // A process that left the group (a new session) survives the group kill and may still hold the child's stdout or
    // stderr, so the pipes would never close: they are closed from this side instead, so the read ends and its slot is
    // free. At the timeout at once; after an exit once a short grace has let the last output arrive.
    const closePipes = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    let grace: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
      closePipes();
    }, timeoutMs);
    child.on("exit", () => {
      grace = setTimeout(closePipes, EXIT_GRACE_MS);
    });
    child.stdout.setEncoding("utf8").on("data", (c: string) => {
      if (stdout.length < MAX_OUTPUT) stdout += c.slice(0, MAX_OUTPUT - stdout.length);
    });
    child.stderr.setEncoding("utf8").on("data", (c: string) => {
      if (stderr.length < 500) stderr += c.slice(0, 500 - stderr.length);
    });
    // A child that ends before reading all of stdin closes the pipe: not an error of the service's.
    child.stdin.on("error", () => {});
    child.stdin.end(text);
    child.on("error", (err) => {
      clearTimeout(timer);
      console.error(`prefs: the read could not start: ${err.message}`);
      resolve({ kind: "failed" });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(grace);
      // Whatever the read started and left behind in its group goes with it.
      killGroup(child.pid);
      if (timedOut) return resolve({ kind: "timeout" });
      const prefs = code === 0 ? answerOf(stdout) : undefined;
      if (prefs === undefined) {
        console.error(`prefs: a read failed (exit ${code}): ${stderr.trim().split("\n")[0] ?? ""}`);
        return resolve({ kind: "failed" });
      }
      resolve({ kind: "read", prefs });
    });
  });
}

export interface ReaderOptions {
  timeoutMs: number;
  slots: number;
  queue: number;
  /** The child's arguments after `node`, for a mode. */
  command: (mode: string) => string[];
}

/** A reader with its own bound on reads at once. */
export function createReader(o: ReaderOptions) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return {
    async read(mode: string, text: string): Promise<ReadOutcome> {
      if (running < o.slots) running++;
      else {
        if (waiting.length >= o.queue) throw new Busy();
        // The slot is handed over by the read that ends (running stays counted).
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      try {
        return await runChild(o.command(mode), text, o.timeoutMs);
      } finally {
        const next = waiting.shift();
        if (next) next();
        else running--;
      }
    },
  };
}

/** The service's reader: R5's bounds and the real child. */
export const reader = createReader({ ...READ_BOUNDS, command: (mode) => childArgs(mode) });
