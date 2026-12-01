// Nordvik's object storage (A05 public-bucket, R2): an S3-compatible stand-in on nordvik at
// 10.68.0.16:9000, path-style only, read-only for everyone. One bucket per mode,
// `nordvik-shop-assets-<mode>`, each holding the same objects (storage/seed.ts) under that mode's bucket
// policy and ACL (variants/public-bucket/<mode>.ts, the lesson's deciding code). The shop's CDN path reads
// it at STORAGE_URL; the attacker box reaches it as `storage:9000` with the AWS CLI. It accepts what the
// AWS CLI 2.38.1 sends: ListObjects v1 and v2, HEAD, and GET with Range and If-Match, signed (SigV4) or
// not. No write API, no body: it holds no state (R15, R20). Ordinary, safe code.
import type { Request, Response } from "express";
import { standIn } from "./standin.ts";
import { allowed, checkBucket } from "./storage/policy.ts";
import type { BucketConfig, Caller } from "./storage/policy.ts";
import { OBJECTS } from "./storage/seed.ts";
import { ACCOUNTS, verify } from "./storage/sigv4.ts";
import { error, listOptions, listV1, listV2 } from "./storage/xml.ts";
import type { StoredObject } from "./storage/xml.ts";
import { bucket as fixed } from "./variants/public-bucket/fixed.ts";
import { bucket as naive } from "./variants/public-bucket/naive.ts";
import { bucket as vulnerable } from "./variants/public-bucket/vulnerable.ts";

const BUCKETS = new Map<string, BucketConfig>();
for (const [mode, config] of Object.entries({ vulnerable, naive, fixed })) {
  checkBucket(config);
  if (config.name !== `nordvik-shop-assets-${mode}`) throw new Error(`the ${mode} bucket must be nordvik-shop-assets-${mode}`);
  BUCKETS.set(config.name, config);
}
const OBJECT_BY_KEY = new Map<string, StoredObject>(OBJECTS.map((o) => [o.key, o]));

/** The query parameters a listing understands; anything else (?acl, ?policy, …) is a subresource this stand-in doesn't serve. */
const LIST_PARAMS = new Set(["list-type", "prefix", "delimiter", "encoding-type", "max-keys", "fetch-owner", "start-after", "marker", "continuation-token"]);
// S3's key limit, in UTF-8 bytes.
const MAX_KEY_BYTES = 1024;

// 8 KiB, half of Node's default, so test/stack/a05-services.test.ts can tell the bound from the default.
const { app, start } = standIn("storage", async () => true, { maxHeaderSize: 8 * 1024 });
app.set("etag", false);

function xml(res: Response, status: number, code: string, message: string, resource: string): void {
  if (status === 405 || status === 400) res.setHeader("Connection", "close");
  res.status(status).type("application/xml").send(error(code, message, resource));
}

/** The query as sent, each name and value percent-decoded once (a literal "+" stays a "+", as SigV4 signs it). */
function parseQuery(raw: string): URLSearchParams | null {
  const query = new URLSearchParams();
  try {
    for (const pair of raw.split("&")) {
      if (pair === "") continue;
      const eq = pair.indexOf("=");
      query.append(decodeURIComponent(eq === -1 ? pair : pair.slice(0, eq)), eq === -1 ? "" : decodeURIComponent(pair.slice(eq + 1)));
    }
  } catch {
    return null;
  }
  return query;
}

/** One `bytes=` range of a body of `size` bytes: [start, end] inclusive, "unsatisfiable", or null to ignore it (as HTTP allows). */
function byteRange(header: string | undefined, size: number): [number, number] | "unsatisfiable" | null {
  if (header === undefined) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let first: number;
  let last: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "unsatisfiable";
    first = Math.max(0, size - suffix);
    last = size - 1;
  } else {
    first = Number(m[1]);
    last = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (m[2] !== "" && Number(m[2]) < first) return null;
  }
  if (first >= size) return "unsatisfiable";
  return [first, last];
}

const etagMatches = (header: string, etag: string): boolean => header.split(",").some((t) => t.trim() === "*" || t.trim() === etag);

function listBucket(req: Request, res: Response, config: BucketConfig, who: Caller, query: URLSearchParams): void {
  const resource = `/${config.name}/`;
  if (!allowed(config, who, "s3:ListBucket")) return xml(res, 403, "AccessDenied", "Access Denied", resource);
  if (req.method === "HEAD") {
    res.status(200).end();
    return;
  }
  for (const k of query.keys()) if (!LIST_PARAMS.has(k)) return xml(res, 403, "AccessDenied", "Access Denied", resource);
  const encoding = query.get("encoding-type");
  if (encoding !== null && encoding !== "url") return xml(res, 400, "InvalidArgument", "Invalid Encoding Method specified in Request", resource);
  const listType = query.get("list-type");
  if (listType !== null && listType !== "2") return xml(res, 400, "InvalidArgument", "Invalid List Type specified in Request", resource);
  const opts = listOptions(query);
  if ("error" in opts) return xml(res, 400, "InvalidArgument", opts.error, resource);
  if (encoding === "url") opts.encodingType = "url";
  const body = listType === "2" ? listV2(config.name, OBJECTS, opts) : listV1(config.name, OBJECTS, opts);
  res.status(200).type("application/xml").send(body);
}

