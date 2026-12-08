import express from "express";
import type { NextFunction, Request, Response } from "express";
import { fileURLToPath } from "node:url";
import { createTracer } from "../../../packages/trace/src/client.ts";
import { MODES } from "../../../packages/trace/src/types.ts";
import { connectWithRetry } from "./db.ts";
import { errorAnswer } from "./error-answer.ts";
import { seedPasswordStore } from "./a02/password-store.ts";
import { screeningHook } from "./a04/screening.ts";
import { opsResetHook } from "./a09/ops.ts";
import { OPS_STATIC } from "../../../packages/ops-log/src/index.ts";
import { connectMongo } from "./mongo.ts";
import { homePage } from "./views.ts";
import { pepperDigest } from "./variants/md5-unsalted/fixed.ts";
import { signWith } from "./variants/unsigned-cookie/fixed.ts";
import { signPayment } from "./variants/unsigned-webhook/fixed.ts";
import type { Product } from "./views.ts";
import { PASSWORD_SCHEMES, VARIANTS } from "./variants/index.ts";

const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";
const trace = createTracer({ service: "shop", endpoint: process.env["TRACE_ENDPOINT"] });
const db = await connectWithRetry(process.env);
const { club } = await connectMongo(process.env);
// A02: each hashing mode stores the demo passwords its own way. The shop listens (so healthz answers)
// only once that is done; a mode that fails to seed is reported and skipped.
await seedPasswordStore(db, PASSWORD_SCHEMES, (variant, mode, err) => {
  const detail = `password store for ${variant}/${mode} not seeded: ${(err as Error).message}`;
  console.error(detail);
  trace({ variant, mode, kind: "note", detail });
});

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  // Only the presenter may frame the shop.
  res.setHeader("Content-Security-Policy", `frame-ancestors ${presenterOrigin}`);
  next();
});
app.use(express.urlencoded({ extended: false, limit: "16kb" }));
// Third-party files, checked against targets/shop/vendor/SHA256SUMS in a discarded build stage (targets/shop/Dockerfile)
// and copied to /app/vendor/static: A06 jquery-xss's three pinned jQuery builds, and A08 script-without-sri's
// Fjordpay 2.4.1 (fjordpay/2.4.1/), which that lesson's Fixed mode serves itself.
app.use("/static/vendor", express.static(fileURLToPath(new URL("../../../vendor/static/", import.meta.url)), { fallthrough: false, index: false }));
// A09: Nordvik Ops · Logs' stylesheet, the package's own file (the intranet serves a byte-identical copy).
app.use("/static/ops", express.static(OPS_STATIC, { fallthrough: false, index: false }));
app.use("/static", express.static(fileURLToPath(new URL("./public", import.meta.url))));

app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});

// Test hook: SHA-256 of A02 md5-unsalted Fixed's pepper, answered to loopback only (the tests run inside
// this container), so a test can prove the pepper is in no table. Through the gateway the peer is not loopback.
app.get("/__test/a02/pepper-digest", (req, res) => {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) {
    res.status(404).type("text").send("Not found");
    return;
  }
  res.type("text").send(pepperDigest());
});

// Test hook: Anna's A08 unsigned-cookie Fixed cookie signed with the previous key (k1), answered to loopback only, so
// a test can prove a cookie made before the rotation still verifies. The keys never leave the process.
app.get("/__test/a08/profile-k1", (req, res) => {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) {
    res.status(404).type("text").send("Not found");
    return;
  }
  res.type("text").send(signWith("k1", { customer: "anna.berg", role: "customer" }));
});

// Test hook: Fjordpay's signature for an A08 unsigned-webhook event, `POST /__test/a08/webhook-sign?t=<unix time>` with
// the event as the raw body, answered to loopback only, so a test can deliver an event Fjordpay really signed (and one
// signed 301 s ago). The secret never leaves the process.
app.post("/__test/a08/webhook-sign", (req, res, next) => {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) {
    res.status(404).type("text").send("Not found");
    return;
  }
  express.raw({ type: () => true, limit: "8kb" })(req, res, (err?: unknown) => {
    if (err) return next(err);
    const t = Number(req.query["t"]);
    if (!Number.isSafeInteger(t) || t < 0 || !Buffer.isBuffer(req.body)) {
      res.status(400).type("text").send("t and a body");
      return;
    }
    res.type("text").send(signPayment(t, req.body));
  });
});

// Test hook: `POST /__test/a04/screening-fails` makes Fjordpay's next fraud screening (A04 gift-card-race) decline, and
// `DELETE` takes that back, answered to loopback only (screeningHook), so a test can prove a declined screening credits
// the card back and releases Naive's lock.
app.post("/__test/a04/screening-fails", screeningHook);
app.delete("/__test/a04/screening-fails", screeningHook);
// Test hook: `POST /__test/a09/ops-log/reset` empties every A09 scope of the shop's Nordvik Ops · Logs, answered to
// loopback only (opsResetHook), so each test starts from an empty log.
app.post("/__test/a09/ops-log/reset", opsResetHook);

app.get("/", async (_req: Request, res: Response) => {
  const [rows] = await db.query("SELECT name, price_sek, description FROM products ORDER BY id");
  res.type("html").send(homePage(rows as Product[]));
});

for (const [variant, modes] of Object.entries(VARIANTS)) {
  for (const mode of MODES) {
    const factory = modes[mode];
    if (factory) app.use(`/v/${variant}/${mode}`, factory({ db, club, trace, variant, mode }));
  }
}

// Anything no route answered, and any error a route or the body parser passed on (a body over the limit, an unknown
// charset): a plain answer with the status's own words, nothing of the error. Express's own final handler would do the
// same but replace the Content-Security-Policy, and so the frame-ancestors set above, with its own.
app.use((_req: Request, res: Response) => {
  res.status(404).type("text").send("Not found");
});
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => errorAnswer(err, res, next));

app.listen(3000, "0.0.0.0", () => console.log("Nordvik shop on :3000"));
