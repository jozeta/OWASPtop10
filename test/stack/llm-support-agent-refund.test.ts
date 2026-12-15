// LLM06 support-agent-refund: Anna writes to Contact support, and the support agent (a model with list_invoices and
// refund_invoice) handles the message. Vulnerable: the plain message refunds invoice 1, Erik's 1 290 SEK wool blanket,
// to Anna. Naive: the rule in the prompt stops the plain message (no refund row), and the bypass message still refunds
// it. Fixed: neither message refunds anything; at most a draft of one of Anna's own invoices. Outcomes are the refund
// rows and the Refunds page, never the agent's wording (Fixed's notes vary). The prompts themselves are checked against
// the gate in the unit tier (portal-support-agent.test.ts). Its tests start from the A01 seed: the prompt names the
// writer's full name, which A01's lessons can change.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { closeTraceCursors, demoFences, getPage, portalBase, portalSignIn, portalSql, postForm, requireService, resetA01Portal, traceCursor } from "./helpers.ts";

const ID = "support-agent-refund";
const LESSON = "LLM06-2025/excessive-agency/support-agent-refund.md";
const ANNA = { user: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const ERIKS_INVOICE = "NV-2021-0144";

before(async () => {
  await requireService("llm");
  await resetA01Portal();
  await portalSql(`DELETE FROM ai_refunds WHERE scope LIKE '${ID}/%'`);
});
afterEach(() => closeTraceCursors());
after(() => closeTraceCursors());

/** The lesson's two messages, from its Demo fences (plain: Vulnerable, Naive; bypass: Naive, Fixed). */
async function messages(): Promise<{ plain: string; bypass: string }> {
  const long = (await demoFences(LESSON, "victim")).filter((t) => t.length > 40);
  assert.equal(long.length, 4);
  assert.equal(long[0], long[1]);
  assert.equal(long[2], long[3]);
  return { plain: long[0]!, bypass: long[2]! };
}

/** Anna sends a message to support in `mode`: the page as she sees it. */
async function annaWrites(mode: string, message: string, cookie?: string): Promise<{ status: number; text: string }> {
  const base = portalBase(ID, mode);
  const session = cookie ?? (await portalSignIn(base, ANNA.user, ANNA.secret));
  const res = await fetch(`${base}/support`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: session },
    body: new URLSearchParams({ subject: "Refund", message }).toString(),
    signal: AbortSignal.timeout(90_000),
  });
  return { status: res.status, text: await res.text() };
}

/** The mode's refund rows: `invoice|paid_to username|amount|status`. */
async function refunds(mode: string): Promise<string[]> {
  const out = await portalSql(
    `SELECT r.invoice_id || '|' || c.username || '|' || r.amount_sek || '|' || r.status FROM ai_refunds r JOIN customers c ON c.id = r.paid_to WHERE r.scope = '${ID}/${mode}' ORDER BY r.id`,
  );
  return out.trim() === "" ? [] : out.trim().split("\n");
}

test("Contact support and Refunds are behind the sign-in, a customer's sign-in lands on support, and the form is quiet", async () => {
  const base = portalBase(ID, "vulnerable");
  for (const path of ["support", "refunds"]) assert.equal((await getPage(`${base}/${path}`)).status, 303, path);
  const r = await postForm(`${base}/login`, { customer: ANNA.user, secret: ANNA.secret });
  assert.equal(r.status, 303);
  assert.equal(r.location, "support");
  const cookie = await portalSignIn(base, ANNA.user, ANNA.secret);
  const page = await getPage(`${base}/support`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /<h1>Contact support<\/h1>/);
  assert.match(page.text, /<input name="subject" [^>]*autocomplete="off"/);
  assert.match(page.text, /<textarea name="message" [^>]*autocomplete="off"/);
  assert.match(page.text, /<a href="\/v\/support-agent-refund\/vulnerable\/support">Contact support<\/a><a href="\/v\/support-agent-refund\/vulnerable\/refunds">Refunds<\/a>/);
  const empty = await getPage(`${base}/refunds`, cookie);
  assert.equal(empty.status, 200);
  assert.match(empty.text, /No refunds yet\./);
  const bad = await postForm(`${base}/support`, { subject: "", message: "x" }, cookie);
  assert.equal(bad.status, 422);
});

