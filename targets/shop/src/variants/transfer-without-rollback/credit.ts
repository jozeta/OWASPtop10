// A10:2025 transfer-without-rollback's shop: Anna's Store credit page (`credit`) with her store credit, its last move's
// message and her gift card's balance, and the form "Move to your gift card" (`amount`, `memo`); `POST credit/move`
// checks the form, asks the mode to move the money and 303s back to `credit` with what happened. Ordinary, safe code,
// the same in every mode: the pages, the form's bounds, the store (one bound-parameter UPDATE per move, scoped to the
// mode, the customer and her card, each traced with its outcome). How the two writes are put together, and what
// happens when the second one fails, is the mode file's `moveToGiftCard`.
import type { Request, Response, Router } from "express";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import type { StorefrontContext } from "../../storefront.ts";
import { QUIET, html, sek, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** MySQL's code for a write a CHECK constraint refused (store credit below zero). */
export const CHECK_VIOLATED = "ER_CHECK_CONSTRAINT_VIOLATED";
/** Anna's gift card, the one the moves credit. */
export const GIFT_CARD = "GC-3012-4471";
/** The lab's bounds on the form (outside the Fix diff). */
export const MAX_AMOUNT = 10_000;
export const MAX_MEMO = 200;
const AMOUNT = /^[1-9]\d{0,4}$/;

/** The three writes a move is made of, each one bound-parameter UPDATE. */
export interface CreditMoves {
  /** Adds `amount` to the gift card. */
  creditCard(amount: number): Promise<void>;
  /** Takes `amount` off the store credit and keeps `memo` as its last move (the CHECK refuses a balance below zero). */
  debitCredit(amount: number, memo: string): Promise<void>;
  /** Takes `amount` back off the gift card. */
  undoCardCredit(amount: number): Promise<void>;
}

/** The same writes on one pooled connection, inside a transaction the caller begins and ends. */
export interface CreditSession extends CreditMoves {
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  /** Gives the connection back to the pool (a no-op once `discard` ran). */
  release(): void;
  /** Destroys the connection instead of pooling it (its transaction may still be open); the later `release` does nothing. */
  discard(): void;
}

export interface CreditStore extends CreditMoves {
  /** One pooled connection for a transaction. */
  session(): Promise<CreditSession>;
}

/** A transfer the shop refused, with the reason the page names. */
export class TransferRefused extends Error {
  readonly reason: "not-enough" | "nothing-moved";
  constructor(reason: "not-enough" | "nothing-moved") {
    super(`transfer refused: ${reason}`);
    this.name = "TransferRefused";
    this.reason = reason;
  }
}

/** What a mode decides: how the two writes of a move are made, and what an error between them leaves behind. */
export type MoveToGiftCard = (store: CreditStore, amount: number, memo: string) => Promise<void>;

/** `amount` (one string, 1 to 10 000) and `memo` (one string, missing → "", at most 200 characters) as posted. */
export function parseMove(body: unknown): { amount: number; memo: string } | "amount" | "memo" {
  const b = (body ?? {}) as Record<string, unknown>;
  const raw = b["amount"];
  if (typeof raw !== "string" || !AMOUNT.test(raw) || Number(raw) > MAX_AMOUNT) return "amount";
  const memo = b["memo"] ?? "";
  if (typeof memo !== "string" || memo.length > MAX_MEMO) return "memo";
  return { amount: Number(raw), memo };
}

const CARD_SQL = "UPDATE nordvik_2025.giftcards SET balance = balance + ? WHERE scope = ? AND customer = ? AND code = ?";
const DEBIT_SQL = "UPDATE nordvik_2025.store_credit SET balance = balance - ?, memo = ? WHERE scope = ? AND customer = ?";
const UNDO_SQL = "UPDATE nordvik_2025.giftcards SET balance = balance - ? WHERE scope = ? AND customer = ? AND code = ?";

/** Where a move's statement runs: the shop's pool, or one pooled connection. */
type Runner = Pick<PoolConnection, "execute">;

/** An UPDATE of one known row that matched none is a failure, not a success. */
const ONE_ROW = (res: unknown): void => {
  if ((res as [{ affectedRows?: unknown }] | undefined)?.[0]?.affectedRows !== 1) throw Object.assign(new Error("update matched no row"), { code: "NO_ROW" });
};

/** The customer's store credit and gift card in the mode (`<variant>/<mode>`), on the pool or on one connection. */
export function creditStoreOf(deps: ShopDeps, customer: string): CreditStore {
  const scope = `${deps.variant}/${deps.mode}`;
  const trace = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail });
  const codeOf = (err: unknown) => String((err as { code?: unknown } | null)?.code ?? (err as Error | null)?.name ?? "error");
  /** Runs one statement (`run`: the constant `sql` with `params`) and traces it with its outcome: `ok` or the error's code. */
  const traced = async (sql: string, params: Array<string | number>, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch (err) {
      trace(`${sql}\n-- params: ${JSON.stringify(params)} → ${codeOf(err)}`);
      throw err;
    }
    trace(`${sql}\n-- params: ${JSON.stringify(params)} → ok`);
  };
  const moves = (db: Runner): CreditMoves => ({
    creditCard: (amount) => {
      const params = [amount, scope, customer, GIFT_CARD];
      return traced(CARD_SQL, params, async () => ONE_ROW(await db.execute(CARD_SQL, params)));
    },
    debitCredit: (amount, memo) => {
      const params = [amount, memo, scope, customer];
      return traced(DEBIT_SQL, params, async () => ONE_ROW(await db.execute(DEBIT_SQL, params)));
    },
    undoCardCredit: (amount) => {
      const params = [amount, scope, customer, GIFT_CARD];
      return traced(UNDO_SQL, params, async () => ONE_ROW(await db.execute(UNDO_SQL, params)));
    },
  });
  /** A transaction statement on the connection, traced like the writes. */
  const step = async (what: "START TRANSACTION" | "COMMIT" | "ROLLBACK", run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      trace(`${what} → ${codeOf(err)}`);
      throw err;
    }
    trace(`${what} → ok`);
  };
  return {
    ...moves(deps.db),
    async session() {
      const conn = await deps.db.getConnection();
      let done = false;
      return {
        ...moves(conn),
        begin: () => step("START TRANSACTION", () => conn.beginTransaction()),
        commit: () => step("COMMIT", () => conn.commit()),
        rollback: () => step("ROLLBACK", () => conn.rollback()),
        release: () => {
          if (!done) conn.release();
          done = true;
        },
        discard: () => {
          if (!done) conn.destroy();
          done = true;
        },
      };
    },
  };
}

