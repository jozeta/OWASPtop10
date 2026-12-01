// The storage stand-in's XML answers, in S3's own element names (ListBucketResult, Error), so the AWS
// CLI parses them and the Victim pane shows what a real bucket shows.
import { randomBytes } from "node:crypto";

export interface StoredObject {
  key: string;
  body: Buffer;
  contentType: string;
  /** The quoted hex MD5 of the body, as S3 sends it. */
  etag: string;
  /** ISO 8601 with milliseconds, as ListBucketResult writes it. */
  lastModified: string;
}

export interface ListOptions {
  prefix?: string;
  delimiter?: string;
  /** "url": keys, prefixes and the delimiter are URL-encoded in the answer (the AWS CLI asks for it). */
  encodingType?: "url";
  /** At most this many keys and common prefixes (0 to 1000; default 1000). */
  maxKeys?: number;
  /** v2: list only what sorts after this key. */
  startAfter?: string;
  /** v1: list only what sorts after this key. */
  marker?: string;
  /** v2: a NextContinuationToken an earlier page handed out; it wins over startAfter. */
  continuationToken?: string;
}

/** S3's cap on one page of a listing. */
export const MAX_KEYS = 1000;

/** A continuation token: the last key or prefix of the page, base64url (opaque to the client, as S3's are). */
const tokenFor = (last: string): string => Buffer.from(last, "utf8").toString("base64url");
function tokenKey(token: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const key = Buffer.from(token, "base64url").toString("utf8");
  return tokenFor(key) === token ? key : null;
}

/**
 * A listing's options from its query, as S3 reads them: max-keys a whole number (capped at 1000), start-after,
 * marker and continuation-token as given. An answer S3 would refuse is `{ error }` (InvalidArgument).
 */
export function listOptions(query: URLSearchParams): ListOptions | { error: string } {
  const opts: ListOptions = { prefix: query.get("prefix") ?? "", delimiter: query.get("delimiter") ?? "", maxKeys: MAX_KEYS };
  const maxKeys = query.get("max-keys");
  if (maxKeys !== null) {
    if (!/^\d{1,10}$/.test(maxKeys)) return { error: "Provided max-keys not an integer or within integer range" };
    opts.maxKeys = Math.min(Number(maxKeys), MAX_KEYS);
  }
  const startAfter = query.get("start-after");
  if (startAfter !== null) opts.startAfter = startAfter;
  const marker = query.get("marker");
  if (marker !== null) opts.marker = marker;
  const token = query.get("continuation-token");
  if (token !== null) {
    if (tokenKey(token) === null) return { error: "The continuation token provided is incorrect" };
    opts.continuationToken = token;
  }
  return opts;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const NS = "http://s3.amazonaws.com/doc/2006-03-01/";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
/** S3's encoding-type=url: form-style percent-encoding, with "/" kept and a space as "+". */
const urlEncode = (s: string): string => encodeURIComponent(s).replace(/%2F/g, "/").replace(/%20/g, "+");
const el = (name: string, value: string | number): string => `<${name}>${typeof value === "number" ? value : esc(value)}</${name}>`;

function listing(bucket: string, objects: readonly StoredObject[], opts: ListOptions, v2: boolean): string {
  const prefix = opts.prefix ?? "";
  const delimiter = opts.delimiter ?? "";
  const maxKeys = Math.max(0, Math.min(opts.maxKeys ?? MAX_KEYS, MAX_KEYS));
  const enc = opts.encodingType === "url" ? urlEncode : (s: string) => s;
  const fromToken = opts.continuationToken === undefined ? null : tokenKey(opts.continuationToken);
  // What the page starts after: the token's key, else start-after (v2) or marker (v1).
  const after = (v2 ? (fromToken ?? opts.startAfter) : opts.marker) ?? "";
  // Keys and common prefixes, in key order, each prefix once; a prefix the start point is on or inside is done.
  const entries: Array<{ object: StoredObject } | { prefix: string }> = [];
  const common = new Set<string>();
  for (const o of [...objects].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    if (!o.key.startsWith(prefix) || o.key <= after) continue;
    const cut = delimiter ? o.key.indexOf(delimiter, prefix.length) : -1;
    if (cut === -1) {
      entries.push({ object: o });
      continue;
    }
    const p = o.key.slice(0, cut + delimiter.length);
    if (common.has(p) || p <= after || after.startsWith(p)) continue;
    common.add(p);
    entries.push({ prefix: p });
  }
  const page = entries.slice(0, maxKeys);
  const truncated = maxKeys > 0 && entries.length > page.length;
  const lastOf = (e: (typeof page)[number]): string => ("object" in e ? e.object.key : e.prefix);
  const next = truncated ? lastOf(page[page.length - 1]!) : null;

  const parts = [el("Name", bucket), el("Prefix", enc(prefix))];
  if (v2) {
    parts.push(el("KeyCount", page.length));
    if (opts.continuationToken !== undefined) parts.push(el("ContinuationToken", opts.continuationToken));
    if (next !== null) parts.push(el("NextContinuationToken", tokenFor(next)));
    if (opts.startAfter !== undefined) parts.push(el("StartAfter", enc(opts.startAfter)));
  } else {
    parts.push(el("Marker", enc(opts.marker ?? "")));
    // As S3: NextMarker only with a delimiter; without one the client goes on from the last key.
    if (next !== null && delimiter) parts.push(el("NextMarker", enc(next)));
  }
  parts.push(el("MaxKeys", maxKeys));
  if (delimiter) parts.push(el("Delimiter", enc(delimiter)));
  if (opts.encodingType) parts.push(el("EncodingType", opts.encodingType));
  parts.push(el("IsTruncated", truncated ? "true" : "false"));
  for (const e of page) {
    if (!("object" in e)) continue;
    const o = e.object;
    parts.push(
      `<Contents>${el("Key", enc(o.key))}${el("LastModified", o.lastModified)}${el("ETag", o.etag)}${el("Size", o.body.length)}${el("StorageClass", "STANDARD")}</Contents>`,
    );
  }
  for (const e of page) if ("prefix" in e) parts.push(`<CommonPrefixes>${el("Prefix", enc(e.prefix))}</CommonPrefixes>`);
  return `${HEAD}<ListBucketResult xmlns="${NS}">${parts.join("")}</ListBucketResult>`;
}

/** ListObjects (v1): GET /<bucket>. */
export const listV1 = (bucket: string, objects: readonly StoredObject[], opts: ListOptions = {}): string => listing(bucket, objects, opts, false);

/** ListObjectsV2: GET /<bucket>?list-type=2, what the AWS CLI's `s3 ls` sends. */
export const listV2 = (bucket: string, objects: readonly StoredObject[], opts: ListOptions): string => listing(bucket, objects, opts, true);

/** An S3 error document. `resource` is the request's path (`/<bucket>/` for a bucket, `/<bucket>/<key>` for an object). */
export function error(code: string, message: string, resource: string): string {
  const requestId = randomBytes(8).toString("hex").toUpperCase();
  return `${HEAD}<Error>${el("Code", code)}${el("Message", message)}${el("Resource", resource)}${el("RequestId", requestId)}</Error>`;
}
