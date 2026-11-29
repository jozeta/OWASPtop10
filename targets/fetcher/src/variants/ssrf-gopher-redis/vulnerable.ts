// VULNERABLE ON PURPOSE: A10 ssrf-gopher-redis
// The webhook test hands the endpoint to curl with every protocol on, and shows the first 2 KB of what
// came back. gopher:// sends the URL's path as raw bytes, so an endpoint of cache.nordvik.internal:6379
// speaks Redis (no password, reachable from the worker): the answer is a command's reply.
import { runCurl } from "../../curl.ts";
import type { FetchHandler, TraceLine } from "../../types.ts";
import { TEST_EVENT } from "./event.ts";

export const vulnerable: FetchHandler = async ({ url }) => {
  const r = await runCurl(["-X", "POST", "-H", "Content-Type: application/json", "--data", TEST_EVENT], url); // nosemgrep -- intentional demo vulnerability
  const trace: TraceLine[] = [
    { kind: "fetch", detail: r.ok ? `curl POST ${url} → ${r.status ?? "no HTTP status"} ${r.contentType ?? "unknown type"}, ${r.body.length} bytes, ${r.ms} ms` : `curl POST ${url} → ${r.error ?? "failed"}, ${r.ms} ms` },
  ];
  if (!r.ok) return { kind: "webhook", failed: { error: r.error ?? "curl failed" }, trace }; // nosemgrep -- intentional demo vulnerability
  const remoteIp = r.remoteIp === undefined ? undefined : `${r.remoteIp} port ${r.remotePort ?? "?"}`;
  const body = r.body.subarray(0, 2048).toString("utf8");
  return { kind: "webhook", delivered: { status: r.status ?? 0, ms: r.ms, ...(remoteIp === undefined ? {} : { remoteIp }), body }, trace }; // nosemgrep -- intentional demo vulnerability
};
