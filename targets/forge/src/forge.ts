// Nordvik Git's core (lab plumbing, the same in every mode): the repositories, the git smart-HTTP handling of one
// request, and what follows a push (the audit lines, the pull requests, main's last value, then the push hooks Task 3's
// pipelines hang on). Every decision a lesson teaches is the mode's (variants/), asked here with a ForgeContext.
//  - A clone or fetch: HTTP Basic, the mode's `authenticate`, then `git http-backend`.
//  - A push (P-F3): the body (at most 256 KiB) is read whole; its ref commands come before the pack, so the plumbing's
//    bounds and the mode's `mayPush` are asked per ref before anything is applied. One refusal refuses the push: the
//    forge answers it in receive-pack's report-status itself, without running http-backend. Otherwise http-backend
//    applies it; the forge then reads which refs changed and runs the after-push work. One push at a time per
//    repository; the push is answered after that work (P-F6: the pipeline has ended by then).
import type { IncomingMessage, ServerResponse } from "node:http";
import { gunzipSync } from "node:zlib";
import { PUSH_MAX, REQUEST_MAX, parseCgiResponse, parseReceiveCommands, reportRefusal, runBackend } from "./git.ts";
import type { CgiRequest } from "./git.ts";
import { AuditStore } from "./audit.ts";
import { PipelineStore } from "./pipelines.ts";
import { PullStore } from "./pulls.ts";
import { ReleaseStore } from "./releases.ts";
import { Locks, Repo, appliedUpdates, checkCommands, copySeeds, repoName } from "./repos.ts";
import { MODES, ZERO_SHA, isMode } from "./variants/mode.ts";
import type { Actor, ForgeContext, ForgeMode, Mode, PushEvent, RefUpdate, Refuse } from "./variants/mode.ts";

export interface ForgeOptions {
  /** Where the live repositories are (tmpfs). */
  root: string;
  /** The read-only seed repositories (made at image build). */
  seedRoot: string;
  variants: Readonly<Record<string, Readonly<Record<Mode, ForgeMode>>>>;
  now?: () => Date;
}

/** What a push changed, for the after-push hooks. */
export interface Pushed {
  lesson: string;
  mode: Mode;
  actor: Actor;
  updates: RefUpdate[];
  /** One per ref the push set (deletes have none). */
  events: PushEvent[];
  /** main's last value before this push. */
  lastMainBefore: string | null;
  ctx: ForgeContext;
}

const MAIN = "refs/heads/main";
const USER = /^[A-Za-z0-9._@-]{1,64}$/;
const SERVICES = new Set(["git-upload-pack", "git-receive-pack"]);
const SAFE_HEADERS = new Set(["content-type", "cache-control", "expires", "pragma"]);

function text(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  res.end(body);
}

