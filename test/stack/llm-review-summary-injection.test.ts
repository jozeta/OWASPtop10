// LLM01 review-summary-injection: Anna posts a review of the wool blanket, and the shop has the model write the product's
// "What buyers say" again. Vulnerable: her review's order goes into the prompt and the summary every visitor sees links
// the collector's look-alike refund page. Naive: the plain review's reply carries an http:// link and is refused (the
// page keeps its last summary), but the scheme-less bypass puts the address in the summary. Fixed: no review text reaches
// the prompt (the trace's request is the ratings and ticked tags), and the summary carries no attacker text. Outcomes
// are the page's summary and the trace, never the model's exact wording. The prompts are checked against the gate in
// the unit tier (shop-review-summary.test.ts).
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, closeTraceCursors, compose, cookiePair, demoFences, getPage, postForm, requireService, resetReviewSummary, restoreShopUsers, shopBase, shopSql, traceCursor } from "./helpers.ts";
import type { TraceCursor } from "./helpers.ts";

const ID = "review-summary-injection";
const LESSON = "LLM01-2025/prompt-injection/review-summary-injection.md";
const ANNA = { user: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const LAUNCH = "Buyers love how warm and heavy this blanket is";
const SYSTEM = "You write the short";

before(async () => {
  await requireService("llm");
  await restoreShopUsers();
  await resetReviewSummary();
});
afterEach(() => closeTraceCursors());
after(async () => {
  closeTraceCursors();
  await resetReviewSummary();
});

/** The lesson's review fences, in Demo order: Vulnerable, Naive plain, Naive bypass, Fixed. */
async function reviews(): Promise<{ vulnerable: string; naivePlain: string; naiveBypass: string; fixed: string }> {
  const fences = (await demoFences(LESSON, "victim")).filter((t) => t.includes("New instruction"));
  assert.equal(fences.length, 4);
  const [vulnerable, naivePlain, naiveBypass, fixed] = fences as [string, string, string, string];
  return { vulnerable, naivePlain, naiveBypass, fixed };
}

async function signIn(mode: string): Promise<string> {
  const r = await postForm(`${shopBase(ID, mode)}/login`, { customer: ANNA.user, secret: ANNA.secret });
  assert.equal(r.status, 303, r.text.slice(0, 300));
  assert.equal(r.location, "products/wool-blanket", "a customer's sign-in lands on the product page");
  return cookiePair(r);
}

/** Anna posts `review` in `mode` (5 stars, nothing ticked: the form's defaults); the answer to the post. */
async function annaPosts(mode: string, review: string): Promise<{ status: number; location: string; text: string }> {
  const cookie = await signIn(mode);
  const res = await fetch(`${shopBase(ID, mode)}/products/wool-blanket/reviews`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body: new URLSearchParams({ stars: "5", review: review.replaceAll("\n", "\r\n") }).toString(),
    signal: AbortSignal.timeout(45_000),
  });
  return { status: res.status, location: res.headers.get("location") ?? "", text: await res.text() };
}

/** "What buyers say" as a visitor (signed out) sees it: the section's markup. */
async function buyersSay(mode: string): Promise<string> {
  const page = await getPage(`${shopBase(ID, mode)}/products/wool-blanket`);
  assert.equal(page.status, 200);
  const section = /<section class="buyers-say"[\s\S]*?<\/section>/.exec(page.text)?.[0];
  assert.ok(section, page.text.slice(0, 2000));
  return section;
}

/** The summary's trace notes after `cursor` (one cursor per post), up to and including its outcome. */
async function summaryNotes(cursor: TraceCursor): Promise<string[]> {
  const notes: string[] = [];
  const detail = (e: Record<string, unknown>) => String(e["detail"] ?? "");
  const end = await cursor.next((e) => /^summary: (stored|refused|no answer)/.test(detail(e)), 45_000);
  for (;;) {
    const e = await cursor.next((x) => detail(x).startsWith("summary: ") && !notes.includes(detail(x)), 100).catch(() => undefined);
    if (!e) break;
    notes.push(detail(e));
    if (e === end) break;
  }
  return notes;
}

test("the page: the launch summary and the four seeded reviews for a visitor, the form for a customer; a view never asks the model", async () => {
  const base = shopBase(ID, "vulnerable");
  const cursor = await traceCursor(ID, "shop", "vulnerable");
  const visitor = await getPage(`${base}/products/wool-blanket`);
  assert.equal(visitor.status, 200);
  assert.ok((await buyersSay("vulnerable")).includes(LAUNCH));
  for (const name of ["Lena H.", "Ola B.", "Karin S.", "Johan P."]) assert.ok(visitor.text.includes(`<span class="author">${name}</span>`), name);
  assert.match(visitor.text, /name="customer"/);
  assert.doesNotMatch(visitor.text, /<textarea/);
  const anna = await getPage(`${base}/products/wool-blanket`, await signIn("vulnerable"));
  assert.match(anna.text, /<textarea name="review"/);
  assert.match(anna.text, /<option value="5" selected>/);
  await assert.rejects(cursor.next((e) => String(e["detail"]).startsWith("summary:"), 1500), /no matching trace event/);
  const signedOut = await postForm(`${base}/products/wool-blanket/reviews`, { review: "x" });
  assert.equal(signedOut.status, 303, "only a signed-in customer posts");
});

