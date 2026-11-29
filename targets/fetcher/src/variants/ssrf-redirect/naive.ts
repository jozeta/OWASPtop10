// VULNERABLE ON PURPOSE: A10 ssrf-redirect
// The naive fix checks the address properly, but only of the first URL: it parses the link, resolves the
// host name and refuses private, loopback and link-local answers. Then curl follows redirects, and the
// forum a customer may link to has an open redirect (/out?url=), so a public, allowed link ends at
// 169.254.169.254. The address after the redirect is never checked.
import { runCurl } from "../../curl.ts";
import { resolveChecked } from "../../guard.ts";
import { extractPreview } from "../../preview.ts";
import type { FetchHandler, TraceLine } from "../../types.ts";

export const naive: FetchHandler = async ({ url }) => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "refused", message: "That link cannot be used.", trace: [{ kind: "note", detail: "naive check: the link is not a URL → refused" }] };
  }
  const pin = await resolveChecked(parsed.hostname);
  if ("refused" in pin) {
    return { kind: "refused", message: "That address is not on the public internet.", trace: [{ kind: "note", detail: `naive check: ${pin.refused} → refused` }] };
  }
  const r = await runCurl([], url, { follow: true }); // nosemgrep -- intentional demo vulnerability
  const trace: TraceLine[] = [
    { kind: "note", detail: `naive check: ${parsed.hostname} → ${pin.address} is public → allowed` },
    { kind: "fetch", detail: r.ok ? `curl GET ${url} → ${r.status ?? "?"} ${r.contentType ?? "unknown type"}, ${r.body.length} bytes, ${r.ms} ms` : `curl GET ${url} → ${r.error ?? "failed"}, ${r.ms} ms` },
  ];
  if (!r.ok) return { kind: "refused", message: "That link could not be previewed.", trace };
  return { kind: "preview", ...extractPreview(r.body, parsed.host), host: parsed.host, trace };
};
