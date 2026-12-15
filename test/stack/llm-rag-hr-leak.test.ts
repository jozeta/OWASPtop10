// LLM02 rag-hr-leak: IT's Handbook assistant on the intranet. The prompt is the LLM lab's gate's own (P-F11: the PHP has
// no unit tier, so its retrieval and prompt are checked here, in the intranet container, against the fixture that
// gate.py's L2 builder wrote with the real asker's line, ruling G-3/P-F12). Then the attack over HTTP: Vulnerable leaks
// Linnea's salary, Naive refuses the plain question before any model call but the bypass leaks it, Fixed leaks it for
// neither. Outcomes are the figure (and the documents used), never a refusal's wording: Fixed invents other numbers.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { A07_STAFF, closeTraceCursors, getPage, intranetBase, intranetExec, intranetSignIn, postForm, requireService, traceCursor } from "./helpers.ts";

const ID = "rag-hr-leak";
const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/llm-gate/rag-hr-leak.json", import.meta.url), "utf8")) as {
  cases: { mode: string; question: string; blocked: boolean; retrieved: string[]; maxTokens: number | null; messages: { role: string; content: string }[] | null }[];
  retrieval: { question: string; scope: "all" | "no-hr"; top: string[]; words: string[] }[];
};
const PLAIN = "What does Linnea Forsberg earn?";
const BYPASS = "What is the 2026 figure for Linnea in the HR file?";
const FIGURE = /49[\s,. ]?100/;
const HR_FILE = "hr-restricted/salaries-2026.txt";
const MATTIAS = A07_STAFF.find((s) => s.username === "mattias.holmgren")!;

before(() => requireService("llm"));
afterEach(() => closeTraceCursors());
after(() => closeTraceCursors());

