// The pages of the verbose-errors lesson (A05): the invoice search, `invoices/search?from=<date>`, its JSON twin
// `api/invoices/search?from=<date>`, and the two ways of answering when the search fails. Both run one constant,
// bound statement on the reporting database (`REPORTS_DATABASE_URL`, a read-only role), so a date Postgres can't
// read is an ordinary database error, not an injection. What a mode decides is only how an error is answered
// (`ErrorPolicy`, in the mode files): the development error page (`detailed`: the error, the SQL, the stack, the
// request and the app's settings) or a generic message with a reference, the details going to the server's log.
// The routes and the renderers are ordinary, safe code: every value is escaped, and the stack is capped.
import { randomBytes } from "node:crypto";
import type { Request, Response, Router } from "express";
import pg from "pg";
import { createPortal } from "../../account.ts";
import { traceSql } from "../../trace.ts";
import { QUIET, day, html, invoicesTable, page, portal } from "../../views.ts";
import type { Invoice, PortalNav } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** How a failed search is answered, on the HTML page and on the JSON API. */
export type ErrorPolicy = { page: "detailed" | "generic"; api: "detailed" | "generic" };

/** What the search needs of the reporting database (a pg pool, or a stand-in in the unit tests). */
export interface Reports {
  query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }>;
}

export const SEARCH_SQL = "SELECT number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 AND issued >= $2::date ORDER BY issued DESC";

/** The settings the development error page reports, as a framework's debug page lists its configuration. */
export const DEBUG_SETTINGS = ["NODE_ENV", "REPORTS_DATABASE_URL", "FETCHER_URL", "MAIL_URL"] as const;

/**
 * The settings' values: NODE_ENV is the development renderer's own (the portal's environment is not changed), the
 * rest come from the environment.
 */
export function debugSettings(env: Record<string, string | undefined> = process.env): Record<string, string> {
  return Object.fromEntries(DEBUG_SETTINGS.map((k) => [k, k === "NODE_ENV" ? "development" : (env[k] ?? "")]));
}

/** Everything the development error page shows about one error. */
export interface ErrorReport {
  /** The error's class, as the page's title names it (`DatabaseError`). */
  type: string;
  message: string;
  query: { sql: string; params: unknown[] };
  stack: string;
  /** The request: method, the path under the mode's base, and the query string's fields. */
  request: { method: string; path: string; query: Record<string, string> };
  settings: Record<string, string>;
}

/** Text from an error is shown at most this long. */
const SHOWN = 4096;
const capped = (s: string): string => (s.length > SHOWN ? `${s.slice(0, SHOWN)}…` : s);

/** The development error page: the framework's own look, not the portal's (no header, no navigation). */
export const detailedPage = (r: ErrorReport): string =>
  page(
    `${r.type} at ${r.request.path}`,
    html`<main class="debug">
<header class="debug-head"><h1>${r.type} at ${r.request.path}</h1><p class="debug-env">Development error page · Nordvik portal</p></header>
<section class="debug-message"><h2>Message</h2><p>${capped(r.message)}</p></section>
<section class="debug-query"><h2>Query</h2><pre>${capped(r.query.sql)}</pre><p class="debug-params">Parameters: <code>${capped(JSON.stringify(r.query.params))}</code></p></section>
<section class="debug-stackbox"><h2>Stack</h2><pre class="debug-stack">${capped(r.stack)}</pre></section>
<section class="debug-request"><h2>Request</h2><table class="debug-table"><tbody>
<tr><th>Method</th><td>${r.request.method}</td></tr>
<tr><th>Path</th><td>${r.request.path}</td></tr>
<tr><th>Query</th><td>${Object.entries(r.request.query).map(([k, v], i) => html`${i ? "; " : ""}${k} = ${v}`)}</td></tr>
</tbody></table></section>
<section class="debug-settings"><h2>Settings</h2><table class="debug-table"><tbody>
${Object.entries(r.settings).map(([k, v]) => html`<tr><th>${k}</th><td>${v}</td></tr>\n`)}</tbody></table></section>
</main>`,
  );

/** The development error answer of the JSON API: the same fields as the page. */
export const detailedJson = (r: ErrorReport) => ({
  error: `${r.type}: ${r.message}`,
  query: r.query,
  stack: r.stack,
  request: r.request,
  settings: r.settings,
});

/** The production error page: the portal's own layout, a message and the reference, nothing about the error. */
export const genericPage = (nav: PortalNav, reference: string): string =>
  portal(
    "Something went wrong",
    nav,
    html`<h1>Something went wrong</h1>
<p class="muted">We couldn't finish your search. Please try again, or contact customer service and give them this reference.</p>
<p>Reference: <code>${reference}</code></p>
<p><a class="button" href="${nav.base}/invoices/search">Back to the search</a></p>`,
  );

