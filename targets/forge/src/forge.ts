// Nordvik Git's core (lab plumbing, the same in every mode): the repositories, the git smart-HTTP handling of one
// request, and what follows a push (the audit lines, the pull requests, main's last value, then the push hooks Task 3's
// pipelines hang on). Every decision a lesson teaches is the mode's (variants/), asked here with a ForgeContext.
//  - A clone or fetch: HTTP Basic, the mode's `authenticate`, then `git http-backend`.
//  - A push (P-F3): the body (at most 256 KiB) is read whole; its ref commands come before the pack, so the plumbing's
//    bounds and the mode's `mayPush` are asked per ref before anything is applied. One refusal refuses the push: the
//    forge answers it in receive-pack's report-status itself, without running http-backend. Otherwise http-backend
//    applies it; the forge then reads which refs changed and runs the after-push work. One push at a time per
//    repository; the push is answered after that work (P-F6: the pipeline has ended by then). A push whose
//    Content-Length is over the bound is refused before it is read; one that waited for the lock after its pusher
//    left is dropped; a repository over REPO_MAX on disk takes no more pushes.
//  - Production: at every start (and Reset) each mode's release is main's own site/ (deploy.ts).
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { FLUSH, PUSH_MAX, REQUEST_MAX, isGzip, parseCgiResponse, parseReceiveCommands, reportRefusal, runBackend, sidebandOf } from "./git.ts";
import type { CgiRequest } from "./git.ts";
import { AuditStore } from "./audit.ts";
import { PipelineStore } from "./pipelines.ts";
import { PullStore } from "./pulls.ts";
import { ReleaseStore } from "./releases.ts";
import { FORGE_DISK_MAX, Locks, REPO_MAX, Repo, appliedUpdates, branchOf, checkCommands, copySeeds, repoName } from "./repos.ts";
import { publishRelease } from "./deploy.ts";
import { MODES, ZERO_SHA, isMode } from "./variants/mode.ts";
import type { Actor, ForgeContext, ForgeMode, Mode, PushEvent, RefUpdate, Refuse } from "./variants/mode.ts";

export interface ForgeOptions {
  /** Where the live repositories are (tmpfs). */
  root: string;
  /** The read-only seed repositories (made at image build). */
  seedRoot: string;
  variants: Readonly<Record<string, Readonly<Record<Mode, ForgeMode>>>>;
  now?: () => Date;
  /** Every repository together takes no push past this many bytes on disk (default FORGE_DISK_MAX). */
  diskMax?: number;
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
  /** When the push arrived (epoch ms): its pipelines end within PUSH_BUDGET_MS of it. */
  arrived?: number;
}

const MAIN = "refs/heads/main";
const USER = /^[A-Za-z0-9._@-]{1,64}$/;
const SERVICES = new Set(["git-upload-pack", "git-receive-pack"]);
const SAFE_HEADERS = new Set(["content-type", "cache-control", "expires", "pragma"]);
const BUSY = "Nordvik Git is busy. Try again in a moment.\n";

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

/**
 * The request body, or null when it says (Content-Length) or turns out to be over `max` bytes: then nothing more is
 * read, and the answer (413) closes the connection.
 */
