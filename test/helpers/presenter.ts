import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { Express } from "express";
import { loadConfig } from "../../presenter/src/config.ts";
import type { Config } from "../../presenter/src/config.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { LABS } from "../../presenter/src/catalog/labs.ts";
import { TraceStore } from "../../presenter/src/trace/store.ts";
import type { Deps } from "../../presenter/src/app.ts";
import type { createKeysClient } from "../../presenter/src/terminal.ts";

export const ROOT_PACKAGE_JSON = new URL("../../package.json", import.meta.url).pathname;
/** The lesson placeholders the unit tests load content with. */
export const VARS = { collector: "127.0.0.1:8091" };
export const FIXTURE_CONTENT = new URL("../fixtures/content", import.meta.url).pathname;
/** The labs a fixture catalog loads with: a lab with lessons lists names real lessons that fixtures don't have. */
export const FIXTURE_LABS = LABS.filter((l) => !l.categories.some((c) => c.lessons));

type KeysClient = ReturnType<typeof createKeysClient>;

/** A keys-client double that accepts everything; override what a test watches. */
export function noKeys(over: Partial<KeysClient> = {}): KeysClient {
  return { send: async () => {}, type: async () => ({ running: false }), stop: async () => {}, clear: async () => {}, screen: async () => "", ...over };
}

export async function makeDeps(over: Partial<Deps> & { env?: Record<string, string>; targetsDir?: string } = {}): Promise<Deps> {
  const { env, targetsDir, ...depsOver } = over;
  const config: Config = { ...loadConfig(env ?? {}, ROOT_PACKAGE_JSON), contentDir: FIXTURE_CONTENT };
  if (targetsDir) config.targetsDir = targetsDir;
  return {
    config,
    catalog: await loadCatalog(FIXTURE_CONTENT, VARS, FIXTURE_LABS),
    traces: new TraceStore(),
    health: async () => ({ shop: true, portal: true, intranet: true }),
    reset: async () => ({ restarted: [] }),
    keys: noKeys(),
    runVictim: async () => ({ ok: true, log: [] }),
    ...depsOver,
  };
}

export interface Running {
  base: string;
  close: () => Promise<void>;
}

export async function listen(app: Express): Promise<Running> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
