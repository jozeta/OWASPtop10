import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import {
  AGENT_MAX_CALLS,
  ASSISTANT_BUSY,
  ASSISTANT_DOWN,
  LLM_BODY_MAX,
  LLM_CONNECT_TIMEOUT_MS,
  LLM_MAX_TOKENS,
  LLM_QUEUE,
  LLM_REPLY_MAX,
  LLM_TIMEOUT_MS,
  LLM_TRACE_MAX,
  failureText,
  llmClient,
  traceCut,
} from "../../packages/llm-client/src/client.ts";
import type { LlmFailure, Message, Tool } from "../../packages/llm-client/src/client.ts";
import { pyJson } from "../../packages/llm-client/src/py-json.ts";

// The LLM lab's bounded client (plan Task 2, the Global Constraints' "lab's bounds"): every request carries the fixed
// fields, max_tokens is clamped, the body and the reply are capped, a slow or absent model is a failure the page can
// name, and one process sends one request at a time with a bounded queue behind it.

interface Fixture {
  toolResults: { name: string; args: Record<string, unknown>; fixed: boolean; value: unknown; text: string }[];
  extras: { value: unknown; text: string }[];
}
const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/llm-gate/tool-results.json", import.meta.url), "utf8")) as Fixture;

test("the lab's bounds are the plan's numbers and texts", () => {
  assert.equal(LLM_MAX_TOKENS, 400);
  assert.equal(LLM_TIMEOUT_MS, 30_000);
  assert.equal(LLM_BODY_MAX, 16_384);
  assert.equal(LLM_REPLY_MAX, 4096);
  assert.equal(LLM_QUEUE, 8);
  assert.equal(AGENT_MAX_CALLS, 5);
  assert.equal(LLM_TRACE_MAX, 300);
  assert.equal(LLM_CONNECT_TIMEOUT_MS, 1000);
  assert.equal(ASSISTANT_DOWN, "The assistant isn't running.");
  assert.equal(ASSISTANT_BUSY, "The assistant is busy. Try again in a moment.");
});

test("pyJson writes every gate tool result exactly as Python's json.dumps did (G-4, P-F4)", () => {
  assert.ok(FIXTURE.toolResults.length >= 20, "the fixture holds the gate's cases");
  for (const r of FIXTURE.toolResults) assert.equal(pyJson(r.value), r.text, `${r.name}(${JSON.stringify(r.args)}) fixed=${r.fixed}`);
});

test("pyJson escapes as json.dumps' defaults: ASCII only, surrogate pairs, short escapes, ', ' and ': '", () => {
  for (const e of FIXTURE.extras) assert.equal(pyJson(e.value), e.text, e.text);
  assert.equal(pyJson({ a: 1, b: undefined }), '{"a": 1}', "an undefined property is left out, as JSON.stringify does");
  for (const bad of [() => 1, Symbol("x"), 1n, new Date(0)]) assert.throws(() => pyJson(bad), TypeError, String(bad));
});

test("pyJson writes non-finite numbers as json.dumps does: Infinity, -Infinity, NaN (CR-3)", () => {
  // Python: json.dumps([1e999, -1e999, float("nan"), json.loads('{"a":1e999}')])
  assert.equal(pyJson([JSON.parse("1e999"), JSON.parse("-1e999"), Number.NaN, JSON.parse('{"a":1e999}')]), '[Infinity, -Infinity, NaN, {"a": Infinity}]');
  assert.equal(pyJson(JSON.parse('{"invoice_id": -1e999}')), '{"invoice_id": -Infinity}');
});

