// A04 gift-card-race's shop (R9): Anna's gift card page (`giftcard`) with the card's balance, its history and "Buy with
// your gift card: Knitted mittens, grey"; `POST buy` (`item=mittens&giftcard=<code>`) asks the mode to take the payment,
// then places the order (paid with gift card) and writes the card's history line in one transaction, and 303s to
// `giftcard?order=<id>`. Ordinary, safe code, the same in every mode: the pages, the card store (constant SQL, bound
// parameters, one customer's cards in one mode), the order and its history line (atomic, within MAX_ROWS_PER_SCOPE),
// and the trace lines that show each balance read and write. Fjordpay's fraud screening (`screenOrder`, about 600 ms)
// is the plumbing's. How the payment checks and takes the balance is the mode file's `payWithGiftCard`.
import type { Request, Response } from "express";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { isItemSlug, itemOf } from "../../a04/catalogue.ts";
import type { CatalogueItem, ItemSlug } from "../../a04/catalogue.ts";
import { MAX_ROWS_PER_SCOPE, ScopeFull, insertOrder, money, orderOf } from "../../a04/orders.ts";
import { ScreeningDeclined, screenOrder } from "../../a04/screening.ts";
import { a04Storefront } from "../../a04/shop.ts";
import { tokenOf } from "../../session.ts";
import { QUIET, html, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory } from "../index.ts";

/** One customer's gift cards in one mode, by code. */
export interface GiftCards {
  /** The card's balance in whole SEK, or undefined for a card this customer doesn't have. */
  balance(code: string): Promise<number | undefined>;
  /** Writes the card's balance. */
  setBalance(code: string, n: number): Promise<void>;
  /** Takes `amount` off the card in one conditional UPDATE when the balance covers it: true when it did. */
  debitIfEnough(code: string, amount: number): Promise<boolean>;
  /** Puts `amount` back on the card. */
  credit(code: string, amount: number): Promise<void>;
}

/** What a payment answers: taken, or refused with a status and the customer's message. */
export type Paid = { ok: true } | { ok: false; status: number; message: string };

/** What a mode decides: how a gift card payment of `amount` checks and takes the balance around Fjordpay's screening. */
export type PayWithGiftCard = (cards: GiftCards, code: string, amount: number, session: string, screen: () => Promise<void>) => Promise<Paid>;

export const TOO_LOW: Extract<Paid, { ok: false }> = { ok: false, status: 402, message: "The gift card balance is too low." };
export const UNKNOWN_CARD = "We don't know that gift card.";
export const CHOOSE_ITEM = "Choose an item to buy.";

/** What the page sells (R9): the mittens, 449 SEK. */
export const GIFT_ITEM: ItemSlug = "mittens";
const MAX_CODE = 32;
/** History lines shown on the page (the newest). */
export const HISTORY_SHOWN = 6;

/** `item` and `giftcard` as posted; `code` is undefined when the field is missing, blank, too long or not text. */
export function parseBuy(body: unknown): { item?: ItemSlug; code?: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const item = typeof b["item"] === "string" && isItemSlug(b["item"]) ? b["item"] : undefined;
  const raw = typeof b["giftcard"] === "string" ? b["giftcard"].trim() : "";
  const code = raw.length > 0 && raw.length <= MAX_CODE && /^[A-Za-z0-9-]+$/.test(raw) ? raw : undefined;
  return { ...(item ? { item } : {}), ...(code ? { code } : {}) };
}

const CARD_WHERE = "WHERE scope = ? AND customer = ? AND code = ?";

/** The customer's cards in the mode (`<variant>/<mode>`). */
export function giftCardsOf(db: Pool, scope: string, customer: string): GiftCards {
  return {
    async balance(code) {
      const [rows] = await db.execute<RowDataPacket[]>(`SELECT balance FROM nordvik_a04.a04_giftcards ${CARD_WHERE}`, [scope, customer, code]);
      return rows[0] ? Number(rows[0]["balance"]) : undefined;
    },
    async setBalance(code, n) {
      await db.execute(`UPDATE nordvik_a04.a04_giftcards SET balance = ? ${CARD_WHERE}`, [n, scope, customer, code]);
    },
    async debitIfEnough(code, amount) {
      const [r] = await db.execute<ResultSetHeader>(`UPDATE nordvik_a04.a04_giftcards SET balance = balance - ? ${CARD_WHERE} AND balance >= ?`, [amount, scope, customer, code, amount]);
      return r.affectedRows === 1;
    },
    async credit(code, amount) {
      await db.execute(`UPDATE nordvik_a04.a04_giftcards SET balance = balance + ? ${CARD_WHERE}`, [amount, scope, customer, code]);
    },
  };
}

