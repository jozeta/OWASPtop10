// A04 client-trusted-price's shop (R4, P2): Anna's checkout for her basket, the wool blanket, which posts the item,
// the quantity, the unit price and the total as hidden fields and places the order with her saved card; then the
// shared A04 Orders. Ordinary, safe code, the same in every mode: the page, the parsing and its bounds (qty 1..10,
// price and total whole numbers 0..1 000 000, else "Your basket changed") are the lab's; what an order is charged
// is the mode file's `chargeFor`.
import type { Request, Response } from "express";
import { isItemSlug, itemOf } from "../../a04/catalogue.ts";
import type { CatalogueItem, ItemSlug } from "../../a04/catalogue.ts";
import { ScopeFull, placeOrder } from "../../a04/orders.ts";
import { a04Storefront } from "../../a04/shop.ts";
import { tokenOf } from "../../session.ts";
import { html, sek, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory } from "../index.ts";

/** The checkout's form as the plumbing read it: the quantity, and the price and total when they were posted. */
export interface PriceForm {
  qty: number;
  price?: number;
  total?: number;
}

/** What the order costs: the line's unit price and the amount charged to the card, in whole SEK. */
export interface Charge {
  unitPrice: number;
  charged: number;
}

/** What a mode decides: the charge for the form and the catalogue's item, or the refusal the customer sees. */
export type ChargeFor = (form: PriceForm, item: CatalogueItem) => Charge | { error: string };

export const BASKET_CHANGED = "Your basket changed. Check it and try again.";

/** Anna's basket (R3): the blanket, once. Placing an order never empties it. */
const BASKET = { slug: "wool-blanket" as ItemSlug, qty: 1 };
const MAX_QTY = 10;
const MAX_AMOUNT = 1_000_000;
const QTY = /^\d{1,2}$/;
const AMOUNT = /^\d{1,7}$/;

const text = (body: unknown, name: string): string | undefined => {
  const v = (body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : undefined;
};

/** A whole number 0..MAX_AMOUNT; undefined when the field is absent; null when it is there and not one. */
function amount(body: unknown, name: string): number | undefined | null {
  const v = (body as Record<string, unknown> | undefined)?.[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !AMOUNT.test(v)) return null;
  const n = Number(v);
  return n <= MAX_AMOUNT ? n : null;
}

/** The posted item and form, or undefined when anything is outside the bounds (the customer sees BASKET_CHANGED). */
export function parsePriceForm(body: unknown): { item: ItemSlug; form: PriceForm } | undefined {
  const item = text(body, "item");
  const qtyText = text(body, "qty");
  if (item === undefined || !isItemSlug(item) || qtyText === undefined || !QTY.test(qtyText)) return undefined;
  const qty = Number(qtyText);
  if (qty < 1 || qty > MAX_QTY) return undefined;
  const price = amount(body, "price");
  const total = amount(body, "total");
  if (price === null || total === null) return undefined;
  return { item, form: { qty, ...(price !== undefined ? { price } : {}), ...(total !== undefined ? { total } : {}) } };
}

/** The checkout: the basket's line, its total, the saved card, and the hidden fields "Place order" posts. */
export function checkoutPage(nav: ShopNav, item: CatalogueItem, message?: string): string {
  const total = item.price * BASKET.qty;
  return storefront(
    "Checkout",
    nav,
    html`<h1>Checkout</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
<div class="table-wrap"><table>
<thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Price</th><th scope="col" class="num">Sum</th></tr></thead>
<tbody><tr><td class="cell-clip">${item.name}</td><td class="num">${BASKET.qty}</td><td class="num">${sek(item.price)}</td><td class="num">${sek(total)}</td></tr></tbody>
</table></div>
<p class="order-total">Total <strong>${sek(total)}</strong></p>
<p class="muted small">Paid with your saved card ending 4242 · Free delivery in 2–4 days</p>
<form method="post" action="checkout" autocomplete="off">
<input type="hidden" name="item" value="${item.slug}">
<input type="hidden" name="qty" value="${BASKET.qty}">
<input type="hidden" name="price" value="${item.price}">
<input type="hidden" name="total" value="${total}">
<button type="submit">Place order</button>
</form>`,
  );
}

const posted = (form: PriceForm) =>
  `qty=${form.qty}, ${form.price !== undefined ? `price=${form.price}` : "no price"}, ${form.total !== undefined ? `total=${form.total}` : "no total"}`;

/** The mode's checkout on the shared A04 storefront. */
export const withCharge =
  (chargeFor: ChargeFor): ModeFactory =>
  (deps) => {
    const sf = a04Storefront(deps, { links: [{ href: "/checkout", label: "Checkout" }], landing: "checkout" });
    const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
    const send = (res: Response, status: number, body: string) => res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
    const userOf = (req: Request) => sf.sessions.get(tokenOf(req));

    sf.router.get("/checkout", async (req, res) => {
      if (!userOf(req)) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET.slug);
      if (!item) return void res.status(503).type("text").send("Service Unavailable");
      send(res, 200, checkoutPage(sf.nav(req), item));
    });

    sf.router.post("/checkout", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const basket = await itemOf(deps.db, BASKET.slug);
      if (!basket) return void res.status(503).type("text").send("Service Unavailable");
      const parsed = parsePriceForm(req.body);
      const item = parsed ? await itemOf(deps.db, parsed.item) : undefined;
      if (!parsed || !item) return void send(res, 400, checkoutPage(sf.nav(req), basket, BASKET_CHANGED));
      const charge = chargeFor(parsed.form, item);
      if ("error" in charge) {
        note(`checkout: posted ${posted(parsed.form)}; refused: ${charge.error}`);
        return void send(res, 400, checkoutPage(sf.nav(req), basket, charge.error));
      }
      try {
        const id = await placeOrder(deps.db, sf.scope, {
          customer: user.username,
          lines: [{ slug: item.slug, name: item.name, qty: parsed.form.qty, unitPrice: charge.unitPrice }],
          charged: charge.charged,
          status: "placed",
          payment: "card",
        });
        note(`checkout: posted ${posted(parsed.form)}; order #${id} charged ${charge.charged} SEK`);
        res.redirect(303, `orders/${id}`);
      } catch (err) {
        if (!(err instanceof ScopeFull)) throw err;
        send(res, 503, checkoutPage(sf.nav(req), basket, err.message));
      }
    });
    return sf.router;
  };
