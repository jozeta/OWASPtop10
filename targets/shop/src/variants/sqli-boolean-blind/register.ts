import type { Pool } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import { FIELD_USER, registerPage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** True when a user with this name exists. An error counts as "not taken", so the page stays blind. */
export type Taken = (db: Pool, name: string, deps: ShopDeps) => Promise<boolean>;

/** This variant's modes differ only in `taken`; the sign-up page is the same in all three. */
export function registerRouter(deps: ShopDeps, taken: Taken) {
  const sf = createStorefront(deps, { links: [{ href: "/register", label: "Sign up" }] });
  sf.router.get("/register", async (req, res) => {
    const raw = req.query[FIELD_USER];
    const name = typeof raw === "string" ? raw : "";
    const answer = name === "" ? undefined : await taken(deps.db, name, deps);
    res.type("html").setHeader("cache-control", "no-store").send(registerPage(sf.nav(req), name, answer));
  });
  return sf.router;
}
