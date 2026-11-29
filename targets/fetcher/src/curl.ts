// The curl harness the Vulnerable and Naive modes fetch with (R8). Its bounds are the lab's safety,
// not the lesson: no .curlrc (-q), the URL can never become an option (--url) nor a glob (--globoff), 5 s in all, 1 s to
// connect, 5 redirects at most when a mode follows them, 1 MiB of output (the child is killed past
// it), and at most 4 fetches at once with 32 waiting. What a mode lets through is the lesson.
import { execFile } from "node:child_process";
import { performance } from "node:perf_hooks";

export class BusyError extends Error {
  constructor() {
    super("busy");
    this.name = "BusyError";
  }
}

/** At most `max` jobs at once, at most `maxQueued` waiting; past that `run` rejects with BusyError. */
export class Slots {
  readonly #max: number;
  readonly #maxQueued: number;
  #active = 0;
  readonly #waiting: (() => void)[] = [];
  constructor(max: number, maxQueued: number) {
    this.#max = max;
    this.#maxQueued = maxQueued;
  }
  get queued(): number {
    return this.#waiting.length;
  }
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.#active >= this.#max) {
      if (this.#waiting.length >= this.#maxQueued) throw new BusyError();
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    } else this.#active++;
    try {
      return await job();
    } finally {
      // Hand the slot straight to the next waiter, or give it back.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#active--;
    }
  }
}

/** The worker's fetch slots, shared by runCurl and the pinned client (guard.ts). */
export const slots = new Slots(4, 32);

// --globoff: curl's own URL globbing ({a,b} sets, [1-9] ranges) would turn one URL a check saw into
// other hosts (http://{x,127.0.0.1}/ is a host name to WHATWG URL) or thousands of requests.
export const CURL_BOUNDS: readonly string[] = ["--globoff", "--max-time", "5", "--connect-timeout", "1"];
const FOLLOW = ["-L", "--max-redirs", "5"];
export const MAX_OUTPUT = 1024 * 1024;
// The status, remote address and port, and type go to stderr on a line of their own, after any error message,
// so nothing in the body can forge them. \x1f is a control character no curl message contains.
const MARK = "\u001fNVWO";
const WRITE_OUT = `%{stderr}\n${MARK}\t%{http_code}\t%{remote_ip}\t%{remote_port}\t%{content_type}\n`;

/**
 * curl's argument list: `-q` first, the mode's own arguments, then the bounds (after the mode's, so
 * a mode can never lift them: curl takes the last of each), and `--url <value>` last.
 */
export function curlArgs(args: readonly string[], url: string, opts: { follow?: boolean } = {}): string[] {
  return ["-q", ...args, ...CURL_BOUNDS, ...(opts.follow ? FOLLOW : []), "--write-out", WRITE_OUT, "--url", url];
}

/** The last write-out line on stderr: status (000 is none), remote address and content type. */
export function parseWriteOut(stderr: string): { status?: number; remoteIp?: string; remotePort?: number; contentType?: string } {
  const line = stderr.split("\n").filter((l) => l.startsWith(`${MARK}\t`)).at(-1);
  const [, code, ip, port, type] = (line ?? "").split("\t");
  const [status, remotePort] = [Number(code), Number(port)];
  return { status: status > 0 ? status : undefined, remoteIp: ip || undefined, remotePort: remotePort > 0 ? remotePort : undefined, contentType: type || undefined };
}

export interface CurlResult { ok: boolean; status?: number; contentType?: string; remoteIp?: string; remotePort?: number; body: Buffer; error?: string; ms: number }

const EXIT: Record<number, string> = {
  1: "unsupported protocol",
  3: "malformed URL",
  6: "could not resolve host",
  7: "could not connect",
  28: "timed out",
  47: "too many redirects",
  52: "empty reply",
  56: "connection reset",
};

/**
 * The environment curl runs in: the worker's own, as a child process of a real worker inherits it
 * (the file-read lesson shows `/proc/self/environ`), minus what could change how curl behaves (proxy,
 * curl and TLS-bundle variables, the dynamic loader's and Node's own options). Only fake values live
 * in the lab worker's environment.
 */
export function curlEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = { PATH: "/usr/local/bin:/usr/bin:/bin" };
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || /^(curl_|.*_proxy$|ssl_cert|ld_|node_options$|node_extra_ca_certs$)/i.test(name)) continue;
    out[name] = value;
  }
  return out;
}

/** Runs curl on `url` with a mode's arguments, inside the worker's slots (BusyError when full). */
export function runCurl(args: string[], url: string, opts: { follow?: boolean } = {}): Promise<CurlResult> {
  return slots.run(
    () =>
      new Promise<CurlResult>((resolve) => {
        const started = performance.now();
        execFile(
          "curl",
          curlArgs(args, url, opts),
          // The worker's environment without proxy or CURL_* variables (curlEnv). The timeout backs up --max-time.
          { encoding: "buffer", maxBuffer: MAX_OUTPUT, timeout: 7000, killSignal: "SIGKILL", env: curlEnv(process.env) },
          (err, stdout, stderr) => {
            const ms = Math.round(performance.now() - started);
            const text = stderr.toString("utf8");
            const wo = parseWriteOut(text);
            const body = stdout.subarray(0, MAX_OUTPUT);
            if (!err) return resolve({ ok: true, ...wo, body, ms });
            const e = err as NodeJS.ErrnoException & { code?: string | number; killed?: boolean };
            let error: string;
            if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") error = "too large";
            else if (e.killed) error = "timed out";
            else {
              const message = text.split("\n").find((l) => l.startsWith("curl: ("))?.replace(/^curl: /, "");
              error = message ?? (typeof e.code === "number" ? `curl exit ${e.code}${EXIT[e.code] ? ` (${EXIT[e.code]})` : ""}` : "curl failed");
            }
            resolve({ ok: false, ...wo, body, error, ms });
          },
        );
      }),
  );
}
