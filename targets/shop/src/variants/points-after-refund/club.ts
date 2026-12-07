// A04 points-after-refund's shop (R8): the Nordvik Club page (`club`) with Anna's points and tier (A02's ledger, scope
// `points-after-refund/<mode>`), her store credit, the notice of her last action and the Members' pick, the wool
// blanket, bought with her saved card for 1 Club point per krona; each order's page has a return form (a reason and
// two buttons: "Refund to my card", "Refund as store credit"). Ordinary, safe code, the same in every mode: buying
// writes the order, then grants its points before it commits, so a refused grant undoes the order; a refund marks the
// order refunded in one conditional UPDATE (two refunds of one order at the same moment: one wins, the other finds it
// refunded), writes the store credit when that is where the money goes, and commits only after the mode's `onRefund`
// has run, so a refund the ledger refused is no refund at all. The ledger is MongoDB and the orders MySQL, so this is
// an order of writes, not one transaction: a ledger entry that went in is not rolled back if the MySQL commit after it
// fails (a real shop would use an outbox). Whether a refund takes the order's points back is the mode file's `onRefund`.
import type { Request, Response } from "express";
import type { Pool, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import { TooManyGrants, grantPoints, pointsOf, revokePoints } from "../../a02/club-ledger.ts";
import type { ClubTier } from "../../a02/club-ledger.ts";
import { itemOf } from "../../a04/catalogue.ts";
import type { CatalogueItem } from "../../a04/catalogue.ts";
import { MAX_ROWS_PER_SCOPE, ScopeFull, insertOrder, money, orderOf, orderPage } from "../../a04/orders.ts";
import type { A04Order } from "../../a04/orders.ts";
import { a04Storefront } from "../../a04/shop.ts";
import { tokenOf } from "../../session.ts";
import { QUIET, Safe, html, noticePage, sek, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory } from "../index.ts";

/** The order a refund is for, as the mode sees it. */
export interface RefundedOrder {
  id: number;
  customer: string;
  /** What the customer paid and gets back, in whole SEK. */
  charged: number;
  /** The Club points the order earned. */
  points: number;
}

/** The customer's Club points in the mode. */
export interface ClubPoints {
  /** Takes `points` back from the customer (a negative grant in A02's ledger). */
  revoke(points: number, reason: string): Promise<void>;
}

export type RefundTo = "card" | "credit";

/** What a mode decides: what else a refund undoes. */
export type OnRefund = (order: RefundedOrder, to: RefundTo, points: ClubPoints) => Promise<void>;

/** The Members' pick (R3): the wool blanket. */
export const BUY_ITEM = "wool-blanket";
const MAX_QTY = 10;
const MAX_REASON = 200;
/** Notices kept for signed-in customers' next Club page (a lab bound). */
const MAX_NOTICES = 500;

export const QTY_RANGE = `Choose a quantity from 1 to ${MAX_QTY}.`;
export const NO_REASON = "Tell us why you are returning the order, then choose a refund.";
export const ALREADY_REFUNDED = "This order is already refunded.";
export const CLUB_FULL = "The Club can't take more points right now. Please try again later.";

/** A whole number with the shop's thousands separator, as `sek()` writes it, without the currency. */
const grouped = (n: number): string => sek(n).replace(/ SEK$/, "");

/** The quantity as typed: a whole number 1 to MAX_QTY, else undefined. */
export function parseQty(raw: unknown): number | undefined {
  if (typeof raw !== "string" || !/^\d{1,2}$/.test(raw.trim())) return undefined;
  const qty = Number(raw.trim());
  return qty >= 1 && qty <= MAX_QTY ? qty : undefined;
}

/** The return form: a reason (1 to 200 characters) and exactly one of the buttons `card` and `credit`. */
export function parseReturn(body: unknown): { to: RefundTo; reason: string } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const form = body as Record<string, unknown>;
  const raw = form["reason"];
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (reason === "" || reason.length > MAX_REASON) return undefined;
  const card = Object.hasOwn(form, "card");
  const credit = Object.hasOwn(form, "credit");
  if (card === credit) return undefined;
  return { to: card ? "card" : "credit", reason };
}

/** Grants the order's points: `(points, reason)`, A02's ledger in the mode's scope for the customer. */
export type Grant = (points: number, reason: string) => Promise<void>;

/**
 * Buys `qty` of the item with the customer's saved card: the order (placed, paid by card, 1 point per krona), then the
 * grant of its points before the order commits, so a refused grant leaves no order. The grant is MongoDB's and is not
 * rolled back if the MySQL commit after it fails.
 * Returns the order's number.
 */
export async function buyNow(db: Pool, grant: Grant, scope: string, customer: string, item: CatalogueItem, qty: number): Promise<number> {
  const charged = item.price * qty;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const id = await insertOrder(conn, scope, {
        customer,
        lines: [{ slug: item.slug, name: item.name, qty, unitPrice: item.price }],
        charged,
        status: "placed",
        payment: "card",
        points: charged,
      });
      await grant(charged, `order #${id}`);
      await conn.commit();
      return id;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    }
  } finally {
    conn.release();
  }
}

