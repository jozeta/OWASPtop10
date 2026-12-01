import { test } from "node:test";
import assert from "node:assert/strict";
import { error, listOptions, listV1, listV2 } from "../../targets/services/src/storage/xml.ts";
import type { StoredObject } from "../../targets/services/src/storage/xml.ts";
import { OBJECTS } from "../../targets/services/src/storage/seed.ts";

const obj = (key: string): StoredObject => ({ key, body: Buffer.from("x"), contentType: "text/plain", etag: '"9dd4e461268c8034f5c8564e155c67a6"', lastModified: "2021-11-30T07:12:00.000Z" });
const KEYS = ["labels/2021-11-30/order-1042.svg", "products/a&b<c>.svg", "products/wool blanket.svg", "readme.txt"].map(obj);

test("ListObjects v1 uses S3's element names", () => {
  const xml = listV1("nordvik-shop-assets-vulnerable", KEYS);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<ListBucketResult xmlns="http:\/\/s3\.amazonaws\.com\/doc\/2006-03-01\/">/);
  assert.match(xml, /<Name>nordvik-shop-assets-vulnerable<\/Name>/);
  assert.match(xml, /<IsTruncated>false<\/IsTruncated>/);
  assert.match(xml, /<Contents><Key>labels\/2021-11-30\/order-1042\.svg<\/Key><LastModified>2021-11-30T07:12:00\.000Z<\/LastModified><ETag>&quot;9dd4e461268c8034f5c8564e155c67a6&quot;<\/ETag><Size>1<\/Size><StorageClass>STANDARD<\/StorageClass><\/Contents>/);
  assert.doesNotMatch(xml, /KeyCount/, "KeyCount is a v2 element");
  assert.match(xml, /<\/ListBucketResult>$/);
});

test("keys are XML-escaped", () => {
  const xml = listV1("b", KEYS);
  assert.match(xml, /<Key>products\/a&amp;b&lt;c&gt;\.svg<\/Key>/);
  assert.doesNotMatch(xml, /a&b|<c>/);
});

test("ListObjects v2: KeyCount, prefix, and a delimiter that rolls keys up into CommonPrefixes", () => {
  const all = listV2("b", KEYS, {});
  assert.match(all, /<KeyCount>4<\/KeyCount>/);
  assert.equal(all.match(/<Contents>/g)?.length, 4);
  const top = listV2("b", KEYS, { prefix: "", delimiter: "/" });
  assert.match(top, /<CommonPrefixes><Prefix>labels\/<\/Prefix><\/CommonPrefixes><CommonPrefixes><Prefix>products\/<\/Prefix><\/CommonPrefixes>/);
  assert.equal(top.match(/<Contents>/g)?.length, 1, "only readme.txt is at the top level");
  assert.match(top, /<KeyCount>3<\/KeyCount>/, "KeyCount counts keys and common prefixes");
  assert.match(top, /<Delimiter>\/<\/Delimiter>/);
  const labels = listV2("b", KEYS, { prefix: "labels/", delimiter: "/" });
  assert.match(labels, /<Prefix>labels\/<\/Prefix>/);
  assert.match(labels, /<CommonPrefixes><Prefix>labels\/2021-11-30\/<\/Prefix><\/CommonPrefixes>/);
  const day = listV2("b", KEYS, { prefix: "labels/2021-11-30/" });
  assert.match(day, /<Key>labels\/2021-11-30\/order-1042\.svg<\/Key>/);
  assert.match(day, /<KeyCount>1<\/KeyCount>/);
});

test("encoding-type=url URL-encodes keys and prefixes, as S3 does", () => {
  const xml = listV2("b", KEYS, { prefix: "", delimiter: "/", encodingType: "url" });
  assert.match(xml, /<EncodingType>url<\/EncodingType>/);
  assert.match(xml, /<Delimiter>\/<\/Delimiter>/, "a slash stays a slash");
  const products = listV2("b", KEYS, { prefix: "products/", encodingType: "url" });
  assert.match(products, /<Key>products\/a%26b%3Cc%3E\.svg<\/Key>/);
  assert.match(products, /<Key>products\/wool\+blanket\.svg<\/Key>/);
  assert.match(products, /<Prefix>products\/<\/Prefix>/);
});

