// A04's orders (R2): a customer's orders and their lines in `nordvik_a04`, each row tagged with the mode's scope
// (`<variant>/<mode>`) so one mode's demo never shows in another, and the shop's Orders and order pages. Ordinary,
// safe code (constant SQL, bound parameters, escaped views): what an order is charged, and when it is placed, is the
// lesson's mode file's decision.
import type { Pool, PoolConnection, ResultSetHeader } from "mysql2/promise";
import { html, latest, sek, storefront } from "../views.ts";
import type { Safe, ShopNav } from "../views.ts";

export type OrderStatus = "placed" | "pending" | "refunded";
export type OrderPayment = "card" | "giftcard" | "none";

/** The words a customer sees for each status, and the shop's badge colour for it. */
const STATUS: Record<OrderStatus, { label: string; badge: string }> = {
  placed: { label: "Placed", badge: "shipped" },
  pending: { label: "Awaiting payment", badge: "awaiting" },
  refunded: { label: "Refunded", badge: "returned" },
};
const PAYMENT: Record<OrderPayment, string> = { card: "Paid by card", giftcard: "Paid with gift card", none: "Not paid" };

export interface OrderLine {
  slug: string;
  name: string;
  qty: number;
  /** Whole SEK. */
  unitPrice: number;
}

export interface NewOrder {
  customer: string;
  lines: OrderLine[];
  /** What the customer was charged, in whole SEK (below 0: a refund). */
  charged: number;
  status: OrderStatus;
  payment: OrderPayment;
  /** Club points earned with the order (points-after-refund). */
  points?: number;
}

export interface A04Order extends Required<NewOrder> {
  id: number;
  created: Date;
}

/** An order holds one to this many lines (a lab bound, outside every Fix diff). */
export const MAX_LINES = 10;
/**
 * The most rows a lesson's scope keeps in an A04 table (a lab bound, outside every Fix diff), so a scripted loop or
 * Task 8's repeated race cannot grow `nordvik_a04` until a Reset. Orders are counted; their lines are bounded by
 * MAX_LINES per order. The other A04 tables a lesson writes (basket coupons, payments, gift card history, store
 * credit) apply the same bound with the same check when their code lands.
 */
export const MAX_ROWS_PER_SCOPE = 200;

/** The scope is full: the shop answers 503 with this message (`status` is read by the shop's last error handler). */
export class ScopeFull extends Error {
  readonly status = 503;
  constructor() {
    super("The shop can't take more orders right now. Please try again later.");
    this.name = "ScopeFull";
  }
}

/** Orders listed per customer and mode; the page shows the newest ORDERS_SHOWN of them. */
const ORDERS_READ = 100;
export const ORDERS_SHOWN = 5;

/** A whole number with a real minus sign (U+2212) when it is negative, as the shop prints figures. */
const signed = (n: number): string => (n < 0 ? `−${Math.abs(n)}` : String(n));

/** An amount as the shop writes it (`sek()`: `1 290 SEK`), a negative one with a real minus sign: `−226 SEK`. */
export const money = (n: number): string => (n < 0 ? `−${sek(-n)}` : sek(n));

const pad = (n: number) => String(n).padStart(2, "0");
/** The calendar day as stored: mysql2 reads DATETIME in the process's zone, so use the local fields. */
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The bounds every order meets before any connection is taken: 1..MAX_LINES lines, a known status and payment. */
function checkOrder(o: NewOrder): void {
  if (o.lines.length < 1 || o.lines.length > MAX_LINES) throw new RangeError(`an order has 1 to ${MAX_LINES} lines`);
  if (!Object.hasOwn(STATUS, o.status)) throw new RangeError(`unknown order status ${String(o.status)}`);
  if (!Object.hasOwn(PAYMENT, o.payment)) throw new RangeError(`unknown payment ${String(o.payment)}`);
}

/**
 * Writes the order and its lines on `conn`, inside the caller's transaction, after the scope's bound
 * (MAX_ROWS_PER_SCOPE, else ScopeFull), and returns the order's number. For a caller that holds a lock on that
 * connection (checkout-step-skip's one pending order); everyone else uses placeOrder.
 */
