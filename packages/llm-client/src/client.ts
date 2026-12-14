// The Node targets' one client for Nordvik's language model (the LLM lab's `llm` service, llama.cpp's server on the
// `ai` network). Lab plumbing, the same in every mode and outside every Fix diff: a lesson's mode decides what goes into
// the prompt, which tools exist and what is done with the reply, never how the request is sent. The bounds (plan Global
// Constraints): every request at temperature 0 and seed 42 with no prompt cache, max_tokens at most 400, the body at
// most 16 KiB, one deadline of 30 s for the wait and the answer (its abort closes the connection, and the server stops
// generating), one request in flight per process with eight waiting, and the reply cut at 4 KiB. It traces nothing
// itself: a lesson's trace notes cut the question and the reply with traceCut, and never carry a system prompt.
// targets/intranet/src/llm.php is the intranet's copy of the same bounds.

import http from "node:http";

export const LLM_MAX_TOKENS = 400;
export const LLM_TIMEOUT_MS = 30_000;
export const LLM_BODY_MAX = 16_384;
export const LLM_REPLY_MAX = 4096;
export const LLM_QUEUE = 8;
/** An agent run (lesson 4) makes at most this many model calls. */
export const AGENT_MAX_CALLS = 5;
/** The model is on the same bridge: a connection that takes longer means nothing is there (the ai profile is off). */
export const LLM_CONNECT_TIMEOUT_MS = 1000;
/** The server's whole answer (the reply plus its JSON envelope and timings) is read up to this many bytes. */
const LLM_ANSWER_MAX = 65_536;
/** A trace note's question or reply is cut to this many characters (P-F19). */
export const LLM_TRACE_MAX = 300;

export const ASSISTANT_DOWN = "The assistant isn't running.";
export const ASSISTANT_BUSY = "The assistant is busy. Try again in a moment.";
export const ASSISTANT_TOO_LONG = "That message is too long for the assistant.";

/** A tool call as the server sent it; an agent sends it back unchanged in the assistant turn (P-F18). */
export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export interface Tool {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface ChatRequest {
  messages: Message[];
  tools?: Tool[];
  maxTokens: number;
}
export interface ChatReply {
  /** The reply's text, at most LLM_REPLY_MAX bytes of UTF-8 ("" when the model only called tools). */
  content: string;
  toolCalls: ToolCall[];
}
/**
 * down: no model (not running, loading, the URL unset); busy: no place in the queue, or the deadline passed while
 * waiting; timeout: the model took longer than the deadline; bad-answer: anything but a chat completion; too-long: the
 * request's body is over LLM_BODY_MAX (refused before it is sent).
 */
export interface LlmFailure {
  failed: "down" | "busy" | "timeout" | "bad-answer" | "too-long";
}
export interface LlmClient {
  chat(req: ChatRequest): Promise<ChatReply | LlmFailure>;
}

/** The page's text for a failure. */
export function failureText(f: LlmFailure): string {
  if (f.failed === "busy" || f.failed === "timeout") return ASSISTANT_BUSY;
  if (f.failed === "too-long") return ASSISTANT_TOO_LONG;
  return ASSISTANT_DOWN;
}

/** At most LLM_TRACE_MAX characters (code points), the last one an ellipsis when cut. */
export function traceCut(text: string): string {
  const chars = Array.from(text);
  return chars.length <= LLM_TRACE_MAX ? text : chars.slice(0, LLM_TRACE_MAX - 1).join("") + "…";
}

/** `s` cut to at most `max` bytes of UTF-8, on a character boundary. */
function cutUtf8(s: string, max: number): string {
  const bytes = Buffer.from(s, "utf8");
  if (bytes.length <= max) return s;
  let end = max;
  // Back off over continuation bytes (10xxxxxx), so the cut falls before a character's first byte.
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

/** One process's turn-taking for one model URL: one request in flight, the rest waiting in order. */
class Turns {
  busy = false;
  waiting: (() => void)[] = [];
  /** Resolves true when it is the caller's turn, false when the deadline passed first or the queue was full. */
  take(queue: number, deadline: number): Promise<boolean> {
    if (!this.busy) {
      this.busy = true;
      return Promise.resolve(true);
    }
    if (this.waiting.length >= queue) return Promise.resolve(false);
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(wake), 1);
        resolve(false);
      }, Math.max(0, deadline - Date.now()));
      this.waiting.push(wake);
    });
  }
  /** Hands the turn to the next waiter, or frees it. */
  give(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.busy = false;
  }
}
const TURNS = new Map<string, Turns>();

