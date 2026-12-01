// A bucket's access rules, as S3 writes them: a bucket policy (JSON statements) and an ACL (grants to
// S3's predefined groups). Only what the public-bucket lesson needs is supported, and anything else in a
// config throws, so a mode file can't grant more than this evaluator understands. Ordinary, safe code:
// the lesson's flaw is in the mode files' rules (variants/public-bucket/).

export type Principal = "*";
export type Action = "s3:GetObject" | "s3:ListBucket";
export interface Statement {
  Sid: string;
  Effect: "Allow";
  Principal: Principal;
  Action: Action | Action[];
  Resource: string | string[];
}
export interface Grant {
  Grantee: "AllUsers" | "AuthenticatedUsers";
  Permission: "READ";
}
export interface BucketConfig {
  name: string;
  policy: { Version: "2012-10-17"; Statement: Statement[] };
  acl: Grant[];
}

/** Who sent a request: nobody (no signature), or any AWS account with a valid signature. */
export type Caller = { kind: "anonymous" } | { kind: "aws"; account: string };

const ACTIONS: readonly string[] = ["s3:GetObject", "s3:ListBucket"];
const GRANTEES: readonly string[] = ["AllUsers", "AuthenticatedUsers"];
// S3's bucket naming rules (3 to 63 lower-case letters, digits, dots and hyphens, starting and ending
// with a letter or digit).
const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

const list = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

function exactKeys(what: string, value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} must be an object`);
  const extra = Object.keys(value).filter((k) => !keys.includes(k));
  if (extra.length) throw new Error(`${what} has unsupported keys: ${extra.join(", ")}`);
  return value as Record<string, unknown>;
}

/** Checks that a config uses only what `allowed` understands; throws otherwise. Returns the config. */
export function checkBucket(config: BucketConfig): BucketConfig {
  const c = exactKeys("bucket", config, ["name", "policy", "acl"]);
  if (typeof c["name"] !== "string" || !BUCKET_NAME.test(c["name"])) throw new Error(`bad bucket name: ${String(c["name"])}`);
  const arn = `arn:aws:s3:::${config.name}`;
  const policy = exactKeys("policy", c["policy"], ["Version", "Statement"]);
  if (policy["Version"] !== "2012-10-17") throw new Error("policy Version must be 2012-10-17");
  if (!Array.isArray(policy["Statement"])) throw new Error("policy Statement must be a list");
  for (const raw of policy["Statement"] as unknown[]) {
    const s = exactKeys("statement", raw, ["Sid", "Effect", "Principal", "Action", "Resource"]);
    const sid = String(s["Sid"]);
    if (typeof s["Sid"] !== "string" || !/^[A-Za-z0-9]+$/.test(s["Sid"])) throw new Error(`statement Sid must be alphanumeric: ${sid}`);
    if (s["Effect"] !== "Allow") throw new Error(`${sid}: only Effect "Allow" is supported`);
    if (s["Principal"] !== "*") throw new Error(`${sid}: only Principal "*" is supported`);
    const actions = list(s["Action"] as unknown);
    if (actions.length === 0 || actions.some((a) => typeof a !== "string" || !ACTIONS.includes(a))) throw new Error(`${sid}: unsupported Action ${JSON.stringify(s["Action"])}`);
    const resources = list(s["Resource"] as unknown);
    if (resources.length === 0) throw new Error(`${sid}: no Resource`);
    for (const r of resources) {
      if (typeof r !== "string") throw new Error(`${sid}: a Resource must be a string`);
      const star = r.indexOf("*");
      if (star !== -1 && star !== r.length - 1) throw new Error(`${sid}: "*" is allowed only at the end of a Resource: ${r}`);
      if (r !== arn && !r.startsWith(`${arn}/`)) throw new Error(`${sid}: Resource ${r} is not this bucket (${arn}) or an object in it`);
    }
  }
  if (!Array.isArray(c["acl"])) throw new Error("acl must be a list");
  for (const raw of c["acl"] as unknown[]) {
    const g = exactKeys("grant", raw, ["Grantee", "Permission"]);
    if (typeof g["Grantee"] !== "string" || !GRANTEES.includes(g["Grantee"])) throw new Error(`unsupported Grantee ${String(g["Grantee"])}`);
    if (g["Permission"] !== "READ") throw new Error(`unsupported Permission ${String(g["Permission"])}`);
  }
  return config;
}

/** A Resource pattern against an ARN: exact, or a prefix when it ends in "*". */
const matches = (pattern: string, target: string): boolean => (pattern.endsWith("*") ? target.startsWith(pattern.slice(0, -1)) : pattern === target);

/**
 * May `who` do `action` on the bucket (ListBucket) or on its object `key` (GetObject)? A statement
 * allows when its action and a resource match (`arn:aws:s3:::<name>` for ListBucket,
 * `arn:aws:s3:::<name>/<key>` for GetObject); Principal "*" is every caller, signed or not. An ACL READ
 * grant allows ListBucket: AllUsers to anyone, AuthenticatedUsers to any signed AWS account.
 */
export function allowed(config: BucketConfig, who: Caller, action: Action, key?: string): boolean {
  checkBucket(config);
  if (action === "s3:GetObject" && (key === undefined || key === "")) throw new Error("GetObject needs a key");
  const arn = `arn:aws:s3:::${config.name}`;
  const target = action === "s3:ListBucket" ? arn : `${arn}/${key}`;
  for (const s of config.policy.Statement) {
    if (list(s.Action).includes(action) && list(s.Resource).some((r) => matches(r, target))) return true;
  }
  if (action === "s3:ListBucket") {
    for (const g of config.acl) {
      if (g.Grantee === "AllUsers" || (g.Grantee === "AuthenticatedUsers" && who.kind === "aws")) return true;
    }
  }
  return false;
}
