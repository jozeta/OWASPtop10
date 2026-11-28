// VULNERABLE ON PURPOSE: A03 nosqli-login-bypass
// A blocklist for "$ne". It misses $gt, $regex, $in, $nin, $exists, $where and more, and the
// fields still go straight into the filter.
import type { Filter } from "mongodb";
import type { Member } from "../../mongo.ts";
import type { ModeFactory } from "../index.ts";
import { clubRouter } from "./club.ts";
import type { FindMember } from "./club.ts";

const find: FindMember = async (club, body, deps) => {
  if (JSON.stringify(body).includes('"$ne"')) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: "blocklist rejected the input" });
    return "blocked";
  }
  const filter = { member: body["member"], code: body["code"] }; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "nosql", detail: `members.findOne(${JSON.stringify(filter)})` });
  return club.findOne(filter as Filter<Member>); // nosemgrep -- intentional demo vulnerability
};

export const naive: ModeFactory = (deps) => clubRouter(deps, find);
