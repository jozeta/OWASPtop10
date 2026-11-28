// The victim bot: headless Chromium on `nordvik` that signs in as a seeded Nordvik user and does what
// a lesson's victim-bot fence asks, when the presenter relays Run. It takes orders from the
// presenter's nordvik address only, runs one action at a time and answers with a short log.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createTracer } from "../../packages/trace/src/client.ts";
import { parseRun, runAction, RunError } from "./actions.ts";
import { keepBrowser } from "./browser.ts";
import { startForwarders } from "./forward.ts";

const MAX_BODY = 4096;

function fail(message: string): never {
  console.error(`victim: ${message}; refusing to start.`);
  process.exit(1);
}

function port(name: string, fallback: number): number {
  const raw = process.env[name] || String(fallback);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`${name} must be a port number, got "${raw}"`);
  return n;
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(process.env["VICTIM_LISTEN"] ?? "");
if (!listen || listen[1] === "0.0.0.0") fail("VICTIM_LISTEN must be <specific IPv4 address>:<port>");
const host = listen[1]!;
const listenPort = Number(listen[2]);
const presenter = process.env["PRESENTER_SOURCE"] ?? "";
if (!IPV4.test(presenter)) fail("PRESENTER_SOURCE must be the presenter's IPv4 address");
const ports = { shop: port("SHOP_PORT", 8081), collector: port("COLLECTOR_PORT", 8091) };
const trace = createTracer({ service: "victim", endpoint: process.env["TRACE_ENDPOINT"] || undefined });

// The same 127.0.0.1:<port> URLs as the presenter's browser, straight to the shop and the collector.
await startForwarders([
  { listen: ports.shop, to: { host: "10.68.0.11", port: 3000 } },
  { listen: ports.collector, to: { host: "10.68.0.20", port: 8000 } },
]);
const browser = keepBrowser();
try {
  await browser.get();
} catch (err) {
  fail(`Chromium did not start: ${err instanceof Error ? err.message : String(err)}`);
}

const source = (req: IncomingMessage) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json", "cache-control": "no-store" });
  res.end(text);
}

/** The request body, or null once it passes MAX_BODY bytes. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

let busy = false;

const server = createServer(async (req, res) => {
  const from = source(req);
  const path = (req.url ?? "").split("?")[0];
  if (path === "/healthz" && req.method === "GET") {
    if (from !== presenter && from !== host) return send(res, 403, { error: "forbidden" });
    return send(res, 200, "ok");
  }
  if (path !== "/run" || req.method !== "POST") return send(res, 404, { error: "not found" });
  if (from !== presenter) return send(res, 403, { error: "forbidden" });
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) return send(res, 413, { error: "too large" });
  let text: string | null;
  try {
    text = await readBody(req);
  } catch {
    return;
  }
  if (text === null) return send(res, 413, { error: "too large" });
  let run;
  try {
    run = parseRun(JSON.parse(text));
  } catch (err) {
    return send(res, 400, { error: err instanceof RunError ? err.message : "the body must be JSON" });
  }
  if (busy) return send(res, 409, { error: "busy" });
  busy = true;
  try {
    console.log(`victim: ${run.action} on ${run.variant}/${run.mode}`);
    send(res, 200, await runAction(await browser.get(), run, trace, ports));
  } catch {
    send(res, 500, { ok: false, log: ["failed: the browser did not start"] });
  } finally {
    busy = false;
  }
});
server.requestTimeout = 60_000;
server.headersTimeout = 10_000;
server.listen(listenPort, host, () => console.log(`Victim browser on ${host}:${listenPort}, driven by ${presenter} only`));

const stop = async () => {
  server.close();
  await browser.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
