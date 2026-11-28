import type { Pool } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import { trackPage } from "../../views.ts";
import type { Order } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

export type LookupResult = { kind: "found"; order: Order } | { kind: "none" } | { kind: "error"; shown: string; generic?: true };
export type Lookup = (db: Pool, order: string, deps: ShopDeps) => Promise<LookupResult>;

/** This variant's modes differ only in `lookup`; "Track your order" is the same page in all three. */
export function trackRouter(deps: ShopDeps, lookup: Lookup) {
  const sf = createStorefront(deps, { links: [{ href: "/track", label: "Track order" }] });
  sf.router.get("/track", async (req, res) => {
    const raw = req.query["order"];
    const order = typeof raw === "string" ? raw : undefined;
    const result = order === undefined || order === "" ? undefined : await lookup(deps.db, order, deps);
    res.type("html").setHeader("cache-control", "no-store").send(trackPage(sf.nav(req), order ?? "", result));
  });
  return sf.router;
}
