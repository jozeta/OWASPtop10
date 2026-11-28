// Fixed: both fields must be strings, and the filter compares them with $eq, so a value can never
// be read as an operator.
import type { ModeFactory } from "../index.ts";
import { clubRouter } from "./club.ts";
import type { FindMember } from "./club.ts";

const find: FindMember = async (club, body, deps) => {
  const { member, code } = body;
  if (typeof member !== "string" || typeof code !== "string") {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: "member and code must be strings" });
    return "invalid";
  }
  const filter = { member: { $eq: member }, code: { $eq: code } };
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "nosql", detail: `members.findOne(${JSON.stringify(filter)})` });
  return club.findOne(filter);
};

export const fixed: ModeFactory = (deps) => clubRouter(deps, find);