/** What the page shows: the store credit (with its last move's message) and the gift card, or nothing. */
export interface Balances {
  credit: number;
  memo: string;
  card: { code: string; balance: number } | undefined;
}

/** The customer's balances in the mode, or undefined when she has no store credit. */
export async function balancesOf(deps: ShopDeps, customer: string): Promise<Balances | undefined> {
  const scope = `${deps.variant}/${deps.mode}`;
  const [credit] = await deps.db.execute<RowDataPacket[]>("SELECT balance, memo FROM nordvik_2025.store_credit WHERE scope = ? AND customer = ?", [scope, customer]);
  const row = credit[0];
  if (!row) return undefined;
  const [cards] = await deps.db.execute<RowDataPacket[]>("SELECT code, balance FROM nordvik_2025.giftcards WHERE scope = ? AND customer = ? ORDER BY code LIMIT 1", [scope, customer]);
  const card = cards[0];
  return {
    credit: Number(row["balance"]),
    memo: String(row["memo"] ?? ""),
    card: card ? { code: String(card["code"]), balance: Number(card["balance"]) } : undefined,
  };
}

export const MESSAGES = {
  failed: "Something went wrong. Please try again.",
  "not-enough": "You don't have enough store credit.",
  "nothing-moved": "The transfer didn't go through. Nothing was moved.",
  amount: "Enter an amount from 1 to 10 000 SEK.",
  memo: "Keep the message under 200 characters.",
} as const;

