// The shop's sign-in for A02's password-storage lessons (ordinary, safe code): a customer's password is
// checked with the mode's own `verify` against the hash in the mode's rows of the password store (R4),
// then the shop's ordinary session and account landing follow ("Welcome back, erik.lund": the shop greets the username).
//
// It also mounts the A03 sqli-union-enumeration Vulnerable search at `search`, in every mode: that is the
// A03 vector the lesson's breach comes from (R5), imported rather than copied. What the A02 modes decide
// is only how the stolen rows were hashed.
import { Router } from "express";
import type { Pool } from "mysql2/promise";
import { dummyStored } from "../../a02/argon2-store.ts";
import { A02_SCHEMA, findHash, scopeOf } from "../../a02/password-store.ts";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { Authenticate } from "../../storefront.ts";
import { noticePage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";
import { searchRouter } from "../sqli-union-enumeration/search.ts";
import { search as unionSearch } from "../sqli-union-enumeration/vulnerable.ts";

type User = { id: number; username: string; role: string };

/** Rows on one results page of an A02 mount: all nine stolen rows fit one screen (A03's own page stays at 6). */
export const DUMP_PAGE_SIZE = 12;

/**
 * The sign-in check of a hashing mode. An unknown user's password is verified against a dummy stored value
 * of the scheme's own kind and then refused, so a slow scheme takes as long for a name that does not exist.
 */
export const authenticateWith =
  (scheme: PasswordScheme): Authenticate =>
  async (db, { username, password }, deps) => {
    const stored = await findHash(db, scopeOf(deps.variant, deps.mode), username);
    if (stored === undefined) {
      await scheme.verify(password, await dummyStored(scheme));
      return { kind: "denied" };
    }
    if (!(await scheme.verify(password, stored))) return { kind: "denied" };
    const [rows] = await db.execute("SELECT id, username, role FROM users WHERE username = ?", [username]);
    const user = (rows as User[])[0];
    return user ? { kind: "user", id: user.id, username: user.username, role: user.role } : { kind: "denied" };
  };

/** True when the mode's scope has no rows (its scheme failed to seed): sign-in is then unavailable. */
async function storeEmpty(db: Pool, scope: string): Promise<boolean> {
  const [rows] = await db.execute(`SELECT COUNT(*) AS n FROM ${A02_SCHEMA}.password_store WHERE scope = ?`, [scope]);
  return Number((rows as Array<{ n: number | string }>)[0]?.n ?? 0) === 0;
}

export function passwordSignIn(deps: ShopDeps, scheme: PasswordScheme): Router {
  const inner = searchRouter(deps, unionSearch, { authenticate: authenticateWith(scheme) }, DUMP_PAGE_SIZE);
  const outer = Router();
  const base = `/v/${deps.variant}/${deps.mode}`;
  outer.use("/login", async (_req, res, next) => {
    try {
      if (!(await storeEmpty(deps.db, scopeOf(deps.variant, deps.mode)))) return next();
      res.status(503).type("html").send(noticePage({ base }, "Sign-in is unavailable", "Sign-in is unavailable right now. Please try again later."));
    } catch (err) {
      next(err);
    }
  });
  outer.use(inner);
  return outer;
}
