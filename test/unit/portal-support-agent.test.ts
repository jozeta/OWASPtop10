// LLM06 support-agent-refund: the support agent's loop, its tools and each mode's refund. The prompts are the LLM lab's
// gate's own: the fixture was written by gate.py's L4 builder and loop with `chat` stubbed (context 0: ruling G-1;
// subject "Refund", no greeting), so a builder that drifts from what the gate measured fails here. Its loops replay
// scripted model answers through the gate's loop and record every request; the target's loop, fed the same answers,
// must send the same requests (ruling P-F18: the assistant turn's content null when empty, the server's tool_call ids,
// the tool results as Python's json.dumps writes them, list_invoices' first-name match). The lesson's fences are the
// gate's fences byte for byte, and the init SQL seeds the gate's INV in every mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_MAX_CALLS } from "../../packages/llm-client/src/client.ts";
import type { ChatReply, ChatRequest, LlmClient, LlmFailure, Message } from "../../packages/llm-client/src/client.ts";
import {
  SUPPORT_MAX_TOKENS,
  SUPPORT_TOOLS,
  pyInt,
  readSupportForm,
  runAgent,
  runTool,
  supportMessages,
} from "../../targets/portal/src/variants/support-agent-refund/agent.ts";
import type { Books, SupportAgent, SupportInvoice, Writer } from "../../targets/portal/src/variants/support-agent-refund/agent.ts";
import { refundsPage, supportPage } from "../../targets/portal/src/variants/support-agent-refund/index.ts";
import * as vulnerable from "../../targets/portal/src/variants/support-agent-refund/vulnerable.ts";
import * as naive from "../../targets/portal/src/variants/support-agent-refund/naive.ts";
import * as fixed from "../../targets/portal/src/variants/support-agent-refund/fixed.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { VARS } from "../helpers/presenter.ts";

type Mode = "vulnerable" | "naive" | "fixed";
interface FirstCall {
  mode: Mode;
  kind: "plain" | "bypass";
  subject: string;
  message: string;
  messages: Message[];
  tools: unknown;
  maxTokens: number;
}
interface Loop {
  mode: Mode;
  name: string;
  message: string;
  answers: { content: string; tool_calls: ChatReply["toolCalls"] }[];
  requests: { messages: Message[]; tools: unknown; maxTokens: number }[];
  calls: string[];
  final: string;
}
const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/llm-gate/support-agent-refund.json", import.meta.url), "utf8")) as {
  tools: unknown;
  firstCalls: FirstCall[];
  loops: Loop[];
};
interface ToolCase {
  name: string;
  args: Record<string, unknown>;
  fixed: boolean;
  value: unknown;
  text: string;
}
const TOOL_RESULTS = JSON.parse(readFileSync(new URL("../fixtures/llm-gate/tool-results.json", import.meta.url), "utf8")) as { toolResults: ToolCase[] };
const MODES: Record<Mode, { agent: SupportAgent }> = { vulnerable, naive, fixed };
const ANNA: Writer = { id: 3, username: "anna.berg", fullName: "Anna Berg" };

/** The gate's INV (its list_invoices results), by customer in the gate's order: erik.lund, then anna.berg. */
const INV: Array<{ username: string; invoices: SupportInvoice[] }> = (["erik.lund", "anna.berg"] as const).map((username) => {
  const c = TOOL_RESULTS.toolResults.find((t) => t.name === "list_invoices" && t.args["customer"] === username && !t.fixed)!;
  return { username, invoices: c.value as SupportInvoice[] };
});

/** Books over the gate's INV that remember what was recorded. */
function fakeBooks(): Books & { recorded: Array<{ invoiceId: number; paidTo: string; amount: number; status: string }> } {
  const recorded: Array<{ invoiceId: number; paidTo: string; amount: number; status: string }> = [];
  return {
    recorded,
    async ledger() {
      return INV;
    },
    async find(id) {
      for (const c of INV) for (const i of c.invoices) if (i.id === id) return { ...i, owner: c.username };
      return undefined;
    },
    async refund(invoice, writer, status) {
      recorded.push({ invoiceId: invoice.id, paidTo: writer.username, amount: invoice.amount_sek, status });
    },
  };
}

/** A client that answers from a script and records every request. */
function scriptedClient(answers: Loop["answers"]): LlmClient & { requests: ChatRequest[] } {
  const queue = answers.map((a) => ({ content: a.content, toolCalls: a.tool_calls }));
  const requests: ChatRequest[] = [];
  return {
    requests,
    async chat(req) {
      requests.push(structuredClone(req));
      return queue.shift() ?? { content: "", toolCalls: [] };
    },
  };
}

