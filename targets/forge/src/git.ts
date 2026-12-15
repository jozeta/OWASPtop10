// The forge's bridge to git (lab plumbing, the same in every mode): `git http-backend` run as a CGI per request, the
// plain git commands the forge reads its repositories with, and the receive-pack wire format the forge reads a push's
// ref commands from and answers a refused push in (ruling P-F3). Bounds: every git process gets a narrowed environment
// (PATH and, for http-backend, GIT_PROJECT_ROOT, GIT_HTTP_EXPORT_ALL, REMOTE_USER and the CGI variables), no hooks
// (`core.hooksPath=/dev/null`), 10 s and a capped output, and is killed with its process group past either.
import { spawn } from "node:child_process";
import type { RefCommand } from "./variants/mode.ts";
import { ZERO_SHA } from "./variants/mode.ts";

/** A push (receive-pack request body) is at most this many bytes. */
export const PUSH_MAX = 256 * 1024;
/** Any other git request body (a fetch's wants and haves) is at most this many bytes. */
export const REQUEST_MAX = 256 * 1024;
/** Every git process is killed after this long. */
export const GIT_TIMEOUT_MS = 10_000;
/** http-backend's answer (a clone's pack included) is at most this many bytes. */
export const BACKEND_OUTPUT_MAX = 8 * 1024 * 1024;
/** A plain git command's output is at most this many bytes. */
export const COMMAND_OUTPUT_MAX = 1024 * 1024;

const PATH = "/usr/local/bin:/usr/bin:/bin";
/**
 * Config every git process runs with, on its command line: no hook runs, no garbage collection starts, and a push's
 * pack is kept as it came (index-pack, never unpack-objects), with any blob over 1 MiB streamed rather than held in
 * memory, so a small push that inflates to a large blob can't exhaust the container's memory. pack-objects and
 * index-pack use one thread each, so a git process is a bounded share of the container's 64 processes.
 */
export const GIT_CONFIG: readonly string[] = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "receive.autogc=false",
  "-c",
  "gc.auto=0",
  "-c",
  "core.bigFileThreshold=1m",
  "-c",
  "receive.unpackLimit=1",
  "-c",
  "pack.threads=1",
];

/** At most this many git processes run at once (an http-backend is two or three processes; the pids limit is 64). */
export const GIT_RUNNING_MAX = 6;
/** At most this many requests' git processes (http-backend) wait for a place; one more is answered 503. */
export const GIT_WAITING_MAX = 16;

/**
 * The places for git processes. A request's http-backend asks with `optional`: with every place taken and the line
 * full it gets null, and the forge answers 503. The forge's own plain commands always wait: each belongs to a request
 * already admitted, and every place is held for at most GIT_TIMEOUT_MS.
 */
export class GitSlots {
  readonly #max: number;
  readonly #waitingMax: number;
  #running = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(max: number, waitingMax: number) {
    this.#max = max;
    this.#waitingMax = waitingMax;
  }

  /** A place: the function that gives it back, or null (only when `optional`) when the line is full. */
  async acquire(optional: boolean): Promise<(() => void) | null> {
    if (this.#running < this.#max) {
      this.#running++;
      return this.#release();
    }
    if (optional && this.#waiting.length >= this.#waitingMax) return null;
    await new Promise<void>((r) => this.#waiting.push(r));
    return this.#release();
  }

  #release(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      // The place passes straight to the next in line, so the count never drops between them.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running--;
    };
  }

  counts(): { running: number; waiting: number } {
    return { running: this.#running, waiting: this.#waiting.length };
  }
}

/** The forge's one set of places, for every git process it starts. */
export const gitSlots = new GitSlots(GIT_RUNNING_MAX, GIT_WAITING_MAX);

export const SHA = /^[0-9a-f]{40}$/;
const GIT_PROTOCOL = /^[A-Za-z0-9=:._-]{1,64}$/;
const CONTENT_ENCODING = /^(gzip|x-gzip|identity)$/;
/** A request body in gzip, under either of its names. */
export const isGzip = (encoding: string): boolean => encoding === "gzip" || encoding === "x-gzip";

/** What http-backend is told about one request. */
export interface CgiRequest {
  method: "GET" | "POST";
  /** `/<repo>.git/<service path>`, under the project root. */
  pathInfo: string;
  query: string;
  contentType?: string;
  contentLength?: number;
  contentEncoding?: string;
  /** The `Git-Protocol` header (`version=2`), dropped unless it is a short token. */
  gitProtocol?: string;
  /** The signed-in account: http-backend takes pushes only when it is set. */
  remoteUser?: string;
  remoteAddr: string;
}

