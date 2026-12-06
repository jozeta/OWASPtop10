// Fjordpay's CDN (A08 script-without-sri, R4, R10), at Host cdn.fjordpay.example on the vendor stand-in. Fjordpay
// publishes its checkout script and card form under `/<mode>/fjordpay/v2/`, one copy per lesson mode so the three
// modes never share a swapped file. Ordinary code: GET serves a file, PUT replaces it with Fjordpay's deploy key
// (the vendor was breached, so the attacker holds that key; the lesson does not show how). The lab's bounds: these
// six paths and no others, 64 KiB per file, a PUT only from the uploaders' addresses (the attacker box's, so no code
// that runs elsewhere on `nordvik` can swap a file), state in memory, seeded at start and by the loopback-only reset.
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";

export const CDN_HOST = "cdn.fjordpay.example";
export const FILES = ["checkout.js", "card-form.js"] as const;
export const MODES = ["vulnerable", "naive", "fixed"] as const;
/** The six paths the CDN has: `/<mode>/fjordpay/v2/<file>`. */
export const PATHS: readonly string[] = MODES.flatMap((m) => FILES.map((f) => `/${m}/fjordpay/v2/${f}`));
export const MAX_FILE = 64 * 1024;
/** Fjordpay's deploy key for its CDN (a fake lab value). */
export const DEPLOY_KEY = "DEMO-FJORDPAY-CDN-KEY-NOT-REAL"; // secret-scan:allow
const TYPE = "application/javascript; charset=utf-8";

export interface Cdn {
  router: Router;
  /** Puts Fjordpay 2.4.1's two files back on all six paths. */
  reset(): void;
}

const json = (res: Response, status: number, body: Record<string, unknown>) => res.status(status).type("application/json").send(`${JSON.stringify(body)}\n`);

/** Whether the Authorization header is exactly `Bearer <the deploy key>` (compared in constant time). */
export function hasDeployKey(header: string | undefined): boolean {
  const want = Buffer.from(`Bearer ${DEPLOY_KEY}`);
  const got = Buffer.from(header ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * The CDN, seeded from the folder `seedDir` (a `file:` URL ending in `/`) that holds Fjordpay 2.4.1's two files. With
 * `uploaders`, a PUT from any other address is refused (403) before its key is looked at.
 */
export function createCdn(seedDir: URL, o: { uploaders?: ReadonlySet<string> } = {}): Cdn {
  const seed = new Map<string, Buffer>(FILES.map((f) => [f, readFileSync(new URL(f, seedDir))]));
  const files = new Map<string, Buffer>();
  const reset = () => {
    files.clear();
    for (const p of PATHS) files.set(p, seed.get(p.slice(p.lastIndexOf("/") + 1))!);
  };
  reset();

  const router = express.Router({ caseSensitive: true, strict: true });
  const paths = [...PATHS];
  router.get(paths, (req, res) => {
    res.type(TYPE).send(files.get(req.path));
  });
  // A PUT is authorised before its body is read; a body over 64 KiB is a 413, an empty one a 400.
  const authorised = (req: Request, res: Response, next: NextFunction) => {
    if (o.uploaders && !o.uploaders.has((req.socket.remoteAddress ?? "").replace(/^::ffff:/, ""))) {
      json(res, 403, { error: "uploads are accepted from Fjordpay's deploy host only" });
      return;
    }
    if (!hasDeployKey(req.headers.authorization)) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="fjordpay-cdn"');
      json(res, 401, { error: "a valid deploy key is required" });
      return;
    }
    next();
  };
  router.put(paths, authorised, express.raw({ type: () => true, limit: MAX_FILE }), (req, res) => {
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length === 0) return void json(res, 400, { error: "empty file" });
    files.set(req.path, Buffer.from(body));
    json(res, 201, { uploaded: req.path, bytes: body.length });
  });
  // Any other method on the six paths.
  router.all(paths, (_req, res) => {
    res.setHeader("Allow", "GET, HEAD, PUT");
    json(res, 405, { error: "method not allowed" });
  });
  // A body past the limit (express.raw's 413) or one that could not be read.
  router.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    if (err.status === 413) json(res, 413, { error: `a file is at most ${MAX_FILE / 1024} KiB` });
    else json(res, 400, { error: "bad request" });
  });
  return { router, reset };
}
