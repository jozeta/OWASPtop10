import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SEED_PASSWORDS } from "../../targets/shop/src/a02/seed-passwords.ts";
import { findHash, seedPasswordStore } from "../../targets/shop/src/a02/password-store.ts";
import type { PasswordScheme } from "../../targets/shop/src/a02/password-store.ts";
import { MAX_GRANTS_PER_MEMBER, MAX_GRANT_POINTS, grantPoints, pointsOf, tierOf } from "../../targets/shop/src/a02/club-ledger.ts";

// A02 shop plumbing (R4): the per-mode password store and the Club ledger.

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

test("SEED_PASSWORDS are the eight published demo passwords of init.sql, plus lager.1", () => {
  const published = [...read("targets/shop/db/init.sql").matchAll(/\('([a-z.]+)',\s+'[^']+',\s+MD5\('([^']+)'\)/g)].map((m) => ({ username: m[1]!, password: m[2]! }));
  assert.equal(published.length, 8);
  assert.deepEqual(SEED_PASSWORDS.slice(0, 8), published);
  assert.deepEqual(SEED_PASSWORDS[8], { username: "lager.1", password: "fika-at-three-4" }); // secret-scan:allow
  assert.equal(SEED_PASSWORDS.length, 9);
  assert.equal(new Set(SEED_PASSWORDS.map((s) => s.username)).size, 9);
});

test("SEED_PASSWORDS follow Task 1's wordlist rules: the weak ones crack, the strong ones do not", () => {
  const list = new Set(read("attacker/wordlists/a02-passwords.txt").trim().split("\n"));
  const crackable = ["erik.lund", "anna.berg", "sofia.nyman", "lars.holm", "maja.ek", "lager.1"];
  const strong = ["admin", "nils.strand", "ida.sund"];
  for (const s of SEED_PASSWORDS) {
    assert.ok(crackable.includes(s.username) || strong.includes(s.username), `${s.username} is classified`);
    assert.equal(list.has(s.password), crackable.includes(s.username), `${s.username}: ${s.password}`);
  }
  // Equal passwords are visible on purpose: Maja and the stock-room account share one.
  assert.equal(SEED_PASSWORDS.find((s) => s.username === "maja.ek")!.password, SEED_PASSWORDS.find((s) => s.username === "lager.1")!.password);
});

test("init.sql puts password_store in its own schema, with the R4 columns, and grants the shop user only what it needs", () => {
  const raw = read("targets/shop/db/init.sql");
  const sql = raw.replace(/\s+/g, " ");
  assert.match(sql, /CREATE DATABASE IF NOT EXISTS nordvik_a02;/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS nordvik_a02\.password_store \( scope VARCHAR\(64\) NOT NULL, username VARCHAR\(64\) NOT NULL, password_hash VARCHAR\(255\) NOT NULL, PRIMARY KEY \(scope, username\) \)/);
  assert.match(sql, /GRANT SELECT, INSERT, DELETE ON nordvik_a02\.\* TO 'shop'@'%';/);
  assert.ok(!/GRANT ALL|WITH GRANT OPTION/i.test(sql), "no broad grants");
  assert.ok(!/(?<!nordvik_a02\.)\bpassword_store\b\s*\(/.test(sql.replace(/INSERT INTO nordvik_a02\.password_store/g, "")), "no password_store in the nordvik schema");
});

test("tierOf: Bronze below 1000, Silver below 10 000, Gold from 10 000", () => {
  for (const [points, tier] of [[0, "Bronze"], [999, "Bronze"], [1000, "Silver"], [9999, "Silver"], [10_000, "Gold"], [100_000, "Gold"]] as const) {
    assert.equal(tierOf(points), tier, String(points));
  }
});

/** A club collection and its points_grants, in memory. */
function fakeClub(members: Record<string, number>) {
  const grants: Array<Record<string, unknown>> = [];
  const matches = (g: Record<string, unknown>, f: Record<string, unknown>) => Object.entries(f).every(([k, v]) => g[k] === v);
  const collection = {
    insertOne: async (d: Record<string, unknown>) => void grants.push(d),
    countDocuments: async (f: Record<string, unknown>) => grants.filter((g) => matches(g, f)).length,
    aggregate: (pipeline: Array<{ $match?: Record<string, unknown> }>) => ({
      toArray: async () => {
        const hits = grants.filter((g) => matches(g, pipeline[0]!.$match!));
        return hits.length ? [{ _id: null, total: hits.reduce((n, g) => n + (g["points"] as number), 0) }] : [];
      },
    }),
  };
  const club = {
    findOne: async (f: { member: string }) => (f.member in members ? { member: f.member, points: members[f.member] } : null),
    db: { collection: (name: string) => (assert.equal(name, "points_grants"), collection) },
  };
  return { club: club as never, grants };
}

test("pointsOf is the member's base points plus this scope's grants only", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 4120, "erik.lund": 998 });
  assert.deepEqual(await pointsOf(club, "key-in-bundle/vulnerable", "anna.berg"), { points: 4120, tier: "Silver" });
  await grantPoints(club, "key-in-bundle/vulnerable", "anna.berg", 100_000, "demo");
  await grantPoints(club, "key-in-bundle/fixed", "anna.berg", 7, "other mode");
  await grantPoints(club, "key-in-bundle/vulnerable", "erik.lund", 1, "other member");
  assert.equal(grants.length, 3);
  assert.deepEqual(await pointsOf(club, "key-in-bundle/vulnerable", "anna.berg"), { points: 104_120, tier: "Gold" });
  assert.deepEqual(await pointsOf(club, "key-in-bundle/fixed", "anna.berg"), { points: 4127, tier: "Silver" });
  assert.deepEqual(await pointsOf(club, "key-in-bundle/vulnerable", "erik.lund"), { points: 999, tier: "Bronze" });
  assert.deepEqual(await pointsOf(club, "key-in-bundle/naive", "nobody"), { points: 0, tier: "Bronze" });
});

