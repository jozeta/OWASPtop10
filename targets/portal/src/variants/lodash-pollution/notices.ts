// The settings service's `third-party-notices.txt`: the licence attribution a build publishes for the libraries it
// ships (like Angular's `3rdpartylicenses.txt`), one block per package: `<name> <version>`, its licence, its notice.
// It is where a scanner reads the version from (R2: vulncheck.py's `^lodash <version>` extractor). Ordinary, safe
// code; the version is the installed package's own, read from its package.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface Notice {
  name: string;
  version: string;
  license: string;
  text: string;
}

/** The notices file: each package's block, a blank line between them. */
export const noticesText = (notices: readonly Notice[]): string => notices.map((n) => `${n.name} ${n.version}\n${n.license}\n\n${n.text.trim()}\n`).join("\n");

/** The lodash installed in `dir` (a mode's `/opt/lodash/<mode>`): its package.json's version and licence, and its LICENSE file. */
export function lodashNotice(dir: string): Notice {
  const pkg = join(dir, "node_modules", "lodash");
  const meta = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as { version?: unknown; license?: unknown };
  if (typeof meta.version !== "string" || !/^\d+\.\d+\.\d+$/.test(meta.version)) throw new Error(`${pkg}: no version in package.json`);
  return { name: "lodash", version: meta.version, license: typeof meta.license === "string" ? meta.license : "MIT", text: readFileSync(join(pkg, "LICENSE"), "utf8") };
}