function getObject(req: Request, res: Response, config: BucketConfig, who: Caller, key: string): void {
  const resource = `/${config.name}/${key}`;
  if (Buffer.byteLength(key) > MAX_KEY_BYTES) return xml(res, 400, "KeyTooLongError", "Your key is too long", resource);
  if (!allowed(config, who, "s3:GetObject", key)) return xml(res, 403, "AccessDenied", "Access Denied", resource);
  const object = OBJECT_BY_KEY.get(key);
  if (!object) {
    // As S3: a caller who may not list learns nothing about which keys exist.
    if (!allowed(config, who, "s3:ListBucket")) return xml(res, 403, "AccessDenied", "Access Denied", resource);
    return xml(res, 404, "NoSuchKey", "The specified key does not exist.", resource);
  }
  const ifMatch = req.headers["if-match"];
  if (ifMatch !== undefined && !etagMatches(ifMatch, object.etag)) {
    return xml(res, 412, "PreconditionFailed", "At least one of the pre-conditions you specified did not hold", resource);
  }
  const ifNoneMatch = req.headers["if-none-match"];
  res.setHeader("ETag", object.etag);
  res.setHeader("Last-Modified", new Date(object.lastModified).toUTCString());
  res.setHeader("Accept-Ranges", "bytes");
  if (ifNoneMatch !== undefined && etagMatches(ifNoneMatch, object.etag)) {
    res.status(304).end();
    return;
  }
  const size = object.body.length;
  const range = byteRange(req.headers["range"], size);
  if (range === "unsatisfiable") {
    res.setHeader("Content-Range", `bytes */${size}`);
    return xml(res, 416, "InvalidRange", "The requested range is not satisfiable", resource);
  }
  res.setHeader("Content-Type", object.contentType);
  if (range === null) {
    res.setHeader("Content-Length", String(size));
    res.status(200).end(req.method === "HEAD" ? undefined : object.body);
    return;
  }
  const [first, last] = range;
  res.setHeader("Content-Range", `bytes ${first}-${last}/${size}`);
  res.setHeader("Content-Length", String(last - first + 1));
  res.status(206).end(req.method === "HEAD" ? undefined : object.body.subarray(first, last + 1));
}

app.use((req, res) => {
  const raw = req.originalUrl;
  const q = raw.indexOf("?");
  const path = q === -1 ? raw : raw.slice(0, q);
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return xml(res, 405, "MethodNotAllowed", "The specified method is not allowed against this resource.", path);
  }
  // Reads only: a request body is refused, never read.
  const length = req.headers["content-length"];
  if (req.headers["transfer-encoding"] !== undefined || (length !== undefined && length !== "0")) {
    return xml(res, 400, "InvalidRequest", "A GET or HEAD request takes no body.", path);
  }
  const query = parseQuery(q === -1 ? "" : raw.slice(q + 1));
  // Path-style, origin-form only ("/<bucket>/<key>"); an absolute-form target is no S3 request.
  if (!path.startsWith("/") || query === null) return xml(res, 400, "InvalidURI", "Couldn't parse the specified URI.", "/");
  const slash = path.indexOf("/", 1);
  const rawBucket = slash === -1 ? path.slice(1) : path.slice(1, slash);
  const rawKey = slash === -1 ? "" : path.slice(slash + 1);
  let bucket: string;
  let key: string;
  try {
    bucket = decodeURIComponent(rawBucket);
    key = decodeURIComponent(rawKey);
  } catch {
    return xml(res, 400, "InvalidURI", "Couldn't parse the specified URI.", "/");
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers[k] = v;
  const who = verify({ method: req.method, path, query, headers }, ACCOUNTS);
  if (who === "invalid") {
    return xml(res, 403, "SignatureDoesNotMatch", "The request signature we calculated does not match the signature you provided. Check your key and signing method.", path);
  }
  // No bucket listing for the service root: the stand-in serves buckets only.
  if (bucket === "") return xml(res, 403, "AccessDenied", "Access Denied", "/");
  const config = BUCKETS.get(bucket);
  if (!config) return xml(res, 404, "NoSuchBucket", "The specified bucket does not exist", `/${bucket}/`);
  if (key === "") return listBucket(req, res, config, who, query);
  return getObject(req, res, config, who, key);
});

start();