test("grantPoints refuses out-of-range or non-whole points and scopes or members that are not strings", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 1 });
  for (const bad of [1.5, Number.NaN, Infinity, 0, -5, MAX_GRANT_POINTS + 1, "5" as never]) await assert.rejects(grantPoints(club, "a/b", "anna.berg", bad, "x"), String(bad));
  await assert.rejects(grantPoints(club, { $ne: "" } as never, "anna.berg", 1, "x"));
  await assert.rejects(grantPoints(club, "a/b", { $ne: "" } as never, 1, "x"));
  assert.equal(grants.length, 0);
  await grantPoints(club, "a/b", "anna.berg", MAX_GRANT_POINTS, "the largest");
  assert.equal(grants.length, 1);
});

test("grantPoints stops after MAX_GRANTS_PER_MEMBER grants per scope and member, and other scopes are unaffected", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 0 });
  for (let i = 0; i < MAX_GRANTS_PER_MEMBER; i++) await grantPoints(club, "a/b", "anna.berg", 1, "x");
  await assert.rejects(grantPoints(club, "a/b", "anna.berg", 1, "one too many"), /too many grants/);
  assert.equal(grants.length, MAX_GRANTS_PER_MEMBER);
  await grantPoints(club, "a/c", "anna.berg", 1, "another scope");
  assert.equal(grants.length, MAX_GRANTS_PER_MEMBER + 1);
});

/** A fake MySQL pool holding nordvik_a02.password_store in a map, with real-looking transactions (rollback restores the rows). */
function fakeDb() {
  const rows = new Map<string, string>();
  const key = (scope: unknown, user: unknown) => `${String(scope)}\u0000${String(user)}`;
  let failInsertFor: string | undefined;
  const execute = async (sql: string, params: unknown[]) => {
    if (/^DELETE FROM nordvik_a02\.password_store WHERE scope = \?$/.test(sql)) {
      for (const k of [...rows.keys()]) if (k.startsWith(`${String(params[0])}\u0000`)) rows.delete(k);
      return [[], []];
    }
    if (/^INSERT INTO nordvik_a02\.password_store \(scope, username, password_hash\) VALUES \(\?, \?, \?\)$/.test(sql)) {
      if (params[0] === failInsertFor && params[1] === "lager.1") throw new Error("insert failed");
      rows.set(key(params[0], params[1]), String(params[2]));
      return [[], []];
    }
    if (/^SELECT password_hash FROM nordvik_a02\.password_store WHERE scope = \? AND username = \?$/.test(sql)) {
      const h = rows.get(key(params[0], params[1]));
      return [h === undefined ? [] : [{ password_hash: h }], []];
    }
    throw new Error(`unexpected SQL: ${sql}`);
  };
  let snapshot: Map<string, string> | undefined;
  const log: string[] = [];
  const db = {
    execute,
    getConnection: async () => ({
      execute,
      beginTransaction: async () => void ((snapshot = new Map(rows)), log.push("begin")),
      commit: async () => void ((snapshot = undefined), log.push("commit")),
      rollback: async () => {
        log.push("rollback");
        if (snapshot) {
          rows.clear();
          snapshot.forEach((v, k) => rows.set(k, v));
        }
      },
      release: () => void log.push("release"),
    }),
  };
  return { db: db as never, rows, log, failInsertsFor: (scope: string) => void (failInsertFor = scope) };
}

const tag = (name: string): PasswordScheme => ({ hash: async (p) => `${name}:${p}`, verify: async (p, s) => s === `${name}:${p}` });

