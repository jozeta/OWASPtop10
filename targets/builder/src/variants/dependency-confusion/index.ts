// The dependency-confusion lesson's three recipes, by mode (R6): the project the build server builds for IT's Deploy
// page, Nordvik's `invoice-export`, as each mode's team wrote it. The build itself is the same in every mode
// (build.ts): the recipe's files in a fresh folder, its npm command with every install script's output in the log, then
// the installed tree.
import { recipe as fixed } from "./fixed.ts";
import { recipe as naive } from "./naive.ts";
import { recipe as vulnerable } from "./vulnerable.ts";

export interface BuildRecipe {
  /** The project's package.json. */
  packageJson: Readonly<Record<string, unknown>>;
  /** The project's .npmrc: which registry npm asks, for which names. */
  npmrc: string;
  /** The install command. */
  command: readonly string[];
  /** The project's package-lock.json, when it has one. */
  lockfile?: string;
}

export const MODES = ["vulnerable", "naive", "fixed"] as const;
export type Mode = (typeof MODES)[number];
export const isMode = (m: string): m is Mode => (MODES as readonly string[]).includes(m);

export const RECIPES: Readonly<Record<Mode, BuildRecipe>> = { vulnerable, naive, fixed };

/** The files a build starts from. */
export function filesOf(r: BuildRecipe): Record<string, string> {
  const files: Record<string, string> = { "package.json": `${JSON.stringify(r.packageJson, null, 2)}\n`, ".npmrc": r.npmrc };
  if (r.lockfile !== undefined) files["package-lock.json"] = r.lockfile;
  return files;
}

/** The build's steps: the install, with each install script's output in the log as a CI log has it, then what got installed. */
export function stepsOf(r: BuildRecipe): string[][] {
  return [[...r.command, "--foreground-scripts"], ["npm", "ls", "--all"]];
}
