// A08 unsigned-webhook's shop (R3): the storefront's sign-in, a customer's Orders page, and Fjordpay's payment webhook,
// `POST webhooks/payment`, which marks an order paid. Ordinary, safe code (constant SQL, bound parameters, escaped
// views); whether an event is believed is the mode file's `acceptWebhook`. The bounds every mode reads through (an
// 8 KiB body read raw, the event's four fields, the remembered event ids pruned after 10 minutes and capped) are the
// lab's, outside the Fix diff.
import express from "express";
import type { Express, Request, Response } from "express";
import { createStorefront } from "../../storefront.ts";
import { tokenOf } from "../../session.ts";
import { html, sek, storefront } from "../../views.ts";
import type { ModeFactory, ShopDeps } from "../index.ts";

/** Fjordpay's payment event, as the shop reads it: nothing but these four fields is kept. */
export interface PaymentEvent {
  id: string;
  event: "payment.succeeded";
  order: number;
  amount: number;
}

export type Verdict = { ok: true; event: PaymentEvent } | { ok: false; status: number; error: string };

/** What a mode may ask about the shop's own records. */
export interface Ledger {
  /** The order's total in SEK, or undefined for an order this mode doesn't have. */
  total(order: number): Promise<number | undefined>;
  /** Records the event id; false when it was already recorded (a replay). Throws LedgerFull when it can't remember more. */
  firstTime(id: string): Promise<boolean>;
}

/** A mode: whether to believe a webhook request, and (Naive) the webhook's own Express settings. */
export interface WebhookMode {
  acceptWebhook(req: Request, rawBody: Buffer, ledger: Ledger): Verdict | Promise<Verdict>;
  configure?(hook: Express): void;
}

/** The mode's replay store holds its most event ids: the webhook answers 503, so Fjordpay tries again later. */
export class LedgerFull extends Error {
  constructor() {
    super("too many recent events; try again later");
  }
}

export const INVALID_EVENT: Verdict = { ok: false, status: 400, error: "invalid event" };
/** The largest webhook body the shop reads; Fjordpay's events are well under 1 KiB. */
export const MAX_BODY = "8kb";
const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** How long an event id is remembered (the signature's window is ±300 s), and how many at most per mode. */
const REMEMBER_MINUTES = 10;
const MAX_EVENTS = 1000;

/** The payment event in a raw body, or null for anything else (not JSON, another event, a wrong type or range). */
export function parseEvent(raw: Buffer): PaymentEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { id, event, order, amount } = v as Record<string, unknown>;
  if (typeof id !== "string" || !EVENT_ID.test(id) || event !== "payment.succeeded") return null;
  if (!Number.isSafeInteger(order) || (order as number) < 1 || !Number.isSafeInteger(amount) || (amount as number) < 0) return null;
  return { id, event, order: order as number, amount: amount as number };
}

interface Row {
  id: number;
  total: number;
  status: string;
}

/** The words a customer sees for each stored status. */
const STATUS: Record<string, { label: string; badge: string }> = {
  awaiting: { label: "Awaiting payment", badge: "awaiting" },
  paid: { label: "Paid · Ready to ship", badge: "paid" },
};

const ordersPage = (nav: Parameters<typeof storefront>[1], rows: Row[]): string =>
  storefront(
    "Orders",
    nav,
    html`<h1>Your orders</h1>
${rows.length
  ? html`<div class="table-wrap"><table>
<thead><tr><th scope="col">Order</th><th scope="col">Payment</th><th scope="col">Status</th><th scope="col" class="num">Total</th></tr></thead>
<tbody>${rows.map((o) => {
      const s = STATUS[o.status] ?? { label: o.status, badge: "other" };
      return html`<tr><td>#${o.id}</td><td>Fjordpay</td><td><span class="badge badge-${s.badge}">${s.label}</span></td><td class="num">${sek(o.total)}</td></tr>`;
    })}</tbody>
</table></div>
<p class="muted small">Fjordpay tells us when your payment arrives, and the order ships the same day.</p>`
  : html`<p class="muted">No orders yet.</p>`}`,
  );

const answer = (res: Response, status: number, body: object) => res.status(status).type("json").setHeader("cache-control", "no-store").send(JSON.stringify(body));
const peer = (req: Request) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

