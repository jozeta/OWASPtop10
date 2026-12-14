import express from "express";
import type { NextFunction, Request, Response } from "express";
import http from "node:http";
import https from "node:https";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { listenOrExit } from "./listen.ts";
import { fileURLToPath } from "node:url";
import { A02_BEFORE_BODY } from "./a02/index.ts";
import { leafProblem, loadTls } from "./a02/tls.ts";
import type { TlsFiles } from "./a02/tls.ts";
import { createTracer } from "../../../packages/trace/src/client.ts";
import { MODES } from "../../../packages/trace/src/types.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";
import { createPortal } from "./account.ts";
import { connectWithRetry } from "./db.ts";
import { errorAnswer } from "./error-answer.ts";
import { parseBind } from "./bind.ts";
import { a10ResetHook } from "./ssrf/index.ts";
import { opsResetHook } from "./a09/ops.ts";
import { aiHealth } from "./ai/health.ts";
import { OPS_STATIC } from "../../../packages/ops-log/src/index.ts";
import { LODASH_PREFIX, lodashPrototypeHook, lodashRespawnHook } from "./variants/lodash-pollution/host.ts";
import { homePage, notFoundPage } from "./views.ts";
import { VARIANTS } from "./variants/index.ts";

let binds: string[];
try {
  binds = parseBind(process.env["PORTAL_BIND"]);
} catch (err) {
  console.error(`portal: ${(err as Error).message}; refusing to start.`);
  process.exit(1);
}
// A02: portal.nordvik.example, HTTP on :80 and HTTPS on :443, on PORTAL_TLS_BIND (the same refusals).
let tlsBinds: string[];
try {
  tlsBinds = parseBind(process.env["PORTAL_TLS_BIND"], "PORTAL_TLS_BIND");
} catch (err) {
  console.error(`portal: ${(err as Error).message}; refusing to start.`);
  process.exit(1);
}
let tls: TlsFiles;
try {
  tls = loadTls();
} catch (err) {
  console.error(`portal: ${(err as Error).message}; refusing to start.`);
  process.exit(1);
}
// An expired (or nearly expired) lab leaf: say so, serve no TLS listener, and let /healthz answer 503 with the
// reason, so `docker compose up --wait` shows the stack unhealthy until the image is rebuilt.
const tlsProblem = leafProblem(tls.cert);
if (tlsProblem) console.error(`portal: ${tlsProblem}; the TLS listeners are not started.`);
const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";
const trace = createTracer({ service: "portal", endpoint: process.env["TRACE_ENDPOINT"] });
const db = await connectWithRetry(process.env);
/** The plain portal, outside any lesson: sign-in, invoices, back office, password reset. */
const PLAIN_BASE = "/app";

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  // Only the presenter may frame the portal.
  res.setHeader("Content-Security-Policy", `frame-ancestors ${presenterOrigin}`);
  next();
});
// A02: a mode that turns plain HTTP away does it before any body is read.
for (const { path, guard } of A02_BEFORE_BODY) app.use(path, guard);
const parseForm = express.urlencoded({ extended: false, limit: "16kb" });
// A06 lodash-pollution: its modes' requests go to their own processes with the body unread (host.ts proxies them).
app.use((req, res, next) => (LODASH_PREFIX.test(req.path) ? next() : parseForm(req, res, next)));
// A09: Nordvik Ops · Logs' stylesheet, the package's own file (the intranet serves a byte-identical copy).
app.use("/static/ops", express.static(OPS_STATIC, { fallthrough: false, index: false }));
app.use("/static", express.static(fileURLToPath(new URL("./public", import.meta.url))));

app.get("/healthz", (_req, res) => {
  if (tlsProblem) return res.status(503).type("text").send(tlsProblem);
  res.type("text").send("ok");
});

// The LLM lab: the presenter's probe of the language model on the ai network (LLM_URL/health, 0.25 s, 200 or 503).
app.get("/ai-health", aiHealth(process.env["LLM_URL"]));

