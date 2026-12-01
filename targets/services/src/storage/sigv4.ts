// AWS Signature Version 4 (AWS4-HMAC-SHA256, Authorization header) for the storage stand-in's reads.
// Read-only: the payload hash must be UNSIGNED-PAYLOAD or the empty body's hash, since nothing here
// accepts a body. Checked against the AWS CLI 2.38.1's real requests (test/fixtures/storage-sigv4.json):
// botocore's `s3 ls` and the CRT client's HEAD and ranged GET with their extra signed headers.
// Ordinary, safe code: who may read what is the bucket's policy (policy.ts, the mode files).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Caller } from "./policy.ts";

export interface Account {
  account: string;
  secret: string;
}

/**
 * The stand-in's copy of "any AWS account": one entry, the attacker's own account (the keys in the
 * attacker box's /opt/aws/credentials). Real S3 accepts a signature from any account in the world; the
 * lab knows only this one.
 */
export const ACCOUNTS: ReadonlyMap<string, Account> = new Map([
  [
    "DEMO-ATTACKER-ACCESS-KEY-NOT-REAL", // secret-scan:allow
    {
      account: "210987654321",
      secret: "DEMO-ATTACKER-SECRET-KEY-NOT-REAL", // secret-scan:allow
    },
  ],
]);

export interface SignedRequest {
  method: string;
  /** The path as sent (percent-encoded), without the query. */
  path: string;
  query: URLSearchParams;
  /** Lower-case names. */
  headers: Record<string, string>;
}

const EMPTY_SHA256 = createHash("sha256").update("").digest("hex");
const PAYLOADS = new Set(["UNSIGNED-PAYLOAD", EMPTY_SHA256]);
const MAX_SKEW_MS = 15 * 60_000;

const AUTH = /^AWS4-HMAC-SHA256 Credential=([^/,\s]+)\/(\d{8})\/([a-z0-9-]+)\/s3\/aws4_request,\s*SignedHeaders=([a-z0-9-]+(?:;[a-z0-9-]+)*),\s*Signature=([0-9a-f]{64})$/;
const AMZ_DATE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

/** SigV4's URI encoding: everything but A-Z a-z 0-9 - . _ ~ is %XX (upper case). */
const uriEncode = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** S3's canonical URI: each segment decoded once and encoded again (S3 does not normalise `.` or `//`). */
function canonicalUri(path: string): string | null {
  try {
    return path.split("/").map((seg) => uriEncode(decodeURIComponent(seg))).join("/");
  } catch {
    return null;
  }
}

function canonicalQuery(query: URLSearchParams): string {
  const pairs = [...query.entries()].map(([k, v]) => [uriEncode(k), uriEncode(v)] as const);
  pairs.sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

const hmac = (key: Buffer | string, data: string): Buffer => createHmac("sha256", key).update(data, "utf8").digest();

/**
 * Who signed the request: anonymous when there is no Authorization header, the account when a known key
 * signed it correctly (within 15 minutes of `now`), and "invalid" for anything else (S3's 403
 * SignatureDoesNotMatch).
 */
export function verify(req: SignedRequest, accounts: ReadonlyMap<string, Account>, now: number = Date.now()): Caller | "invalid" {
  const authorization = req.headers["authorization"];
  if (authorization === undefined) return { kind: "anonymous" };
  const m = AUTH.exec(authorization);
  if (!m) return "invalid";
  const [, keyId, scopeDate, region, signedList, signature] = m as unknown as [string, string, string, string, string, string];
  const account = accounts.get(keyId);
  if (!account) return "invalid";

  const amzDate = req.headers["x-amz-date"] ?? "";
  const d = AMZ_DATE.exec(amzDate);
  if (!d) return "invalid";
  const signedAt = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(d[4]), Number(d[5]), Number(d[6]));
  // Strict: the date must write back the same (no month 13 or minute 74 that Date.UTC would carry over).
  if (!Number.isFinite(signedAt) || new Date(signedAt).toISOString().replace(/[-:]|\.\d{3}/g, "") !== amzDate) return "invalid";
  if (Math.abs(now - signedAt) > MAX_SKEW_MS) return "invalid";
  if (amzDate.slice(0, 8) !== scopeDate) return "invalid";

  const payload = req.headers["x-amz-content-sha256"];
  if (payload === undefined || !PAYLOADS.has(payload)) return "invalid";

  const signed = signedList.split(";");
  // Sorted, unique, and host and x-amz-date always signed, as SigV4 requires.
  if (signed.some((h, i) => i > 0 && signed[i - 1]! >= h)) return "invalid";
  if (!signed.includes("host") || !signed.includes("x-amz-date") || !signed.includes("x-amz-content-sha256")) return "invalid";
  const lines: string[] = [];
  for (const h of signed) {
    const value = req.headers[h];
    if (value === undefined) return "invalid";
    lines.push(`${h}:${value.trim().replace(/\s+/g, " ")}\n`);
  }
  const uri = canonicalUri(req.path);
  if (uri === null) return "invalid";

  const canonical = [req.method, uri, canonicalQuery(req.query), lines.join(""), signedList, payload].join("\n");
  const scope = `${scopeDate}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, createHash("sha256").update(canonical, "utf8").digest("hex")].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${account.secret}`, scopeDate), region), "s3"), "aws4_request");
  const expected = Buffer.from(hmac(key, toSign).toString("hex"), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return "invalid";
  return { kind: "aws", account: account.account };
}