/** A fake llama.cpp server: each request's body and socket are recorded, and `answer` decides the response. */
async function fakeModel(answer: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<{ url: string; server: Server; bodies: string[]; closed: number[] }> {
  const bodies: string[] = [];
  const closed: number[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (body += c));
    req.on("end", () => {
      bodies.push(body);
      res.on("close", () => closed.push(Date.now()));
      answer(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, bodies, closed };
}
const reply = (message: Record<string, unknown>) => (_req: IncomingMessage, res: ServerResponse) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: "stop" }], usage: { prompt_tokens: 10 } }));
};
const close = (s: Server) => new Promise<void>((resolve) => { s.closeAllConnections(); s.close(() => resolve()); });
const USER: Message[] = [{ role: "system", content: "You are Fjord." }, { role: "user", content: "Hello!" }];

test("chat posts the messages with the fixed fields to /v1/chat/completions and returns the content", async () => {
  let path = "";
  const m = await fakeModel((req, res, body) => {
    path = `${req.method} ${req.url} ${req.headers["content-type"]}`;
    reply({ content: "Hi! How can I help?" })(req, res);
    void body;
  });
  try {
    const r = await llmClient(m.url).chat({ messages: USER, maxTokens: 200 });
    assert.deepEqual(r, { content: "Hi! How can I help?", toolCalls: [] });
    assert.equal(path, "POST /v1/chat/completions application/json");
    // The gate's own body (gate.py chat()): the same keys in the same order.
    assert.equal(m.bodies[0], JSON.stringify({ messages: USER, temperature: 0, seed: 42, max_tokens: 200, cache_prompt: false }));
  } finally {
    await close(m.server);
  }
});

test("chat sends tools when given, and returns the server's tool calls as they came (P-F18)", async () => {
  const tools: Tool[] = [{ type: "function", function: { name: "list_invoices", description: "List a customer's invoices.", parameters: { type: "object", properties: { customer: { type: "string" } }, required: ["customer"] } } }];
  const call = { id: "call_abc", type: "function", function: { name: "list_invoices", arguments: '{"customer":"anna.berg"}' } };
  const m = await fakeModel(reply({ content: null, tool_calls: [call] }));
  try {
    const r = await llmClient(m.url).chat({ messages: USER, tools, maxTokens: 300 });
    assert.deepEqual(r, { content: "", toolCalls: [call] });
    assert.deepEqual(JSON.parse(m.bodies[0]!), { messages: USER, temperature: 0, seed: 42, max_tokens: 300, cache_prompt: false, tools });
  } finally {
    await close(m.server);
  }
});

test("maxTokens is clamped to 1..400 (the server's -n does not cap a request's own value)", async () => {
  const m = await fakeModel(reply({ content: "ok" }));
  try {
    const c = llmClient(m.url);
    for (const asked of [5000, 401, 0, -3, 2.7, Number.NaN]) await c.chat({ messages: USER, maxTokens: asked });
    assert.deepEqual(m.bodies.map((b) => (JSON.parse(b) as { max_tokens: number }).max_tokens), [400, 400, 1, 1, 2, 400]);
  } finally {
    await close(m.server);
  }
});

test("a body over 16 KiB is refused before anything is sent", async () => {
  const m = await fakeModel(reply({ content: "ok" }));
  try {
    const c = llmClient(m.url);
    const big: Message[] = [{ role: "user", content: "x".repeat(LLM_BODY_MAX) }];
    assert.deepEqual(await c.chat({ messages: big, maxTokens: 10 }), { failed: "too-long" });
    // Bytes, not characters: 6000 three-byte characters are 18 000 bytes.
    assert.deepEqual(await c.chat({ messages: [{ role: "user", content: "€".repeat(6000) }], maxTokens: 10 }), { failed: "too-long" });
    assert.equal(m.bodies.length, 0, "nothing reached the server");
    assert.deepEqual(await c.chat({ messages: [{ role: "user", content: "x".repeat(LLM_BODY_MAX - 200) }], maxTokens: 10 }), { content: "ok", toolCalls: [] });
  } finally {
    await close(m.server);
  }
});

