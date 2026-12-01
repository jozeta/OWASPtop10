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
  const enc = opts.encodingType === "url" ? urlEncode : (s: string) => s;
  const contents: StoredObject[] = [];
  const common: string[] = [];
  for (const o of [...objects].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    if (!o.key.startsWith(prefix)) continue;
    const cut = delimiter ? o.key.indexOf(delimiter, prefix.length) : -1;
    if (cut === -1) contents.push(o);
    else {
      const p = o.key.slice(0, cut + delimiter.length);
      if (!common.includes(p)) common.push(p);
    }
  }
  const parts = [el("Name", bucket), el("Prefix", enc(prefix))];
  if (v2) parts.push(el("KeyCount", contents.length + common.length));
  else parts.push(el("Marker", ""));
  parts.push(el("MaxKeys", 1000));
  if (delimiter) parts.push(el("Delimiter", enc(delimiter)));
  if (opts.encodingType) parts.push(el("EncodingType", opts.encodingType));
  parts.push(el("IsTruncated", "false"));
  for (const o of contents) {
    parts.push(
      `<Contents>${el("Key", enc(o.key))}${el("LastModified", o.lastModified)}${el("ETag", o.etag)}${el("Size", o.body.length)}${el("StorageClass", "STANDARD")}</Contents>`,
    );
  }
  for (const p of common) parts.push(`<CommonPrefixes>${el("Prefix", enc(p))}</CommonPrefixes>`);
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
