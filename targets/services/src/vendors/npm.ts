// The public npm registry (A08 dependency-confusion, R10), at Host registry.npmjs.example on the vendor stand-in: where
// anyone with an account publishes a package under any free name. Nordvik's internal registry (Verdaccio) proxies it
// as its `npmjs` uplink. Ordinary registry behaviour, the part npm itself uses:
//  - GET /<name>: the packument (every version's manifest and dist), or 404 {"error":"Not found"};
//  - GET /<name>/-/<name>-<version>.tgz: a tarball;
//  - PUT /<name>: `npm publish`'s document, with the attacker's account token. A version is published once.
// Nordvik owns the `@nordvik` scope here, so nobody else publishes under it (403). The lab's bounds: unscoped names of
// `[a-z0-9-]`, at most 40 characters; x.y.z versions only; at most 10 packages, 10 versions each and a 256 KiB tarball;
// state in memory, emptied by the loopback-only reset. The stand-in computes dist (sha512 integrity, sha1 shasum and
// the tarball URL) from the bytes itself and keeps only a manifest's ordinary fields.
// One registry for every lesson mode (R15): it is the public one.
import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";

export const NPM_HOST = "registry.npmjs.example";
const ORIGIN = `http://${NPM_HOST}`;
/** The attacker's account token on the public registry (a fake lab value; attacker/npm/npmrc holds the same). */
export const NPM_TOKEN = "DEMO-NPM-TOKEN-NOT-REAL"; // secret-scan:allow
export const NAME = /^[a-z0-9-]{1,40}$/;
export const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const MAX_PACKAGES = 10;
export const MAX_VERSIONS = 10;
export const MAX_TARBALL = 256 * 1024;
/** A publish document: the tarball in base64 plus its manifest, with room to spare. */
export const MAX_BODY = 512 * 1024;
const SCOPED = /^\/@([a-z0-9-]{1,40})(?:\/|%2f)([a-z0-9-]{1,40})$/i;
/** The manifest fields a published version keeps. */
const KEPT = ["name", "version", "description", "main", "license", "scripts", "dependencies", "_nodeVersion", "_npmVersion"] as const;

interface Packument {
  _id: string;
  name: string;
  "dist-tags": { latest: string };
  versions: Record<string, Record<string, unknown>>;
  time: Record<string, string>;
}

export interface Npm {
  router: Router;
  /** Forgets every published package. */
  reset(): void;
}

const json = (res: Response, status: number, body: unknown) => res.status(status).type("application/json").send(`${JSON.stringify(body)}\n`);
const notFound = (res: Response) => json(res, 404, { error: "Not found" });

