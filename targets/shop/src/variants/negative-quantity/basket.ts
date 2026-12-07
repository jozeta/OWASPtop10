// A04 negative-quantity's shop (R5): Anna's basket, the wool blanket and the enamel coffee pot, each with a quantity
// field, and "Place order" with her saved card; the order's page is the confirmation (a total below 0 is refunded to
// her card), then the shared A04 Orders. Ordinary, safe code, the same in every mode: the page, the parsing and its
// bounds (each quantity a whole number -999..999, else "Enter a whole number."; a line of 0 is dropped) are the lab's;
// which quantities may be ordered is the mode file's `checkQuantities`.
import type { Request, Response } from "express";
import { itemOf } from "../../a04/catalogue.ts";
import type { CatalogueItem, ItemSlug } from "../../a04/catalogue.ts";
import { ScopeFull, money, placeOrder } from "../../a04/orders.ts";
import { a04Storefront } from "../../a04/shop.ts";
import { tokenOf } from "../../session.ts";
import { QUIET, html, storefront } from "../../views.ts";
import type { Safe, ShopNav } from "../../views.ts";
import type { ModeFactory } from "../index.ts";

/** One line of the order: the item, how many, and its catalogue price in whole SEK. */
export interface Line {
  slug: ItemSlug;
  name: string;
  qty: number;
  unitPrice: number;
}

/** What a mode decides: the refusal the customer sees, or null to place the order. */
export type CheckQuantities = (lines: Line[]) => string | null;

export const ENTER_WHOLE = "Enter a whole number.";
export const EMPTY_BASKET = "Choose at least one item.";

/** Anna's basket (R3): the blanket and the coffee pot, one each, with the field each quantity is typed into. */
export const BASKET: ReadonlyArray<{ slug: ItemSlug; field: string; qty: number }> = [
  { slug: "wool-blanket", field: "qty-blanket", qty: 1 },
  { slug: "coffee-pot", field: "qty-pot", qty: 1 },
];
const QTY = /^-?\d{1,3}$/;
/** A typed value shown again after a refusal is cut to this many characters. */
const TYPED_MAX = 16;

type Quantities = Partial<Record<ItemSlug, number>>;

const text = (body: unknown, name: string): string | undefined => {
  const v = (body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : undefined;
};

/** Each basket line's quantity as a whole number -999..999, or ENTER_WHOLE when any field is missing or not one. */
export function parseQuantities(body: unknown): Quantities | string {
  const out: Quantities = {};
  for (const { slug, field } of BASKET) {
    const v = text(body, field);
    if (v === undefined || !QTY.test(v)) return ENTER_WHOLE;
    out[slug] = Number(v);
  }
  return out;
}

/** The order's lines in the basket's order, priced from the catalogue; a quantity of 0 is no line. */
export function linesOf(qty: Quantities, items: CatalogueItem[]): Line[] {
  return items.flatMap((item) => {
    const n = qty[item.slug] ?? 0;
    return n === 0 ? [] : [{ slug: item.slug, name: item.name, qty: n, unitPrice: item.price }];
  });
}

/** The order's total: each line's quantity times its unit price. */
export const totalOf = (lines: Line[]): number => lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);

