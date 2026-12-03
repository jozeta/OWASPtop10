import type { Config, ServiceInfo } from "./config.ts";

/** `timeoutMs`: this probe's own bound, in place of checkServices' default. */
export type Probe = Pick<ServiceInfo, "name" | "healthUrl"> & { timeoutMs?: number };

/**
 * An optional service's probe bound in /api/status (the full list, asked before every victim-bot Run). While its
 * Compose profile is off nothing answers at its address, so the probe only ends at its timeout: a short one keeps
 * /api/status quick. A lesson page's `needs:` probe (a list of names) keeps the core bound, so a service that is
 * running but busy is not reported as not running.
 */
export const OPTIONAL_PROBE_TIMEOUT_MS = 300;

/**
 * What /api/status reports: the targets, the attacker box (`attacker`), the victim bot (`victim`) and the
 * optional services (the converter; `false` while its Compose profile is off, which is no fault of the stack).
 * With `names`, only those (a lesson page asks for its target, the attacker box and what it `needs:`, so a victim
 * that isn't running never holds the page up for the probe's timeout), each with the core bound.
 */
export function presenterProbes(config: Config, names?: readonly string[]): Probe[] {
  const all: Probe[] = [
    ...config.services,
    { name: "attacker", healthUrl: config.attackerHealthUrl },
    { name: "victim", healthUrl: new URL("/healthz", config.victimUrl).toString() },
    ...config.optional.map((o) => ({ name: o.name, healthUrl: o.healthUrl, ...(names === undefined ? { timeoutMs: OPTIONAL_PROBE_TIMEOUT_MS } : {}) })),
  ];
  return names === undefined ? all : all.filter((p) => names.includes(p.name));
}

/**
 * Probes every service's health URL in parallel. Any failure, timeout or redirect counts as "not
 * running". Targets are untrusted: a redirect is never followed, so a compromised target can't
 * point the presenter's GET at anything else.
 */
export async function checkServices(
  services: Probe[],
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 1500,
): Promise<Record<string, boolean>> {
  const results = await Promise.all(
    services.map(async (s): Promise<[string, boolean]> => {
      try {
        const res = await fetchImpl(s.healthUrl, { redirect: "error", signal: AbortSignal.timeout(s.timeoutMs ?? timeoutMs) });
        await res.body?.cancel();
        return [s.name, res.ok];
      } catch {
        return [s.name, false];
      }
    }),
  );
  return Object.fromEntries(results);
}