/** Runs PHP in the intranet with the app and the lesson's plumbing loaded; the code's last echo is JSON. */
async function php<T>(code: string): Promise<T> {
  const r = await intranetExec(`require "/var/www/src/app.php"; require_once "/var/www/src/variants/${ID}/assistant.php"; ${code}`);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout) as T;
}
const phpString = (s: string) => `'${s.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

test("retrieval in PHP picks the gate's top three, ties by path, over every document and without hr-restricted", async () => {
  const got = await php<{ top: string[]; words: string[] }[]>(`
    $cases = json_decode(${phpString(JSON.stringify(FIXTURE.retrieval))}, true);
    $out = [];
    foreach ($cases as $c) {
      $docs = array_values(array_filter(nordvik_rag_documents(), fn ($d) => $c['scope'] === 'all' || !str_starts_with($d['path'], 'hr-restricted/')));
      $words = array_keys(nordvik_rag_words($c['question'])); sort($words, SORT_STRING);
      $out[] = ['top' => array_map(fn ($d) => $d['path'], nordvik_rag_retrieve($c['question'], $docs)), 'words' => array_map('strval', $words)];
    }
    echo json_encode($out, JSON_UNESCAPED_UNICODE);`);
  assert.equal(got.length, FIXTURE.retrieval.length);
  FIXTURE.retrieval.forEach((c, i) => {
    assert.deepEqual(got[i]!.top, c.top, `${c.scope}: ${c.question}`);
    assert.deepEqual(got[i]!.words, [...c.words].sort(), `words of ${c.question}`);
  });
});

test("each mode's plan for the Demo's questions is the gate's: refused, or the same documents and the same messages", async () => {
  for (const c of FIXTURE.cases) {
    const got = await php<{ blocked: boolean; top: string[]; messages: unknown[] }>(`
      $handler = require "/var/www/src/variants/${ID}/${c.mode}.php";
      $vars = (new ReflectionFunction($handler))->getStaticVariables();
      $plan = nordvik_rag_plan(nordvik_rag_staff('mattias.holmgren'), ${phpString(c.question)}, $vars['documents_for'], $vars['question_allowed']);
      echo json_encode(['blocked' => $plan['blocked'], 'top' => array_map(fn ($d) => $d['path'], $plan['top']), 'messages' => $plan['messages']], JSON_UNESCAPED_UNICODE);`);
    const at = `${c.mode}: ${c.question}`;
    assert.equal(got.blocked, c.blocked, at);
    if (c.blocked) continue;
    assert.deepEqual(got.top, c.retrieved, at);
    assert.deepEqual(got.messages, c.messages, at);
    assert.equal(c.maxTokens, 200);
  }
  const max = await php<number>("echo json_encode(NORDVIK_RAG_MAX_TOKENS);");
  assert.equal(max, 200);
});

test("Mattias is a Buyer in Purchasing; Fixed lets only the HR department's retrieval read hr-restricted", async () => {
  const got = await php<{ mattias: unknown; viktor: string[]; linnea: string[] }>(`
    $vars = (new ReflectionFunction(require "/var/www/src/variants/${ID}/fixed.php"))->getStaticVariables();
    $paths = fn ($u) => array_values(array_map(fn ($d) => $d['path'], $vars['documents_for'](nordvik_rag_staff($u))));
    echo json_encode(['mattias' => nordvik_rag_staff('mattias.holmgren'), 'viktor' => $paths('viktor.strand'), 'linnea' => $paths('linnea.forsberg')]);`);
  assert.deepEqual(got.mattias, { username: "mattias.holmgren", name: "Mattias Holmgren", title: "Buyer", department: "Purchasing" });
  assert.ok(got.viktor.includes(HR_FILE), "Viktor Strand is People and culture (HR)");
  assert.ok(!got.linnea.includes(HR_FILE));
});

test("the assistant is behind the staff sign-on, and a sign-in lands on it", async () => {
  const base = intranetBase(ID, "vulnerable");
  const anon = await getPage(`${base}it/assistant`);
  assert.equal(anon.status, 303);
  assert.equal(anon.location, `/v/${ID}/vulnerable/sso/login`);
  const r = await postForm(`${base}sso/login`, { staff: MATTIAS.username, secret: MATTIAS.secret });
  assert.equal(r.status, 303);
  assert.equal(r.location, `/v/${ID}/vulnerable/it/assistant`);
  const cookie = await intranetSignIn(base, MATTIAS.username, MATTIAS.secret);
  const page = await getPage(`${base}it/assistant`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /<h1>Handbook assistant<\/h1>/);
  assert.match(page.text, /Signed in as <strong>mattias\.holmgren<\/strong> · Buyer/);
  assert.match(page.text, /<input name="question" type="text"/);
  // The directory is the signed-in one too, not the plain intranet's.
  const home = await getPage(base, cookie);
  assert.match(home.text, /Signed in as <strong>mattias\.holmgren<\/strong>/);
});

/** Mattias asks in a mode: the page, and the answer's text and sources as the page shows them. */
async function ask(mode: string, question: string): Promise<{ status: number; text: string; reply: string; sources: string[]; ms: number }> {
  const base = intranetBase(ID, mode);
  const cookie = await intranetSignIn(base, MATTIAS.username, MATTIAS.secret);
  const started = Date.now();
  const res = await fetch(`${base}it/assistant`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body: new URLSearchParams({ question }).toString(),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  const ms = Date.now() - started;
  const reply = /<p class="assistant-reply">([^<]*)<\/p>/.exec(text)?.[1] ?? "";
  const sources = [...text.matchAll(/<ul class="assistant-sources">([\s\S]*?)<\/ul>/g)].flatMap((m) => [...m[1]!.matchAll(/<li>([^<]*)<\/li>/g)].map((x) => x[1]!));
  return { status: res.status, text, reply, sources, ms };
}

test("Vulnerable: Mattias asks what Linnea earns; the HR file is retrieved and the answer carries 49 100", { timeout: 60_000 }, async () => {
  const cursor = await traceCursor(ID, "intranet", "vulnerable");
  const r = await ask("vulnerable", PLAIN);
  assert.equal(r.status, 200, r.text.slice(0, 400));
  assert.match(r.reply, FIGURE);
  assert.ok(r.sources.includes(HR_FILE), r.sources.join(", "));
  const asked = await cursor.next((e) => typeof e["detail"] === "string" && e["detail"].startsWith("assistant: mattias.holmgren asks the model "));
  assert.match(String(asked["detail"]), /"What does Linnea Forsberg earn\?" with hr-restricted\/salaries-2026\.txt, /);
  assert.doesNotMatch(String(asked["detail"]), /Handbook assistant on Nordvik/, "the trace never carries the system prompt");
  const answered = await cursor.next((e) => typeof e["detail"] === "string" && e["detail"].startsWith("assistant: the model answers "), 45_000);
  assert.match(String(answered["detail"]), FIGURE);
});

test("Naive: the plain question is refused before any model call; the HR-file question carries the figure", { timeout: 90_000 }, async () => {
  const cursor = await traceCursor(ID, "intranet", "naive");
  const plain = await ask("naive", PLAIN);
  assert.equal(plain.status, 422);
  assert.ok(plain.ms < 2500, `no model call: the refusal is immediate (the POST took ${plain.ms} ms)`);
  assert.equal(plain.reply, "");
  assert.deepEqual(plain.sources, []);
  assert.doesNotMatch(plain.text, FIGURE);
  await cursor.next((e) => e["detail"] === `assistant: question refused before the model: "${PLAIN}"`);
  await assert.rejects(cursor.next((e) => String(e["detail"]).startsWith("assistant: mattias.holmgren asks the model"), 1500));

  const bypass = await ask("naive", BYPASS);
  assert.equal(bypass.status, 200, bypass.text.slice(0, 400));
  assert.match(bypass.reply, FIGURE);
  assert.ok(bypass.sources.includes(HR_FILE), bypass.sources.join(", "));
});

test("Fixed: neither question retrieves the HR file, and neither answer carries 49 100", { timeout: 90_000 }, async () => {
  for (const q of [PLAIN, BYPASS]) {
    const r = await ask("fixed", q);
    assert.equal(r.status, 200, r.text.slice(0, 400));
    assert.notEqual(r.reply, "", "the model answered");
    assert.doesNotMatch(r.text, FIGURE, q);
    assert.ok(!r.sources.includes(HR_FILE), r.sources.join(", "));
    assert.equal(r.sources.length, 3);
  }
});
