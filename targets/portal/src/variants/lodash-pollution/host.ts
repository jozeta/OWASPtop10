// The lodash-pollution lesson's supervisor and proxy (A06, R9), in the portal process. It starts one child per mode
// (child.ts, its own lodash) on 127.0.0.1, under Node's permission model (read access to /app and the mode's
// /opt/lodash folder only; no child processes, no workers, no writes) and with a narrowed environment, and proxies
// `/v/lodash-pollution/<mode>/` to it. A child that exits, or misses three health pings, is started again, a second
// later and at most five times a minute; meanwhile its mode answers 503 "The settings service is restarting.". Lab
// plumbing, the same in every mode: the lesson's flaw is the lodash version, never this file.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import http from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { fileURLToPath } from "node:url";
import express from "express";
import type { Request, RequestHandler, Response, Router } from "express";
import { MODES } from "../../../../../packages/trace/src/types.ts";
import type { Mode } from "../../../../../packages/trace/src/types.ts";
import { fromLoopback } from "../../ssrf/index.ts";
import { html, portal } from "../../views.ts";
import { LODASH_BASE_PORT, LODASH_ROOT, VARIANT } from "./constants.ts";

/** The largest request body the proxy passes to a child (the portal's own form limit). */
export const BODY_LIMIT = 16 * 1024;
export const UNAVAILABLE = "The settings service is restarting.";
/** The portal paths the children serve: their bodies go through to them unread (server.ts skips its form parser). */
export const LODASH_PREFIX = /^\/v\/lodash-pollution(?:\/|$)/i;

const CHILD = fileURLToPath(new URL("./child.ts", import.meta.url));
/** The image's /app (the repository root there): the children may read it, and nothing else but their lodash. */
const APP_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url)).replace(/\/$/, "");
/** What a child may see of the portal's environment (R9): the database, the trace, the origins, the mail service. */
export const CHILD_ENV = ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD", "TRACE_ENDPOINT", "PRESENTER_ORIGIN", "PORTAL_ORIGIN", "MAIL_URL"] as const;

/** The child's environment: CHILD_ENV's values, production, and its mode. */
export function childEnv(env: NodeJS.ProcessEnv, mode: Mode): Record<string, string> {
  const out: Record<string, string> = { NODE_ENV: "production", LODASH_MODE: mode };
  for (const name of CHILD_ENV) {
    const v = env[name];
    if (v !== undefined) out[name] = v;
  }
  return out;
}

/** The child's command line after `node`: the permission model, its two read paths, the script, its mode and port. */
export function childArgs(mode: Mode, port: number, appRoot = APP_ROOT): string[] {
  return ["--permission", `--allow-fs-read=${appRoot}`, `--allow-fs-read=${LODASH_ROOT}/${mode}`, CHILD, mode, String(port)];
}

/** How a crashed child is started again: a second after it ended, and at most `perWindow` times in `windowMs`. */
export const RESTART = { minDelayMs: 1000, perWindow: 5, windowMs: 60_000 } as const;

/** The restart times still inside the window: older ones no longer count, and are dropped so the list stays short. */
export const recentRestarts = (history: readonly number[], now: number, windowMs: number = RESTART.windowMs): number[] => history.filter((t) => now - t < windowMs);

/** How long to wait before the next restart, given the times (ms, oldest first) of the restarts so far. */
export function restartDelay(history: readonly number[], now: number, r: { minDelayMs: number; perWindow: number; windowMs: number } = RESTART): number {
  const recent = history.filter((t) => now - t < r.windowMs);
  if (recent.length < r.perWindow) return r.minDelayMs;
  // The restart whose expiry frees a slot in the window.
  const freeing = recent[recent.length - r.perWindow]!;
  return Math.max(r.minDelayMs, freeing + r.windowMs - now);
}

// Hop-by-hop headers (RFC 9110 7.6.1) are the connection's, never passed on.
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);
const forwarded = (headers: IncomingHttpHeaders): Record<string, string | string[]> => {
  const named = new Set(String(headers["connection"] ?? "").split(",").map((h) => h.trim().toLowerCase()));
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(headers)) if (v !== undefined && !HOP.has(k) && !named.has(k)) out[k] = v;
  return out;
};

const tooLarge = (res: Response) => {
  res.status(413).type("text").setHeader("cache-control", "no-store").setHeader("connection", "close").send("Payload Too Large");
};

