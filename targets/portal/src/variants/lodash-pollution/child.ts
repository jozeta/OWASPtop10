// One mode of the lodash-pollution lesson (A06) in a process of its own (R9): `node --permission … child.ts <mode>
// <port>`, started and watched by the portal (host.ts), which proxies `/v/lodash-pollution/<mode>/` to it. It is the
// portal's own Express code for that one variant and mode, with the lodash that mode's package.json and lockfile
// installed in `/opt/lodash/<mode>`. A polluted Object.prototype is this process's only: it never reaches the portal,
// another mode, another lesson or another target. Lab plumbing, the same in every mode.
import express from "express";
import http from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createTracer } from "../../../../../packages/trace/src/client.ts";
import { MODES } from "../../../../../packages/trace/src/types.ts";
import type { Mode } from "../../../../../packages/trace/src/types.ts";
import { connectWithRetry } from "../../db.ts";
import { errorAnswer } from "../../error-answer.ts";
import { listenOrExit } from "../../listen.ts";
import { notFoundPage } from "../../views.ts";
import { LODASH_ROOT, VARIANT } from "./constants.ts";
import { lodashNotice, noticesText } from "./notices.ts";
import { settingsRouter } from "./settings.ts";
import type { Merge } from "./settings.ts";

const fail = (why: string): never => {
  console.error(`lodash-pollution child: ${why}; refusing to start.`);
  process.exit(1);
};

const mode = process.argv[2] as Mode;
if (!MODES.includes(mode)) fail(`unknown mode ${String(process.argv[2])}`);
const port = Number(process.argv[3]);
if (!Number.isInteger(port) || port < 1024 || port > 65535) fail(`bad port ${String(process.argv[3])}`);
// Fail closed: without the permission model, or with a permission it must not have, this process does not serve.
const perm = process.permission;
if (!perm) fail("not running under --permission");
for (const scope of ["child", "worker", "fs.write"] as const) if (perm.has(scope)) fail(`it has the ${scope} permission`);

const dir = join(LODASH_ROOT, mode);
const lodash = createRequire(`${dir}/`)("lodash") as { merge: Merge };
const notices = noticesText([lodashNotice(dir)]);

const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";
const trace = createTracer({ service: "portal", endpoint: process.env["TRACE_ENDPOINT"] });
const db = await connectWithRetry(process.env);
const base = `/v/${VARIANT}/${mode}`;

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  // Only the presenter may frame the portal (the same header as the portal's own).
  res.setHeader("Content-Security-Policy", `frame-ancestors ${presenterOrigin}`);
  next();
});
app.use(express.urlencoded({ extended: false, limit: "16kb" }));
app.get(`${base}/healthz`, (_req, res) => {
  res.type("text").setHeader("cache-control", "no-store").send("ok");
});
app.use(base, settingsRouter({ db, trace, variant: VARIANT, mode }, { merge: lodash.merge, notices }));
app.use((_req, res) => {
  res.status(404).type("html").setHeader("cache-control", "no-store").send(notFoundPage({ base }));
});
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => errorAnswer(err, res, next));

// Loopback only: the portal's proxy is its one client.
listenOrExit(http.createServer(app), port, "127.0.0.1", `lodash-pollution ${mode} (lodash ${notices.slice("lodash ".length, notices.indexOf("\n"))})`);
