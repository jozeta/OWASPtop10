// Background fetches (the invoice import): the worker answers `queued` at once and fetches later, and
// the trace lines of that fetch (the worker posts none itself, R1) wait here for the portal to collect
// them after its page has gone out. The store is small and bounded: at most `max` jobs (the oldest is
// dropped), each forgotten after `ttlMs` whether collected or not, a result handed over once, at most 50
// lines of 1000 characters. The fetching itself stays inside the worker's curl slots (curl.ts).
import { randomUUID } from "node:crypto";
import type { TraceLine } from "./types.ts";

const MAX_LINES = 50;
const MAX_DETAIL = 1000;

interface Job {
  done: Promise<TraceLine[]>;
  timer: NodeJS.Timeout;
}

export class Jobs {
  readonly #max: number;
  readonly #ttlMs: number;
  readonly #jobs = new Map<string, Job>();

  constructor({ max, ttlMs }: { max: number; ttlMs: number }) {
    this.#max = max;
    this.#ttlMs = ttlMs;
  }

  get size(): number {
    return this.#jobs.size;
  }

  /** Starts `run` in the background and returns the job's id. A run that throws leaves one plain note. */
  start(run: () => Promise<TraceLine[]>): string {
    const id = randomUUID();
    const done = run().then(
      (lines) => lines.slice(0, MAX_LINES).map((l): TraceLine => ({ kind: l.kind, detail: l.detail.slice(0, MAX_DETAIL) })),
      (): TraceLine[] => [{ kind: "note", detail: "import: the fetch failed" }],
    );
    const timer = setTimeout(() => this.#forget(id), this.#ttlMs);
    timer.unref();
    this.#jobs.set(id, { done, timer });
    while (this.#jobs.size > this.#max) this.#forget(this.#jobs.keys().next().value!);
    return id;
  }

  #forget(id: string): void {
    const job = this.#jobs.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    this.#jobs.delete(id);
  }

  /** The job's trace lines once it has finished (and the job is forgotten), a note when `ms` pass first (it stays), undefined when there is no such job. */
  // Hands the lines over once per job on the assumption that the portal waits once per job (it does);
  // two concurrent waits on one id would both get them.
  async wait(id: string, ms: number): Promise<TraceLine[] | undefined> {
    const job = this.#jobs.get(id);
    if (!job) return undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const lines = await Promise.race([job.done, new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), ms)))]);
      if (lines === "late") return [{ kind: "note", detail: `import: the fetch had not finished after ${ms} ms` }];
      this.#forget(id);
      return lines;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The worker's jobs: 64 at most, each kept 60 s. */
export const jobs = new Jobs({ max: 64, ttlMs: 60_000 });
