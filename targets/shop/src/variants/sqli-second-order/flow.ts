import type { Request } from "express";
import type { Pool, ResultSetHeader } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import { setSessionCookie, tokenOf } from "../../session.ts";
import type { SessionUser } from "../../session.ts";
import { FIELD_ADDRESS, FIELD_SECRET, FIELD_USER, passwordPage, signupPage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** What differs between the modes: which names sign-up accepts, and how Change password writes. */
export interface SecondOrder {
  /** A refusal message for a username, or undefined to accept it. */
  acceptUsername(name: string): string | undefined;
  changePassword(db: Pool, user: SessionUser, secret: string, deps: ShopDeps): Promise<void>;
}

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

const INSERT = "INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, MD5(?), 'customer')";

/**
 * Sign-up and Change password on top of the shop. Sign-up is safe in every mode (a bound INSERT):
 * the flaw is a later query that trusts the stored name.
 */
export function secondOrderRouter(deps: ShopDeps, impl: SecondOrder) {
  const sf = createStorefront(deps, {
    links: [
      { href: "/register", label: "Sign up" },
      { href: "/account/password", label: "Change password" },
    ],
  });
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  sf.router.get("/register", (req, res) => {
    res.type("html").setHeader("cache-control", "no-store").send(signupPage(sf.nav(req)));
  });

  sf.router.post("/register", async (req, res) => {
    const values = { customer: field(req, FIELD_USER), address: field(req, FIELD_ADDRESS) };
    const secret = field(req, FIELD_SECRET);
    const show = (message: string) => res.type("html").setHeader("cache-control", "no-store").send(signupPage(sf.nav(req), message, values));
    if (!values.customer || !values.address || !secret) return show("Fill in all three fields.");
    const refusal = impl.acceptUsername(values.customer);
    if (refusal) return show(refusal);
    try {
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${INSERT}\n-- params: ${JSON.stringify([values.customer, values.address, "…"])}` });
      const [result] = await deps.db.execute<ResultSetHeader>(INSERT, [values.customer, values.address, secret]);
      setSessionCookie(res, `${sf.base}/`, sf.sessions.create({ id: result.insertId, username: values.customer, role: "customer" }));
      res.redirect(303, "account");
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") return show("That username is taken.");
      note(`database error: ${(err as Error).message}`);
      show("Something went wrong. Please try again.");
    }
  });

  sf.router.get("/account/password", (req, res) => {
    if (!sf.sessions.get(tokenOf(req))) return res.redirect(303, `${sf.base}/login`);
    res.type("html").setHeader("cache-control", "no-store").send(passwordPage(sf.nav(req)));
  });

  sf.router.post("/account/password", async (req, res) => {
    const user = sf.sessions.get(tokenOf(req));
    if (!user) return res.redirect(303, `${sf.base}/login`);
    const secret = field(req, FIELD_SECRET);
    const show = (message: string) => res.type("html").setHeader("cache-control", "no-store").send(passwordPage(sf.nav(req), message));
    if (!secret) return show("Enter a new password.");
    try {
      await impl.changePassword(deps.db, user, secret, deps);
      // A new password ends every session of this user, and this browser gets a fresh one.
      sf.sessions.destroyUser(user.id);
      setSessionCookie(res, `${sf.base}/`, sf.sessions.create(user));
      res.redirect(303, `${sf.base}/account?changed=1`);
    } catch (err) {
      note(`database error: ${(err as Error).message}`);
      show("Something went wrong. Please try again.");
    }
  });

  return sf.router;
}
