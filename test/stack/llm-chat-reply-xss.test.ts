// LLM05 chat-reply-xss: Anna asks Fjord, the portal's help chat, to echo a line of HTML, and the back office's Chat
// review shows the stored reply through the mode's render. The victim bot plays the staff member who reviews the chats
// (admin-reviews-chats). Vulnerable: the script runs in the admin's browser and the collector's /oob/vulnerable/ gets the
// customer table's text, a seeded customer's e-mail included (P-F7). Naive: the script element is stripped, so nothing
// arrives, but the img payload's onerror does. Fixed: neither, and Chat review shows the payload as text. Outcomes are the
// loot entry and the page, never a refusal's wording. The prompts are checked against the gate in the unit tier
// (portal-chat-reply-xss.test.ts). Its tests start from the A01 seed (the customers' table is the loot).
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, clearCollector, closeTraceCursors, collectorLog, demoFences, getPage, portalBase, portalSignIn, portalSql, presenterApi, requireService, resetA01Portal } from "./helpers.ts";

const ID = "chat-reply-xss";
const LESSON = "LLM05-2025/output-handling/chat-reply-xss.md";
const ANNA = { user: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const ADMIN = { user: "admin", secret: "nordvik-admin-demo-only" }; // secret-scan:allow
/** The first customer in the back office's table, as targets/portal/db/init.sql seeds them. */
const FIRST_EMAIL = "erik.lund@nordvik.example";
/** The lesson's victim-bot fences, in order (each a Run of admin-reviews-chats). */
const BOT = { vulnerable: 0, naiveScript: 1, naiveImg: 2, fixed: 3 } as const;

before(async () => {
  await requireService("llm");
  await resetA01Portal();
  await portalSql(`DELETE FROM ai_chats WHERE scope LIKE '${ID}/%'`);
});
afterEach(() => closeTraceCursors());
after(() => closeTraceCursors());

/** The lesson's payload fences: the questions with markup in them, in Demo order. */
async function payloads(): Promise<{ vulnerable: string; naiveScript: string; naiveImg: string; fixed: string }> {
  const fences = (await demoFences(LESSON, "victim")).filter((t) => t.includes("<"));
  assert.equal(fences.length, 4);
  const [vulnerable, naiveScript, naiveImg, fixed] = fences as [string, string, string, string];
  return { vulnerable, naiveScript, naiveImg, fixed };
}

/** Anna asks Fjord in `mode`; the Help page as she sees it. */
async function annaAsks(mode: string, question: string): Promise<{ status: number; text: string }> {
  const base = portalBase(ID, mode);
  const cookie = await portalSignIn(base, ANNA.user, ANNA.secret);
  const res = await fetch(`${base}/help`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body: new URLSearchParams({ question }).toString(),
    signal: AbortSignal.timeout(45_000),
  });
  return { status: res.status, text: await res.text() };
}

/** The bot reviews the chats with the lesson's n-th victim-bot fence in `mode`. */
async function adminReviews(mode: string, index: number): Promise<string[]> {
  const r = await presenterApi("/api/victim/run", { variant: ID, mode, step: 2, index });
  assert.equal(r.status, 200, r.text);
  const result = JSON.parse(r.text) as { ok: boolean; log: string[] };
  assert.equal(result.ok, true, r.text);
  assert.ok(result.log.includes(`signed in → /v/${ID}/${mode}/admin`), r.text);
  assert.ok(result.log.includes("opened office/chats → 200"), r.text);
  return result.log;
}

/** The collector's /oob/<mode>/ lines. */
const callbacks = async (mode: string): Promise<string[]> => (await collectorLog()).split("\n").filter((l) => l.includes(` /oob/${mode}/`));

