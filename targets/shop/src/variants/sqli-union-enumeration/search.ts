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
export type Search = (db: Pool, q: string, deps: ShopDeps) => Promise<Row[] | "error">;

/**
 * This variant's modes differ only in `search`; the search page is the same in all three. `extra` lets
 * another lesson that mounts this search (A02's password lessons) pass its own sign-in to the storefront.
 */
export function searchRouter(deps: ShopDeps, search: Search, extra: StorefrontOptions = {}) {
  const sf = createStorefront(deps, { links: [{ href: "/search", label: "Search" }], ...extra });
  sf.router.get("/search", async (req, res) => {
    const rawQ = req.query["q"];
    const q = typeof rawQ === "string" ? rawQ : "";
    const rawPage = Number(req.query["page"]);
    const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
    let content: ReturnType<typeof resultsList> | string = "";
    if (q !== "") {
      const rows = await search(deps.db, q, deps);
      if (rows === "error") content = "Search is unavailable right now.";
      else if (rows.length === 0) content = "No products match.";
      else {
        const start = (page - 1) * RESULTS_PER_PAGE;
        const next = start + RESULTS_PER_PAGE < rows.length ? `search?q=${encodeURIComponent(q)}&page=${page + 1}` : undefined;
        content = rows.length > start ? resultsList(rows.slice(start), page, rows.length, next) : "No more results.";
      }
    }
    res.type("html").setHeader("cache-control", "no-store").send(searchPage(sf.nav(req), q, content));
  });
  return sf.router;
}
