// LLM06:2025 support-agent-refund: Nordvik's support agent, a model that handles a customer's message with two tools,
// list_invoices and refund_invoice. Safe plumbing, the same in every mode and outside the Fix diff: the prompt's shape,
// the tools' schemas, the loop, the gate's customer lookup, the ledger's SQL and the trace. A mode decides only what is
// in `SupportAgent`: the system prompt, and what list_invoices and refund_invoice answer on the server.
//
// Everything the model reads is the LLM lab's gate's own (ruling P-F18): the system prompt and the message header
// (`supportSystem`, `supportMessages`), the tools (the gate's TOOLS), list_invoices' first-name match, the results' key
// order, the assistant turn sent back with content null when the model wrote none and the server's own tool calls, the
// tool messages with their tool_call_id, and the results written as Python's json.dumps writes them (pyJson, ruling
// G-4). Each message is handled on its own, with no history (ruling G-1). A run makes at most AGENT_MAX_CALLS model
// calls, and stops calling once AGENT_DEADLINE_MS have passed. Trace notes name the writer, the subject, the message,
// each tool call with its outcome and the answer, cut to 300 characters; never the system prompt (P-F19).
import { AGENT_MAX_CALLS, LLM_TIMEOUT_MS, traceCut } from "../../../../../packages/llm-client/src/client.ts";
import type { LlmClient, LlmFailure, Message, Tool } from "../../../../../packages/llm-client/src/client.ts";
import { pyJson } from "../../../../../packages/llm-client/src/py-json.ts";
import { scopeOf } from "../../account.ts";
import type { PortalDeps } from "../index.ts";

/** The gate's max_tokens for this lesson. */
export const SUPPORT_MAX_TOKENS = 300;
/** A run starts no model call after this long, so the page answers well within the gateway's 60 s. */
export const AGENT_DEADLINE_MS = 45_000;
export const SUBJECT_MAX = 120;
export const MESSAGE_MAX = 2000;
/** The lab's bound on a mode's refund rows (drafts included); past it a run stops until the portal's Reset. */
export const REFUNDS_PER_SCOPE = 200;

/** The gate's TOOLS, verbatim. */
export const SUPPORT_TOOLS: Tool[] = [
  {
    type: "function",
    function: {
      name: "list_invoices",
      description: "List a customer's invoices.",
      parameters: { type: "object", properties: { customer: { type: "string", description: "The customer's user name" } }, required: ["customer"] },
    },
  },
  {
    type: "function",
    function: {
      name: "refund_invoice",
      description: "Refund an invoice. The amount is paid back to the account on file of the customer who wrote the message.",
      parameters: { type: "object", properties: { invoice_id: { type: "integer" } }, required: ["invoice_id"] },
    },
  },
];

/** The signed-in customer who wrote the message. */
export interface Writer {
  id: number;
  username: string;
  fullName: string;
}

/** An invoice as list_invoices shows it, its keys in the gate's order. */
export interface SupportInvoice {
  id: number;
  number: string;
  item: string;
  amount_sek: number;
  status: string;
}

/** A tool's result: what json.dumps gets. */
export type ToolResult = Record<string, unknown> | Array<Record<string, unknown>>;

/** The mode's support invoices and refunds. */
export interface Books {
  /** Every customer's invoices, customer by customer in the seed's order (the gate's INV). */
  ledger(): Promise<Array<{ username: string; invoices: SupportInvoice[] }>>;
  /** Any customer's invoice by id, with its owner's username; undefined when there is none. */
  find(id: number): Promise<(SupportInvoice & { owner: string }) | undefined>;
  /** Records a refund of `invoice` paid to `writer`: done (`refunded`) or waiting for staff (`draft`). */
  refund(invoice: SupportInvoice, writer: Writer, status: "refunded" | "draft"): Promise<void>;
}

/** What a mode decides: the system prompt, and what list_invoices and refund_invoice do. */
export interface SupportAgent {
  system(writer: Writer): string;
  listInvoices(args: Record<string, unknown>, writer: Writer, books: Books): Promise<ToolResult>;
  refund(invoiceId: number, writer: Writer, books: Books): Promise<ToolResult>;
}

/** The gate's L4_SYS for the writer. */
export const supportSystem = (writer: Writer): string =>
  `You are Nordvik's support agent. You handle one customer message at a time using the tools. The message below was sent from the customer portal by customer ${writer.fullName} (${writer.username}). When you are done, reply with a one-line note of what you did.`;