/** http-backend's whole environment: PATH, the project root, export-all, the account and the CGI variables, nothing inherited. */
export function cgiEnv(projectRoot: string, r: CgiRequest): Record<string, string> {
  const env: Record<string, string> = {
    PATH,
    GIT_PROJECT_ROOT: projectRoot,
    GIT_HTTP_EXPORT_ALL: "1",
    GATEWAY_INTERFACE: "CGI/1.1",
    SERVER_PROTOCOL: "HTTP/1.1",
    REQUEST_METHOD: r.method,
    PATH_INFO: r.pathInfo,
    QUERY_STRING: r.query,
    REMOTE_ADDR: r.remoteAddr,
  };
  if (r.contentType !== undefined) env["CONTENT_TYPE"] = r.contentType;
  if (r.contentLength !== undefined) env["CONTENT_LENGTH"] = String(r.contentLength);
  if (r.contentEncoding !== undefined && CONTENT_ENCODING.test(r.contentEncoding)) env["HTTP_CONTENT_ENCODING"] = r.contentEncoding;
  if (r.gitProtocol !== undefined && GIT_PROTOCOL.test(r.gitProtocol)) env["HTTP_GIT_PROTOCOL"] = r.gitProtocol;
  if (r.remoteUser !== undefined) env["REMOTE_USER"] = r.remoteUser;
  return env;
}

export interface RunResult {
  /** The exit status, or null when the process was killed (time or output), never started or found no place. */
  code: number | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
  /** The output passed the cap: the process was killed and stdout holds the first `maxOutput` bytes. */
  overflow: boolean;
  /** Every git place was taken and the line was full, so nothing ran (a request's http-backend only). */
  busy?: boolean;
}

export interface RunOptions {
  env: Record<string, string>;
  cwd?: string;
  input?: Buffer;
  timeoutMs?: number;
  maxOutput?: number;
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Runs one process in its own process group, with exactly `env`, bounded in time and output. */
export function runBounded(cmd: string, args: readonly string[], o: RunOptions): Promise<RunResult> {
  const timeoutMs = o.timeoutMs ?? GIT_TIMEOUT_MS;
  const maxOutput = o.maxOutput ?? COMMAND_OUTPUT_MAX;
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, detached: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let timedOut = false;
    let overflow = false;
    let failed = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => {
      if (overflow) return;
      if (size + c.length > maxOutput) {
        out.push(c.subarray(0, maxOutput - size));
        size = maxOutput;
        overflow = true;
        killGroup(child.pid);
        return;
      }
      out.push(c);
      size += c.length;
    });
    child.stderr.setEncoding("utf8").on("data", (c: string) => {
      if (stderr.length < 16 * 1024) stderr += c;
    });
    child.on("error", () => {
      failed = true;
    });
    // A process that ends before reading all its input closes the pipe: that is not an error of ours.
    child.stdin.on("error", () => undefined);
    child.stdin.end(o.input ?? Buffer.alloc(0));
    child.on("close", (code) => {
      clearTimeout(timer);
      killGroup(child.pid);
      resolve({ code: failed || timedOut || overflow ? null : code, stdout: Buffer.concat(out), stderr, timedOut, overflow });
    });
  });
}

/** One git process in a place (gitSlots); `optional` gives up, busy, when the line is full. */
async function inSlot(optional: boolean, args: readonly string[], o: RunOptions): Promise<RunResult> {
  const release = await gitSlots.acquire(optional);
  if (release === null) return { code: null, stdout: Buffer.alloc(0), stderr: "", timedOut: false, overflow: false, busy: true };
  try {
    return await runBounded("git", args, o);
  } finally {
    release();
  }
}

/** A plain git command in a repository (no hooks, PATH only), bounded. */
export function git(dir: string, args: readonly string[], o: { input?: Buffer; maxOutput?: number } = {}): Promise<RunResult> {
  return inSlot(false, [...GIT_CONFIG, "-C", dir, ...args], { env: { PATH }, input: o.input, maxOutput: o.maxOutput });
}

/** `git http-backend` for one request, its body on stdin; the answer is the CGI output (headers, a blank line, the body). */
export function runBackend(projectRoot: string, req: CgiRequest, body: Buffer): Promise<RunResult> {
  return inSlot(true, [...GIT_CONFIG, "http-backend"], { env: cgiEnv(projectRoot, req), input: body, maxOutput: BACKEND_OUTPUT_MAX });
}

export interface CgiResponse {
  status: number;
  headers: [name: string, value: string][];
  body: Buffer;
}

/** A CGI program's output split into its status (the `Status:` header, else 200), headers and body; null when malformed. */
export function parseCgiResponse(out: Buffer): CgiResponse | null {
  let end = out.indexOf("\r\n\r\n");
  let gap = 4;
  const lf = out.indexOf("\n\n");
  if (lf !== -1 && (end === -1 || lf < end)) {
    end = lf;
    gap = 2;
  }
  if (end === -1) return null;
  const headers: [string, string][] = [];
  let status = 200;
  for (const line of out.subarray(0, end).toString("latin1").split(/\r?\n/)) {
    const m = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
    if (!m) return null;
    if (m[1]!.toLowerCase() === "status") {
      const code = Number(/^(\d{3})/.exec(m[2]!)?.[1]);
      if (!Number.isInteger(code) || code < 100 || code > 599) return null;
      status = code;
    } else headers.push([m[1]!, m[2]!]);
  }
  return { status, headers, body: out.subarray(end + gap) };
}

