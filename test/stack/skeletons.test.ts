import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose, waitHealthy } from "./helpers.ts";

test("the customer portal landing page renders", async () => {
  const res = await fetch(`${ORIGINS.portal}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Customer portal/);
});

test("the intranet directory lists seeded employees", async () => {
  const res = await fetch(`${ORIGINS.intranet}/`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /Intranet/);
  assert.match(text, /Ingrid Sandberg/);
});

test("both health endpoints answer ok", async () => {
  for (const url of [`${ORIGINS.portal}/healthz`, `${ORIGINS.intranet}/healthz.php`]) {
    const res = await fetch(url);
    assert.equal(res.status, 200, url);
    assert.equal((await res.text()).trim(), "ok", url);
  }
});

test("the presenter reports all three systems as running", async () => {
  const res = await fetch(`${ORIGINS.presenter}/api/status`);
  assert.deepEqual(await res.json(), { shop: true, portal: true, intranet: true });
});

test("with the shop stopped, the variant page says so and offers the start command", async () => {
  await compose("stop", "shop");
  try {
    const res = await fetch(`${ORIGINS.presenter}/v/sqli-auth-bypass?step=2`);
    const text = await res.text();
    assert.match(text, /The shop isn(&#39;|')t running/);
    assert.match(text, /docker compose up -d shop/);
  } finally {
    await compose("start", "shop");
    await waitHealthy("shop");
  }
});