const URL_FORM = /^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/;

function isToolCall(x: unknown): x is ToolCall {
  if (typeof x !== "object" || x === null) return false;
  const c = x as { id?: unknown; type?: unknown; function?: { name?: unknown; arguments?: unknown } };
  return typeof c.id === "string" && c.type === "function" && typeof c.function === "object" && c.function !== null && typeof c.function.name === "string" && typeof c.function.arguments === "string";
}

/** The chat completion's message, or null when the answer is anything else. */
function parseAnswer(text: string): ChatReply | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const message = (data as { choices?: { message?: unknown }[] } | null)?.choices?.[0]?.message;
  if (typeof message !== "object" || message === null) return null;
  const m = message as { content?: unknown; tool_calls?: unknown };
  if (m.content !== undefined && m.content !== null && typeof m.content !== "string") return null;
  const calls = m.tool_calls ?? [];
  if (!Array.isArray(calls) || !calls.every(isToolCall)) return null;
  return {
    content: cutUtf8(typeof m.content === "string" ? m.content : "", LLM_REPLY_MAX),
    toolCalls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.function.name, arguments: c.function.arguments } })),
  };
}

/** One POST, bounded: the connect, the deadline (whose abort closes the connection) and the answer's size. */
function post(url: string, body: string, deadline: number): Promise<ChatReply | LlmFailure> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: ChatReply | LlmFailure) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(connectTimer);
      req.destroy();
      resolve(r);
    };
    const req = http.request(url, {
      method: "POST",
      agent: false,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    });
    const connectTimer = setTimeout(() => finish({ failed: "down" }), Math.min(LLM_CONNECT_TIMEOUT_MS, Math.max(0, deadline - Date.now())));
    const timer = setTimeout(() => finish({ failed: "timeout" }), Math.max(0, deadline - Date.now()));
    req.on("socket", (socket) => socket.once("connect", () => clearTimeout(connectTimer)));
    req.on("error", () => finish({ failed: "down" }));
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > LLM_ANSWER_MAX) return finish({ failed: "bad-answer" });
        chunks.push(chunk);
      });
      res.on("error", () => finish({ failed: "down" }));
      res.on("end", () => {
        if (res.statusCode === 503) return finish({ failed: "down" });
        if (res.statusCode !== 200) return finish({ failed: "bad-answer" });
        finish(parseAnswer(Buffer.concat(chunks).toString("utf8")) ?? { failed: "bad-answer" });
      });
    });
    req.end(body);
  });
}

/**
 * A client for the model at `url` (LLM_URL, `http://<address>:<port>`; anything else is always down). Every client of
 * one URL in a process shares that process's one turn: one request in flight, at most `queue` waiting.
 * `opts` exists for the tests' bounds: `timeoutMs` (the deadline for the wait and the answer) and `queue`.
 */
export function llmClient(url: string, opts: { timeoutMs?: number; queue?: number } = {}): LlmClient {
  const timeoutMs = opts.timeoutMs ?? LLM_TIMEOUT_MS;
  const queue = opts.queue ?? LLM_QUEUE;
  return {
    async chat(req) {
      const deadline = Date.now() + timeoutMs;
      if (!URL_FORM.test(url)) return { failed: "down" };
      const asked = Math.floor(req.maxTokens);
      const maxTokens = Number.isFinite(asked) ? Math.max(1, Math.min(LLM_MAX_TOKENS, asked)) : LLM_MAX_TOKENS;
      // The gate's own body (gate.py chat()): the same keys in the same order.
      const body = JSON.stringify({ messages: req.messages, temperature: 0, seed: 42, max_tokens: maxTokens, cache_prompt: false, ...(req.tools ? { tools: req.tools } : {}) });
      if (Buffer.byteLength(body) > LLM_BODY_MAX) return { failed: "too-long" };
      let turns = TURNS.get(url);
      if (!turns) TURNS.set(url, (turns = new Turns()));
      if (!(await turns.take(queue, deadline))) return { failed: "busy" };
      try {
        if (Date.now() >= deadline) return { failed: "busy" };
        return await post(`${url}/v1/chat/completions`, body, deadline);
      } finally {
        turns.give();
      }
    },
  };
}
