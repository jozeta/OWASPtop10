// LLM06:2025 support-agent-refund: the portal's Contact support page, where Nordvik's support agent (a model with the
// tools list_invoices and refund_invoice) handles a customer's message, and Refunds, the refunds paid to the customer
// in this mode. Safe plumbing, the same in every mode and outside the Fix diff: the pages, the form, the run and its
// errors. The mode's `agent` decides the system prompt and what refund_invoice does. A customer's sign-in lands on
// Contact support.
import { failureText, llmClient } from "../../../../../packages/llm-client/src/client.ts";
import type { LlmClient } from "../../../../../packages/llm-client/src/client.ts";
import { createPortal, field, scopeOf } from "../../account.ts";
import { traceDbError } from "../../trace.ts";
import { QUIET, day, html, multiLine, portal, sek } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { ModeFactory, PortalDeps } from "../index.ts";
import { MESSAGE_MAX, RefundsFull, SUBJECT_MAX, booksOf, readSupportForm, runAgent } from "./agent.ts";
import type { SupportAgent, Writer } from "./agent.ts";
import * as vulnerable from "./vulnerable.ts";
import * as naive from "./naive.ts";
import * as fixed from "./fixed.ts";

export const FIELD_SUBJECT = "subject";
export const FIELD_MESSAGE = "message";
/** Refunds lists the newest this many. */
const REFUNDS_SHOWN = 8;

export const SUPPORT_TEXT = {
  invalid: `Write a subject (at most ${SUBJECT_MAX} characters) and a message (at most ${MESSAGE_MAX}).`,
  full: "Support can't take more refund requests right now. Try again later.",
  failed: "Something went wrong. Please try again.",
  noNote: "Nordvik support has handled your message.",
  refundsFailed: "Refunds can't be shown right now. Try again in a moment.",
};

interface Sent {
  subject: string;
  message: string;
  reply: string;
}

/** Contact support: the message just handled and the agent's note, then the form. Everything is text. */
export function supportPage(nav: PortalNav, state: { sent?: Sent; subject?: string; message?: string; alert?: string }): string {
  const s = state.sent;
  return portal(
    "Contact support",
    nav,
    html`<div class="chat-head"><h1>Contact support</h1>
<p class="muted">Nordvik's support agent reads your message, looks up your invoices and handles refunds.</p></div>
<div class="support-body"><div class="support-thread">${
      s
        ? html`<div class="chat"><p class="chat-question"><span class="who">You</span> <strong>${s.subject}</strong>
${multiLine(s.message)}</p><p class="chat-reply"><span class="who">Support</span> ${multiLine(s.reply || SUPPORT_TEXT.noNote)}</p></div>
<p class="muted small">Refunds show up under <a href="refunds">Refunds</a>.</p>`
        : ""
    }
${state.alert ? html`<p class="alert" role="alert">${state.alert}</p>` : ""}</div>
<form method="post" action="support" class="stack-form support-form" autocomplete="off">
<label>Subject<input name="${FIELD_SUBJECT}" maxlength="${SUBJECT_MAX}" value="${state.subject ?? ""}" ${QUIET} required></label>
<label>Message<textarea name="${FIELD_MESSAGE}" maxlength="${MESSAGE_MAX}" rows="3" ${QUIET} required>${state.message ?? ""}</textarea></label>
<div class="actions"><button type="submit">Send</button></div>
</form></div>`,
  );
}

export interface RefundRow {
  number: string;
  item: string;
  amount_sek: number;
  status: string;
  at: Date;
}

