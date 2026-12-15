// How the build server runs a build (A08 dependency-confusion, R6). Lab plumbing, the same in every mode and outside
// the lesson's Fix diff: what differs per mode is the recipe (variants/dependency-confusion), the project npm builds.
//  - Each build gets a fresh folder, `<root>/build-<label>-<random>`, holding exactly the recipe's files; npm's cache
//    is inside it, and the folder is always removed afterwards.
//  - Its steps run one after another in that folder, each in a process group of its own, with exactly PATH, HOME (the
//    folder), npm_config_cache and the build's secrets: for the Deploy page's builds DEPLOY_TOKEN, the fake CI secret a
//    real build would hold; for a CI/CD pipeline run (run.ts) only the secrets the forge sent with it. Nothing of the
//    service's own. The first step that fails ends the build.
//  - The whole build may take 60 s; then the running step's group is killed whole. Whatever a step left running in
//    its group is killed when it ends, too. The log keeps 256 KiB, then says it was cut, and always ends with how the
//    build ended.
//  - One build at a time; another one meanwhile is refused as busy. Before a build starts and after it ends, the sweep
//    (sweep.ts) kills every process the server started that is still running, also one that left its step's group
//    (`setsid`), so nothing of one build outlives it or reaches the next build's folder. It fails closed: while a
//    process it could not end is left, every build is refused (Unswept, a 503) until Reset restarts the builder.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sweep as sweepProcesses } from "./sweep.ts";
import type { Swept } from "./sweep.ts";

export const BUILD_BOUNDS = { limitMs: 60_000, logCap: 256 * 1024 } as const;
/** The deploy token the build holds, as a CI runner's secret would be (a fake lab value). */
export const DEPLOY_TOKEN = "DEMO-DEPLOY-TOKEN-NOT-REAL"; // secret-scan:allow
/** Where the image's node and npm are, and the system's tools. */
export const BUILD_PATH = "/usr/local/bin:/usr/bin:/bin";

/**
 * A build's whole environment, for its folder: PATH, HOME, npm's cache and the build's secrets. The Deploy page's
 * builds hold DEPLOY_TOKEN; a pipeline run (run.ts) holds exactly the secrets the forge sent it, maybe none.
 */
export function buildEnv(dir: string, path = BUILD_PATH, secrets: Readonly<Record<string, string>> = { DEPLOY_TOKEN }): Record<string, string> {
  return { ...secrets, PATH: path, HOME: dir, npm_config_cache: join(dir, ".npm-cache") };
}

/** A process an earlier build started could not be ended, so no build runs. */
export class Unswept extends Error {
  constructor() {
    super("The build server could not end a process an earlier build started. Reset the intranet to restart it.");
  }
}

/** Another build runs. */
export class Busy extends Error {
  constructor() {
    super("A build is already running.");
  }
}

export interface BuildResult {
  /** `$ <command>` and its output for each step, then the line that says how the build ended. */
  log: string;
  /** The last step's exit status (0 when every step succeeded), or null when the build was stopped at its limit. */
  exit: number | null;
  timedOut: boolean;
}

export interface BuilderOptions {
  limitMs: number;
  logCap: number;
  /** The folder each build's own folder is made in. */
  root: string;
  /** The build's PATH (BUILD_PATH in the image). */
  path?: string;
  /** The process sweep (sweep.ts; another one in tests). */
  sweep?: () => Promise<Swept>;
}

