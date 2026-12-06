// The build server's API (A08 dependency-confusion, R6). Ordinary, safe code: the lesson's flaw is the recipe a mode
// file holds (variants/dependency-confusion, the Fix diff).
//  - POST /build/<mode>: from the clients only (the intranet's Deploy page, 10.70.0.13), `application/json`
//    `{"branch":"main"}`, at most 1 KiB. Builds the mode's recipe of invoice-export and answers `200 text/plain`: one line
//    naming the build, then its log; `X-Build-Exit` is npm's exit status, or `stopped` at the time limit. 409 while
//    another build runs; 422 for a branch the project doesn't have; 503 while a process an earlier build started is
//    left (the sweep failed closed).
//  - GET /healthz: `ok`, for the healthcheck and the presenter's probe (through the intranet's build-health.php).
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { Busy, Unswept } from "./build.ts";
import type { Builder } from "./build.ts";
import { RECIPES, filesOf, isMode, stepsOf } from "./variants/dependency-confusion/index.ts";

const PROJECT = "invoice-export";
const BRANCHES = ["main"];
const BRANCH = /^[A-Za-z0-9._/-]{1,64}$/;
const MAX_BODY = 1024;

export interface ApiOptions {
  builder: Builder;
  /** The addresses that may ask for a build. */
  clients: ReadonlySet<string>;
  now?: () => Date;
}

function answer(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
    ...headers,
  });
  res.end(body);
}

const sourceOf = (req: IncomingMessage): string => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

/** The body as text, or null when it is over the limit (the rest is left unread). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.removeAllListeners("data");
        req.pause();
        resolve(null);
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** The branch the body names, or null when the body is not `{"branch": "<name>"}`. */
function branchOf(text: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const branch = (body as { branch?: unknown }).branch;
  return typeof branch === "string" && BRANCH.test(branch) ? branch : null;
}

const stamp = (d: Date) => `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;

export function createApi(o: ApiOptions): RequestListener {
  const now = o.now ?? (() => new Date());

  async function build(req: IncomingMessage, res: ServerResponse, mode: keyof typeof RECIPES): Promise<void> {
    if (!o.clients.has(sourceOf(req))) return answer(res, 403, "Forbidden\n");
    if ((req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "application/json") return answer(res, 415, 'Send {"branch": "<name>"} as application/json.\n');
    const text = await readBody(req);
    const branch = text === null ? null : branchOf(text);
    if (branch === null) return answer(res, 400, 'Send {"branch": "<name>"}: a branch name of letters, digits, ".", "_", "/" or "-".\n');
    if (!BRANCHES.includes(branch)) return answer(res, 422, `${PROJECT} has no branch "${branch}". Its only branch is ${BRANCHES.join(", ")}.\n`);
    const recipe = RECIPES[mode];
    const started = now();
    try {
      const result = await o.builder.build(mode, filesOf(recipe), stepsOf(recipe));
      answer(res, 200, `Build of ${PROJECT}, branch ${branch}, started ${stamp(started)}\n${result.log}`, { "x-build-exit": result.exit === null ? "stopped" : String(result.exit) });
    } catch (err) {
      if (err instanceof Busy) return answer(res, 409, `${err.message}\n`);
      if (err instanceof Unswept) return answer(res, 503, `${err.message}\n`);
      throw err;
    }
  }

  return (req, res) => {
    const path = (req.url ?? "").split("?")[0]!;
    if (path === "/healthz") return req.method === "GET" ? answer(res, 200, "ok\n") : answer(res, 405, "Method not allowed\n");
    const m = /^\/build\/([a-z]+)$/.exec(path);
    if (m && isMode(m[1]!)) {
      if (req.method !== "POST") return answer(res, 405, "Method not allowed\n", { allow: "POST" });
      build(req, res, m[1]).catch((err: unknown) => {
        console.error(err);
        if (!res.headersSent) answer(res, 500, "Something went wrong.\n");
      });
      return;
    }
    answer(res, 404, "Not found\n");
  };
}