// The lab CA's certificate (public), on every listener: a stand-in for a device's preinstalled trust store.
app.get("/__tls/ca.crt", (_req, res) => {
  res.type("application/x-pem-file").setHeader("cache-control", "no-store");
  res.send(tls.ca);
});

// Nordvik Desktop's public release key (A08 unsigned-update), on every listener: what the desktop agent's installer
// shipped with. The agent fetches it once at start, directly, and pins it.
app.get("/__updates/nordvik-desktop.pub", async (_req, res) => {
  const key = await readFile(join(process.env["NORDVIK_DESKTOP_DIR"] ?? "/opt/nordvik-desktop", "nordvik-desktop.pub"), "utf8").catch(() => undefined);
  if (key === undefined) return res.status(404).type("text").send("Not found");
  res.type("application/x-pem-file").setHeader("cache-control", "no-store");
  res.send(key);
});

// The tests' reset of the A10 logo stores: answers only the container's own loopback (ssrf/index.ts).
app.post("/__test/a10/reset", a10ResetHook);
// The tests' respawn of the A06 lodash children (R10), and a look at this process's own Object.prototype: loopback only.
app.post("/__test/a06/lodash/respawn", lodashRespawnHook);
app.get("/__test/a06/lodash/prototype", lodashPrototypeHook);
// The tests' reset of the portal's A09 Nordvik Ops · Logs (every A09 scope): loopback only (a09/ops.ts).
app.post("/__test/a09/ops-log/reset", opsResetHook);

app.get("/", async (_req: Request, res: Response) => {
  const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM customers WHERE role = 'customer'");
  res.type("html").send(homePage(Number(rows[0]?.n ?? 0), { base: PLAIN_BASE }));
});

// It belongs to no lesson, so it traces nothing (the presenter would drop events for no variant).
app.use(PLAIN_BASE, createPortal({ db, trace: () => {}, variant: "plain", mode: "fixed" }, { base: PLAIN_BASE }).router);

for (const [variant, modes] of Object.entries(VARIANTS)) {
  for (const mode of MODES) {
    const factory = modes[mode];
    if (factory) app.use(`/v/${variant}/${mode}`, factory({ db, trace, variant, mode }));
  }
}

// Anything no route answered: the portal's own 404 page, its links in the lesson mode the path is in,
// or the plain portal's when the path names no mode that exists (its home page would be a 404 too).
const MODE_PREFIX = /^\/v\/([a-z0-9-]{1,64})\/(vulnerable|naive|fixed)(?=\/|$)/;
const mounted = (variant: string, mode: Mode) => Object.hasOwn(VARIANTS, variant) && VARIANTS[variant]?.[mode] !== undefined;
app.use((req: Request, res: Response) => {
  const m = MODE_PREFIX.exec(req.path);
  const base = m && mounted(m[1]!, m[2] as Mode) ? m[0] : PLAIN_BASE;
  res.status(404).type("html").setHeader("cache-control", "no-store").send(notFoundPage({ base }));
});

// Any error a route or the body parser passed on (a body over the limit, an unknown charset, a failed query): a plain
// answer with the status's own words, nothing of the error. Express's own final handler would do the same but replace
// the Content-Security-Policy, and so the frame-ancestors set above (or by a lesson mode), with its own.
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => errorAnswer(err, res, next));

// PORTAL_BIND lists the addresses to listen on (compose: its nordvik address and loopback, for the health
// check and the tests' hook), so the portal's backend address (A10) serves nothing: the fetch worker and
// whatever an SSRF makes it fetch can't open the portal's pages there.
// It has no default: an unset, empty or wildcard value would serve the backend address too, so the portal
// refuses to start (parseBind, above).
// A listener that fails to bind (EACCES, EADDRINUSE) ends the process: never run with one missing.
for (const host of binds) {
  listenOrExit(http.createServer(app), 3000, host, "Nordvik customer portal");
}
for (const host of tlsProblem ? [] : tlsBinds) {
  listenOrExit(http.createServer(app), 80, host, "Nordvik customer portal");
  listenOrExit(https.createServer({ key: tls.key, cert: tls.cert, minVersion: "TLSv1.2" }, app), 443, host, "Nordvik customer portal (TLS)");
}
