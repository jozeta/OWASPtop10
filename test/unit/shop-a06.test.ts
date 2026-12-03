// A06 jquery-xss on the shop: the review allowlist (parse5), the three mode files against the pinned SHA256SUMS, and
// the shared reviews.js. The behaviour in a browser is the stack and browser tiers' (a06-jquery-xss.test.ts and
// a06-components.spec.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JQUERY_PAYLOADS, JQUERY_REFUSED, JQUERY_VERSIONS } from "../stack/a06-payloads.ts";
import { MAX_REVIEW, validateReview } from "../../targets/shop/src/variants/jquery-xss/validate.ts";
import { jquery as vulnerable } from "../../targets/shop/src/variants/jquery-xss/vulnerable.ts";
import { jquery as naive } from "../../targets/shop/src/variants/jquery-xss/naive.ts";
import { jquery as fixed } from "../../targets/shop/src/variants/jquery-xss/fixed.ts";
import { VARIANTS } from "../../targets/shop/src/variants/index.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");
const MODES = { vulnerable, naive, fixed } as const;
const REFUSED = { ok: false, reason: JQUERY_REFUSED };

test("validateReview: the little HTML a review may use passes", () => {
  for (const ok of [
    JQUERY_PAYLOADS.seeded,
    "Just plain text, with < and > & quotes \" '.",
    "<p>One</p><p>Two<br>lines</p>",
    "<i>soft</i>, <em>warm</em>, <strong>big</strong>",
    '<img src="/static/a06/blanket.jpg" alt="The blanket on a sofa" title="In the cabin">',
    "x".repeat(MAX_REVIEW),
  ]) assert.deepEqual(validateReview(ok), { ok: true }, ok.slice(0, 60));
  assert.equal(MAX_REVIEW, 2000);
});

test("validateReview: the plain onerror img is refused; Kinugawa's form passes (one img, alt and title only)", () => {
  assert.deepEqual(validateReview(JQUERY_PAYLOADS.tag), REFUSED);
  assert.deepEqual(validateReview(JQUERY_PAYLOADS.kinugawa), { ok: true });
});

test("validateReview: other tags, attributes, foreign src, comments and over-long text are refused", () => {
  for (const bad of [
    "<script>x()</script>",
    "<b onclick=x()>hi</b>",
    '<p class="big">hi</p>',
    '<a href="https://nordvik-outlet.example">deal</a>',
    "<img src=x>",
    '<img src="https://nordvik-outlet.example/p.png" alt="">',
    '<img src="//nordvik-outlet.example/p.png" alt="">',
    '<img src="javascript:x()">',
    "<img alt=a onload=x()>",
    "<svg><circle/></svg>",
    "<style>.price{}</style>",
    "<template><b>x</b></template>",
    "fine <!-- a comment -->",
    "<!---->",
    "x".repeat(MAX_REVIEW + 1),
  ]) assert.deepEqual(validateReview(bad), REFUSED, bad.slice(0, 60));
});

test("each mode file serves its pinned jQuery with the SRI value SHA256SUMS records for that file", () => {
  const sums = read("targets/shop/vendor/SHA256SUMS");
  for (const [mode, script] of Object.entries(MODES)) {
    const version = JQUERY_VERSIONS[mode as keyof typeof MODES];
    const file = `jquery-${version}.min.js`;
    assert.equal(script.src, `/static/vendor/${file}`, mode);
    const block = new RegExp(`# sri: (\\S+)\\n[0-9a-f]{64} {2}${file.replace(/\./g, "\\.")}\\n`).exec(sums);
    assert.ok(block, `${file} is pinned with an sri line`);
    assert.equal(script.integrity, block[1], mode);
  }
});

test("the mode files: Vulnerable and Naive say why on their first line, Fixed carries no marker", () => {
  const dir = "targets/shop/src/variants/jquery-xss/";
  assert.match(read(`${dir}vulnerable.ts`), /^\/\/ VULNERABLE ON PURPOSE: A06 jquery-xss\n/);
  assert.match(read(`${dir}naive.ts`), /^\/\/ VULNERABLE ON PURPOSE: A06 jquery-xss\n/);
  assert.doesNotMatch(read(`${dir}fixed.ts`), /VULNERABLE ON PURPOSE/);
  assert.deepEqual(Object.keys(VARIANTS["jquery-xss"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});

test("the advisory snapshot's jquery extractors read each mode's version from its file name", () => {
  const snapshot = JSON.parse(read("attacker/advisories/snapshot.json")) as { components: { jquery: { extractors: { script: string[] } } } };
  const rx = new RegExp(snapshot.components.jquery.extractors.script[0]!.replace(/\(\?P</g, "(?<"));
  for (const [mode, script] of Object.entries(MODES)) assert.equal(rx.exec(`script ${script.src}`)?.groups?.["version"], JQUERY_VERSIONS[mode as keyof typeof MODES], mode);
});

test("reviews.js is the brief's: reviews appended as HTML, and the deep link's selector built from the address", () => {
  const js = read("targets/shop/src/public/a06/reviews.js");
  assert.match(js, /\$\("<li class=review>"\)\.attr\("data-review", r\.id\)\.append\(r\.body\)/);
  assert.match(js, /var id = new URLSearchParams\(location\.search\)\.get\("review"\);/);
  assert.match(js, /if \(id\) try \{ \$\('\[data-review="' \+ id \+ '"\]'\)/);
  assert.doesNotMatch(js, /innerHTML|eval\(/);
});
