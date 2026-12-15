import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import type { Config } from "./config.ts";
import { listingsOf } from "./content/load.ts";
import type { CatalogEntry } from "./content/load.ts";
import type { Chain } from "./content/chains.ts";
import { DEMO_STEP, STEP_NAMES, demoStep } from "./content/parse.ts";
import { VictimCommandError, parseVictimCommand } from "../../packages/trace/src/victim.ts";
import type { VictimResult, VictimRun } from "../../packages/trace/src/victim.ts";
import { followMode } from "../shared/attacker-web.ts";
import { diffModes, modeFile } from "./diff.ts";
import type { DiffLine } from "./diff.ts";
import type { SafeHtml } from "./html.ts";
import type { ResetResult, ResetScope } from "./reset.ts";
import { diagramHeaders, requirePresenterOrigin, sameOriginOnly, securityHeaders } from "./security.ts";
import { MISSING_SNAPSHOT, SNAPSHOT_CSP, SNAPSHOT_ID, SNAPSHOT_PAGE, SnapshotStore, snapshotDocument } from "./snapshot.ts";
import { RUN_ID, TerminalBusyError, TerminalTextError, validateTerminalText } from "./terminal.ts";
import type { createKeysClient } from "./terminal.ts";
import { traceIngest, traceStream } from "./trace/routes.ts";
import type { TraceStore } from "./trace/store.ts";
import { LABS } from "./catalog/labs.ts";
import { aboutView } from "./views/about.ts";
import { agendaView, lessonIndex } from "./views/agenda.ts";
import { categoryView } from "./views/category.ts";
import { CHAIN_ID } from "./content/chains.ts";
import { chainIndex, chainNeeds, chainStageSlides, chainView, chainsView, orderChains } from "./views/chains.ts";
import { homeView } from "./views/home.ts";
import { layout, notFoundView } from "./views/layout.ts";
import type { LayoutOptions } from "./views/layout.ts";
import { presenterWindowView } from "./views/presenter-window.ts";
import { stepTitle, variantView } from "./views/variant.ts";
import type { DiffFiles } from "./views/variant.ts";
import { attackSteps } from "./content/guide.ts";
import { UNREACHABLE, VictimError } from "./victim.ts";

export interface Deps {
  config: Config;
  catalog: CatalogEntry[];
  /** The breach chains (content/chains), loaded after the catalog; none when left out. */
  chains?: Chain[];
  traces: TraceStore;
  /** Probes the services named (all of them without `names`): name → answered its health check. */
  health: (names?: readonly string[]) => Promise<Record<string, boolean>>;
  reset: (scope: ResetScope) => Promise<ResetResult>;
  /** The attacker terminal: Send (no Enter), type mode (key by key, then Enter) and stop. */
  keys: ReturnType<typeof createKeysClient>;
  /** Has the victim bot do one action (presenter/src/victim.ts). An error with `status: 409` means busy. */
  runVictim: (run: VictimRun) => Promise<VictimResult>;
}

/**
 * The victim-bot command a Run request names: `{ variant, mode, step, index }`, where `step` must be
 * the Demo step and `index` the position of a victim-bot fence in it. The request never carries an
 * action or a URL; both come from the trusted lesson. Returns an error text for a 400 instead.
 */
function victimRunFor(input: unknown, catalog: CatalogEntry[], collectorHost: string): VictimRun | string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "expected { variant, mode, step, index }";
  const { variant: id, mode, step, index } = input as Record<string, unknown>;
  const found = typeof id === "string" ? findVariant(catalog, id) : undefined;
  if (!found) return "unknown variant";
  const { variant } = found;
  if (typeof mode !== "string" || !(variant.meta.modes as string[]).includes(mode)) return "that lesson has no such mode";
  if (step !== DEMO_STEP) return "the victim acts only in the Demo step";
  const bots = demoStep(variant).commands.filter((c) => c.where === "victim-bot");
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= bots.length) return "that step has no such victim command";
  try {
    // An attacker page in the fence's link follows the run's mode, as Open in Victim does (followMode).
    return { ...parseVictimCommand(followMode(bots[index]!.text, collectorHost, mode)), variant: variant.meta.id, mode: mode as Mode };
  } catch (err) {
    if (err instanceof VictimCommandError) return "that victim command is invalid"; // the parser refuses such a lesson already
    throw err;
  }
}

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const VENDOR_DIR = fileURLToPath(new URL("../../vendor/", import.meta.url));
const STATIC_OPTIONS = { index: false, dotfiles: "ignore", redirect: false } as const;
// Body caps that fit the largest input the validators accept, a 4096-character trace detail or
// terminal text, JSON-escaped (a control character is 6 bytes) or in 3-byte UTF-8. keys.py's MAX_BODY
// is 32 KB as well.
const TRACE_BODY_LIMIT = "32kb";
const API_BODY_LIMIT = "32kb";
// A Victim still: at most 512 KiB of UTF-8 markup (MAX_SNAPSHOT_BYTES), JSON-escaped (frame.js's
// markup is mostly ASCII; every attribute quote becomes \"), so 1.5 MB with room to spare.
const SNAPSHOT_BODY_LIMIT = "1536kb";

