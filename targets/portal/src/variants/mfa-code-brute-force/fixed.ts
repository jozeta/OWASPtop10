// Fixed: a new code for every sign-in, five guesses per code (counted in the same UPDATE that reads
// the code, so parallel guesses can't share a check), at most three codes per customer in 15
// minutes, and six digits. Fifteen guesses per quarter hour against a million codes.
import { randomInt, timingSafeEqual } from "node:crypto";
import { MESSAGES, scopeOf } from "../../account.ts";
import { MFA_MINUTES, mailCode } from "../../mfa.ts";
import { traceSql } from "../../trace.ts";
import type { ModeFactory } from "../index.ts";
import { TOO_MANY, WRONG, askForCode, codeRouter, useCode } from "./code.ts";

const ATTEMPTS = 5;
const CODES = 3;
const WINDOW_MINUTES = 15;
const CAPPED = `Too many sign-in attempts. Try again in ${WINDOW_MINUTES} minutes.`;

// One customer's sign-ins wait for each other (a transaction-level lock on scope and customer), so
// the count and the INSERT can't be raced.
const LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtext($1), $2)";
const ISSUE_SQL = `INSERT INTO mfa_codes (scope, customer_id, code)
SELECT $1::varchar, $2::int, $3::varchar
 WHERE (SELECT count(*) FROM mfa_codes WHERE scope = $1::varchar AND customer_id = $2::int AND created_at > now() - interval '${WINDOW_MINUTES} minutes') < ${CODES}
RETURNING id`;
// Only the newest live code counts, and every check of it uses up one guess before it is compared.
const CHECK_SQL = `UPDATE mfa_codes SET attempts = attempts + 1
 WHERE id = (SELECT id FROM mfa_codes WHERE scope = $1 AND customer_id = $2 AND used_at IS NULL
               AND created_at > now() - interval '${MFA_MINUTES} minutes' ORDER BY id DESC LIMIT 1)
   AND attempts < ${ATTEMPTS}
RETURNING id, code`;

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const fixed: ModeFactory = (deps) =>
  codeRouter(deps, {
    digits: 6,
    signIn: async (_req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const client = await deps.db.connect();
      let issued = false;
      try {
        await client.query("BEGIN");
        await client.query(LOCK_SQL, [scopeOf(deps), user.id]);
        traceSql(deps, ISSUE_SQL, [scopeOf(deps), user.id, "••••••"]);
        issued = ((await client.query(ISSUE_SQL, [scopeOf(deps), user.id, code])).rowCount ?? 0) === 1;
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      if (!issued) return kit.refuse(CAPPED);
      await mailCode(deps, user, code);
      askForCode(kit, res, user);
    },
    check: async (_req, _res, ctx) => {
      const params = [scopeOf(deps), ctx.user.id];
      traceSql(deps, CHECK_SQL, params);
      const row = (await deps.db.query<{ id: number; code: string }>(CHECK_SQL, params)).rows[0];
      if (!row) {
        ctx.sessions.destroy(ctx.token);
        return ctx.refuse(TOO_MANY, { form: false });
      }
      if (same(row.code, ctx.code) && (await useCode(deps, row.id))) return ctx.done();
      ctx.refuse(WRONG);
    },
  });
