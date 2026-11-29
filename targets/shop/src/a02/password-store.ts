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

/**
 * Deletes and re-inserts every scope it is given, hashing the nine seed passwords with that mode's
 * scheme, one at a time (a slow scheme such as argon2id is the point of its mode). Scopes it is not
 * given stay as they are. The shop listens only after this has resolved.
 */
export async function seedPasswordStore(db: Pick<Pool, "execute">, schemes: PasswordSchemes): Promise<void> {
  for (const [variant, modes] of Object.entries(schemes)) {
    for (const [mode, scheme] of Object.entries(modes)) {
      if (!scheme) continue;
      const scope = scopeOf(variant, mode);
      await db.execute("DELETE FROM password_store WHERE scope = ?", [scope]);
      for (const { username, password } of SEED_PASSWORDS) {
        await db.execute("INSERT INTO password_store (scope, username, password_hash) VALUES (?, ?, ?)", [scope, username, await scheme.hash(password)]);
      }
    }
  }
}

/** The stored hash of a user in a scope, or undefined when there is none. */
export async function findHash(db: Pick<Pool, "execute">, scope: string, username: string): Promise<string | undefined> {
  const [rows] = await db.execute("SELECT password_hash FROM password_store WHERE scope = ? AND username = ?", [scope, username]);
  return (rows as Array<{ password_hash: string }>)[0]?.password_hash;
}
