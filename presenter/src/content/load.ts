import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LABS, checkLabs } from "../catalog/labs.ts";
import type { Category, Lab } from "../catalog/labs.ts";
import { ContentError, parseVariant } from "./parse.ts";
import type { LessonVars, Variant } from "./parse.ts";

export interface CatalogEntry extends Category {
  /** The lab that owns the category. */
  labId: string;
  variants: Variant[];
  live: boolean;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/**
 * Loads every lesson under `<contentDir>/<category>/<vulnerability>/<variant>.md`, for every
 * category of every lab. A category folder that no lab lists is an error: its lessons would
 * otherwise never be shown. `needsAllowed`: the optional services a lesson may name in `needs:` (the config's).
 */
export async function loadCatalog(contentDir: string, vars: LessonVars, labs: readonly Lab[] = LABS, needsAllowed?: readonly string[]): Promise<CatalogEntry[]> {
  checkLabs(labs);
  const known = labs.flatMap((l) => l.categories.map((c) => c.id));
  const dirEntries = await readdir(contentDir, { withFileTypes: true }).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new ContentError(contentDir, "the content directory does not exist");
    throw err;
  });
  const folders = dirEntries.filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name);
  for (const folder of folders) {
    if (!known.includes(folder)) {
      throw new ContentError(join(contentDir, folder), `category folder "${folder}" is in no lab (add it to a lab in presenter/src/catalog/labs.ts)`);
    }
  }
  const seen = new Map<string, string>();
  const entries: CatalogEntry[] = [];
  for (const lab of labs) {
    for (const category of lab.categories) {
      const variants: Variant[] = [];
      for (const group of await listDir(join(contentDir, category.id))) {
        for (const name of await listDir(join(contentDir, category.id, group))) {
          if (!name.endsWith(".md")) continue;
          const file = join(contentDir, category.id, group, name);
          const variant = parseVariant(await readFile(file, "utf8"), file, vars, known, needsAllowed);
          if (variant.meta.category !== category.id) {
            throw new ContentError(file, `category ${variant.meta.category} does not match folder ${category.id}`);
          }
          const other = seen.get(variant.meta.id);
          if (other) throw new ContentError(file, `duplicate id "${variant.meta.id}" (also in ${other})`);
          seen.set(variant.meta.id, file);
          variants.push(variant);
        }
      }
      // Array.prototype.sort is stable, and the loop above read the files in path order.
      variants.sort((a, b) => (a.meta.order ?? Infinity) - (b.meta.order ?? Infinity) || 0);
      entries.push({ ...category, labId: lab.id, variants, live: variants.length > 0 });
    }
  }
  return entries;
}
