import { test } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import { issueCappedCode } from "../../targets/portal/src/mfa.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";

// issueCappedCode's transaction: a healthy client goes back to the pool, a client whose statement failed is
// released with the error, so the pool destroys it instead of handing it to the next request.

function deps(fail: boolean) {
  const seen: string[] = [];
  const released: unknown[] = [];
  const client = {
    query: async (sql: string) => {
      seen.push(sql.split(/\s+/)[0]!);
      if (fail && sql.startsWith("INSERT")) throw new Error("connection lost");
      return { rows: [], rowCount: 1 };
    },
    release: (err?: unknown) => {
      released.push(err);
    },
  };
  const d: PortalDeps = { db: { connect: async () => client } as unknown as pg.Pool, trace: () => {}, variant: "mfa-code-brute-force", mode: "fixed" };
  return { d, seen, released };
}
const USER = { id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" };

test("issueCappedCode releases a healthy client without an error", async () => {
  const { d, released } = deps(false);
  await issueCappedCode(d, USER, "123456");
  assert.deepEqual(released, [undefined]);
});

test("issueCappedCode rolls back and releases a failed client with the error", async () => {
  const { d, seen, released } = deps(true);
  await assert.rejects(issueCappedCode(d, USER, "123456"), /connection lost/);
  assert.equal(seen.at(-1), "ROLLBACK");
  assert.equal(released.length, 1);
  assert.ok(released[0] instanceof Error);
});
