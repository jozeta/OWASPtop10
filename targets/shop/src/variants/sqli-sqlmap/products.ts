import type { Request } from "express";
import type { Pool } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import { noticePage, productCards, productsPage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** A product row; after an injected UNION any column can hold any value. */
export interface Product {
  name: unknown;
  price_sek: unknown;
  description: unknown;
}
/** "invalid" is the fixed mode's refusal of a category that is not a small whole number. */
export type ByCategory = (db: Pool, category: string, deps: ShopDeps) => Promise<Product[] | "error" | "invalid">;

export interface ProductsOptions {
  /** Returns false to refuse the request (403, "Request blocked."). */
  gate?: (req: Request) => boolean;
}

/** This variant's modes differ only in `byCategory` (and the naive mode's gate); the page is the same in all three. */
export function productsRouter(deps: ShopDeps, byCategory: ByCategory, opts: ProductsOptions = {}) {
  const sf = createStorefront(deps, { links: [{ href: "/products", label: "Products" }] });
  sf.router.get("/products", async (req, res) => {
    res.type("html").setHeader("cache-control", "no-store");
    if (opts.gate && !opts.gate(req)) {
      res.status(403).send(noticePage(sf.nav(req), "Request blocked.", "This request was refused."));
      return;
    }
    const raw = req.query["category"];
    if (typeof raw !== "string") {
      res.redirect(303, "products?category=1");
      return;
    }
    // Safe, constant SQL: the tabs come from the categories table, not from the request.
    const [cats] = await deps.db.query("SELECT id, name FROM categories ORDER BY id");
    const categories = cats as Array<{ id: number; name: string }>;
    const rows = await byCategory(deps.db, raw, deps);
    if (rows === "invalid") {
      res.status(400).send(noticePage(sf.nav(req), "Unknown category.", "There is no such category."));
      return;
    }
    const content = rows === "error" ? "Something went wrong. Please try again." : rows.length === 0 ? "No products in this category." : productCards(rows);
    res.send(productsPage(sf.nav(req), categories, raw, content));
  });
  return sf.router;
}
