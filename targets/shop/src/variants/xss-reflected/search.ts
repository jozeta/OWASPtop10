import express from "express";
import { createStorefront } from "../../storefront.ts";
import { Safe, html, resultsList, searchPage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** What a mode puts on the page for the search term: the heading text and the script that follows the results. */
export type RenderTerm = (q: string) => { heading: Safe; script: Safe };

const SQL = "SELECT name, price_sek, description FROM products WHERE name LIKE CONCAT('%', ?, '%') ORDER BY name LIMIT 6";
const ANALYTICS = new Safe('<script src="/static/analytics.js" defer></script>');

/**
 * The search page and its analytics endpoint. The products are found with a bound query in every
 * mode; the modes differ only in how the term is written into the page (`renderTerm`) and in the
 * page's Content-Security-Policy (`csp`).
 */
export function reflectedRouter(deps: ShopDeps, renderTerm: RenderTerm, csp?: string) {
  const sf = createStorefront(deps, { links: [{ href: "/search", label: "Search" }], ...(csp !== undefined ? { csp } : {}) });
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  sf.router.get("/search", async (req, res) => {
    const rawQ = req.query["q"];
    const q = typeof rawQ === "string" ? rawQ : "";
    let term: { heading: Safe; script: Safe } | undefined;
    let content: ReturnType<typeof resultsList> | string = "";
    if (q !== "") {
      note(`search term: ${q}`);
      const [rows] = await deps.db.execute(SQL, [q]);
      const found = rows as Array<{ name: string; price_sek: number; description: string }>;
      content = found.length === 0 ? "No products match." : resultsList(found, 1, found.length);
      const t = renderTerm(q);
      term = { heading: html`<h1>${t.heading}</h1>`, script: html`${t.script}${ANALYTICS}` };
    }
    res.type("html").setHeader("cache-control", "no-store").send(searchPage(sf.nav(req), q, content, term));
  });

  // The page's script reports the search term here (the shop's own search analytics).
  sf.router.post("/analytics", express.text({ limit: "1kb" }), (req, res) => {
    const body: unknown = req.body;
    note(`search analytics: "${typeof body === "string" ? body : ""}"`);
    res.status(204).end();
  });
  return sf.router;
}
