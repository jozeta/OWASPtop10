// One invoice: loading it (with or without the owner check), its page, its print view and the 404 for
// an invoice that isn't there. Ordinary, safe code (constant SQL, bound parameters, escaped views):
// the A01 lessons choose which loader a mode calls, and that choice is the lesson.
import type { PortalDeps } from "./variants/index.ts";
import { traceDbError, traceSql } from "./trace.ts";
import { badge, day, html, page, portal, sek } from "./views.ts";
import type { PortalNav } from "./views.ts";

export interface InvoiceRow {
  id: number;
  public_id: string;
  number: string;
  description: string;
  amount_sek: number;
  status: string;
  issued: Date;
  due: Date;
  customer_id: number;
  full_name: string;
  city: string;
  email: string;
}

/** An invoice by its row id (the number in `invoices/<id>`) or by its public UUID. */
export type InvoiceKey = { id: number } | { publicId: string };

const SELECT = `SELECT invoices.id, public_id, number, description, amount_sek, status, issued, due, customer_id, full_name, city, email
  FROM invoices JOIN customers ON customers.id = invoices.customer_id`;
const BY_ID = `${SELECT} WHERE invoices.id = $1`;
const BY_PUBLIC_ID = `${SELECT} WHERE public_id = $1`;
const OWN_BY_ID = `${BY_ID} AND customer_id = $2`;
const OWN_BY_PUBLIC_ID = `${BY_PUBLIC_ID} AND customer_id = $2`;
const OWNER_BY_ID = "SELECT customer_id FROM invoices WHERE id = $1";
const OWNER_BY_PUBLIC_ID = "SELECT customer_id FROM invoices WHERE public_id = $1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** PostgreSQL's INT: anything else can't be an invoice id (and would be a database error, not a 404). */
const isId = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647;

/** The key as a bound parameter, or undefined when it can't name any invoice. */
const keyParam = (by: InvoiceKey): number | string | undefined =>
  "id" in by ? (isId(by.id) ? by.id : undefined) : UUID.test(by.publicId) ? by.publicId.toLowerCase() : undefined;

const describe = (by: InvoiceKey) => ("id" in by ? `invoice ${by.id}` : `invoice ${by.publicId}`);

async function query(ctx: PortalDeps, sql: string, params: unknown[]): Promise<InvoiceRow | undefined> {
  traceSql(ctx, sql, params);
  try {
    const { rows } = await ctx.db.query<InvoiceRow>(sql, params);
    return rows[0];
  } catch (err) {
    traceDbError(ctx, err);
    throw err;
  }
}

/** Loads an invoice by id or public id, whoever it belongs to: there is no owner filter. */
export async function loadInvoice(ctx: PortalDeps, by: InvoiceKey): Promise<InvoiceRow | undefined> {
  const key = keyParam(by);
  if (key === undefined) return undefined;
  return query(ctx, "id" in by ? BY_ID : BY_PUBLIC_ID, [key]);
}

/**
 * Loads an invoice only if it belongs to `customerId` (`AND customer_id = $2`): another customer's
 * invoice is not found, exactly like a missing one. It writes the owner check as a trace note.
 */
export async function ownInvoice(ctx: PortalDeps, by: InvoiceKey, customerId: number): Promise<InvoiceRow | undefined> {
  const key = keyParam(by);
  if (key === undefined) {
    note(ctx, `owner check: ${describe(by)} is not an invoice id → refused`);
    return undefined;
  }
  const row = await query(ctx, "id" in by ? OWN_BY_ID : OWN_BY_PUBLIC_ID, [key, customerId]);
  if (row) {
    note(ctx, `owner check: ${describe(by)} belongs to customer ${row.customer_id}, session is customer ${customerId} → allowed`);
    return row;
  }
  // Only for the presenter's trace: whose invoice it was. Untraced (it is not the page's query), and
  // its answer never reaches the response, which is the same 404 either way, even when it fails.
  try {
    const { rows } = await ctx.db.query<{ customer_id: number }>("id" in by ? OWNER_BY_ID : OWNER_BY_PUBLIC_ID, [key]);
    const owner = rows[0];
    note(ctx, owner ? `owner check: ${describe(by)} belongs to customer ${owner.customer_id}, session is customer ${customerId} → refused` : `owner check: ${describe(by)} does not exist → refused`);
  } catch {
    note(ctx, `owner check: ${describe(by)}: could not look up the owner → refused`);
  }
  return undefined;
}

function note(ctx: PortalDeps, detail: string): void {
  ctx.trace({ variant: ctx.variant, mode: ctx.mode, kind: "note", detail });
}

/** An invoice's page: who it is billed to, the dates, the item and the amount, and (if given) a Print link. */
export function invoicePage(nav: PortalNav, inv: InvoiceRow, links: { print?: string }): string {
  return portal(
    `Invoice ${inv.number}`,
    nav,
    html`<div class="head-row"><h1>Invoice ${inv.number} ${badge(inv.status)}</h1>
<p class="actions">${links.print ? html`<a href="${links.print}">Print</a>` : ""}<a href="${nav.base}/invoices">All invoices</a></p></div>
<p class="billed">Billed to ${inv.full_name}, ${inv.city}</p>
<dl class="facts">
<div><dt>Item</dt><dd title="${inv.description}">${inv.description}</dd></div>
<div><dt>Issued</dt><dd>${day(inv.issued)}</dd></div>
<div><dt>Due</dt><dd>${day(inv.due)}</dd></div>
<div><dt>Amount</dt><dd class="amount">${sek(inv.amount_sek)}</dd></div>
</dl>`,
  );
}

/** The print view: the invoice alone, no header nav. */
export function printPage(inv: InvoiceRow): string {
  return page(
    `Invoice ${inv.number}`,
    html`<main class="print">
<p class="brand">Nordvik</p>
<h1>Invoice ${inv.number}</h1>
<p>Billed to ${inv.full_name}, ${inv.city}</p>
<table>
<tbody>
<tr><th scope="row">Item</th><td>${inv.description}</td></tr>
<tr><th scope="row">Issued</th><td>${day(inv.issued)}</td></tr>
<tr><th scope="row">Due</th><td>${day(inv.due)}</td></tr>
<tr><th scope="row">Amount</th><td class="num">${sek(inv.amount_sek)}</td></tr>
</tbody>
</table>
<p class="muted small">Nordvik AB · Pay to bankgiro 000-0000 by the due date, quoting ${inv.number}.</p>
</main>`,
  );
}

/**
 * The 404 body for an invoice that isn't there, the same for one that belongs to someone else: it uses
 * only the nav's base and links (never who is signed in), so it can't tell the two apart.
 */
export function invoiceNotFound(nav: PortalNav): string {
  return portal(
    "Invoice not found",
    { base: nav.base, ...(nav.links ? { links: nav.links } : {}), user: { username: "", role: "customer" } },
    html`<h1>Invoice not found</h1>
<p class="muted">We couldn't find that invoice.</p>
<p><a class="button" href="${nav.base}/invoices">Back to my invoices</a></p>`,
  );
}