/**
 * Refunds one of the customer's placed orders in the mode, in one MySQL transaction: the conditional UPDATE from `placed` to
 * `refunded` (it locks the row; a second refund of the same order waits for it and then changes nothing), the store
 * credit when the money goes there (within MAX_ROWS_PER_SCOPE customers' rows, else ScopeFull), then the mode's
 * `onRefund`, then the commit. Returns the order, or undefined when it was not a placed order of hers (already refunded).
 */
export async function refundOrder(db: Pool, scope: string, customer: string, id: number, to: RefundTo, onRefund: OnRefund, points: ClubPoints): Promise<RefundedOrder | undefined> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const [changed] = await conn.execute<ResultSetHeader>(
        "UPDATE nordvik_a04.a04_orders SET status = 'refunded' WHERE scope = ? AND customer = ? AND id = ? AND status = 'placed'",
        [scope, customer, id],
      );
      if (changed.affectedRows !== 1) {
        await conn.rollback();
        return undefined;
      }
      const [rows] = await conn.execute<RowDataPacket[]>("SELECT id, customer, charged, points FROM nordvik_a04.a04_orders WHERE scope = ? AND id = ?", [scope, id]);
      const row = rows[0];
      if (!row) throw new Error(`order #${id} vanished during its refund`);
      const order: RefundedOrder = { id: Number(row["id"]), customer: String(row["customer"]), charged: Number(row["charged"]), points: Number(row["points"]) };
      if (to === "credit") {
        const [counted] = await conn.execute<RowDataPacket[]>(
          "SELECT COUNT(*) AS n, COALESCE(SUM(customer = ?), 0) AS mine FROM nordvik_a04.a04_store_credit WHERE scope = ?",
          [customer, scope],
        );
        if (Number(counted[0]?.["mine"] ?? 0) === 0 && Number(counted[0]?.["n"] ?? 0) >= MAX_ROWS_PER_SCOPE) throw new ScopeFull();
        await conn.execute("INSERT INTO nordvik_a04.a04_store_credit (scope, customer, amount) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE amount = amount + ?", [
          scope,
          customer,
          order.charged,
          order.charged,
        ]);
      }
      await onRefund(order, to, points);
      await conn.commit();
      return order;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    }
  } finally {
    conn.release();
  }
}

/** The customer's store credit in the mode, in whole SEK. */
export async function storeCreditOf(db: Pool, scope: string, customer: string): Promise<number> {
  const [rows] = await db.execute<RowDataPacket[]>("SELECT amount FROM nordvik_a04.a04_store_credit WHERE scope = ? AND customer = ?", [scope, customer]);
  return Number(rows[0]?.["amount"] ?? 0);
}

export interface ClubView {
  name: string;
  points: number;
  tier: ClubTier;
  /** Store credit, whole SEK. */
  credit: number;
  item: CatalogueItem;
  /** What the last action did (a refund). */
  notice?: string;
  /** Why the last action was refused. */
  alert?: string;
}

/** The Club page: points, tier and store credit, the last notice, and the Members' pick with Buy now. */
export const clubView = (nav: ShopNav, v: ClubView): string =>
  storefront(
    "Nordvik Club",
    nav,
    html`<div class="head-row"><h1>Nordvik Club</h1><span class="muted">Welcome back, ${v.name}</span></div>
${v.notice ? html`<p class="check-result" role="status">${v.notice}</p>` : ""}${v.alert ? html`<p class="alert" role="alert">${v.alert}</p>` : ""}
<div class="stats club-stats">
<div><span class="stat-label">Club points</span><span class="stat-value">${grouped(v.points)}</span></div>
<div><span class="stat-label">Tier</span><span class="stat-value">${v.tier}</span></div>
<div><span class="stat-label">Store credit</span><span class="stat-value">${money(v.credit)}</span></div>
</div>
<section class="order-card club-pick" aria-label="Members' pick">
<p><strong>Members' pick:</strong> ${v.item.name} · ${money(v.item.price)} · earns ${grouped(v.item.price)} Club points</p>
<form method="post" action="${nav.base}/club/buy" class="pick-form" autocomplete="off">
<label>Quantity <input name="qty" class="qty-input" inputmode="numeric" maxlength="2" value="1" ${QUIET} required></label>
<button type="submit">Buy now</button>
<span class="muted">Paid with your saved card ending 4242</span>
</form>
</section>`,
  );

/** On a placed order's page: the points it earned and the return form; on a refunded one, only an alert if any. */
export function returnForm(nav: ShopNav, order: A04Order, alert?: string): Safe {
  const message = alert ? html`<p class="alert" role="alert">${alert}</p>` : html``;
  if (order.status !== "placed") return message;
  return html`<p class="check-result">+${grouped(order.points)} Club points</p>
${message}<form method="post" action="${nav.base}/orders/${order.id}/refund" class="review-form" autocomplete="off">
<label>Reason for the return<input name="reason" maxlength="200" ${QUIET} required></label>
<button type="submit" name="card" value="card">Refund to my card</button>
<button type="submit" name="credit" value="credit" class="secondary">Refund as store credit</button>
</form>`;
}

