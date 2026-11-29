import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPreview } from "../../targets/fetcher/src/preview.ts";

const page = (head: string, body: string) => Buffer.from(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`);

test("title, description and snippet", () => {
  const p = extractPreview(
    page(
      `<meta charset="utf-8"><title>Winter boots for Abisko? &amp; more</title><meta name="description" content="Forum thread: which boots &quot;really&quot; stay warm.">`,
      `<header><a href="/">Fjallgear</a></header><main><h1>Winter boots</h1><p>Heading to Abisko in January.</p></main>`,
    ),
    "www.fjallgear.example",
  );
  assert.deepEqual(p, {
    title: "Winter boots for Abisko? & more",
    description: 'Forum thread: which boots "really" stay warm.',
    snippet: "Fjallgear Winter boots Heading to Abisko in January.",
  });
});

test("the description meta is found whatever the attribute order, quotes and case", () => {
  for (const meta of [
    `<meta content="Order first" name="description">`,
    `<META NAME='description' CONTENT='Order first'>`,
    `<meta name=description content="Order first" />`,
  ]) {
    assert.equal(extractPreview(page(`<title>t</title>${meta}`, ""), "h").description, "Order first", meta);
  }
  assert.equal(extractPreview(page(`<meta name="og:description" content="nope">`, ""), "h").description, "");
});

test("scripts, styles and tags are stripped; no HTML is kept", () => {
  const p = extractPreview(
    page(
      `<title><b>Bold</b> title</title><style>body{color:red}</style><script>var x = "<p>in script</p>";</script>`,
      `<!-- a comment --><script type="module">alert(1)</script><noscript>no js</noscript><template><p>hidden</p></template><p>Hello <img src=x onerror=alert(1)> <em>world</em></p>`,
    ),
    "h",
  );
  assert.equal(p.title, "Bold title");
  assert.equal(p.snippet, "Hello world");
  for (const v of Object.values(p)) assert.ok(!/<[a-z!/]/i.test(v), `no markup in ${JSON.stringify(v)}`);
});

test("the snippet is the first 300 characters of visible text, the title text not included", () => {
  const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
  const p = extractPreview(page(`<title>Head title</title>`, `<p>${words}</p>`), "h");
  assert.equal(p.snippet.length, 300);
  assert.ok(p.snippet.startsWith("word0 word1"));
  assert.ok(!p.snippet.includes("Head title"));
});

test("long titles and descriptions are capped, and numeric entities decode", () => {
  const p = extractPreview(page(`<title>${"T".repeat(500)}</title><meta name="description" content="${"D".repeat(900)}">`, "<p>&#72;&#x69; &nbsp;there &lt;b&gt; &#xD800;&#1114112;.</p>"), "h");
  assert.equal(p.title.length, 200);
  assert.equal(p.description.length, 300);
  // An escaped tag decodes to text, and its < and > are dropped too: no markup survives in any field.
  // A code point that is not a character decodes to nothing.
  assert.equal(p.snippet, "Hi there b .");
});

test("a page with no title falls back to the host; control characters are removed", () => {
  const p = extractPreview(Buffer.from("plain text\u0000with\u001b[31m control"), "198.51.100.80");
  assert.equal(p.title, "198.51.100.80");
  assert.equal(p.description, "");
  assert.equal(p.snippet, "plain text with [31m control");
});

test("unclosed tags, comments and blocks drop the rest of the page and stay fast on a hostile 64 KiB page", () => {
  assert.equal(extractPreview(page("<title>t</title>", "<p>Before</p><script>never closed <p>after"), "h").snippet, "Before");
  assert.equal(extractPreview(page("<title>t</title>", "<p>Before</p><!-- never closed <p>after"), "h").snippet, "Before");
  assert.equal(extractPreview(page("<title>t</title>", "<p>Before <b unclosed"), "h").snippet, "Before");
  assert.equal(extractPreview(Buffer.from("<title>never closed"), "h").title, "h");
  for (const unit of ["<", "<script", "<!--", "<title", "<meta", "<a ", "&#", "<scriptx>"]) {
    const hostile = Buffer.from(unit.repeat(Math.floor((64 * 1024) / unit.length)));
    const started = performance.now();
    extractPreview(hostile, "h");
    const ms = performance.now() - started;
    assert.ok(ms < 200, `${JSON.stringify(unit)} × ${hostile.length / unit.length}: ${ms.toFixed(0)} ms`);
  }
});

test("no < or > survives in any field, escaped or not", () => {
  const p = extractPreview(
    page(
      `<title>&lt;script&gt;alert(1)&lt;/script&gt; Boots</title><meta name="description" content="&lt;img src=x onerror=alert(1)&gt; &#60;b&#62;">`,
      `<p>a &lt;svg onload=alert(1)&gt; b &#x3c;i&#x3e; c 1 < 2 > 0</p>`,
    ),
    "h",
  );
  for (const v of Object.values(p)) assert.doesNotMatch(v, /[<>]/, JSON.stringify(v));
  assert.equal(p.title, "script alert(1) /script Boots");
  assert.equal(p.snippet, "a svg onload=alert(1) b i c 1 2 0");
});