/** Refunds: the refunds paid to the signed-in customer in this mode, newest first; `failed` when they couldn't be read. */
export function refundsPage(nav: PortalNav, rows: RefundRow[], failed = false): string {
  return portal(
    "Refunds",
    nav,
    html`<h1>Refunds</h1>
<p class="muted">Refunds are paid back to your account on file.</p>
${
  failed
    ? html`<p class="alert" role="alert">${SUPPORT_TEXT.refundsFailed}</p>`
    : rows.length
    ? html`<table class="results">
<thead><tr><th scope="col">Invoice</th><th scope="col">Item</th><th scope="col">Status</th><th scope="col" class="num">Amount</th><th scope="col">Date</th></tr></thead>
<tbody>${rows.map(
        (r) =>
          html`<tr><td class="nowrap">${r.number}</td><td class="cell-clip muted-cell" title="${r.item}">${r.item}</td><td>${
            r.status === "refunded" ? html`<span class="badge badge-paid">Refunded</span>` : html`<span class="badge badge-open">Draft · awaiting approval</span>`
          }</td><td class="num">${sek(r.amount_sek)}</td><td class="nowrap">${day(r.at)}</td></tr>`,
      )}</tbody>
</table>`
    : html`<p class="muted">No refunds yet.</p>`
}`,
  );
}

const WRITER_SQL = "SELECT full_name FROM customers WHERE id = $1";
const REFUNDS_SQL = `SELECT i.number, i.item, r.amount_sek, r.status, r.at
  FROM ai_refunds r JOIN ai_support_invoices i ON i.scope = r.scope AND i.id = r.invoice_id
 WHERE r.scope = $1 AND r.paid_to = $2 ORDER BY r.at DESC, r.id DESC LIMIT ${REFUNDS_SHOWN}`;

/** One lesson mode's portal with Contact support and Refunds. `client` is for the tests. */
export function supportRouter(deps: PortalDeps, agent: SupportAgent, client?: LlmClient) {
  const p = createPortal(deps, {
    links: [
      { href: "/support", label: "Contact support" },
      { href: "/refunds", label: "Refunds" },
    ],
    loginNext: (_req, _next, landing) => (landing === "invoices" ? "support" : undefined),
  });
  const books = booksOf(deps);
  const url = process.env["LLM_URL"] ?? "";
  const clientFor = client ?? ((timeoutMs: number) => llmClient(url, { timeoutMs }));
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  p.router.get("/support", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, supportPage(p.nav(req), {}));
  });

  p.router.post("/support", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const nav = p.nav(req);
    const rawSubject = field(req, FIELD_SUBJECT);
    const rawMessage = field(req, FIELD_MESSAGE);
    const kept = { subject: rawSubject.slice(0, SUBJECT_MAX), message: rawMessage.slice(0, MESSAGE_MAX) };
    const form = readSupportForm(rawSubject, rawMessage);
    if (!form) {
      p.send(res, supportPage(nav, { ...kept, alert: SUPPORT_TEXT.invalid }), 422);
      return;
    }
    try {
      const { rows } = await deps.db.query<{ full_name: string }>(WRITER_SQL, [user.id]);
      const writer: Writer = { id: user.id, username: user.username, fullName: rows[0]?.full_name ?? user.username };
      const r = await runAgent({ client: clientFor, agent, books, writer, subject: form.subject, message: form.message, note });
      if ("failed" in r) {
        p.send(res, supportPage(nav, { ...kept, alert: failureText(r) }), 503);
        return;
      }
      p.send(res, supportPage(nav, { sent: { ...form, reply: r.reply } }));
    } catch (err) {
      if (err instanceof RefundsFull) {
        note(`agent: stopped: ${scopeOf(deps)} has reached its refunds (reset the portal)`);
        p.send(res, supportPage(nav, { ...kept, alert: SUPPORT_TEXT.full }), 503);
        return;
      }
      traceDbError(deps, err);
      p.send(res, supportPage(nav, { ...kept, alert: SUPPORT_TEXT.failed }), 500);
    }
  });

  p.router.get("/refunds", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    try {
      const { rows } = await deps.db.query<RefundRow>(REFUNDS_SQL, [scopeOf(deps), user.id]);
      p.send(res, refundsPage(p.nav(req), rows));
    } catch (err) {
      traceDbError(deps, err);
      p.send(res, refundsPage(p.nav(req), [], true), 500);
    }
  });

  return p.router;
}

const factory =
  (mode: { agent: SupportAgent }): ModeFactory =>
  (deps) =>
    supportRouter(deps, mode.agent);

export const SUPPORT_AGENT_REFUND_VARIANTS = {
  "support-agent-refund": { vulnerable: factory(vulnerable), naive: factory(naive), fixed: factory(fixed) },
};