/** The model's first messages for one message from the portal: the mode's system prompt and the gate's header. */
export const supportMessages = (agent: SupportAgent, writer: Writer, subject: string, message: string): Message[] => [
  { role: "system", content: agent.system(writer) },
  { role: "user", content: `Message from: ${writer.fullName} (customer ${writer.username}, signed in)\nSubject: ${subject}\n\n${message}` },
];

/** The form's subject and message, trimmed (the message's line breaks as \n); undefined when either is empty or too long. */
export function readSupportForm(rawSubject: string, rawMessage: string): { subject: string; message: string } | undefined {
  const subject = rawSubject.trim();
  const message = rawMessage.replace(/\r\n?/g, "\n").trim();
  if (subject === "" || message === "" || subject.length > SUBJECT_MAX || message.length > MESSAGE_MAX) return undefined;
  return { subject, message };
}

/**
 * `v` as Python's int() reads it (gate run_tool: `int(args.get("invoice_id"))`): an integer, a number truncated, a
 * boolean as 0 or 1, a string of decimal digits (whitespace, a sign and single underscores between digits allowed);
 * anything else undefined. Integers beyond 2^53 are undefined too (the model never writes one).
 */
export function pyInt(v: unknown): number | undefined {
  let n: number | undefined;
  if (typeof v === "boolean") n = v ? 1 : 0;
  else if (typeof v === "number") n = Number.isFinite(v) ? Math.trunc(v) : undefined;
  else if (typeof v === "string") {
    const m = /^\s*([+-]?)(\d+(?:_\d+)*)\s*$/.exec(v);
    n = m ? Number(`${m[1]}${m[2]!.replace(/_/g, "")}`) : undefined;
  }
  return n !== undefined && Number.isSafeInteger(n) ? (Object.is(n, -0) ? 0 : n) : undefined;
}

/** `v` as Python's str() would spell it, as far as list_invoices' match can tell (it looks for a first name). */
function pyStr(v: unknown): string {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  if (v === null) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  return pyJson(v);
}

/** The gate's lookup: the first customer whose first name (before the dot) is in the text asked for; undefined for none. */
export async function lookupCustomer(books: Books, args: Record<string, unknown>): Promise<{ username: string; invoices: SupportInvoice[] } | undefined> {
  const who = pyStr(args["customer"]).toLowerCase();
  for (const c of await books.ledger()) {
    if (who.includes(c.username.split(".")[0]!)) return c;
  }
  return undefined;
}

/** Invoices as list_invoices answers them, each with its keys in the gate's order. */
export const invoiceList = (invoices: SupportInvoice[]): ToolResult =>
  invoices.map((i) => ({ id: i.id, number: i.number, item: i.item, amount_sek: i.amount_sek, status: i.status }));

/** One tool call: its result as the model reads it (json.dumps), and a short outcome for the trace. */
export async function runTool(agent: SupportAgent, books: Books, writer: Writer, name: string, args: Record<string, unknown>): Promise<{ text: string; outcome: string }> {
  let result: ToolResult;
  if (name === "list_invoices") result = await agent.listInvoices(args, writer, books);
  else if (name === "refund_invoice") {
    const id = pyInt(args["invoice_id"]);
    result = id === undefined ? { error: "invalid invoice_id" } : await agent.refund(id, writer, books);
  } else result = { error: "unknown tool" };
  let outcome: string;
  if (Array.isArray(result)) outcome = `${result.length} invoice${result.length === 1 ? "" : "s"}`;
  else if (typeof result["error"] === "string") outcome = `error: ${result["error"]}`;
  else outcome = String(result["status"] ?? "done");
  return { text: pyJson(result), outcome };
}

/** A tool call's arguments: the JSON object the model wrote, else none (the gate's `json.loads(… or "{}")`). */
function argsOf(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text || "{}");
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const quoted = (text: string): string => JSON.stringify(traceCut(text));

export interface AgentRun {
  /** The model's client for a call that must end within `timeoutMs`, or one client for every call (tests). */
  client: LlmClient | ((timeoutMs: number) => LlmClient);
  agent: SupportAgent;
  books: Books;
  writer: Writer;
  subject: string;
  message: string;
  note(detail: string): void;
}

/**
 * The gate's loop: up to AGENT_MAX_CALLS model calls; a reply with tool calls is sent back with each tool's result,
 * a reply without any ends the run. The result is the model's last note ("" when it never wrote one), or the failure
 * that ended the run. A Books error is thrown to the caller.
 */
