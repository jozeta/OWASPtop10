import type { ServiceInfo } from "./config.ts";

export type Probe = Pick<ServiceInfo, "name" | "healthUrl">;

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
        const res = await fetchImpl(s.healthUrl, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
        await res.body?.cancel();
        return [s.name, res.ok];
      } catch {
        return [s.name, false];
      }
    }),
  );
  return Object.fromEntries(results);
}