const keysOf = (xml: string): string[] => [...xml.matchAll(/<(?:Key|CommonPrefixes><Prefix)>([^<]*)</g)].map((m) => m[1]!);
const tag = (xml: string, name: string): string | undefined => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];

test("ListObjects v2 pages by max-keys and continuation-token, as S3 does: KeyCount, IsTruncated, NextContinuationToken", () => {
  const seen: string[] = [];
  let token: string | undefined;
  for (let page = 0; page < 3; page++) {
    const xml = listV2("b", KEYS, { maxKeys: 2, ...(token === undefined ? {} : { continuationToken: token }) });
    assert.match(xml, /<MaxKeys>2<\/MaxKeys>/);
    assert.equal(tag(xml, "KeyCount"), page < 2 ? "2" : "0", `page ${page}`);
    if (token !== undefined) assert.equal(tag(xml, "ContinuationToken"), token, "the token is echoed");
    seen.push(...keysOf(xml));
    token = tag(xml, "NextContinuationToken");
    if (page === 0) {
      assert.equal(tag(xml, "IsTruncated"), "true");
      assert.ok(token, "a next token");
    }
    if (page === 1) {
      assert.equal(tag(xml, "IsTruncated"), "false", "the last two keys end the listing");
      assert.equal(token, undefined, "no next token on the last page");
      break;
    }
  }
  const xmlKey = (k: string) => k.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  assert.deepEqual(seen, KEYS.map((o) => xmlKey(o.key)).sort(), "every key once, in order");
});

test("start-after (v2) and marker (v1) list only the keys after them, and are echoed", () => {
  const v2 = listV2("b", KEYS, { startAfter: "products/a&b<c>.svg" });
  assert.deepEqual(keysOf(v2), ["products/wool blanket.svg", "readme.txt"]);
  assert.equal(tag(v2, "StartAfter"), "products/a&amp;b&lt;c&gt;.svg");
  const v1 = listV1("b", KEYS, { marker: "labels/2021-11-30/order-1042.svg" });
  assert.equal(keysOf(v1).length, 3);
  assert.equal(tag(v1, "Marker"), "labels/2021-11-30/order-1042.svg");
  // v1 truncated: NextMarker only with a delimiter, as S3; the client otherwise goes on from the last key.
  const first = listV1("b", KEYS, { maxKeys: 1, delimiter: "/" });
  assert.deepEqual(keysOf(first), ["labels/"]);
  assert.equal(tag(first, "IsTruncated"), "true");
  assert.equal(tag(first, "NextMarker"), "labels/");
  const second = listV1("b", KEYS, { maxKeys: 1, delimiter: "/", marker: "labels/" });
  assert.deepEqual(keysOf(second), ["products/"], "a marker on a common prefix skips that whole prefix");
  assert.equal(tag(listV1("b", KEYS, { maxKeys: 1 }), "NextMarker"), undefined);
  // max-keys=0: nothing, and not truncated (a client would otherwise loop).
  const none = listV2("b", KEYS, { maxKeys: 0 });
  assert.deepEqual(keysOf(none), []);
  assert.equal(tag(none, "IsTruncated"), "false");
});

test("listOptions reads the query as S3 does and refuses what it can't honour with InvalidArgument", () => {
  const q = (s: string) => listOptions(new URLSearchParams(s));
  assert.deepEqual(q(""), { prefix: "", delimiter: "", maxKeys: 1000 });
  assert.deepEqual(q("max-keys=5000"), { prefix: "", delimiter: "", maxKeys: 1000 }, "capped at 1000");
  assert.deepEqual(q("prefix=p/&max-keys=2&start-after=p/a"), { prefix: "p/", delimiter: "", maxKeys: 2, startAfter: "p/a" });
  assert.deepEqual(q("marker=p/a"), { prefix: "", delimiter: "", maxKeys: 1000, marker: "p/a" });
  for (const bad of ["max-keys=abc", "max-keys=-1", "max-keys=", "max-keys=1.5", "max-keys=99999999999999999999", "continuation-token=not*a*token", "continuation-token="]) {
    const r = q(bad);
    assert.ok("error" in r, bad);
  }
  const page = listV2("b", KEYS, { maxKeys: 1 });
  const token = tag(page, "NextContinuationToken")!;
  const r = q(`continuation-token=${encodeURIComponent(token)}`);
  assert.ok(!("error" in r) && r.continuationToken === token, "a token the listing handed out is accepted");
});

