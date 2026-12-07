// A04 coupon-stacking's shop (R6): Anna's basket, the wool blanket, with a coupon field ("Apply") and the coupons
// applied to it, and "Place order" with her saved card, which places the order at the total after the coupons and
// clears them; then the shared A04 Orders. Ordinary, safe code, the same in every mode: the page, the lookup (by the
// typed code, case-insensitive by the table's default collation), the lab's bounds (a typed code over 32 characters is
// never looked up, 10 coupons in a basket, MAX_ROWS_PER_SCOPE in a mode) and the insert. The key a coupon is applied
// under, which the table's primary key makes unique, is the mode file's `couponKey`.
import type { Request, Response } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { itemOf } from "../../a04/catalogue.ts";
import type { CatalogueItem } from "../../a04/catalogue.ts";
import { MAX_ROWS_PER_SCOPE, ScopeFull, money, placeOrder } from "../../a04/orders.ts";
import type { A04Order } from "../../a04/orders.ts";
import { a04Storefront } from "../../a04/shop.ts";
import { tokenOf } from "../../session.ts";
import { QUIET, html, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory } from "../index.ts";

/** A coupon as `a04_coupons` holds it: its id, its code as the shop wrote it, and what it takes off, in whole SEK. */
export interface Coupon {
  id: number;
  code: string;
  amount: number;
}

/** What a mode decides: the key this application of the coupon is stored under. One key, one application. */
export type CouponKey = (typed: string, coupon: Coupon) => string;
/** The refusal when the key is already in the basket, given the code as typed. */
export type AlreadyApplied = (typed: string) => string;

export const UNKNOWN_CODE = "We don't know that code.";
export const TOO_MANY_COUPONS = "A basket takes at most 10 coupons.";
export const ALREADY_APPLIED = "This coupon is already applied.";
export const COUPONS_FULL = "The shop can't take more coupons right now. Please try again later.";

/** Anna's basket (R3): one wool blanket. */
export const BASKET_ITEM = "wool-blanket";
/** A basket holds at most this many applied coupons (a lab bound, outside the Fix diff). */
export const MAX_COUPONS = 10;
/** A typed code longer than this is never looked up (P19): no coupon code is longer. */
export const CODE_MAX = 32;
/** `apply_key` is VARBINARY(64): a key longer than that in UTF-8 is refused like an unknown code. */
const KEY_MAX_BYTES = 64;

export type ApplyOutcome =
  | { kind: "applied"; coupon: Coupon }
  | { kind: "unknown" }
  | { kind: "too-many" }
  | { kind: "duplicate" }
  | { kind: "scope-full" };

/**
 * Looks the typed code up and applies the coupon under the mode's key. The basket's count and the scope's are read
 * without a lock (as placeOrder's is), so requests in flight at the same moment may pass the bounds together; the
 * primary key alone decides whether a key is new.
 */
export async function applyCoupon(db: Pool, scope: string, customer: string, typed: string, couponKey: CouponKey): Promise<ApplyOutcome> {
  if ([...typed].length > CODE_MAX) return { kind: "unknown" };
  const [found] = await db.execute<RowDataPacket[]>("SELECT id, code, amount FROM nordvik_a04.a04_coupons WHERE code = ? LIMIT 1", [typed]);
  const row = found[0];
  if (!row) return { kind: "unknown" };
  const coupon: Coupon = { id: Number(row["id"]), code: String(row["code"]), amount: Number(row["amount"]) };
  const key = couponKey(typed, coupon);
  if (Buffer.byteLength(key, "utf8") > KEY_MAX_BYTES) return { kind: "unknown" };
  const [counted] = await db.execute<RowDataPacket[]>(
    "SELECT COUNT(*) AS n, COALESCE(SUM(customer = ?), 0) AS mine FROM nordvik_a04.a04_basket_coupons WHERE scope = ?",
    [customer, scope],
  );
  if (Number(counted[0]?.["mine"] ?? 0) >= MAX_COUPONS) return { kind: "too-many" };
  if (Number(counted[0]?.["n"] ?? 0) >= MAX_ROWS_PER_SCOPE) return { kind: "scope-full" };
  try {
    await db.execute("INSERT INTO nordvik_a04.a04_basket_coupons (scope, customer, coupon_id, apply_key) VALUES (?, ?, ?, ?)", [scope, customer, coupon.id, key]);
  } catch (err) {
    if ((err as { code?: unknown }).code === "ER_DUP_ENTRY") return { kind: "duplicate" };
    throw err;
  }
  return { kind: "applied", coupon };
}

