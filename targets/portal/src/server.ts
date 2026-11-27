import express from "express";
import type { Request, Response } from "express";
import { fileURLToPath } from "node:url";
import { connectWithRetry } from "./db.ts";
import { homePage } from "./views.ts";

const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";
const db = await connectWithRetry(process.env);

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
  const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM customers WHERE username <> 'admin'");
  res.type("html").send(homePage(Number(rows[0]?.n ?? 0)));
});

app.listen(3000, "0.0.0.0", () => console.log("Nordvik customer portal on :3000"));
