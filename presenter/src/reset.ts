// Asks the resetter (on the `control` network) to restart a variant's target, a service or
// everything, databases first, then waits until the restarted systems answer their health check.
import type { OptionalService, ServiceInfo } from "./config.ts";
import type { CatalogEntry } from "./content/load.ts";
import { checkServices } from "./health.ts";
import type { Probe } from "./health.ts";

export type ResetScope = { kind: "all" } | { kind: "service"; name: string } | { kind: "variant"; id: string };

/**
 * How long the presenter waits for the resetter, per service it restarts: the resetter restarts
 * services one after another, each with one Docker restart call (up to 30 s) and up to 90 s to be
 * running and healthy again, plus a margin.
 */
export const RESET_BUDGET_PER_SERVICE_MS = 130_000;

/**
 * The whole wait is capped below undici's (Node's fetch) default headersTimeout of 300 s, so our
 * own deadline, not a transport error, decides when the presenter answers 504. A bigger reset (the
 * `all` scope) keeps running in the resetter after that; the page says it may still finish.
 */
export const MAX_RESET_BUDGET_MS = 290_000;

/** How long the presenter waits for the resetter to restart `services` services. */
export function resetBudgetMs(services: number): number {
  return Math.min(services * RESET_BUDGET_PER_SERVICE_MS, MAX_RESET_BUDGET_MS);
}

/**
 * How long an optional service (A08's) may take to answer its health check after a best-effort restart: shorter
 * than the targets' 90 s, so Reset everything with every optional service running stays bounded (5 × 30 s).
 */
export const OPTIONAL_HEALTH_TIMEOUT_MS = 30_000;

/** A wait as a note says it: "90", "0.05". */
const seconds = (ms: number): string => String(Math.round(ms / 10) / 100);

const UNDICI_TIMEOUTS = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** undici rejects fetch with a TypeError whose cause carries the code. */
function isUndiciTimeout(err: unknown): boolean {
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" && UNDICI_TIMEOUTS.has(code);
}

export interface ResetResult {
  restarted: string[];
  /**
   * What a Reset could not do for its best-effort services (the victim bot, an optional service that resets
   * with the target), one sentence each; the targets reset fine.
   */
  note?: string;
}

/** `status` is the HTTP status the presenter should answer with (400, 409, 502 or 504). */
export class ResetError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ResetClientOptions {
  /** How long a restarted system may take to answer its health check (default 90 s). */
  healthTimeoutMs?: number;
  /** How long a restarted optional service may take to answer its health check (default OPTIONAL_HEALTH_TIMEOUT_MS). */
  optionalHealthTimeoutMs?: number;
  pollMs?: number;
  /** How long the resetter itself may take (default RESET_BUDGET_PER_SERVICE_MS per restarted service). */
  requestTimeoutMs?: number;
  /**
   * Extra containers the "all" scope restarts after the targets, in a call of their own (the victim
   * bot): best effort, so a missing or broken victim never fails the targets' reset.
   */
  alsoOnAll?: string[];
  /** Their health probes: probed first (skip when down), then waited for after the restart. */
  alsoHealth?: (Probe & { label?: string })[];
  /**
   * The optional services (A08 R11, F2). One whose `resetsWith` names a target being reset (any, for "all") is
   * restarted after the targets, before `alsoOnAll`, when its probe answers; otherwise it is skipped with a note.
   */
  optional?: readonly OptionalService[];
}

/** A container restarted best effort: probed first, restarted in a call of its own, then waited for. */
interface BestEffort {
  name: string;
  /** How a note names it ("the victim bot", "the build server"). */
  what: string;
  /** Absent: restarted without a probe, and not waited for. */
  probe?: Probe;
  /** Its own health wait after the restart (absent: the targets' healthTimeoutMs). */
  timeoutMs?: number;
}

function targetsOf(scope: ResetScope, services: ServiceInfo[], catalog: CatalogEntry[]): ServiceInfo[] {
  if (scope.kind === "all") return services;
  let name: string;
  if (scope.kind === "service") {
    name = scope.name;
  } else {
    const variant = catalog.flatMap((c) => c.variants).find((v) => v.meta.id === scope.id);
    if (!variant) throw new ResetError(400, `unknown variant: ${scope.id}`);
    name = variant.meta.target;
  }
  const service = services.find((s) => s.name === name);
  if (!service) throw new ResetError(400, `unknown service: ${name}`);
  return [service];
}

async function errorOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string") return body.error.slice(0, 200);
  } catch {
    // not JSON
  }
  return `answered ${res.status}`;
}

