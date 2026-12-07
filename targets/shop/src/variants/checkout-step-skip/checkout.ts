// A04 checkout-step-skip's shop (R7): Anna's basket (the wool blanket) with "Go to payment"; `checkout/pay`, Fjordpay's
// payment page for the basket, which creates her pending order once and, posted with a card number that passes Luhn,
// records the payment as captured and returns her to `checkout/confirm?status=paid`; and `checkout/confirm`, which
// places her newest pending order. Ordinary, safe code, the same in every mode: the pages, the card check, the
// payment record (one per order, under a lock on the order) and the bounds (MAX_ROWS_PER_SCOPE orders and payments in a
// mode). Whether the confirm step may place the order is the mode file's `confirmPayment`.
import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { itemOf } from "../../a04/catalogue.ts";
import type { CatalogueItem } from "../../a04/catalogue.ts";
import { MAX_ROWS_PER_SCOPE, ScopeFull, insertOrder, money } from "../../a04/orders.ts";
import { a04Storefront } from "../../a04/shop.ts";
import { tokenOf } from "../../session.ts";
import { QUIET, html, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory } from "../index.ts";
import { luhn } from "../script-without-sri/checkout.ts";

/** The order the confirm step is asked about: the customer's newest pending order in the mode. */
export interface PendingOrder {
  id: number;
  customer: string;
  /** What the order costs, in whole SEK. */
  charged: number;
}

/** The shop's own record of what Fjordpay captured. */
export interface Payments {
  /** Whether a payment of exactly `amount` was captured for the order. */
  captured(orderId: number, amount: number): Promise<boolean>;
}

/** What a mode decides: may the confirm step place this pending order? */
export type ConfirmPayment = (req: Request, order: PendingOrder, payments: Payments) => Promise<boolean>;

export const CHECK_CARD = "Check the card number.";
export const BASKET_EMPTY = "Your basket is empty.";
/** The confirm step's refusal unless the mode names its own. */
export const NOT_COMPLETED = "Your payment was not completed.";

/** Anna's basket (R3): one wool blanket. */
export const BASKET_ITEM = "wool-blanket";
/** How long a page load waits for another one creating the same customer's pending order. */
const LOCK_WAIT_S = 5;
const MAX_CARD_TEXT = 23;

type Executor = Pick<PoolConnection, "execute">;

/** A card number as typed (digits and spaces, at most 23 characters) as its 12 to 19 digits when it passes Luhn. */
export function cardDigits(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_CARD_TEXT || !/^[\d ]*$/.test(raw)) return undefined;
  const digits = raw.replace(/ /g, "");
  return digits.length >= 12 && digits.length <= 19 && luhn(digits) ? digits : undefined;
}

const PENDING_SQL = "SELECT id, customer, charged FROM nordvik_a04.a04_orders WHERE scope = ? AND customer = ? AND status = 'pending' ORDER BY id DESC LIMIT 1";
const pendingOf = (r: RowDataPacket | undefined): PendingOrder | undefined =>
  r ? { id: Number(r["id"]), customer: String(r["customer"]), charged: Number(r["charged"]) } : undefined;

/** The customer's newest pending order in the mode, or undefined. */
export async function newestPending(db: Executor, scope: string, customer: string): Promise<PendingOrder | undefined> {
  const [rows] = await db.execute<RowDataPacket[]>(PENDING_SQL, [scope, customer]);
  return pendingOf(rows[0]);
}

/**
 * The customer's pending order for the basket: the newest one, or a new one when there is none. A named lock per
 * scope and customer, held on the one connection that reads and inserts, makes the read and the insert one step, so
 * two page loads at the same moment still leave one pending order. When the lock's release or a rollback fails, the
 * connection may still hold the lock or a transaction, so it is destroyed (its session ends and MySQL frees the lock)
 * instead of going back to the pool, where the customer's next pay page would wait on it.
 */
export async function pendingOrder(db: Pool, scope: string, customer: string, item: CatalogueItem): Promise<PendingOrder> {
  const name = `a04-pending:${createHash("sha256").update(`${scope}\n${customer}`).digest("hex").slice(0, 40)}`;
  const conn = await db.getConnection();
  let broken = false;
  try {
    const [got] = await conn.execute<RowDataPacket[]>("SELECT GET_LOCK(?, ?) AS got", [name, LOCK_WAIT_S]);
    if (Number(got[0]?.["got"]) !== 1) throw new Error("the customer's pending order is busy");
    try {
      const found = await newestPending(conn, scope, customer);
      if (found) return found;
      await conn.beginTransaction();
      try {
        const id = await insertOrder(conn, scope, {
          customer,
          lines: [{ slug: item.slug, name: item.name, qty: 1, unitPrice: item.price }],
          charged: item.price,
          status: "pending",
          payment: "none",
        });
        await conn.commit();
        return { id, customer, charged: item.price };
      } catch (err) {
        await conn.rollback().catch(() => {
          broken = true;
        });
        throw err;
      }
    } finally {
      await conn.execute("SELECT RELEASE_LOCK(?) AS released", [name]).catch(() => {
        broken = true;
      });
    }
  } finally {
    if (broken) conn.destroy();
    else conn.release();
  }
}