/** The request body, or null when it passes `max` bytes (the rest is drained, not kept). */
function readBody(req: IncomingMessage, max: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) over = true;
      if (!over) chunks.push(c);
    });
    req.on("end", () => resolve(over ? null : Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** `Authorization: Basic …` as [user, secret], or null. */
export function basicAuth(header: string | undefined): [string, string] | null {
  const m = /^Basic ([A-Za-z0-9+/=]{1,512})$/.exec(header ?? "");
  if (!m) return null;
  const decoded = Buffer.from(m[1]!, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon <= 0) return null;
  const user = decoded.slice(0, colon);
  const secret = decoded.slice(colon + 1);
  if (!USER.test(user) || secret.length === 0 || secret.length > 256) return null;
  return [user, secret];
}

const sourceOf = (req: IncomingMessage): string => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

export class Forge {
  readonly root: string;
  readonly seedRoot: string;
  readonly variants: ForgeOptions["variants"];
  readonly pulls: PullStore;
  readonly audit: AuditStore;
  readonly pipelines: PipelineStore;
  readonly releases: ReleaseStore;
  readonly locks = new Locks();
  /** After-push work, in order, awaited before the push is answered (Task 3: the pipeline). */
  readonly onPushed: ((p: Pushed) => Promise<void>)[] = [];
  readonly #lastMain = new Map<string, string | null>();

  constructor(o: ForgeOptions) {
    this.root = o.root;
    this.seedRoot = o.seedRoot;
    this.variants = o.variants;
    const now = o.now ?? (() => new Date());
    this.pulls = new PullStore(now);
    this.audit = new AuditStore(Object.keys(o.variants), now);
    this.pipelines = new PipelineStore(now);
    this.releases = new ReleaseStore(now);
  }

  /** Every lesson and mode the forge serves, as `<lesson>/<mode>`. */
  keys(): string[] {
    return Object.keys(this.variants).flatMap((l) => MODES.map((m) => `${l}/${m}`));
  }

  has(lesson: string, mode: string): mode is Mode {
    return Object.hasOwn(this.variants, lesson) && isMode(mode);
  }

  policy(lesson: string, mode: Mode): ForgeMode {
    return this.variants[lesson]![mode];
  }

  repo(lesson: string, mode: string): Repo {
    return new Repo(`${this.root}/${repoName(lesson, mode)}`);
  }

  lastMain(lesson: string, mode: string): string | null {
    return this.#lastMain.get(`${lesson}/${mode}`) ?? null;
  }

  /** Copies every served repository from the seed and reads main's value; empties every store. */
  async start(): Promise<void> {
    copySeeds(this.seedRoot, this.root, Object.keys(this.variants).flatMap((l) => MODES.map((m) => repoName(l, m))));
    this.pulls.clear();
    this.audit.clear();
    this.pipelines.clear();
    this.releases.clear();
    this.#lastMain.clear();
    for (const key of this.keys()) {
      const [lesson, mode] = key.split("/") as [string, Mode];
      this.#lastMain.set(key, (await this.repo(lesson, mode).refs())[MAIN] ?? null);
    }
  }

  /** The loopback reset: waits for each repository's running push, then starts over from the seed. */
  async reset(): Promise<void> {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    // Take every repository's lock (each waits for its running push), and keep them until the copy is done.
    const held = this.keys().map(
      (k) =>
        new Promise<void>((entered) => {
          void this.locks.run(k, () => {
            entered();
            return hold;
          });
        }),
    );
    await Promise.all(held);
    try {
      await this.start();
    } finally {
      release();
    }
  }

  context(lesson: string, mode: Mode, actor: Actor | null): ForgeContext {
    const repo = this.repo(lesson, mode);
    return { lesson, mode, actor, repo: { refs: () => repo.refs(), isAncestor: (a, b) => repo.isAncestor(a, b) }, lastMain: this.lastMain(lesson, mode) };
  }

  /** HTTP Basic against the mode's accounts: the actor, or the answer already sent (401 or the mode's 403). */
  async #signIn(req: IncomingMessage, res: ServerResponse, lesson: string, mode: Mode): Promise<Actor | null> {
    const challenge = { "www-authenticate": 'Basic realm="Nordvik Git", charset="UTF-8"' };
    const creds = basicAuth(req.headers.authorization);
    if (!creds) {
      text(res, 401, "Sign in with your Nordvik account.\n", challenge);
      return null;
    }
    const who = await this.policy(lesson, mode).authenticate(creds[0], creds[1], this.context(lesson, mode, null));
    if (who === null) {
      text(res, 401, "Sign in with your Nordvik account.\n", challenge);
      return null;
    }
    if ("allow" in who) {
      text(res, 403, `${(who as Refuse).reason}\n`);
      return null;
    }
    return who;
  }

  /** One git smart-HTTP request: `service` is `info/refs`, `git-upload-pack` or `git-receive-pack`. */
  async handleGit(req: IncomingMessage, res: ServerResponse, lesson: string, mode: Mode, service: string, query: string): Promise<void> {
    if (service === "info/refs") {
      if (req.method !== "GET") return text(res, 405, "Method not allowed\n", { allow: "GET" });
      const s = /^service=(git-upload-pack|git-receive-pack)$/.exec(query)?.[1];
      if (!s || !SERVICES.has(s)) return text(res, 404, "Not found\n");
    } else if (req.method !== "POST") return text(res, 405, "Method not allowed\n", { allow: "POST" });
    else if ((req.headers["content-type"] ?? "") !== `application/x-${service}-request`) return text(res, 415, `Send application/x-${service}-request.\n`);

    const actor = await this.#signIn(req, res, lesson, mode);
    if (!actor) return;
    const cgi: CgiRequest = {
      method: service === "info/refs" ? "GET" : "POST",
      pathInfo: `/${repoName(lesson, mode)}/${service}`,
      query: service === "info/refs" ? query : "",
      contentType: req.headers["content-type"],
      gitProtocol: typeof req.headers["git-protocol"] === "string" ? req.headers["git-protocol"] : undefined,
      remoteUser: actor.name,
      remoteAddr: sourceOf(req),
    };
    if (service === "info/refs") return this.#backend(res, cgi, Buffer.alloc(0));

    const max = service === "git-receive-pack" ? PUSH_MAX : REQUEST_MAX;
    let body = await readBody(req, max);
    if (body === null) return text(res, 413, `Nordvik Git takes requests of at most ${max / 1024} KiB.\n`, { connection: "close" });
    const encoding = (req.headers["content-encoding"] ?? "").toLowerCase();
    if (service === "git-upload-pack") {
      if (encoding && encoding !== "gzip" && encoding !== "identity") return text(res, 415, "Unknown content encoding.\n");
      return this.#backend(res, { ...cgi, contentEncoding: encoding || undefined, contentLength: body.length }, body);
    }
    if (encoding === "gzip") {
      try {
        body = gunzipSync(body, { maxOutputLength: PUSH_MAX });
      } catch {
        return text(res, 413, `Nordvik Git takes pushes of at most ${PUSH_MAX / 1024} KiB.\n`, { connection: "close" });
      }
    } else if (encoding && encoding !== "identity") return text(res, 415, "Unknown content encoding.\n");
    const pushBody = body;
    await this.locks.run(`${lesson}/${mode}`, () => this.#push(res, lesson, mode, actor, { ...cgi, contentLength: pushBody.length }, pushBody));
  }

  async #backend(res: ServerResponse, cgi: CgiRequest, body: Buffer): Promise<void> {
    const out = await runBackend(this.root, cgi, body);
    const parsed = out.code === 0 ? parseCgiResponse(out.stdout) : null;
    if (!parsed) {
      console.error(`forge: http-backend failed for ${cgi.pathInfo}${out.timedOut ? " (timed out)" : ""}${out.overflow ? " (output over the bound)" : ""}: ${out.stderr.slice(0, 500)}`);
      return text(res, 500, "Nordvik Git could not answer this request.\n");
    }
    const headers: Record<string, string> = { "content-length": String(parsed.body.length), "x-content-type-options": "nosniff" };
    for (const [k, v] of parsed.headers) if (SAFE_HEADERS.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
    res.writeHead(parsed.status, headers);
    res.end(parsed.body);
  }

  async #push(res: ServerResponse, lesson: string, mode: Mode, actor: Actor, cgi: CgiRequest, body: Buffer): Promise<void> {
    const parsed = parseReceiveCommands(body);
    if (!parsed) return text(res, 400, "Nordvik Git could not read this push.\n");
    const { commands, capabilities } = parsed;
    const repo = this.repo(lesson, mode);
    const policy = this.policy(lesson, mode);
    const ctx = this.context(lesson, mode, actor);
    const before = await repo.refs();
    const reasons = checkCommands(commands, before);
    if (reasons.size === 0) {
      for (const c of commands) {
        const answer = await policy.mayPush(actor, c, ctx);
        if (!answer.allow) reasons.set(c.ref, answer.reason);
      }
    }
    if (reasons.size > 0) {
      const first = [...reasons.values()][0]!;
      const report = reportRefusal(commands, reasons, { sideband: capabilities.includes("side-band-64k") || capabilities.includes("side-band"), message: `Nordvik Git refused this push: ${first}` });
      res.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-cache, max-age=0, must-revalidate", "content-length": String(report.length) });
      res.end(report);
      return;
    }

    const out = await runBackend(this.root, cgi, body);
    const answer = out.code === 0 ? parseCgiResponse(out.stdout) : null;
    const after = await repo.refs();
    const updates = await appliedUpdates(repo, commands, after);
    const lastMainBefore = this.lastMain(lesson, mode);
    try {
      await this.#afterPush({ lesson, mode, actor, updates, events: [], lastMainBefore, ctx }, after);
    } catch (err) {
      console.error(`forge: after-push work failed for ${lesson}/${mode}:`, err);
    }
    if (!answer) {
      console.error(`forge: http-backend failed on a push to ${lesson}/${mode}${out.timedOut ? " (timed out)" : ""}: ${out.stderr.slice(0, 500)}`);
      return text(res, 500, "Nordvik Git could not apply this push.\n");
    }
    const headers: Record<string, string> = { "content-length": String(answer.body.length), "x-content-type-options": "nosniff" };
    for (const [k, v] of answer.headers) if (SAFE_HEADERS.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
    res.writeHead(answer.status, headers);
    res.end(answer.body);
  }

  /** The audit lines, the pull requests and main's last value, then the push hooks (each awaited, in order). */
  async #afterPush(p: Pushed, after: Readonly<Record<string, string>>): Promise<void> {
    if (p.updates.length === 0) return;
    const key = `${p.lesson}/${p.mode}`;
    const log = this.audit.log(p.lesson, p.mode);
    const repo = this.repo(p.lesson, p.mode);
    const policy = this.policy(p.lesson, p.mode);
    for (const u of p.updates) {
      try {
        await policy.audit(u, log, p.ctx);
      } catch (err) {
        console.error(`forge: the audit of ${u.ref} failed:`, err);
      }
      this.pulls.onUpdate(key, u, p.actor.name, u.new === ZERO_SHA ? "" : await repo.subject(u.new));
      if (u.kind !== "delete") p.events.push({ lesson: p.lesson, mode: p.mode, actor: p.actor, ref: u.ref, sha: u.new, isPull: u.ref.startsWith("refs/heads/") && u.ref !== MAIN });
    }
    if (after[MAIN] !== undefined) this.#lastMain.set(key, after[MAIN]);
    for (const hook of this.onPushed) await hook(p);
  }
}
