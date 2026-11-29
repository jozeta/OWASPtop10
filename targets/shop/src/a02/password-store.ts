// A02's per-mode password store (R4). Each hashing variant and mode fills its own scope
// (`<variant>/<mode>`) with its own scheme's hashes at shop start, so a Reset re-fills it. This file is
// ordinary, safe code (constant SQL, bound parameters): what is stored, and how it is checked, is the
// scheme the mode passes in.
import type { Pool } from "mysql2/promise";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import { SEED_PASSWORDS } from "./seed-passwords.ts";

/** How one mode stores and checks passwords. Each hashing mode file exports its own as `scheme`. */
export interface PasswordScheme {
  hash(password: string): Promise<string>;
  verify(password: string, stored: string): Promise<boolean>;
}

export type PasswordSchemes = Record<string, Partial<Record<Mode, PasswordScheme>>>;

/** The `scope` column's value for a variant's mode. */
export const scopeOf = (variant: string, mode: Mode | string): string => `${variant}/${mode}`;

/** A02's tables live in their own schema, so they never show in the A03 lessons' `database()` listings. */
export const A02_SCHEMA = "nordvik_a02";

type Pooled = Pick<Pool, "getConnection">;

/**
 * For every scope it is given: hashes the nine seed passwords with that mode's scheme, one at a time
 * (a slow scheme such as argon2id is the point of its mode), then deletes and re-inserts the scope in
 * one transaction. A scope whose scheme or insert fails is reported to `onError` and skipped (its rows
 * stay as they were, empty at start); the others still seed, so one broken mode never stops the shop.
 * Scopes it is not given stay as they are. The shop listens only after this has resolved.
 */
export async function seedPasswordStore(db: Pooled, schemes: PasswordSchemes, onError: (variant: string, mode: Mode, err: unknown) => void = () => undefined): Promise<void> {
  for (const [variant, modes] of Object.entries(schemes)) {
    for (const [mode, scheme] of Object.entries(modes)) {
      if (!scheme) continue;
      try {
        const rows: string[][] = [];
        for (const { username, password } of SEED_PASSWORDS) rows.push([scopeOf(variant, mode), username, await scheme.hash(password)]);
        const conn = await db.getConnection();
        try {
          await conn.beginTransaction();
          await conn.execute(`DELETE FROM ${A02_SCHEMA}.password_store WHERE scope = ?`, [scopeOf(variant, mode)]);
          for (const row of rows) await conn.execute(`INSERT INTO ${A02_SCHEMA}.password_store (scope, username, password_hash) VALUES (?, ?, ?)`, row);
          await conn.commit();
        } catch (err) {
          await conn.rollback().catch(() => undefined);
          throw err;
        } finally {
          conn.release();
        }
      } catch (err) {
        onError(variant, mode as Mode, err);
      }
    }
  }
}

/** The stored hash of a user in a scope, or undefined when there is none. */
export async function findHash(db: Pick<Pool, "execute">, scope: string, username: string): Promise<string | undefined> {
  const [rows] = await db.execute(`SELECT password_hash FROM ${A02_SCHEMA}.password_store WHERE scope = ? AND username = ?`, [scope, username]);
  return (rows as Array<{ password_hash: string }>)[0]?.password_hash;
}