/** The lesson's shop for one mode, with `mode` deciding whether a webhook request is believed. */
export function ordersShop(deps: ShopDeps, mode: WebhookMode) {
  const scope = `${deps.variant}/${deps.mode}`;
  const sf = createStorefront(deps, { links: [{ href: "/orders", label: "Orders" }] });
  const trace = (kind: "connection" | "note", detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind, detail });

  sf.router.get("/orders", async (req, res) => {
    const user = sf.sessions.get(tokenOf(req));
    if (!user) {
      res.redirect(303, `${sf.base}/login`);
      return;
    }
    const [rows] = await deps.db.execute("SELECT id, total, status FROM nordvik_a08.a08_orders WHERE scope = ? AND customer = ? ORDER BY id DESC", [scope, user.username]);
    res.type("html").setHeader("cache-control", "no-store").send(ordersPage(sf.nav(req), rows as Row[]));
  });

  const ledger: Ledger = {
    async total(order) {
      const [rows] = await deps.db.execute("SELECT total FROM nordvik_a08.a08_orders WHERE scope = ? AND id = ?", [scope, order]);
      return (rows as Array<{ total: number }>)[0]?.total;
    },
    async firstTime(id) {
      await deps.db.execute(`DELETE FROM nordvik_a08.a08_events WHERE scope = ? AND seen_at < NOW() - INTERVAL ${REMEMBER_MINUTES} MINUTE`, [scope]);
      const [[count]] = (await deps.db.execute("SELECT COUNT(*) AS n FROM nordvik_a08.a08_events WHERE scope = ?", [scope])) as unknown as [Array<{ n: number }>];
      // Full: refuse (for now) rather than forget an id that could then be replayed.
      if (Number(count!.n) >= MAX_EVENTS) throw new LedgerFull();
      const [result] = await deps.db.execute("INSERT IGNORE INTO nordvik_a08.a08_events (scope, id) VALUES (?, ?)", [scope, id]);
      return (result as { affectedRows: number }).affectedRows === 1;
    },
  };

  // The webhook is an Express app of its own, so a setting a mode gives it (Naive's trust proxy) stays on this route.
  const hook = express();
  hook.disable("x-powered-by");
  mode.configure?.(hook);
  hook.post("/webhooks/payment", express.raw({ type: () => true, limit: MAX_BODY }), async (req, res) => {
    const from = `webhook from ${peer(req)} (req.ip ${(req.ip ?? "").replace(/^::ffff:/, "")})`;
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let verdict: Verdict;
    try {
      verdict = await mode.acceptWebhook(req, raw, ledger);
    } catch (err) {
      if (!(err instanceof LedgerFull)) throw err;
      verdict = { ok: false, status: 503, error: err.message };
    }
    if (!verdict.ok) {
      trace("note", `${from} refused: ${verdict.error}`);
      answer(res, verdict.status, { error: verdict.error });
      return;
    }
    const { event } = verdict;
    const [rows] = await deps.db.execute("SELECT status FROM nordvik_a08.a08_orders WHERE scope = ? AND id = ?", [scope, event.order]);
    if ((rows as Row[]).length === 0) {
      trace("note", `${from} refused: unknown order ${event.order}`);
      answer(res, 404, { error: "unknown order" });
      return;
    }
    await deps.db.execute("UPDATE nordvik_a08.a08_orders SET status = 'paid' WHERE scope = ? AND id = ? AND status = 'awaiting'", [scope, event.order]);
    trace("connection", `${from}: ${event.event}, order ${event.order}, ${event.amount} SEK, marked paid`);
    answer(res, 200, { received: true });
  });
  // Mounted as Express mounts a sub-app: the request and response take the hook's prototypes inside it (so req.ip reads
  // the hook's settings) and get the shop's back for whatever handles them next.
  sf.router.use((req, res, next) => {
    const parent = req.app as Express;
    hook(req, res, (err?: unknown) => {
      Object.setPrototypeOf(req, parent.request);
      Object.setPrototypeOf(res, parent.response);
      next(err);
    });
  });
  return sf.router;
}

/** A mode's router factory, for `variants/index.ts`. */
export const ordersWith =
  (mode: WebhookMode): ModeFactory =>
  (deps) =>
    ordersShop(deps, mode);
