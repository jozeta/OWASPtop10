import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { collectorLog, compose, inAttacker } from "./helpers.ts";

/**
 * POSTs a run to the victim from inside the presenter's container, so the source is the presenter's
 * nordvik address (10.68.0.10), the only one the victim accepts. Prints `STATUS <n>` and the body.
 */
const runFromPresenter = (body: unknown) =>
  compose(
    "exec", "-T", "presenter", "node", "-e",
    `fetch("http://10.68.0.14:7002/run",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(JSON.stringify(body))},signal:AbortSignal.timeout(40000)}).then(async r=>{console.log("STATUS "+r.status);console.log(await r.text())},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`,
  );

const adminRun = { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" };

test("the presenter has the admin sign in for real through the loopback forwarder and open the support inbox", { timeout: 60_000 }, async () => {
  const r = await runFromPresenter(adminRun);
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout.split("\n").slice(1).join("\n")) as { ok: boolean; log: string[] };
  assert.equal(result.ok, true, r.stdout);
  assert.ok(result.log.includes("signed in → /v/sqli-auth-bypass/fixed/admin"), r.stdout);
  // That variant has no inbox: a real 404 from the shop, so there is no test-only code in the bot.
  assert.ok(result.log.includes("opened admin/support → 404"), r.stdout);
});

test("a run from anywhere but the presenter is refused", async () => {
  const r = await inAttacker(["curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST http://10.68.0.14:7002/run -d '{}'"]);
  assert.equal(r.stdout.trim(), "403");
  const shop = await compose("exec", "-T", "shop", "node", "-e", `fetch("http://10.68.0.14:7002/run",{method:"POST",body:"{}"}).then(r=>console.log(r.status))`);
  assert.equal(shop.stdout.trim(), "403");
  const health = await inAttacker(["curl -s -m 5 -o /dev/null -w '%{http_code}' http://10.68.0.14:7002/healthz"]);
  assert.equal(health.stdout.trim(), "403");
});

test("a bad run from the presenter is a 400", async () => {
  for (const body of [{}, { ...adminRun, mode: "bogus" }, { ...adminRun, variant: "../x" }, { action: "erik-follows-link", path: "admin", variant: "x", mode: "fixed" }]) {
    const r = await runFromPresenter(body);
    assert.match(r.stdout, /^STATUS 400$/m, `${JSON.stringify(body)}: ${r.stdout}`);
  }
});

test("one run at a time: a second concurrent run is a 409", { timeout: 60_000 }, async () => {
  const first = runFromPresenter(adminRun);
  await new Promise((r) => setTimeout(r, 1500));
  const second = await runFromPresenter(adminRun);
  const statuses = [(await first).stdout, second.stdout].map((s) => /^STATUS (\d+)$/m.exec(s)?.[1]).sort();
  assert.deepEqual(statuses, ["200", "409"]);
});

test("the bot's browser reaches the collector at 127.0.0.1:8091, the same URL as the presenter's browser", { timeout: 60_000 }, async () => {
  const probe = `probe-${randomUUID()}`;
  // The container's own Chromium, through its loopback forwarder (the gateway's 8091 denies nordvik).
  const script = `import("playwright").then(async ({ chromium }) => {
  const b = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
  try {
    const p = await b.newPage();
    // As a payload sends it: an image request (a navigation to a 204 would only abort).
    const answered = p.waitForResponse((r) => r.url().includes("${probe}"));
    await p.setContent('<img src="http://127.0.0.1:${process.env["COLLECTOR_PORT"] ?? "8091"}/c?${probe}">');
    console.log("STATUS " + (await answered).status());
  } finally { await b.close(); }
})`;
  const r = await compose("exec", "-T", "-w", "/app", "victim", "node", "-e", script);
  assert.match(r.stdout, /^STATUS 204$/m, r.stdout + r.stderr);
  assert.match(await collectorLog(), new RegExp(`GET /c\\?${probe}`));
});
