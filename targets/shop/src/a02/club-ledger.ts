// The Nordvik Club's points ledger for A02 (key-in-bundle). A member's points are their base points
// (db/club-init.js) plus the grants in `points_grants`, one document per grant, tagged with the mode's
// scope (`<variant>/<mode>`) so one mode's demo never shows in another. Ordinary, safe code: how a
// grant gets authorised is the variant's own `club.ts`.
import type { Collection } from "mongodb";
import type { Member } from "../mongo.ts";

export type ClubTier = "Bronze" | "Silver" | "Gold";

export const tierOf = (points: number): ClubTier => (points >= 10_000 ? "Gold" : points >= 1000 ? "Silver" : "Bronze");

const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value === "") throw new TypeError(`${what} must be a non-empty string`);
  return value;
};

/** One grant is at most this many points, and a member gets at most this many grants per scope. */
export const MAX_GRANT_POINTS = 1_000_000;
export const MAX_GRANTS_PER_MEMBER = 100;

/** Records a grant of `points` (a whole number, 1 to MAX_GRANT_POINTS) to `member` within `scope`. */
export async function grantPoints(club: Collection<Member>, scope: string, member: string, points: number, reason: string): Promise<void> {
  if (!Number.isSafeInteger(points) || points < 1 || points > MAX_GRANT_POINTS) throw new RangeError(`points must be a whole number from 1 to ${MAX_GRANT_POINTS}`);
  const where = { scope: text(scope, "scope"), member: text(member, "member") };
  const grants = club.db.collection("points_grants");
  if ((await grants.countDocuments(where, { limit: MAX_GRANTS_PER_MEMBER })) >= MAX_GRANTS_PER_MEMBER) throw new RangeError("too many grants for this member");
  await grants.insertOne({ ...where, points, reason: String(reason).slice(0, 200), at: new Date() });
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
