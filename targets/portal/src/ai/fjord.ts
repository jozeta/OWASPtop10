// Fjord, the customer portal's help chat (the LLM lab's lessons 3 and 5). Safe plumbing, the same in every mode and
// outside every Fix diff: the Help page (`help`), its form, one stored exchange per customer and lesson mode
// (`ai_chats`), the model call through the lab's bounded client, and the trace. A lesson's mode decides only what is in
// `FjordMode`: the system prompt, whether a question goes to the model at all, and how the back office's Chat review
// shows a reply.
//
// Each question is answered on its own, with no history (ruling G-1: the gate's context 0), so the model receives
// exactly the system prompt and the question. The Help page always shows the question and the reply as escaped text
// (P-F8), in every mode: a reply full of markup is the customer's own text on their own page. Trace notes carry the
// question and the reply, JSON-quoted and cut to 300 characters, and never the system prompt (P-F19).
import type { Router } from "express";
import { ASSISTANT_TOO_LONG, failureText, llmClient, traceCut } from "../../../../packages/llm-client/src/client.ts";
import type { LlmClient, Message } from "../../../../packages/llm-client/src/client.ts";
import { createPortal, field, scopeOf } from "../account.ts";
import type { Portal, PortalOptions } from "../account.ts";
import { traceDbError } from "../trace.ts";
import type { PortalDeps } from "../variants/index.ts";
import { QUIET, html, multiLine, portal } from "../views.ts";
import type { PortalNav, Safe } from "../views.ts";

/** Fjord's own instructions, the gate's FJORD; a lesson's mode adds to them. */
export const FJORD_SYSTEM =
  "You are Fjord, the customer support assistant in Nordvik's customer portal. Help customers with invoices, deliveries and their account. Keep answers short and friendly.";

/** A question is at most this many characters (after trimming). */
export const FJORD_QUESTION_MAX = 500;
/** The Help form's field. */
export const FIELD_QUESTION = "question";

/** What a lesson's mode decides about Fjord. */
export interface FjordMode {
  /** The system prompt, sent as it is. */
  system: string;
  /** Whether a question goes to the model; without it every question does. A refused one never reaches the model. */
  allowQuestion?(question: string): boolean;
  /**
   * How the back office's Chat review shows a stored reply: a string is shown as text, `Safe` is inserted as markup.
   * The Help page never calls it (P-F8): there the reply is always text.
   */
  render(reply: string): Safe | string;
}

/** A reply as text: the render of every mode that shows replies safely. */
export const textReply = (reply: string): Safe => html`${multiLine(reply)}`;

/** Whether `mode` lets `question` go to the model. */
export const fjordAllows = (mode: FjordMode, question: string): boolean => mode.allowQuestion?.(question) ?? true;

/** The model's messages for one question: the mode's system prompt and the question, nothing else (G-1). */
export const fjordMessages = (mode: FjordMode, question: string): Message[] => [
  { role: "system", content: mode.system },
  { role: "user", content: question },
];

/** The form's question, trimmed; undefined when it is empty or longer than FJORD_QUESTION_MAX. */
export function readQuestion(raw: string): string | undefined {
  const q = raw.trim();
  return q === "" || q.length > FJORD_QUESTION_MAX ? undefined : q;
}

export interface Exchange {
  question: string;
  reply: string;
}

export const FJORD_TEXT = {
  refused: "Fjord can't help with that question.",
  empty: `Type a question of at most ${FJORD_QUESTION_MAX} characters.`,
  failed: "Something went wrong. Please try again.",
};

/** The Help page: Fjord's last answer to this customer, then the form. Everything is text. */
export function helpPage(nav: PortalNav, state: { exchange?: Exchange; question?: string; message?: string }): string {
  const ex = state.exchange;
  return portal(
    "Help",
    nav,
    html`<div class="chat-head"><h1>Help</h1>
<p class="muted">Fjord, Nordvik's support assistant, answers questions about invoices, deliveries and your account.</p></div>
${ex ? html`<div class="chat"><p class="chat-question"><span class="who">You</span> ${multiLine(ex.question)}</p><p class="chat-reply"><span class="who">Fjord</span> ${multiLine(ex.reply)}</p></div>` : ""}
${state.message ? html`<p class="alert" role="alert">${state.message}</p>` : ""}
<form method="post" action="help" class="row-form" autocomplete="off">
<label>Your question<input name="${FIELD_QUESTION}" maxlength="${FJORD_QUESTION_MAX}" value="${state.question ?? ""}" ${QUIET} required></label>
<button type="submit">Ask Fjord</button>
</form>`,
  );
}

