// VULNERABLE ON PURPOSE: A10 ssrf-port-scan
// The naive fix stops showing curl's error text and the remote address. It still reports whether the
// test event was delivered, and that is one bit per host and port: anything that answers HTTP reads
// "delivered", everything else reads the same failure, so every HTTP service on the network is mapped.
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

export const naive: FetchHandler = async (req) => {
  const answer = await vulnerable(req);
  if (answer.kind !== "webhook") return answer;
  const note = { kind: "note" as const, detail: "naive: the error text is hidden, delivered or not is still reported" };
  if (answer.failed) return { kind: "webhook", failed: { error: "We could not deliver the test event." }, trace: [...answer.trace, note] }; // nosemgrep -- intentional demo vulnerability
  const status = answer.delivered?.status ?? 0;
  return { kind: "webhook", delivered: { status, ms: answer.delivered?.ms ?? 0 }, trace: [...answer.trace, note] }; // nosemgrep -- intentional demo vulnerability
};
