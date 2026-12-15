// The forge's pipelines (lab plumbing, the same in every mode).
//  - The store: each pipeline run of a repository, numbered from 1, at most MAX_PIPELINES kept (the oldest dropped),
//    its log at most PIPELINE_LOG_MAX bytes. In memory per repository (`<lesson>/<mode>`), so a restart (Reset)
//    empties it.
//  - The runner (rulings S-3, P-F1, P-F5, P-F6): after a push (forge.onPushed), each ref it set gets the pipeline its
//    mode decides, run one after another before the push is answered. The mode's `pipelineFor` picks the pushed
//    commit's `.nordvik-ci.json` or main's (or none), its `secretsFor` names the secrets the forge sends with the run,
//    and the build server fetches the pushed commit's archive (with the request's single-use ticket), runs the
//    steps and answers its log. Each secret's exact value is masked in the stored log, as a CI system does. A
//    successful run the mode's `deploysOn` approves publishes the commit's own site/ as production's release
//    (deploy.ts). A busy build server is asked again for a while; any answer but a log is recorded on the pipeline as
//    an error, never lost.
import type { Forge, Pushed } from "./forge.ts";
import type { ForgeContext, PushEvent } from "./variants/mode.ts";
import { ciSecrets } from "./secrets.ts";
import { publishRelease } from "./deploy.ts";

export const MAX_PIPELINES = 50;
export const PIPELINE_LOG_MAX = 256 * 1024;

export type PipelineStatus = "running" | "succeeded" | "failed" | "stopped" | "error";

export interface Pipeline {
  id: number;
  ref: string;
  sha: string;
  event: "push" | "pull_request";
  actor: string;
  status: PipelineStatus;
  started: string;
  finished: string | null;
  log: string;
}
export type PipelineSummary = Omit<Pipeline, "log">;

const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** `log` cut to PIPELINE_LOG_MAX bytes on a character boundary, with a line saying the rest was not kept. */
export function boundLog(log: string): string {
  const bytes = Buffer.from(log, "utf8");
  if (bytes.length <= PIPELINE_LOG_MAX) return log;
  let end = PIPELINE_LOG_MAX;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  const kept = bytes.subarray(0, end).toString("utf8");
  return `${kept}${kept.endsWith("\n") ? "" : "\n"}[The log is longer than ${PIPELINE_LOG_MAX / 1024} KiB; the rest is not kept.]\n`;
}

export class PipelineStore {
  readonly #repos = new Map<string, { next: number; runs: Pipeline[] }>();
  readonly #now: () => Date;

  constructor(now: () => Date = () => new Date()) {
    this.#now = now;
  }