test("an error carries Code, Message, Resource and a 16-hex RequestId; AccessDenied on a bucket names /<bucket>/", () => {
  const xml = error("AccessDenied", "Access Denied", "/nordvik-shop-assets-naive/");
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<Error><Code>AccessDenied<\/Code><Message>Access Denied<\/Message><Resource>\/nordvik-shop-assets-naive\/<\/Resource><RequestId>[0-9A-F]{16}<\/RequestId><\/Error>$/);
  const a = error("NoSuchKey", "The specified key does not exist.", "/b/<k>").match(/<RequestId>(\w+)/)?.[1];
  const b = error("NoSuchKey", "The specified key does not exist.", "/b/<k>").match(/<RequestId>(\w+)/)?.[1];
  assert.notEqual(a, b, "a new request id each time");
  assert.match(error("NoSuchKey", "x", "/b/<k>&"), /<Resource>\/b\/&lt;k&gt;&amp;<\/Resource>/);
});

test("seed: the six objects, each image/svg+xml, dated 2021-11-30T07:12:00.000Z, with a quoted MD5 ETag", () => {
  assert.deepEqual(
    OBJECTS.map((o) => o.key),
    [
      "labels/2021-11-30/order-1042.svg",
      "labels/2021-11-30/order-1043.svg",
      "labels/2021-11-30/order-1044.svg",
      "products/birch-cutting-board.svg",
      "products/lingonberry-jam.svg",
      "products/wool-blanket.svg",
    ],
  );
  for (const o of OBJECTS) {
    assert.equal(o.contentType, "image/svg+xml", o.key);
    assert.equal(o.lastModified, "2021-11-30T07:12:00.000Z", o.key);
    assert.match(o.etag, /^"[0-9a-f]{32}"$/, o.key);
  }
});

test("seed: every SVG is shapes and text only: no script, event handler, link, foreignObject or url(", () => {
  for (const o of OBJECTS) {
    const svg = o.body.toString("utf8");
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, o.key);
    assert.doesNotMatch(svg, /<script/i, o.key);
    assert.doesNotMatch(svg, /\son\w+\s*=/i, o.key);
    assert.doesNotMatch(svg, /href/i, o.key);
    assert.doesNotMatch(svg, /foreignObject/i, o.key);
    assert.doesNotMatch(svg, /url\(/i, o.key);
    assert.doesNotMatch(svg, /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|@import/i, o.key);
  }
});

test("seed: the shipping labels carry the return address, the order and the recipient", () => {
  const label = (n: number) => OBJECTS.find((o) => o.key === `labels/2021-11-30/order-${n}.svg`)!.body.toString("utf8");
  const recipients: Record<number, string[]> = {
    1042: ["Erik Lund", "Kungsgatan 12", "753 21 Uppsala", "070-000 00 02"],
    1043: ["Anna Berg", "Södra Förstadsgatan 8", "211 43 Malmö", "070-000 00 03"],
    1044: ["Sofia Nyman", "Storgatan 21", "972 31 Luleå", "070-000 00 04"],
  };
  for (const [n, lines] of Object.entries(recipients)) {
    const svg = label(Number(n));
    assert.match(svg, /width="400" height="240"/);
    assert.ok(svg.includes("Nordvik AB · Return address Hamngatan 4, 411 06 Göteborg"), n);
    assert.ok(svg.includes(`Order ${n}`), n);
    for (const line of lines) assert.ok(svg.includes(line), `${n}: ${line}`);
    assert.ok((svg.match(/<rect /g) ?? []).length > 20, `${n} has a barcode of rects`);
  }
});
