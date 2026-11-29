// Fixed: a logo comes only from the two sites customers legitimately import from (R6). The policy is
// the list and the cap below; safeFetch (../../safe-fetch.ts) checks every hop against it (parsed
// scheme, no userinfo, exact host and default port, every DNS answer, a connection to the one address
// it pinned). What comes back is an image only when its first bytes AND its content type name the same
// image type; anything else is one message, with nothing of the answer in it.
import { safeFetch } from "../../safe-fetch.ts";
import type { FetchHandler, FetchResult } from "../../types.ts";

const HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
const REFUSED = "We import logos from www.fjallgear.example and www.ledgerly.example.";
const NOT_AN_IMAGE = "That link did not give us a PNG, JPEG or GIF image.";

/** The type the first bytes say: PNG, JPEG or GIF. */
function typeOfBytes(b: Buffer): "image/png" | "image/jpeg" | "image/gif" | undefined {
  if (b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (b.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(b.subarray(0, 6).toString("latin1"))) return "image/gif";
  return undefined;
}

/** An image only when the status, the first bytes and the content type agree: PNG bytes labelled text/html are refused, and so is HTML labelled image/png. */
export function judge({ status, headers, body }: { status: number; headers: Record<string, string>; body: Buffer }): FetchResult {
  const declared = (headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  const type = typeOfBytes(body);
  if (status !== 200 || type === undefined || type !== declared) {
    const detail = `fixed: HTTP ${status}, the bytes say ${type ?? "not an image"}, the content type says ${declared || "nothing"} → refused`;
    return { kind: "refused", message: NOT_AN_IMAGE, trace: [{ kind: "note", detail }] };
  }
  return { kind: "logo", image: { type, base64: body.toString("base64") }, trace: [] };
}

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
