// What a signed-in user sees: My account for customers, the back office for admins. Ordinary, safe
// code (constant SQL, bound parameters, escaped views); it is where an exploit lands, not a lesson's
// vulnerability. Every lesson mode mounts it under its own prefix.
import type { Request, Response, Router } from "express";
import type { Pool } from "mysql2/promise";
import { clearSessionCookie, tokenOf } from "./session.ts";
import type { SessionUser, Sessions } from "./session.ts";
import { CUSTOMERS_SHOWN, accountPage, customersPage, dashboardPage, homePage, ordersPage } from "./views.ts";
import type { Customer, Order, Product, ShopNav, Stats } from "./views.ts";

const ORDER_COLUMNS = "o.id, o.placed_at, o.status, o.items, o.total_sek, u.username, u.email";

export interface AccountContext {
  db: Pool;
  sessions: Sessions;
  /** The mode's URL prefix, `/v/<variant>/<mode>`; also the session cookie's path (with a trailing slash). */
  base: string;
  /** The header's navigation for a request (adds a lesson's links); defaults to base and user. */
  nav?: (req: Request) => ShopNav;
  /** The session cookie's attributes, so signing out clears the cookie that was set. */
  cookie?: { httpOnly: boolean };
  /** The session cookie's path when it is not `<base>/` (a store shared by several modes). */
  cookiePath?: string;
}

/** The current user, or a redirect to sign in. */
function signedIn(ctx: AccountContext, req: Request, res: Response): SessionUser | undefined {
  const user = ctx.sessions.get(tokenOf(req));
  if (!user) res.redirect(303, `${ctx.base}/login`);
  return user;
}

/** The current admin; customers go to their account, everyone else to sign in. */
function admin(ctx: AccountContext, req: Request, res: Response): SessionUser | undefined {
  const user = signedIn(ctx, req, res);
  if (user && user.role !== "admin") {
    res.redirect(303, `${ctx.base}/account`);
    return undefined;
  }
  return user;
}

export function mountAccount(router: Router, ctx: AccountContext): void {
  const { db, base } = ctx;
  const navOf = (req: Request): ShopNav => ctx.nav?.(req) ?? { base, user: ctx.sessions.get(tokenOf(req))?.username };
  const send = (res: Response, body: string) => res.type("html").setHeader("cache-control", "no-store").send(body);

  router.get("/", async (req, res) => {
    const [rows] = await db.query("SELECT id, name, price_sek, description FROM products ORDER BY id");
    send(res, homePage(rows as Product[], navOf(req)));
  });

  router.get("/account", async (req, res) => {
    const user = signedIn(ctx, req, res);
    if (!user) return;
    const [rows] = await db.execute(`SELECT ${ORDER_COLUMNS} FROM orders o JOIN users u ON u.id = o.user_id WHERE o.user_id = ? ORDER BY o.placed_at DESC`, [user.id]);
    send(res, accountPage({ ...navOf(req), user: user.username }, rows as Order[], req.query["changed"] === "1" ? "Your password has been changed." : undefined));
  });

  router.get("/admin", async (req, res) => {
    const user = admin(ctx, req, res);
    if (!user) return;
    const [[stats]] = (await db.query(
      `SELECT COALESCE(SUM(total_sek), 0) AS revenue, COUNT(*) AS orders,
              (SELECT COUNT(*) FROM users WHERE role = 'customer') AS customers,
              SUM(status IN ('Paid', 'Packing')) AS open
         FROM orders`,
    )) as unknown as [Stats[]];
    const [recent] = await db.query(`SELECT ${ORDER_COLUMNS} FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.placed_at DESC LIMIT 3`);
    const s = stats!;
    send(res, dashboardPage(navOf(req), user, { revenue: Number(s.revenue), orders: Number(s.orders), customers: Number(s.customers), open: Number(s.open ?? 0) }, recent as Order[]));
  });

  router.get("/admin/orders", async (req, res) => {
    const user = admin(ctx, req, res);
    if (!user) return;
    const [rows] = await db.query(`SELECT ${ORDER_COLUMNS} FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.placed_at DESC`);
    send(res, ordersPage(navOf(req), user, rows as Order[]));
  });

  router.get("/admin/customers", async (req, res) => {
    const user = admin(ctx, req, res);
    if (!user) return;
    const [rows] = await db.query(
      `SELECT u.username, u.email, u.role, COUNT(o.id) AS orders, COALESCE(SUM(o.total_sek), 0) AS spent
         FROM users u LEFT JOIN orders o ON o.user_id = u.id
        GROUP BY u.id ORDER BY u.id LIMIT ${CUSTOMERS_SHOWN}`,
    );
    const [[count]] = (await db.query("SELECT COUNT(*) AS n FROM users")) as unknown as [Array<{ n: number }>];
    send(res, customersPage(navOf(req), user, (rows as Customer[]).map((c) => ({ ...c, orders: Number(c.orders), spent: Number(c.spent) })), Number(count!.n)));
  });

  router.post("/logout", (req, res) => {
    ctx.sessions.destroy(tokenOf(req));
    clearSessionCookie(res, ctx.cookiePath ?? `${base}/`, ctx.cookie);
    res.redirect(303, "login");
  });
}
