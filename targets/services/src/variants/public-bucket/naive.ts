// VULNERABLE ON PURPOSE: A05 public-bucket
// The policy no longer lists the bucket to anyone, but it still lets anyone read every object, and the
// ACL's READ grant to "AuthenticatedUsers" means any AWS account at all, not Nordvik's: the attacker
// signs with their own account's keys and lists the bucket again.
import type { BucketConfig } from "../../storage/policy.ts";

const name = "nordvik-shop-assets-naive";
const arn = `arn:aws:s3:::${name}`;

export const bucket: BucketConfig = {
  name,
  policy: {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicReadObjects",
        Effect: "Allow",
        Principal: "*",
        Action: "s3:GetObject",
        Resource: `${arn}/*`, // nosemgrep -- intentional demo vulnerability
      },
    ],
  },
  acl: [{ Grantee: "AuthenticatedUsers", Permission: "READ" }], // nosemgrep -- intentional demo vulnerability
};
