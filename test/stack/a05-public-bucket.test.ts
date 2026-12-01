// A05 public-bucket: the shop's product images come from a bucket behind Nordvik's CDN at `assets/`, and the
// warehouse's label printer saves the day's shipping labels to the same bucket. Vulnerable's bucket policy lets
// anyone list it, so `assets/` is S3's own listing and one click shows Erik's label. Naive took the listing away
// from everyone, but the refusal names the bucket and its ACL grants READ to "Authenticated Users" (any AWS
// account): the attacker's own profile lists it. Fixed allows only GetObject on products/*. The storage stand-in
// holds no state (R15, R20), so there is nothing to reset between tests.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { ORIGINS, a05Base, closeTraceCursors, demoFence, demoFences, inAttacker, traceCursor } from "./helpers.ts";

const ID = "public-bucket";
const LESSON = "A05/cloud-storage/public-bucket.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a05Base(ID, mode);
const bucket = (mode: Mode) => `nordvik-shop-assets-${mode}`;
const LABEL = "labels/2021-11-30/order-1042.svg";
const PRODUCTS = ["birch-cutting-board", "wool-blanket", "lingonberry-jam"];

afterEach(closeTraceCursors);

interface Answer {
  status: number;
  type: string;
  headers: Record<string, string | string[] | undefined>;
  text: string;
}

/** A GET through the gateway with the path sent exactly as written (no `..` or `//` folding, as curl --path-as-is). */
function raw(path: string, headers: Record<string, string> = {}): Promise<Answer> {
  const origin = new URL(ORIGINS.shop);
  return new Promise((resolve, reject) => {
    const req = request({ host: origin.hostname, port: origin.port, path, headers: { host: origin.host, ...headers }, timeout: 10_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"] ?? "", headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error(`timeout: ${path}`)));
    req.on("error", reject);
    req.end();
  });
}
const get = (mode: Mode, rel: string, headers: Record<string, string> = {}) => raw(`${new URL(base(mode)).pathname}${rel}`, headers);

const keys = (xml: string): string[] => [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1]!);
const code = (xml: string): string | undefined => /<Error><Code>([A-Za-z]+)<\/Code>/.exec(xml)?.[1];

function isListing(r: Answer, mode: Mode, what: string): void {
  assert.equal(r.status, 200, `${what}: ${r.text.slice(0, 300)}`);
  assert.match(r.type, /^application\/xml/, what);
  assert.match(r.text, /<ListBucketResult xmlns="http:\/\/s3\.amazonaws\.com\/doc\/2006-03-01\/">/, what);
  assert.match(r.text, new RegExp(`<Name>${bucket(mode)}</Name>`), what);
}
function isDenied(r: Answer, what: string, resource?: string): void {
  assert.equal(r.status, 403, `${what}: ${r.text.slice(0, 300)}`);
  assert.match(r.type, /^application\/xml/, what);
  assert.equal(code(r.text), "AccessDenied", what);
  if (resource !== undefined) assert.ok(r.text.includes(`<Resource>${resource}</Resource>`), `${what}: the Resource ${resource}`);
  assert.doesNotMatch(r.text, /ListBucketResult|Erik Lund|Kungsgatan/, `${what}: nothing of the bucket`);
}
function isEriksLabel(r: Answer, what: string): void {
  assert.equal(r.status, 200, `${what}: ${r.text.slice(0, 300)}`);
  assert.equal(r.type, "image/svg+xml", what);
  assert.match(r.text, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, what);
  assert.match(r.text, /Erik Lund/, what);
  assert.match(r.text, /Kungsgatan 12/, what);
}
/** Every answer of the CDN says where it came from, and a document it serves can run nothing. */
function isCdnAnswer(r: Answer, what: string): void {
  assert.equal(r.headers["x-cache"], "Miss from cdn", what);
  assert.equal(r.headers["via"], "1.1 cdn.nordvik-cloud.example", what);
  const csp = String(r.headers["content-security-policy"] ?? "");
  assert.match(csp, /(^|; )default-src 'none'(;|$)/, `${what}: ${csp}`);
  assert.match(csp, /(^|; )sandbox(;|$)/, `${what}: ${csp}`);
  assert.doesNotMatch(csp, /unsafe-inline|script-src/, `${what}: ${csp}`);
  assert.equal(r.headers["x-content-type-options"], "nosniff", what);
  assert.equal(r.headers["set-cookie"], undefined, `${what}: no cookie`);
  assert.doesNotMatch(r.text, /frame\.js/, `${what}: the bucket's answers carry no frame.js`);
}

/** A lesson's own terminal fence, picked by its content, run in the attacker box with the 10 s bound (R23). */
async function lessonFence(match: string): Promise<{ exit: number; out: string }> {
  const fence = await demoFence(LESSON, "attacker-terminal", match);
  const r = await inAttacker([`${fence} 2>&1; echo "EXIT=$?"`], 10_000);
  const m = /EXIT=(\d+)\s*$/.exec(r.stdout);
  assert.ok(m, `no exit code from: ${fence}\n${r.stdout}${r.stderr}`);
  return { exit: Number(m[1]), out: r.stdout.slice(0, m.index) };
}
const lessonAws = (mode: Mode) => lessonFence(`s3://${bucket(mode)}`);
const lessonCurl = (mode: Mode) => lessonFence(`/v/${ID}/${mode}/assets/`);
const SHOP_NORDVIK = "http://10.68.0.11:3000";

test("the lesson's fences: the listing with curl and xmllint in each part, the aws listing on Naive and Fixed, the label in the pane", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim-link"), [`assets/${LABEL}`, `assets/${LABEL}`, `assets/${LABEL}`]);
  const curl = (mode: Mode) => `curl -s ${SHOP_NORDVIK}/v/${ID}/${mode}/assets/ | xmllint --format -`;
  const aws = (mode: Mode) => `aws s3 ls s3://${bucket(mode)} --recursive`;
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), [curl("vulnerable"), curl("naive"), aws("naive"), curl("fixed"), aws("fixed")]);
  assert.deepEqual(await demoFences(LESSON, "victim"), []);
});

