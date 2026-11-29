import { test } from "node:test";
import assert from "node:assert/strict";
import { judge } from "../../targets/fetcher/src/variants/ssrf-cloud-metadata/fixed.ts";
import { naive } from "../../targets/fetcher/src/variants/ssrf-cloud-metadata/naive.ts";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("rest of a png")]);
const JPEG = Buffer.from("ffd8ffe000104a464946", "hex");
const GIF = Buffer.from("GIF89a....");
const HTML = Buffer.from("<html><body>DEMO-ACCESS-KEY-NOT-REAL</body></html>"); // secret-scan:allow
const NOT_AN_IMAGE = "That link did not give us a PNG, JPEG or GIF image.";

test("fixed: PNG, JPEG and GIF whose bytes and content type agree are images", () => {
  for (const [body, type] of [[PNG, "image/png"], [JPEG, "image/jpeg"], [GIF, "image/gif"]] as const) {
    const r = judge({ status: 200, headers: { "content-type": type }, body });
    assert.equal(r.kind, "logo");
    assert.equal(r.kind === "logo" && r.image?.type, type);
  }
  assert.equal(judge({ status: 200, headers: { "content-type": "Image/PNG; charset=binary" }, body: PNG }).kind, "logo");
});

test("fixed: a PNG content type over HTML bytes is refused", () => {
  const r = judge({ status: 200, headers: { "content-type": "image/png" }, body: HTML });
  assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", NOT_AN_IMAGE]);
});

test("fixed: PNG bytes under a text/html content type are refused, as are a mismatched image type, a missing type and a non-200", () => {
  for (const [status, type, body] of [[200, "text/html", PNG], [200, "image/jpeg", PNG], [200, undefined, PNG], [404, "image/png", PNG], [200, "image/svg+xml", HTML]] as const) {
    const r = judge({ status, headers: type ? { "content-type": type } : {}, body });
    assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", NOT_AN_IMAGE], `${status} ${type}`);
  }
});

test("fixed: a refusal carries none of the fetched bytes", () => {
  const r = judge({ status: 200, headers: { "content-type": "text/html" }, body: HTML });
  assert.ok(!JSON.stringify(r).includes("DEMO-ACCESS-KEY-NOT-REAL"));
});

test("naive: the metadata address is refused before any fetch", async () => {
  const r = await naive({ variant: "ssrf-cloud-metadata", mode: "naive", feature: "logo", customer: "anna.berg", url: "http://169.254.169.254/latest/meta-data/" });
  assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", "That address is not allowed."]);
});
