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

/** Records a grant of `points` (a whole number) to `member` within `scope`. */
export async function grantPoints(club: Collection<Member>, scope: string, member: string, points: number, reason: string): Promise<void> {
  if (!Number.isSafeInteger(points)) throw new TypeError("points must be a whole number");
  await club.db.collection("points_grants").insertOne({ scope: text(scope, "scope"), member: text(member, "member"), points, reason: String(reason), at: new Date() });
}

/** The member's base points plus the scope's grants, and the tier they make. Unknown members have none. */
export async function pointsOf(club: Collection<Member>, scope: string, member: string): Promise<{ points: number; tier: ClubTier }> {
  const name = text(member, "member");
  const base = (await club.findOne({ member: name }))?.points ?? 0;
  const grants = await club.db.collection("points_grants").find({ scope: text(scope, "scope"), member: name }).toArray();
  const points = grants.reduce((sum, g) => sum + (typeof g["points"] === "number" ? g["points"] : 0), base);
  return { points, tier: tierOf(points) };
}