const ORDER_ID = /^[1-9]\d{0,8}$/;

/** The mode's Club and returns on the shared A04 storefront. */
export const withRefund =
  (onRefund: OnRefund): ModeFactory =>
  (deps) => {
    const sf = a04Storefront(deps, {
      links: [{ href: "/club", label: "Club" }],
      landing: "club",
      orderExtra: (req, order) => returnForm(sf.nav(req), order),
    });
    const scope = sf.scope;
    const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
    const send = (res: Response, status: number, body: string) => res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
    const userOf = (req: Request) => sf.sessions.get(tokenOf(req));
    const unavailable = (res: Response) => void res.status(503).type("text").send("Service Unavailable");
    // The notice of a customer's last refund, shown once on the Club page (per session; the oldest dropped past the bound).
    const notices = new Map<string, string>();
    const keep = (token: string, text: string) => {
      notices.delete(token);
      notices.set(token, text);
      if (notices.size > MAX_NOTICES) notices.delete(notices.keys().next().value!);
    };

    const memberOf = (username: string) => deps.club.findOne({ member: { $eq: username } });

    const club = async (req: Request, res: Response, status: number, extra: { notice?: string; alert?: string } = {}) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const member = await memberOf(user.username);
      if (!member) return send(res, 404, noticePage(sf.nav(req), "Nordvik Club", "You are not a Club member yet."));
      const item = await itemOf(deps.db, BUY_ITEM);
      if (!item) return unavailable(res);
      const { points, tier } = await pointsOf(deps.club, scope, member.member);
      const credit = await storeCreditOf(deps.db, scope, member.member);
      send(res, status, clubView(sf.nav(req), { name: member.name, points, tier, credit, item, ...extra }));
    };

    sf.router.get("/club", async (req, res) => {
      const token = tokenOf(req);
      const notice = token && userOf(req) ? notices.get(token) : undefined;
      if (token) notices.delete(token);
      await club(req, res, 200, notice ? { notice } : {});
    });

    sf.router.post("/club/buy", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const qty = parseQty((req.body as Record<string, unknown> | undefined)?.["qty"]);
      if (qty === undefined) return club(req, res, 400, { alert: QTY_RANGE });
      const member = await memberOf(user.username);
      const item = await itemOf(deps.db, BUY_ITEM);
      if (!member || !item) return club(req, res, 404);
      try {
        const grant: Grant = (points, reason) => grantPoints(deps.club, scope, member.member, points, reason);
        const id = await buyNow(deps.db, grant, scope, member.member, item, qty);
        note(`club: order #${id}, ${item.name} × ${qty}, ${money(item.price * qty)} paid by card; +${grouped(item.price * qty)} Club points`);
        res.redirect(303, `${sf.base}/orders/${id}`);
      } catch (err) {
        if (err instanceof ScopeFull) return club(req, res, 503, { alert: err.message });
        if (err instanceof TooManyGrants) return club(req, res, 503, { alert: CLUB_FULL });
        throw err;
      }
    });

    sf.router.post("/orders/:id/refund", async (req, res, next) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const raw = String(req.params["id"] ?? "");
      const order = ORDER_ID.test(raw) ? await orderOf(deps.db, scope, user.username, Number(raw)) : undefined;
      // Not this customer's order in this mode: the shop's own 404.
      if (!order) return void next();
      const page = (status: number, alert: string, shown: A04Order = order) => send(res, status, orderPage(sf.nav(req), shown, returnForm(sf.nav(req), shown, alert)));
      const form = parseReturn(req.body);
      if (!form) return page(400, NO_REASON);
      let taken = 0;
      const points: ClubPoints = {
        async revoke(n, reason) {
          await revokePoints(deps.club, scope, user.username, n, reason);
          taken += n;
        },
      };
      try {
        const refunded = await refundOrder(deps.db, scope, user.username, order.id, form.to, onRefund, points);
        if (!refunded) return page(409, ALREADY_REFUNDED, (await orderOf(deps.db, scope, user.username, order.id)) ?? order);
        const after = await pointsOf(deps.club, scope, user.username);
        const where = form.to === "card" ? "to your card" : "as store credit";
        const back = taken > 0 ? ` ${grouped(taken)} Club points were taken back.` : "";
        note(`refund: order #${refunded.id}, ${money(refunded.charged)} ${where}; Club points taken back: ${taken > 0 ? grouped(taken) : "none"}; points now ${grouped(after.points)}`);
        const token = tokenOf(req);
        if (token) keep(token, `Refunded ${money(refunded.charged)} ${where}.${back}`);
        res.redirect(303, `${sf.base}/club`);
      } catch (err) {
        if (err instanceof ScopeFull) return page(503, err.message);
        if (err instanceof TooManyGrants) return page(503, CLUB_FULL);
        throw err;
      }
    });

    return sf.router;
  };
