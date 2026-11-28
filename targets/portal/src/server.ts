import express from "express";
import type { Request, Response } from "express";
import { fileURLToPath } from "node:url";
import { createTracer } from "../../../packages/trace/src/client.ts";
import { MODES } from "../../../packages/trace/src/types.ts";
import { connectWithRetry } from "./db.ts";
import { homePage } from "./views.ts";
import { VARIANTS } from "./variants/index.ts";

const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";
const trace = createTracer({ service: "portal", endpoint: process.env["TRACE_ENDPOINT"] });
// Two pools: the portal's own role, and the superuser that the reports feature runs as.
const reportsLogin = {
  ...(process.env["REPORTS_DB_USER"] ? { user: process.env["REPORTS_DB_USER"] } : {}),
  ...(process.env["REPORTS_DB_PASSWORD"] ? { password: process.env["REPORTS_DB_PASSWORD"] } : {}),
};
const [db, reports] = await Promise.all([connectWithRetry(process.env), connectWithRetry(process.env, reportsLogin)]);

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  // Only the presenter may frame the portal.
  res.setHeader("Content-Security-Policy", `frame-ancestors ${presenterOrigin}`);
  next();
});
app.use(express.urlencoded({ extended: false, limit: "16kb" }));
app.use("/static", express.static(fileURLToPath(new URL("./public", import.meta.url))));

app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});

app.get("/", async (_req: Request, res: Response) => {
  const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM customers WHERE role = 'customer'");
  res.type("html").send(homePage(Number(rows[0]?.n ?? 0)));
});

for (const [variant, modes] of Object.entries(VARIANTS)) {
  for (const mode of MODES) {
    const factory = modes[mode];
    if (factory) app.use(`/v/${variant}/${mode}`, factory({ db, reports, trace, variant, mode }));
  }
}

app.listen(3000, "0.0.0.0", () => console.log("Nordvik customer portal on :3000"));
