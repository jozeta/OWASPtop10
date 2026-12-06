import { test } from "node:test";
import assert from "node:assert/strict";
import { linkify } from "../../mail/src/views.ts";

// Fjordpost Mail links every http:// and https:// URL in a message, as a mail client does (A04 R12): a poisoned reset
// link must look like a link. Nothing else becomes an href, and the URL stops at whitespace, a quote or a "<".

const links = (text: string) => [...linkify(text).value.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);

test("the portal's own link, a userinfo link to the collector and an https link are links", () => {
  assert.deepEqual(links("open http://127.0.0.1:8082/v/x/fixed/reset/choose?token=ab within"), [["http://127.0.0.1:8082/v/x/fixed/reset/choose?token=ab", "http://127.0.0.1:8082/v/x/fixed/reset/choose?token=ab"]]);
  assert.deepEqual(links("open http://127.0.0.1:8082@127.0.0.1:8091/x now"), [["http://127.0.0.1:8082@127.0.0.1:8091/x", "http://127.0.0.1:8082@127.0.0.1:8091/x"]]);
  assert.deepEqual(links("see https://example.org/a."), [["https://example.org/a.", "https://example.org/a."]]);
  assert.deepEqual(links("http://127.0.0.1:8091/oob/vulnerable/a and http://127.0.0.1:8082/b"), [
    ["http://127.0.0.1:8091/oob/vulnerable/a", "http://127.0.0.1:8091/oob/vulnerable/a"],
    ["http://127.0.0.1:8082/b", "http://127.0.0.1:8082/b"],
  ]);
});

test("javascript:, data: and other schemes are text, not links", () => {
  for (const text of ["javascript:alert(1)", "click javascript:alert(document.cookie)", "data:text/html,<b>x</b>", "ftp://example.org/a", "//127.0.0.1:8091/x", "httpx://a"]) {
    assert.deepEqual(links(text), [], text);
    assert.doesNotMatch(linkify(text).value, /<a /, text);
  }
});

test("a URL stops at a quote, a < and whitespace, so nothing gets inside the href", () => {
  assert.deepEqual(links('http://a.example/x"onmouseover="alert(1)'), [["http://a.example/x", "http://a.example/x"]]);
  assert.deepEqual(links("http://a.example/x'y"), [["http://a.example/x", "http://a.example/x"]]);
  assert.deepEqual(links("http://a.example/x<script>alert(1)</script>"), [["http://a.example/x", "http://a.example/x"]]);
  assert.deepEqual(links("http://a.example/x\ty http://b.example/z\nw"), [["http://a.example/x", "http://a.example/x"], ["http://b.example/z", "http://b.example/z"]]);
  const page = linkify('http://a.example/x"><script>alert(1)</script>').value;
  assert.ok(page.includes("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"), page);
  assert.doesNotMatch(page, /<script>/);
});

test("the text around the links is escaped, and & in a URL is escaped in the href", () => {
  const page = linkify("a <b> & http://a.example/?x=1&y=2 c").value;
  assert.equal(page, 'a &lt;b&gt; &amp; <a href="http://a.example/?x=1&amp;y=2">http://a.example/?x=1&amp;y=2</a> c');
});

test("a URL is at most 2000 characters after its scheme: the rest stays text", () => {
  const long = `http://a.example/${"x".repeat(3000)}`;
  const [[href]] = links(long) as [[string, string]];
  assert.equal(href, long.slice(0, "http://".length + 2000));
});
