import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface ServiceInfo {
  name: string;
  label: string;
  healthUrl: string;
  resetWith: string[];
}

/**
 * A service behind a Compose profile (R15): not part of the core stack, started only for the lessons that
 * name it in `needs:`. It is never a lesson's target and never in a `resetWith` (a Reset that names a container
 * that doesn't exist fails). One that holds lesson state names the targets it belongs to in `resetsWith`
 * (A08 R11, F2): a Reset of one of them, and Reset everything, restart it after the targets when it is running
 * and skip it with a note when it is not, each service on its own.
 */
export interface OptionalService {
  name: string;
  label: string;
  /** The Compose profile that starts it: `docker compose --profile <profile> up -d <name>`. */
  profile: string;
  healthUrl: string;
  /** The targets whose Reset restarts it, best effort (absent: it holds no state and no Reset touches it). */
  resetsWith?: readonly string[];
}

/**
 * The optional services: the A06 image converter (ImageMagick, nordvik .17), and A08's five (R10, R11, R14):
 * the vendor stand-in (Fjordpay's CDN and the public npm registry, nordvik .18; API4:2023 adds Fjordtext's SMS API,
 * whose bill is the portal's own receipts, so a portal Reset needs no restart of it), the internal npm registry and the
 * build server (on `build` only, so the presenter probes them through the intranet's build-health.php, F3), the
 * preferences service (nordvik .21) and the desktop agent (nordvik .22). Each A08 service restarts with the
 * targets whose lessons leave state in it. The order is the restart order: the vendor stand-in before the
 * registry that proxies it, the registry before the builder that installs from it. A09's log store (R12) is on
 * `oplog` only, so it is probed through the intranet's logstore-health.php too, and restarts with the intranet. The
 * LLM lab's language model is on `ai` only, so it is probed through the portal's /ai-health; it holds no state, so no
 * Reset touches it. The CI/CD lab's forge (Nordvik Git, P-F18) is probed through the intranet's forge-health.php (its
 * health answers on `build`, where the intranet reads it) and restarts with the intranet, after the builder.
 */
export const OPTIONAL_SERVICES: readonly OptionalService[] = [
  { name: "converter", label: "image converter", profile: "a06", healthUrl: "http://10.68.0.17:4100/healthz" },
  { name: "vendors", label: "vendor stand-in", profile: "a08", healthUrl: "http://10.68.0.18/healthz", resetsWith: ["shop", "intranet"] },
  { name: "registry", label: "internal npm registry", profile: "a08", healthUrl: "http://intranet:8080/build-health.php?service=registry", resetsWith: ["intranet"] },
  { name: "builder", label: "build server", profile: "a08", healthUrl: "http://intranet:8080/build-health.php?service=builder", resetsWith: ["intranet"] },
  { name: "forge", label: "git server", profile: "cicd", healthUrl: "http://intranet:8080/forge-health.php", resetsWith: ["intranet"] },
  { name: "prefs", label: "preferences service", profile: "a08", healthUrl: "http://10.68.0.21:4300/healthz", resetsWith: ["portal"] },
  { name: "agent", label: "desktop agent", profile: "a08", healthUrl: "http://10.68.0.22:4400/healthz", resetsWith: ["portal"] },
  { name: "logstore", label: "log store", profile: "a09", healthUrl: "http://intranet:8080/logstore-health.php", resetsWith: ["intranet"] },
  { name: "llm", label: "language model", profile: "ai", healthUrl: "http://portal:3000/ai-health" },
];

export interface Config {
  publicHost: string;
  publicPort: number;
  internalHost: string;
  internalPort: number;
  presenterOrigin: string;
  /** mail: Fjordpost Mail on the gateway's MAIL_PORT, which a victim-mail fence opens in the Victim pane. */
  origins: Record<"shop" | "portal" | "intranet" | "terminal" | "collector" | "mail", string>;
  contentDir: string;
  targetsDir: string;
  resetterUrl: string;
  keysUrl: string;
  /** The victim bot's API on `nordvik`. */
  victimUrl: string;
  /** The victim bot's own address (its API's host): the only source the intake takes `victim` events from. */
  victimSource: string;
  /** The attacker's terminal (ttyd) on `front`, probed as the `attacker` entry of /api/status. */
  attackerHealthUrl: string;
  version: string;
  services: ServiceInfo[];
  /** Services behind a Compose profile, probed on /api/status and by the lessons that need them. */
  optional: OptionalService[];
  /** Containers "Reset everything" restarts too, after every service above (none is a lesson's target). */
  resetAllAlso: string[];
}

function port(env: Record<string, string | undefined>, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${key} must be a port number, got "${raw}"`);
  return n;
}

/** `rootPackageJson` is the path to the repo's root package.json (the version and the repo root come from it). */
export function loadConfig(env: Record<string, string | undefined>, rootPackageJson: string): Config {
  const root = dirname(rootPackageJson);
  const version = (JSON.parse(readFileSync(rootPackageJson, "utf8")) as { version: string }).version;
  const origin = (key: string, fallback: number) => `http://127.0.0.1:${port(env, key, fallback)}`;
  const victimUrl = env["VICTIM_URL"] || "http://10.68.0.14:7002";
  return {
    publicHost: env["PUBLIC_HOST"] || "127.0.0.1",
    publicPort: port(env, "PUBLIC_PORT", 8080),
    internalHost: env["INTERNAL_HOST"] || "127.0.0.1",
    internalPort: port(env, "INTERNAL_PORT", 8079),
    presenterOrigin: origin("PRESENTER_PORT", 8080),
    origins: {
      shop: origin("SHOP_PORT", 8081),
      portal: origin("PORTAL_PORT", 8082),
      intranet: origin("INTRANET_PORT", 8083),
      terminal: origin("TERMINAL_PORT", 8090),
      collector: origin("COLLECTOR_PORT", 8091),
      mail: origin("MAIL_PORT", 8092),
    },
    contentDir: resolve(root, env["CONTENT_DIR"] || "content"),
    targetsDir: resolve(root, env["TARGETS_DIR"] || "targets"),
    resetterUrl: env["RESETTER_URL"] || "http://10.66.0.20:7000",
    keysUrl: env["KEYS_URL"] || "http://10.67.0.20:7001",
    victimUrl,
    victimSource: new URL(victimUrl).hostname,
    attackerHealthUrl: env["ATTACKER_HEALTH_URL"] || "http://10.67.0.20:7681/",
    version,
    // The reset targets of one lesson. The victim bot is not one: only "Reset everything" restarts it
    // (resetAllAlso), last, after the shop it visits. The mail catcher restarts with the portal, whose
    // emails it holds (an empty mailbox after the portal's Reset), so Reset everything covers it too.
    // So do the A10 services (R11: Redis with the service notice, Ops, the metadata and partner stand-ins
    // and the fetch worker). The resetter restarts a named list in request order, so the order of
    // resetWith is the restart order: the database and the cache before what reads them (Redis before Ops),
    // the stand-ins before the worker, and the worker before the portal itself (the presenter appends it).
    services: [
      { name: "shop", label: "shop", healthUrl: "http://shop:3000/healthz", resetWith: ["mysql", "mongo"] },
      { name: "portal", label: "customer portal", healthUrl: "http://portal:3000/healthz", resetWith: ["postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher"] },
      { name: "intranet", label: "intranet", healthUrl: "http://intranet:8080/healthz.php", resetWith: [] },
    ],
    optional: OPTIONAL_SERVICES.map((o) => ({ ...o })),
    resetAllAlso: ["victim"],
  };
}
