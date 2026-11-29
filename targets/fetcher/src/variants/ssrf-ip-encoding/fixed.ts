// Fixed: a link preview goes only to the two sites customers legitimately link to (R6). The link is parsed
// first (WHATWG URL turns 2130706433, 0x7f000001 and 0177.0.0.1 into the hostname 127.0.0.1), and the
// decision is made on that parsed host name: it must be on the list below. safeFetch (../../safe-fetch.ts)
// checks every hop: the parsed scheme, no userinfo, the exact host name and port, every DNS answer, and a
// connection to the one address it pinned. A refusal is the same text for every link, before any request.
import { extractPreview } from "../../preview.ts";
import { safeFetch } from "../../safe-fetch.ts";
import type { FetchHandler } from "../../types.ts";

const HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
const REFUSED = "We show previews for links to www.fjallgear.example and www.ledgerly.example.";

export const fixed: FetchHandler = async ({ url }) => {
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return { kind: "refused", message: REFUSED, trace: [{ kind: "note", detail: "fixed: the link is not a URL → refused" }] };
  }
  const result = await safeFetch(start, { hosts: HOSTS, maxBytes: 64 * 1024 });
  if (result.kind === "refused") return { kind: "refused", message: REFUSED, trace: result.trace };
  if (result.kind === "failed") return { kind: "refused", message: "That link could not be previewed.", trace: result.trace };
  const host = result.url.host;
  return { kind: "preview", ...extractPreview(result.response.body, host), host, trace: result.trace };
};
