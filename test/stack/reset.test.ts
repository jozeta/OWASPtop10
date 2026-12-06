import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose, optionalResets, postForm, waitHealthy } from "./helpers.ts";

const login = `${ORIGINS.shop}/v/sqli-auth-bypass/vulnerable/login`;
const bypass = () => postForm(login, { customer: "admin' -- -", secret: "x" });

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
  assert.equal((await bypass()).location, "account", "the damage is visible before the reset: admin is only a customer");

  const first = resetVariant();
  // While the first reset runs, a second one is refused.
  await new Promise((r) => setTimeout(r, 300));
  const second = await resetVariant();
  assert.equal(second.status, 409);

  const res = await first;
  assert.equal(res.status, 200, await res.clone().text());
  // A08 (R11): the optional services that reset with the shop follow it, when they run.
  // A stopped one is skipped with a note, so only `restarted` is compared.
  assert.deepEqual(((await res.json()) as { restarted: string[] }).restarted, ["mysql", "mongo", "shop", ...(await optionalResets(["shop"]))]);
  assert.equal((await bypass()).location, "admin");
});

test("CR3: Reset everything succeeds with the victim bot stopped, and says it left the victim alone", { timeout: 400_000 }, async () => {
  const stop = await compose("stop", "victim");
  assert.equal(stop.code, 0, stop.stderr);
  try {
    const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
      method: "POST",
      headers: { origin: ORIGINS.presenter, "content-type": "application/json" },
      body: JSON.stringify({ scope: { kind: "all" } }),
      signal: AbortSignal.timeout(380_000),
    });
    assert.equal(res.status, 200, await res.clone().text());
    const body = (await res.json()) as { restarted: string[]; note?: string };
    assert.deepEqual(body.restarted, ["mysql", "mongo", "shop", "postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher", "portal", "intranet", ...(await optionalResets("all"))]);
    assert.match(body.note ?? "", /victim bot wasn't running/);
  } finally {
    await compose("start", "victim");
    await waitHealthy("victim", 120_000);
  }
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
