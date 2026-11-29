// Fixed: a link preview goes only to the two sites customers legitimately link to (R6), and so does every
// redirect on the way. safeFetch (../../safe-fetch.ts) follows redirects by hand, at most three: each
// Location is resolved against the current URL and goes through the same checks as the link itself (the
// parsed scheme, no userinfo, the exact host name and port, every DNS answer, a connection to the one
// address it pinned). A refusal happens before any request at the blocked address, and it has its own
// text when the first link was fine and a later hop was not (`hop` 2 and up).
import { extractPreview } from "../../preview.ts";
import { safeFetch } from "../../safe-fetch.ts";
import type { FetchHandler } from "../../types.ts";

const HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
const REFUSED = "We show previews for links to www.fjallgear.example and www.ledgerly.example.";
const REDIRECT_REFUSED = "That link redirects to an address we do not preview.";
const TOO_MANY = "That link redirects too many times.";
const BAD_LOCATION = "That link redirects somewhere we cannot preview.";

export const fixed: FetchHandler = async ({ url }) => {
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return { kind: "refused", message: REFUSED, trace: [{ kind: "note", detail: "fixed: the link is not a URL → refused" }] };
  }
  const result = await safeFetch(start, { hosts: HOSTS, maxBytes: 64 * 1024 });
  // Refusals that are not about an address have their own text: too many redirects, a Location that is no URL.
  if (result.kind === "refused" && result.cause) return { kind: "refused", message: result.cause === "too-many-redirects" ? TOO_MANY : BAD_LOCATION, trace: result.trace };
  if (result.kind === "refused") return { kind: "refused", message: result.hop > 1 ? REDIRECT_REFUSED : REFUSED, trace: result.trace };
  if (result.kind === "failed") return { kind: "refused", message: "That link could not be previewed.", trace: result.trace };
  const host = result.url.host;
  return { kind: "preview", ...extractPreview(result.response.body, host), host, trace: result.trace };
};
