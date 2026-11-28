// Fixed: every sign-in does the same work. One query runs bcrypt against the customer's stored hash
// or, for a name nobody has, against DUMMY_HASH (the same algorithm and cost), and returns the
// customer only when the name exists and the password matches. Every failure then waits the same
// 200 ms.
import { MESSAGES } from "../../account.ts";
import type { PortalUser } from "../../account.ts";
import { traceSql } from "../../trace.ts";
import type { ModeFactory } from "../index.ts";
import { FAIL_DELAY_MS, delayNote, sleep, timingRouter } from "./timing.ts";

/** A bcrypt hash (cost 8, like the customers') of a random string nobody knows. */
export const DUMMY_HASH = "$2a$08$3xVfE6VYcTPXVnEuKgqf8eU6qG.f5oCiJnr1knVnwxUUyhrisJzkC"; // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- the dummy hash of a random value nobody knows, not a credential; secret-scan:allow

// The CTE is materialised, so crypt() runs exactly once per sign-in, whether or not the name exists.
// `known` is for the trace only; the customer's columns are there only when the password matched.
export const CONSTANT_LOGIN_SQL = `WITH attempt AS MATERIALIZED (
  SELECT c.id, crypt($2, COALESCE(c.password_hash, $3)) = COALESCE(c.password_hash, $3) AS matches
    FROM (SELECT $1::text AS name) typed LEFT JOIN customers c ON c.username = typed.name)
SELECT a.id IS NOT NULL AS known, m.id, m.username, m.role, m.email
  FROM attempt a LEFT JOIN customers m ON a.matches AND m.id = a.id`;

type Attempt = { known: boolean; id: number | null; username: string; role: string; email: string };

export const fixed: ModeFactory = (deps) =>
  timingRouter(deps, async (_req, _res, kit) => {
    const params = [kit.username, kit.secret, DUMMY_HASH];
    traceSql(deps, CONSTANT_LOGIN_SQL, params);
    const { rows } = await deps.db.query<Attempt>(CONSTANT_LOGIN_SQL, params);
    const row = rows[0];
    if (!row || row.id === null) {
      delayNote(kit, FAIL_DELAY_MS, row?.known ?? false);
      await sleep(FAIL_DELAY_MS);
      return kit.refuse(MESSAGES.invalid);
    }
    const user: PortalUser = { id: row.id, username: row.username, role: row.role, email: row.email };
    kit.start(user);
    kit.land(user);
  }).router;
