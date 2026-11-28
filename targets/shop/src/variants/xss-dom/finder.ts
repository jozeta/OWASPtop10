import type { RequestHandler, Router } from "express";
import { createStorefront } from "../../storefront.ts";
import { storesPage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

export const STORES = [
  { city: "Bergen", address: "Torgallmenningen 8" },
  { city: "Oslo", address: "Karl Johans gate 31" },
  { city: "Stockholm", address: "Drottninggatan 44" },
  { city: "Göteborg", address: "Kungsgatan 12" },
  { city: "Uppsala", address: "Drottninggatan 7" },
  { city: "Tromsø", address: "Storgata 52" },
];

/**
 * The store finder's script. Everything here is safe and shared by the three modes except the
 * `render` statement, which writes the "Stores near <city>" line: it runs with `near` (the line's
 * element) and `city` (what the address says) in scope. The city comes from `?city=` (the form) or
 * `#city=` (a shareable link; the browser never sends the part after `#`), and the list of stores
 * is built with `textContent`.
 */
export function storesScript(render: string): string {
  return `(() => {
  const STORES = ${JSON.stringify(STORES)};
  const near = document.querySelector(".stores-near");
  const list = document.querySelector(".store-list");
  const show = () => {
    const city = new URLSearchParams(location.search).get("city") ?? new URLSearchParams(location.hash.slice(1)).get("city") ?? "";
    if (city === "") near.textContent = "";
    else {
      ${render}
    }
    const wanted = STORES.filter((s) => s.city.toLowerCase() === city.trim().toLowerCase());
    list.replaceChildren(...(wanted.length > 0 ? wanted : STORES).map((s) => {
      const li = document.createElement("li");
      li.textContent = s.city + ", " + s.address;
      return li;
    }));
  };
  show();
  window.addEventListener("hashchange", show);
})();
`;
}

export interface FinderOptions {
  /** A Content-Security-Policy for every page of this mode. */
  csp?: string;
  /** Runs before the finder page (the naive mode's "security filter"). */
  filter?: RequestHandler;
}

/** The store finder: its page and its script. The modes differ in the script's render statement, the filter and the CSP. */
export function finderRouter(deps: ShopDeps, script: string, opts: FinderOptions = {}): Router {
  const sf = createStorefront(deps, { links: [{ href: "/stores", label: "Stores" }], ...(opts.csp !== undefined ? { csp: opts.csp } : {}) });
  const pass: RequestHandler = (_req, _res, next) => next();
  sf.router.get("/stores", opts.filter ?? pass, (req, res) => {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `store finder opened: ${sf.base}${req.path}` });
    res.type("html").setHeader("cache-control", "no-store").send(storesPage(sf.nav(req), "stores.js"));
  });
  sf.router.get("/stores.js", (_req, res) => {
    res.type("text/javascript").send(script);
  });
  return sf.router;
}
