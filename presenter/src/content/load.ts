import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LABS, checkLabs } from "../catalog/labs.ts";
import type { Category, Lab } from "../catalog/labs.ts";
import { categoryCode, categoryLabel } from "../../shared/category-label.ts";
import { ContentError, parseVariant } from "./parse.ts";
import type { LessonVars, Variant } from "./parse.ts";

export interface CatalogEntry extends Category {
  /** The lab that owns the category. */
  labId: string;
  /** Its lab's `listedAs` and `groupingLabel`, so views need no lab lookup (a fixture's labs aren't in LABS). */
  listedAs: string;
  groupingLabel: string;
  /** The lessons whose home this is (its own folder): every one-per-lesson lookup iterates these. */
  variants: Variant[];
  /** The category page's list: its `lessons` resolved to their home's Variant objects, else `variants`. */
  shown: Variant[];
  /** The id as people read it (`A01:2025`, `A01`). */
  label: string;
  /** The full OWASP code in the lab's year (`A10:2021`, `A01:2025`). */
  code: string;
  /** It has lessons to show. */
  live: boolean;
}

/** Where the lessons lists' ContentErrors point: the labs registry. */
const CATALOG_FILE = "presenter/src/catalog/labs.ts";

/**
 * Every other lab's listing of a lesson: the entries outside the lab of its home category whose page lists it, in
 * catalog (lab) order. `[]` for an unknown id.
 */
export function listingsOf(catalog: CatalogEntry[], lessonId: string): CatalogEntry[] {
  const home = catalog.find((c) => c.variants.some((v) => v.meta.id === lessonId));
  if (!home) return [];
  return catalog.filter((c) => c.labId !== home.labId && c.shown.some((v) => v.meta.id === lessonId));
}

/** The entry of lab `labId` whose page lists the lesson, if any. */
export function listingIn(catalog: CatalogEntry[], labId: string, lessonId: string): CatalogEntry | undefined {
  return catalog.find((c) => c.labId === labId && c.shown.some((v) => v.meta.id === lessonId));
}

/** The folder of content/ that holds the breach chains (content/chains.ts), not a category: loadCatalog skips it. */
export const CHAINS_DIR = "chains";

/** A folder's entry names, sorted; a missing folder has none. */
export async function listDir(dir: string): Promise<string[]> {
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
 * otherwise never be shown. The `chains` folder holds the breach chains (loadChains), not lessons. `needsAllowed`: the optional services a lesson may name in `needs:` (the config's).
 */
export async function loadCatalog(contentDir: string, vars: LessonVars, labs: readonly Lab[] = LABS, needsAllowed?: readonly string[]): Promise<CatalogEntry[]> {
  checkLabs(labs);
  for (const lab of labs) {
    if (lab.categories.some((c) => c.id === CHAINS_DIR)) throw new ContentError(CATALOG_FILE, `lab "${lab.id}": "${CHAINS_DIR}" is the breach chains' folder, not a category id`);
  }
  const known = labs.flatMap((l) => l.categories.map((c) => c.id));
  const dirEntries = await readdir(contentDir, { withFileTypes: true }).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new ContentError(contentDir, "the content directory does not exist");
    throw err;
  });
  const folders = dirEntries.filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== CHAINS_DIR).map((d) => d.name);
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
      entries.push({ ...category, labId: lab.id, listedAs: lab.listedAs, groupingLabel: lab.groupingLabel, variants, shown: variants, label: categoryLabel(category.id), code: categoryCode(category.id, lab.year), live: false });
    }
  }
  // Second pass: a `lessons` list cross-lists lessons by id, as the same Variant objects as their homes'.
  const byId = new Map(entries.flatMap((e) => e.variants.map((v) => [v.meta.id, v] as const)));
  for (const lab of labs) {
    const listedIn = new Map<string, string>();
    for (const entry of entries.filter((e) => e.labId === lab.id)) {
      if (entry.lessons) {
        const shown: Variant[] = [];
        for (const id of entry.lessons) {
          const variant = byId.get(id);
          if (!variant) throw new ContentError(CATALOG_FILE, `unknown lesson "${id}" in ${entry.id}'s lessons`);
          shown.push(variant);
        }
        for (const own of entry.variants) {
          if (!entry.lessons.includes(own.meta.id)) {
            throw new ContentError(CATALOG_FILE, `lesson "${own.meta.id}" is in content/${entry.id} but not in its category's lessons`);
          }
        }
        entry.shown = shown;
      }
      for (const v of entry.shown) {
        const other = listedIn.get(v.meta.id);
        if (other !== undefined) throw new ContentError(CATALOG_FILE, `lesson "${v.meta.id}" is listed twice in lab ${lab.id}: ${other} and ${entry.id}`);
        listedIn.set(v.meta.id, entry.id);
      }
      entry.live = entry.shown.length > 0;
    }
  }
  return entries;
}
