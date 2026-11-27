import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose, postForm } from "./helpers.ts";

const login = `${ORIGINS.shop}/v/sqli-auth-bypass/vulnerable/login`;
const bypass = () => postForm(login, { username: "admin' -- -", password: "x" });

const resetVariant = () =>
  fetch(`${ORIGINS.presenter}/api/reset`, {
    method: "POST",
    headers: { origin: ORIGINS.presenter, "content-type": "application/json" },
    body: JSON.stringify({ scope: { kind: "variant", id: "sqli-auth-bypass" } }),
    signal: AbortSignal.timeout(170_000),
  });

test("Reset for a variant reseeds its database and target", { timeout: 180_000 }, async () => {
  // Damage the lab: the password comes from the container's own environment, not this file.
  const sql = "UPDATE users SET role='customer' WHERE username='admin'";
  const damage = await compose("exec", "-T", "mysql", "sh", "-c", `MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot nordvik -e "${sql}"`);
  assert.equal(damage.code, 0, damage.stderr);
  assert.match((await bypass()).text, /Signed in as admin \(customer\)/, "the damage is visible before the reset");

  const first = resetVariant();
  // While the first reset runs, a second one is refused.
  await new Promise((r) => setTimeout(r, 300));
  const second = await resetVariant();
  assert.equal(second.status, 409);

  const res = await first;
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(await res.json(), { restarted: ["mysql", "shop"] });
  assert.match((await bypass()).text, /Signed in as admin \(admin\)/);
});

test("Reset for an unknown variant is a 400", async () => {
  const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
    method: "POST",
    headers: { origin: ORIGINS.presenter, "content-type": "application/json" },
    body: JSON.stringify({ scope: { kind: "variant", id: "no-such-variant" } }),
  });
  assert.equal(res.status, 400);
});

test("the shop's filesystem is read-only", async () => {
  const r = await compose("exec", "-T", "shop", "sh", "-c", "touch /x");
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /Read-only file system/i);
});
