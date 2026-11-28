import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import type { Config } from "./config.ts";
import type { CatalogEntry } from "./content/load.ts";
import { STEP_NAMES } from "./content/parse.ts";
import { diffModes } from "./diff.ts";
import type { DiffLine } from "./diff.ts";
import type { SafeHtml } from "./html.ts";
import type { ResetResult, ResetScope } from "./reset.ts";
import { requirePresenterOrigin, securityHeaders } from "./security.ts";
import { TerminalTextError, validateTerminalText } from "./terminal.ts";
import { traceIngest, traceStream } from "./trace/routes.ts";
import type { TraceStore } from "./trace/store.ts";
import { aboutView } from "./views/about.ts";
import { categoryView } from "./views/category.ts";
import { homeView } from "./views/home.ts";
import { layout, notFoundView } from "./views/layout.ts";
import { stepTitle, variantView } from "./views/variant.ts";

export interface Deps {
  config: Config;
  catalog: CatalogEntry[];
  traces: TraceStore;
  health: () => Promise<Record<string, boolean>>;
  reset: (scope: ResetScope) => Promise<ResetResult>;
  sendKeys: (text: string) => Promise<void>;
}

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const VENDOR_DIR = fileURLToPath(new URL("../../vendor/", import.meta.url));
const STATIC_OPTIONS = { index: false, dotfiles: "ignore", redirect: false } as const;
// Body caps that fit the largest input the validators accept, a 4096-character trace detail or
// terminal text, JSON-escaped (a control character is 6 bytes) or in 3-byte UTF-8. keys.py's MAX_BODY
// is 32 KB as well.
const TRACE_BODY_LIMIT = "32kb";
const API_BODY_LIMIT = "32kb";

function page(res: Response, status: number, title: string, body: SafeHtml, version: string): void {
  res.status(status).type("html").send(layout(title, body, version).__html);
}

function parseScope(input: unknown, deps: Deps): ResetScope | null {
  if (typeof input !== "object" || input === null) return null;
  const o = input as Record<string, unknown>;
  if (o["kind"] === "all") return { kind: "all" };
  if (o["kind"] === "service" && typeof o["name"] === "string") {
    const name = o["name"];
    return deps.config.services.some((s) => s.name === name) ? { kind: "service", name } : null;
  }
  if (o["kind"] === "variant" && typeof o["id"] === "string") {
    const id = o["id"];
    return findVariant(deps.catalog, id) ? { kind: "variant", id } : null;
  }
  return null;
}

function findVariant(catalog: CatalogEntry[], id: string) {
  for (const category of catalog) {
    const variant = category.variants.find((v) => v.meta.id === id);
    if (variant) return { category, variant };
  }
  return undefined;
}

// Express recognises error handlers by their four parameters.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const status = (err as { status?: number }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: status === 413 ? "body too large" : "bad request" });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "internal error" });
}

export function createPublicApp(deps: Deps): express.Express {
  const { config, catalog } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders(config));
  app.use("/vendor", express.static(VENDOR_DIR, STATIC_OPTIONS));
  for (const dir of ["css", "icons", "img", "js"]) app.use(`/${dir}`, express.static(join(PUBLIC_DIR, dir), STATIC_OPTIONS));

  app.get("/", (_req, res) => page(res, 200, "Categories", homeView(catalog), config.version));

  app.get("/c/:category", (req, res) => {
    const c = catalog.find((x) => x.id === req.params["category"]);
    if (!c) return page(res, 404, "Not found", notFoundView(), config.version);
    page(res, 200, `${c.id} ${c.name}`, categoryView(c), config.version);
  });

  app.get("/v/:variant", async (req, res) => {
    const found = findVariant(catalog, String(req.params["variant"]));
    const notFound = () => page(res, 404, "Not found", notFoundView(), config.version);
    if (!found) return notFound();
    const { category, variant } = found;
    const stepRaw = req.query["step"] ?? "1";
    const modeRaw = req.query["mode"] ?? "vulnerable";
    const step = typeof stepRaw === "string" && /^[1-9]$/.test(stepRaw) ? Number(stepRaw) : 0;
    if (step < 1 || step > STEP_NAMES.length) return notFound();
    if (typeof modeRaw !== "string" || !(MODES as readonly string[]).includes(modeRaw)) return notFound();
    const mode = modeRaw as Mode;
    if (!variant.meta.modes.includes(mode)) return notFound();

    const status = await deps.health();
    const running = status[variant.meta.target] === true;
    const attackerRunning = status["attacker"] !== false;
    let diff: DiffLine[] | null = null;
    if (STEP_NAMES[step - 1] === "Fix") {
      try {
        diff = await diffModes(join(config.targetsDir, variant.meta.source), "vulnerable", "fixed");
      } catch {
        diff = null;
      }
    }
    page(res, 200, stepTitle(step, STEP_NAMES[step - 1]!, variant.meta.title), variantView({ config, category, variant, step, mode, running, attackerRunning, diff }), config.version);
  });

  app.get("/about", (_req, res) => page(res, 200, "About", aboutView(config.version), config.version));
  app.get("/healthz", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/status", async (_req, res) => {
    res.json(await deps.health());
  });

  app.get("/api/trace/:variant", traceStream(deps));

  const guarded = [requirePresenterOrigin(config), express.json({ limit: API_BODY_LIMIT })];

  app.post("/api/reset", ...guarded, async (req, res) => {
    const scope = parseScope((req.body as { scope?: unknown } | undefined)?.scope, deps);
    if (!scope) return void res.status(400).json({ error: "invalid scope" });
    try {
      const result = await deps.reset(scope);
      // The restarted systems are back at their seed data, so their variants' old trace rows go too.
      const restarted = new Set(result.restarted);
      for (const v of catalog.flatMap((c) => c.variants)) if (restarted.has(v.meta.target)) deps.traces.clear(v.meta.id);
      res.json(result);
    } catch (err) {
      // 409: a reset is already running; 400: nothing to reset under that name; 504: the resetter is
      // still working after the presenter's budget; anything else: 502.
      const status = (err as { status?: unknown } | null)?.status;
      res.status(status === 409 || status === 400 || status === 504 ? status : 502).json({ error: err instanceof Error ? err.message : "reset failed" });
    }
  });

  app.post("/api/terminal/send", ...guarded, async (req, res) => {
    let text: string;
    try {
      text = validateTerminalText((req.body as { text?: unknown } | undefined)?.text);
    } catch (err) {
      return void res.status(400).json({ error: err instanceof Error ? err.message : "invalid text" });
    }
    try {
      await deps.sendKeys(text);
      res.status(204).end();
    } catch (err) {
      // 400: the text can't be typed; 502: the keys service failed.
      res.status(err instanceof TerminalTextError ? 400 : 502).json({ error: err instanceof Error ? err.message : "send failed" });
    }
  });

  app.use((req, res) => {
    if (req.path.startsWith("/api/")) return void res.status(404).json({ error: "not found" });
    page(res, 404, "Not found", notFoundView(), config.version);
  });
  app.use(errorHandler);
  return app;
}

export function createInternalApp(deps: Deps): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.post("/api/trace", express.json({ limit: TRACE_BODY_LIMIT }), traceIngest(deps));
  app.use((_req, res) => {
    res.status(404).json({ error: "not found" });
  });
  app.use(errorHandler);
  return app;
}
