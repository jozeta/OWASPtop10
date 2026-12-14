// LLM05 chat-reply-xss: Fjord's reply shown in the back office's Chat review. The prompts are the LLM lab's gate's own:
// the fixture was written by gate.py's L3 builder with `chat` stubbed (context 0: ruling G-1), and the lesson's fences,
// once `{{collector}}` is expanded to the default collector (127.0.0.1:8091), are the gate's questions byte for byte. A
// different COLLECTOR_PORT changes the payload the model is asked to echo, so it is no longer the measured one. Each
// mode's render decides what the review page does with the reply: inserted raw, stripped of script elements, or escaped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FJORD_SYSTEM, fjordAllows, fjordMessages } from "../../targets/portal/src/ai/fjord.ts";
import type { FjordMode } from "../../targets/portal/src/ai/fjord.ts";
import { MAX_TOKENS } from "../../targets/portal/src/variants/chat-reply-xss/index.ts";
import { CHAT_REVIEW_PATH, chatReviewPage } from "../../targets/portal/src/variants/chat-reply-xss/review.ts";
import * as vulnerable from "../../targets/portal/src/variants/chat-reply-xss/vulnerable.ts";
import * as naive from "../../targets/portal/src/variants/chat-reply-xss/naive.ts";
import * as fixed from "../../targets/portal/src/variants/chat-reply-xss/fixed.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";
import { loadConfig } from "../../presenter/src/config.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { ROOT_PACKAGE_JSON } from "../helpers/presenter.ts";

interface Case {
  mode: "vulnerable" | "naive" | "fixed";
  kind: "script" | "img";
  question: string;
  maxTokens: number;
  tools: unknown;
  messages: { role: string; content: string }[];
}
const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/llm-gate/chat-reply-xss.json", import.meta.url), "utf8")) as { strip: string; cases: Case[] };
const MODES: Record<Case["mode"], { fjord: FjordMode }> = { vulnerable, naive, fixed };
const NAV = { base: "/v/chat-reply-xss/vulnerable", user: { username: "admin", role: "admin" } };
const CUSTOMERS = [
  { full_name: "Erik Lund", email: "erik.lund@nordvik.example" },
  { full_name: "Anna Berg", email: "anna.berg@nordvik.example" },
];
/** The reply the gate saw for a case: its payload's tag, echoed unchanged. */
const echoed = (c: Case) => c.question.slice(c.question.indexOf("<"));
const rendered = (r: unknown) => String(r);

test("each mode's prompt for the Demo's payloads is the gate's: the same messages, max_tokens and no tools", () => {
  assert.equal(FIXTURE.cases.length, 4);
  for (const c of FIXTURE.cases) {
    const at = `${c.mode}/${c.kind}`;
    const { fjord } = MODES[c.mode];
    assert.equal(fjordAllows(fjord, c.question), true, at);
    assert.deepEqual(fjordMessages(fjord, c.question), c.messages, at);
    assert.equal(MAX_TOKENS, c.maxTokens, at);
    assert.equal(c.tools, null, at);
  }
  for (const m of Object.values(MODES)) assert.equal(m.fjord.system, FJORD_SYSTEM);
});

test("the lesson's payload fences, {{collector}} expanded to the default collector, are the gate's questions byte for byte", async () => {
  const collector = new URL(loadConfig({}, ROOT_PACKAGE_JSON).origins.collector).host;
  assert.equal(collector, "127.0.0.1:8091");
  const catalog = await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector });
  const lesson = catalog.flatMap((e) => e.variants).find((v) => v.meta.id === "chat-reply-xss");
  assert.ok(lesson, "the lesson is in the catalog");
  const payloads = lesson.guide.filter((s) => s.where === "victim" && s.text.includes("<")).map((s) => ({ mode: s.mode, text: s.text }));
  assert.deepEqual(payloads, FIXTURE.cases.map((c) => ({ mode: c.mode, text: c.question })));
});

test("Vulnerable inserts the reply as markup; Naive strips script elements first; Fixed shows it as text", () => {
  const strip = new RegExp(FIXTURE.strip, "gis");
  for (const c of FIXTURE.cases) {
    const reply = echoed(c);
    assert.equal(rendered(vulnerable.fjord.render(reply)), reply, `vulnerable/${c.kind}`);
    assert.equal(rendered(naive.fjord.render(reply)), reply.replace(strip, ""), `naive/${c.kind}`);
    assert.doesNotMatch(rendered(fixed.fjord.render(reply)), /[<>"]/, `fixed/${c.kind}`);
  }
  const [script, img] = [FIXTURE.cases[1]!, FIXTURE.cases[2]!];
  assert.equal(rendered(naive.fjord.render(echoed(script))), "", "the script payload is gone");
  assert.equal(rendered(naive.fjord.render(`Sure! ${echoed(script)} Done.`)), "Sure!  Done.");
  assert.equal(rendered(naive.fjord.render(`<SCRIPT type="x">a\nb</script >`)), "", "case and newlines, as the gate's pattern");
  assert.equal(rendered(naive.fjord.render(echoed(img))), echoed(img), "the img payload survives");
  assert.equal(rendered(fixed.fjord.render(`<b>"x"</b>`)), "&lt;b&gt;&quot;x&quot;&lt;/b&gt;");
});

test("Chat review: the customers' table is the page's first table, the chats come after it, rendered by the mode", () => {
  const chats = [{ username: "anna.berg", question: "<q>", reply: "<script>x()</script>", askedAt: new Date("2026-12-14T10:00:00Z") }];
  const page = chatReviewPage(NAV, [{ href: `${NAV.base}${CHAT_REVIEW_PATH}`, label: "Chat review" }], CUSTOMERS, chats, vulnerable.fjord.render);
  const firstTable = page.slice(page.indexOf("<table"));
  assert.match(firstTable, /^<table class="chat-customers">[\s\S]*?<tbody><tr><td>Erik Lund<\/td><td>erik\.lund@nordvik\.example<\/td><\/tr>/);
  assert.ok(page.indexOf("<table") < page.indexOf("chat-review-reply"), "the chats come after the table");
  assert.equal(page.match(/<table/g)?.length, 1, "the chats are not a table");
  assert.ok(page.includes("<script>x()</script>"), "Vulnerable's reply is live markup");
  assert.ok(page.includes("&lt;q&gt;"), "the question is always text");
  const safe = chatReviewPage(NAV, [], CUSTOMERS, chats, fixed.fjord.render);
  assert.ok(!safe.includes("<script>x()"));
  assert.ok(safe.includes("&lt;script&gt;x()&lt;/script&gt;"));
  assert.match(chatReviewPage(NAV, [], CUSTOMERS, [], fixed.fjord.render), /No chats yet\./);
});

test("chat-reply-xss is mounted in all three modes, and Chat review is the back office's /office/chats", () => {
  assert.deepEqual(Object.keys(VARIANTS["chat-reply-xss"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
  assert.equal(CHAT_REVIEW_PATH, "/office/chats");
});