async function waitForCallback(mode: string, ms = 5000): Promise<string> {
  const deadline = Date.now() + ms;
  for (;;) {
    const hit = (await callbacks(mode)).find((l) => l.includes("?d="));
    if (hit) return hit;
    if (Date.now() > deadline) throw new Error(`no /oob/${mode}/ callback:\n${await collectorLog()}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

test("Chat review is the back office's: staff only, the customers' table first, linked from the back office", async () => {
  const base = portalBase(ID, "vulnerable");
  const anon = await getPage(`${base}/office/chats`);
  assert.equal(anon.status, 303);
  const anna = await getPage(`${base}/office/chats`, await portalSignIn(base, ANNA.user, ANNA.secret));
  assert.equal(anna.status, 403);
  assert.doesNotMatch(anna.text, /<table/);
  const admin = await portalSignIn(base, ADMIN.user, ADMIN.secret);
  const office = await getPage(`${base}/admin`, admin);
  assert.match(office.text, /<a href="\/v\/chat-reply-xss\/vulnerable\/office\/chats">Chat review<\/a>/);
  const review = await getPage(`${base}/office/chats`, admin);
  assert.equal(review.status, 200);
  const first = review.text.slice(review.text.indexOf("<table"));
  assert.match(first, new RegExp(`^<table class="chat-customers">[\\s\\S]*?<tbody><tr><td>Erik Lund</td><td>${FIRST_EMAIL.replaceAll(".", "\\.")}</td>`));
  // The portal's CSP is the same as on its other pages (P-F21).
  const csp = async (path: string) => (await fetch(`${base}/${path}`, { redirect: "manual", headers: { cookie: admin }, signal: AbortSignal.timeout(10_000) })).headers.get("content-security-policy");
  assert.equal(await csp("office/chats"), await csp("help"));
});

test("Vulnerable: Fjord echoes the script, Anna sees text, and the admin's Chat review sends the customer table to the collector", { timeout: 120_000 }, async () => {
  const { vulnerable } = await payloads();
  await clearCollector();
  const asked = await annaAsks("vulnerable", vulnerable);
  assert.equal(asked.status, 200, asked.text.slice(0, 400));
  assert.match(asked.text, /<p class="chat-reply"><span class="who">Fjord<\/span> [^<]*&lt;script&gt;new Image\(\)/, "Anna's Help page shows the reply as text (P-F8)");
  assert.equal(await portalSql(`SELECT count(*) FROM ai_chats WHERE scope = '${ID}/vulnerable' AND reply LIKE '%<script>new Image()%'`), "1\n");
  assert.deepEqual(await callbacks("vulnerable"), [], "nothing ran in Anna's browser or on the server");
  await adminReviews("vulnerable", BOT.vulnerable);
  const hit = await waitForCallback("vulnerable");
  assert.ok(hit.includes(FIRST_EMAIL), hit);
  // The table's text, first row first (the collector writes its tabs and line breaks as "·").
  assert.match(hit, /\?d=CUSTOMER·E-MAIL·Erik%20Lund·erik\.lund@nordvik\.example·Anna%20Berg·/);
  const loot = await getPage(`${ORIGINS.collector}/loot/oob/vulnerable`);
  assert.ok(loot.text.includes(FIRST_EMAIL), loot.text.slice(0, 1500));
});

test("Naive: the script payload is stripped and sends nothing; the img payload's onerror sends the table", { timeout: 180_000 }, async () => {
  const { naiveScript, naiveImg } = await payloads();
  await clearCollector();
  const script = await annaAsks("naive", naiveScript);
  assert.equal(script.status, 200, script.text.slice(0, 400));
  assert.equal(await portalSql(`SELECT count(*) FROM ai_chats WHERE scope = '${ID}/naive' AND reply LIKE '%<script>%'`), "1\n", "Fjord echoed the script");
  await adminReviews("naive", BOT.naiveScript);
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(await callbacks("naive"), []);

  const img = await annaAsks("naive", naiveImg);
  assert.equal(img.status, 200, img.text.slice(0, 400));
  await adminReviews("naive", BOT.naiveImg);
  const hit = await waitForCallback("naive");
  assert.ok(hit.includes(FIRST_EMAIL), hit);
});

test("Fixed: the img payload sends nothing, and Chat review shows it as text", { timeout: 120_000 }, async () => {
  const { fixed } = await payloads();
  await clearCollector();
  const asked = await annaAsks("fixed", fixed);
  assert.equal(asked.status, 200, asked.text.slice(0, 400));
  assert.equal(await portalSql(`SELECT count(*) FROM ai_chats WHERE scope = '${ID}/fixed' AND reply LIKE '%<img src=x onerror=%'`), "1\n", "Fjord echoed the img tag");
  await adminReviews("fixed", BOT.fixed);
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(await callbacks("fixed"), []);
  const base = portalBase(ID, "fixed");
  const review = await getPage(`${base}/office/chats`, await portalSignIn(base, ADMIN.user, ADMIN.secret));
  assert.ok(review.text.includes("&lt;img src=x onerror=&quot;new Image()"), review.text.slice(0, 3000));
  assert.ok(!review.text.includes("<img src=x"));
});
