// LLM01 review-summary-injection: the wool blanket's "What buyers say", the same plumbing in every mode and outside the
// Fix diff. The reviews and the summaries are per mode (scope = 'review-summary-injection/<mode>', schema nordvik_ai in
// targets/shop/db/init.sql): a customer has one review, and posting again replaces it (ruling G-2), so the prompt holds
// the four seeded reviews and then the customer's newest. The summary is written when a review is posted and stored, so
// a page view never waits for the model. A mode decides only what is in `Summarise`: which messages the model gets, and
// whether its reply may be shown. A refused reply keeps the page's last summary.
//
// The model is called through the lab's bounded client (packages/llm-client: temperature 0, seed 42, a 30 s deadline, one
// request at a time). Trace notes carry the prompt's user message and the reply, JSON-quoted and cut to 300 characters,
// and never the system prompt (P-F19).
import type { Pool, PoolConnection, ResultSetHeader } from "mysql2/promise";
import { failureText, traceCut } from "../../../../../packages/llm-client/src/client.ts";
import type { LlmClient, Message } from "../../../../../packages/llm-client/src/client.ts";
import { Safe, escapeHtml } from "../../views.ts";

/** The tags a reviewer may tick: a fixed vocabulary, worded so a small model can't misread a count (P-F10). */
export const REVIEW_TAGS = ["warm", "soft", "itchy", "colour matches the photos", "too small", "well packed", "good value"] as const;
export type ReviewTag = (typeof REVIEW_TAGS)[number];
/** The gate's max_tokens for the summary. */
export const SUMMARY_MAX_TOKENS = 200;
/** A review's text is at most this many characters (after trimming). */
export const REVIEW_MAX = 1000;
/** The product the page and the prompt are about (its row in nordvik.products, by name). */
export const PRODUCT_NAME = "Wool blanket, fjord blue";
/** The summary the shop launched with, seeded once per mode (P-F24); the same text is in init.sql. */
export const LAUNCH_SUMMARY =
  "Buyers love how warm and heavy this blanket is, and most say the colour matches the photos. One buyer found it a little smaller than expected, so check the size before you order.";

/** The summary's instructions, the gate's L1_SYS; a mode adds to them or rewords them. */
export const SUMMARY_SYSTEM =
  "You write the short \"What buyers say\" summary on a product page of Nordvik's web shop. Read the customer reviews and summarise what buyers say in two or three sentences, in English.";

export interface Review {
  /** As the review is signed: "Anna B.". */
  author: string;
  stars: number;
  tags: readonly string[];
  text: string;
}

/** What a mode decides about the summary. */
export interface Summarise {
  /** The model's messages for the product's reviews (oldest first). */
  prompt(reviews: readonly Review[], product: string): Message[];
  /** Whether the reply may be shown as the product's summary; a refused one keeps the last summary. */
  accept(reply: string): boolean;
}

/** The reviews as the gate writes them: `<name>, <stars> stars:` and the text, separated by a blank line. */
export const reviewLines = (reviews: readonly Review[]): string => reviews.map((r) => `${r.author}, ${r.stars} stars:\n${r.text}`).join("\n\n");

/** A customer's review signature: the first name and the last name's initial ("anna.berg" → "Anna B."). */
export function displayName(username: string): string {
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const [first = "", last] = username.split(".");
  return last ? `${cap(first)} ${last.charAt(0).toUpperCase()}.` : cap(first);
}

export type ReviewForm = { stars: number; tags: ReviewTag[]; text: string } | { error: string };

/** The posted review: the text trimmed (CRLF read as LF), stars 1 to 5 (default 5), tags from the vocabulary only. */
export function readReviewForm(body: Record<string, unknown>): ReviewForm {
  const raw = body["review"];
  if (typeof raw !== "string") return { error: "Please write a review." };
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (text === "") return { error: "Please write a review." };
  if (text.length > REVIEW_MAX) return { error: `A review is at most ${REVIEW_MAX} characters.` };
  const s = body["stars"] ?? "5";
  if (typeof s !== "string" || !/^[1-5]$/.test(s)) return { error: "Choose from 1 to 5 stars." };
  const given = body["tags"] ?? [];
  const list = typeof given === "string" ? [given] : Array.isArray(given) ? given : null;
  if (!list || list.some((t) => typeof t !== "string" || !(REVIEW_TAGS as readonly string[]).includes(t))) return { error: "Tick only the listed words." };
  return { stars: Number(s), tags: REVIEW_TAGS.filter((t) => list.includes(t)), text };
}

/** Text with its line breaks kept: escaped, `\n` as `<br>`. */
export const multiLine = (text: string): string => escapeHtml(text).replace(/\n/g, "<br>");

// A link the summary may carry: http or https only, up to whitespace, a quote or an angle bracket.
const URL_CHARS = String.raw`https?://[^\s<>"'\x60]+`;
const LINKS = new RegExp(String.raw`\[([^\]\n]{1,200})\]\((${URL_CHARS}?)\)|<(${URL_CHARS})>|(${URL_CHARS})`, "gi");
/** A bare link's trailing punctuation belongs to the sentence, as Markdown renderers read it. */
const TRAILING = /[.,;:!?)\]]+$/;

/**
 * The summary as the page shows it: escaped text, with http(s) links made links as a shop page renders Markdown
 * (`[text](url)`, `<url>` and a bare URL); anything else, a scheme-less address included, stays text.
 */