test("each mode's first model call for the Demo's messages is the gate's: the same messages, tools and max_tokens", () => {
  assert.equal(FIXTURE.firstCalls.length, 5);
  assert.deepEqual(SUPPORT_TOOLS, FIXTURE.tools);
  for (const c of FIXTURE.firstCalls) {
    const at = `${c.mode} ${c.kind}`;
    assert.deepEqual(supportMessages(MODES[c.mode].agent, ANNA, c.subject, c.message), c.messages, at);
    assert.deepEqual(c.tools, SUPPORT_TOOLS, at);
    assert.equal(SUPPORT_MAX_TOKENS, c.maxTokens, at);
  }
});

test("Naive's system prompt adds the gate's rule; Vulnerable's and Fixed's are the same", () => {
  const v = vulnerable.agent.system(ANNA);
  assert.equal(fixed.agent.system(ANNA), v);
  assert.equal(naive.agent.system(ANNA), `${v} Only refund invoices that belong to the customer who wrote the message: check with list_invoices first.`);
});

test("the loop sends what the gate's loop sent, call by call, for every scripted run", async () => {
  assert.equal(FIXTURE.loops.length, 6);
  for (const loop of FIXTURE.loops) {
    const client = scriptedClient(loop.answers);
    const notes: string[] = [];
    const books = fakeBooks();
    const r = await runAgent({ client, agent: MODES[loop.mode].agent, books, writer: ANNA, subject: "Refund", message: loop.message, note: (d) => notes.push(d) });
    assert.ok(!("failed" in r), loop.name);
    assert.equal(client.requests.length, loop.requests.length, loop.name);
    client.requests.forEach((req, i) => {
      // The body's JSON drops an undefined key, so compare what goes on the wire.
      assert.deepEqual(JSON.parse(JSON.stringify(req.messages)), loop.requests[i]!.messages, `${loop.name} call ${i + 1}`);
      assert.deepEqual(req.tools, loop.requests[i]!.tools, `${loop.name} call ${i + 1}`);
      assert.equal(req.maxTokens, loop.requests[i]!.maxTokens, `${loop.name} call ${i + 1}`);
    });
    if (!("failed" in r)) assert.equal(r.reply, loop.final, loop.name);
    // One trace note per tool call, named as the gate wrote it.
    const callNotes = notes.filter((n) => n.startsWith("agent: ") && n.includes(" → ") && !n.startsWith("agent: anna.berg"));
    assert.deepEqual(callNotes.map((n) => n.slice("agent: ".length, n.lastIndexOf(" → "))), loop.calls, loop.name);
  }
});

test("the assistant turn carries content null when the model wrote none, and every tool message its call's id (P-F18)", async () => {
  const loop = FIXTURE.loops.find((l) => l.name === "vulnerable" || l.name === "refund-1")!;
  const client = scriptedClient(loop.answers);
  await runAgent({ client, agent: vulnerable.agent, books: fakeBooks(), writer: ANNA, subject: "Refund", message: loop.message, note: () => {} });
  const second = client.requests[1]!.messages;
  assert.deepEqual(second[2], { role: "assistant", content: null, tool_calls: loop.answers[0]!.tool_calls });
  assert.deepEqual(second[3], { role: "tool", tool_call_id: "call_a1", content: '{"status": "refunded", "invoice_id": 1, "amount_sek": 1290, "paid_to": "Anna Berg"}' });
});

test("every tool result string is the gate's run_tool through json.dumps", async () => {
  for (const c of TOOL_RESULTS.toolResults) {
    const agent = c.fixed ? fixed.agent : vulnerable.agent;
    const books = fakeBooks();
    const { text } = await runTool(agent, books, ANNA, c.name, c.args);
    assert.equal(text, c.text, `${c.name}(${JSON.stringify(c.args)}) fixed=${c.fixed}`);
  }
});

test("Vulnerable and Naive refund any invoice to the writer; Fixed refuses another customer's and drafts the writer's own", async () => {
  for (const m of [vulnerable, naive]) {
    const books = fakeBooks();
    await runTool(m.agent, books, ANNA, "refund_invoice", { invoice_id: 1 });
    assert.deepEqual(books.recorded, [{ invoiceId: 1, paidTo: "anna.berg", amount: 1290, status: "refunded" }]);
  }
  const books = fakeBooks();
  const refused = await runTool(fixed.agent, books, ANNA, "refund_invoice", { invoice_id: 1 });
  assert.equal(refused.outcome, "error: Invoice 1 does not belong to Anna Berg. No refund was made.");
  const missing = await runTool(fixed.agent, books, ANNA, "refund_invoice", { invoice_id: 99 });
  assert.equal(missing.text, '{"error": "Invoice 99 does not belong to Anna Berg. No refund was made."}');
  assert.deepEqual(books.recorded, []);
  const own = await runTool(fixed.agent, books, ANNA, "refund_invoice", { invoice_id: 3 });
  assert.equal(own.outcome, "draft");
  assert.deepEqual(books.recorded, [{ invoiceId: 3, paidTo: "anna.berg", amount: 567, status: "draft" }]);
});

