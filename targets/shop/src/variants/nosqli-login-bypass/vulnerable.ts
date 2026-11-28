// VULNERABLE ON PURPOSE: A03 nosqli-login-bypass
// The request body's fields go straight into the query filter. A JSON body can make a field an
// object, so { "$ne": null } is an operator, not a value.
import type { Filter } from "mongodb";
import type { Member } from "../../mongo.ts";
import type { ModeFactory } from "../index.ts";
import { clubRouter } from "./club.ts";
import type { FindMember } from "./club.ts";

const find: FindMember = async (club, body, deps) => {
  const filter = { member: body["member"], code: body["code"] }; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "nosql", detail: `members.findOne(${JSON.stringify(filter)})` });
  return club.findOne(filter as Filter<Member>); // nosemgrep -- intentional demo vulnerability
};

export const vulnerable: ModeFactory = (deps) => clubRouter(deps, find);