export function createResetClient(
  resetterUrl: string,
  services: ServiceInfo[],
  catalog: CatalogEntry[],
  fetchImpl: typeof fetch = fetch,
  opts: ResetClientOptions = {},
): (scope: ResetScope) => Promise<ResetResult> {
  const healthTimeoutMs = opts.healthTimeoutMs ?? 90_000;
  const pollMs = opts.pollMs ?? 1000;
  const endpoint = new URL("/reset", resetterUrl).href;
  let running = false;

  async function waitHealthy(targets: (Probe & { label?: string })[], timeoutMs = healthTimeoutMs): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const status = await checkServices(targets, fetchImpl);
      const down = targets.filter((t) => status[t.name] !== true);
      if (down.length === 0) return;
      if (Date.now() >= deadline) {
        throw new ResetError(502, `${down.map((t) => t.label ?? t.name).join(", ")} not healthy ${seconds(timeoutMs)} s after the reset`);
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  /** One POST /reset for `names`, in that order; resolves with what the resetter restarted. */
  async function restart(names: string[]): Promise<string[]> {
    const signal = AbortSignal.timeout(opts.requestTimeoutMs ?? resetBudgetMs(names.length));
    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ services: names }),
        signal,
      });
    } catch (err) {
      // A deadline passed (ours, or undici's own transport timeout): the resetter may well still be
      // restarting the containers.
      if (signal.aborted || isUndiciTimeout(err)) throw new ResetError(504, "The reset is taking longer than expected; it may still finish");
      throw new ResetError(502, "the resetter is unreachable");
    }
    if (res.status === 409) throw new ResetError(409, "Already resetting");
    if (!res.ok) throw new ResetError(502, `the resetter refused: ${await errorOf(res)}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const restarted = (body as { restarted?: unknown } | null)?.restarted;
    if (!Array.isArray(restarted) || !restarted.every((s) => typeof s === "string")) {
      throw new ResetError(502, "the resetter sent an unexpected answer");
    }
    return restarted as string[];
  }

  async function run(targets: ServiceInfo[]): Promise<ResetResult> {
    // Databases before the apps that use them; the resetter restarts in this order.
    const restarted = await restart([...new Set(targets.flatMap((t) => [...t.resetWith, t.name]))]);
    await waitHealthy(targets);
    return { restarted };
  }

  /**
   * The best-effort restarts after the targets (CR3, A08 F2): every service is probed first, and each one that
   * answers is restarted in a call of its own and waited for. One that is down is skipped, and any failure is a
   * note, never the reset's outcome; one service's note never skips the next.
   */
  async function bestEffort(list: BestEffort[]): Promise<{ restarted: string[]; notes: string[] }> {
    const restarted: string[] = [];
    const notes: string[] = [];
    if (list.length === 0) return { restarted, notes };
    const before = await checkServices(list.flatMap((b) => (b.probe ? [b.probe] : [])), fetchImpl);
    for (const { name, what, probe, timeoutMs = healthTimeoutMs } of list) {
      if (probe && before[probe.name] !== true) {
        notes.push(`${what} wasn't running, so it was not restarted`);
        continue;
      }
      try {
        restarted.push(...(await restart([name])));
      } catch (err) {
        const reason = (err instanceof Error ? err.message : "failed").replace(/^the resetter refused: /, "");
        notes.push(`${what} couldn't be restarted: ${reason}`);
        continue;
      }
      try {
        if (probe) await waitHealthy([probe], timeoutMs);
      } catch {
        notes.push(`${what} not healthy ${seconds(timeoutMs)} s after the reset`);
      }
    }
    return { restarted, notes };
  }

  /** The optional services that reset with these targets (any target, for "all"), in their configured order. */
  function optionalFor(scope: ResetScope, targets: ServiceInfo[]): BestEffort[] {
    const names = new Set(targets.map((t) => t.name));
    return (opts.optional ?? [])
      .filter((o) => (o.resetsWith ?? []).some((t) => scope.kind === "all" || names.has(t)))
      .map((o) => ({ name: o.name, what: `the ${o.label}`, probe: { name: o.name, healthUrl: o.healthUrl }, timeoutMs: opts.optionalHealthTimeoutMs ?? OPTIONAL_HEALTH_TIMEOUT_MS }));
  }

  /** "Reset everything"'s extras (the victim bot), each with its probe from `alsoHealth`; one without a probe is restarted unprobed. */
  function extrasFor(scope: ResetScope): BestEffort[] {
    if (scope.kind !== "all") return [];
    return (opts.alsoOnAll ?? []).map((name) => {
      const probe = (opts.alsoHealth ?? []).find((h) => h.name === name);
      return { name, what: name === "victim" ? "the victim bot" : name, ...(probe ? { probe } : {}) };
    });
  }

  return async (scope) => {
    const targets = targetsOf(scope, services, catalog);
    if (running) throw new ResetError(409, "Already resetting");
    running = true;
    try {
      const result = await run(targets);
      // The optional services first, the victim bot last: it visits the targets and what they load.
      const extra = await bestEffort([...optionalFor(scope, targets), ...extrasFor(scope)]);
      return { restarted: [...result.restarted, ...extra.restarted], ...(extra.notes.length ? { note: extra.notes.join("; ") } : {}) };
    } finally {
      running = false;
    }
  };
}