/** `{ page, variant, step, html }` of a still: the page's own id, a known lesson and one of its guide steps; else null. */
function snapshotKey(input: unknown, catalog: CatalogEntry[]): { key: string; html: unknown } | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const o = input as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "page" && k !== "variant" && k !== "step" && k !== "html")) return null;
  const pageId = o["page"];
  if (typeof pageId !== "string" || !SNAPSHOT_PAGE.test(pageId)) return null;
  const found = typeof o["variant"] === "string" ? findVariant(catalog, o["variant"]) : undefined;
  const step = o["step"];
  if (!found || typeof step !== "number" || !Number.isInteger(step) || step < 0 || step >= found.variant.guide.length) return null;
  // Per page: two presenter tabs on the same lesson keep their own stills.
  return { key: `${pageId}#${found.variant.meta.id}#${step}`, html: o["html"] };
}

function page(res: Response, status: number, title: string, body: SafeHtml, version: string, options?: LayoutOptions): void {
  res.status(status).type("html").send(layout(title, body, version, options).__html);
}

/** A lesson id as the window's address names it (R13); anything else, an array included, is no lesson. */
const LESSON_ID = /^[a-z0-9-]{1,64}$/;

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
  app.use("/img/diagrams", diagramHeaders);
  for (const dir of ["css", "icons", "img", "js"]) app.use(`/${dir}`, express.static(join(PUBLIC_DIR, dir), STATIC_OPTIONS));

  app.get("/", (_req, res) => page(res, 200, "Labs", homeView(catalog), config.version));

  app.get("/c/:category", (req, res) => {
    const c = catalog.find((x) => x.id === req.params["category"]);
    const lab = c && LABS.find((l) => l.id === c.labId);
    if (!c || !lab) return page(res, 404, "Not found", notFoundView(), config.version);
    page(res, 200, `${c.label} ${c.name}`, categoryView(c, lab, (id) => findVariant(catalog, id)?.category), config.version);
  });

  // The hidden lesson index the agenda bar reads on every lesson page: rendered once, as the Agenda page (F4).
  const index = lessonIndex(catalog, config);
  // The breach chains in display order (T1-C1), and their hidden index for every lesson page (P-F7).
  const chains = orderChains(deps.chains ?? []);
  const chainsIndex = chainIndex(chains);
  // Each chain lesson's stage slides (Task 3), rendered once: the chapter slide of every chain that holds it, the breach.
  const chainSlides = new Map(chains.flatMap((c) => c.chapters).map((ch) => [ch.lessonId, chainStageSlides(chains, catalog, ch.lessonId)] as const));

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

    // The lesson's target, the attacker box, and the optional services it needs (R15: the converter; A08's).
    const needs = (variant.meta.needs ?? []).flatMap((n) => config.optional.filter((o) => o.name === n));
    const status = await deps.health([variant.meta.target, "attacker", ...needs.map((o) => o.name)]);
    const running = status[variant.meta.target] === true;
    const attackerRunning = status["attacker"] !== false;
    // Every one that is down (F1): the pane names them all in one start command.
    const neededDown = needs.filter((o) => status[o.name] === false);
    // The Fix step shows the diff; so does the guided stage's closing slide, on the Demo step.
    let diff: DiffLine[] | null = null;
    let diffFiles: DiffFiles | null = null;
    if (STEP_NAMES[step - 1] === "Fix" || (step === DEMO_STEP && attackSteps(variant).length > 0)) {
      const dir = join(config.targetsDir, variant.meta.source);
      try {
        diff = await diffModes(dir, "vulnerable", "fixed");
        diffFiles = { dir: `${variant.meta.source}/`, from: await modeFile(dir, "vulnerable"), to: await modeFile(dir, "fixed") };
      } catch {
        diff = null;
        diffFiles = null;
      }
    }
    // Every other lab's listing of this lesson (the 2021 lab's lessons are also in the 2025 lab, and so on).
    const alsoIn = listingsOf(catalog, variant.meta.id);
    page(res, 200, stepTitle(step, STEP_NAMES[step - 1]!, variant.meta.title), variantView({ config, category, variant, step, mode, running, attackerRunning, neededDown, diff, diffFiles, lessonIndex: index, chainIndex: chainsIndex, chainSlides: chainSlides.get(variant.meta.id) ?? "", alsoIn }), config.version);
  });

  // Rendered once: the catalog and the config don't change while the presenter runs (F4).
  const agendaPage = agendaView(catalog, config);
  app.get("/agenda", (_req, res) => page(res, 200, "Agenda", agendaPage, config.version));
  // The presenter window (R13, R17): a bare page; all its lesson text, the speaker's notes included, is rendered here.
  const waitingWindow = presenterWindowView(catalog, config, null, chainsIndex);
  app.get("/presenter-window", (req, res) => {
    const raw = req.query["lesson"];
    if (raw === undefined) return page(res, 200, "Presenter window", waitingWindow, config.version, { bare: true });
    const found = typeof raw === "string" && LESSON_ID.test(raw) ? findVariant(catalog, raw) : undefined;
    if (!found) return page(res, 404, "Not found", notFoundView(), config.version);
    page(res, 200, `Presenter window · ${found.variant.meta.title}`, presenterWindowView(catalog, config, found, chainsIndex, chains), config.version, { bare: true });
  });
  // The Chains pages: the list, rendered once, and a chain's page, which probes the optional services its lessons need.
  const chainsPage = chainsView(chains);
  app.get("/chains", (_req, res) => page(res, 200, "Chains", chainsPage, config.version));
  app.get("/chains/:chain", async (req, res) => {
    const id = String(req.params["chain"]);
    const chain = CHAIN_ID.test(id) ? chains.find((c) => c.id === id) : undefined;
    if (!chain) return page(res, 404, "Not found", notFoundView(), config.version);
    const needs = chainNeeds(chain, catalog, config);
    const status = needs.length > 0 ? await deps.health(needs.map((o) => o.name)) : {};
    const servicesDown = needs.filter((o) => status[o.name] === false);
    const servicesUp = needs.filter((o) => status[o.name] !== false);
    page(res, 200, chain.title, chainView(chain, { catalog, config, servicesDown, servicesUp, lessonIndex: index, chainIndex: chainsIndex }), config.version);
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

  // "Back shows the step as it was" (the guided stage): the Victim pane's stills, in memory only and
  // never logged. The markup is hostile (see snapshot.ts): stored only in frame.js's grammar, served
  // only to a same-origin frame, as a sandboxed document with no scripts.
  const snapshots = new SnapshotStore();
  app.post("/api/snapshot", requirePresenterOrigin(config), express.json({ limit: SNAPSHOT_BODY_LIMIT }), (req, res) => {
    const found = snapshotKey(req.body, catalog);
    const doc = found ? snapshotDocument(found.html) : null;
    if (!found || doc === null) return void res.status(400).json({ error: "invalid snapshot" });
    res.json({ id: snapshots.put(found.key, doc) });
  });
  app.get("/api/snapshot/:id", sameOriginOnly("iframe"), (req, res) => {
    const id = String(req.params["id"]);
    const doc = SNAPSHOT_ID.test(id) ? snapshots.get(id) : undefined;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", SNAPSHOT_CSP);
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    // A missing still is a page the frame can show (sandboxed like a still), not a refusal to be framed.
    res.status(doc === undefined ? 404 : 200).type("text/html; charset=utf-8").send(doc ?? MISSING_SNAPSHOT);
  });

  // The terminal's still: the pane's text (keys.py's read-only capture-pane), for the page's own fetch.
  app.get("/api/terminal/screen", sameOriginOnly("empty"), async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      res.json({ text: await deps.keys.screen() });
    } catch {
      res.status(502).json({ error: "the terminal's screen couldn't be read" });
    }
  });

  app.post("/api/reset", ...guarded, async (req, res) => {
    const body = req.body as { scope?: unknown; page?: unknown } | undefined;
    const scope = parseScope(body?.scope, deps);
    if (!scope) return void res.status(400).json({ error: "invalid scope" });
    const pageId = body?.page;
    if (pageId !== undefined && (typeof pageId !== "string" || !SNAPSHOT_PAGE.test(pageId))) return void res.status(400).json({ error: "invalid page" });
    // A Reset puts the targets back to their seed: what the resetting page's stills show is gone, so they go too.
    // Another presenter tab keeps its own (it shows its stills until its own Reset).
    if (pageId !== undefined) snapshots.clearPage(pageId);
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

  // Type mode runs a command, so it takes a lesson's own attacker-terminal fence only, never free text.
  const lessonCommands = new Set(catalog.flatMap((c) => c.variants).flatMap((v) => v.guide).filter((g) => g.where === "attacker-terminal").map((g) => g.text));

  app.post("/api/terminal/send", ...guarded, async (req, res) => {
    const body: unknown = req.body;
    const { stop, clear, text: rawText, type, instant, run } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    // A clear (a fresh guided presentation's clean terminal) is exactly { clear: true }.
    if (clear !== undefined) {
      if (!(clear === true && Object.keys(body as object).length === 1)) return void res.status(400).json({ error: "invalid clear request" });
      try {
        await deps.keys.clear();
        return void res.status(204).end();
      } catch (err) {
        // 409: a command is still running or a run holds the terminal (the pane stays as it is); 502: the keys service failed.
        return void res.status(err instanceof TerminalBusyError ? 409 : 502).json({ error: err instanceof Error ? err.message : "clear failed" });
      }
    }
    const isStop = stop !== undefined;
    // A run id (the page's name for one type run) goes with that type request and the stop that ends it.
    if (run !== undefined && (typeof run !== "string" || !RUN_ID.test(run) || (!isStop && type !== true))) return void res.status(400).json({ error: "invalid run id" });
    const runId = run as string | undefined;
    if (isStop && !(stop === true && Object.keys(body as object).every((k) => k === "stop" || k === "run"))) return void res.status(400).json({ error: "invalid stop request" });
    let text = "";
    if (!isStop) {
      try {
        text = validateTerminalText(rawText);
      } catch (err) {
        return void res.status(400).json({ error: err instanceof Error ? err.message : "invalid text" });
      }
      if ((type !== undefined && typeof type !== "boolean") || (instant !== undefined && typeof instant !== "boolean")) return void res.status(400).json({ error: "invalid type request" });
      if (type === true && !lessonCommands.has(text)) return void res.status(400).json({ error: "only a lesson's own command can be typed and run" });
    }
    try {
      if (isStop) await deps.keys.stop(runId);
      else if (type === true) {
        // Answered once the command has ended; 200 { running } when it still ran after keys.py's wait.
        const { running } = await deps.keys.type(text, { instant: instant === true, run: runId });
        if (running) return void res.status(200).json({ running: true });
      } else await deps.keys.send(text);
      res.status(204).end();
    } catch (err) {
      // 400: the text can't be typed; 409: the terminal is busy typing or the typing was stopped; 502: the keys service failed.
      const status = err instanceof TerminalTextError ? 400 : err instanceof TerminalBusyError ? 409 : 502;
      res.status(status).json({ error: err instanceof Error ? err.message : "send failed" });
    }
  });

  app.post("/api/victim/run", ...guarded, async (req, res) => {
    const run = victimRunFor(req.body, catalog, new URL(config.origins.collector).host);
    if (typeof run === "string") return void res.status(400).json({ error: run });
    try {
      res.json(await deps.runVictim(run));
    } catch (err) {
      // The victim runs attacker-written pages: its error text is never passed on, only the
      // presenter's own VictimError texts (busy, browser failed, unreachable, …).
      const busy = (err as { status?: unknown } | null)?.status === 409;
      res.status(busy ? 409 : 502).json({ error: busy ? "the victim is busy" : err instanceof VictimError ? err.message : UNREACHABLE });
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
