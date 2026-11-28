import { randomInt } from "node:crypto";
import type { Response } from "express";
import type pg from "pg";
import { createPortal } from "../../account.ts";
import { traceDbError } from "../../trace.ts";
import { FIELD_ADDRESS, forgotPage } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** Finds the customer with this address. A mode's only difference; errors are caught by the caller. */
export type FindCustomer = (db: pg.Pool, address: string, deps: PortalDeps) => Promise<{ id: number } | undefined>;

/** This variant's modes differ only in `find`; "Forgot password" is the same page, with the same answer, in all three. */
export function forgotRouter(deps: PortalDeps, find: FindCustomer) {
  const portal = createPortal(deps, { links: [{ href: "/forgot", label: "Forgot password" }] });
  const send = (res: Response, body: string) => res.type("html").setHeader("cache-control", "no-store").send(body);
  portal.router.get("/forgot", (req, res) => {
    send(res, forgotPage(portal.nav(req), false));
  });
  portal.router.post("/forgot", async (req, res) => {
    const raw = (req.body as Record<string, unknown> | undefined)?.[FIELD_ADDRESS];
    const address = typeof raw === "string" ? raw : "";
    try {
      const customer = await find(deps.db, address, deps);
      if (customer) {
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        await deps.db.query("INSERT INTO password_resets (customer_id, code) VALUES ($1, $2)", [customer.id, code]);
        // No mail service yet: nothing is sent, and the trace never carries the code.
        deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `reset code issued for customer ${customer.id}` });
      }
    } catch (err) {
      traceDbError(deps, err);
    }
    send(res, forgotPage(portal.nav(req), true));
  });
  return portal.router;
}
