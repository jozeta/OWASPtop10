// The forge's pipelines store (lab plumbing): each pipeline run of a repository, numbered from 1, at most MAX_PIPELINES
// kept (the oldest dropped), its log at most PIPELINE_LOG_MAX bytes. In memory per repository (`<lesson>/<mode>`), so a
// restart (Reset) empties it. The runner that fills it (the builder's /run) comes with Task 3.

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