function readBody(req: IncomingMessage, max: number): Promise<Buffer | null> {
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
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * The archive tickets of the pipeline runs in flight (Task 2's review minor 5, fix round 1): each run gets a random,
 * single-use ticket for its own commit in its own repository, sent to the build server with the run and back with the
 * archive fetch. The build face archives a commit only for a ticket issued for it and not used yet, so no other code
 * on the build server (another lesson's run, a dependency's install script) can fetch it, even while the run waits for
 * a busy builder.
 */
export class RunTickets {
  readonly #open = new Map<string, { key: string; sha: string }>();

  /** A new ticket for one run's archive of `sha` in `key`'s repository. */
  issue(key: string, sha: string): string {
    const ticket = randomBytes(16).toString("hex");
    this.#open.set(ticket, { key, sha });
    return ticket;
  }

  /** Whether `ticket` is open for exactly this repository and commit; it is used up either way when it matches. */
  take(ticket: string, key: string, sha: string): boolean {
    const t = this.#open.get(ticket);
    if (t === undefined || t.key !== key || t.sha !== sha) return false;
    this.#open.delete(ticket);
    return true;
  }

  /** Ends a run's ticket, used or not. */
  revoke(ticket: string): void {
    this.#open.delete(ticket);
  }

  clear(): void {
    this.#open.clear();
  }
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
  /** The open archive tickets of the runs in flight (pipelines.ts): the build face archives only for these. */
  readonly tickets = new RunTickets();
  /** After-push work, in order, awaited before the push is answered (Task 3: the pipeline). */
  readonly onPushed: ((p: Pushed) => Promise<void>)[] = [];
  readonly #lastMain = new Map<string, string | null>();
  readonly #diskMax: number;

  constructor(o: ForgeOptions) {
    this.#diskMax = o.diskMax ?? FORGE_DISK_MAX;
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

  /** Every served repository's size on disk, in bytes, together. */
  diskSize(): number {
    return this.keys().reduce((n, key) => {
      const [lesson, mode] = key.split("/") as [string, Mode];
      return n + this.repo(lesson, mode).size();
    }, 0);
  }

  /** Copies every served repository from the seed and reads main's value; empties every store; seeds the pull requests. */
  async start(): Promise<void> {
    copySeeds(this.seedRoot, this.root, Object.keys(this.variants).flatMap((l) => MODES.map((m) => repoName(l, m))));
    this.pulls.clear();
    this.audit.clear();
    this.pipelines.clear();
    this.releases.clear();
    this.tickets.clear();
    this.#lastMain.clear();
    for (const key of this.keys()) {
      const [lesson, mode] = key.split("/") as [string, Mode];
      const repo = this.repo(lesson, mode);
      const main = (await repo.refs())[MAIN] ?? null;
      this.#lastMain.set(key, main);
      // main's history came in through the release bot's merges of reviewed pull requests (S-7): approved, merged.
      if (main !== null) {
        const history = await repo.history(main);
        this.pulls.seed(
          key,
          history.map((c) => ({ branch: branchOf(c.subject), head: c.sha, title: c.subject, author: c.author, state: "merged" as const, approved: true, opened: c.date, updated: c.date })),
        );
      }
      // Production runs main's site from before the lab started: the seed commit, deployed by its author.
      if (main !== null) {
        const published = await publishRelease(this, lesson, mode, main, MAIN, await repo.authorOf(main));
        if (!published.ok) console.error(`forge: the seed release of ${key} failed: ${published.reason}`);
      }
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
    if (encoding && !isGzip(encoding) && encoding !== "identity") return text(res, 415, "Unknown content encoding.\n");
    if (service === "git-upload-pack") return this.#backend(res, { ...cgi, contentEncoding: encoding || undefined, contentLength: body.length }, body);
    if (isGzip(encoding)) {
      try {
        body = gunzipSync(body, { maxOutputLength: PUSH_MAX });
      } catch (err) {
        if ((err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") return text(res, 413, `Nordvik Git takes pushes of at most ${PUSH_MAX / 1024} KiB.\n`, { connection: "close" });
        return text(res, 400, "Nordvik Git could not read this push: its gzip is not valid.\n");
      }
    }
    // git's probe before a push larger than its post buffer: a flush only, sent to see that the sign-in works. It is
    // answered as receive-pack answers no commands (nothing), so git goes on to send the push and gets the size refusal.
    if (body.equals(FLUSH)) {
      res.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-cache, max-age=0, must-revalidate", "content-length": "0" });
      return void res.end();
    }
    const pushBody = body;
    const arrived = Date.now();
    await this.locks.run(`${lesson}/${mode}`, () => this.#push(req, res, lesson, mode, actor, { ...cgi, contentLength: pushBody.length }, pushBody, arrived));
  }

  async #backend(res: ServerResponse, cgi: CgiRequest, body: Buffer): Promise<void> {
    const out = await runBackend(this.root, cgi, body);
    if (out.busy) return text(res, 503, BUSY, { "retry-after": "5" });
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

  async #push(req: IncomingMessage, res: ServerResponse, lesson: string, mode: Mode, actor: Actor, cgi: CgiRequest, body: Buffer, arrived: number): Promise<void> {
    // A push that waited behind another whose pusher has gone (closed or timed out) is not applied: nobody would see
    // its answer, and its pipeline would run for no one.
    if (req.socket.destroyed || res.destroyed) return;
    const parsed = parseReceiveCommands(body);
    if (!parsed) return text(res, 400, "Nordvik Git could not read this push.\n");
    const { commands, capabilities } = parsed;
    const repo = this.repo(lesson, mode);
    const policy = this.policy(lesson, mode);
    const ctx = this.context(lesson, mode, actor);
    const before = await repo.refs();
    const reasons = checkCommands(commands, before);
    if (reasons.size === 0 && repo.size() > REPO_MAX) {
      for (const c of commands) reasons.set(c.ref, `the repository is over its ${REPO_MAX / 1024 / 1024} MiB`);
    }
    // Every repository shares the forge's tmpfs (security review L2): a push that could take them past the budget is
    // refused, so git never meets a full disk.
    if (reasons.size === 0 && this.diskSize() + body.length > this.#diskMax) {
      for (const c of commands) reasons.set(c.ref, `Nordvik Git is full: its repositories would pass ${Math.round((this.#diskMax / 1024 / 1024) * 10) / 10} MiB in all`);
    }
    if (reasons.size === 0) {
      for (const c of commands) {
        const answer = await policy.mayPush(actor, c, ctx);
        if (!answer.allow) reasons.set(c.ref, answer.reason);
      }
    }
    if (reasons.size > 0) {
      const first = [...reasons.values()][0]!;
      const report = reportRefusal(commands, reasons, { sideband: sidebandOf(capabilities), message: `Nordvik Git refused this push: ${first}` });
      res.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-cache, max-age=0, must-revalidate", "content-length": String(report.length) });
      res.end(report);
      return;
    }

    const out = await runBackend(this.root, cgi, body);
    if (out.busy) return text(res, 503, BUSY, { "retry-after": "5" });
    const answer = out.code === 0 ? parseCgiResponse(out.stdout) : null;
    const after = await repo.refs();
    const updates = await appliedUpdates(repo, commands, after);
    const lastMainBefore = this.lastMain(lesson, mode);
    try {
      await this.#afterPush({ lesson, mode, actor, updates, events: [], lastMainBefore, ctx, arrived }, after);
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
