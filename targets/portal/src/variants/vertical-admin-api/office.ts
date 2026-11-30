// The pages of the vertical-admin-api lesson: the back office's "Open invoices" page (`admin/invoices`),
// whose Mark paid buttons call `POST api/admin/invoices/<number>/paid` through the portal's one client
// bundle, `portal.js`. The page checks the admin role itself, in every mode. What guards the API is the
// mode's choice (`guard`): a middleware before every route (`before`) and the handlers on the API route
// (`api`). `requireSignedIn` and `requireAdmin` read the user that this router puts in `res.locals`,
// from the server-side session. In every mode the API answers only the portal's own script
// (`fromPortal`: the portal's exact Origin and a JSON request), so another site's form can't use an
// admin's session; that is not this lesson's flaw, so it is not in the mode files.
import express from "express";
import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { tokenOf } from "../../session.ts";
import { checkOrigin } from "../../settings.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { Safe, badge, day, html, officeBar, page, portal, sek } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** What guards the admin API in a mode: a middleware before every route, and the API route's own handlers. */
export interface Guard {
  before?: RequestHandler;
  api: RequestHandler[];
}

export const OFFICE_MESSAGES = {
  signIn: "Sign in first.",
  adminsOnly: "Admins only.",
  notOpen: "We couldn't find that open invoice.",
  failed: "Something went wrong. Please try again.",
  forbidden: "You don't have access to this page.",
  foreign: "This request came from another site.",
  sendJson: "Send JSON.",
} as const;

/** What this router puts in `res.locals` for the guards: the session's user (if any) and the mode's trace. */
interface OfficeLocals {
  user: SessionUser | undefined;
  deps: PortalDeps;
}

const locals = (res: Response): OfficeLocals => res.locals["office"] as OfficeLocals;

/** A `note` event for an access decision, naming the request it was made for. */
function decision(req: Request, res: Response, check: string, verdict: string): void {
  const { deps } = locals(res);
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `${check}: ${req.method} ${req.url}: ${verdict}` });
}

const deny = (res: Response, status: number, error: string) => {
  res.status(status).setHeader("cache-control", "no-store").json({ error });
};

/** Lets a request through only with a session: anyone signed in, whatever their role. 401 otherwise. */
export const requireSignedIn: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const { user } = locals(res);
  if (!user) {
    decision(req, res, "signed-in check", "no session → refused");
    return deny(res, 401, OFFICE_MESSAGES.signIn);
  }
  decision(req, res, "signed-in check", `signed in as ${user.username} (${user.role}) → allowed`);
  next();
};

/** Lets a request through only when the session's user is an admin; anything else, no session included, is 403. */
export const requireAdmin: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const { user } = locals(res);
  if (user?.role !== "admin") {
    decision(req, res, "role check", user ? `${user.username} is a ${user.role} → refused` : "no session → refused");
    return deny(res, 403, OFFICE_MESSAGES.adminsOnly);
  }
  decision(req, res, "role check", `${user.username} is an admin → allowed`);
  next();
};

/**
 * Lets a request through only from the portal's own pages: its exact Origin (403 otherwise) and a JSON
 * Content-Type (415 otherwise), which a form can't send and another origin's fetch can send only after
 * a CORS preflight the portal never grants. The request needs no body.
 */
export const fromPortal: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const { deps } = locals(res);
  if (!checkOrigin(req, deps)) return deny(res, 403, OFFICE_MESSAGES.foreign);
  const type = req.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "none";
  if (type !== "application/json") {
    decision(req, res, "content-type", `${type} → refused`);
    return deny(res, 415, OFFICE_MESSAGES.sendJson);
  }
  next();
};

/**
 * The portal's client bundle, the same in every mode and served to anyone who asks: it names every API
 * the portal's pages call. Paths are relative to the bundle's own address (the mode's base). It renders
 * with textContent only.
 */
export const PORTAL_JS = `// Nordvik customer portal: client bundle.
(() => {
  const API = {
    markPaid: (n) => \`api/admin/invoices/\${n}/paid\`,
  };
  const root = document.currentScript ? document.currentScript.src : location.href;
  const status = document.querySelector("[data-office-status]");
  const say = (text) => {
    if (status) status.textContent = text;
  };
  for (const button of document.querySelectorAll("button[data-mark-paid]")) {
    button.addEventListener("click", async () => {
      const n = button.dataset.markPaid;
      button.disabled = true;
      try {
        const res = await fetch(new URL(API.markPaid(encodeURIComponent(n)), root), {
          method: "POST",
          credentials: "same-origin",
          headers: { accept: "application/json", "content-type": "application/json" },
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "HTTP " + res.status);
        const row = button.closest("tr");
        const badge = row && row.querySelector(".badge");
        if (badge) {
          badge.textContent = body.status;
          badge.className = "badge badge-paid";
        }
        const done = document.createElement("span");
        done.className = "muted-cell";
        done.textContent = "Marked paid";
        button.replaceWith(done);
        say(n + " is marked paid.");
      } catch (err) {
        button.disabled = false;
        say(n + " could not be marked paid: " + (err instanceof Error ? err.message : "error"));
      }
    });
  }
})();
`;

