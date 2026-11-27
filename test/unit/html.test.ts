import { test } from "node:test";
import assert from "node:assert/strict";
import { html, raw, escapeHtml } from "../../presenter/src/html.ts";

test("html escapes interpolated values", () => {
  assert.equal(html`<p>${"<b>"}</p>`.__html, "<p>&lt;b&gt;</p>");
  assert.equal(html`${`a&b "c" 'd'`}`.__html, "a&amp;b &quot;c&quot; &#39;d&#39;");
});

test("SafeHtml and arrays of SafeHtml are not double-escaped", () => {
  const inner = html`<i>${"<x>"}</i>`;
  assert.equal(html`<p>${inner}</p>`.__html, "<p><i>&lt;x&gt;</i></p>");
  const items = ["a", "<b>"].map((s) => html`<li>${s}</li>`);
  assert.equal(html`<ul>${items}</ul>`.__html, "<ul><li>a</li><li>&lt;b&gt;</li></ul>");
});

test("null, undefined and numbers render sensibly; raw passes through", () => {
  assert.equal(html`${null}|${undefined}|${3}`.__html, "||3");
  assert.equal(html`${raw("<hr>")}`.__html, "<hr>");
  assert.equal(escapeHtml("<>"), "&lt;&gt;");
});

test("plain objects with __html are escaped, never passed through", () => {
  const spoof = JSON.parse('{"__html":"<img src=x onerror=alert(1)>"}');
  const out = html`<p>${spoof}</p>`.__html;
  assert.ok(!out.includes("<img"));
  const copy = { ...html`<b>x</b>` };
  assert.ok(!html`${copy}`.__html.includes("<b>"));
  assert.ok(!html`${[spoof]}`.__html.includes("<img"));
});

test("genuine html() and raw() outputs, alone or in arrays, pass through", () => {
  assert.equal(html`${html`<b>x</b>`}`.__html, "<b>x</b>");
  assert.equal(html`${[raw("<i>"), html`<u>`]}`.__html, "<i><u>");
});

test("plain strings in arrays are escaped", () => {
  assert.equal(html`${["<a>", "b"]}`.__html, "&lt;a&gt;b");
});
