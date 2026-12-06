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
const ports = { shop: port("SHOP_PORT", 8081), portal: port("PORTAL_PORT", 8082), intranet: port("INTRANET_PORT", 8083), collector: port("COLLECTOR_PORT", 8091), mail: port("MAIL_PORT", 8092) };
const trace = createTracer({ service: "victim", endpoint: process.env["TRACE_ENDPOINT"] || undefined });

// The same 127.0.0.1:<port> URLs as the presenter's browser, straight to the shop, the portal, the
// intranet, the collector and Fjordpost Mail (their fixed nordvik addresses only). The mail's sign-in
// checks Origin against its public origin, 127.0.0.1:<MAIL_PORT>, so the bot uses that one too.
await startForwarders([
  { listen: ports.shop, to: { host: "10.68.0.11", port: 3000 } },
  { listen: ports.portal, to: { host: "10.68.0.12", port: 3000 } },
  { listen: ports.intranet, to: { host: "10.68.0.13", port: 8080 } },
  { listen: ports.collector, to: { host: "10.68.0.20", port: 8000 } },
  { listen: ports.mail, to: { host: "10.68.0.15", port: 8025 } },
]);
const browser = keepBrowser();
try {
  await browser.get();
} catch (err) {
  fail(`Chromium did not start: ${err instanceof Error ? err.message : String(err)}`);
}

const source = (req: IncomingMessage) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json", "cache-control": "no-store", ...extra });
  res.end(text);
}

/** 413, then the connection closes (CR7). */
function tooLarge(res: ServerResponse): void {
  send(res, 413, { error: "too large" }, { connection: "close" });
}

/**
 * How much of an oversized body is read and thrown away, and for how long, before the 413: a client
 * still writing when the socket closes gets EPIPE instead of the answer. Past either cap the 413 goes
 * out anyway and nothing more is read.
 */
const DRAIN_MAX = 64 * 1024;
const DRAIN_MS = 2000;

/** The request body, or null once it passes MAX_BODY bytes (the rest is drained, within the caps). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let timer: NodeJS.Timeout | undefined;
    const giveUp = () => {
      clearTimeout(timer);
      req.pause();
      resolve(null);
    };
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY + DRAIN_MAX) return giveUp();
      if (size > MAX_BODY) {
        chunks.length = 0;
        timer ??= setTimeout(giveUp, DRAIN_MS);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      clearTimeout(timer);
      resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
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
  // Too large to drain: answer at once. A smaller oversized body is drained by readBody first.
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY + DRAIN_MAX) return tooLarge(res);
  let text: string | null;
  try {
    text = await readBody(req);
  } catch {
    return;
  }
  if (text === null) return tooLarge(res);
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