/** The same store, with a trace line for every balance the mode reads or writes, so the room sees the race. */
export function tracedCards(cards: GiftCards, note: (detail: string) => void): GiftCards {
  return {
    async balance(code) {
      const n = await cards.balance(code);
      note(`giftcard: read ${code}'s balance: ${n === undefined ? "none" : money(n)}`);
      return n;
    },
    async setBalance(code, n) {
      await cards.setBalance(code, n);
      note(`giftcard: wrote ${code}'s balance: ${money(n)}`);
    },
    async debitIfEnough(code, amount) {
      const ok = await cards.debitIfEnough(code, amount);
      note(`giftcard: took ${money(amount)} off ${code} if the balance covers it: ${ok ? "taken" : "not enough"}`);
      return ok;
    },
    async credit(code, amount) {
      await cards.credit(code, amount);
      note(`giftcard: put ${money(amount)} back on ${code}`);
    },
  };
}

/**
 * The paid order and the card's history line (−price, the order's number) in one transaction, each within the mode's
 * MAX_ROWS_PER_SCOPE (else ScopeFull, nothing written). The counts are plain reads on purpose: a locking read would
 * serialise two purchases at the same moment, the very race the lesson shows (they may go a few rows over the bound).
 */
export async function recordPurchase(db: Pool, scope: string, customer: string, code: string, item: CatalogueItem): Promise<number> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const id = await insertOrder(conn, scope, {
        customer,
        lines: [{ slug: item.slug, name: item.name, qty: 1, unitPrice: item.price }],
        charged: item.price,
        status: "placed",
        payment: "giftcard",
      });
      const [held] = await conn.execute<RowDataPacket[]>("SELECT COUNT(*) AS n FROM nordvik_a04.a04_giftcard_history WHERE scope = ?", [scope]);
      if (Number(held[0]?.["n"] ?? 0) >= MAX_ROWS_PER_SCOPE) throw new ScopeFull();
      await conn.execute("INSERT INTO nordvik_a04.a04_giftcard_history (scope, code, delta, order_id) VALUES (?, ?, ?, ?)", [scope, code, -item.price, id]);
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

export interface HistoryLine {
  delta: number;
  /** The order the line paid for; null for a load. */
  orderId: number | null;
  at: Date;
}

export interface CardView {
  code: string;
  balance: number;
  /** The newest HISTORY_SHOWN lines, newest first. */
  history: HistoryLine[];
}