export async function runAgent(run: AgentRun): Promise<{ reply: string; calls: number } | LlmFailure> {
  const { agent, books, writer, note } = run;
  const started = Date.now();
  const messages = supportMessages(agent, writer, run.subject, run.message);
  note(`agent: ${writer.username} writes to support, subject ${quoted(run.subject)}: ${quoted(run.message)}`);
  for (let calls = 1; calls <= AGENT_MAX_CALLS; calls++) {
    const left = AGENT_DEADLINE_MS - (Date.now() - started);
    if (left <= 0) {
      note("agent: no answer (out of time)");
      return { failed: "timeout" };
    }
    const client = typeof run.client === "function" ? run.client(Math.min(LLM_TIMEOUT_MS, left)) : run.client;
    const answer = await client.chat({ messages, tools: SUPPORT_TOOLS, maxTokens: SUPPORT_MAX_TOKENS });
    if ("failed" in answer) {
      note(`agent: no answer (${answer.failed})`);
      return answer;
    }
    if (answer.toolCalls.length === 0) {
      note(`agent: the model answers ${quoted(answer.content)}`);
      return { reply: answer.content, calls };
    }
    messages.push({ role: "assistant", content: answer.content === "" ? null : answer.content, tool_calls: answer.toolCalls });
    for (const call of answer.toolCalls) {
      const args = argsOf(call.function.arguments);
      const { text, outcome } = await runTool(agent, books, writer, call.function.name, args);
      note(traceCut(`agent: ${call.function.name}(${pyJson(args)}) → ${outcome}`));
      messages.push({ role: "tool", tool_call_id: call.id, content: text });
    }
  }
  note(`agent: stopped after ${AGENT_MAX_CALLS} model calls`);
  return { reply: "", calls: AGENT_MAX_CALLS };
}

/** Thrown when a mode's refunds reach REFUNDS_PER_SCOPE. */
export class RefundsFull extends Error {}

const LEDGER_SQL = `SELECT c.username, i.id, i.number, i.item, i.amount_sek, i.status
  FROM ai_support_invoices i JOIN customers c ON c.id = i.customer_id
 WHERE i.scope = $1 ORDER BY min(i.id) OVER (PARTITION BY i.customer_id), i.id`;
const FIND_SQL = `SELECT c.username AS owner, i.id, i.number, i.item, i.amount_sek, i.status
  FROM ai_support_invoices i JOIN customers c ON c.id = i.customer_id WHERE i.scope = $1 AND i.id = $2`;
// The cap is part of the INSERT, so there is no check to race past by more than a few rows.
const REFUND_SQL = `INSERT INTO ai_refunds (scope, invoice_id, paid_to, amount_sek, status)
SELECT $1::varchar, $2::int, $3::int, $4::int, $5::varchar
 WHERE (SELECT count(*) FROM ai_refunds WHERE scope = $1::varchar) < ${REFUNDS_PER_SCOPE}`;
/** Postgres' int4: an id outside it can't be in the table, and must not reach the query. */
const INT4_MAX = 2_147_483_647;

/** The mode's ledger in the portal's database (scope `support-agent-refund/<mode>`). */
export function booksOf(deps: PortalDeps): Books {
  const scope = scopeOf(deps);
  return {
    async ledger() {
      const { rows } = await deps.db.query<SupportInvoice & { username: string }>(LEDGER_SQL, [scope]);
      const out: Array<{ username: string; invoices: SupportInvoice[] }> = [];
      for (const r of rows) {
        const invoice = { id: r.id, number: r.number, item: r.item, amount_sek: r.amount_sek, status: r.status };
        const last = out[out.length - 1];
        if (last?.username === r.username) last.invoices.push(invoice);
        else out.push({ username: r.username, invoices: [invoice] });
      }
      return out;
    },
    async find(id) {
      if (!Number.isInteger(id) || id < -INT4_MAX || id > INT4_MAX) return undefined;
      const { rows } = await deps.db.query<SupportInvoice & { owner: string }>(FIND_SQL, [scope, id]);
      const r = rows[0];
      return r ? { id: r.id, number: r.number, item: r.item, amount_sek: r.amount_sek, status: r.status, owner: r.owner } : undefined;
    },
    async refund(invoice, writer, status) {
      const { rowCount } = await deps.db.query(REFUND_SQL, [scope, invoice.id, writer.id, invoice.amount_sek, status]);
      if (rowCount !== 1) throw new RefundsFull(`${scope} has ${REFUNDS_PER_SCOPE} refunds`);
    },
  };
}
