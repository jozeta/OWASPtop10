import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInternalApp, createPublicApp } from "./app.ts";
import type { Deps } from "./app.ts";
import { loadConfig } from "./config.ts";
import { ContentError } from "./content/parse.ts";
import { CHAINS_DIR, loadCatalog } from "./content/load.ts";
import { loadChains } from "./content/chains.ts";
import { checkServices, presenterProbes } from "./health.ts";
import { createVictimClient } from "./victim.ts";
import { createResetClient } from "./reset.ts";
import { createKeysClient } from "./terminal.ts";
import { TraceStore } from "./trace/store.ts";

const rootPackageJson = fileURLToPath(new URL("../../package.json", import.meta.url));
const config = loadConfig(process.env, rootPackageJson);

let catalog;
let chains;
try {
  catalog = await loadCatalog(config.contentDir, { collector: new URL(config.origins.collector).host }, undefined, config.optional.map((o) => o.name));
  chains = await loadChains(join(config.contentDir, CHAINS_DIR), catalog);
} catch (err) {
  if (err instanceof ContentError) {
    console.error(`Lesson content is invalid: ${err.message}`);
    process.exit(1);
  }
  throw err;
}

const deps: Deps = {
  config,
  catalog,
  chains,
  traces: new TraceStore(),
  health: (names) => checkServices(presenterProbes(config, names)),
  reset: createResetClient(config.resetterUrl, config.services, catalog, fetch, { alsoOnAll: config.resetAllAlso, alsoHealth: presenterProbes(config, config.resetAllAlso), optional: config.optional }),
  keys: createKeysClient(config.keysUrl),
  runVictim: createVictimClient(config.victimUrl),
};

createPublicApp(deps).listen(config.publicPort, config.publicHost, () => console.log(`Presenter on ${config.publicHost}:${config.publicPort} (${config.presenterOrigin})`));
createInternalApp(deps).listen(config.internalPort, config.internalHost, () => console.log(`Trace intake on ${config.internalHost}:${config.internalPort}`));
