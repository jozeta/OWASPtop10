import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose, optionalResets } from "./helpers.ts";

// The Nordvik Club's MongoDB: seeded, authenticated, contained like the other databases, and reset
// with the shop.

/** Runs JavaScript in mongosh as the shop's own user (fake demo password). */
const asShop = (js: string) =>
  compose("exec", "-T", "mongo", "mongosh", "--quiet", "--norc", "-u", "shop", "-p", "nordvik-demo-not-secret", "--authenticationDatabase", "club", "club", "--eval", js); // secret-scan:allow

/** Opens a TCP connection from inside the mongo container (bash's /dev/tcp): exit 0 only if it connected. */
const tcpFromMongo = (host: string, port: number) =>
  compose("exec", "-T", "mongo", "timeout", "4", "bash", "-c", `echo > /dev/tcp/${host}/${port}`);

test("the club database is seeded with five members, readable by the shop's user", async () => {
  const r = await asShop("db.members.countDocuments()");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "5");
  const staff = await asShop('JSON.stringify(db.members.findOne({ member: "nordvik.staff" }, { _id: 0, tier: 1, vouchers: 1 }))');
  assert.equal(staff.code, 0, staff.stderr);
  assert.match(staff.stdout, /"tier":"Staff"/);
  assert.match(staff.stdout, /STAFF-40/);
});

test("member names are unique", async () => {
  // 11000 is MongoDB's duplicate key error.
  const r = await asShop('try { db.members.insertOne({ member: "erik.lund", code: "1" }); print("INSERTED") } catch (e) { print("ERROR " + e.code) }');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "ERROR 11000");
});

test("without credentials the database refuses to answer", async () => {
  const r = await compose("exec", "-T", "mongo", "mongosh", "--quiet", "--norc", "club", "--eval", "db.members.countDocuments()");
  assert.notEqual(r.code, 0);
  assert.match(r.stdout + r.stderr, /requires authentication/);
});

test("mongo runs as uid 999 with no capabilities on a read-only root", async () => {
  const id = await compose("exec", "-T", "mongo", "id", "-u");
  assert.equal(id.stdout.trim(), "999");
  const caps = await compose("exec", "-T", "mongo", "grep", "-E", "^Cap(Eff|Prm|Bnd):", "/proc/1/status");
  for (const line of caps.stdout.trim().split("\n")) assert.match(line, /:\s+0{16}$/, line);
  const touch = await compose("exec", "-T", "mongo", "sh", "-c", "touch /etc/x");
  assert.notEqual(touch.code, 0);
  assert.match(touch.stderr, /Read-only file system/i);
});

test("mongo reaches only nordvik: not the internet, the presenter's public app or the resetter", async () => {
  // Control: the probe connects where a route exists (the shop, on nordvik).
  assert.equal((await tcpFromMongo("10.68.0.11", 3000)).code, 0, "the probe works");
  for (const [host, port] of [["1.1.1.1", 80], ["10.67.0.10", 8080], ["10.66.0.20", 7000]] as const) {
    assert.notEqual((await tcpFromMongo(host, port)).code, 0, `${host}:${port} reachable from mongo`);
  }
});

test("Reset for the shop restarts mongo first and drops what was added to the club", { timeout: 180_000 }, async () => {
  const insert = await asShop('db.members.insertOne({ member: "reset.probe", code: "1" }).acknowledged');
  assert.equal(insert.stdout.trim(), "true", insert.stderr);
  const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
    method: "POST",
    headers: { origin: ORIGINS.presenter, "content-type": "application/json" },
    body: JSON.stringify({ scope: { kind: "service", name: "shop" } }),
    signal: AbortSignal.timeout(170_000),
  });
  assert.equal(res.status, 200, await res.clone().text());
  // A stopped one is skipped with a note, so only `restarted` is compared.
  assert.deepEqual(((await res.json()) as { restarted: string[] }).restarted, ["mysql", "mongo", "shop", ...(await optionalResets(["shop"]))]);
  const after = await asShop('db.members.countDocuments({ member: "reset.probe" }) + "/" + db.members.countDocuments()');
  assert.equal(after.stdout.trim(), "0/5", after.stderr);
});
