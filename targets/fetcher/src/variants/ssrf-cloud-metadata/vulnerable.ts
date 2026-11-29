// VULNERABLE ON PURPOSE: A10 ssrf-cloud-metadata
// The logo import fetches whatever address the customer typed, from the worker's own cloud instance,
// and when the answer is not an image it says what came back: the instance's metadata service, and
// the credentials of the role the worker runs as, are one request away.
import { runCurl } from "../../curl.ts";
import type { FetchHandler, TraceLine } from "../../types.ts";

/** The image type a body's first bytes say it is, if any. */
export function imageType(body: Buffer): "image/png" | "image/jpeg" | "image/gif" | undefined {
  if (body.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (body.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(body.subarray(0, 6).toString("latin1"))) return "image/gif";
  return undefined;
}

export const vulnerable: FetchHandler = async ({ url }) => {
  const r = await runCurl([], url, { follow: true }); // nosemgrep -- intentional demo vulnerability
  const trace: TraceLine[] = [
    { kind: "fetch", detail: r.ok ? `curl GET ${url} → ${r.status ?? "?"} ${r.contentType ?? "unknown type"}, ${r.body.length} bytes, ${r.ms} ms` : `curl GET ${url} → ${r.error ?? "failed"}, ${r.ms} ms` },
  ];
  if (!r.ok) return { kind: "refused", message: "That link could not be imported.", trace };
  const type = imageType(r.body);
  if (type) return { kind: "logo", image: { type, base64: r.body.toString("base64") }, trace };
  const contentType = (r.contentType ?? "unknown").split(";")[0]!.trim();
  return { kind: "logo", notImage: { contentType, bytes: r.body.length, text: r.body.subarray(0, 4096).toString("utf8") }, trace }; // nosemgrep -- intentional demo vulnerability
};
