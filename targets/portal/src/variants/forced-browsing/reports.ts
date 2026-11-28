// The pages of the forced-browsing lesson: Finance's monthly customer reports for the accountant,
// `reports/2021-MM-customers.txt` (every customer's username, email, city and open amount), and the
// folder's listing, `reports/`. No portal page links to either. The routes are the same in every
// mode; a mode chooses whether the folder lists its files (`listing`) and who may read a report
// (`allow`). Anything not allowed or not there is the portal's ordinary 404 page, so a refusal never
// confirms that a report exists.
import type { Request, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { tokenOf } from "../../session.ts";
import { html, notFoundPage, page, sek } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

/** The months Finance has exported so far. */
export const REPORT_MONTHS = ["2021-09", "2021-10", "2021-11"];

export interface ReportsMode {
  /** Whether `reports/` lists the files (otherwise it is the 404 page). */
  listing: boolean;
  /** Whether this request's user (the session's, if any) may read a report. */
  allow: (user?: SessionUser) => boolean;
}

const REPORT_FILE = /^(\d{4}-\d{2})-customers\.txt$/;

// Each customer's open amount at the end of the month: their unpaid invoices issued by then.
const REPORT_SQL = `SELECT c.username, c.email, c.city,
       COALESCE(sum(i.amount_sek) FILTER (WHERE i.status <> 'paid' AND i.issued < (to_date($1, 'YYYY-MM') + interval '1 month')), 0) AS open_sek
  FROM customers c LEFT JOIN invoices i ON i.customer_id = c.id
 GROUP BY c.id ORDER BY c.id`;

interface ReportRow {
  username: string;
  email: string;
  city: string;
  /** A bigint sum: node-postgres reads it as a string. */
  open_sek: string;
}

/** The report as Finance's export writes it: a title, then one aligned line per customer. */
const reportText = (month: string, rows: ReportRow[]): string => {
  const cols = rows.map((r) => [r.username, r.email, r.city, sek(Number(r.open_sek))]);
  const widths = [0, 1, 2].map((i) => Math.max(...cols.map((c) => c[i]!.length)));
  const lines = cols.map((c) => c.map((v, i) => (i < 3 ? v.padEnd(widths[i]!) : v)).join("  "));
  return [`Nordvik customer report ${month}`, ...lines, `${rows.length} customers. For the accountant only.`].join("\n") + "\n";
};

/** The folder's listing, as a web server's index page: each report with its size. */
const listingPage = (base: string, files: Array<{ name: string; size: number }>): string =>
  page(
    "Index of /reports/",
    html`<main><h1>Index of /reports/</h1>
<table class="export">
<thead><tr><th scope="col">Name</th><th scope="col" class="num">Size</th></tr></thead>
<tbody>${files.map((f) => html`<tr><td><a href="${base}/reports/${f.name}">${f.name}</a></td><td class="num">${f.size} bytes</td></tr>`)}</tbody>
</table>
</main>`,
  );

export function reportsRouter(deps: PortalDeps, mode: ReportsMode): Router {
  const p = createPortal(deps);
  /** The same page as any path no route answers (server.ts): no signed-in header, nothing to tell them apart. */
  const notFound = (res: Response) => {
    res.status(404).type("html").setHeader("cache-control", "no-store").send(notFoundPage({ base: p.base }));
  };
  const load = async (month: string): Promise<string> => reportText(month, await run<ReportRow>(deps, REPORT_SQL, [month]));

  p.router.get("/reports", async (req, res) => {
    if (!mode.listing) {
      notFound(res);
      return;
    }
    const files = [];
    for (const month of REPORT_MONTHS) files.push({ name: `${month}-customers.txt`, size: Buffer.byteLength(await load(month)) });
    p.send(res, listingPage(p.base, files));
  });

  p.router.get("/reports/:file", async (req: Request<{ file: string }>, res) => {
    const user = p.sessions.get(tokenOf(req));
    const ok = mode.allow(user);
    const who = user ? `${user.username} (${user.role})` : "no session";
    const month = REPORT_FILE.exec(req.params.file)?.[1];
    const known = month !== undefined && REPORT_MONTHS.includes(month);
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `reports: ${req.method} ${req.originalUrl.slice(p.base.length)}: ${who} → ${!ok ? "refused" : known ? "served" : "not found"}` });
    if (!ok || !known) {
      notFound(res);
      return;
    }
    let text: string;
    try {
      text = await load(month);
    } catch {
      res.status(500).type("text/plain").setHeader("cache-control", "no-store").send("Something went wrong. Please try again.");
      return;
    }
    res.status(200).type("text/plain").setHeader("cache-control", "no-store").setHeader("x-content-type-options", "nosniff").send(text);
  });

  return p.router;
}
