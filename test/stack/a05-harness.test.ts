import { test } from "node:test";
import assert from "node:assert/strict";
import { portalSql, resetA05Portal } from "./helpers.ts";

// The A05 harness on the portal: resetA05Portal is in every A05 portal lesson's beforeEach (Tasks 5, 10 and 11),
// but the clickjacking tables only exist from Task 11 on, so the A05 part runs only where they exist.

const tablesExist = async () => (await portalSql("SELECT to_regclass('public.a05_delegates') IS NOT NULL AND to_regclass('public.a05_share_requests') IS NOT NULL")).trim() === "t";

test("resetA05Portal resets the A01 rows whether or not the clickjacking tables exist yet", async () => {
  const had = await tablesExist();
  // Without the tables (before Task 11), only scratch copies with the plan's columns prove the A05 part runs.
  if (!had) {
    await portalSql(`BEGIN;
CREATE TABLE a05_share_requests (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, owner_id INT NOT NULL, requester_id INT NOT NULL, status VARCHAR(8) NOT NULL DEFAULT 'pending');
CREATE TABLE a05_delegates (scope VARCHAR(80) NOT NULL, owner_id INT NOT NULL, delegate_id INT NOT NULL, PRIMARY KEY (scope, owner_id, delegate_id));
COMMIT;`);
  }
  try {
    await portalSql(`BEGIN;
UPDATE customer_settings SET refund_iban = 'SE00 9999 8888 7777 6666 5555' WHERE customer_id = 2;
INSERT INTO a05_share_requests (scope, owner_id, requester_id, status) VALUES ('harness/test', 2, 3, 'accepted');
INSERT INTO a05_delegates (scope, owner_id, delegate_id) VALUES ('harness/test', 2, 3);
COMMIT;`);
    await resetA05Portal();
    assert.equal((await portalSql("SELECT refund_iban FROM customer_settings WHERE customer_id = 2")).trim(), "SE00 1111 2222 3333 4444 5555", "the A01 part ran");
    assert.equal((await portalSql("SELECT count(*) FROM a05_delegates")).trim(), "0", "no delegates");
    assert.equal((await portalSql("SELECT count(*) FROM a05_share_requests WHERE status <> 'pending'")).trim(), "0", "every request pending");
  } finally {
    await portalSql(had ? "DELETE FROM a05_share_requests WHERE scope = 'harness/test';" : "BEGIN; DROP TABLE a05_delegates; DROP TABLE a05_share_requests; COMMIT;");
  }
  assert.equal(await tablesExist(), had, "the stack is left as it was");
  // And on a stack without the tables (now, before Task 11; after it, this is the plain run again).
  await portalSql("UPDATE customer_settings SET refund_iban = 'SE00 9999 8888 7777 6666 5555' WHERE customer_id = 2;");
  await resetA05Portal();
  assert.equal((await portalSql("SELECT refund_iban FROM customer_settings WHERE customer_id = 2")).trim(), "SE00 1111 2222 3333 4444 5555");
});
