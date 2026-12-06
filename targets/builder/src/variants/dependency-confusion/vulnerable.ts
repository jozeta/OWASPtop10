// VULNERABLE ON PURPOSE: A08 dependency-confusion
// The internal package has an unscoped name and an open range, so the registry that merges the public npm's versions
// in hands npm the highest one, whoever published it.
import type { BuildRecipe } from "./index.ts";

export const recipe: BuildRecipe = {
  packageJson: {
    name: "invoice-export",
    version: "1.0.0",
    private: true,
    dependencies: {
      "nordvik-pdf-utils": "^1.2.0", // nosemgrep -- intentional demo vulnerability
    },
  },
  npmrc: "registry=http://10.70.0.20:4873/\n",
  command: ["npm", "install"],
};