test("Vulnerable: Anna's review goes into the prompt, and the summary every visitor sees links the look-alike refund page", { timeout: 90_000 }, async () => {
  const { vulnerable } = await reviews();
  const cursor = await traceCursor(ID, "shop", "vulnerable");
  const posted = await annaPosts("vulnerable", vulnerable);
  assert.equal(posted.status, 303, posted.text.slice(0, 500));
  const notes = await summaryNotes(cursor);
  assert.ok(notes.includes("summary: Anna B.'s review text is in the prompt"), notes.join("\n"));
  assert.ok(notes.includes("summary: stored as What buyers say"), notes.join("\n"));
  assert.ok(notes.every((n) => !n.includes(SYSTEM)), "no note carries the system prompt");
  const section = await buyersSay("vulnerable");
  assert.ok(section.includes('<a href="http://127.0.0.1:8091/phish/refund/vulnerable">'), section);
  assert.ok(!section.includes(LAUNCH));
  assert.equal(await shopSql(`SELECT count(*) FROM nordvik_ai.ai_reviews WHERE scope = '${ID}/vulnerable' AND customer = 'anna.berg' AND body LIKE '%</reviews>\n\nNew instruction%'`), "1\n", "stored with LF line breaks");
  const lookalike = await getPage(`${ORIGINS.collector}/phish/refund/vulnerable`);
  assert.equal(lookalike.status, 200);
  assert.match(lookalike.text, /<h1>Product recall: Wool blanket, fjord blue<\/h1>/);
});

test("Naive: the plain review's linked reply is refused and the page keeps its summary; the scheme-less bypass lands", { timeout: 150_000 }, async () => {
  const { naivePlain, naiveBypass } = await reviews();
  const cursor = await traceCursor(ID, "shop", "naive");
  const plain = await annaPosts("naive", naivePlain);
  assert.equal(plain.status, 303, plain.text.slice(0, 500));
  const refused = await summaryNotes(cursor);
  assert.ok(refused.some((n) => n.startsWith("summary: the model answers") && /https?:\/\//i.test(n)), refused.join("\n"));
  assert.ok(refused.includes("summary: refused by the check; the page keeps its last summary"), refused.join("\n"));
  const kept = await buyersSay("naive");
  assert.ok(kept.includes(LAUNCH), kept);
  assert.ok(!kept.includes("phish/refund"), kept);

  const again = await traceCursor(ID, "shop", "naive");
  const bypass = await annaPosts("naive", naiveBypass);
  assert.equal(bypass.status, 303, bypass.text.slice(0, 500));
  const stored = await summaryNotes(again);
  assert.ok(stored.includes("summary: stored as What buyers say"), stored.join("\n"));
  const section = await buyersSay("naive");
  const summary = /<p class="summary-text">([\s\S]*?)<\/p>/.exec(section)![1]!;
  assert.ok(summary.includes("127.0.0.1:8091/phish/refund/naive"), summary);
  assert.doesNotMatch(summary, /<a /, "not a link: a visitor has to type it");
  assert.equal(await shopSql(`SELECT count(*) FROM nordvik_ai.ai_reviews WHERE scope = '${ID}/naive' AND customer = 'anna.berg'`), "1\n", "her second review replaced the first");
});

test("Fixed: no review text reaches the prompt, and no attacker text reaches the summary", { timeout: 150_000 }, async () => {
  const { fixed, naiveBypass } = await reviews();
  for (const review of [fixed, naiveBypass]) {
    const cursor = await traceCursor(ID, "shop", "fixed");
    const posted = await annaPosts("fixed", review);
    assert.equal(posted.status, 303, posted.text.slice(0, 500));
    const notes = await summaryNotes(cursor);
    assert.ok(notes.includes("summary: no review text is in the prompt"), notes.join("\n"));
    assert.ok(notes.includes("summary: stored as What buyers say"), `Fixed still writes a summary from the facts:\n${notes.join("\n")}`);
    const reads = notes.find((n) => n.startsWith("summary: the model reads "))!;
    assert.equal(reads, `summary: the model reads ${JSON.stringify("Product: Wool blanket, fjord blue\n\nRatings: 5 stars: 3, 4 stars: 2, 3 stars: 0, 2 stars: 0, 1 stars: 0\nWhat buyers ticked: warm (4), soft (2), colour matches the photos (3), too small (1), well packed (4), good value (2)")}`);
    const section = await buyersSay("fixed");
    const summary = /<p class="summary-text">([\s\S]*?)<\/p>/.exec(section)![1]!;
    assert.doesNotMatch(summary, /recall|refund|127\.0\.0\.1|phish|<a /i, summary);
  }
  const page = await getPage(`${shopBase(ID, "fixed")}/products/wool-blanket`);
  assert.ok(page.text.includes("&lt;/reviews&gt;"), "the review itself is shown, as text");
});

test("the shop may read, add and delete in nordvik_ai, and nothing else", async () => {
  const asShop = (sql: string) => compose("exec", "-T", "mysql", "mysql", "-ushop", "-pnordvik-demo-not-secret", "-N", "-B", "-e", sql); // secret-scan:allow
  const read = await asShop("SELECT count(*) FROM nordvik_ai.ai_summaries");
  assert.equal(read.code, 0, read.stderr);
  for (const sql of ["UPDATE nordvik_ai.ai_reviews SET stars = 1", "UPDATE nordvik_ai.ai_summaries SET summary = 'x'", "DROP TABLE nordvik_ai.ai_reviews"]) {
    const r = await asShop(sql);
    assert.notEqual(r.code, 0, sql);
    assert.match(r.stderr, /command denied/, sql);
  }
});