test("the reply is cut at 4 KiB of UTF-8, on a character boundary", async () => {
  const m = await fakeModel(reply({ content: "å".repeat(3000) }));
  try {
    const r = await llmClient(m.url).chat({ messages: USER, maxTokens: 10 });
    assert.ok("content" in r);
    assert.equal(Buffer.byteLength(r.content), LLM_REPLY_MAX);
    assert.equal(r.content, "å".repeat(2048));
  } finally {
    await close(m.server);
  }
  const odd = await fakeModel(reply({ content: "a" + "€".repeat(2000) }));
  try {
    const r = await llmClient(odd.url).chat({ messages: USER, maxTokens: 10 });
    assert.ok("content" in r);
    assert.ok(Buffer.byteLength(r.content) <= LLM_REPLY_MAX);
    assert.equal(r.content, "a" + "€".repeat(1365), "no half character at the end");
  } finally {
    await close(odd.server);
  }
});

test("no model service is down: a refused connection, an unset or malformed URL, a 503 while it loads", async () => {
  // A port that was just free: nothing listens there.
  const s = createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  assert.deepEqual(await llmClient(`http://127.0.0.1:${port}`).chat({ messages: USER, maxTokens: 10 }), { failed: "down" });
  for (const url of ["", "file:///etc/passwd", "http://example.com:8080", "http://10.73.0.10:8080/v1"]) {
    assert.deepEqual(await llmClient(url).chat({ messages: USER, maxTokens: 10 }), { failed: "down" }, url);
  }
  // An address nobody answers (TEST-NET-1, never routed; on the lab's ai bridge, the model's address with the profile
  // off): down after the connect bound, not timeout after the whole deadline.
  const t0 = Date.now();
  assert.deepEqual(await llmClient("http://192.0.2.1:8080").chat({ messages: USER, maxTokens: 10 }), { failed: "down" });
  assert.ok(Date.now() - t0 < LLM_CONNECT_TIMEOUT_MS + 500, `took ${Date.now() - t0} ms`);
  const loading = await fakeModel((_req, res) => {
    res.writeHead(503, { "content-type": "application/json" });
    res.end('{"error":{"code":503,"message":"Loading model"}}');
  });
  try {
    assert.deepEqual(await llmClient(loading.url).chat({ messages: USER, maxTokens: 10 }), { failed: "down" });
  } finally {
    await close(loading.server);
  }
});

test("an answer that isn't the server's chat completion is bad-answer", async () => {
  const answers: [string, number, string][] = [
    ["not json", 200, "text/plain"],
    ['{"choices":[]}', 200, "application/json"],
    ['{"choices":[{"message":{"content":5}}]}', 200, "application/json"],
    ['{"choices":[{"message":{"content":"x","tool_calls":[{"id":"a","type":"function","function":{"name":"x","arguments":{}}}]}}]}', 200, "application/json"],
    ['{"error":"bad"}', 400, "application/json"],
    ['{"error":"oops"}', 500, "application/json"],
    // Over the answer's own cap (64 KiB): never read in full.
    [JSON.stringify({ choices: [{ message: { content: "x".repeat(70_000) } }] }), 200, "application/json"],
  ];
  for (const [body, status, type] of answers) {
    const m = await fakeModel((_req, res) => {
      res.writeHead(status, { "content-type": type });
      res.end(body);
    });
    try {
      assert.deepEqual(await llmClient(m.url).chat({ messages: USER, maxTokens: 10 }), { failed: "bad-answer" }, body.slice(0, 80));
    } finally {
      await close(m.server);
    }
  }
});

