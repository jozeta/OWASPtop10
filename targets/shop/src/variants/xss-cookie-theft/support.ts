import type { Request, Router } from "express";
import { tokenOf } from "../../session.ts";
import { createStorefront } from "../../storefront.ts";
import { SUPPORT_SHOWN, supportInboxPage, supportPage } from "../../views.ts";
import type { Safe } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** How a mode writes one support message into the inbox: the only place the modes differ besides the cookie and the CSP. */
export type RenderMessage = (body: string) => Safe;

export interface SupportOptions {
  /** The session cookie's attributes (vulnerable: readable by script). */
  cookie: { httpOnly: boolean };
  /** A Content-Security-Policy for every page of this mode. */
  csp?: string;
}

const TOPICS = ["Order", "Delivery", "Other"];
const INSERT_SQL = "INSERT INTO support_messages (topic, order_no, body) VALUES (?, ?, ?)";
const INBOX_SQL = `SELECT topic, order_no, body, created_at FROM support_messages ORDER BY created_at DESC, id DESC LIMIT ${SUPPORT_SHOWN}`;
const MAX_MESSAGE = 2000;
const ORDER = /^[0-9A-Za-z-]{0,16}$/;

const text = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};
const pad = (n: number) => String(n).padStart(2, "0");
const when = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * "Contact support" for anyone, and the back office's Support inbox for the admin. A message is
 * stored and read with bound SQL in every mode; the modes differ only in how the inbox writes a
 * message (`render`), whether the session cookie is HttpOnly, and the CSP.
 */
export function supportRouter(deps: ShopDeps, render: RenderMessage, opts: SupportOptions): Router {
  const sf = createStorefront(deps, {
    cookie: opts.cookie,
    ...(opts.csp !== undefined ? { csp: opts.csp } : {}),
    links: [{ href: "/support", label: "Contact support" }],
    officeLinks: [{ href: "/admin/support", label: "Support" }],
  });
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  sf.router.get("/support", (req, res) => {
    res.type("html").send(supportPage(sf.nav(req)));
  });

  sf.router.post("/support", async (req, res) => {
    const topic = TOPICS.includes(text(req, "topic")) ? text(req, "topic") : "Other";
    const order = text(req, "order").trim();
    const message = text(req, "message");
    const problem =
      message.length < 1 || message.length > MAX_MESSAGE
        ? `A message needs 1 to ${MAX_MESSAGE} characters.`
        : !ORDER.test(order)
          ? "An order number has at most 16 letters and digits."
          : undefined;
    if (problem) {
      res.status(400).type("html").send(supportPage(sf.nav(req), problem));
      return;
    }
    await deps.db.execute(INSERT_SQL, [topic, order === "" ? null : order, message]);
    note(`support message: ${message}`);
    res.type("html").send(supportPage(sf.nav(req), "Thanks, we have your message. We answer within one working day."));
  });

  sf.router.get("/admin/support", async (req, res) => {
    const user = sf.sessions.get(tokenOf(req));
    if (!user || user.role !== "admin") {
      res.redirect(303, `${sf.base}/login`);
      return;
    }
    const [rows] = await deps.db.execute(INBOX_SQL);
    const messages = (rows as Array<{ topic: string; order_no: string | null; body: string; created_at: Date }>).map((r) => ({
      topic: r.topic,
      order: r.order_no ?? "",
      when: when(r.created_at),
      body: render(r.body),
    }));
    res.type("html").setHeader("cache-control", "no-store").send(supportInboxPage(sf.nav(req), user, messages));
  });
  return sf.router;
}