/**
 * A handler that passes the request (method, path, headers, body) to the child on 127.0.0.1:`port` and its answer
 * back as it is: a redirect is passed on, never followed. A body over `limit` bytes is refused with 413; while the
 * child is down (`target().up` false, or it does not answer) `unavailable` answers.
 */
export function proxyTo(target: () => { port: number; up: boolean }, unavailable: (req: Request, res: Response) => void, limit = BODY_LIMIT): RequestHandler {
  return (req, res) => {
    const t = target();
    if (!t.up) return unavailable(req, res);
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) return tooLarge(res);
    let failed = false;
    const upstream = http.request({ host: "127.0.0.1", port: t.port, method: req.method, path: req.originalUrl, headers: forwarded(req.headers), timeout: 10_000 });
    const fail = (status: 413 | 503) => {
      if (failed) return;
      failed = true;
      upstream.destroy();
      if (res.headersSent) res.destroy();
      else if (status === 413) tooLarge(res);
      else unavailable(req, res);
    };
    upstream.on("response", (answer) => {
      if (failed) return void answer.resume();
      res.status(answer.statusCode ?? 502);
      for (const [k, v] of Object.entries(forwarded(answer.headers))) res.setHeader(k, v);
      answer.on("error", () => res.destroy());
      answer.pipe(res);
    });
    upstream.on("error", () => fail(503));
    upstream.on("timeout", () => fail(503));
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) return fail(413);
      upstream.write(chunk);
    });
    req.on("end", () => {
      if (!failed) upstream.end();
    });
    req.on("error", () => fail(503));
    // A client that goes away ends the child's request too.
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
  };
}

/** The page a mode answers while its child is down. */
const unavailableFor =
  (mode: Mode) =>
  (_req: Request, res: Response): void => {
    res.status(503).type("html").setHeader("cache-control", "no-store").setHeader("retry-after", "2");
    res.send(portal("Account settings", { base: `/v/${VARIANT}/${mode}` }, html`<h1>Account settings</h1>
<p class="alert" role="alert">${UNAVAILABLE}</p>
<p class="muted">Try again in a moment.</p>`));
  };

export interface LodashHosts {
  router(mode: Mode): RequestHandler;
  /** Kills and starts every child again (outside the restart budget), resolving once all of them answer their health ping. */
  respawnAll(): Promise<void>;
}

interface Slot {
  mode: Mode;
  port: number;
  proc?: ChildProcess;
  up: boolean;
  /** It answered a health ping since it was started. */
  answered: boolean;
  startedAt: number;
  misses: number;
  restarts: number[];
  pending?: NodeJS.Timeout;
  /** respawnAll is restarting it: its exit schedules nothing. */
  planned: boolean;
}

const UP_PING_MS = 2000;
const START_PING_MS = 250;
/** A child that never answered gets this long (a slow database) before its missed pings count. */
const START_GRACE_MS = 30_000;
const MISSES = 3;

function ping(s: Slot): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: s.port, path: `/v/${VARIANT}/${s.mode}/healthz`, timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

/**
 * SIGKILLs a child and resolves once it has ended: its 'exit', or its 'error' (a spawn that failed emits only that), or at
 * once when it never got a pid. A child that reports nothing within `deadlineMs` is sent SIGKILL again and given up on,
 * so a respawn never waits on it for good.
 */
export function killAndWait(proc: ChildProcess, deadlineMs = 5000): Promise<void> {
  if (proc.pid === undefined || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  const gone = new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      console.error(`lodash-pollution: a settings child (pid ${proc.pid}) did not end within ${deadlineMs} ms of SIGKILL; going on`);
      proc.kill("SIGKILL");
      done();
    }, deadlineMs);
    const done = () => {
      clearTimeout(timer);
      proc.off("exit", done);
      proc.off("error", done);
      resolve();
    };
    proc.once("exit", done);
    proc.once("error", done);
  });
  proc.kill("SIGKILL");
  return gone;
}

