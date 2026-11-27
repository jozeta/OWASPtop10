// The resetter's only endpoint: POST /reset with {"services": [...]} or {"all": true}.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { BusyError, NotResettableError } from "./reset.ts";
import type { Resetter } from "./reset.ts";

const MAX_BODY = 4096;
const MAX_SERVICES = 20;
const SERVICE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, "body too large"));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseRequest(raw: string): string[] | "all" {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "body must be an object");
  const keys = Object.keys(body);
  const o = body as Record<string, unknown>;
  if (keys.length === 1 && o["all"] === true) return "all";
  const services = o["services"];
  if (
    keys.length === 1 &&
    Array.isArray(services) &&
    services.length > 0 &&
    services.length <= MAX_SERVICES &&
    services.every((s) => typeof s === "string" && SERVICE_NAME.test(s))
  ) {
    return services as string[];
  }
  throw new HttpError(400, 'expected {"services": [names]} or {"all": true}');
}

export function createResetServer(resetter: Resetter): Server {
  return createServer(async (req, res) => {
    try {
      if (req.method !== "POST" || req.url !== "/reset") return send(res, 404, { error: "not found" });
      if (!/^application\/json(\s*;|$)/i.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "expected application/json");
      // Refuse early, before reading the body, when a reset is already running.
      if (resetter.busy()) throw new BusyError();
      const services = parseRequest(await readBody(req));
      send(res, 200, await resetter.reset(services));
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      if (err instanceof NotResettableError) return send(res, 404, { error: err.message });
      if (err instanceof BusyError) return send(res, 409, { error: err.message });
      console.error(err);
      send(res, 502, { error: err instanceof Error ? err.message : "reset failed" });
    }
  });
}

/** "host:port" (RESETTER_LISTEN). The default is the resetter's fixed address on `control`. */
export function parseListen(raw: string | undefined): { host: string; port: number } {
  const value = raw ?? "10.66.0.20:7000";
  const m = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(value);
  const port = m ? Number(m[2]) : NaN;
  if (!m || port > 65535) throw new Error(`RESETTER_LISTEN must be ipv4:port, got "${value}"`);
  return { host: m[1]!, port };
}