/** The customer's gift card in the mode (the first by code), with its newest history lines, or undefined. */
export async function cardOf(db: Pool, scope: string, customer: string): Promise<CardView | undefined> {
  const [cards] = await db.execute<RowDataPacket[]>("SELECT code, balance FROM nordvik_a04.a04_giftcards WHERE scope = ? AND customer = ? ORDER BY code LIMIT 1", [scope, customer]);
  const card = cards[0];
  if (!card) return undefined;
  const code = String(card["code"]);
  const [lines] = await db.execute<RowDataPacket[]>(
    `SELECT delta, order_id, at FROM nordvik_a04.a04_giftcard_history WHERE scope = ? AND code = ? ORDER BY id DESC LIMIT ${HISTORY_SHOWN}`,
    [scope, code],
  );
  return {
    code,
    balance: Number(card["balance"]),
    history: lines.map((l) => ({
      delta: Number(l["delta"]),
      orderId: l["order_id"] === null ? null : Number(l["order_id"]),
      at: l["at"] instanceof Date ? l["at"] : new Date(String(l["at"])),
    })),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Day and minute as stored: mysql2 reads DATETIME in the process's zone, so use the local fields. */
const when = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const signedMoney = (n: number) => (n > 0 ? `+${money(n)}` : money(n));

export interface GiftCardView {
  card: CardView | undefined;
  item: CatalogueItem;
  /** What the last purchase did. */
  notice?: string;
  /** Why the last purchase was refused. */
  alert?: string;
}

/** The gift card page: balance, the notice or alert, "Buy with your gift card" and the card's history. */
export const giftCardPage = (nav: ShopNav, v: GiftCardView): string =>
  storefront(
    "Gift card",
    nav,
    html`${v.card
  ? html`<div class="head-row giftcard-head"><h1>Gift card ${v.card.code}</h1><p class="order-total">Balance <strong>${money(v.card.balance)}</strong></p></div>`
  : html`<h1>Gift card</h1><p class="muted">You have no gift card.</p>`}
${v.notice ? html`<p class="check-result" role="status">${v.notice}</p>` : ""}${v.alert ? html`<p class="alert" role="alert">${v.alert}</p>` : ""}
<section class="order-card giftcard-buy" aria-label="Buy with your gift card">
<form method="post" action="${nav.base}/buy" class="pick-form" autocomplete="off">
<span><strong>Buy with your gift card:</strong> ${v.item.name} · ${money(v.item.price)}</span>
<input type="hidden" name="item" value="${v.item.slug}">
<label>Gift card <input name="giftcard" maxlength="${MAX_CODE}" ${QUIET} required></label>
<button type="submit">Buy</button>
</form>
</section>
${v.card && v.card.history.length
  ? html`<div class="table-wrap"><table>
<thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col" class="num">Amount</th></tr></thead>
<tbody>${v.card.history.map(
      (l) =>
        html`<tr><td class="nowrap">${when(l.at)}</td><td>${l.orderId === null ? "Loaded" : html`<a href="${nav.base}/orders/${l.orderId}">Order #${l.orderId}</a>`}</td><td class="num">${signedMoney(l.delta)}</td></tr>`,
    )}</tbody>
</table></div>`
  : ""}`,
  );

const ORDER_ID = /^[1-9]\d{0,8}$/;

/** The mode's gift card page and purchase on the shared A04 storefront. */
export const withGiftCard =
  (payWithGiftCard: PayWithGiftCard): ModeFactory =>
  (deps) => {
    const sf = a04Storefront(deps, { links: [{ href: "/giftcard", label: "Gift card" }], landing: "giftcard" });
    const scope = sf.scope;
    const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
    const send = (res: Response, status: number, body: string) => res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
    const userOf = (req: Request) => sf.sessions.get(tokenOf(req));
    const unavailable = (res: Response) => void res.status(503).type("text").send("Service Unavailable");

    const page = async (req: Request, res: Response, customer: string, status: number, extra: { notice?: string; alert?: string } = {}) => {
      const item = await itemOf(deps.db, GIFT_ITEM);
      if (!item) return unavailable(res);
      send(res, status, giftCardPage(sf.nav(req), { card: await cardOf(deps.db, scope, customer), item, ...extra }));
    };

    sf.router.get("/giftcard", async (req, res) => {
      const user = userOf(req);
      if (!user) return void res.redirect(303, `${sf.base}/login`);
      const raw = typeof req.query["order"] === "string" ? req.query["order"] : "";
      const order = ORDER_ID.test(raw) ? await orderOf(deps.db, scope, user.username, Number(raw)) : undefined;
      const notice = order ? `Thank you! Order #${order.id} is placed · ${money(order.charged)} paid with your gift card.` : undefined;
      await page(req, res, user.username, 200, notice ? { notice } : {});
    });

    sf.router.post("/buy", async (req, res) => {
      const user = userOf(req);
      const session = tokenOf(req);
      if (!user || !session) return void res.redirect(303, `${sf.base}/login`);
      const refuse = (status: number, message: string) => {
        note(`giftcard: refused: ${message}`);
        return page(req, res, user.username, status, { alert: message });
      };
      const form = parseBuy(req.body);
      if (!form.item) return refuse(400, CHOOSE_ITEM);
      const item = await itemOf(deps.db, form.item);
      if (!item) return unavailable(res);
      const store = giftCardsOf(deps.db, scope, user.username);
      const code = form.code;
      if (code === undefined || (await store.balance(code)) === undefined) return refuse(404, UNKNOWN_CARD);

      let paid: Paid;
      try {
        paid = await payWithGiftCard(tracedCards(store, note), code, item.price, session, screenOrder);
      } catch (err) {
        if (err instanceof ScreeningDeclined) return refuse(402, err.message);
        throw err;
      }
      if (!paid.ok) return refuse(paid.status, paid.message);

      let id: number;
      try {
        id = await recordPurchase(deps.db, scope, user.username, code, item);
      } catch (err) {
        // The payment was taken but the order could not be written: give the money back.
        await store.credit(code, item.price).catch((back: unknown) => console.error("gift-card-race: putting the payment back on the card failed", back));
        if (err instanceof ScopeFull) return refuse(503, err.message);
        throw err;
      }
      note(`giftcard: order #${id}, ${item.name}, ${money(item.price)} paid with ${code}`);
      res.redirect(303, `${sf.base}/giftcard?order=${id}`);
    });

    return sf.router;
  };