// --- The receive-pack wire format (pkt-lines) ---

/** One pkt-line: four hex digits of length (itself included), then the data. */
export function pkt(data: string | Buffer): Buffer {
  const b = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  return Buffer.concat([Buffer.from((b.length + 4).toString(16).padStart(4, "0"), "ascii"), b]);
}
export const FLUSH = Buffer.from("0000", "ascii");

/** The most ref commands one push may carry. */
export const MAX_COMMANDS = 20;

export interface ReceiveCommands {
  commands: RefCommand[];
  capabilities: string[];
}

const kindOf = (old: string, next: string): RefCommand["kind"] => (old === ZERO_SHA ? "create" : next === ZERO_SHA ? "delete" : "update");

/**
 * The ref commands at the start of a receive-pack request (`<old> <new> <ref>`, the first with `\0<capabilities>`,
 * `shallow` lines skipped, ended by a flush), before the pack: null when the body is not that, is empty, carries more
 * than MAX_COMMANDS commands, names a ref twice or asks for a push certificate.
 */
export function parseReceiveCommands(body: Buffer): ReceiveCommands | null {
  const commands: RefCommand[] = [];
  let capabilities: string[] = [];
  let at = 0;
  for (;;) {
    if (at + 4 > body.length) return null;
    const head = body.subarray(at, at + 4).toString("ascii");
    if (!/^[0-9a-f]{4}$/.test(head)) return null;
    const len = parseInt(head, 16);
    if (len === 0) break;
    if (len < 5 || at + len > body.length) return null;
    let line = body.subarray(at + 4, at + len).toString("latin1");
    at += len;
    if (line.endsWith("\n")) line = line.slice(0, -1);
    if (line.startsWith("shallow ")) continue;
    if (line.startsWith("push-cert")) return null;
    const nul = line.indexOf("\0");
    if (nul !== -1) {
      if (commands.length > 0) return null;
      capabilities = line.slice(nul + 1).split(" ").filter(Boolean);
      line = line.slice(0, nul);
    }
    const m = /^([0-9a-f]{40}) ([0-9a-f]{40}) (\S{1,255})$/.exec(line);
    if (!m || (m[1] === ZERO_SHA && m[2] === ZERO_SHA)) return null;
    if (commands.some((c) => c.ref === m[3])) return null;
    commands.push({ ref: m[3]!, old: m[1]!, new: m[2]!, kind: kindOf(m[1]!, m[2]!) });
    if (commands.length > MAX_COMMANDS) return null;
  }
  return commands.length === 0 ? null : { commands, capabilities };
}

/** The side-band a push asked for in its capabilities (side-band-64k first), or false for none. */
export type Sideband = false | "side-band" | "side-band-64k";
export const sidebandOf = (capabilities: readonly string[]): Sideband =>
  capabilities.includes("side-band-64k") ? "side-band-64k" : capabilities.includes("side-band") ? "side-band" : false;

/** The data one packet carries after its length and channel byte: 65520 or 1000 bytes in all. */
const SIDEBAND_DATA = { "side-band-64k": 65515, "side-band": 995 } as const;

/** `payload` on one side-band channel (1 the report, 2 a message git prints as `remote: …`), split into packets. */
function band(kind: Exclude<Sideband, false>, channel: 1 | 2, payload: Buffer): Buffer {
  const size = SIDEBAND_DATA[kind];
  const parts: Buffer[] = [];
  for (let i = 0; i < payload.length; i += size) parts.push(pkt(Buffer.concat([Buffer.from([channel]), payload.subarray(i, i + size)])));
  return Buffer.concat(parts);
}

/** A ref name as it may appear in a report line: no control character, no space. */
const reportRef = (ref: string) => ref.replace(/[\s\x00-\x1f\x7f]/g, "?"); // eslint-disable-line no-control-regex -- the point
const reportText = (s: string) => s.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 200); // eslint-disable-line no-control-regex -- the point

/**
 * The answer to a push the forge refuses without running http-backend: receive-pack's own report-status, so git prints
 * `! [remote rejected] <ref> (<reason>)` for each ref. Every command is refused (nothing is applied): a ref with no
 * reason of its own names the others. With side-band, the report goes on channel 1 and `message` on channel 2.
 */
export function reportRefusal(commands: readonly RefCommand[], reasons: ReadonlyMap<string, string>, o: { sideband: Sideband; message?: string }): Buffer {
  const lines = [pkt("unpack ok\n")];
  for (const c of commands) lines.push(pkt(`ng ${reportRef(c.ref)} ${reportText(reasons.get(c.ref) ?? "not applied: another ref of this push was refused")}\n`));
  lines.push(FLUSH);
  const report = Buffer.concat(lines);
  if (!o.sideband) return report;
  const message = o.message ? band(o.sideband, 2, Buffer.from(`${reportText(o.message)}\n`, "utf8")) : Buffer.alloc(0);
  return Buffer.concat([message, band(o.sideband, 1, report), FLUSH]);
}
