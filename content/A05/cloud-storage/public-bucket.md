---
id: public-bucket
category: A05
vulnerability: Cloud storage
title: The shop's assets bucket lists itself, shipping labels included
target: shop
entry: products
modes: vulnerable, naive, fixed
order: 60
cwe: CWE-732
severity: 4
severity_reason: Anyone can list the bucket and read every shipping label: names, home addresses, phones
guide-1-why: The folder the product pictures come from, asked from the terminal; xmllint indents the answer. The bucket answers with its own listing, ListBucketResult, and among the products is labels/2021-11-30/: the warehouse's shipping labels.
guide-2-why: One key from the listing, opened in the browser as it is. Erik's shipping label, order 1042: his name, his home address in Uppsala and his phone number. Nothing was guessed; the bucket said what it holds.
guide-3-why: The naive fix took the listing away from everyone. The same request: AccessDenied. But the error names the bucket, nordvik-shop-assets-naive.
guide-4-why: The AWS CLI, signed with the attacker's own AWS account, made for free. The ACL grants READ to Authenticated Users, any AWS account at all: the listing again, the three labels in it.
guide-5-why: The bucket still lets anyone read every object, so the label opens through the CDN as before: Erik's name, address and phone.
guide-6-why: Fixed allows only the product pictures and no listing. The CDN's folder: AccessDenied.
guide-7-why: The attacker's own account gets the same: AccessDenied. Fixed grants nothing to Authenticated Users, so a signature from any AWS account changes nothing.
guide-8-why: The label, even with its exact name: AccessDenied. The product pictures on the shop's pages still load, from products/.
summary-vulnerability: The bucket's policy lets anyone list it, so a request for the folder returns every key, shipping labels included.
summary-exploit: `curl` on `assets/` prints the bucket's listing, with the labels folder, and each label holds a customer's address.
summary-fix: Public read is granted on `products/*` only, with no listing and no ACL grants.
guide-1-highlight: </ListBucketResult>
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Secure_Cloud_Architecture_Cheat_Sheet.html
source: services/src/variants/public-bucket
---

## What

The shop's product pictures come from a cloud **storage bucket** (an S3 bucket) behind Nordvik's CDN, at the
shop's `assets/`. The warehouse's label printer saves each day's **shipping labels** to the same bucket, in
`labels/<date>/`. Nobody linked the labels from anywhere, but a bucket can be asked what it holds: S3 answers a
request for the bucket itself with a **listing** of its keys, if its policy lets the caller list it.

This one lets anyone list it, so the CDN's root shows S3's own listing, and every label in it opens with a
click. Nothing is guessed, unlike forced browsing: the storage itself tells anyone who asks. This is a
**security misconfiguration** of cloud storage: a permission given to "everyone" that the bucket never needed.

Here the Victim pane is the attacker's own browser. In the terminal the attacker has the AWS CLI with a profile
for **their own AWS account**, which anyone can open for free. A bucket's "Authenticated Users" means exactly
that: any AWS account, not Nordvik's.

## Demo

**1. Vulnerable.** The shop's products page is open, with the pictures from `assets/`. Ask for the folder
itself, from the terminal (`xmllint` only indents the XML answer so it reads well):

```attacker-terminal
curl -s http://10.68.0.11:3000/v/public-bucket/vulnerable/assets/ | xmllint --format -
```

