import type { ServiceInfo } from "./config.ts";

/** Probes every service's health URL in parallel. Any failure or timeout counts as "not running". */
export async function checkServices(
  services: ServiceInfo[],
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 1500,
): Promise<Record<string, boolean>> {
  const results = await Promise.all(
    services.map(async (s): Promise<[string, boolean]> => {
      try {
        const res = await fetchImpl(s.healthUrl, { signal: AbortSignal.timeout(timeoutMs) });
        await res.body?.cancel();
        return [s.name, res.ok];
      } catch {
        return [s.name, false];
      }
    }),
  );
  return Object.fromEntries(results);
}
