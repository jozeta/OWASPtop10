import type { Request } from "express";
import type { Pool } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import type { StorefrontOptions } from "../../storefront.ts";
import { RESULTS_PER_PAGE, resultsList, searchPage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** A result row; after an injected UNION any column can hold any value. */
export interface Row {
  name: unknown;
  price_sek: unknown;
  description: unknown;
}
/** `req` is the search's request, for a lesson that mounts this search and needs to know who asked (A09). */
export type Search = (db: Pool, q: string, deps: ShopDeps, req?: Request) => Promise<Row[] | "error">;

/**
 * This variant's modes differ only in `search`; the search page is the same in all three. `extra` lets
 * another lesson that mounts this search (A02's password lessons) pass its own sign-in to the storefront and a
 * larger `perPage`, so a dump of nine rows shows on one page.
 */
export function searchRouter(deps: ShopDeps, search: Search, extra: StorefrontOptions = {}, perPage = RESULTS_PER_PAGE) {
  const sf = createStorefront(deps, { links: [{ href: "/search", label: "Search" }], ...extra });
  sf.router.get("/search", async (req, res) => {
    const rawQ = req.query["q"];
    const q = typeof rawQ === "string" ? rawQ : "";
    const rawPage = Number(req.query["page"]);
    const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
    let content: ReturnType<typeof resultsList> | string = "";
    if (q !== "") {
      const rows = await search(deps.db, q, deps, req);
      if (rows === "error") content = "Search is unavailable right now.";
      else if (rows.length === 0) content = "No products match.";
      else {
        const start = (page - 1) * perPage;
        const next = start + perPage < rows.length ? `search?q=${encodeURIComponent(q)}&page=${page + 1}` : undefined;
        content = rows.length > start ? resultsList(rows.slice(start), page, rows.length, next, perPage) : "No more results.";
      }
    }
    res.type("html").setHeader("cache-control", "no-store").send(searchPage(sf.nav(req), q, content));
  });
  return sf.router;
}