/** The bundle's tag: a constant, so no value is ever interpolated next to it. The page is one level down (`admin/`). */
const BUNDLE_TAG = new Safe('<script src="../portal.js" defer></script>');

/** An invoice number as the portal issues them; anything else is a 404 before any query. */
const NUMBER = /^NV-\d{4}-\d{4}$/;
/**
 * The page lists the four open invoices due first and a count of the rest: as much as fits the frame (1280×800).
 * `total` (every open invoice, before the LIMIT) lets the page say how many more there are.
 */
const OPEN_SHOWN = 4;
const OPEN_SQL = `SELECT i.number, c.full_name, i.amount_sek, i.status, i.due, count(*) OVER () AS total
  FROM invoices i JOIN customers c ON c.id = i.customer_id
 WHERE i.status <> 'paid' ORDER BY i.due, i.id LIMIT ${OPEN_SHOWN}`;
const PAID_SQL = "UPDATE invoices SET status = 'paid' WHERE number = $1 AND status <> 'paid' RETURNING number, status";

interface OpenRow {
  number: string;
  full_name: string;
  amount_sek: number;
  status: string;
  due: Date;
  /** A bigint count: node-postgres reads it as a string. */
  total: string;
}

/** "And 1 more open invoice." under the table when the LIMIT left some out, else nothing. */
const moreLine = (rows: OpenRow[]) => {
  const more = rows.length ? Number(rows[0]!.total) - rows.length : 0;
  return more > 0 ? html`<p class="muted small" data-office-more>And ${String(more)} more open invoice${more === 1 ? "" : "s"}.</p>` : "";
};

async function run<T extends object>(deps: PortalDeps, sql: string, params: unknown[]): Promise<T[]> {
  traceSql(deps, sql, params);
  try {
    return (await deps.db.query<T & Record<string, unknown>>(sql, params)).rows;
  } catch (err) {
    traceDbError(deps, err);
    throw err;
  }
}

export function officeRouter(deps: PortalDeps, guard: Guard): Router {
  const p = createPortal(deps, { officeLinks: [{ href: "/admin/invoices", label: "Open invoices" }] });
  const router = express.Router();

  router.use((req, res, next) => {
    res.locals["office"] = { user: p.sessions.get(tokenOf(req)), deps } satisfies OfficeLocals;
    next();
  });
  if (guard.before) router.use(guard.before);

  router.get("/admin/invoices", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    if (user.role !== "admin") {
      p.send(res, portal("No access", nav, html`<h1>No access</h1><p class="alert" role="alert">${OFFICE_MESSAGES.forbidden}</p><p><a class="button" href="${p.base}/invoices">Back to my invoices</a></p>`), 403);
      return;
    }
    let rows: OpenRow[];
    try {
      rows = await run<OpenRow>(deps, OPEN_SQL, []);
    } catch {
      p.send(res, portal("Open invoices", nav, html`<h1>Open invoices</h1><p class="alert" role="alert">${OFFICE_MESSAGES.failed}</p>`), 500);
      return;
    }
    p.send(
      res,
      page(
        "Open invoices",
        html`${officeBar(nav, [{ href: `${p.base}/admin/invoices`, label: "Open invoices" }])}
<main><div class="head-row"><h1>Open invoices</h1><p class="muted small" role="status" data-office-status>Mark an invoice paid when its payment has arrived.</p></div>
${
  rows.length
    ? html`<table class="office">
<thead><tr><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col" class="num">Amount</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
<tbody>${rows.map(
        (r) =>
          html`<tr><td class="nowrap">${r.number}</td><td class="cell-clip" title="${r.full_name}">${r.full_name}</td><td class="nowrap">${day(r.due)}</td><td>${badge(r.status)}</td><td class="num">${sek(r.amount_sek)}</td><td class="act"><button type="button" class="small" data-mark-paid="${r.number}">Mark paid</button></td></tr>`,
      )}</tbody>
</table>${moreLine(rows)}`
    : html`<p class="muted">No open invoices.</p>`
}
${BUNDLE_TAG}
</main>`,
      ),
    );
  });

  router.get("/portal.js", (_req, res) => {
    res.type("text/javascript").setHeader("cache-control", "no-store").send(PORTAL_JS);
  });

  router.post("/api/admin/invoices/:number/paid", fromPortal, ...guard.api, async (req: Request, res: Response) => {
    res.setHeader("cache-control", "no-store");
    const param = req.params["number"];
    const number = typeof param === "string" ? param : "";
    if (!NUMBER.test(number)) return deny(res, 404, OFFICE_MESSAGES.notOpen);
    try {
      const [row] = await run<{ number: string; status: string }>(deps, PAID_SQL, [number]);
      if (!row) return deny(res, 404, OFFICE_MESSAGES.notOpen);
      res.json({ number: row.number, status: row.status });
    } catch {
      deny(res, 500, OFFICE_MESSAGES.failed);
    }
  });

  router.use(p.router);
  return router;
}
