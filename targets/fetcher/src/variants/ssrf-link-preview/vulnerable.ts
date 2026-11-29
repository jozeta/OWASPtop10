// VULNERABLE ON PURPOSE: A10 ssrf-link-preview
// The worker fetches whatever link the customer pasted into a message, from inside Nordvik's network,
// where Nordvik Ops (admin.nordvik.internal) answers without a sign-in. Nothing checks the host.
import { runCurl } from "../../curl.ts";
import { extractPreview } from "../../preview.ts";
import type { FetchHandler, TraceLine } from "../../types.ts";

/** The part of a link a trace line and the card show: its host, or nothing for a link that is not a URL. */
const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

export const vulnerable: FetchHandler = async ({ url }) => {
  const r = await runCurl([], url, { follow: true }); // nosemgrep -- intentional demo vulnerability
  const trace: TraceLine[] = [
    { kind: "fetch", detail: r.ok ? `curl GET ${url} → ${r.status ?? "?"} ${r.contentType ?? "unknown type"}, ${r.body.length} bytes, ${r.ms} ms` : `curl GET ${url} → ${r.error ?? "failed"}, ${r.ms} ms` },
  ];
  if (!r.ok) return { kind: "refused", message: "That link could not be previewed.", trace };
  const host = hostOf(url);
  return { kind: "preview", ...extractPreview(r.body, host || "link"), host, trace };
};
