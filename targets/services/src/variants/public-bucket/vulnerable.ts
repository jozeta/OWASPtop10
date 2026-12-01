// VULNERABLE ON PURPOSE: A05 public-bucket
// The bucket policy lets anyone ("Principal": "*", no signature needed) list the bucket and read every
// object in it, so the shipping labels next to the product images are one listing away.
import type { BucketConfig } from "../../storage/policy.ts";

const name = "nordvik-shop-assets-vulnerable";
const arn = `arn:aws:s3:::${name}`;

export const bucket: BucketConfig = {
  name,
  policy: {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicRead",
        Effect: "Allow",
        Principal: "*",
        Action: ["s3:GetObject", "s3:ListBucket"], // nosemgrep -- intentional demo vulnerability
        Resource: [arn, `${arn}/*`], // nosemgrep -- intentional demo vulnerability
      },
    ],
  },
  acl: [],
};
