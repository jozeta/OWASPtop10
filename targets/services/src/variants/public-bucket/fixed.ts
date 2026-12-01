// Fixed: the public may read only what the shop's pages show, the product images under products/. Nobody
// may list the bucket, and no ACL grants anything (S3's "Bucket owner enforced" turns ACLs off).
import type { BucketConfig } from "../../storage/policy.ts";

const name = "nordvik-shop-assets-fixed";
const arn = `arn:aws:s3:::${name}`;

export const bucket: BucketConfig = {
  name,
  policy: {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicProductImages",
        Effect: "Allow",
        Principal: "*",
        Action: "s3:GetObject",
        Resource: `${arn}/products/*`,
      },
    ],
  },
  acl: [],
};
