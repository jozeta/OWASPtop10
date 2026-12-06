// A08 unsigned-cookie's shop: sign-in, My account and the back office, with the `nordvik_profile` cookie as the only
// session (R2). Ordinary, safe code (constant SQL, bound parameters, escaped views); what the cookie holds and how it is
// checked is the mode file's `ProfileCookie`. The bounds every mode reads through (4 KiB, strict base64, JSON, two
// fields and a known role) are the lab's, outside the Fix diff.
import express from "express";
import type { Request, Response, Router } from "express";
import { safeAuthenticate } from "../../storefront.ts";
import { FIELD_SECRET, FIELD_USER, ORDERS_SHOWN, accountPage, homePage, html, latest, loginPage, ordersTable, storefront } from "../../views.ts";
import type { Order, Product, ShopNav } from "../../views.ts";
import type { ModeFactory, ShopDeps } from "../index.ts";

export interface Profile {
  customer: string;
  role: "customer" | "admin";
}

/** A mode's cookie: what the shop writes at sign-in, and the profile it reads back (null: refused). */
export interface ProfileCookie {
  encode(p: Profile): string;
  decode(value: string): Profile | null;
}

export const PROFILE_COOKIE = "nordvik_profile";
/** The longest cookie value the shop reads; a browser keeps at most about 4 KiB per cookie anyway. */
export const MAX_COOKIE = 4096;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const NAME = /^[a-z][a-z0-9._-]{0,63}$/;
const ROLES: readonly string[] = ["customer", "admin"];

/** Base64 of the profile's JSON, as `JSON.stringify` writes it (`cookie-json.py encode` makes the same bytes). */
export const toBase64 = (p: Profile): string => Buffer.from(JSON.stringify({ customer: p.customer, role: p.role })).toString("base64");

/** The JSON in a base64 text, or undefined when it is too long, not strict base64 or not JSON. */
export function fromBase64(b64: string): unknown {
  if (b64.length > MAX_COOKIE || b64.length % 4 !== 0 || !BASE64.test(b64)) return undefined;
  try {
    return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    return undefined;
  }
}

/** The profile in a parsed value (a customer name and a known role, nothing else kept), or null. */
export function asProfile(v: unknown): Profile | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { customer, role } = v as Record<string, unknown>;
  if (typeof customer !== "string" || !NAME.test(customer) || typeof role !== "string" || !ROLES.includes(role)) return null;
  return { customer, role: role as Profile["role"] };
}

const ORDER_COLUMNS = "o.id, o.placed_at, o.status, o.items, o.total_sek, u.username, u.email";

/** The cookie's raw value from the Cookie header (percent-decoded, as Express wrote it), or undefined. */
function rawCookie(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== PROFILE_COOKIE) continue;
    const value = rest.join("=");
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

const officePage = (nav: ShopNav, p: Profile, orders: Order[]): string =>
  storefront(
    "Back office",
    nav,
    html`<div class="head-row"><h1>Back office · Orders</h1>
<div class="who"><span class="greeting">Signed in as ${p.customer}</span><span class="role">${p.role}</span>
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div></div>
${ordersTable(orders.slice(0, ORDERS_SHOWN), true)}${latest(ORDERS_SHOWN, orders.length)}`,
  );

/** The lesson's shop for one mode, with `cookie` deciding what the profile cookie is. */
export function profileShop(deps: ShopDeps, cookie: ProfileCookie): Router {
  const router = express.Router();
  const base = `/v/${deps.variant}/${deps.mode}`;
  const attributes = { path: `${base}/`, httpOnly: true, sameSite: "lax" as const };
  const trace = (kind: "note" | "session", detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind, detail });
  const send = (res: Response, body: string) => res.type("html").setHeader("cache-control", "no-store").send(body);

  /** The signed-in profile, or undefined after redirecting: to sign in, or, for a cookie the mode refused, to sign in again. */
  const profileOf = (req: Request, res: Response): Profile | undefined => {
    const value = rawCookie(req);
    if (value === undefined) {
      res.redirect(303, `${base}/login`);
      return undefined;
    }
    const profile = value.length <= MAX_COOKIE ? cookie.decode(value) : null;
    if (!profile) {
      trace("note", "profile: refused a cookie");
      res.clearCookie(PROFILE_COOKIE, attributes);
      res.redirect(303, `${base}/login?again=1`);
      return undefined;
    }
    return profile;
  };

  router.get("/", async (_req, res) => {
    const [rows] = await deps.db.query("SELECT id, name, price_sek, description FROM products ORDER BY id");
    send(res, homePage(rows as Product[], { base }));
  });

  router.get("/login", (req, res) => {
    send(res, loginPage({ base }, undefined, req.query["again"] === "1" ? html`Please sign in again.` : undefined));
  });

  router.post("/login", async (req, res) => {
    let message = "Invalid username or password.";
    try {
      const result = await safeAuthenticate(deps.db, { username: field(req, FIELD_USER), password: field(req, FIELD_SECRET) }, deps);
      const profile = result.kind === "user" ? asProfile({ customer: result.username, role: result.role }) : null;
      if (profile) {
        res.cookie(PROFILE_COOKIE, cookie.encode(profile), attributes);
        res.redirect(303, profile.role === "admin" ? "admin" : "account");
        return;
      }
    } catch (err) {
      trace("note", `database error: ${(err as Error).message}`);
      message = "Something went wrong. Please try again.";
    }
    send(res, loginPage({ base }, message));
  });

  router.get("/account", async (req, res) => {
    const p = profileOf(req, res);
    if (!p) return;
    const [rows] = await deps.db.execute(`SELECT ${ORDER_COLUMNS} FROM orders o JOIN users u ON u.id = o.user_id WHERE u.username = ? ORDER BY o.placed_at DESC`, [p.customer]);
    send(res, accountPage({ base, user: p.customer }, rows as Order[]));
  });

  router.get("/admin", async (req, res) => {
    const p = profileOf(req, res);
    if (!p) return;
    if (p.role !== "admin") {
      res.redirect(303, `${base}/account`);
      return;
    }
    trace("session", `back office: ${p.customer}, role ${p.role} from the cookie`);
    const [rows] = await deps.db.query(`SELECT ${ORDER_COLUMNS} FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.placed_at DESC`);
    send(res, officePage({ base, user: p.customer }, p, rows as Order[]));
  });

  router.post("/logout", (_req, res) => {
    res.clearCookie(PROFILE_COOKIE, attributes);
    res.redirect(303, "login");
  });

  return router;
}

/** A mode's router factory, for `variants/index.ts`. */
export const shopWith =
  (cookie: ProfileCookie): ModeFactory =>
  (deps) =>
    profileShop(deps, cookie);
