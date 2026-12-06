// A04's lesson storefront: the shop's sign-in and account (createStorefront), plus the customer's Orders
// (`orders`) and each order's page (`orders/<id>`). Only the signed-in customer's own orders in this mode are shown:
// another customer's order number, or another mode's, is the shop's plain 404. Ordinary, safe code; a lesson adds
// its own routes to `router` and its own links before Orders.
import type { Request, Response } from "express";
import { createStorefront } from "../storefront.ts";
import type { Storefront } from "../storefront.ts";
import { tokenOf } from "../session.ts";
import type { Safe } from "../views.ts";
import type { ShopDeps } from "../variants/index.ts";
import { orderOf, orderPage, ordersOf, ordersPage } from "./orders.ts";
import type { A04Order } from "./orders.ts";

export interface A04StorefrontOptions {
  /** The lesson's own header links (relative to the mode's base, e.g. `/checkout`); Orders comes after them. */
  links: Array<{ href: string; label: string }>;
  /** Where a customer lands after signing in, relative to the mode's base (e.g. `checkout`). */
  landing: string;
  /** Markup after an order on its page (points-after-refund's return form), or undefined for none. */
  orderExtra?: (req: Request, order: A04Order) => Safe | undefined;
}

const ORDER_ID = /^[1-9]\d{0,8}$/;

/** The lesson's storefront for one mode, and its scope (`<variant>/<mode>`), which every A04 row carries. */
export function a04Storefront(deps: ShopDeps, opts: A04StorefrontOptions): Storefront & { scope: string } {
  const scope = `${deps.variant}/${deps.mode}`;
  const sf = createStorefront(deps, { links: [...opts.links, { href: "/orders", label: "Orders" }], landing: opts.landing });
  const send = (res: Response, body: string) => res.type("html").setHeader("cache-control", "no-store").send(body);

  sf.router.get("/orders", async (req, res) => {
    const user = sf.sessions.get(tokenOf(req));
    if (!user) return void res.redirect(303, `${sf.base}/login`);
    send(res, ordersPage(sf.nav(req), await ordersOf(deps.db, scope, user.username)));
  });

  sf.router.get("/orders/:id", async (req, res, next) => {
    const user = sf.sessions.get(tokenOf(req));
    if (!user) return void res.redirect(303, `${sf.base}/login`);
    const id = String(req.params["id"] ?? "");
    const order = ORDER_ID.test(id) ? await orderOf(deps.db, scope, user.username, Number(id)) : undefined;
    // Not this customer's order in this mode: the shop's own 404, as for any page it doesn't have.
    if (!order) return void next();
    send(res, orderPage(sf.nav(req), order, opts.orderExtra?.(req, order)));
  });

  return { ...sf, scope };
}