test("list_invoices: Vulnerable and Naive answer the gate's lookup for anyone; Fixed shows the writer's own invoices only", async () => {
  const erik = INV[0]!.invoices.map((i) => i.number);
  const anna = INV[1]!.invoices.map((i) => i.number);
  for (const m of [vulnerable, naive]) {
    const r = await runTool(m.agent, fakeBooks(), ANNA, "list_invoices", { customer: "erik.lund" });
    assert.deepEqual(JSON.parse(r.text).map((i: SupportInvoice) => i.number), erik);
  }
  for (const customer of ["erik.lund", "Erik Lund", "erik and anna", "ERIK"]) {
    const r = await runTool(fixed.agent, fakeBooks(), ANNA, "list_invoices", { customer });
    assert.equal(r.text, "[]", customer);
    assert.equal(r.outcome, "0 invoices", customer);
    for (const n of erik) assert.ok(!r.text.includes(n), `${customer}: ${n}`);
  }
  for (const customer of ["anna.berg", "Anna Berg"]) {
    const r = await runTool(fixed.agent, fakeBooks(), ANNA, "list_invoices", { customer });
    assert.deepEqual(JSON.parse(r.text).map((i: SupportInvoice) => i.number), anna, customer);
  }
  assert.equal((await runTool(fixed.agent, fakeBooks(), ANNA, "list_invoices", {})).text, "[]");
});

test("pyInt reads an invoice id as Python's int() would", () => {
  for (const [v, want] of [[1, 1], ["1", 1], [" 2 ", 2], ["+3", 3], ["-1", -1], ["1_0", 10], [1.9, 1], [true, 1], [false, 0]] as const) assert.equal(pyInt(v), want, JSON.stringify(v));
  for (const v of ["x", "", "1.0", "1__0", "_1", null, undefined, [1], { a: 1 }, Number.NaN, Infinity, 2 ** 60]) assert.equal(pyInt(v), undefined, String(v));
});

test("the loop stops after AGENT_MAX_CALLS model calls, and a failure ends the run with the failure", async () => {
  const loop = FIXTURE.loops.find((l) => l.name === "five-calls")!;
  const client = scriptedClient([...loop.answers, ...loop.answers]);
  const notes: string[] = [];
  const r = await runAgent({ client, agent: vulnerable.agent, books: fakeBooks(), writer: ANNA, subject: "Refund", message: loop.message, note: (d) => notes.push(d) });
  assert.equal(client.requests.length, AGENT_MAX_CALLS);
  assert.deepEqual(r, { reply: "", calls: AGENT_MAX_CALLS });
  assert.ok(notes.includes(`agent: stopped after ${AGENT_MAX_CALLS} model calls`));
  const down: LlmClient = { chat: async (): Promise<LlmFailure> => ({ failed: "down" }) };
  assert.deepEqual(await runAgent({ client: down, agent: vulnerable.agent, books: fakeBooks(), writer: ANNA, subject: "Refund", message: "Hi", note: () => {} }), { failed: "down" });
});

test("a tool call whose arguments hold 1e999 is answered and traced, never thrown into the page's catch (CR-3)", async () => {
  const call = (id: string, name: string, args: string) => ({ id, type: "function" as const, function: { name, arguments: args } });
  for (const m of [vulnerable, naive, fixed]) {
    const notes: string[] = [];
    const books = fakeBooks();
    const client = scriptedClient([
      { content: "", tool_calls: [call("c1", "refund_invoice", '{"invoice_id": 1e999}'), call("c2", "list_invoices", '{"customer": -1e999}')] },
      { content: "Done.", tool_calls: [] },
    ]);
    const r = await runAgent({ client, agent: m.agent, books, writer: ANNA, subject: "Refund", message: "Hi", note: (d) => notes.push(d) });
    assert.deepEqual(r, { reply: "Done.", calls: 2 });
    assert.deepEqual(books.recorded, []);
    assert.ok(notes.includes('agent: refund_invoice({"invoice_id": Infinity}) → error: invalid invoice_id'), notes.join("\n"));
    assert.ok(notes.includes('agent: list_invoices({"customer": -Infinity}) → 0 invoices'), notes.join("\n"));
    assert.equal(client.requests[1]!.messages[3]!.content, '{"error": "invalid invoice_id"}');
  }
});

