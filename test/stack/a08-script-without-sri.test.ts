// A08 script-without-sri: the shop's checkout loads Fjordpay's checkout.js from Fjordpay's CDN (the vendor stand-in,
// through the shop's cdn/ path), which adds card-form.js from the same folder. The attacker holds Fjordpay's deploy key
// and swaps the files with the lesson's own `curl`s. Vulnerable loads checkout.js bare; Naive puts SRI on checkout.js
// only, so a swapped card-form.js still runs; Fixed serves pinned copies with SRI on both under a strict CSP. Here: the
// fences, each mode's tags, the cdn/ path's six files, the pinned copies and their hashes, and what the CDN serves
// after each fence. The browser's verdicts (SRI refusing, the skimmer's beacon, the CSP) are a08-integrity.spec.ts's.
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { a08Base, closeTraceCursors, demoFences, getPage, inAttacker, requireServices, resetA08Shop } from "./helpers.ts";
import { SCRIPT_WITHOUT_SRI } from "./a08-payloads.ts";

const ID = "script-without-sri";
const LESSON = "A08/third-party-scripts/script-without-sri.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
type File = "checkout.js" | "card-form.js";
const FILES: File[] = ["checkout.js", "card-form.js"];
const base = (mode: Mode) => a08Base(ID, mode);
const ROOT = new URL("../../", import.meta.url);
const vendor = (file: File) => readFileSync(new URL(`targets/services/vendors/fjordpay/v2/${file}`, ROOT), "utf8");
const template = (file: File) => readFileSync(new URL(`attacker/payloads/a08/${file}`, ROOT), "utf8");
const sri = (text: string) => `sha384-${createHash("sha384").update(text).digest("base64")}`;
const KEY = `-H 'Authorization: Bearer ${SCRIPT_WITHOUT_SRI.deployKey}'`;
const put = (mode: Mode, file: File, from = `~/a08/${file}`) => `curl -s -X PUT ${KEY} --data-binary @${from.replace("~", "$HOME")} ${SCRIPT_WITHOUT_SRI.cdn(mode, file)}`;
const DIFF = `curl -s ${SCRIPT_WITHOUT_SRI.cdn("vulnerable", "checkout.js")} | diff - ~/a08/checkout.js`;

before(() => requireServices(["vendors"]));
beforeEach(resetA08Shop);
afterEach(closeTraceCursors);

/** The attacker's lines; fails the test on a non-zero exit (diff's 1 is allowed where asked). */
async function attacker(lines: string[], ok: number[] = [0]): Promise<string> {
  const r = await inAttacker(lines, 10_000);
  assert.ok(ok.includes(r.code), `exit ${r.code}: ${r.stderr}`);
  return r.stdout;
}

/** What the shop's cdn/ path serves the browser for the mode's file. */
async function served(mode: Mode, file: File): Promise<string> {
  const r = await getPage(`${base(mode)}cdn/fjordpay/v2/${file}`);
  assert.equal(r.status, 200, `${mode} ${file}`);
  return r.text;
}

test("the fences are the lesson's: per mode the checkout, the PUTs (Naive's with its restore), the card and the callbacks", async () => {
  assert.deepEqual(await demoFences(LESSON), [
    DIFF,
    put("vulnerable", "checkout.js"),
    put("naive", "checkout.js"),
    put("naive", "checkout.js", "~/a08/checkout.orig.js"),
    put("naive", "card-form.js"),
    put("fixed", "checkout.js"),
    put("fixed", "card-form.js"),
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), Array(5).fill("checkout"));
  assert.deepEqual(await demoFences(LESSON, "victim"), Array(3).fill(SCRIPT_WITHOUT_SRI.card));
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), Array(3).fill("loot/oob"));
});

test("each mode's checkout carries R4's tags: Vulnerable bare, Naive with checkout.js's hash, Fixed the pinned copies with both hashes and the strict CSP", async () => {
  for (const mode of MODES) {
    const r = await fetch(`${base(mode)}checkout`, { signal: AbortSignal.timeout(10_000) });
    const text = await r.text();
    assert.equal(r.status, 200, mode);
    const tags = [...text.matchAll(/<script src="([^"]+)"(?: integrity="([^"]+)")?[^>]*data-fjordpay>/g)].map((m) => [m[1], m[2]]);
    const csp = r.headers.get("content-security-policy") ?? "";
    if (mode === "vulnerable") assert.deepEqual(tags, [["cdn/fjordpay/v2/checkout.js", undefined]]);
    if (mode === "naive") assert.deepEqual(tags, [["cdn/fjordpay/v2/checkout.js", sri(vendor("checkout.js"))]]);
    if (mode === "fixed") {
      assert.deepEqual(tags, [
        ["/static/vendor/fjordpay/2.4.1/card-form.js", sri(vendor("card-form.js"))],
        ["/static/vendor/fjordpay/2.4.1/checkout.js", sri(vendor("checkout.js"))],
      ]);
      assert.match(csp, /script-src 'self'; connect-src 'self'; img-src 'self'/);
    } else assert.doesNotMatch(csp, /connect-src/, mode);
    assert.match(text, /<input name="cardnumber"/);
    assert.match(text, /value="Erik Lund"/);
  }
});

