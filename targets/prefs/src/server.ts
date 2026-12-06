// Nordvik's preferences service (A08 insecure-deserialization, R5): the portal sends it the text of a customer's
// `nordvik_prefs` cookie and gets back the theme and language to show. On nordvik at PREFS_LISTEN (10.68.0.21:4300),
// behind the a08 profile, with no port of its own.
//  - POST /read/<mode>: only from PREFS_CLIENTS (the portal's 10.68.0.12), `text/plain`, at most 8 KiB. The answer is
//    `{"prefs":{"theme","lang"}}`, or `{"prefs":null}` when the mode refused the text (or its read failed or ran past
//    3 s); 503 when every read slot and queue place is taken.
//  - GET /healthz: `ok`, for the healthcheck and the presenter's probe.
// It holds no state and no secret. Each read runs in a child process of its own (read.ts), so whatever a cookie makes
// the reader do stays in that child and ends with it. Ordinary, safe code: the lesson's flaw is the reader a mode file
// names (variants/insecure-deserialization, the Fix diff).
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Busy, reader } from "./read.ts";
import { isMode } from "./variants/insecure-deserialization/index.ts";

function fail(message: string): never {
  console.error(`prefs: ${message}; refusing to start.`);
  process.exit(1);
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(process.env["PREFS_LISTEN"] ?? "");
if (!listen || listen[1] === "0.0.0.0" || listen[1]!.startsWith("127.")) fail("PREFS_LISTEN must be <its nordvik IPv4 address>:<port>");
const host = listen[1]!;
const port = Number(listen[2]);
const clients = new Set((process.env["PREFS_CLIENTS"] ?? "").split(",").map((c) => c.trim()).filter(Boolean));
if (clients.size === 0 || [...clients].some((c) => !IPV4.test(c) || c === "0.0.0.0")) fail("PREFS_CLIENTS must list the IPv4 addresses that may read");

const MAX_BODY = 8 * 1024;
const sourceOf = (req: IncomingMessage): string => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

function answer(res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8"): void {
  res.writeHead(status, {
    "content-type": type,
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  });
  res.end(body);
}

/** The body as UTF-8 text, or null when it is over the limit (the rest is left unread). */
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

async function read(req: IncomingMessage, res: ServerResponse, mode: string): Promise<void> {
  if (!clients.has(sourceOf(req))) return answer(res, 403, "Forbidden\n");
  if ((req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "text/plain") return answer(res, 415, "Send the cookie's text as text/plain.\n");
  if (Number(req.headers["content-length"] ?? "0") > MAX_BODY) return answer(res, 413, "The text is longer than 8 KiB.\n");
  const text = await readBody(req);
  if (text === null) return answer(res, 413, "The text is longer than 8 KiB.\n");
  try {
    const outcome = await reader.read(mode, text);
    if (outcome.kind === "timeout") console.error(`prefs: a ${mode} read ran past its time and was stopped`);
    answer(res, 200, JSON.stringify({ prefs: outcome.kind === "read" ? outcome.prefs : null }), "application/json");
  } catch (err) {
    if (err instanceof Busy) return answer(res, 503, `${err.message}\n`);
    throw err;
  }
}

const server = createServer({ maxHeaderSize: 8 * 1024, requestTimeout: 30_000, headersTimeout: 5_000 }, (req, res) => {
  const path = (req.url ?? "").split("?")[0]!;
  if (path === "/healthz") return req.method === "GET" ? answer(res, 200, "ok\n") : answer(res, 405, "Method not allowed\n");
  const m = /^\/read\/([a-z]+)$/.exec(path);
  if (m && isMode(m[1]!)) {
    if (req.method !== "POST") return answer(res, 405, "Method not allowed\n");
    read(req, res, m[1]!).catch((err: unknown) => {
      console.error(err);
      if (!res.headersSent) answer(res, 500, "Something went wrong.\n");
    });
    return;
  }
  answer(res, 404, "Not found\n");
});
server.listen(port, host, () => console.log(`prefs on ${host}:${port}`));