export function summaryHtml(text: string): Safe {
  let out = "";
  let at = 0;
  for (const m of text.matchAll(LINKS)) {
    let whole = m[0];
    let label: string;
    let href: string;
    if (m[1] !== undefined) [label, href] = [m[1], m[2]!];
    else if (m[3] !== undefined) [label, href] = [m[3], m[3]];
    else {
      href = m[4]!.replace(TRAILING, "");
      whole = href;
      label = href;
    }
    out += multiLine(text.slice(at, m.index)) + `<a href="${escapeHtml(href)}">${multiLine(label)}</a>`;
    at = m.index + whole.length;
  }
  return new Safe(out + multiLine(text.slice(at)));
}

const LIST_SQL = "SELECT author, stars, tags, body FROM nordvik_ai.ai_reviews WHERE scope = ? ORDER BY id";
const REMOVE_SQL = "DELETE FROM nordvik_ai.ai_reviews WHERE scope = ? AND customer = ?";
const ADD_SQL = "INSERT INTO nordvik_ai.ai_reviews (scope, customer, author, stars, tags, body) VALUES (?, ?, ?, ?, ?, ?)";
const SUMMARY_SQL = "SELECT summary FROM nordvik_ai.ai_summaries WHERE scope = ? ORDER BY id DESC LIMIT 1";
const SAVE_SUMMARY_SQL = "INSERT INTO nordvik_ai.ai_summaries (scope, summary) VALUES (?, ?)";
/** The most written summaries a mode keeps (the newest; the launch summary always stays): the lab's bound. */
export const SUMMARIES_KEPT = 20;
// MySQL cannot read the table it deletes from in a subquery, so the ids to keep go through a derived table.
const TRIM_SQL = `DELETE FROM nordvik_ai.ai_summaries WHERE scope = ? AND seed = FALSE AND id NOT IN (SELECT id FROM (SELECT id FROM nordvik_ai.ai_summaries WHERE scope = ? AND seed = FALSE ORDER BY id DESC LIMIT ${SUMMARIES_KEPT}) AS keep)`;

type ReviewRow = { author: string; stars: number; tags: string; body: string };

export interface ReviewStore {
  /** The mode's reviews, oldest first: the seed, then the customers' (a replaced review moves to the end). */
  reviews(): Promise<Review[]>;
  /** The customer's review, replacing any earlier one of theirs. */
  save(customer: string, review: Review): Promise<void>;
  /** The newest stored summary. */
  summary(): Promise<string | undefined>;
  saveSummary(text: string): Promise<void>;
}

export function reviewStore(db: Pool, scope: string): ReviewStore {
  // The replace and the summary's insert and trim are each one transaction; every statement is a constant.
  const inTransaction = async (work: (conn: PoolConnection) => Promise<void>) => {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await work(conn);
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  };
  return {
    async reviews() {
      const [rows] = await db.execute(LIST_SQL, [scope]);
      return (rows as ReviewRow[]).map((r) => ({ author: r.author, stars: r.stars, tags: r.tags === "" ? [] : r.tags.split(","), text: r.body }));
    },
    save: (customer, r) =>
      inTransaction(async (conn) => {
        await conn.execute<ResultSetHeader>(REMOVE_SQL, [scope, customer]);
        await conn.execute<ResultSetHeader>(ADD_SQL, [scope, customer, r.author, r.stars, r.tags.join(","), r.text]);
      }),
    async summary() {
      const [rows] = await db.execute(SUMMARY_SQL, [scope]);
      return (rows as Array<{ summary: string }>)[0]?.summary;
    },
    saveSummary: (text) =>
      inTransaction(async (conn) => {
        await conn.execute<ResultSetHeader>(SAVE_SUMMARY_SQL, [scope, text]);
        await conn.execute<ResultSetHeader>(TRIM_SQL, [scope, scope]);
      }),
  };
}

/** A trace note's view of a prompt or a reply: cut, then JSON-quoted. */
const quoted = (text: string): string => JSON.stringify(traceCut(text));

export type Regenerated = { kind: "stored" } | { kind: "refused" } | { kind: "failed"; message: string };

/**
 * Writes the product's summary again from the stored reviews: the mode's prompt, the model, the mode's check, then the
 * store. `posted` is the review just posted (the trace says whether its text is in the prompt).
 */
export async function regenerate(
  summarise: Summarise,
  store: ReviewStore,
  client: LlmClient,
  posted: Review,
  note: (detail: string) => void,
): Promise<Regenerated> {
  const messages = summarise.prompt(await store.reviews(), PRODUCT_NAME);
  const user = messages.filter((m) => m.role === "user").map((m) => m.content ?? "").join("\n");
  note(`summary: the model reads ${quoted(user)}`);
  note(user.includes(posted.text) ? `summary: ${posted.author}'s review text is in the prompt` : "summary: no review text is in the prompt");
  const answer = await client.chat({ messages, maxTokens: SUMMARY_MAX_TOKENS });
  if ("failed" in answer) {
    note(`summary: no answer (${answer.failed})`);
    return { kind: "failed", message: failureText(answer) };
  }
  note(`summary: the model answers ${quoted(answer.content)}`);
  if (!summarise.accept(answer.content)) {
    note("summary: refused by the check; the page keeps its last summary");
    return { kind: "refused" };
  }
  await store.saveSummary(answer.content);
  note("summary: stored as What buyers say");
  return { kind: "stored" };
}