/** The basket: each item with its price, a quantity field and its sum, the total, "Place order" and the saved card (a refusal takes the saved card's line, so the page keeps its height). */
export function basketPage(nav: ShopNav, items: CatalogueItem[], refused?: { message: string; typed: Record<string, string> }): string {
  // Each line's quantity field, written out so its name is in the markup as the customer's browser gets it.
  const fields: Record<string, (value: string, label: string) => Safe> = {
    "qty-blanket": (value, label) => html`<input name="qty-blanket" value="${value}" type="text" inputmode="numeric" class="qty-input" ${QUIET} aria-label="Quantity, ${label}">`,
    "qty-pot": (value, label) => html`<input name="qty-pot" value="${value}" type="text" inputmode="numeric" class="qty-input" ${QUIET} aria-label="Quantity, ${label}">`,
  };
  const rows = BASKET.flatMap((b) => {
    const item = items.find((i) => i.slug === b.slug);
    const field = fields[b.field];
    if (!item || !field) return [];
    const typed = refused?.typed[b.field];
    const value = typed === undefined ? String(b.qty) : typed.slice(0, TYPED_MAX);
    const qty = QTY.test(value) ? Number(value) : undefined;
    return [{ item, input: field(value, item.name), sum: qty === undefined ? undefined : qty * item.price }];
  });
  const total = rows.reduce((sum, r) => sum + (r.sum ?? 0), 0);
  return storefront(
    "Basket",
    nav,
    html`<h1>Your basket</h1>
${refused ? html`<p class="alert" role="alert">${refused.message}</p>` : ""}
<form method="post" action="basket" autocomplete="off">
<div class="table-wrap"><table>
<thead><tr><th scope="col">Item</th><th scope="col" class="num">Price</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Sum</th></tr></thead>
<tbody>${rows.map(
      (r) =>
        html`<tr><td class="cell-clip">${r.item.name}</td><td class="num">${money(r.item.price)}</td><td class="num">${r.input}</td><td class="num">${r.sum === undefined ? "–" : money(r.sum)}</td></tr>`,
    )}</tbody>
</table></div>
<div class="head-row basket-foot"><p class="order-total">Total <strong>${money(total)}</strong></p><button type="submit">Place order</button></div>
${refused ? "" : html`<p class="muted small">Paid with your saved card ending 4242 · Free delivery in 2–4 days</p>`}
</form>`,
  );
}

const typedOf = (body: unknown): Record<string, string> =>
  Object.fromEntries(BASKET.flatMap((b) => {
    const v = text(body, b.field);
    return v === undefined ? [] : [[b.field, v]];
  }));

/** Control characters (C0, DEL, C1) and the Unicode line and paragraph separators: never part of a trace line. */
const CONTROL = /[\p{Cc}\u2028\u2029]/gu;

/**
 * The trace's view of what was posted: each field's value as typed, without control characters and cut, so a long or
 * odd value stays one short line.
 */
export const postedDetail = (typed: Record<string, string>) =>
  BASKET.map((b) => `${b.field}=${(typed[b.field] ?? "").replace(CONTROL, "").slice(0, TYPED_MAX)}`).join(", ");

/** The mode's basket on the shared A04 storefront. */
export const withQuantities =
  (checkQuantities: CheckQuantities): ModeFactory =>
  (deps) => {
    const sf = a04Storefront(deps, { links: [{ href: "/basket", label: "Basket" }], landing: "basket" });
    const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
    const send = (res: Response, status: number, body: string) => res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
    const userOf = (req: Request) => sf.sessions.get(tokenOf(req));
    const basketItems = async (): Promise<CatalogueItem[] | undefined> => {
      const items = await Promise.all(BASKET.map((b) => itemOf(deps.db, b.slug)));
      return items.every((i): i is CatalogueItem => i !== undefined) ? items : undefined;
    };

    sf.router.get("/basket", async (req, res) => {
      if (!userOf(req)) return void res.redirect(303, `${sf.base}/login`);
      const items = await basketItems();
      if (!items) return void res.status(503).type("text").send("Service Unavailable");
      send(res, 200, basketPage(sf.nav(req), items));
    });

    sf.router.post("/basket", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const items = await basketItems();
      if (!items) return void res.status(503).type("text").send("Service Unavailable");
      const typed = typedOf(req.body);
      const refuse = (message: string) => {
        note(`basket: posted ${postedDetail(typed)}; refused: ${message}`);
        send(res, 400, basketPage(sf.nav(req), items, { message, typed }));
      };
      const qty = parseQuantities(req.body);
      if (typeof qty === "string") return void refuse(qty);
      const lines = linesOf(qty, items);
      if (lines.length === 0) return void refuse(EMPTY_BASKET);
      const error = checkQuantities(lines);
      if (error !== null) return void refuse(error);
      const charged = totalOf(lines);
      try {
        const id = await placeOrder(deps.db, sf.scope, { customer: user.username, lines, charged, status: "placed", payment: "card" });
        note(`basket: posted ${postedDetail(typed)}; order #${id} charged ${money(charged)}`);
        res.redirect(303, `orders/${id}`);
      } catch (err) {
        if (!(err instanceof ScopeFull)) throw err;
        send(res, 503, basketPage(sf.nav(req), items, { message: err.message, typed }));
      }
    });
    return sf.router;
  };