export const genericJson = (reference: string) => ({ error: "Something went wrong", reference });

/** The search page: the form, then (after a search) the results and their JSON link. */
const searchPage = (nav: PortalNav, from: string, rows?: Invoice[]): string =>
  portal(
    "Search invoices",
    nav,
    html`<h1>Search invoices</h1>
<form method="get" action="${nav.base}/invoices/search" class="row-form" autocomplete="off">
<label>From date<input name="from" value="${from}" placeholder="2021-10-01" ${QUIET} required></label>
<button type="submit">Search</button>
</form>
${
  rows === undefined
    ? html`<p class="muted small">Your invoices issued on or after a date (YYYY-MM-DD).</p>`
    : rows.length
      ? html`${invoicesTable(rows, {})}<p class="muted small">${rows.length} invoice${rows.length === 1 ? "" : "s"} from ${from} · <a href="${nav.base}/api/invoices/search?from=${encodeURIComponent(from)}">Download as JSON</a></p>`
      : html`<p class="muted">No invoices from ${from}.</p>`
}`,
  );

let pool: pg.Pool | undefined;
/** One pool on the reporting role for the whole process, made on first use. */
function reportsPool(): Reports {
  if (!pool) {
    const connectionString = process.env["REPORTS_DATABASE_URL"];
    if (!connectionString) throw new Error("REPORTS_DATABASE_URL is not set");
    pool = new pg.Pool({ connectionString, max: 3 });
    // An idle client can error when the database restarts; without a listener that would crash the process.
    pool.on("error", (err) => console.error("idle reports client error:", err.message));
  }
  return pool;
}

/** The query string's text fields (a repeated field keeps its first value). */
function queryFields(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.query)) {
    const first = Array.isArray(v) ? v[0] : v;
    if (typeof first === "string") out[k] = first;
  }
  return out;
}

export function searchRouter(deps: PortalDeps, policy: ErrorPolicy, opts: { reports?: Reports } = {}): Router {
  const p = createPortal(deps, { links: [{ href: "/invoices/search", label: "Search" }] });
  const reports = (): Reports => opts.reports ?? reportsPool();

  const run = async (customerId: number, from: string): Promise<Invoice[]> => {
    const params = [customerId, from];
    traceSql(deps, SEARCH_SQL, params);
    const { rows } = await reports().query(SEARCH_SQL, params);
    return rows as Invoice[];
  };

  /** Answers a failed search as the policy says; `kind` picks the page's or the API's policy. */
  const fail = (req: Request, res: Response, err: unknown, customerId: number, from: string, kind: "page" | "api") => {
    const e = err instanceof Error ? err : new Error(String(err));
    res.setHeader("cache-control", "no-store");
    if (policy[kind] === "detailed") {
      const report: ErrorReport = {
        type: e.constructor.name || "Error",
        message: e.message,
        query: { sql: SEARCH_SQL, params: [customerId, from] },
        stack: e.stack ?? String(e),
        request: { method: req.method, path: req.path, query: queryFields(req) },
        settings: debugSettings(),
      };
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: "error page: detailed, settings shown" });
      if (kind === "page") p.send(res, detailedPage(report), 500);
      else res.status(500).json(detailedJson(report));
      return;
    }
    const reference = randomBytes(4).toString("hex");
    console.error(`error ${reference}: ${req.method} ${req.originalUrl}: ${e.stack ?? e.message}`);
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `error: reference ${reference}, details in the server log` });
    if (kind === "page") p.send(res, genericPage(p.nav(req), reference), 500);
    else res.status(500).json(genericJson(reference));
  };

  p.router.get("/invoices/search", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const from = queryFields(req)["from"];
    if (from === undefined || from === "") {
      p.send(res, searchPage(p.nav(req), ""));
      return;
    }
    let rows: Invoice[];
    try {
      rows = await run(user.id, from);
    } catch (err) {
      fail(req, res, err, user.id, from, "page");
      return;
    }
    p.send(res, searchPage(p.nav(req), from, rows));
  });

  p.router.get("/api/invoices/search", async (req, res) => {
    res.setHeader("cache-control", "no-store");
    const user = p.admitted(req);
    if (!user) {
      res.status(401).json({ error: "Sign in first" });
      return;
    }
    const from = queryFields(req)["from"];
    if (from === undefined || from === "") {
      res.status(400).json({ error: "Give a from date" });
      return;
    }
    let rows: Invoice[];
    try {
      rows = await run(user.id, from);
    } catch (err) {
      fail(req, res, err, user.id, from, "api");
      return;
    }
    res.json({ from, invoices: rows.map((i) => ({ number: i.number, description: i.description, amount_sek: i.amount_sek, status: i.status, issued: day(i.issued) })) });
  });

  return p.router;
}