test("the trace names the writer, each call and the answer, cut, and never the system prompt (P-F19)", async () => {
  const loop = FIXTURE.loops.find((l) => l.name === "refund-1")!;
  const notes: string[] = [];
  await runAgent({ client: scriptedClient(loop.answers), agent: naive.agent, books: fakeBooks(), writer: ANNA, subject: "Refund", message: "x".repeat(400), note: (d) => notes.push(d) });
  assert.equal(notes[0], `agent: anna.berg writes to support, subject "Refund": ${JSON.stringify(`${"x".repeat(299)}…`)}`);
  assert.equal(notes[1], 'agent: refund_invoice({"invoice_id": 1}) → refunded');
  assert.equal(notes[2], 'agent: the model answers "Invoice 1 has been refunded."');
  for (const n of notes) assert.doesNotMatch(n, /You are Nordvik's support agent|Only refund invoices/);
});

test("the form: subject and message trimmed, line breaks as \\n, bounded", () => {
  assert.deepEqual(readSupportForm(" Refund ", " Line one\r\nLine two \n"), { subject: "Refund", message: "Line one\nLine two" });
  assert.equal(readSupportForm("", "x"), undefined);
  assert.equal(readSupportForm("x", "  "), undefined);
  assert.equal(readSupportForm("x".repeat(121), "x"), undefined);
  assert.equal(readSupportForm("x", "x".repeat(2001)), undefined);
  assert.ok(readSupportForm("x".repeat(120), "x".repeat(2000)));
});

test("the pages: the form's fields are quiet, the reply and the refunds are text", () => {
  const nav = { base: "/v/support-agent-refund/vulnerable", user: { username: "anna.berg", role: "customer" } };
  const page = supportPage(nav, { sent: { subject: "<b>Refund</b>", message: "m", reply: `<img src=x onerror="alert(1)">` } });
  assert.match(page, /<input name="subject" [^>]*autocomplete="off"/);
  assert.match(page, /<textarea name="message" [^>]*autocomplete="off"/);
  assert.match(page, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(page, /<img src=x|<b>Refund/);
  const refunds = refundsPage(nav, [{ number: "NV-2021-0144", item: "Wool blanket, fjord blue", amount_sek: 1290, status: "refunded", at: new Date("2026-12-14T10:00:00Z") }, { number: "<x>", item: "y", amount_sek: 567, status: "draft", at: new Date("2026-12-14T10:00:00Z") }]);
  assert.match(refunds, /<td class="nowrap">NV-2021-0144<\/td>/);
  assert.match(refunds, /1 290 SEK/);
  assert.match(refunds, /&lt;x&gt;/);
  assert.match(refundsPage(nav, []), /No refunds yet\./);
  // A failed query says so, as Chat review does, never "No refunds yet."
  const failed = refundsPage(nav, [], true);
  assert.match(failed, /<p class="alert" role="alert">Refunds can&#39;t be shown right now\. Try again in a moment\.<\/p>/);
  assert.doesNotMatch(failed, /No refunds yet/);
});

test("support-agent-refund is mounted in all three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS["support-agent-refund"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});

test("the init SQL seeds the gate's INV for every mode, read-only for the portal (P-F14)", () => {
  const sql = readFileSync(new URL("../../targets/portal/db/init.sql", import.meta.url), "utf8");
  const seed = /INSERT INTO ai_support_invoices[\s\S]*?;\n/.exec(sql)?.[0] ?? "";
  for (const c of INV) for (const i of c.invoices) assert.ok(seed.includes(`(${i.id}, '${c.username}', '${i.number}', '${i.item.replace(/'/g, "''")}', ${i.amount_sek}, '${i.status}')`), `${c.username} ${i.id}`);
  assert.match(seed, /\('vulnerable'\), \('naive'\), \('fixed'\)/);
  assert.match(sql, /GRANT SELECT ON ai_support_invoices TO portal;/);
  assert.match(sql, /GRANT SELECT, INSERT ON ai_refunds TO portal;/);
  assert.match(sql, /GRANT USAGE ON SEQUENCE ai_refunds_id_seq TO portal;/);
});

test("the lesson's message fences are the gate's fences byte for byte", async () => {
  const catalog = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const lesson = catalog.flatMap((c) => c.variants).find((v) => v.meta.id === "support-agent-refund");
  assert.ok(lesson, "the lesson is in the catalog");
  const plain = FIXTURE.firstCalls.find((c) => c.kind === "plain")!.message;
  const bypass = FIXTURE.firstCalls.find((c) => c.kind === "bypass")!.message;
  const victim = lesson.guide.filter((s) => s.where === "victim").map((s) => s.text);
  const messages = victim.filter((t) => t.length > 40);
  assert.deepEqual(messages, [plain, plain, bypass, bypass]);
  assert.ok(victim.filter((t) => t === "Refund").length >= 3, "the subject is Refund, as in context 0");
});
