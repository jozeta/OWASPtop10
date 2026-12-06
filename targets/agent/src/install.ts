// Installing a release (A08 unsigned-update, R7), the same in every mode: the package is unpacked with tar into a fresh
// staging folder, then its `install.sh` runs with `sh` in that folder. The lab's bounds, outside the Fix diff: tar may
// take 10 s; install.sh runs in a process group of its own, with nothing in its environment but PATH and HOME (the
// folder), and is stopped after 10 s with its whole group (also anything it left running when it ended); its output
// (stdout and stderr, in order) is kept up to 4 KiB and becomes the update log, and the package's VERSION file the
// version the device reports. The agent runs one install at a time, between two sweeps of every process it started
// (agent.ts, sweep.ts), so a process install.sh started in a new session is ended too. Ordinary, safe code: whether a
// package should be installed at all is the mode's policy.
import { execFile, spawn } from "node:child_process";
import { chmod, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { VERSION } from "./release.ts";

const run = promisify(execFile);

export const INSTALL_LIMIT_MS = 10_000;
export const TAR_LIMIT_MS = 10_000;
export const LOG_CAP = 4 * 1024;
const PATH = "/usr/local/bin:/usr/bin:/bin";

export interface Installed {
  /** The script's exit status, or null when it was stopped at the limit. */
  code: number | null;
  /** Its output, at most LOG_CAP bytes, with a line saying so when it was cut or stopped. */
  log: string;
  /** The package's VERSION, when it names one (x.y.z). */
  version?: string;
  ms: number;
}

/** Makes every folder under `dir` writable again, then removes it (a package may hold read-only folders). */
export async function removeTree(dir: string): Promise<void> {
  const walk = async (d: string): Promise<void> => {
    await chmod(d, 0o700).catch(() => {});
    for (const e of await readdir(d).catch(() => [] as string[])) {
      const p = join(d, e);
      const s = await lstat(p).catch(() => null);
      if (s?.isDirectory()) await walk(p);
    }
  };
  await walk(dir);
  await rm(dir, { recursive: true, force: true });
}

/** Kills a process group, quietly: it may be gone already. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Nothing left in the group.
  }
}

/**
 * Runs `sh install.sh` in `stage` within the bounds above. Resolves when the script has ended or been stopped; the
 * group is killed in both cases, so nothing it started outlives it.
 */
export function runInstallScript(stage: string, limitMs = INSTALL_LIMIT_MS): Promise<Installed> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn("sh", ["install.sh"], { cwd: stage, detached: true, env: { PATH, HOME: stage }, stdio: ["ignore", "pipe", "pipe"] });
    let out = Buffer.alloc(0);
    let cut = false;
    const take = (chunk: Buffer) => {
      if (out.length >= LOG_CAP) {
        cut = true;
        return;
      }
      const room = LOG_CAP - out.length;
      if (chunk.length > room) cut = true;
      out = Buffer.concat([out, chunk.subarray(0, room)]);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let stopped = false;
    const timer = setTimeout(() => {
      stopped = true;
      killGroup(child.pid);
      // A process left in the group may hold the pipes open: stop reading them.
      child.stdout.destroy();
      child.stderr.destroy();
    }, limitMs);
    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killGroup(child.pid);
      let log = out.toString("utf8");
      if (cut) log += `${log.endsWith("\n") || log === "" ? "" : "\n"}[The output is longer than 4 KiB; the rest is not kept.]\n`;
      if (stopped) log += `${log.endsWith("\n") || log === "" ? "" : "\n"}[install.sh was stopped after ${limitMs / 1000} s.]\n`;
      resolve({ code: stopped ? null : code, log, ms: Date.now() - started });
    };
    child.on("error", () => finish(127));
    // The script ended: anything it left running in its group goes now, and the pipes close with it.
    child.on("exit", () => killGroup(child.pid));
    child.on("close", (code) => finish(code));
  });
}

/**
 * Unpacks `pkg` into a fresh `<dir>/stage` and runs its install.sh. Throws (with a line for the update log) when the
 * package cannot be unpacked or holds no install.sh.
 */
export async function install(pkg: Buffer, dir: string, limitMs = INSTALL_LIMIT_MS): Promise<Installed> {
  const stage = join(dir, "stage");
  const archive = join(dir, "package.tar.gz");
  await removeTree(stage);
  await mkdir(stage, { recursive: true, mode: 0o700 });
  await writeFile(archive, pkg, { mode: 0o600 });
  try {
    await run("tar", ["-xzf", archive, "--no-same-owner", "--no-same-permissions", "-C", stage], { timeout: TAR_LIMIT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024, env: { PATH } });
  } catch {
    throw new Error("The package could not be unpacked.");
  } finally {
    await rm(archive, { force: true });
  }
  const script = await lstat(join(stage, "install.sh")).catch(() => null);
  if (!script?.isFile()) throw new Error("The package has no install.sh.");
  const result = await runInstallScript(stage, limitMs);
  // VERSION only when it is a small regular file (not a link, a FIFO or a device).
  const version = await lstat(join(stage, "VERSION")).catch(() => null);
  const named = version?.isFile() && version.size <= 32 ? (await readFile(join(stage, "VERSION"), "utf8").catch(() => "")).trim() : "";
  return VERSION.test(named) ? { ...result, version: named } : result;
}
