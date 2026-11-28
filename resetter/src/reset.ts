// Restarts demo targets, one reset at a time. Only containers labelled `nordvik.resettable=true`
// AND belonging to this Compose project are ever looked up, so nothing else on the host
// (another project, the gateway, the presenter, the resetter itself) can be restarted.
import type { ContainerRef, DockerApi } from "./docker.ts";

export class NotResettableError extends Error {
  services: string[];
  constructor(services: string[]) {
    super(`not resettable: ${services.join(", ")}`);
    this.services = services;
  }
}

export class BusyError extends Error {
  constructor() {
    super("already resetting");
  }
}

export interface Resetter {
  reset(services: string[] | "all"): Promise<{ restarted: string[] }>;
  busy(): boolean;
}

export interface ResetterOptions {
  /** The Compose project this resetter belongs to (`com.docker.compose.project`). */
  project: string;
  /** How long one service may take to be running and healthy again. */
  readyTimeoutMs?: number;
  pollMs?: number;
}

/**
 * Orders `groups` so every service comes after the services it depends on (Compose's depends_on,
 * the same relationship as the presenter's resetWith: a database before the apps that use it).
 * Dependencies outside the set are ignored; a cycle falls back to list order, never dropping a service.
 */
function dependenciesFirst(groups: Map<string, string[]>, found: ContainerRef[]): Map<string, string[]> {
  const deps = new Map<string, Set<string>>();
  for (const c of found) for (const d of c.dependsOn ?? []) if (groups.has(d) && d !== c.service) deps.set(c.service, (deps.get(c.service) ?? new Set()).add(d));
  const ordered = new Map<string, string[]>();
  const visiting = new Set<string>();
  const visit = (service: string) => {
    if (ordered.has(service) || visiting.has(service)) return;
    visiting.add(service);
    for (const d of deps.get(service) ?? []) visit(d);
    visiting.delete(service);
    ordered.set(service, groups.get(service)!);
  };
  for (const service of groups.keys()) visit(service);
  return ordered;
}

export function createResetter(docker: DockerApi, opts: ResetterOptions): Resetter {
  if (!opts.project) throw new Error("the resetter needs its Compose project name");
  const base = ["nordvik.resettable=true", `com.docker.compose.project=${opts.project}`];
  const readyTimeoutMs = opts.readyTimeoutMs ?? 90_000;
  const pollMs = opts.pollMs ?? 1000;
  let running = false;

  async function resolve(services: string[] | "all"): Promise<Map<string, string[]>> {
    const groups = new Map<string, string[]>();
    const add = (c: ContainerRef) => groups.set(c.service, [...(groups.get(c.service) ?? []), c.id]);
    if (services === "all") {
      const found = await docker.listContainers(base);
      found.forEach(add);
      if (groups.size === 0) throw new NotResettableError(["all"]);
      return dependenciesFirst(groups, found);
    }
    const missing: string[] = [];
    for (const name of new Set(services)) {
      const found = (await docker.listContainers([...base, `com.docker.compose.service=${name}`])).filter((c) => c.service === name);
      if (found.length === 0) missing.push(name);
      found.forEach(add);
    }
    // Look everything up first: a request naming anything unresettable restarts nothing.
    if (missing.length > 0) throw new NotResettableError(missing);
    return groups;
  }

  async function waitReady(service: string, id: string): Promise<void> {
    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
      if (await docker.isReady(id)) return;
      if (Date.now() >= deadline) throw new Error(`${service} did not become ready within ${Math.round(readyTimeoutMs / 1000)} s`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  return {
    busy: () => running,
    async reset(services) {
      if (running) throw new BusyError();
      running = true;
      try {
        const groups = await resolve(services);
        // A list of names: in request order (the presenter sends databases first). "all": dependencies
        // first (see dependenciesFirst). Each service is ready again before the next one restarts.
        for (const [service, ids] of groups) {
          for (const id of ids) await docker.restart(id);
          for (const id of ids) await waitReady(service, id);
        }
        return { restarted: [...groups.keys()] };
      } finally {
        running = false;
      }
    },
  };
}
