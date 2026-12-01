import { test } from "node:test";
import assert from "node:assert/strict";
import { error, listV1, listV2 } from "../../targets/services/src/storage/xml.ts";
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
