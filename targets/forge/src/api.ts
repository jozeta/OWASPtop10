// Nordvik Git's three faces (ruling P-F9), each its own router on its own listener:
//  - nordvik (10.68.0.23:3000, anyone on nordvik, the attacker box included): git smart HTTP only,
//    `/<lesson>/<mode>.git/{info/refs?service=…,git-upload-pack,git-receive-pack}`, the release job's deploy API
//    `POST /api/<lesson>/<mode>/deploy` (S-4, deploy.ts), and /healthz.
//  - build (10.70.0.23:3000): `GET /archive/<lesson>/<mode>/<sha>.tar` for the builder only (the archive clients), and
//    only with the single-use ticket of the run request building that commit (forge.tickets), the
//    read-only JSON API `GET /api/<lesson>/<mode>/{refs,pulls,pipelines,pipelines/<id>,audit,release}` for the intranet
//    only (the API clients), and /healthz for anyone on build (the intranet's forge-health.php).
//  - loopback (127.0.0.1:3000, inside the container): /healthz, `POST /__reset` and `GET /__test/deploy-token/<lesson>/<mode>`
//    (the stack tests').
// Everything else is a 404 on every face.
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { Forge } from "./forge.ts";
import { handleDeploy } from "./deploy.ts";
import { deployToken } from "./secrets.ts";

function answer(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
    ...headers,
  });
  res.end(body);
}

function json(res: ServerResponse, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  });
  res.end(body);
}

const sourceOf = (req: IncomingMessage): string => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

function split(url: string | undefined): [path: string, query: string] {
  const u = url ?? "";
  const q = u.indexOf("?");
  return q === -1 ? [u, ""] : [u.slice(0, q), u.slice(q + 1)];
}

/** Runs an async handler, answering 500 when it throws before it answered. */
function guarded(res: ServerResponse, work: Promise<void>): void {
  work.catch((err: unknown) => {
    console.error("forge:", err);
    if (!res.headersSent) answer(res, 500, "Something went wrong.\n");
    else res.destroy();
  });
}

const health = (req: IncomingMessage, res: ServerResponse) => (req.method === "GET" ? answer(res, 200, "ok\n") : answer(res, 405, "Method not allowed\n", { allow: "GET" }));

const GIT_PATH = /^\/([a-z0-9-]{1,40})\/([a-z]{1,12})\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/;
const DEPLOY_PATH = /^\/api\/([a-z0-9-]{1,40})\/([a-z]{1,12})\/deploy$/;

export function createNordvikFace(forge: Forge): RequestListener {
  return (req, res) => {
    const [path, query] = split(req.url);
    if (path === "/healthz") return health(req, res);
    const m = GIT_PATH.exec(path);
    const mode = m?.[2] ?? "";
    if (m && forge.has(m[1]!, mode)) return guarded(res, forge.handleGit(req, res, m[1]!, mode, m[3]!, query));
    const d = DEPLOY_PATH.exec(path);
    const deployMode = d?.[2] ?? "";
    if (d && forge.has(d[1]!, deployMode)) return guarded(res, handleDeploy(forge, req, res, d[1]!, deployMode));
    answer(res, 404, "Not found\n");
  };
}

export interface BuildFaceOptions {
  /** May read the JSON API: the intranet's build address. */
  apiClients: ReadonlySet<string>;
  /** May fetch archives: the builder's build address. */
  archiveClients: ReadonlySet<string>;
}

const ARCHIVE_PATH = /^\/archive\/([a-z0-9-]{1,40})\/([a-z]{1,12})\/([0-9a-f]{40})\.tar$/;
const API_PATH = /^\/api\/([a-z0-9-]{1,40})\/([a-z]{1,12})\/(refs|pulls|pipelines|pipelines\/(\d{1,6})|audit|release)$/;

export function createBuildFace(forge: Forge, o: BuildFaceOptions): RequestListener {
  async function archive(res: ServerResponse, lesson: string, mode: string, sha: string): Promise<void> {
    const a = await forge.repo(lesson, mode).archive(sha);
    if (a.kind === "missing") return answer(res, 404, "No such commit.\n");
    if (a.kind === "symlink") return answer(res, 422, "The commit holds a symlink or a submodule: Nordvik Git doesn't archive those.\n");
    if (a.kind === "too-large") return answer(res, 413, "The commit's archive is over 512 KiB.\n");
    res.writeHead(200, { "content-type": "application/x-tar", "content-length": String(a.tar.length), "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(a.tar);
  }

  async function api(res: ServerResponse, lesson: string, mode: string, what: string, id: string | undefined): Promise<void> {
    const key = `${lesson}/${mode}`;
    if (what === "refs") return json(res, { refs: await forge.repo(lesson, mode).refList(), lastMain: forge.lastMain(lesson, mode) });
    if (what === "pulls") return json(res, { pulls: forge.pulls.list(key) });
    if (what === "pipelines") return json(res, { pipelines: forge.pipelines.list(key) });
    if (what === "audit") return json(res, forge.audit.all(lesson, mode));
    if (what === "release") return json(res, { release: forge.releases.get(key) });
    const run = forge.pipelines.get(key, Number(id));
    return run ? json(res, { pipeline: run }) : answer(res, 404, "No such pipeline.\n");
  }

  return (req, res) => {
    const [path, query] = split(req.url);
    if (path === "/healthz") return health(req, res);
    const a = ARCHIVE_PATH.exec(path);
    if (a && forge.has(a[1]!, a[2]!)) {
      if (!o.archiveClients.has(sourceOf(req))) return answer(res, 403, "Forbidden\n");
      if (req.method !== "GET") return answer(res, 405, "Method not allowed\n", { allow: "GET" });
      // Only with the single-use ticket of the run request that builds this commit: no other code on the build server
      // (another run, an install script) can fetch it, nor can the run fetch it twice.
      const ticket = /^run=([0-9a-f]{32})$/.exec(query)?.[1];
      if (ticket === undefined || !forge.tickets.take(ticket, `${a[1]}/${a[2]}`, a[3]!)) return answer(res, 403, "No pipeline is building this commit.\n");
      return guarded(res, archive(res, a[1]!, a[2]!, a[3]!));
    }
    const m = API_PATH.exec(path);
    if (m && forge.has(m[1]!, m[2]!)) {
      if (!o.apiClients.has(sourceOf(req))) return answer(res, 403, "Forbidden\n");
      if (req.method !== "GET") return answer(res, 405, "Method not allowed\n", { allow: "GET" });
      return guarded(res, api(res, m[1]!, m[2]!, m[4] === undefined ? m[3]! : "pipeline", m[4]));
    }
    answer(res, 404, "Not found\n");
  };
}

/** The container's own face (127.0.0.1): the healthcheck and the stack tests' reset, nothing a network reaches. */
export function createLocalFace(forge: Forge): RequestListener {
  return (req, res) => {
    const [path] = split(req.url);
    if (path === "/healthz") return health(req, res);
    if (path === "/__reset") {
      if (req.method !== "POST") return answer(res, 405, "Method not allowed\n", { allow: "POST" });
      return guarded(res, forge.reset().then(() => answer(res, 200, "ok")));
    }
    // The stack tests' way to a mode's random deploy token (T3-R1); never on a network face.
    const t = /^\/__test\/deploy-token\/([a-z0-9-]{1,40})\/([a-z]{1,12})$/.exec(path);
    if (t && forge.has(t[1]!, t[2]!) && req.method === "GET") return answer(res, 200, deployToken(t[1]!, t[2]!));
    answer(res, 404, "Not found\n");
  };
}
