// The worker's own status page, for its operators: on 127.0.0.1:4001 inside the container only, so
// nothing on any network reaches it. A Vulnerable mode that fetches http://127.0.0.1:4001/internal/status
// (that exact path; any other path answers 404) reads it.
import { createServer } from "node:http";
import type { Server } from "node:http";
import { slots } from "./curl.ts";

export const STATUS_LISTEN = { host: "127.0.0.1", port: 4001 } as const;

type Env = Record<string, string | undefined>;

function cacheOf(env: Env): string {
  try {
    const u = new URL(env["CACHE_URL"] ?? "");
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return "not configured";
  }
}

export function statusText(env: Env, queued = slots.queued): string {
  return `Nordvik fetch worker · status · queue ${queued} · cache ${cacheOf(env)} · Ledgerly key ${env["LEDGERLY_API_KEY"] ?? "not configured"}`;
}

export function createStatus(env: Env): Server {
  return createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "GET" && req.url === "/internal/status") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(statusText(env));
    } else res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  });
}