export type Capture = { kind: "captured" | "already"; order: PendingOrder } | { kind: "empty" };

/**
 * Fjordpay captured the customer's newest pending order: one transaction locks the order's row, then records one
 * captured payment for its amount (none when the order already has one, so a second press never charges twice), within
 * the mode's MAX_ROWS_PER_SCOPE payments (else ScopeFull).
 */
export async function capturePayment(db: Pool, scope: string, customer: string): Promise<Capture> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const [locked] = await conn.execute<RowDataPacket[]>(`${PENDING_SQL} FOR UPDATE`, [scope, customer]);
      const order = pendingOf(locked[0]);
      if (!order) {
        await conn.commit();
        return { kind: "empty" };
      }
      const [counted] = await conn.execute<RowDataPacket[]>(
        "SELECT COUNT(*) AS n, COALESCE(SUM(order_id = ?), 0) AS mine FROM nordvik_a04.a04_payments WHERE scope = ?",
        [order.id, scope],
      );
      if (Number(counted[0]?.["mine"] ?? 0) > 0) {
        await conn.commit();
        return { kind: "already", order };
      }
      if (Number(counted[0]?.["n"] ?? 0) >= MAX_ROWS_PER_SCOPE) throw new ScopeFull();
      await conn.execute("INSERT INTO nordvik_a04.a04_payments (scope, order_id, amount, status) VALUES (?, ?, ?, 'captured')", [scope, order.id, order.charged]);
      await conn.commit();
      return { kind: "captured", order };
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    }
  } finally {
    conn.release();
  }
}

/** The mode's payment records. */
export const paymentsOf = (db: Pool, scope: string): Payments => ({
  async captured(orderId, amount) {
    const [rows] = await db.execute<RowDataPacket[]>(
      "SELECT 1 AS one FROM nordvik_a04.a04_payments WHERE scope = ? AND order_id = ? AND amount = ? AND status = 'captured' LIMIT 1",
      [scope, orderId, amount],
    );
    return rows.length > 0;
  },
});

/** Places a pending order, paid by card: true when this call placed it, false when it was not pending any more. */
export async function placePending(db: Pool, scope: string, id: number): Promise<boolean> {
  const [result] = await db.execute<ResultSetHeader>("UPDATE nordvik_a04.a04_orders SET status = 'placed', payment = 'card' WHERE scope = ? AND id = ? AND status = 'pending'", [scope, id]);
  return result.affectedRows === 1;
}

/** The basket: the blanket, the total and "Go to payment". */
export const basketPage = (nav: ShopNav, item: CatalogueItem): string =>
  storefront(
    "Basket",
    nav,
    html`<h1>Your basket</h1>
<div class="table-wrap"><table>
<thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Price</th><th scope="col" class="num">Sum</th></tr></thead>
<tbody><tr><td class="cell-clip">${item.name}</td><td class="num">1</td><td class="num">${money(item.price)}</td><td class="num">${money(item.price)}</td></tr></tbody>
</table></div>
<div class="head-row basket-foot"><p class="order-total">Total <strong>${money(item.price)}</strong></p><a class="button" href="${nav.base}/checkout/pay">Go to payment</a></div>
<p class="muted small">Card payments by Fjordpay · Free delivery in 2–4 days</p>`,
  );

/** Fjordpay's payment page for the pending order: the amount, the card field and Pay; `message` an alert above. */
export const payPage = (nav: ShopNav, order: PendingOrder, item: CatalogueItem, message?: string): string =>
  storefront(
    "Fjordpay",
    nav,
    html`<h1>Pay with Fjordpay</h1>
<p class="muted">Nordvik Shop · Order #${order.id} · ${item.name}</p>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
<form method="post" action="${nav.base}/checkout/pay" class="stack-form compact-form" autocomplete="off">
<label>Card number<input name="cardnumber" inputmode="numeric" maxlength="23" ${QUIET} required></label>
<button type="submit">Pay ${money(order.charged)}</button>
</form>
<p class="muted small">Fjordpay takes you back to Nordvik Shop when the payment is done.</p>`,
  );

