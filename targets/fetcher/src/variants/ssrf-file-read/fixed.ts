// Fixed: a logo comes only from the two sites customers legitimately import from (R6), over http or
// https. safeFetch (../../safe-fetch.ts) parses the link and refuses any other scheme (file:, FILE:,
// gopher: ...) before it resolves a name or opens anything, then checks every host, address and
// redirect hop. What comes back is an image only when its first bytes AND its content type name the same
// image type; anything else is one message, with nothing of the answer in it. The judging is the same
// as the cloud metadata lesson's, so it is imported, not copied.
import { safeFetch } from "../../safe-fetch.ts";
import type { FetchHandler } from "../../types.ts";
import { judge } from "../ssrf-cloud-metadata/fixed.ts";

const HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
const REFUSED = "We import logos from www.fjallgear.example and www.ledgerly.example.";

export const fixed: FetchHandler = async ({ url }) => {
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return { kind: "refused", message: REFUSED, trace: [{ kind: "note", detail: "fixed: the link is not a URL → refused" }] };
  }
  const result = await safeFetch(start, { hosts: HOSTS, maxBytes: 512 * 1024 });
  if (result.kind === "refused") return { kind: "refused", message: REFUSED, trace: result.trace };
  if (result.kind === "failed") return { kind: "refused", message: "That link could not be imported.", trace: result.trace };
  const answer = judge(result.response);
  if (answer.kind === "refused") return { ...answer, trace: [...result.trace, ...answer.trace] };
  return { ...answer, trace: result.trace };
};