/** The notice or alert a `credit?…` query names; anything else shows none. */
export function outcomeOf(query: Request["query"]): { notice?: string; alert?: string } {
  const moved = query["moved"];
  if (typeof moved === "string" && AMOUNT.test(moved) && Number(moved) <= MAX_AMOUNT) return { notice: `Moved ${sek(Number(moved))} to your gift card.` };
  const refused = query["refused"];
  if (refused === "not-enough" || refused === "nothing-moved") return { alert: MESSAGES[refused] };
  const invalid = query["invalid"];
  if (invalid === "amount" || invalid === "memo") return { alert: MESSAGES[invalid] };
  if (query["failed"] === "1") return { alert: MESSAGES.failed };
  return {};
}

/** The Store credit page: the outcome, both balances, and the form "Move to your gift card". */
export const creditPage = (nav: ShopNav, b: Balances | undefined, outcome: { notice?: string; alert?: string }): string =>
  storefront(
    "Store credit",
    nav,
    html`<div class="credit-page"><h1>Store credit</h1>
${outcome.notice ? html`<p class="check-result" role="status">${outcome.notice}</p>` : ""}${outcome.alert ? html`<p class="alert" role="alert">${outcome.alert}</p>` : ""}
${b
  ? html`<div class="stats credit-stats">
<div><span class="stat-label">Store credit</span><span class="stat-value">${sek(b.credit)}</span>${b.memo ? html`<span class="stat-label">Last move: ${b.memo}</span>` : ""}</div>
${b.card ? html`<div><span class="stat-label">Gift card ${b.card.code}</span><span class="stat-value">${sek(b.card.balance)}</span></div>` : ""}
</div>
<section class="order-card credit-move" aria-label="Move to your gift card">
<form method="post" action="${nav.base}/credit/move" class="pick-form" autocomplete="off">
<strong>Move to your gift card</strong>
<label>Amount (SEK) <input name="amount" inputmode="numeric" ${QUIET} required></label>
<label>Message <input name="memo" ${QUIET}></label>
<button type="submit">Move</button>
</form>
</section>`
  : html`<p class="muted">You have no store credit.</p>`}</div>`,
  );

/** The mode's Store credit page and move on the shop's storefront (P-F12: its `extend` and `ctx.userOf`). */
export function creditRouter(deps: ShopDeps, move: MoveToGiftCard): Router {
  const routes = (router: Router, ctx: StorefrontContext) => {
    const back = (res: Response, query: string) => res.redirect(303, `${ctx.base}/credit?${query}`);
    router.get("/credit", async (req, res) => {
      const user = ctx.userOf(req);
      if (!user) return void res.redirect(303, `${ctx.base}/login`);
      const balances = await balancesOf(deps, user.username);
      res.type("html").setHeader("cache-control", "no-store").send(creditPage(sf.nav(req), balances, outcomeOf(req.query)));
    });
    router.post("/credit/move", async (req, res) => {
      const user = ctx.userOf(req);
      if (!user) return void res.redirect(303, `${ctx.base}/login`);
      const form = parseMove(req.body);
      if (form === "amount" || form === "memo") return void back(res, `invalid=${form}`);
      // A customer with no store credit has nothing to move: the page says so.
      if (!(await balancesOf(deps, user.username))) return void res.redirect(303, `${ctx.base}/credit`);
      try {
        await move(creditStoreOf(deps, user.username), form.amount, form.memo);
      } catch (err) {
        if (err instanceof TransferRefused) return void back(res, `refused=${err.reason}`);
        return void back(res, "failed=1");
      }
      back(res, `moved=${form.amount}`);
    });
  };
  const sf = createStorefront(deps, { links: [{ href: "/credit", label: "Store credit" }], landing: "credit", extend: routes });
  return sf.router;
}
