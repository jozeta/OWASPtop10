// Fixed: Nordvik's packages live in Nordvik's own scope, @nordvik, which the internal registry serves from its own
// storage only (no public uplink), and npm ci installs exactly the lockfile's versions, each checked against its
// integrity hash.
import { readFileSync } from "node:fs";
import type { BuildRecipe } from "./index.ts";

export const recipe: BuildRecipe = {
  packageJson: {
    name: "invoice-export",
    version: "1.0.0",
    private: true,
    dependencies: {
      "@nordvik/pdf-utils": "1.2.0",
    },
  },
  npmrc: "registry=http://10.70.0.20:4873/\n@nordvik:registry=http://10.70.0.20:4873/\n",
  command: ["npm", "ci"],
  lockfile: readFileSync(new URL("../../../locks/fixed/package-lock.json", import.meta.url), "utf8"),
};