test("seedPasswordStore writes nine rows per variant and mode under scope variant/mode, with that mode's own hash", async () => {
  const { db, rows } = fakeDb();
  await seedPasswordStore(db, { "md5-unsalted": { vulnerable: tag("v"), fixed: tag("f") }, "sha1-static-salt": { naive: tag("n") } });
  assert.equal(rows.size, 27);
  assert.equal(await findHash(db, "md5-unsalted/vulnerable", "erik.lund"), "v:lingonberry-2021"); // secret-scan:allow
  assert.equal(await findHash(db, "md5-unsalted/fixed", "erik.lund"), "f:lingonberry-2021"); // secret-scan:allow
  assert.equal(await findHash(db, "sha1-static-salt/naive", "lager.1"), "n:fika-at-three-4"); // secret-scan:allow
  assert.equal(await findHash(db, "md5-unsalted/naive", "erik.lund"), undefined);
  assert.equal(await findHash(db, "unknown/scope", "erik.lund"), undefined);
});

test("seedPasswordStore replaces what a scope held in one transaction, and leaves scopes it is not given alone", async () => {
  const { db, rows, log } = fakeDb();
  rows.set("other/scope\u0000erik.lund", "keep");
  rows.set("md5-unsalted/vulnerable\u0000ghost", "stale");
  await seedPasswordStore(db, { "md5-unsalted": { vulnerable: tag("v") } });
  assert.equal(await findHash(db, "md5-unsalted/vulnerable", "ghost"), undefined);
  assert.equal(rows.get("other/scope\u0000erik.lund"), "keep");
  assert.equal(rows.size, 10);
  assert.deepEqual(log, ["begin", "commit", "release"]);
});

test("a scheme that throws leaves its scope unseeded and reported, and the other modes still seed", async () => {
  const { db, rows, log } = fakeDb();
  const broken: PasswordScheme = { hash: async (p) => { if (p === "midsommar-pole-7") throw new Error("hash broke"); return `b:${p}`; }, verify: async () => false }; // secret-scan:allow
  const reported: string[] = [];
  await seedPasswordStore(db, { "md5-unsalted": { vulnerable: tag("v"), naive: broken, fixed: tag("f") } }, (variant, mode, err) => reported.push(`${variant}/${mode}: ${(err as Error).message}`));
  assert.deepEqual(reported, ["md5-unsalted/naive: hash broke"]);
  assert.equal(await findHash(db, "md5-unsalted/naive", "erik.lund"), undefined, "no half-filled scope");
  assert.equal(rows.size, 18);
  assert.equal(await findHash(db, "md5-unsalted/fixed", "ida.sund"), "f:reindeer-moss-8"); // secret-scan:allow
  assert.deepEqual(log, ["begin", "commit", "release", "begin", "commit", "release"], "the broken scheme never touched the database");
});

test("a failing insert rolls its scope back to what it held, is reported, and the next mode still seeds", async () => {
  const { db, rows, log, failInsertsFor } = fakeDb();
  rows.set("md5-unsalted/vulnerable\u0000erik.lund", "old");
  failInsertsFor("md5-unsalted/vulnerable");
  const reported: string[] = [];
  await seedPasswordStore(db, { "md5-unsalted": { vulnerable: tag("v"), fixed: tag("f") } }, (v, m) => reported.push(`${v}/${m}`));
  assert.deepEqual(reported, ["md5-unsalted/vulnerable"]);
  assert.equal(rows.get("md5-unsalted/vulnerable\u0000erik.lund"), "old", "rolled back");
  assert.equal(await findHash(db, "md5-unsalted/fixed", "lager.1"), "f:fika-at-three-4"); // secret-scan:allow
  assert.ok(log.includes("rollback"));
  assert.equal(log.filter((l) => l === "release").length, 2, "connections are always released");
});

test("seedPasswordStore resolves only after a slow scheme has hashed every password", async () => {
  const { db, rows } = fakeDb();
  let hashed = 0;
  const slow: PasswordScheme = { hash: async (p) => (await new Promise((r) => setTimeout(r, 15)), hashed++, `slow:${p}`), verify: async () => false };
  let done = false;
  const seeding = seedPasswordStore(db, { "md5-unsalted": { vulnerable: slow } }).then(() => (done = true));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(done, false, "still seeding after 30 ms");
  await seeding;
  assert.equal(hashed, 9);
  assert.equal(rows.size, 9);
});

test("server.ts seeds the password store before it listens, so healthz answers only after seeding", () => {
  const server = read("targets/shop/src/server.ts");
  const seed = server.indexOf("await seedPasswordStore(");
  const listen = server.indexOf("app.listen(");
  assert.ok(seed > 0 && listen > seed, "seedPasswordStore is awaited before app.listen");
  assert.match(server, /seedPasswordStore\(db, PASSWORD_SCHEMES, \(variant, mode, err\) =>[\s\S]*?kind: "note"/, "a failing mode is traced as a note");
});