  start(key: string, p: Pick<Pipeline, "ref" | "sha" | "event" | "actor">): Pipeline {
    let r = this.#repos.get(key);
    if (!r) {
      r = { next: 1, runs: [] };
      this.#repos.set(key, r);
    }
    const run: Pipeline = { id: r.next++, ...p, status: "running", started: stamp(this.#now()), finished: null, log: "" };
    r.runs.push(run);
    if (r.runs.length > MAX_PIPELINES) r.runs.splice(0, r.runs.length - MAX_PIPELINES);
    return { ...run };
  }

  finish(key: string, id: number, status: Exclude<PipelineStatus, "running">, log: string): void {
    const run = this.#repos.get(key)?.runs.find((x) => x.id === id);
    if (!run) return;
    run.status = status;
    run.finished = stamp(this.#now());
    run.log = boundLog(log);
  }

  /** Every kept run, oldest first, without logs. */
  list(key: string): PipelineSummary[] {
    return (this.#repos.get(key)?.runs ?? []).map((run) => {
      const summary: Partial<Pipeline> = { ...run };
      delete summary.log;
      return summary as PipelineSummary;
    });
  }

  get(key: string, id: number): Pipeline | undefined {
    const run = this.#repos.get(key)?.runs.find((x) => x.id === id);
    return run ? { ...run } : undefined;
  }

  clear(): void {
    this.#repos.clear();
  }
}

// --- The runner ---

export const PIPELINE_FILE = ".nordvik-ci.json";
const PIPELINE_FILE_MAX = 16 * 1024;
export const MAX_STEPS = 10;
export const ARGV_MAX = 512;
/** At most this many refs of one push get a pipeline (each may take the builder's 60 s, and the push waits). */
export const PIPELINES_PER_PUSH = 2;
/** A busy build server is asked again every BUSY_RETRY_MS, for at most BUSY_WAIT_MS. */
export const BUSY_RETRY_MS = 1_000;
export const BUSY_WAIT_MS = 20_000;
const RUN_TIMEOUT_MS = 90_000;
/** The build server's answer: a 256 KiB log as JSON may be six times its size (`\u00XX` per control byte). */
export const RUN_ANSWER_MAX = 2 * 1024 * 1024;

/** One pipeline run as the build server takes it (its POST /run). */
export interface RunRequest {
  lesson: string;
  mode: string;
  sha: string;
  steps: string[][];
  secrets: Record<string, string>;
  /** The run's single-use archive ticket (forge.tickets). */
  ticket: string;
}
export interface RunAnswer {
  status: number;
  body: string;
}
export type RunClient = (r: RunRequest) => Promise<RunAnswer>;

/** The build server's POST /run at `base` (BUILDER_URL): status 0 when it doesn't answer. */
export function builderClient(base: string): RunClient {
  return async (r) => {
    try {
      const res = await fetch(`${base}/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(r), redirect: "manual", signal: AbortSignal.timeout(RUN_TIMEOUT_MS) });
      const body = Buffer.from(await res.arrayBuffer());
      return { status: res.status, body: body.subarray(0, RUN_ANSWER_MAX).toString("utf8") };
    } catch {
      return { status: 0, body: "" };
    }
  };
}

/** A pipeline file's steps, or why it is not valid (one line). */
export function parsePipelineFile(text: string): string[][] | string {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return "it is not JSON.";
  }
  if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(v).join(",") !== "steps") return 'it must be {"steps": [[…], …]}.';
  const steps = (v as { steps: unknown }).steps;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS) return `"steps" must hold 1 to ${MAX_STEPS} steps.`;
  const out: string[][] = [];
  for (const step of steps) {
    if (!Array.isArray(step) || step.length === 0 || !step.every((a): a is string => typeof a === "string" && !a.includes("\0"))) return "each step must be a list of strings, the command and its arguments.";
    if (Buffer.byteLength(step.join(" ")) > ARGV_MAX) return `a step may be at most ${ARGV_MAX} bytes.`;
    out.push([...step]);
  }
  return out;
}

/** `log` with every secret's exact value (of four characters or more) replaced by `***`. */
export function maskSecrets(log: string, secrets: Readonly<Record<string, string>>): string {
  let out = log;
  for (const value of Object.values(secrets)) if (value.length >= 4) out = out.split(value).join("***");
  return out;
}

const short = (sha: string) => sha.slice(0, 7);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks the build server, again while it is busy (409), for at most BUSY_WAIT_MS. */
async function runOnBuilder(forge: Forge, client: RunClient, r: Omit<RunRequest, "ticket">): Promise<RunAnswer> {
  const until = Date.now() + BUSY_WAIT_MS;
  for (;;) {
    // A fresh single-use archive ticket for each request, ended when it is answered: while the run waits for a busy
    // builder no ticket is open, and only the request that carries it can fetch the commit.
    const ticket = forge.tickets.issue(`${r.lesson}/${r.mode}`, r.sha);
    let answer: RunAnswer;
    try {
      answer = await client({ ...r, ticket });
    } finally {
      forge.tickets.revoke(ticket);
    }
    if (answer.status !== 409 || Date.now() + BUSY_RETRY_MS > until) return answer;
    await wait(BUSY_RETRY_MS);
  }
}

/** One ref's pipeline: what its mode decides, run on the build server, then the deploy. Never throws. */
export async function runPipeline(forge: Forge, event: PushEvent, ctx: ForgeContext, client: RunClient): Promise<void> {
  const key = `${event.lesson}/${event.mode}`;
  const policy = forge.policy(event.lesson, event.mode);
  const choice = await policy.pipelineFor(event, ctx);
  if (choice === null) return;
  const run = forge.pipelines.start(key, { ref: event.ref, sha: event.sha, event: event.isPull ? "pull_request" : "push", actor: event.actor.name });
  const lines = [`Pipeline #${run.id} for ${event.ref} at ${short(event.sha)}, ${event.isPull ? "the pull request's build" : "a push"} by ${event.actor.name}`];
  let secrets: Record<string, string> = {};
  const finish = (status: Exclude<PipelineStatus, "running">, more: string[] = []) => forge.pipelines.finish(key, run.id, status, maskSecrets(`${[...lines, ...more].join("\n")}\n`, secrets));
  try {
    const repo = forge.repo(event.lesson, event.mode);
    // A tag's pipeline builds the commit it names.
    const commit = await repo.commitOf(event.sha);
    if (commit === null) return finish("failed", [`${event.ref} names no commit.`]);
    const fileSha = choice.from === "pushed" ? commit : (await repo.refs())["refs/heads/main"];
    if (fileSha === undefined) return finish("failed", [`There is no main branch, so there is no ${PIPELINE_FILE} to run.`]);
    lines.push(`Pipeline file: ${PIPELINE_FILE} from ${choice.from === "pushed" ? "the pushed commit" : "main"}, ${short(fileSha)}`);
    const text = await repo.readFile(fileSha, PIPELINE_FILE, PIPELINE_FILE_MAX);
    const steps = text === null ? `the commit has no ${PIPELINE_FILE} (or it is over ${PIPELINE_FILE_MAX / 1024} KiB).` : parsePipelineFile(text);
    if (typeof steps === "string") return finish("failed", [`The pipeline file ${PIPELINE_FILE} is not valid: ${steps}`]);
    const all = ciSecrets(event.lesson, event.mode);
    const names = [...new Set(await policy.secretsFor(event, ctx))];
    secrets = Object.fromEntries(names.filter((n) => Object.hasOwn(all, n)).map((n) => [n, all[n]!]));
    lines.push(`Secrets: ${names.length ? names.join(", ") : "none"}`);
    for (const n of names) if (!Object.hasOwn(secrets, n)) lines.push(`(The secret ${n} is not set.)`);

    const answer = await runOnBuilder(forge, client, { lesson: event.lesson, mode: event.mode, sha: commit, steps, secrets });
    if (answer.status !== 200) {
      const why = (answer.body.trim().split("\n")[0] ?? "").slice(0, 300);
      const said =
        answer.status === 0 ? "The build server is not running." : answer.status === 409 ? `The build server is busy with another build: ${why}` : `The build server could not run it (${answer.status}): ${why}`;
      return finish("error", [said]);
    }
    let result: { exit: number | null; log: string };
    try {
      result = JSON.parse(answer.body) as { exit: number | null; log: string };
      if (typeof result.log !== "string" || (result.exit !== null && typeof result.exit !== "number")) throw new Error("shape");
    } catch {
      return finish("error", ["The build server's answer could not be read."]);
    }
    lines.push("", result.log.replace(/\n$/, ""));
    if (result.exit === null) return finish("stopped");
    if (result.exit !== 0) return finish("failed");
    if (!(await policy.deploysOn(event, ctx))) return finish("succeeded");
    const deployed = await publishRelease(forge, event.lesson, event.mode, commit, event.ref, event.actor.name);
    if (!deployed.ok) return finish("failed", [`The deploy failed: ${deployed.reason}`]);
    return finish("succeeded", [`Deployed ${short(commit)} to production.`]);
  } catch (err) {
    console.error(`forge: pipeline ${run.id} of ${key} failed:`, err);
    return finish("error", ["The pipeline could not run."]);
  }
}

/** The push hook: a pipeline for each ref the push set, one after another (at most PIPELINES_PER_PUSH). */
export async function runPushPipelines(forge: Forge, p: Pushed, client: RunClient): Promise<void> {
  for (const [i, event] of p.events.entries()) {
    if (i >= PIPELINES_PER_PUSH) {
      const key = `${p.lesson}/${p.mode}`;
      const skipped = forge.pipelines.start(key, { ref: event.ref, sha: event.sha, event: event.isPull ? "pull_request" : "push", actor: event.actor.name });
      forge.pipelines.finish(key, skipped.id, "error", `Nordvik Git runs pipelines for at most ${PIPELINES_PER_PUSH} refs of one push; push ${event.ref} on its own.\n`);
      continue;
    }
    await runPipeline(forge, event, p.ctx, client);
  }
}