export interface Builder {
  /** Runs the steps on the files (name → content) in a fresh folder named after `label`. Throws Busy while another build runs, Unswept while a process it could not end is left. */
  build(label: string, files: Readonly<Record<string, string>>, steps: readonly (readonly string[])[]): Promise<BuildResult>;
  /**
   * The same, but `prepare` fills the fresh folder (a pipeline's unpacked archive) and the steps hold exactly `secrets`
   * beside PATH, HOME and npm's cache. An error `prepare` throws ends the build before any step and is thrown on.
   */
  execute(label: string, prepare: (dir: string) => void, steps: readonly (readonly string[])[], secrets: Readonly<Record<string, string>>): Promise<BuildResult>;
  running(): boolean;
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

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** A log that keeps at most `cap` bytes of output, then one line saying the rest was not kept. */
class Log {
  private parts: string[] = [];
  private bytes = 0;
  private cut = false;
  private readonly cap: number;
  constructor(cap: number) {
    this.cap = cap;
  }
  add(text: string): void {
    if (this.cut) return;
    const size = Buffer.byteLength(text);
    if (this.bytes + size <= this.cap) {
      this.parts.push(text);
      this.bytes += size;
      return;
    }
    const room = Buffer.from(text).subarray(0, this.cap - this.bytes).toString("utf8").replace(/�$/, "");
    this.parts.push(room);
    this.cut = true;
    this.parts.push(`${room.endsWith("\n") || room === "" ? "" : "\n"}[The log is longer than ${this.cap / 1024} KiB; the rest is not kept.]\n`);
  }
  text(): string {
    return this.parts.join("");
  }
}

/** One step: resolves with its exit status (127 when it could not start), or null when the deadline killed it. */
function runStep(argv: readonly string[], dir: string, env: Record<string, string>, log: Log, deadline: number): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(argv[0]!, argv.slice(1), { cwd: dir, env, detached: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let timedOut = false;
    let started = true;
    // A process that left the group (a new session) may still hold the pipes: they are closed from this side.
    const closePipes = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
      closePipes();
    }, Math.max(0, deadline - Date.now()));
    let grace: NodeJS.Timeout | undefined;
    child.on("exit", () => {
      grace = setTimeout(closePipes, 250);
    });
    child.stdout.setEncoding("utf8").on("data", (c: string) => log.add(c));
    child.stderr.setEncoding("utf8").on("data", (c: string) => log.add(c));
    child.on("error", () => {
      started = false;
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(grace);
      // Whatever the step started and left behind in its group goes with it.
      killGroup(child.pid);
      if (!started) {
        log.add(`${argv[0]} could not start.\n`);
        return resolve(127);
      }
      resolve(timedOut ? null : (code ?? 1));
    });
  });
}

export function createBuilder(o: BuilderOptions): Builder {
  let busy = false;
  const sweep = o.sweep ?? (() => sweepProcesses());
  async function execute(label: string, prepare: (dir: string) => void, steps: readonly (readonly string[])[], secrets: Readonly<Record<string, string>>): Promise<BuildResult> {
    if (busy) throw new Busy();
    busy = true;
    const started = Date.now();
    const deadline = started + o.limitMs;
    const log = new Log(o.logCap);
    let dir: string | undefined;
    try {
      if ((await sweep()).left > 0) throw new Unswept();
      dir = mkdtempSync(join(o.root, `build-${label}-`));
      prepare(dir);
      const env = buildEnv(dir, o.path, secrets);
      let exit: number | null = 0;
      for (const argv of steps) {
        log.add(`$ ${argv.join(" ")}\n`);
        exit = await runStep(argv, dir, env, log, deadline);
        if (exit !== 0) break;
      }
      const took = seconds(Date.now() - started);
      const end =
        exit === null
          ? `Build stopped after ${seconds(o.limitMs)} s: a build may run for at most ${seconds(o.limitMs)} s.`
          : exit === 0
            ? `Build succeeded in ${took} s.`
            : `Build failed after ${took} s (exit status ${exit}).`;
      const text = log.text();
      return { log: `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${end}\n`, exit, timedOut: exit === null };
    } finally {
      await sweep();
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
      busy = false;
    }
  }
  return {
    running: () => busy,
    execute,
    build(label, files, steps) {
      const write = (dir: string) => {
        for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, { mode: 0o600 });
      };
      return execute(label, write, steps, { DEPLOY_TOKEN });
    },
  };
}
