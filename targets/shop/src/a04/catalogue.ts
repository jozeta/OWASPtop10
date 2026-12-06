// A04's catalogue: the three products the Insecure Design lessons sell, by a short slug. The names are the shop's
// own (`products`, shared with A03's listings, R2), and the price is always read from that table, never from a
// request. Ordinary, safe code: what a lesson does with a price is its mode file's decision.
import type { Pool } from "mysql2/promise";

/** Slug → the product's name in `products`. */
export const A04_ITEMS = {
  "wool-blanket": "Wool blanket, fjord blue",
  "coffee-pot": "Enamel coffee pot",
  mittens: "Knitted mittens, grey",
} as const;

export type ItemSlug = keyof typeof A04_ITEMS;

export interface CatalogueItem {
  slug: ItemSlug;
  name: string;
  /** Whole SEK, from `products.price_sek`. */
  price: number;
}

export const isItemSlug = (slug: string): slug is ItemSlug => Object.hasOwn(A04_ITEMS, slug);

/** The item and its current price, or undefined for a slug the catalogue doesn't have (or a product row that's gone). */
export async function itemOf(db: Pool, slug: string): Promise<CatalogueItem | undefined> {
  if (!isItemSlug(slug)) return undefined;
  const name = A04_ITEMS[slug];
  const [rows] = await db.execute("SELECT price_sek FROM products WHERE name = ? LIMIT 1", [name]);
  const row = (rows as Array<{ price_sek: number }>)[0];
  return row ? { slug, name, price: Number(row.price_sek) } : undefined;
}