test("vulnerable: assets/ is a ListBucketResult naming the three labels; order-1042.svg is image/svg+xml with Erik Lund and Kungsgatan 12", async () => {
  const list = await get("vulnerable", "assets/");
  isListing(list, "vulnerable", "assets/");
  isCdnAnswer(list, "assets/");
  // The lesson's terminal fence: the same listing, indented by xmllint, one key per line.
  const shown = await lessonCurl("vulnerable");
  assert.equal(shown.exit, 0, shown.out);
  assert.match(shown.out, /^<ListBucketResult xmlns="http:\/\/s3\.amazonaws\.com\/doc\/2006-03-01\/">$/m, shown.out);
  for (const n of [1042, 1043, 1044]) assert.match(shown.out, new RegExp(`^ +<Key>labels/2021-11-30/order-${n}\\.svg</Key>$`, "m"), shown.out);
  assert.deepEqual(keys(list.text).sort(), [
    "labels/2021-11-30/order-1042.svg",
    "labels/2021-11-30/order-1043.svg",
    "labels/2021-11-30/order-1044.svg",
    ...PRODUCTS.map((p) => `products/${p}.svg`),
  ].sort());
  const label = await get("vulnerable", `assets/${LABEL}`);
  isEriksLabel(label, "the label");
  isCdnAnswer(label, "the label");
  assert.match(String(label.headers["etag"]), /^"[0-9a-f]{32}"$/);
  assert.equal(label.headers["last-modified"], "Tue, 30 Nov 2021 07:12:00 GMT");
  assert.match(String(label.headers["content-disposition"] ?? "inline"), /^inline/, "shown, not downloaded");
});

test("naive: assets/ is AccessDenied naming the bucket; the lesson's aws fence lists the labels; the label through the CDN is Erik's", async () => {
  const list = await get("naive", "assets/");
  isDenied(list, "assets/", `/${bucket("naive")}/`);
  isCdnAnswer(list, "assets/");
  const shown = await lessonCurl("naive");
  assert.equal(shown.exit, 0, shown.out);
  assert.match(shown.out, /^ +<Code>AccessDenied<\/Code>$/m, shown.out);
  assert.match(shown.out, new RegExp(`^ +<Resource>/${bucket("naive")}/</Resource>$`, "m"), shown.out);
  const ls = await lessonAws("naive");
  assert.equal(ls.exit, 0, ls.out);
  for (const n of [1042, 1043, 1044]) assert.match(ls.out, new RegExp(`^2021-11-30 \\d\\d:\\d\\d:\\d\\d +\\d+ labels/2021-11-30/order-${n}\\.svg$`, "m"), ls.out);
  isEriksLabel(await get("naive", `assets/${LABEL}`), "the label");
});

test("fixed: assets/, the label and aws s3 ls are AccessDenied; products/wool-blanket.svg loads as image/svg+xml", async () => {
  isDenied(await get("fixed", "assets/"), "assets/", `/${bucket("fixed")}/`);
  const shown = await lessonCurl("fixed");
  assert.match(shown.out, /^ +<Code>AccessDenied<\/Code>$/m, shown.out);
  assert.doesNotMatch(shown.out, /ListBucketResult|order-104/);
  isDenied(await get("fixed", `assets/${LABEL}`), "the label");
  const ls = await lessonAws("fixed");
  assert.notEqual(ls.exit, 0, ls.out);
  assert.match(ls.out, /An error occurred \(AccessDenied\) when calling the ListObjectsV2 operation: Access Denied/, ls.out);
  assert.doesNotMatch(ls.out, /order-104/);
  const product = await get("fixed", "assets/products/wool-blanket.svg");
  assert.equal(product.status, 200, product.text.slice(0, 300));
  assert.equal(product.type, "image/svg+xml");
  assert.match(product.text, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[\s\S]*Wool blanket/);
  isCdnAnswer(product, "a product image");
});

