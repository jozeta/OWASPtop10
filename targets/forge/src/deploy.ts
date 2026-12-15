// Deploys (rulings S-4, P-F5; lab plumbing, the same in every mode): production's release is a deployed commit's own
// `site/` folder, its HTML and CSS files only, at most 64 KiB in all, read from the repository with git. A release is
// published by a successful pipeline its mode's `deploysOn` approves (pipelines.ts), or by the release job's deploy
// API on the nordvik face: `POST /api/<lesson>/<mode>/deploy` with `Authorization: Bearer <token>` and
// `{"ref": "<branch or tag>"}`, where the mode's `mayDeploy` decides which token may deploy which ref (a refusal is a
// 401). At most RELEASE_FILES files. The intranet's
// Service status page shows the release (it sanitises it again; a release never runs script there).
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Forge } from "./forge.ts";
import type { Mode } from "./variants/mode.ts";
import { RELEASE_MAX } from "./releases.ts";
import type { Release } from "./releases.ts";

export const SITE_DIR = "site";
const SITE_FILE = /^[A-Za-z0-9._-]{1,80}(\/[A-Za-z0-9._-]{1,80}){0,3}\.(html|css)$/;
const DEPLOY_BODY_MAX = 1024;
/** A release holds at most this many HTML and CSS files. */
export const RELEASE_FILES = 64;
const REF = /^[A-Za-z0-9._/-]{1,100}$/;
const BEARER = /^Bearer ([\x21-\x7e]{1,256})$/;

export type Published = { ok: true; release: Release } | { ok: false; reason: string };

/** Makes the commit's site/ (HTML and CSS files only) the mode's release; nothing changes when it can't. */
export async function publishRelease(forge: Forge, lesson: string, mode: string, sha: string, ref: string, actor: string): Promise<Published> {
  const repo = forge.repo(lesson, mode);
  const files: Record<string, string> = {};
  let size = 0;
  const kept = (await repo.filesUnder(sha, SITE_DIR)).filter(([path]) => SITE_FILE.test(path) && !path.split("/").some((p) => p.startsWith(".")));
  // Each file is one git process, under the repository's lock: counted before any is read.
  if (kept.length > RELEASE_FILES) return { ok: false, reason: `a release is at most ${RELEASE_FILES} files.` };
  for (const [path, blob] of kept) {
    const bytes = await repo.blob(blob, RELEASE_MAX);
    size += Buffer.byteLength(path) + (bytes?.length ?? RELEASE_MAX + 1);
    if (bytes === null || size > RELEASE_MAX) return { ok: false, reason: `a release is at most ${RELEASE_MAX / 1024} KiB.` };
    files[path] = bytes.toString("utf8");
  }
  if (!Object.hasOwn(files, "index.html")) return { ok: false, reason: `the commit has no ${SITE_DIR}/index.html.` };
  try {
    return { ok: true, release: forge.releases.set(`${lesson}/${mode}`, { sha, ref, actor, files }) };
  } catch {
    return { ok: false, reason: `a release is at most ${RELEASE_MAX / 1024} KiB.` };
  }
}

function text(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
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

/** The body as text, or null when it is (or says it is) over `max` bytes. */
function readSmallBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"] ?? 0) > max) return resolve(null);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        req.removeAllListeners("data");
        req.pause();
        resolve(null);
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** The release job's deploy call: the mode decides whether the token may deploy the ref; then the ref's commit is deployed. */
export async function handleDeploy(forge: Forge, req: IncomingMessage, res: ServerResponse, lesson: string, mode: Mode): Promise<void> {
  if (req.method !== "POST") return text(res, 405, "Method not allowed\n", { allow: "POST" });
  if ((req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "application/json") return text(res, 415, 'Send {"ref": "<branch or tag>"} as application/json.\n');
  const token = BEARER.exec(req.headers.authorization ?? "")?.[1];
  if (token === undefined) return text(res, 401, "Send the release job's token: Authorization: Bearer <token>.\n", { "www-authenticate": 'Bearer realm="Nordvik deploy"' });
  const body = await readSmallBody(req, DEPLOY_BODY_MAX);
  if (body === null) return text(res, 413, `A deploy request is at most ${DEPLOY_BODY_MAX} bytes.\n`, { connection: "close" });
  let ref: unknown;
  try {
    const v: unknown = JSON.parse(body);
    if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(v).join(",") !== "ref") throw new Error("shape");
    ref = (v as { ref: unknown }).ref;
  } catch {
    ref = undefined;
  }
  if (typeof ref !== "string" || !REF.test(ref) || ref.split("/").includes("..")) return text(res, 400, 'Send {"ref": "<branch or tag>"}.\n');
  const key = `${lesson}/${mode}`;
  const policy = forge.policy(lesson, mode);
  // A token the mode doesn't take is a 401, like a missing one (T3-R1); the mode compares in constant time (sameSecret).
  const refused = (reason: string) => text(res, 401, `${reason}\n`, { "www-authenticate": 'Bearer realm="Nordvik deploy", error="invalid_token"' });
  await forge.locks.run(key, async () => {
    // The token first, for every name the ref could be, before the refs are read: a caller without a token the mode
    // takes learns nothing of which branches and tags exist (code review nit 1).
    const names = ref.startsWith("refs/heads/") || ref.startsWith("refs/tags/") ? [ref] : [`refs/heads/${ref}`, `refs/tags/${ref}`];
    const ctx = forge.context(lesson, mode, null);
    const answers = [];
    for (const name of names) answers.push(await policy.mayDeploy(token, name, ctx));
    const firstRefusal = answers.find((a) => !a.allow);
    if (!answers.some((a) => a.allow)) return refused(firstRefusal && !firstRefusal.allow ? firstRefusal.reason : "This token can't deploy.");
    const refs = await forge.repo(lesson, mode).refs();
    const full = names.find((r) => Object.hasOwn(refs, r));
    const named = full === undefined ? undefined : refs[full];
    const sha = named === undefined ? null : await forge.repo(lesson, mode).commitOf(named);
    if (full === undefined || sha === null) return text(res, 404, `There is no branch or tag ${ref}.\n`);
    const answer = answers[names.indexOf(full)]!;
    if (!answer.allow) return refused(answer.reason);
    const published = await publishRelease(forge, lesson, mode, sha, full, "deploy API");
    if (!published.ok) return text(res, 422, `The deploy failed: ${published.reason}\n`);
    return text(res, 200, `Deployed ${full} (${sha.slice(0, 7)}) to production.\n`);
  });
}