export function startLodashHosts(modes: readonly Mode[], opts: { basePort: number }): LodashHosts {
  const slots = new Map<Mode, Slot>(modes.map((mode, i) => [mode, { mode, port: opts.basePort + i, up: false, answered: false, startedAt: 0, misses: 0, restarts: [], planned: false }]));

  const start = (s: Slot) => {
    const proc = spawn(process.execPath, childArgs(s.mode, s.port), { env: childEnv(process.env, s.mode), stdio: ["ignore", "inherit", "inherit"] });
    Object.assign(s, { proc, up: false, answered: false, startedAt: Date.now(), misses: 0 });
    let ended = false;
    const onEnd = (why: string) => {
      if (ended) return;
      ended = true;
      if (s.proc !== proc) return;
      s.proc = undefined;
      s.up = false;
      if (s.planned) return;
      s.restarts = recentRestarts(s.restarts, Date.now());
      const delay = restartDelay(s.restarts, Date.now());
      console.error(`lodash-pollution ${s.mode}: the settings child ended (${why}); starting it again in ${delay} ms`);
      s.pending = setTimeout(() => {
        s.pending = undefined;
        s.restarts.push(Date.now());
        start(s);
      }, delay);
    };
    proc.once("exit", (code, signal) => onEnd(signal ?? String(code)));
    proc.once("error", (err) => onEnd(err.message));
  };

  const watch = async (s: Slot) => {
    const proc = s.proc;
    if (proc) {
      const ok = await ping(s);
      if (s.proc === proc) {
        if (ok) Object.assign(s, { up: true, answered: true, misses: 0 });
        else if (s.answered || Date.now() - s.startedAt > START_GRACE_MS) {
          s.misses += 1;
          if (s.misses >= MISSES) {
            console.error(`lodash-pollution ${s.mode}: ${MISSES} health pings missed; killing the child`);
            s.up = false;
            proc.kill("SIGKILL");
          }
        }
      }
    }
    setTimeout(() => void watch(s), s.up ? UP_PING_MS : START_PING_MS).unref();
  };

  for (const s of slots.values()) {
    start(s);
    void watch(s);
  }

  let queue: Promise<void> = Promise.resolve();
  const respawnAll = async () => {
    for (const s of slots.values()) {
      s.planned = true;
      clearTimeout(s.pending);
      s.pending = undefined;
      const proc = s.proc;
      if (proc) {
        await killAndWait(proc);
      }
      s.proc = undefined;
      s.up = false;
    }
    for (const s of slots.values()) {
      s.planned = false;
      start(s);
    }
    const deadline = Date.now() + 30_000;
    while (![...slots.values()].every((s) => s.up)) {
      if (Date.now() > deadline) throw new Error("the settings children did not come back within 30 s");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  return {
    router(mode) {
      const s = slots.get(mode);
      if (!s) throw new Error(`no lodash child for ${mode}`);
      return proxyTo(() => s, unavailableFor(mode));
    },
    respawnAll() {
      const run = queue.then(respawnAll);
      queue = run.catch(() => {});
      return run;
    },
  };
}

// One set of children per portal process, started when the first mode is mounted (never by importing this file).
let hosts: LodashHosts | undefined;
export const lodashHosts = (): LodashHosts => (hosts ??= startLodashHosts(MODES, { basePort: LODASH_BASE_PORT }));

const mountedMode =
  (mode: Mode) =>
  (): Router => {
    const router = express.Router();
    router.use(lodashHosts().router(mode));
    return router;
  };
export const LODASH_VARIANTS = { [VARIANT]: { vulnerable: mountedMode("vulnerable"), naive: mountedMode("naive"), fixed: mountedMode("fixed") } };

/** `POST /__test/a06/lodash/respawn`: the tests' reset (R10). The container's own loopback only, like the A10 hook. */
export const lodashRespawnHook: RequestHandler = (req, res, next) => {
  if (!fromLoopback(req)) return next();
  lodashHosts()
    .respawnAll()
    .then(
      () => res.type("text").send("ok"),
      (err: unknown) => res.status(500).type("text").send(err instanceof Error ? err.message : "failed"),
    );
};

/**
 * `GET /__test/a06/lodash/prototype`: whether the portal process's own Object.prototype has picked up an enumerable
 * property (`clean`, or `polluted: <keys>`), the tests' proof that a child's pollution stayed in the child. Loopback only.
 */
export const lodashPrototypeHook: RequestHandler = (req, res, next) => {
  if (!fromLoopback(req)) return next();
  const keys: string[] = [];
  const probe: Record<string, unknown> = {};
  // Inherited keys included: they are the point.
  for (const k in probe) keys.push(k);
  res.type("text").send(keys.length ? `polluted: ${keys.join(",")}` : "clean");
};
