// The stage's chapter and breach slides and the presenter window's chapter and breach panels (Task 3): rendered by the
// server for every chain that holds the lesson, hidden (the client shows the talk's), text through the html tag; the
// chapter's notes only in the presenter window (R11).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createPublicApp } from "../../presenter/src/app.ts";
import { CHAINS_DIR, loadCatalog } from "../../presenter/src/content/load.ts";
import { loadChains } from "../../presenter/src/content/chains.ts";
import type { Chain } from "../../presenter/src/content/chains.ts";
import { chainStageSlides } from "../../presenter/src/views/chains.ts";
import { html } from "../../presenter/src/html.ts";
import { listen, makeDeps, VARS } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

const CONTENT = fileURLToPath(new URL("../../content", import.meta.url));
const catalog = await loadCatalog(CONTENT, VARS);
const chains = await loadChains(`${CONTENT}/${CHAINS_DIR}`, catalog);
const network = chains.find((c) => c.id === "inside-the-network")!;

let srv: Running;
before(async () => {
  const deps = await makeDeps({ catalog, chains });
  srv = await listen(createPublicApp(deps));
});
after(() => srv.close());

async function get(path: string): Promise<string> {
  const r = await fetch(srv.base + path);
  assert.equal(r.status, 200, path);
  return r.text();
}

/** The element whose opening tag carries `attr`, up to the end of its subtree (a div of divs: counted). */
function element(body: string, attr: string): string | null {
  const at = body.indexOf(attr);
  if (at === -1) return null;
  const start = body.lastIndexOf("<div", at);
  let depth = 0;
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = start;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return body.slice(start, m.index + m[0].length);
  }
  return null;
}

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

test("a chain lesson's Demo carries its chapter slide, hidden, as a labelled focusable region; not the last chapter: no breach", async () => {
  const body = await get("/v/ssrf-link-preview?step=2");
  const chapter = element(body, 'data-guide-chapter="inside-the-network"');
  assert.ok(chapter, "the chapter layer");
  assert.match(chapter, /^<div class="stage-chain stage-chapter" data-guide-chapter="inside-the-network" role="region" aria-label="Chapter 2 of 3" tabindex="0" hidden>/);
  const t = text(chapter);
  assert.match(t, /^Chapter 2 of 3 From one webhook form to the cache The console in a link preview /);
  assert.ok(t.includes("The scan found a web server at admin.nordvik.internal ."), t);
  assert.match(chapter, /<p class="stage-chain-handoff">Carries <code>admin\.nordvik\.internal<\/code> from chapter 1<\/p>/);
  assert.ok(chapter.includes("<code>admin.nordvik.internal</code>"), "the story's backticks are code");
  assert.equal(element(body, "data-guide-breach"), null);
  // The notes are the presenter window's only (R11).
  assert.ok(!body.includes(network.chapters[1]!.notes!), "no chapter notes on the lesson page");
  // Inside the stage's card, after the recap layer.
  assert.ok(body.indexOf("data-guide-summary") < body.indexOf("data-guide-chapter"));
  assert.ok(body.indexOf("data-guide-chapter") < body.indexOf("data-stage-shield"));
});

test("the last chapter also carries the breach slide: every chapter's flaw and fix, the breach paragraph, End of the talk", async () => {
  const body = await get("/v/ssrf-gopher-redis?step=2");
  assert.ok(element(body, 'data-guide-chapter="inside-the-network"'));
  const breach = element(body, 'data-guide-breach="inside-the-network"');
  assert.ok(breach, "the breach layer");
  assert.match(breach, /^<div class="stage-chain stage-breach" data-guide-breach="inside-the-network" role="region" aria-label="The breach" tabindex="0" hidden>/);
  const rows = [...breach.matchAll(/<li class="stage-breach-row"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]!));
  assert.equal(rows.length, 3);
  assert.match(rows[0]!, /^1 A10 A webhook test that maps the internal network Fix: Send test events only to the registered integration/);
  const bare = (s: string) => s.replace(/[`\s]/g, "");
  for (const [i, ch] of network.chapters.entries()) assert.ok(bare(rows[i]!).endsWith(bare(ch.fix)), rows[i]);
  const t = text(breach);
  assert.match(t, /^The breach From one webhook form to the cache Three chapters, two forms/);
  assert.ok(t.includes("Any one of these fixes breaks the chain."));
  assert.match(breach, /<button type="button" class="btn stage-next-lesson-button" data-guide-end-talk aria-keyshortcuts="N" data-keyshortcuts="N">End of the talk<\/button>/);
});

test("a lesson in no chain, and the lesson's other steps, carry no chain slide", async () => {
  const plain = await get("/v/path-traversal?step=2");
  assert.ok(plain.includes("data-guide-summary"));
  assert.ok(!plain.includes("data-guide-chapter") && !plain.includes("data-guide-breach"));
  const what = await get("/v/ssrf-gopher-redis?step=1");
  assert.ok(!what.includes("data-guide-chapter"), "no stage on What");
});

test("a lesson in two chains gets one chapter slide per chain; chain text is escaped", () => {
  const evil: Chain = {
    id: "evil-chain",
    title: 'Evil <script>alert(1)</script> "chain"',
    summary: "s",
    breach: "<img src=x onerror=alert(1)> `code`",
    chapters: [
      { n: 1, title: "<b>one</b>", lessonId: "path-traversal", story: "<i>story</i> `x`", fix: "<u>fix</u>" },
      { n: 2, title: "two", lessonId: "ssrf-link-preview", story: "s2", fix: "f2", handoff: { value: "<v>", from: "path-traversal", to: "ssrf-link-preview" } },
    ],
  };
  const out = html`${chainStageSlides([network, evil], catalog, "ssrf-link-preview")}`.__html;
  assert.equal(out.match(/data-guide-chapter=/g)?.length, 2);
  assert.equal(out.match(/data-guide-breach=/g)?.length, 1, "the last chapter of evil-chain only");
  assert.ok(!/<(script|img|b|i|u|v)\b/.test(out), out);
  assert.ok(out.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(out.includes("<code>&lt;v&gt;</code>"));
  assert.equal(chainStageSlides([network], catalog, "path-traversal"), "");
});

test("the presenter window: a chapter panel per chain with the chapter's notes; the breach panel on the last chapter", async () => {
  const middle = await get("/presenter-window?lesson=ssrf-link-preview");
  const panel = /<article class="pw-panel" data-pw-panel="chapter-inside-the-network"[\s\S]*?<\/article>/.exec(middle)?.[0];
  assert.ok(panel, "the chapter panel");
  const t = text(panel);
  assert.match(t, /^Chapter 2 of 3 · From one webhook form to the cache The console in a link preview /);
  assert.ok(t.replace(/\s/g, "").includes(network.chapters[1]!.notes!.replace(/[`\s]/g, "")), "the notes");
  assert.ok(t.includes("Next: The stage's intro"), t);
  assert.ok(!middle.includes('data-pw-panel="breach-'));
  const last = await get("/presenter-window?lesson=ssrf-gopher-redis");
  const breach = /<article class="pw-panel" data-pw-panel="breach-inside-the-network"[\s\S]*?<\/article>/.exec(last)?.[0];
  assert.ok(breach, "the breach panel");
  assert.match(text(breach), /^The breach From one webhook form to the cache Three chapters, two forms/);
  assert.ok(text(breach).includes("Next lesson: —"), "the client fills the next lesson (End of the talk)");
  const plain = await get("/presenter-window?lesson=path-traversal");
  assert.ok(!plain.includes('data-pw-panel="chapter-') && !plain.includes('data-pw-panel="breach-'));
});
