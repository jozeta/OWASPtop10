// VULNERABLE ON PURPOSE: A10 ssrf-link-preview
// The naive fix refuses host names that end in ".internal". A fully qualified name may end in a dot,
// "admin.nordvik.internal.", which is the same host to the resolver but not to the string check.
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

export const naive: FetchHandler = async (req) => {
  let host: string;
  try {
    host = new URL(req.url).hostname;
  } catch {
    return { kind: "refused", message: "That link cannot be used.", trace: [{ kind: "note", detail: "naive filter: the link is not a URL → refused" }] };
  }
  if (host === "localhost" || host.endsWith(".internal")) { // nosemgrep -- intentional demo vulnerability
    return { kind: "refused", message: "We do not preview internal addresses.", trace: [{ kind: "note", detail: `naive filter: ${host} is localhost or ends in .internal → refused` }] };
  }
  const answer = await vulnerable(req);
  return { ...answer, trace: [{ kind: "note", detail: `naive filter: ${host} does not end in .internal → allowed` }, ...answer.trace] };
};
