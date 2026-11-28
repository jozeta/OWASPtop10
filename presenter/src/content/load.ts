import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CATEGORIES } from "../catalog/categories.ts";
import type { Category } from "../catalog/categories.ts";
import { ContentError, parseVariant } from "./parse.ts";
import type { LessonVars, Variant } from "./parse.ts";

export interface CatalogEntry extends Category {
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

/** Loads every lesson under `<contentDir>/<category>/<vulnerability>/<variant>.md`. */
export async function loadCatalog(contentDir: string, vars: LessonVars): Promise<CatalogEntry[]> {
  const seen = new Map<string, string>();
  const entries: CatalogEntry[] = [];
  for (const category of CATEGORIES) {
    const variants: Variant[] = [];
    for (const group of await listDir(join(contentDir, category.id))) {
      for (const name of await listDir(join(contentDir, category.id, group))) {
        if (!name.endsWith(".md")) continue;
        const file = join(contentDir, category.id, group, name);
        const variant = parseVariant(await readFile(file, "utf8"), file, vars);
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
    entries.push({ ...category, variants, live: variants.length > 0 });
  }
  return entries;
}