test("the Fixed copies the shop serves match SHA256SUMS, and their integrity values recomputed are the tags'", async () => {
  const sums = readFileSync(new URL("targets/shop/vendor/SHA256SUMS", ROOT), "utf8");
  for (const file of FILES) {
    const r = await getPage(`${base("fixed").replace(/\/v\/.*$/, "")}/static/vendor/fjordpay/2.4.1/${file}`);
    assert.equal(r.status, 200, file);
    const sha = createHash("sha256").update(r.text).digest("hex");
    assert.match(sums, new RegExp(`^${sha} {2}fjordpay/2\\.4\\.1/${file.replace(".", "\\.")}$`, "m"), file);
    assert.match(sums, new RegExp(`# sri: ${sri(r.text).replace(/[+/]/g, "\\$&")}\\n${sha}`), file);
  }
});

test("the shop's cdn/ path serves the mode's two Fjordpay files from the CDN and nothing else", async () => {
  for (const mode of MODES) for (const file of FILES) assert.equal(await served(mode, file), vendor(file), `${mode} ${file}`);
  for (const path of ["cdn/fjordpay/v2/other.js", "cdn/fjordpay/v1/checkout.js", "cdn/naive/fjordpay/v2/checkout.js", "cdn/", "cdn/fjordpay/v2/"]) {
    assert.equal((await getPage(`${base("vulnerable")}${path}`)).status, 404, path);
  }
  const putThrough = await fetch(`${base("vulnerable")}cdn/fjordpay/v2/checkout.js`, { method: "PUT", body: "x", headers: { authorization: `Bearer ${SCRIPT_WITHOUT_SRI.deployKey}` }, signal: AbortSignal.timeout(10_000) });
  assert.equal(putThrough.status, 404, "the shop's path passes on no PUT");
  assert.equal(await served("vulnerable", "checkout.js"), vendor("checkout.js"));
});

test("Vulnerable: the diff shows the skimmer's eight lines; the PUT swaps checkout.js in this mode only", async () => {
  const diff = await attacker([DIFF], [1]);
  const added = diff.split("\n").filter((l) => l.startsWith("> "));
  assert.equal(added.length, 8, diff);
  assert.match(diff, /^> {3}\/\/ Lab payload \(A08 script-without-sri\)/m);
  assert.match(diff, /navigator\.sendBeacon\("\/\/127\.0\.0\.1:\d+\/oob\/"/);
  assert.doesNotMatch(diff, /^< /m, "nothing of Fjordpay's is removed");
  const out = await attacker([put("vulnerable", "checkout.js")]);
  assert.match(out, /^\{"uploaded":"\/vulnerable\/fjordpay\/v2\/checkout\.js","bytes":\d+\}$/m);
  const swapped = await served("vulnerable", "checkout.js");
  assert.match(swapped, /sendBeacon/);
  const port = /127\.0\.0\.1:(\d+)\/oob/.exec(swapped)?.[1];
  assert.ok(port, "the beacon names the collector's port");
  assert.equal(swapped, template("checkout.js").replace("{{collector_port}}", port), "the CDN serves the attacker's rendered file, byte for byte");
  for (const mode of ["naive", "fixed"] as const) assert.equal(await served(mode, "checkout.js"), vendor("checkout.js"), mode);
});

test("Naive: the swapped checkout.js no longer matches the tag's hash; restored, it matches again; the swapped card-form.js carries no hash at all", async () => {
  const integrity = sri(vendor("checkout.js"));
  await attacker([put("naive", "checkout.js")]);
  assert.notEqual(sri(await served("naive", "checkout.js")), integrity, "the browser will refuse it");
  await attacker([put("naive", "checkout.js", "~/a08/checkout.orig.js")]);
  assert.equal(sri(await served("naive", "checkout.js")), integrity, "Fjordpay's own file is back");
  await attacker([put("naive", "card-form.js")]);
  assert.match(await served("naive", "card-form.js"), /sendBeacon/);
  const page = await getPage(`${base("naive")}checkout`);
  assert.doesNotMatch(page.text, /card-form\.js/, "the page names no card-form.js: checkout.js adds it, unchecked");
});

test("Fixed: both files swapped on the CDN change nothing the checkout loads", async () => {
  await attacker([put("fixed", "checkout.js"), put("fixed", "card-form.js")]);
  assert.match(await served("fixed", "card-form.js"), /sendBeacon/, "the CDN holds the swapped file");
  const page = await getPage(`${base("fixed")}checkout`);
  assert.doesNotMatch(page.text, /cdn\//, "the Fixed checkout loads nothing from the CDN");
  for (const file of FILES) assert.equal((await getPage(`${base("fixed").replace(/\/v\/.*$/, "")}/static/vendor/fjordpay/2.4.1/${file}`)).text, vendor(file));
});

test("a reset puts Fjordpay's files back on every path", async () => {
  await attacker([put("vulnerable", "checkout.js"), put("naive", "card-form.js")]);
  await resetA08Shop();
  for (const mode of MODES) for (const file of FILES) assert.equal(await served(mode, file), vendor(file), `${mode} ${file}`);
});