/** Whether the Authorization header is exactly `Bearer <the attacker's token>` (compared in constant time). */
export function hasToken(header: string | undefined): boolean {
  const want = Buffer.from(`Bearer ${NPM_TOKEN}`);
  const got = Buffer.from(header ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** x.y.z compared as numbers. */
function compare(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A manifest's string-to-string map (scripts, dependencies), or undefined when it is not one. */
function stringMap(v: unknown): Record<string, string> | undefined {
  if (!isRecord(v)) return undefined;
  const entries = Object.entries(v);
  if (entries.length > 50 || entries.some(([k, s]) => typeof s !== "string" || k.length > 214 || s.length > 1024)) return undefined;
  return Object.fromEntries(entries) as Record<string, string>;
}

/** What `npm publish` sent, checked: the one version, its manifest and its tarball, or the refusal's text. */
function readPublish(name: string, body: unknown): { version: string; manifest: Record<string, unknown>; tarball: Buffer } | string {
  if (!isRecord(body) || body["name"] !== name || !isRecord(body["versions"]) || !isRecord(body["_attachments"])) return "not a publish document";
  const versions = Object.keys(body["versions"]);
  const attachments = Object.keys(body["_attachments"]);
  if (versions.length !== 1 || attachments.length !== 1) return "publish exactly one version";
  const version = versions[0]!;
  if (!VERSION.test(version)) return `invalid version: ${version.slice(0, 40)}`;
  const sent = body["versions"][version];
  if (!isRecord(sent) || sent["name"] !== name || sent["version"] !== version) return "the manifest does not match the package";
  const attachment = body["_attachments"][attachments[0]!];
  if (attachments[0] !== `${name}-${version}.tgz` || !isRecord(attachment) || typeof attachment["data"] !== "string") return "the tarball is missing";
  const tarball = Buffer.from(attachment["data"], "base64");
  if (tarball.length === 0 || tarball.length > MAX_TARBALL) return `a tarball is at most ${MAX_TARBALL / 1024} KiB`;
  const manifest: Record<string, unknown> = {};
  for (const key of KEPT) {
    const v = sent[key];
    if (key === "scripts" || key === "dependencies") {
      const map = stringMap(v);
      if (map !== undefined) manifest[key] = map;
    } else if (typeof v === "string" && v.length <= 1024) manifest[key] = v;
  }
  return { version, manifest, tarball };
}

/** The public registry stand-in: an empty registry, as the lab starts. */
export function createNpm(): Npm {
  const packages = new Map<string, Packument>();
  const tarballs = new Map<string, Buffer>();
  const reset = () => {
    packages.clear();
    tarballs.clear();
  };

  const router = express.Router({ caseSensitive: true, strict: true });

  // A scoped name: no scoped package is public here, and Nordvik owns @nordvik (npm sends the name as @scope%2fname).
  router.use((req, res, next) => {
    const scoped = SCOPED.exec(req.path);
    if (!scoped) return next();
    const full = `@${scoped[1]!.toLowerCase()}/${scoped[2]!.toLowerCase()}`;
    if (req.method === "GET" || req.method === "HEAD") return notFound(res);
    if (req.method !== "PUT") return json(res, 405, { error: "Method not allowed" });
    if (!hasToken(req.headers.authorization)) return json(res, 401, { error: "You must be logged in to publish packages." });
    json(res, 403, { error: `You do not have permission to publish "${full}". Are you logged in as the correct user?` });
  });

  router.get("/:file", (req, res, next) => {
    const name = String(req.params["file"]);
    if (!NAME.test(name)) return next();
    const doc = packages.get(name);
    if (!doc) return notFound(res);
    json(res, 200, doc);
  });

  router.get("/:name/-/:file", (req, res) => {
    const tarball = tarballs.get(`${String(req.params["name"])}/${String(req.params["file"])}`);
    if (!tarball) return notFound(res);
    res.status(200).type("application/octet-stream").send(tarball);
  });

  // A publish is authorised before its body is read.
  const authorised = (req: Request, res: Response, next: NextFunction) => {
    if (!hasToken(req.headers.authorization)) return void json(res, 401, { error: "You must be logged in to publish packages." });
    next();
  };
  router.put("/:name", authorised, express.json({ limit: MAX_BODY, type: () => true }), (req, res) => {
    const name = String(req.params["name"]);
    if (!NAME.test(name)) return void json(res, 400, { error: `Invalid package name: ${name.slice(0, 60)}` });
    const sent = readPublish(name, req.body as unknown);
    if (typeof sent === "string") return void json(res, 400, { error: sent });
    const { version, manifest, tarball } = sent;
    const existing = packages.get(name);
    if (existing?.versions[version]) return void json(res, 403, { error: `You cannot publish over the previously published versions: ${version}.` });
    if (!existing && packages.size >= MAX_PACKAGES) return void json(res, 403, { error: `This registry holds at most ${MAX_PACKAGES} packages.` });
    if (existing && Object.keys(existing.versions).length >= MAX_VERSIONS) return void json(res, 403, { error: `A package has at most ${MAX_VERSIONS} versions here.` });
    const file = `${name}-${version}.tgz`;
    const now = new Date().toISOString();
    const doc: Packument = existing ?? { _id: name, name, "dist-tags": { latest: version }, versions: {}, time: { created: now, modified: now } };
    doc.versions[version] = {
      ...manifest,
      _id: `${name}@${version}`,
      dist: {
        integrity: `sha512-${createHash("sha512").update(tarball).digest("base64")}`,
        shasum: createHash("sha1").update(tarball).digest("hex"),
        tarball: `${ORIGIN}/${name}/-/${file}`,
      },
    };
    doc.time[version] = now;
    doc.time["modified"] = now;
    doc["dist-tags"].latest = Object.keys(doc.versions).sort(compare).at(-1)!;
    tarballs.set(`${name}/${file}`, tarball);
    packages.set(name, doc);
    json(res, 201, { ok: true, id: name });
  });

  router.all(["/:name", "/:name/-/:file"], (_req, res) => {
    json(res, 405, { error: "Method not allowed" });
  });

  // A body past the limit (express.json's 413) or one that is not JSON.
  router.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    if (err.status === 413) json(res, 413, { error: `A publish is at most ${MAX_BODY / 1024} KiB` });
    else json(res, 400, { error: "Bad request" });
  });
  return { router, reset };
}