/** The confirmation: the order is placed. */
const placedPage = (nav: ShopNav, order: PendingOrder, item: CatalogueItem): string =>
  storefront(
    "Order placed",
    nav,
    html`<h1>Thank you!</h1>
<p class="check-result" role="status">Order #${order.id} is placed.</p>
<p>${item.name} · ${money(order.charged)} · Paid by card</p>
<p class="muted"><a href="${nav.base}/orders/${order.id}">See the order</a> · We will email you when it ships.</p>`,
  );

/** A page with one notice: the checkout has nothing to pay or confirm, or the shop is full. */
const noticePage = (nav: ShopNav, message: string): string =>
  storefront(
    "Checkout",
    nav,
    html`<h1>Checkout</h1>
<p class="alert" role="alert">${message}</p>
<p><a href="${nav.base}/basket">Back to your basket</a></p>`,
  );

/** Fjordpay's return flag for the trace: letters, digits and dashes, at most 16. */
const flagOf = (req: Request): string => {
  const s = req.query["status"];
  return typeof s === "string" ? `status=${s.replace(/[^\w-]/g, "").slice(0, 16)}` : "no status";
};

/** The mode's checkout on the shared A04 storefront. */
export const withPayment =
  (confirmPayment: ConfirmPayment, notPaid: string = NOT_COMPLETED): ModeFactory =>
  (deps) => {
    const sf = a04Storefront(deps, { links: [{ href: "/basket", label: "Basket" }], landing: "basket" });
    const payments = paymentsOf(deps.db, sf.scope);
    const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
    const send = (res: Response, status: number, body: string) => res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
    const userOf = (req: Request) => sf.sessions.get(tokenOf(req));
    const unavailable = (res: Response) => void res.status(503).type("text").send("Service Unavailable");

    sf.router.get("/basket", async (req, res) => {
      if (!userOf(req)) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      send(res, 200, basketPage(sf.nav(req), item));
    });

    sf.router.get("/checkout/pay", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      try {
        const order = await pendingOrder(deps.db, sf.scope, user.username, item);
        note(`fjordpay: order #${order.id} awaiting payment, ${money(order.charged)}`);
        send(res, 200, payPage(sf.nav(req), order, item));
      } catch (err) {
        if (!(err instanceof ScopeFull)) throw err;
        send(res, 503, noticePage(sf.nav(req), err.message));
      }
    });

    sf.router.post("/checkout/pay", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      const digits = cardDigits((req.body as Record<string, unknown> | undefined)?.["cardnumber"]);
      if (!digits) {
        const order = await newestPending(deps.db, sf.scope, user.username);
        note(`fjordpay: refused: ${CHECK_CARD}`);
        return send(res, order ? 422 : 409, order ? payPage(sf.nav(req), order, item, CHECK_CARD) : noticePage(sf.nav(req), BASKET_EMPTY));
      }
      try {
        const capture = await capturePayment(deps.db, sf.scope, user.username);
        if (capture.kind === "empty") return send(res, 409, noticePage(sf.nav(req), BASKET_EMPTY));
        note(`fjordpay: order #${capture.order.id}, card ending ${digits.slice(-4)}, ${money(capture.order.charged)} ${capture.kind === "captured" ? "captured" : "already captured"}`);
        res.redirect(303, `${sf.base}/checkout/confirm?status=paid`);
      } catch (err) {
        if (!(err instanceof ScopeFull)) throw err;
        send(res, 503, noticePage(sf.nav(req), err.message));
      }
    });

    sf.router.get("/checkout/confirm", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const item = await itemOf(deps.db, BASKET_ITEM);
      if (!item) return unavailable(res);
      const order = await newestPending(deps.db, sf.scope, user.username);
      if (!order) return send(res, 409, noticePage(sf.nav(req), BASKET_EMPTY));
      const confirmed = await confirmPayment(req, order, payments);
      const record = (await payments.captured(order.id, order.charged)) ? `captured ${money(order.charged)}` : "none";
      const head = `confirm: order #${order.id}, ${flagOf(req)}, payment record: ${record}`;
      if (!confirmed) {
        note(`${head}; refused: ${notPaid}`);
        return send(res, 402, payPage(sf.nav(req), order, item, notPaid));
      }
      // One conditional UPDATE: a confirm that arrives twice places the order once.
      if (!(await placePending(deps.db, sf.scope, order.id))) return send(res, 409, noticePage(sf.nav(req), BASKET_EMPTY));
      note(`${head}; placed`);
      send(res, 200, placedPage(sf.nav(req), order, item));
    });
    return sf.router;
  };