export async function insertOrder(conn: Pick<PoolConnection, "execute">, scope: string, o: NewOrder): Promise<number> {
  checkOrder(o);
  // A plain (non-locking) count: two orders placed at the same moment may both pass at 199, so the bound can be
  // passed by the few requests in flight, never grown without end. A locking read would serialise the race lesson.
  const [held] = await conn.execute("SELECT COUNT(*) AS n FROM nordvik_a04.a04_orders WHERE scope = ?", [scope]);
  if (Number((held as Array<{ n: number }>)[0]?.n ?? 0) >= MAX_ROWS_PER_SCOPE) throw new ScopeFull();
  const [result] = await conn.execute<ResultSetHeader>(
    "INSERT INTO nordvik_a04.a04_orders (scope, customer, charged, status, payment, points, created) VALUES (?, ?, ?, ?, ?, ?, NOW())",
    [scope, o.customer, o.charged, o.status, o.payment, o.points ?? 0],
  );
  const id = result.insertId;
  await conn.execute(
    `INSERT INTO nordvik_a04.a04_order_lines (order_id, slug, name, qty, unit_price) VALUES ${o.lines.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
    o.lines.flatMap((l) => [id, l.slug, l.name, l.qty, l.unitPrice]),
  );
  return id;
}

/** Writes the order and its lines in one transaction and returns the order's number. */
export async function placeOrder(db: Pool, scope: string, o: NewOrder): Promise<number> {
  checkOrder(o);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const id = await insertOrder(conn, scope, o);
    await conn.commit();
    return id;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

interface OrderRow {
  id: number;
  customer: string;
  charged: number;
  status: OrderStatus;
  payment: OrderPayment;
  points: number;
  created: Date | string;
}
interface LineRow {
  order_id: number;
  slug: string;
  name: string;
  qty: number;
  unit_price: number;
}

const ORDER_COLUMNS = "id, customer, charged, status, payment, points, created";

/** The orders' lines, read in one query, attached in the order they were written. */
async function withLines(db: Pool, rows: OrderRow[]): Promise<A04Order[]> {
  if (rows.length === 0) return [];
  const [lines] = await db.execute(
    `SELECT order_id, slug, name, qty, unit_price FROM nordvik_a04.a04_order_lines WHERE order_id IN (${rows.map(() => "?").join(", ")}) ORDER BY id`,
    rows.map((r) => r.id),
  );
  const byOrder = new Map<number, OrderLine[]>();
  for (const l of lines as LineRow[]) {
    const list = byOrder.get(l.order_id) ?? [];
    list.push({ slug: l.slug, name: l.name, qty: l.qty, unitPrice: l.unit_price });
    byOrder.set(l.order_id, list);
  }
  return rows.map((r) => ({
    id: r.id,
    customer: r.customer,
    charged: r.charged,
    status: r.status,
    payment: r.payment,
    points: r.points,
    created: r.created instanceof Date ? r.created : new Date(r.created),
    lines: byOrder.get(r.id) ?? [],
  }));
}

/** The customer's orders in the mode, newest first (at most ORDERS_READ). */
export async function ordersOf(db: Pool, scope: string, customer: string): Promise<A04Order[]> {
  const [rows] = await db.execute(
    `SELECT ${ORDER_COLUMNS} FROM nordvik_a04.a04_orders WHERE scope = ? AND customer = ? ORDER BY id DESC LIMIT ${ORDERS_READ}`,
    [scope, customer],
  );
  return withLines(db, rows as OrderRow[]);
}

/** One of the customer's own orders in the mode, or undefined (another customer's, another mode's, none). */
export async function orderOf(db: Pool, scope: string, customer: string, id: number): Promise<A04Order | undefined> {
  const [rows] = await db.execute(`SELECT ${ORDER_COLUMNS} FROM nordvik_a04.a04_orders WHERE scope = ? AND customer = ? AND id = ?`, [scope, customer, id]);
  return (await withLines(db, rows as OrderRow[]))[0];
}

const statusOf = (s: string) => STATUS[s as OrderStatus] ?? { label: s, badge: "other" };
const paymentOf = (p: string) => PAYMENT[p as OrderPayment] ?? p;
const badge = (s: string) => {
  const { label, badge: colour } = statusOf(s);
  return html`<span class="badge badge-${colour}">${label}</span>`;
};

/** "Your orders": the newest ORDERS_SHOWN, each a link to its page, with its lines, status, payment and total. */
export const ordersPage = (nav: ShopNav, orders: A04Order[]): string =>
  storefront(
    "Orders",
    nav,
    html`<h1>Your orders</h1>
${orders.length
  ? html`<div class="table-wrap"><table>
<thead><tr><th scope="col">Order</th><th scope="col">Items</th><th scope="col">Status</th><th scope="col">Payment</th><th scope="col" class="num">Total</th></tr></thead>
<tbody>${orders.slice(0, ORDERS_SHOWN).map(
      (o) =>
        html`<tr><td class="nowrap"><a href="${nav.base}/orders/${o.id}">#${o.id}</a></td><td class="cell-clip">${o.lines.map((l) => `${l.name} × ${signed(l.qty)}`).join(", ")}</td><td>${badge(o.status)}</td><td class="nowrap">${paymentOf(o.payment)}</td><td class="num">${money(o.charged)}</td></tr>`,
    )}</tbody>
</table></div>${latest(ORDERS_SHOWN, orders.length)}`
  : html`<p class="muted">No orders yet.</p>`}`,
  );

/** One order: its number, status, day and payment, its lines, the total (a negative one is refunded), then `extra`. */
export const orderPage = (nav: ShopNav, order: A04Order, extra?: Safe): string =>
  storefront(
    `Order #${order.id}`,
    nav,
    html`<div class="head-row"><h1>Order #${order.id}</h1>${badge(order.status)}</div>
<p class="muted small">${day(order.created)} · ${paymentOf(order.payment)}</p>
<div class="table-wrap"><table>
<thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Price</th><th scope="col" class="num">Sum</th></tr></thead>
<tbody>${order.lines.map(
      (l) => html`<tr><td class="cell-clip">${l.name}</td><td class="num">${signed(l.qty)}</td><td class="num">${money(l.unitPrice)}</td><td class="num">${money(l.qty * l.unitPrice)}</td></tr>`,
    )}</tbody>
</table></div>
<p class="order-total">Total <strong>${money(order.charged)}</strong></p>
${order.charged < 0 ? html`<p class="check-result" role="status">We refund ${sek(-order.charged)} to your card.</p>` : ""}${extra ?? ""}`,
  );
