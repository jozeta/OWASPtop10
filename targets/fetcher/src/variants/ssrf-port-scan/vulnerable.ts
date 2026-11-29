// VULNERABLE ON PURPOSE: A10 ssrf-port-scan
// The webhook test POSTs a test event to any address and reports exactly what happened: the status, the
// address and port that answered, and curl's own error text. Whoever picks the address learns which
// hosts and ports of the backend network answer, and how: refused, silent, or speaking another protocol.
import { runCurl } from "../../curl.ts";
import { curlLine } from "../../trace-line.ts";
import type { FetchHandler, TraceLine } from "../../types.ts";
import { TEST_EVENT } from "./event.ts";

export const vulnerable: FetchHandler = async ({ url }) => {
  const r = await runCurl(["-X", "POST", "-H", "Content-Type: application/json", "--data", TEST_EVENT], url); // nosemgrep -- intentional demo vulnerability
  const trace: TraceLine[] = [
    curlLine("POST", url, r),
  ];
  if (!r.ok) return { kind: "webhook", failed: { error: r.error ?? "curl failed" }, trace }; // nosemgrep -- intentional demo vulnerability
  const remoteIp = r.remoteIp === undefined ? undefined : `${r.remoteIp} port ${r.remotePort ?? "?"}`;
  return { kind: "webhook", delivered: { status: r.status ?? 0, ms: r.ms, ...(remoteIp === undefined ? {} : { remoteIp }) }, trace }; // nosemgrep -- intentional demo vulnerability
};