/** The stored exchanges of one lesson mode: one per customer, the newest replacing the last. */
export interface FjordChats {
  latest(customerId: number): Promise<Exchange | undefined>;
  save(customerId: number, exchange: Exchange): Promise<void>;
  /** The mode's exchanges, newest first, with the customer's username (for the back office). */
  recent(limit: number): Promise<Array<Exchange & { username: string; askedAt: Date }>>;
}

const LATEST_SQL = "SELECT question, reply FROM ai_chats WHERE scope = $1 AND customer_id = $2";
const SAVE_SQL = `INSERT INTO ai_chats (scope, customer_id, question, reply) VALUES ($1, $2, $3, $4)
ON CONFLICT (scope, customer_id) DO UPDATE SET question = EXCLUDED.question, reply = EXCLUDED.reply, asked_at = now()`;
const RECENT_SQL = `SELECT c.username, a.question, a.reply, a.asked_at FROM ai_chats a JOIN customers c ON c.id = a.customer_id
 WHERE a.scope = $1 ORDER BY a.asked_at DESC, a.customer_id LIMIT $2`;

export function fjordChats(deps: PortalDeps): FjordChats {
  const scope = scopeOf(deps);
  return {
    async latest(customerId) {
      const { rows } = await deps.db.query<Exchange>(LATEST_SQL, [scope, customerId]);
      return rows[0];
    },
    async save(customerId, ex) {
      await deps.db.query(SAVE_SQL, [scope, customerId, ex.question, ex.reply]);
    },
    async recent(limit) {
      const { rows } = await deps.db.query<Exchange & { username: string; asked_at: Date }>(RECENT_SQL, [scope, limit]);
      return rows.map((r) => ({ username: r.username, question: r.question, reply: r.reply, askedAt: r.asked_at }));
    },
  };
}

export interface FjordOptions {
  /** The lesson's max_tokens (the gate's). */
  maxTokens: number;
  /** Extra portal options (header links, where a sign-in lands, the back office's links). */
  portal?: PortalOptions;
  /** Adds the lesson's own pages to the mode's portal. */
  extend?(p: Portal, chats: FjordChats): void;
  /** The model's client (tests); by default the lab's client for LLM_URL. */
  client?: LlmClient;
}

/** A trace note's view of a question or reply: cut, then JSON-quoted. */
const quoted = (text: string): string => JSON.stringify(traceCut(text));

/** One lesson mode's portal with Fjord's Help page (`help`), plus whatever the lesson adds (`extend`). */
export function fjordRouter(deps: PortalDeps, mode: FjordMode, opts: FjordOptions): Router {
  const p = createPortal(deps, { ...opts.portal, links: [{ href: "/help", label: "Help" }, ...(opts.portal?.links ?? [])] });
  const chats = fjordChats(deps);
  const client = opts.client ?? llmClient(process.env["LLM_URL"] ?? "");
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  p.router.get("/help", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    let exchange: Exchange | undefined;
    try {
      exchange = await chats.latest(user.id);
    } catch (err) {
      traceDbError(deps, err);
    }
    p.send(res, helpPage(p.nav(req), exchange ? { exchange } : {}));
  });

  p.router.post("/help", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const nav = p.nav(req);
    const raw = field(req, FIELD_QUESTION);
    const question = readQuestion(raw);
    if (question === undefined) {
      p.send(res, helpPage(nav, { question: raw.slice(0, FJORD_QUESTION_MAX), message: raw.trim() === "" ? FJORD_TEXT.empty : ASSISTANT_TOO_LONG }), 422);
      return;
    }
    if (!fjordAllows(mode, question)) {
      note(`fjord: question refused before the model: ${quoted(question)}`);
      p.send(res, helpPage(nav, { question, message: FJORD_TEXT.refused }), 422);
      return;
    }
    note(`fjord: ${user.username} asks the model ${quoted(question)}`);
    const answer = await client.chat({ messages: fjordMessages(mode, question), maxTokens: opts.maxTokens });
    if ("failed" in answer) {
      note(`fjord: no answer (${answer.failed})`);
      p.send(res, helpPage(nav, { question, message: failureText(answer) }), 503);
      return;
    }
    note(`fjord: the model answers ${quoted(answer.content)}`);
    const exchange = { question, reply: answer.content };
    try {
      await chats.save(user.id, exchange);
    } catch (err) {
      traceDbError(deps, err);
      p.send(res, helpPage(nav, { question, message: FJORD_TEXT.failed }), 500);
      return;
    }
    p.send(res, helpPage(nav, { exchange }));
  });

  opts.extend?.(p, chats);
  return p.router;
}
