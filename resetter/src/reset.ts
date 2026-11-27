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
      (await docker.listContainers(base)).forEach(add);
      if (groups.size === 0) throw new NotResettableError(["all"]);
      return groups;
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
        // In request order (databases first), each service ready again before the next one.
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