/** The coupons applied to the customer's basket in this mode. */
export async function appliedOf(db: Pool, scope: string, customer: string): Promise<Coupon[]> {
  const [rows] = await db.execute<RowDataPacket[]>(
    "SELECT c.id, c.code, c.amount FROM nordvik_a04.a04_basket_coupons b JOIN nordvik_a04.a04_coupons c ON c.id = b.coupon_id " +
      "WHERE b.scope = ? AND b.customer = ? ORDER BY b.coupon_id, b.apply_key LIMIT 100",
    [scope, customer],
  );
  return rows.map((r) => ({ id: Number(r["id"]), code: String(r["code"]), amount: Number(r["amount"]) }));
}

/** One application taken out of the basket: its key (to put it back) and its coupon. */
export interface Claimed {
  key: Buffer;
  coupon: Coupon;
}

/**
 * Takes the customer's applied coupons out of the basket for an order, in one transaction: the rows are locked
 * (`FOR UPDATE`), deleted by their keys, and returned. A second order placed at the same moment waits for the lock and
 * then finds the basket empty, so each application is used by one order only.
 */
export async function claimCoupons(db: Pool, scope: string, customer: string): Promise<Claimed[]> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        "SELECT b.apply_key, c.id, c.code, c.amount FROM nordvik_a04.a04_basket_coupons b JOIN nordvik_a04.a04_coupons c ON c.id = b.coupon_id " +
          "WHERE b.scope = ? AND b.customer = ? ORDER BY b.coupon_id, b.apply_key LIMIT 100 FOR UPDATE OF b",
        [scope, customer],
      );
      const claimed = rows.map((r) => ({
        key: Buffer.from(r["apply_key"] as Buffer),
        coupon: { id: Number(r["id"]), code: String(r["code"]), amount: Number(r["amount"]) },
      }));
      for (const c of claimed) {
        await conn.execute("DELETE FROM nordvik_a04.a04_basket_coupons WHERE scope = ? AND customer = ? AND apply_key = ?", [scope, customer, c.key]);
      }
      await conn.commit();
      return claimed;
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  } finally {
    conn.release();
  }
}

/**
 * Puts claimed applications back (the order was not placed) in one statement, so they come back all together or not
 * at all; a key applied again meanwhile is kept once.
 */
export async function returnCoupons(db: Pool, scope: string, customer: string, claimed: Claimed[]): Promise<void> {
  if (claimed.length === 0) return;
  await db.execute(
    `INSERT IGNORE INTO nordvik_a04.a04_basket_coupons (scope, customer, coupon_id, apply_key) VALUES ${claimed.map(() => "(?, ?, ?, ?)").join(", ")}`,
    claimed.flatMap((c) => [scope, customer, c.coupon.id, c.key]),
  );
}

/**
 * Places the basket's order: takes the coupons out of the basket (claimCoupons), charges the blanket less those, and
 * places the order with `place`. When the order fails, the claimed coupons are put back and the order's own error is
 * rethrown; a restore that fails too is logged with `log`, never in place of that error.
 */
export async function placeBasketOrder(
  db: Pool,
  scope: string,
  customer: string,
  item: CatalogueItem,
  place: typeof placeOrder = placeOrder,
  log: (message: string) => void = (m) => console.error(m),
): Promise<{ id: number; applied: Coupon[]; charged: number }> {
  const claimed = await claimCoupons(db, scope, customer);
  const applied = claimed.map((c) => c.coupon);
  const charged = totalAfter(item.price, applied);
  try {
    const id = await place(db, scope, { customer, lines: [{ slug: item.slug, name: item.name, qty: 1, unitPrice: item.price }], charged, status: "placed", payment: "card" });
    return { id, applied, charged };
  } catch (err) {
    try {
      await returnCoupons(db, scope, customer, claimed);
    } catch (restore) {
      log(`${scope}: ${claimed.length} claimed coupon(s) of ${customer} could not be put back: ${restore instanceof Error ? restore.message : String(restore)}`);
    }
    throw err;
  }
}

/** The basket's total: the price less every applied coupon, never below 0 (a coupon never pays out). */
export const totalAfter = (price: number, applied: Coupon[]): number => Math.max(0, applied.reduce((t, c) => t - c.amount, price));

