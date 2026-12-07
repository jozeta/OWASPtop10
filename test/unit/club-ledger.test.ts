// The Club's points ledger (targets/shop/src/a02/club-ledger.ts): A04's points-after-refund takes points back with
// revokePoints, a negative grant within the same bounds as grantPoints (A02's key-in-bundle tests are in
// shop-a02.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_GRANTS_PER_MEMBER, MAX_GRANT_POINTS, TooManyGrants, grantPoints, pointsOf, revokePoints } from "../../targets/shop/src/a02/club-ledger.ts";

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

const SCOPE = "points-after-refund/fixed";

test("revokePoints stores a negative grant with its reason, in the scope, for the member", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 4120 });
  await revokePoints(club, SCOPE, "anna.berg", 1290, "refund of order #5001");
  assert.equal(grants.length, 1);
  const { at, ...rest } = grants[0]!;
  assert.ok(at instanceof Date);
  assert.deepEqual(rest, { scope: SCOPE, member: "anna.berg", points: -1290, reason: "refund of order #5001" });
});

test("revokePoints takes whole numbers 1 to MAX_GRANT_POINTS only, and string scopes and members", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 1 });
  for (const bad of [0, -5, 1.5, Number.NaN, Infinity, MAX_GRANT_POINTS + 1, "5" as never]) await assert.rejects(revokePoints(club, SCOPE, "anna.berg", bad, "x"), RangeError, String(bad));
  await assert.rejects(revokePoints(club, { $ne: "" } as never, "anna.berg", 1, "x"), TypeError);
  await assert.rejects(revokePoints(club, SCOPE, { $ne: "" } as never, 1, "x"), TypeError);
  assert.equal(grants.length, 0, "nothing written");
  await revokePoints(club, SCOPE, "anna.berg", MAX_GRANT_POINTS, "the largest");
  assert.equal(grants[0]!["points"], -MAX_GRANT_POINTS);
});

test("pointsOf after a grant and its revocation is the base again; another scope and member are untouched", async () => {
  const { club } = fakeClub({ "anna.berg": 4120, "erik.lund": 2340 });
  await grantPoints(club, SCOPE, "anna.berg", 1290, "order #5001");
  await grantPoints(club, "key-in-bundle/fixed", "anna.berg", 7, "A02");
  assert.deepEqual(await pointsOf(club, SCOPE, "anna.berg"), { points: 5410, tier: "Silver" });
  await revokePoints(club, SCOPE, "anna.berg", 1290, "refund of order #5001");
  assert.deepEqual(await pointsOf(club, SCOPE, "anna.berg"), { points: 4120, tier: "Silver" });
  assert.deepEqual(await pointsOf(club, "key-in-bundle/fixed", "anna.berg"), { points: 4127, tier: "Silver" });
  assert.deepEqual(await pointsOf(club, SCOPE, "erik.lund"), { points: 2340, tier: "Silver" });
});

test("a grant is refused once the member holds MAX_GRANTS_PER_MEMBER ledger entries per scope (TooManyGrants, a RangeError)", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 0 });
  for (let i = 0; i < MAX_GRANTS_PER_MEMBER - 1; i++) await grantPoints(club, SCOPE, "anna.berg", 1, "x");
  await revokePoints(club, SCOPE, "anna.berg", 1, "the hundredth");
  await assert.rejects(grantPoints(club, SCOPE, "anna.berg", 1, "one too many"), (e: unknown) => e instanceof TooManyGrants && e instanceof RangeError && /too many grants/.test(e.message));
  assert.equal(grants.length, MAX_GRANTS_PER_MEMBER);
  await grantPoints(club, "points-after-refund/naive", "anna.berg", 1, "another scope");
  await grantPoints(club, SCOPE, "erik.lund", 1, "another member");
});

test("a revocation is not held to the grants' cap, so a refund never fails on a full ledger; its own bound is twice it", async () => {
  const { club, grants } = fakeClub({ "anna.berg": 0 });
  for (let i = 0; i < MAX_GRANTS_PER_MEMBER; i++) await grantPoints(club, SCOPE, "anna.berg", 1, `order #${i}`);
  await assert.rejects(grantPoints(club, SCOPE, "anna.berg", 1, "one too many"), TooManyGrants);
  // Every one of the hundred orders refunded: each revocation still goes in.
  for (let i = 0; i < MAX_GRANTS_PER_MEMBER; i++) await revokePoints(club, SCOPE, "anna.berg", 1, `refund of order #${i}`);
  assert.equal(grants.length, 2 * MAX_GRANTS_PER_MEMBER);
  assert.deepEqual(await pointsOf(club, SCOPE, "anna.berg"), { points: 0, tier: "Bronze" });
  // A revocation never follows more grants than that, so the ledger still has a bound.
  await assert.rejects(revokePoints(club, SCOPE, "anna.berg", 1, "past the bound"), TooManyGrants);
  assert.equal(grants.length, 2 * MAX_GRANTS_PER_MEMBER);
});
