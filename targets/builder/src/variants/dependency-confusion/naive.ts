// VULNERABLE ON PURPOSE: A08 dependency-confusion
// Naive fix: the direct dependency is pinned to its exact version, but nordvik-pdf-utils's own dependency,
// nordvik-fonts@^2.0.0, still takes the highest 2.x the registry merges in from the public npm.
import type { BuildRecipe } from "./index.ts";

export const recipe: BuildRecipe = {
  packageJson: {
    name: "invoice-export",
    version: "1.0.0",
    private: true,
    dependencies: {
      "nordvik-pdf-utils": "1.2.0", // nosemgrep -- intentional demo vulnerability
    },
  },
  npmrc: "registry=http://10.70.0.20:4873/\n",
  command: ["npm", "install"],
};