test("Review Focus 2: the CDN's odd paths are AccessDenied or the CDN's InvalidRequest, never a listing on Fixed", async () => {
  const odd = ["assets/../", "assets/%2e%2e/", `assets//${LABEL}`, "assets/?prefix=", "assets/?list-type=2", `assets/${"a".repeat(201)}`, "assets/%2e%2e/%2e%2e/", `assets/labels/../${LABEL}`, "assets/.hidden"];
  // (A NUL, `%00`, never reaches the shop: the gateway refuses it with its own 400. The unit test covers the CDN's answer.)
  for (const path of odd) {
    const r = await get("fixed", path);
    assert.match(r.type, /^application\/xml/, `${path}: ${r.status} ${r.text.slice(0, 200)}`);
    const c = code(r.text);
    assert.ok(c === "AccessDenied" || c === "InvalidRequest", `${path}: ${c} ${r.text.slice(0, 200)}`);
    assert.equal(r.status, c === "AccessDenied" ? 403 : 400, path);
    assert.doesNotMatch(r.text, /ListBucketResult|Erik Lund/, path);
    isCdnAnswer(r, path);
  }
  // The key check is the CDN's own, the same in every mode: Vulnerable answers these with InvalidRequest too.
  for (const path of ["assets/../", "assets/%2e%2e/", `assets//${LABEL}`, `assets/${"a".repeat(201)}`]) {
    const r = await get("vulnerable", path);
    assert.equal(r.status, 400, path);
    assert.equal(code(r.text), "InvalidRequest", path);
  }
  // A 200-character key passes the check (and is not in the bucket).
  const longest = await get("vulnerable", `assets/${"a".repeat(200)}`);
  assert.equal(longest.status, 404, longest.text.slice(0, 200));
  assert.equal(code(longest.text), "NoSuchKey");
  // No query string reaches the bucket: Vulnerable's listing is the whole bucket whatever the query asks.
  for (const q of ["?prefix=products/", "?list-type=2&prefix=products/", "?max-keys=1"]) {
    const r = await get("vulnerable", `assets/${q}`);
    isListing(r, "vulnerable", q);
    assert.equal(keys(r.text).length, 6, q);
  }
});

test("the products page shows three product images from assets/, and each loads in every mode", async () => {
  for (const mode of MODES) {
    const page = await get(mode, "products");
    assert.equal(page.status, 200, `${mode}: ${page.text.slice(0, 300)}`);
    assert.match(page.type, /^text\/html/);
    const imgs = [...page.text.matchAll(/<img class="card-img" src="([^"]+)" alt="" width="\d+" height="\d+">/g)].map((m) => m[1]!);
    assert.deepEqual(imgs.sort(), PRODUCTS.map((p) => `/v/${ID}/${mode}/assets/products/${p}.svg`).sort(), mode);
    assert.match(page.text, /data-presenter-origin/, `${mode}: the shop page reports its address`);
    for (const src of imgs) {
      const r = await raw(src);
      assert.equal(r.status, 200, `${mode} ${src}`);
      assert.equal(r.type, "image/svg+xml", `${mode} ${src}`);
    }
  }
});

test("the trace shows the CDN's listing, the refusal and the label", async () => {
  const vul = await traceCursor(ID, "shop", "vulnerable");
  await get("vulnerable", "assets/");
  const listed = await vul.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.equal(listed["detail"], `cdn: GET /${bucket("vulnerable")}/ → 200 ListBucketResult (6 keys)`);
  await get("vulnerable", `assets/${LABEL}`);
  const label = await vul.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch" && e !== listed);
  assert.equal(label["detail"], `cdn: GET /${bucket("vulnerable")}/${LABEL} → 200 image/svg+xml`);

  for (const mode of ["naive", "fixed"] as const) {
    const cur = await traceCursor(ID, "shop", mode);
    await get(mode, "assets/");
    const denied = await cur.next((e) => e["mode"] === mode && e["kind"] === "fetch");
    assert.equal(denied["detail"], `cdn: GET /${bucket(mode)}/ → 403 AccessDenied`);
  }

  // A product picture's 200 is not traced (each page shows three); a label's refusal is.
  const fix = await traceCursor(ID, "shop", "fixed");
  await get("fixed", "assets/products/wool-blanket.svg");
  await get("fixed", `assets/${LABEL}`);
  const first = await fix.next((e) => e["mode"] === "fixed" && e["kind"] === "fetch");
  assert.equal(first["detail"], `cdn: GET /${bucket("fixed")}/${LABEL} → 403 AccessDenied`);
});
