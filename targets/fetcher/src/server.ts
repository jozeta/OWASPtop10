// Nordvik's fetch worker: the internal service that fetches links for the customer portal (previews,
// logo imports, webhook tests, invoice imports). It sits on backend, imds and internet only, never on
// nordvik (R1): it can't reach the presenter, so it posts no trace events and returns its trace lines
// in each answer instead, for the portal to post.
//   POST /v/<variant>/<mode>/fetch   JSON { feature, url, customer }, ≤ 4 KB, from FETCHER_CLIENTS only
//   GET  /healthz
// Its status page is a second listener on 127.0.0.1:4001 (status.ts).
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { isIPv4 } from "node:net";
import { fileURLToPath } from "node:url";
import { MODES } from "../../../packages/trace/src/types.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";
import { BusyError } from "./curl.ts";
import { jobs } from "./jobs.ts";
import { STATUS_LISTEN, createStatus } from "./status.ts";
import { FEATURES } from "./types.ts";
import type { FetchRequest, FetchResult, Registry } from "./types.ts";
import { VARIANTS } from "./variants/index.ts";

const MAX_BODY = 4096;
const MAX_URL = 2048;
const MAX_CUSTOMER = 64;
// C0, DEL and C1: never in a URL the worker fetches, in any mode (R8).
// eslint-disable-next-line no-control-regex -- the point is to detect control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const JOB_ROUTE = /^\/job\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const JOB_WAIT_MS = 10_000;
const ROUTE = /^\/v\/([a-z0-9-]{1,64})\/([a-z]{1,16})\/fetch$/;

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(JSON.stringify(body));
};

/** The request body, or a status code when it is too large or broken off. */
function readBody(req: IncomingMessage): Promise<string | 413 | 400> {
  return new Promise((resolve) => {
    if (Number(req.headers["content-length"]) > MAX_BODY) return resolve(413);
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY) {
        done = true;
        req.resume();
        return resolve(413);
      }
      chunks.push(c);
    });
    req.on("end", () => !done && resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => !done && resolve(400));
  });
}

/** The JSON body's three fields, or undefined when it is anything else. */
function parseRequest(text: string): Omit<FetchRequest, "variant" | "mode"> | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).sort().join() !== "customer,feature,url") return undefined;
  const { feature, url, customer } = o;
  if (typeof feature !== "string" || !(FEATURES as readonly string[]).includes(feature)) return undefined;
  if (typeof url !== "string") return undefined;
  if (typeof customer !== "string" || !customer || customer.length > MAX_CUSTOMER || CONTROL.test(customer)) return undefined;
  return { feature: feature as FetchRequest["feature"], url, customer };
}

/** R8's checks, the same in every mode: refused before any handler runs. */
function urlRefusal(url: string): FetchResult | undefined {
  const why = !url ? "the link is empty" : url.length > MAX_URL ? `the link is over ${MAX_URL} characters` : CONTROL.test(url) ? "the link has a control character" : undefined;
  if (!why) return undefined;
  return { kind: "refused", message: "That link cannot be used.", trace: [{ kind: "note", detail: `worker: ${why} → refused` }] };
}

export function createFetcher({ registry, clients }: { registry: Registry; clients: ReadonlySet<string> }): Server {
  return createServer(async (req, res) => {
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end("ok");
      return;
    }
    // Only the portal calls the worker: the socket's own address, never a header.
    const source = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    if (!clients.has(source)) return send(res, 403, { error: "forbidden" });
    // The portal collects an import's trace lines after its page has gone out; one wait of 10 s at most.
    const job = JOB_ROUTE.exec(path ?? "")?.[1];
    if (job !== undefined && req.method === "POST") {
      const trace = await jobs.wait(job, JOB_WAIT_MS);
      return trace ? send(res, 200, { trace }) : send(res, 404, { error: "not found" });
    }
    const m = ROUTE.exec(path ?? "");
    const variant = m?.[1];
    const mode = m?.[2] as Mode | undefined;
    const handlers = variant !== undefined && Object.hasOwn(registry, variant) ? registry[variant] : undefined;
    const handler = mode && (MODES as readonly string[]).includes(mode) && handlers && Object.hasOwn(handlers, mode) ? handlers[mode] : undefined;
    if (req.method !== "POST" || !handler || !variant || !mode) return send(res, 404, { error: "not found" });
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "JSON only" });
    const body = await readBody(req);
    if (typeof body === "number") return send(res, body, { error: body === 413 ? "too large" : "bad request" });
    const fields = parseRequest(body);
    if (!fields) return send(res, 400, { error: "bad request" });
    const refused = urlRefusal(fields.url);
    if (refused) return send(res, 200, refused);
    try {
      send(res, 200, await handler({ variant, mode, ...fields }));
    } catch (err) {
      if (err instanceof BusyError) return send(res, 503, { error: "busy" });
      console.error("fetcher: %s/%s failed:", variant, mode, err);
      send(res, 500, { error: "internal" });
    }
  });
}

/** Why the worker may not start without Nordvik's Ledgerly API key, or null: the import modes send it as a Bearer token. */
export function requireLedgerlyKey(env: Record<string, string | undefined>): string | null {
  return (env["LEDGERLY_API_KEY"] ?? "").trim() === "" ? "LEDGERLY_API_KEY must be set" : null;
}

function fail(message: string): never {
  console.error(`fetcher: ${message}; refusing to start.`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(process.env["FETCHER_LISTEN"] ?? "");
  if (!listen || !isIPv4(listen[1]!) || listen[1] === "0.0.0.0" || listen[1]!.startsWith("127.")) fail("FETCHER_LISTEN must be <specific IPv4 address>:<port>");
  const keyProblem = requireLedgerlyKey(process.env);
  if (keyProblem) fail(keyProblem);
  const clients = new Set((process.env["FETCHER_CLIENTS"] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  if (!clients.size || [...clients].some((c) => !isIPv4(c))) fail("FETCHER_CLIENTS must be a comma-separated list of IPv4 addresses");
  const api = createFetcher({ registry: VARIANTS, clients });
  api.requestTimeout = 15_000;
  api.headersTimeout = 5_000;
  api.listen(Number(listen[2]), listen[1], () => console.log(`fetcher: API on ${listen[1]}:${listen[2]}`));
  const status = createStatus(process.env);
  status.listen(STATUS_LISTEN.port, STATUS_LISTEN.host, () => console.log(`fetcher: status on ${STATUS_LISTEN.host}:${STATUS_LISTEN.port}`));
  // PID 1 in its container: stop at once on docker stop (a Reset), there is no state to save.
  process.on("SIGTERM", () => process.exit(0));
}