/** The basket: the blanket, each applied coupon, the coupon field, the total and "Place order". */
export function basketPage(nav: ShopNav, item: CatalogueItem, applied: Coupon[], refused?: { message: string }): string {
  return storefront(
    "Basket",
    nav,
    html`<h1>Your basket</h1>
${refused ? html`<p class="alert" role="alert">${refused.message}</p>` : ""}
<div class="table-wrap"><table>
<thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Price</th><th scope="col" class="num">Sum</th></tr></thead>
<tbody><tr><td class="cell-clip">${item.name}</td><td class="num">1</td><td class="num">${money(item.price)}</td><td class="num">${money(item.price)}</td></tr>
${applied.map((c) => html`<tr class="coupon-line"><td colspan="3">Coupon ${c.code}</td><td class="num">${money(-c.amount)}</td></tr>`)}</tbody>
</table></div>
<div class="head-row basket-foot coupon-foot">
<form method="post" action="${nav.base}/basket/coupon" class="coupon-form" autocomplete="off"><input name="coupon" type="text" ${QUIET} aria-label="Coupon code" placeholder="Coupon code"><button type="submit" name="apply">Apply</button></form>
<form method="post" action="${nav.base}/basket" class="coupon-order" autocomplete="off"><p class="order-total">Total <strong>${money(totalAfter(item.price, applied))}</strong></p><button type="submit">Place order</button></form>
</div>
<p class="muted small">Paid with your saved card ending 4242 · Free delivery in 2–4 days</p>`,
  );
}

/** The typed code for the trace: printable characters only, cut to CODE_MAX, so a note stays one short line. */
const forTrace = (typed: string) => [...typed.replace(/\p{Cc}/gu, "")].slice(0, CODE_MAX).join("");

/** The mode's basket on the shared A04 storefront. */
export const withCoupons =
  (couponKey: CouponKey, alreadyApplied: AlreadyApplied = () => ALREADY_APPLIED): ModeFactory =>
  (deps) => {
    const sf = a04Storefront(deps, {
      links: [{ href: "/basket", label: "Basket" }],
      landing: "basket",
      // The order's page says what the coupons took off: the lines' sum less what was charged.
      orderExtra: (_req, order: A04Order) => {
        const off = order.lines.reduce((t, l) => t + l.qty * l.unitPrice, 0) - order.charged;
        return off > 0 ? html`<p class="muted small">Coupons: ${money(-off)}</p>` : undefined;
      },
    });
    const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
    const send = (res: Response, status: number, body: string) => res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
    const userOf = (req: Request) => sf.sessions.get(tokenOf(req));
    const unavailable = (res: Response) => void res.status(503).type("text").send("Service Unavailable");

    sf.router.get("/basket", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      send(res, 200, basketPage(sf.nav(req), item, await appliedOf(deps.db, sf.scope, user.username)));
    });

    sf.router.post("/basket/coupon", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      const raw = (req.body as Record<string, unknown> | undefined)?.["coupon"];
      const typed = typeof raw === "string" ? raw : "";
      const outcome = await applyCoupon(deps.db, sf.scope, user.username, typed, couponKey);
      const applied = await appliedOf(deps.db, sf.scope, user.username);
      if (outcome.kind === "applied") {
        note(`coupon: typed ${forTrace(typed)}; applied ${outcome.coupon.code}, ${applied.length} in the basket, total ${money(totalAfter(item.price, applied))}`);
        return void res.redirect(303, `${sf.base}/basket`);
      }
      const [status, message] =
        outcome.kind === "duplicate" ? [409, alreadyApplied(typed)]
        : outcome.kind === "too-many" ? [409, TOO_MANY_COUPONS]
        : outcome.kind === "scope-full" ? [503, COUPONS_FULL]
        : [400, UNKNOWN_CODE];
      note(`coupon: typed ${forTrace(typed)}; refused: ${message}`);
      send(res, status, basketPage(sf.nav(req), item, applied, { message }));
    });

    sf.router.post("/basket", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      // The coupons this order uses are the ones this request took out of the basket, so two orders placed at the
      // same moment never both use one coupon; the order is charged from those alone. No order: they go back.
      try {
        const { id, applied, charged } = await placeBasketOrder(deps.db, sf.scope, user.username, item);
        note(`basket: ${applied.length} coupon${applied.length === 1 ? "" : "s"}; order #${id} charged ${money(charged)}`);
        res.redirect(303, `orders/${id}`);
      } catch (err) {
        if (!(err instanceof ScopeFull)) throw err;
        send(res, 503, basketPage(sf.nav(req), item, await appliedOf(deps.db, sf.scope, user.username), { message: err.message }));
      }
    });
    return sf.router;
  };
