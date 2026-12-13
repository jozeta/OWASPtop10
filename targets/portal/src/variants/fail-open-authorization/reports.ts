// The pages of the fail-open-authorization lesson: the back office's "Regional reports" (`reports?region=<region>`: the
// open invoices in all, then by region, then every customer's), linked from the back office's header. The guard asks
// the report policy (`canOpenReports`) whether the signed-in role may open the region; the policy is a Map, and a region
// it doesn't know throws PolicyLookupError. The routes, the policy and the pages are the same in every mode: a mode
// decides only what the guard answers when the check throws (`ReportsDecision`).
import type { Router } from "express";
import { createPortal } from "../../account.ts";
import { html, officeBar, page, portal, sek } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

/** The report policy has no entry for the region asked for. */
export class PolicyLookupError extends Error {
  override name = "PolicyLookupError";
}

export const REGIONS = ["north", "east", "south", "west"] as const;
export type Region = (typeof REGIONS)[number];

/** Each customer's city, by region (the seed's cities, as `customers.city` spells them). */
export const CITY_REGION: ReadonlyMap<string, Region> = new Map([
  ["Lulea", "north"],
  ["Ostersund", "north"],
  ["Uppsala", "east"],
  ["Malmo", "south"],
  ["Gothenburg", "west"],
]);

/** Who may open each report: all regions, or one. A Map, so `constructor` or `__proto__` is no entry. */
export const REPORT_POLICY: ReadonlyMap<string, readonly string[]> = new Map([
  ["all", ["admin"]],
  ...REGIONS.map((r) => [r, ["admin"]] as const),
]);

/** Whether `role` may open the report of `region` (any case and spacing); a region the policy doesn't know throws. */
export function canOpenReports(role: string, region: string): boolean {
  const key = region.trim().toLowerCase();
  const roles = REPORT_POLICY.get(key);
  if (roles === undefined) throw new PolicyLookupError(`no report policy for region "${key}"`);
  return roles.includes(role);
}

/** The mode's answer: may this request open the page, given the policy check (which may throw). */
export type ReportsDecision = (check: () => boolean) => boolean;

/** The one region a request's `region` names, or undefined (none, a repeated parameter, one the policy doesn't know). */
const regionOf = (raw: unknown): Region | undefined => {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase();
  return REGIONS.find((r) => r === key);
};

const title = (r: Region): string => `${r[0]!.toUpperCase()}${r.slice(1)}`;

/** Every customer with their open invoices ("open" is the status `open`; an overdue invoice is not counted). */
export const REPORT_SQL = `SELECT c.full_name, c.email, c.city,
       count(i.id) FILTER (WHERE i.status = 'open') AS open_count,
       COALESCE(sum(i.amount_sek) FILTER (WHERE i.status = 'open'), 0) AS open_sek
  FROM customers c LEFT JOIN invoices i ON i.customer_id = c.id
 WHERE c.role = 'customer'
 GROUP BY c.id ORDER BY c.id`;

interface ReportRow {
  full_name: string;
  email: string;
  city: string;
  /** bigint count and sum: node-postgres reads them as strings. */
  open_count: string;
  open_sek: string;
}

export const REPORTS_TEXT = {
  failed: "Something went wrong. Please try again.",
  denied: "Regional reports are for Nordvik's back office.",
};

/** The trace's view of the request's `region`, as it arrived (cut, so a long value stays one short line). */
const shown = (raw: unknown): string => {
  const json = JSON.stringify(raw) ?? "none";
  return json.length > 120 ? `${json.slice(0, 119)}…` : json;
};

export function reportsRouter(deps: PortalDeps, decide: ReportsDecision): Router {
  const officeLinks = [{ href: "/reports", label: "Regional reports" }];
  const p = createPortal(deps, { officeLinks });

  p.router.get("/reports", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const raw: unknown = req.query["region"];
    let threw: unknown;
    const allowed = decide(() => {
      try {
        return canOpenReports(user.role, (req.query["region"] ?? "all") as string);
      } catch (err) {
        threw = err;
        throw err;
      }
    });
    const why = threw === undefined ? "" : ` (threw ${threw instanceof Error ? `${threw.name}: ${threw.message.slice(0, 120)}` : "a non-error"})`;
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `policy check: region=${shown(raw)} → ${allowed ? "allowed" : "denied"}${why}` });
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    if (!allowed) {
      p.send(
        res,
        portal(
          "No access",
          nav,
          html`<h1>No access to Regional reports</h1><p class="alert" role="alert">${REPORTS_TEXT.denied}</p><p><a class="button" href="${p.base}/invoices">Back to my invoices</a></p>`,
        ),
        403,
      );
      return;
    }
    let rows: ReportRow[];
    try {
      rows = await run<ReportRow>(deps, REPORT_SQL, []);
    } catch {
      p.send(res, portal("Regional reports", nav, html`<h1>Regional reports</h1><p class="alert" role="alert">${REPORTS_TEXT.failed}</p>`), 500);
      return;
    }
    const region = regionOf(raw);
    const regions = region ? [region] : [...REGIONS];
    const inRegion = (r: Region) => rows.filter((c) => CITY_REGION.get(c.city) === r);
    const sums = regions.map((r) => {
      const people = inRegion(r);
      return { region: r, customers: people.length, count: people.reduce((n, c) => n + Number(c.open_count), 0), amount: people.reduce((n, c) => n + Number(c.open_sek), 0) };
    });
    const people = regions.flatMap(inRegion);
    const scope = region ? `Region: ${title(region)}` : "All regions";
    const total = { count: sums.reduce((n, s) => n + s.count, 0), amount: sums.reduce((n, s) => n + s.amount, 0) };
    p.send(
      res,
      page(
        "Regional reports",
        html`${officeBar(nav, officeLinks.map((l) => ({ href: `${p.base}${l.href}`, label: l.label })))}
<main><div class="head-row"><h1>Regional reports</h1><p class="report-scope">${scope} · ${total.count} open invoices · <strong>${sek(total.amount)}</strong></p></div>
<table class="regions">
<thead><tr><th scope="col">Region</th><th scope="col" class="num">Customers</th><th scope="col" class="num">Open invoices</th><th scope="col" class="num">Open amount</th></tr></thead>
<tbody>${sums.map((s) => html`<tr><td>${title(s.region)}</td><td class="num">${s.customers}</td><td class="num">${s.count}</td><td class="num">${sek(s.amount)}</td></tr>`)}</tbody>
</table>
${people.length
  ? html`<table class="report-people">
<thead><tr><th scope="col">Customer</th><th scope="col">Email</th><th scope="col">City</th><th scope="col" class="num">Open amount</th></tr></thead>
<tbody>${people.map((c) => html`<tr><td class="cell-clip" title="${c.full_name}">${c.full_name}</td><td class="cell-clip" title="${c.email}">${c.email}</td><td class="cell-clip">${c.city}</td><td class="num">${sek(Number(c.open_sek))}</td></tr>`)}</tbody>
</table>`
  : html`<p class="muted">No customers in this region.</p>`}
</main>`,
      ),
    );
  });

  return p.router;
}
