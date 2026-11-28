// Asks the resetter (on the `control` network) to restart a variant's target, a service or
// everything, databases first, then waits until the restarted systems answer their health check.
import type { ServiceInfo } from "./config.ts";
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

const UNDICI_TIMEOUTS = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** undici rejects fetch with a TypeError whose cause carries the code. */
function isUndiciTimeout(err: unknown): boolean {
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" && UNDICI_TIMEOUTS.has(code);
}

export interface ResetResult {
  restarted: string[];
  /** What "Reset everything" could not do for its extras (the victim bot); the targets reset fine. */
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

  async function waitHealthy(targets: (Probe & { label?: string })[]): Promise<void> {
    const deadline = Date.now() + healthTimeoutMs;
    for (;;) {
      const status = await checkServices(targets, fetchImpl);
      const down = targets.filter((t) => status[t.name] !== true);
      if (down.length === 0) return;
      if (Date.now() >= deadline) {
        throw new ResetError(502, `${down.map((t) => t.label ?? t.name).join(", ")} not healthy ${Math.round(healthTimeoutMs / 1000)} s after the reset`);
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
   * "Reset everything"'s extras (the victim bot), after the targets and best effort (CR3): skipped
   * when its probe already fails, and any failure is a note, never the reset's outcome.
   */
  async function extras(names: string[], health: (Probe & { label?: string })[]): Promise<{ restarted: string[]; note?: string }> {
    if (names.length === 0) return { restarted: [] };
    const what = names.map((n) => (n === "victim" ? "the victim bot" : n)).join(", ");
    const before = await checkServices(health, fetchImpl);
    if (health.some((h) => before[h.name] !== true)) return { restarted: [], note: `${what} wasn't running, so it was not restarted` };
    let restarted: string[];
    try {
      restarted = await restart(names);
    } catch (err) {
      const reason = (err instanceof Error ? err.message : "failed").replace(/^the resetter refused: /, "");
      return { restarted: [], note: `${what} couldn't be restarted: ${reason}` };
    }
    try {
      await waitHealthy(health);
    } catch {
      return { restarted, note: `${what} not healthy ${Math.round(healthTimeoutMs / 1000)} s after the reset` };
    }
    return { restarted };
  }

  return async (scope) => {
    const targets = targetsOf(scope, services, catalog);
    if (running) throw new ResetError(409, "Already resetting");
    running = true;
    try {
      const result = await run(targets);
      if (scope.kind !== "all") return result;
      const extra = await extras(opts.alsoOnAll ?? [], opts.alsoHealth ?? []);
      return { restarted: [...result.restarted, ...extra.restarted], ...(extra.note ? { note: extra.note } : {}) };
    } finally {
      running = false;
    }
  };
}
