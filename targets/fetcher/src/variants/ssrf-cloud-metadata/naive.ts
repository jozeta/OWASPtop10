// VULNERABLE ON PURPOSE: A10 ssrf-cloud-metadata
// The naive fix refuses the metadata service's address as a string. The service has a second name,
// "instance-data" (as on EC2), which resolves to 169.254.169.254, and the string check never sees it.
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

export const naive: FetchHandler = async (req) => {
  if (req.url.includes("169.254.169.254")) { // nosemgrep -- intentional demo vulnerability
    return { kind: "refused", message: "That address is not allowed.", trace: [{ kind: "note", detail: "naive filter: the link contains 169.254.169.254 → refused" }] };
  }
  const answer = await vulnerable(req);
  return { ...answer, trace: [{ kind: "note", detail: "naive filter: the link does not contain 169.254.169.254 → allowed" }, ...answer.trace] };
};
