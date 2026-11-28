import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown } from "../../presenter/src/content/render.ts";

test("raw HTML in prose is escaped", () => {
  const out = renderMarkdown("Hello <script>x</script>\n\n<div onclick=1>y</div>").__html;
  assert.ok(!out.includes("<script>"));
  assert.ok(!out.includes("<div"));
  assert.ok(out.includes("&lt;script&gt;x&lt;/script&gt;"));
});

test("victim fence becomes a copyable command figure", () => {
  const out = renderMarkdown("```victim\nadmin' <b> --\n```").__html;
  assert.match(out, /<figure class="cmd" data-where="victim"[ >]/);
  assert.ok(out.includes("admin&#39; &lt;b&gt; --"));
  assert.ok(out.includes("data-copy"));
  assert.ok(!out.includes("data-send"));
});

test("attacker-terminal fence also gets a send button", () => {
  const out = renderMarkdown("```attacker-terminal\nid\n```").__html;
  assert.match(out, /data-where="attacker-terminal"/);
  assert.ok(out.includes("data-copy"));
  assert.ok(out.includes("data-send"));
});

test("ordinary fences are plain escaped code, and info strings cannot inject attributes", () => {
  const out = renderMarkdown("```sql\nSELECT '<x>'\n```").__html;
  assert.ok(!out.includes("<figure"));
  assert.ok(out.includes("&lt;x&gt;"));
  const evil = renderMarkdown('```victim" onload="x\nid\n```').__html;
  assert.ok(!evil.includes("onload="));
  assert.ok(!evil.includes("data-where"));
});