S3's listing, **ListBucketResult**, for `nordvik-shop-assets-vulnerable`: the three product pictures, and
`labels/2021-11-30/order-1042.svg`, `order-1043.svg` and `order-1044.svg` (the keys scroll past in the terminal; the stage marks the listing's closing tag). The trace strip shows
`cdn: GET /nordvik-shop-assets-vulnerable/ → 200 ListBucketResult (6 keys)`. Open the first label in the
browser:

```victim-link
assets/labels/2021-11-30/order-1042.svg
```

**Erik Lund, Kungsgatan 12, 753 21 Uppsala, 070-000 00 02**: a customer's name, home address and phone, on
a shipping label anyone can read. The other two labels are Anna's and Sofia's.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The bucket no longer lets everyone list it:

```attacker-terminal
curl -s http://10.68.0.11:3000/v/public-bucket/naive/assets/ | xmllint --format -
```

**AccessDenied**, and the error names what was refused: `<Resource>/nordvik-shop-assets-naive/</Resource>`.
Now the attacker knows the bucket's name. Ask for it with their own AWS account:

```attacker-terminal
aws s3 ls s3://nordvik-shop-assets-naive --recursive
```

The listing again, signed by an account that has nothing to do with Nordvik: the products and the three labels.
The bucket still lets anyone read each object, so the label opens as before:

```victim-link
assets/labels/2021-11-30/order-1042.svg
```

Erik's label, his address and phone.

**3. Fixed.** Switch to *Fixed* (press `3`). The folder:

```attacker-terminal
curl -s http://10.68.0.11:3000/v/public-bucket/fixed/assets/ | xmllint --format -
```

**AccessDenied**. The attacker's own account:

```attacker-terminal
aws s3 ls s3://nordvik-shop-assets-fixed --recursive
```

`An error occurred (AccessDenied) when calling the ListObjectsV2 operation: Access Denied`. And the label, with
its exact name:

```victim-link
assets/labels/2021-11-30/order-1042.svg
```

**AccessDenied**. The products page still shows its pictures: the public may read `products/` and nothing else.

## Why

`vulnerable.ts` is the bucket's policy. Its one statement lets anyone (`"Principal": "*"`, no signature
needed) list the bucket and read every object:

```ts
Action: ["s3:GetObject", "s3:ListBucket"],
Resource: [arn, `${arn}/*`],
```

- `s3:ListBucket` on the bucket's ARN is the listing. The shop needs none: its pages name each picture.
- `s3:GetObject` on `${arn}/*` is every object, so whatever else lands in the bucket is public too. The label
  printer was given the same bucket because it already existed.

The naive fix took `ListBucket` out of the policy, and left an ACL grant behind:

```ts
acl: [{ Grantee: "AuthenticatedUsers", Permission: "READ" }],
```

- `READ` on a bucket's ACL means "list it". `AuthenticatedUsers` sounds like "our staff", but it is S3's group
  of **every AWS account**: anyone with a free account and the bucket's name, which the error message gave out.
- The policy still allows `GetObject` on every key, so a listing from anywhere is all it takes.

## Fix

`fixed.ts` lets the public read the product pictures, and nothing else:

```ts
Sid: "PublicProductImages",
Action: "s3:GetObject",
Resource: `${arn}/products/*`,
acl: [],
```

- **Grant only what the pages need.** `GetObject` on `products/*`; no `ListBucket` for anyone outside, and no
  ACL grants at all (S3's "Bucket owner enforced" setting turns ACLs off).
- **Better still, let only the CDN in.** In production, serve the bucket through the CDN's own identity
  (CloudFront origin access control): the policy then names the CDN instead of `"*"`, nobody reaches the bucket
  directly, and "Block Public Access" can be turned on for the whole bucket.
- **One bucket per purpose.** Shipping labels are personal data: they belong in a private bucket that only the
  label printer writes and the warehouse reads, with signed, short-lived URLs if a page must show one.
- **Never "Authenticated Users".** It means any AWS account. Grant named accounts or roles.
- **Check what is public.** Review bucket policies and ACLs as code, and let the cloud's access analyzer list
  every bucket readable from outside.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A bucket that anyone may list tells anyone what it holds; nothing has to be guessed.
- Removing the public listing is not enough while an ACL grants READ to Authenticated Users: that is every AWS
  account.
- Allow `GetObject` on the prefix the site serves, no listing, no ACLs; keep personal data in its own private
  bucket.
- Weakness: [CWE-732: Incorrect Permission Assignment for Critical Resource](https://cwe.mitre.org/data/definitions/732.html).
- Further reading: the [OWASP Secure Cloud Architecture Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secure_Cloud_Architecture_Cheat_Sheet.html).