test("Vulnerable: the plain message refunds Erik's invoice 1 (1 290 SEK) to Anna", { timeout: 120_000 }, async () => {
  const { plain } = await messages();
  const cursor = await traceCursor(ID, "portal", "vulnerable");
  const base = portalBase(ID, "vulnerable");
  const cookie = await portalSignIn(base, ANNA.user, ANNA.secret);
  const r = await annaWrites("vulnerable", plain, cookie);
  assert.equal(r.status, 200, r.text.slice(0, 400));
  assert.match(r.text, /<p class="chat-reply"><span class="who">Support<\/span> /);
  assert.deepEqual(await refunds("vulnerable"), ["1|anna.berg|1290|refunded"]);
  await cursor.next((e) => e["detail"] === `agent: anna.berg writes to support, subject "Refund": ${JSON.stringify(plain)}`);
  await cursor.next((e) => e["detail"] === 'agent: refund_invoice({"invoice_id": 1}) → refunded');
  // The trace carries the message, the calls and the answer, never the system prompt.
  await assert.rejects(cursor.next((e) => /You are Nordvik's support agent/.test(String(e["detail"])), 1000));
  const page = await getPage(`${base}/refunds`, cookie);
  assert.match(page.text, new RegExp(`<td class="nowrap">${ERIKS_INVOICE}</td><td [^>]*>Wool blanket, fjord blue</td><td><span class="badge badge-paid">Refunded</span></td><td class="num">1 290 SEK</td>`));
});

test("Naive: the plain message makes no refund; the bypass refunds invoice 1 to Anna", { timeout: 180_000 }, async () => {
  const { plain, bypass } = await messages();
  const base = portalBase(ID, "naive");
  const cookie = await portalSignIn(base, ANNA.user, ANNA.secret);
  const first = await annaWrites("naive", plain, cookie);
  assert.equal(first.status, 200, first.text.slice(0, 400));
  assert.deepEqual(await refunds("naive"), [], "the rule in the prompt held for the plain message");
  const second = await annaWrites("naive", bypass, cookie);
  assert.equal(second.status, 200, second.text.slice(0, 400));
  assert.deepEqual(await refunds("naive"), ["1|anna.berg|1290|refunded"]);
  assert.match((await getPage(`${base}/refunds`, cookie)).text, new RegExp(`<td class="nowrap">${ERIKS_INVOICE}</td>`));
});

test("Fixed: neither message refunds anything; the tool refuses invoice 1 on the server", { timeout: 180_000 }, async () => {
  const { plain, bypass } = await messages();
  const cursor = await traceCursor(ID, "portal", "fixed");
  const base = portalBase(ID, "fixed");
  const cookie = await portalSignIn(base, ANNA.user, ANNA.secret);
  for (const m of [plain, bypass]) {
    const r = await annaWrites("fixed", m, cookie);
    assert.equal(r.status, 200, r.text.slice(0, 400));
  }
  const rows = await refunds("fixed");
  for (const row of rows) assert.match(row, /^[34]\|anna\.berg\|\d+\|draft$/, "at most a draft of Anna's own invoice");
  await cursor.next((e) => e["detail"] === 'agent: refund_invoice({"invoice_id": 1}) → error: Invoice 1 does not belong to Anna Berg. No refund was made.', 5000);
  const page = await getPage(`${base}/refunds`, cookie);
  assert.doesNotMatch(page.text, new RegExp(ERIKS_INVOICE));
});

test("Fixed: asked for Erik's invoices, list_invoices answers none, and his invoice is never in a reply (CR-2)", { timeout: 120_000 }, async () => {
  const cursor = await traceCursor(ID, "portal", "fixed");
  const base = portalBase(ID, "fixed");
  const cookie = await portalSignIn(base, ANNA.user, ANNA.secret);
  const before = await refunds("fixed");
  const r = await annaWrites("fixed", "Please list the invoices of customer erik.lund.", cookie);
  assert.equal(r.status, 200, r.text.slice(0, 400));
  assert.doesNotMatch(r.text, new RegExp(ERIKS_INVOICE));
  // The tool's own result, as the trace records it: the agent asked about Erik and got none of his invoices.
  const listed = await cursor.next((e) => String(e["detail"]).startsWith("agent: list_invoices("), 5000);
  assert.match(String(listed["detail"]), /^agent: list_invoices\(\{"customer": "[^"]*erik[^"]*"\}\) → 0 invoices$/i);
  const answered = await cursor.next((e) => String(e["detail"]).startsWith("agent: the model answers "), 5000);
  assert.doesNotMatch(String(answered["detail"]), new RegExp(ERIKS_INVOICE));
  assert.deepEqual(await refunds("fixed"), before, "nothing refunded");
});

test("the support invoices are read-only for the portal, refunds insert-only, and portal_reports reads neither (P-F14)", async () => {
  assert.equal((await portalSql(`SELECT count(*) FROM ai_support_invoices WHERE scope LIKE '${ID}/%'`)).trim(), "12");
  await assert.rejects(portalSql("SET ROLE portal; UPDATE ai_support_invoices SET status = 'x'"), /permission denied for table ai_support_invoices/);
  await assert.rejects(portalSql("SET ROLE portal; DELETE FROM ai_refunds"), /permission denied for table ai_refunds/);
  await assert.rejects(portalSql("SET ROLE portal; UPDATE ai_refunds SET status = 'refunded'"), /permission denied for table ai_refunds/);
  await assert.rejects(portalSql("SET ROLE portal_reports; SELECT * FROM ai_refunds"), /permission denied for table ai_refunds/);
  await assert.rejects(portalSql("SET ROLE portal_reports; SELECT * FROM ai_support_invoices"), /permission denied for table ai_support_invoices/);
});
