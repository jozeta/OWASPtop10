// VULNERABLE ON PURPOSE: A10 ssrf-blind-callback
// The naive fix insists the link starts with http://invoices.ledgerly.example. A prefix is not a host:
// in http://invoices.ledgerly.example@198.51.100.20:8000/ the text before the @ is only userinfo, so the
// link keeps the prefix and goes to the attacker's server, key included.
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

export const naive: FetchHandler = async (req) => {
  if (!req.url.startsWith("http://invoices.ledgerly.example")) { // nosemgrep -- intentional demo vulnerability
    return { kind: "refused", message: "We import invoices from Ledgerly only.", trace: [{ kind: "note", detail: "naive filter: the link does not start with http://invoices.ledgerly.example → refused" }] };
  }
  const answer = await vulnerable(req);
  if (answer.kind !== "import") return answer;
  return { ...answer, trace: [{ kind: "note", detail: "naive filter: the link starts with http://invoices.ledgerly.example → allowed" }, ...answer.trace] }; // nosemgrep -- intentional demo vulnerability
};
