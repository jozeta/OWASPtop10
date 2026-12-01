import { test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { compose, inAttacker, storageBucket, storageRequest } from "./helpers.ts";

// The storage stand-in (A05 public-bucket, R2, R3, R20): an S3-compatible bucket service on nordvik at
// 10.68.0.16:9000, one bucket per mode. The attacker reaches it with the AWS CLI as `storage:9000` (its
// profile's endpoint_url); the shop reaches it at its literal address (STORAGE_URL). It holds no state.

const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const LABEL = "labels/2021-11-30/order-1042.svg";
const PRODUCT = "products/wool-blanket.svg";

/** Runs one AWS CLI command in the attacker box; prints its exit code after a marker line. */
async function aws(command: string): Promise<{ exit: number; out: string }> {
  const r = await inAttacker([`${command} 2>&1; echo "EXIT=$?"`], 30_000);
  const m = /EXIT=(\d+)\s*$/.exec(r.stdout);
  assert.ok(m, `no exit code from: ${command}\n${r.stdout}${r.stderr}`);
  return { exit: Number(m[1]), out: r.stdout.slice(0, m.index) };
}

test("the shop reaches storage at 10.68.0.16:9000 and an anonymous list of the vulnerable bucket is a ListBucketResult with labels/2021-11-30/order-1042.svg", async () => {
  const r = await compose(
    "exec", "-T", "shop", "node", "-e",
    "fetch(process.env.STORAGE_URL+'/nordvik-shop-assets-vulnerable',{signal:AbortSignal.timeout(3000)}).then(async r=>{console.log('STATUS '+r.status+' '+r.headers.get('content-type'));console.log(await r.text())},e=>{console.log('FAILED '+(e.cause?.code??e.name));process.exit(1)})",
  );
  assert.match(r.stdout, /^STATUS 200 application\/xml/m, r.stdout + r.stderr);
  assert.match(r.stdout, /<ListBucketResult xmlns="http:\/\/s3\.amazonaws\.com\/doc\/2006-03-01\/">/);
  assert.match(r.stdout, /<Name>nordvik-shop-assets-vulnerable<\/Name>/);
  assert.match(r.stdout, /<Key>labels\/2021-11-30\/order-1042\.svg<\/Key>/);
  const env = await compose("exec", "-T", "shop", "printenv", "STORAGE_URL");
  assert.equal(env.stdout.trim(), "http://10.68.0.16:9000");
});

test("aws s3 ls from the attacker: --no-sign-request lists vulnerable, is AccessDenied on naive and fixed; the attacker's own profile lists naive; fixed stays AccessDenied", async () => {
  const anon = (mode: Mode, flags = "") => aws(`aws s3 ls --no-sign-request ${flags} s3://${storageBucket(mode)}`);
  const top = await anon("vulnerable");
  assert.equal(top.exit, 0, top.out);
  assert.match(top.out, /PRE labels\//);
  assert.match(top.out, /PRE products\//);
  const all = await anon("vulnerable", "--recursive");
  assert.equal(all.exit, 0, all.out);
  for (const n of [1042, 1043, 1044]) assert.match(all.out, new RegExp(`labels/2021-11-30/order-${n}\\.svg`));
  for (const mode of ["naive", "fixed"] as const) {
    const r = await anon(mode);
    assert.notEqual(r.exit, 0, `${mode}: ${r.out}`);
    assert.match(r.out, /An error occurred \(AccessDenied\) when calling the ListObjectsV2 operation: Access Denied/, `${mode}: ${r.out}`);
  }
  const signedNaive = await aws(`aws s3 ls --recursive s3://${storageBucket("naive")}`);
  assert.equal(signedNaive.exit, 0, signedNaive.out);
  assert.match(signedNaive.out, /labels\/2021-11-30\/order-1042\.svg/);
  const signedFixed = await aws(`aws s3 ls s3://${storageBucket("fixed")}`);
  assert.notEqual(signedFixed.exit, 0, signedFixed.out);
  assert.match(signedFixed.out, /\(AccessDenied\) when calling the ListObjectsV2 operation/);
});

test("aws s3 cp of a label: allowed on vulnerable and naive, AccessDenied on fixed; aws s3 cp of a product image is allowed in every mode", async () => {
  for (const mode of ["vulnerable", "naive"] as const) {
    for (const flags of ["--no-sign-request", ""]) {
      const r = await aws(`aws s3 cp ${flags} s3://${storageBucket(mode)}/${LABEL} -`);
      assert.equal(r.exit, 0, `${mode} ${flags}: ${r.out}`);
      assert.match(r.out, /Erik Lund/, `${mode} ${flags}`);
      assert.match(r.out, /Kungsgatan 12/);
    }
  }
  for (const flags of ["--no-sign-request", ""]) {
    const r = await aws(`aws s3 cp ${flags} s3://${storageBucket("fixed")}/${LABEL} -`);
    assert.notEqual(r.exit, 0, `fixed ${flags}: ${r.out}`);
    // cp starts with a HEAD, whose 403 has no body: the CLI prints the status.
    assert.match(r.out, /\(403\) when calling the HeadObject operation: Forbidden|\(AccessDenied\)/, `fixed ${flags}: ${r.out}`);
    assert.doesNotMatch(r.out, /Erik Lund/);
  }
  for (const mode of MODES) {
    for (const flags of ["--no-sign-request", ""]) {
      const r = await aws(`aws s3 cp ${flags} s3://${storageBucket(mode)}/${PRODUCT} -`);
      assert.equal(r.exit, 0, `${mode} ${flags}: ${r.out}`);
      assert.match(r.out, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/m, `${mode} ${flags}`);
    }
  }
});

test("an object answers with its type, ETag, Last-Modified and length; a ranged GET with If-Match is a 206, a stale If-Match a 412", async () => {
  const head = await storageRequest(`/${storageBucket("fixed")}/${PRODUCT}`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.contentType, "image/svg+xml");
  const etag = /^etag: ("[0-9a-f]{32}")\r?$/im.exec(head.text)?.[1];
  assert.ok(etag, head.text);
  assert.match(head.text, /^last-modified: Tue, 30 Nov 2021 07:12:00 GMT\r?$/im);
  const length = Number(/^content-length: (\d+)\r?$/im.exec(head.text)?.[1]);
  assert.ok(length > 100, head.text);
  const get = await storageRequest(`/${storageBucket("fixed")}/${PRODUCT}`);
  assert.equal(get.status, 200);
  assert.equal(Buffer.byteLength(get.text), length);
  const ranged = await storageRequest(`/${storageBucket("fixed")}/${PRODUCT}`, { headers: { Range: "bytes=0-9", "If-Match": etag } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.text, get.text.slice(0, 10));
  const stale = await storageRequest(`/${storageBucket("fixed")}/${PRODUCT}`, { headers: { "If-Match": '"00000000000000000000000000000000"' } });
  assert.equal(stale.status, 412);
  assert.match(stale.text, /<Code>PreconditionFailed<\/Code>/);
});

test("S3's answers to the wrong bucket, key or signature: NoSuchBucket, NoSuchKey only where the caller may list, SignatureDoesNotMatch", async () => {
  const none = await storageRequest("/nordvik-shop-assets-staging");
  assert.equal(none.status, 404);
  assert.match(none.text, /<Code>NoSuchBucket<\/Code>/);
  const missing = `/missing-${Date.now()}.svg`;
  const vuln = await storageRequest(`/${storageBucket("vulnerable")}${missing}`);
  assert.equal(vuln.status, 404);
  assert.match(vuln.text, /<Code>NoSuchKey<\/Code>/);
  const fixed = await storageRequest(`/${storageBucket("fixed")}${missing}`);
  assert.equal(fixed.status, 403, "fixed may not list, so a missing key is AccessDenied, as S3 does");
  assert.match(fixed.text, /<Code>AccessDenied<\/Code>/);
  const naiveList = await storageRequest(`/${storageBucket("naive")}`);
  assert.equal(naiveList.status, 403);
  assert.match(naiveList.text, /<Resource>\/nordvik-shop-assets-naive\/<\/Resource>/, "the refusal names the bucket");
  // A wrong secret: the attacker's key with another secret.
  const bad = await inAttacker([`curl -s -m 5 --aws-sigv4 aws:amz:eu-north-1:s3 --user "$(aws configure get aws_access_key_id):wrong-secret" 'http://storage:9000/${storageBucket("naive")}'`], 15_000);
  assert.match(bad.stdout, /<Code>SignatureDoesNotMatch<\/Code>/, bad.stdout);
});

test("a listing honours max-keys, start-after, marker and continuation-token: the AWS CLI pages through all six keys two at a time", async () => {
  const bucket = storageBucket("vulnerable");
  // --page-size 2: the CLI asks for max-keys=2 and follows NextContinuationToken until IsTruncated is false.
  const paged = await aws(`aws s3api list-objects-v2 --no-sign-request --bucket ${bucket} --page-size 2 --query 'Contents[].Key' --output text`);
  assert.equal(paged.exit, 0, paged.out);
  assert.equal(paged.out.trim().split(/\s+/).length, 6, paged.out);
  const first = await storageRequest(`/${bucket}?list-type=2&max-keys=2`);
  assert.equal(first.status, 200, first.text);
  assert.match(first.text, /<KeyCount>2<\/KeyCount>/);
  assert.match(first.text, /<IsTruncated>true<\/IsTruncated>/);
  assert.match(first.text, /<NextContinuationToken>[A-Za-z0-9_-]+<\/NextContinuationToken>/);
  const after = await storageRequest(`/${bucket}?list-type=2&start-after=products/birch-cutting-board.svg`);
  assert.equal([...after.text.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]).join(" "), "products/lingonberry-jam.svg products/wool-blanket.svg");
  const v1 = await storageRequest(`/${bucket}?marker=labels/2021-11-30/order-1044.svg&max-keys=1`);
  assert.match(v1.text, /<Contents><Key>products\/birch-cutting-board\.svg<\/Key>/);
  assert.match(v1.text, /<IsTruncated>true<\/IsTruncated>/);
  for (const q of ["max-keys=abc", "max-keys=-1", "list-type=2&continuation-token=not.a.token"]) {
    const r = await storageRequest(`/${bucket}?${q}`);
    assert.equal(r.status, 400, q);
    assert.match(r.text, /<Code>InvalidArgument<\/Code>/, q);
  }
});

test("PUT, DELETE and POST are 405 in every mode, signed or not", async () => {
  for (const mode of MODES) {
    for (const path of [`/${storageBucket(mode)}`, `/${storageBucket(mode)}/${PRODUCT}`, `/${storageBucket(mode)}/uploads/new.svg`]) {
      for (const method of ["PUT", "DELETE", "POST"]) {
        for (const signed of [false, true]) {
          const r = await storageRequest(path, { method, signed });
          assert.equal(r.status, 405, `${method} ${path} signed=${signed}: ${r.text}`);
          assert.match(r.text, /<Code>MethodNotAllowed<\/Code>/);
        }
      }
    }
  }
  // The CLI's own write fails too, and the object is unchanged afterwards.
  const put = await aws(`printf '<svg/>' > /tmp/x.svg && aws s3 cp /tmp/x.svg s3://${storageBucket("vulnerable")}/${PRODUCT}`);
  assert.notEqual(put.exit, 0, put.out);
  const after = await aws(`aws s3 cp --no-sign-request s3://${storageBucket("vulnerable")}/${PRODUCT} -`);
  assert.match(after.out, /^<svg xmlns=/m);
});

test("/healthz answers only on loopback", async () => {
  const inside = await compose("exec", "-T", "storage", "node", "-e", "fetch('http://127.0.0.1:9000/healthz').then(async r=>console.log(r.status+' '+await r.text()),()=>process.exit(1))");
  assert.equal(inside.stdout.trim(), "200 ok");
  const fromAttacker = await storageRequest("/healthz");
  assert.notEqual(fromAttacker.text.trim(), "ok", "the network address does not answer /healthz");
  assert.notEqual(fromAttacker.status, 200);
  const fromShop = await compose("exec", "-T", "shop", "node", "-e", "fetch('http://10.68.0.16:9000/healthz').then(async r=>console.log(r.status+' '+await r.text()),()=>process.exit(1))");
  assert.doesNotMatch(fromShop.stdout, /^200 ok$/m);
});

test("a request head over 8 KiB is refused before any route runs", async () => {
  const small = await storageRequest(`/${storageBucket("fixed")}/${PRODUCT}`, { headers: { "X-Pad": "a".repeat(6 * 1024) } });
  assert.equal(small.status, 200);
  // 10 KiB is under Node's own 16 KiB default, so only the stand-in's 8 KiB bound refuses it.
  const big = await storageRequest(`/${storageBucket("fixed")}/${PRODUCT}`, { headers: { "X-Pad": "a".repeat(10 * 1024) } });
  assert.equal(big.status, 431);
});
