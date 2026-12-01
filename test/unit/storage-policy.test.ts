import { test } from "node:test";
import assert from "node:assert/strict";
import { allowed, checkBucket } from "../../targets/services/src/storage/policy.ts";
import type { BucketConfig, Caller } from "../../targets/services/src/storage/policy.ts";
import { bucket as vulnerable } from "../../targets/services/src/variants/public-bucket/vulnerable.ts";
import { bucket as naive } from "../../targets/services/src/variants/public-bucket/naive.ts";
import { bucket as fixed } from "../../targets/services/src/variants/public-bucket/fixed.ts";

const anonymous: Caller = { kind: "anonymous" };
const aws: Caller = { kind: "aws", account: "210987654321" };
const LABEL = "labels/2021-11-30/order-1042.svg";
const PRODUCT = "products/wool-blanket.svg";

/** [anonymous list, aws list, anonymous get of the label, aws get of the label] */
const cases = (b: BucketConfig) => [
  allowed(b, anonymous, "s3:ListBucket"),
  allowed(b, aws, "s3:ListBucket"),
  allowed(b, anonymous, "s3:GetObject", LABEL),
  allowed(b, aws, "s3:GetObject", LABEL),
];

test("each mode's bucket is named for its mode", () => {
  assert.equal(vulnerable.name, "nordvik-shop-assets-vulnerable");
  assert.equal(naive.name, "nordvik-shop-assets-naive");
  assert.equal(fixed.name, "nordvik-shop-assets-fixed");
  for (const b of [vulnerable, naive, fixed]) assert.doesNotThrow(() => checkBucket(b), b.name);
});

test("vulnerable: anyone may list the bucket and read the label", () => {
  assert.deepEqual(cases(vulnerable), [true, true, true, true]);
  assert.equal(allowed(vulnerable, anonymous, "s3:GetObject", PRODUCT), true);
});

test("naive: anyone may read objects, but only an AWS account may list (the AuthenticatedUsers grant)", () => {
  assert.deepEqual(cases(naive), [false, true, true, true]);
  assert.equal(allowed(naive, anonymous, "s3:GetObject", PRODUCT), true);
});

test("fixed: only products/ is readable, and nobody may list", () => {
  assert.deepEqual(cases(fixed), [false, false, false, false]);
  assert.equal(allowed(fixed, anonymous, "s3:GetObject", PRODUCT), true);
  assert.equal(allowed(fixed, aws, "s3:GetObject", PRODUCT), true);
  assert.equal(allowed(fixed, anonymous, "s3:GetObject", "products"), false, "the prefix itself is no object under it");
  assert.equal(allowed(fixed, anonymous, "s3:GetObject", "productsX/a.svg"), false);
});

test("a GetObject statement never grants ListBucket, and a bucket ARN never grants GetObject", () => {
  const list = structuredClone(vulnerable);
  list.policy.Statement[0]!.Action = "s3:ListBucket";
  assert.equal(allowed(list, anonymous, "s3:GetObject", PRODUCT), false);
  assert.equal(allowed(list, anonymous, "s3:ListBucket"), true);
  const get = structuredClone(vulnerable);
  get.policy.Statement[0]!.Action = "s3:GetObject";
  assert.equal(allowed(get, anonymous, "s3:ListBucket"), false);
});

test("an AllUsers READ grant lets anyone list", () => {
  const b: BucketConfig = { ...fixed, acl: [{ Grantee: "AllUsers", Permission: "READ" }] };
  assert.equal(allowed(b, anonymous, "s3:ListBucket"), true);
  assert.equal(allowed(b, anonymous, "s3:GetObject", LABEL), false, "an ACL READ on the bucket reads no object");
});

test("GetObject needs a key", () => {
  assert.throws(() => allowed(vulnerable, anonymous, "s3:GetObject"), /key/);
});

const broken = (edit: (b: BucketConfig & Record<string, unknown>) => void): BucketConfig => {
  const b = structuredClone(vulnerable) as BucketConfig & Record<string, unknown>;
  edit(b);
  return b;
};

test("anything else in a config throws at start", () => {
  const bad: [string, BucketConfig][] = [
    ["* in the middle", broken((b) => (b.policy.Statement[0]!.Resource = `arn:aws:s3:::${b.name}/*/labels`))],
    ["two *", broken((b) => (b.policy.Statement[0]!.Resource = `arn:aws:s3:::${b.name}/**`))],
    ["another bucket", broken((b) => (b.policy.Statement[0]!.Resource = "arn:aws:s3:::someone-else/*"))],
    ["a bucket prefix", broken((b) => (b.policy.Statement[0]!.Resource = `arn:aws:s3:::${b.name}*`))],
    ["Deny", broken((b) => ((b.policy.Statement[0] as unknown as Record<string, unknown>)["Effect"] = "Deny"))],
    ["a named principal", broken((b) => ((b.policy.Statement[0] as unknown as Record<string, unknown>)["Principal"] = { AWS: "arn:aws:iam::1:root" }))],
    ["s3:*", broken((b) => ((b.policy.Statement[0] as unknown as Record<string, unknown>)["Action"] = "s3:*"))],
    ["s3:PutObject", broken((b) => ((b.policy.Statement[0] as unknown as Record<string, unknown>)["Action"] = ["s3:GetObject", "s3:PutObject"]))],
    ["no actions", broken((b) => (b.policy.Statement[0]!.Action = []))],
    ["an old version", broken((b) => ((b.policy as unknown as Record<string, unknown>)["Version"] = "2008-10-17"))],
    ["a Condition", broken((b) => ((b.policy.Statement[0] as unknown as Record<string, unknown>)["Condition"] = {}))],
    ["a WRITE grant", broken((b) => (b.acl = [{ Grantee: "AllUsers", Permission: "WRITE" as "READ" }]))],
    ["an unknown grantee", broken((b) => (b.acl = [{ Grantee: "LogDelivery" as "AllUsers", Permission: "READ" }]))],
    ["a bad bucket name", broken((b) => (b.name = "Nordvik_Assets"))],
    ["an unknown key", broken((b) => (b["cors"] = []))],
  ];
  for (const [why, b] of bad) {
    assert.throws(() => checkBucket(b), Error, why);
    assert.throws(() => allowed(b, anonymous, "s3:ListBucket"), Error, `${why} (allowed checks too)`);
  }
});