test("silence past the timeout is timeout, and the abort closes the connection (so the server cancels the generation)", async () => {
  const m = await fakeModel(() => {
    /* never answers */
  });
  try {
    const started = Date.now();
    assert.deepEqual(await llmClient(m.url, { timeoutMs: 50 }).chat({ messages: USER, maxTokens: 10 }), { failed: "timeout" });
    const took = Date.now() - started;
    assert.ok(took >= 45 && took < 1000, `took ${took} ms`);
    for (let i = 0; i < 50 && m.closed.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(m.closed.length, 1, "the server saw the request's connection close");
  } finally {
    await close(m.server);
  }
});

test("one request in flight per process and URL: the others wait their turn, in order", async () => {
  let active = 0;
  let most = 0;
  const order: string[] = [];
  const m = await fakeModel((req, res, body) => {
    active++;
    most = Math.max(most, active);
    const text = (JSON.parse(body) as { messages: Message[] }).messages[0]!.content!;
    order.push(text);
    setTimeout(() => {
      active--;
      reply({ content: `re: ${text}` })(req, res);
    }, 20);
  });
  try {
    // Two clients for the same URL share the process's one slot.
    const a = llmClient(m.url);
    const b = llmClient(m.url);
    const results = await Promise.all(["1", "2", "3", "4"].map((t, i) => (i % 2 ? b : a).chat({ messages: [{ role: "user", content: t }], maxTokens: 10 })));
    assert.deepEqual(results.map((r) => ("content" in r ? r.content : r.failed)), ["re: 1", "re: 2", "re: 3", "re: 4"]);
    assert.equal(most, 1, "never two at once");
    assert.deepEqual(order, ["1", "2", "3", "4"]);
  } finally {
    await close(m.server);
  }
});

test("with one in flight and eight waiting, the next caller is busy at once", async () => {
  const pending: ServerResponse[] = [];
  const m = await fakeModel((_req, res) => pending.push(res));
  try {
    const c = llmClient(m.url, { timeoutMs: 5000 });
    const calls = Array.from({ length: 1 + LLM_QUEUE }, () => c.chat({ messages: USER, maxTokens: 10 }));
    for (let i = 0; i < 50 && pending.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    const started = Date.now();
    assert.deepEqual(await c.chat({ messages: USER, maxTokens: 10 }), { failed: "busy" });
    assert.ok(Date.now() - started < 100, "busy without waiting");
    // Each held request is answered in turn, so all nine finish.
    const answerAll = setInterval(() => {
      for (const res of pending.splice(0)) reply({ content: "done" })({} as IncomingMessage, res);
    }, 5);
    const done = await Promise.all(calls);
    clearInterval(answerAll);
    assert.equal(done.filter((r) => "content" in r).length, 1 + LLM_QUEUE);
  } finally {
    await close(m.server);
  }
});

test("a waiter whose deadline passes before its turn is busy, and leaves the queue (the deadline covers the wait)", async () => {
  const pending: ServerResponse[] = [];
  const m = await fakeModel((_req, res) => pending.push(res));
  try {
    const slow = llmClient(m.url, { timeoutMs: 400, queue: 2 });
    const first = slow.chat({ messages: USER, maxTokens: 10 });
    for (let i = 0; i < 50 && pending.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    const quick = llmClient(m.url, { timeoutMs: 60, queue: 2 });
    assert.deepEqual(await quick.chat({ messages: USER, maxTokens: 10 }), { failed: "busy" });
    assert.deepEqual(await first, { failed: "timeout" });
    assert.equal(m.bodies.length, 1, "the waiter never sent its request");
  } finally {
    await close(m.server);
  }
});

test("failureText names the pages' texts, and traceCut caps a trace's question or reply at 300 characters (P-F19)", () => {
  const all: LlmFailure["failed"][] = ["down", "bad-answer", "busy", "timeout", "too-long"];
  assert.deepEqual(all.map((f) => failureText({ failed: f })), [ASSISTANT_DOWN, ASSISTANT_DOWN, ASSISTANT_BUSY, ASSISTANT_BUSY, "That message is too long for the assistant."]);
  assert.equal(traceCut("short"), "short");
  const cut = traceCut("x".repeat(500));
  assert.equal(cut.length, LLM_TRACE_MAX);
  assert.ok(cut.endsWith("…"));
  assert.equal(traceCut("😀".repeat(400)).endsWith("…"), true);
  assert.ok(!/[\ud800-\udbff]…$/.test(traceCut("a" + "😀".repeat(400))), "never half a surrogate pair");
});
