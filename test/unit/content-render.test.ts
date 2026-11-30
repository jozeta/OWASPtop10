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

test("victim-link renders Copy and Open in Victim", () => {
  const out = renderMarkdown("```victim-link\nlogin?msg=<b>\n```").__html;
  assert.match(out, /<figure class="cmd" data-where="victim-link"/);
  assert.ok(out.includes("data-copy"));
  assert.ok(out.includes("data-open-victim"));
  assert.ok(out.includes("login?msg=&lt;b&gt;"));
  assert.ok(!out.includes("<b>"));
  assert.ok(out.includes('aria-label="Open link in the Victim pane"'));
});

test("attacker-web renders Copy and Open in Victim, named for the page it opens", () => {
  const out = renderMarkdown("```attacker-web\ncsrf/<b>\n```").__html;
  assert.match(out, /<figure class="cmd" data-where="attacker-web"/);
  assert.ok(out.includes("<code>csrf/&lt;b&gt;</code>"));
  assert.ok(!out.includes("<b>"));
  assert.ok(out.includes("data-copy"));
  assert.ok(out.includes(`<button type="button" data-open-attacker aria-label="Open the attacker&#39;s page csrf/&lt;b&gt; in the Victim pane">Open in Victim</button>`));
  assert.ok(!out.includes("data-send"));
  assert.ok(!out.includes("data-open-victim"));
});

test("victim-mail renders Copy and Open in Victim, named for the mailbox it opens", () => {
  const out = renderMarkdown("```victim-mail\nanna.berg@nordvik.example\n```").__html;
  assert.match(out, /<figure class="cmd" data-where="victim-mail" aria-label="Command for the mailbox">/);
  assert.ok(out.includes("<code>anna.berg@nordvik.example</code>"));
  assert.ok(out.includes('<button type="button" data-copy aria-label="Copy command">Copy</button>'));
  assert.ok(out.includes('<button type="button" data-open-victim aria-label="Open the mailbox anna.berg@nordvik.example in the Victim pane">Open in Victim</button>'));
  assert.ok(!out.includes("data-send"));
  assert.ok(!out.includes("data-open-attacker"));
  // Its text is escaped like any other fence's (the parser refuses anything but a mailbox address).
  assert.ok(renderMarkdown("```victim-mail\n<b>\n```").__html.includes("<code>&lt;b&gt;</code>"));
});

test("several victim-links say which one", () => {
  const out = renderMarkdown("```victim-link\na\n```\n\n```victim-link\nb\n```").__html;
  assert.ok(out.includes('aria-label="Open link 1 of 2 in the Victim pane"'));
  assert.ok(out.includes('aria-label="Open link 2 of 2 in the Victim pane"'));
});

test("victim-bot renders its label, the path as code, and a Run button indexed per step", () => {
  const out = renderMarkdown("```victim-bot\nadmin-reads-support\n```\n\n```victim-bot\nerik-follows-link login?msg=<i>\n```").__html;
  assert.match(out, /data-where="victim-bot"/);
  assert.ok(out.includes('data-run-victim data-index="0"'));
  assert.ok(out.includes('data-run-victim data-index="1"'));
  assert.ok(out.includes("The shop&#39;s admin opens the support inbox"));
  assert.ok(out.includes("<code>login?msg=&lt;i&gt;</code>"));
  assert.ok(!out.includes("<i>"));
  assert.ok(out.includes('<p data-run-status role="status" aria-live="polite">'));
  // CR6: two Run buttons, two different accessible names.
  assert.ok(out.includes('aria-label="Have the victim do this, 1 of 2: The shop&#39;s admin opens the support inbox"'));
  assert.ok(out.includes('aria-label="Have the victim do this, 2 of 2: Erik opens the link and signs in"'));
});

test("CR6: a single Run button keeps the plain name; repeated actions still get unique names", () => {
  assert.ok(renderMarkdown("```victim-bot\nadmin-reads-support\n```").__html.includes('aria-label="Have the victim do this: The shop&#39;s admin opens the support inbox"'));
  const out = renderMarkdown("```victim-bot\nadmin-reads-support\n```\n\n```attacker-web\nx\n```\n\n```victim-bot\nadmin-reads-support\n```").__html;
  const names = [...out.matchAll(/data-run-victim data-index="\d" aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ["Have the victim do this, 1 of 2: The shop&#39;s admin opens the support inbox", "Have the victim do this, 2 of 2: The shop&#39;s admin opens the support inbox"]);
});

test("an image renders as a lesson diagram, its alt text escaped, never its title", () => {
  const out = renderMarkdown('![The <path> & "route"](/img/diagrams/a10-ssrf-link-preview.svg "t<x>")').__html;
  assert.ok(
    out.includes('<img class="lesson-diagram" src="/img/diagrams/a10-ssrf-link-preview.svg" alt="The &lt;path&gt; &amp; &quot;route&quot;" decoding="async">'),
    out,
  );
  assert.ok(!out.includes("title="));
  assert.ok(!out.includes("t<x>"));
});

test("an image whose source isn't a diagram path renders as its alt text only", () => {
  for (const src of ["http://example.org/x.svg", "javascript:alert(1)", "/img/diagrams/../x.svg", "/img/x.svg", "//example.org/img/diagrams/x.svg"]) {
    const out = renderMarkdown(`![alt text](${src})`).__html;
    assert.ok(!out.includes("<img"), src);
    assert.ok(out.includes("alt text"), src);
  }
});

test("a victim-bot fence that is not a valid command renders as plain escaped code", () => {
  const out = renderMarkdown("```victim-bot\n<b>\n```").__html;
  assert.ok(!out.includes("data-run-victim"));
  assert.ok(out.includes("&lt;b&gt;"));
});
