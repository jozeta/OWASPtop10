// What the stand-in services share (A10: ops.ts, metadata.ts, partner.ts; A05: storage.ts): the LISTEN address,
// the headers, and the request count. Each service listens twice:
//  - on its network address (LISTEN, e.g. 10.69.0.20:80), where every request is counted;
//  - on 127.0.0.1 at the same port, reachable only from inside its own container, for the healthcheck
//    and `GET /__count` (requests seen on the network address since start), which lets a Fixed stack
//    test prove that no request arrived.
// The loopback listener also serves partner's `/__log/*` (the last deliveries and imports, with their
// Authorization headers) and `POST /__log/reset`, so none of them is reachable from the network.
import { createServer } from "node:http";
import express from "express";
import type { Express, NextFunction, Request, Response } from "express";

function fail(name: string, message: string): never {
  console.error(`${name}: ${message}; refusing to start.`);
  process.exit(1);
}

export interface StandIn {
  /** The app on the network address. Every request to it is counted before any route runs. */
  app: Express;
  /**
   * The app on 127.0.0.1 (inside the container only): `/__count`, `/healthz`, and whatever a service
   * must show the tests but nobody on its network (partner's logs, with their Authorization headers).
   */
  status: Express;
  /** Adds the 404 and error handlers, then starts both listeners. */
  start(): void;
}

/**
 * A stand-in service named `name` (for logs). `healthy` decides `/healthz` on the loopback listener
 * (the healthcheck). Nothing health- or test-related is on the network address, so probes never move the count.
 * `maxHeaderSize` bounds a request's head on the network listener (Node's own default when left out); `networkHealth`
 * says the service also answers `GET /healthz` on its network address, which is then not counted either.
 */
export function standIn(name: string, healthy: () => Promise<boolean> = async () => true, opts: { maxHeaderSize?: number; networkHealth?: boolean } = {}): StandIn {
  const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(process.env["LISTEN"] ?? "");
  if (!listen || listen[1] === "0.0.0.0" || listen[1]!.startsWith("127.")) fail(name, "LISTEN must be <its network IPv4 address>:<port>");
  const host = listen[1]!;
  const port = Number(listen[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(name, "LISTEN has no valid port");

  let seen = 0;
  const app = express();
  app.disable("x-powered-by");
  app.set("case sensitive routing", true);
  app.use((req, res, next) => {
    // A service that answers /healthz on its network address too (opts.networkHealth: vendors, for the presenter's
    // probe) does not count it, so a probe never moves the count.
    if (!(opts.networkHealth && req.method === "GET" && req.path === "/healthz")) seen++;
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const status = express();
  status.disable("x-powered-by");
  status.get("/__count", (_req, res) => {
    res.type("text").send(String(seen));
  });
  status.get("/healthz", async (_req, res) => {
    const ok = await healthy().catch(() => false);
    res.status(ok ? 200 : 503).type("text").send(ok ? "ok" : "unavailable");
  });

  return {
    app,
    status,
    start() {
      app.use((_req: Request, res: Response) => {
        res.status(404).type("text").send("Not found");
      });
      // A malformed body: a plain 400 (express's default page would echo the error).
      app.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
        void _next;
        res.status(err.status && err.status >= 400 && err.status < 500 ? err.status : 500).type("text").send("Bad request");
      });
      status.use((_req: Request, res: Response) => {
        res.status(404).type("text").send("Not found");
      });
      const server = opts.maxHeaderSize === undefined ? createServer(app) : createServer({ maxHeaderSize: opts.maxHeaderSize }, app);
      server.listen(port, host, () => console.log(`${name} on ${host}:${port}`));
      status.listen(port, "127.0.0.1", () => console.log(`${name} status on 127.0.0.1:${port}`));
    },
  };
}
