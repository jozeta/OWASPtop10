import express from "express";
import type { Request, Response } from "express";
import { fileURLToPath } from "node:url";
import { createTracer } from "../../../packages/trace/src/client.ts";
import { MODES } from "../../../packages/trace/src/types.ts";
import { connectWithRetry } from "./db.ts";
import { seedPasswordStore } from "./a02/password-store.ts";
import { connectMongo } from "./mongo.ts";
import { homePage } from "./views.ts";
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
app.use("/static", express.static(fileURLToPath(new URL("./public", import.meta.url))));

app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});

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

app.listen(3000, "0.0.0.0", () => console.log("Nordvik shop on :3000"));
