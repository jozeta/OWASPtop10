// The Nordvik Club's points ledger for A02 (key-in-bundle). A member's points are their base points
// (db/club-init.js) plus the grants in `points_grants`, one document per grant, tagged with the mode's
// scope (`<variant>/<mode>`) so one mode's demo never shows in another. Ordinary, safe code: how a
// grant gets authorised is the variant's own `club.ts`. A04's points-after-refund keeps its members' points here
// too, and takes them back with a negative grant (revokePoints).
import type { Collection } from "mongodb";
import type { Member } from "../mongo.ts";

export type ClubTier = "Bronze" | "Silver" | "Gold";

export const tierOf = (points: number): ClubTier => (points >= 10_000 ? "Gold" : points >= 1000 ? "Silver" : "Bronze");

const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value === "") throw new TypeError(`${what} must be a non-empty string`);
  return value;
};

/**
 * One grant is at most this many points, and a member gets no new grant once they hold this many ledger entries
 * (grants and revocations) per scope. A revocation is held to twice it instead: it undoes an earlier grant, so a refund
 * never fails because the ledger is full, and the ledger still has a bound.
 */
export const MAX_GRANT_POINTS = 1_000_000;
export const MAX_GRANTS_PER_MEMBER = 100;
const MAX_ENTRIES_PER_MEMBER = 2 * MAX_GRANTS_PER_MEMBER;

/** The member already holds as many ledger entries in the scope as a grant (or a revocation) may follow. */
export class TooManyGrants extends RangeError {
  constructor() {
    super("too many grants for this member");
    this.name = "TooManyGrants";
  }
}

const whole = (points: number): number => {
  if (!Number.isSafeInteger(points) || points < 1 || points > MAX_GRANT_POINTS) throw new RangeError(`points must be a whole number from 1 to ${MAX_GRANT_POINTS}`);
  return points;
};

/** One ledger document of `points` (positive: a grant, negative: a revocation), within `bound` entries for the member. */
async function record(club: Collection<Member>, scope: string, member: string, points: number, reason: string, bound: number): Promise<void> {
  const where = { scope: text(scope, "scope"), member: text(member, "member") };
  const grants = club.db.collection("points_grants");
  if ((await grants.countDocuments(where, { limit: bound })) >= bound) throw new TooManyGrants();
  await grants.insertOne({ ...where, points, reason: String(reason).slice(0, 200), at: new Date() });
}

/** Records a grant of `points` (a whole number, 1 to MAX_GRANT_POINTS) to `member` within `scope`. */
export async function grantPoints(club: Collection<Member>, scope: string, member: string, points: number, reason: string): Promise<void> {
  await record(club, scope, member, whole(points), reason, MAX_GRANTS_PER_MEMBER);
}

/**
 * Takes `points` (a whole number, 1 to MAX_GRANT_POINTS) back from `member` within `scope`: a negative grant. It is not
 * held to MAX_GRANTS_PER_MEMBER (a refund must not fail on a full ledger), only to twice it.
 */
export async function revokePoints(club: Collection<Member>, scope: string, member: string, points: number, reason: string): Promise<void> {
  await record(club, scope, member, -whole(points), reason, MAX_ENTRIES_PER_MEMBER);
}

/** The member's base points plus the scope's grants, and the tier they make. Unknown members have none. */
export async function pointsOf(club: Collection<Member>, scope: string, member: string): Promise<{ points: number; tier: ClubTier }> {
  const name = text(member, "member");
  const base = (await club.findOne({ member: name }))?.points ?? 0;
  const [sum] = await club.db
    .collection("points_grants")
    .aggregate<{ total: number }>([{ $match: { scope: text(scope, "scope"), member: name } }, { $group: { _id: null, total: { $sum: "$points" } } }])
    .toArray();
  const points = base + (sum?.total ?? 0);
  return { points, tier: tierOf(points) };
}
