// Breach chains: the chain file format (content/chains/<id>.md) and its ContentErrors, each naming the file and line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LABS } from "../../presenter/src/catalog/labs.ts";
import type { Lab } from "../../presenter/src/catalog/labs.ts";
import { CHAINS_DIR, loadCatalog } from "../../presenter/src/content/load.ts";
import { loadChains, parseChain } from "../../presenter/src/content/chains.ts";
import type { Chain } from "../../presenter/src/content/chains.ts";
import { ContentError } from "../../presenter/src/content/parse.ts";
import { FIXTURE_LABS, VARS } from "../helpers/presenter.ts";

const CONTENT = fileURLToPath(new URL("../../content", import.meta.url));
const fx = (p: string) => fileURLToPath(new URL(`../fixtures/chains/${p}`, import.meta.url));
const catalog = await loadCatalog(CONTENT, VARS);
const FILE = "content/chains/test-chain.md";

const FRONT = "---\nid: test-chain\ntitle: A test chain\nsummary: Three lessons in a row.\n---\n";
const chapter = (n: number | string, lesson: string, keys: string[] = [], story = "A story `with code`.", title = `Chapter title ${n}`) =>
  `## Chapter ${n}: ${title}\n\nlesson: ${lesson}\n${keys.map((k) => `${k}\n`).join("")}fix: Fix line ${n}.\n\n${story}\n\n`;
const BREACH = "## The breach\n\nThree flaws, one path.\n";
const THREE = [
  chapter(1, "ssrf-port-scan"),
  chapter(2, "ssrf-link-preview", ["handoff: admin.nordvik.internal | ssrf-port-scan -> ssrf-link-preview", "notes: Say the host name."]),
  chapter(3, "ssrf-gopher-redis", ["handoff: :6379 | ssrf-port-scan -> ssrf-gopher-redis"]),
];
const GOOD = FRONT + THREE.join("") + BREACH;

/** The text with one chapter (0-based) replaced. */
const withChapter = (i: number, text: string) => FRONT + THREE.map((c, j) => (j === i ? text : c)).join("") + BREACH;

function bad(text: string, reason: RegExp, line?: number): void {
  assert.throws(
    () => parseChain(text, FILE, catalog),
    (e: unknown) => {
      assert.ok(e instanceof ContentError, `expected a ContentError, got ${String(e)}`);
      assert.match(e.message, reason);
      assert.ok(e.message.startsWith(`${FILE}:`), `names the file: ${e.message}`);
      if (line !== undefined) assert.match(e.message, new RegExp(`\\bline ${line}\\b`), `names line ${line}: ${e.message}`);
      return true;
    },
  );
}

test("a chain file parses into its chapters, handoffs, notes, fix lines and breach", () => {
  const chain: Chain = parseChain(GOOD, FILE, catalog);
  assert.deepEqual(chain, {
    id: "test-chain",
    title: "A test chain",
    summary: "Three lessons in a row.",
    chapters: [
      { n: 1, title: "Chapter title 1", lessonId: "ssrf-port-scan", story: "A story `with code`.", fix: "Fix line 1." },
      {
        n: 2,
        title: "Chapter title 2",
        lessonId: "ssrf-link-preview",
        story: "A story `with code`.",
        notes: "Say the host name.",
        fix: "Fix line 2.",
        handoff: { value: "admin.nordvik.internal", from: "ssrf-port-scan", to: "ssrf-link-preview" },
      },
      {
        n: 3,
        title: "Chapter title 3",
        lessonId: "ssrf-gopher-redis",
        story: "A story `with code`.",
        fix: "Fix line 3.",
        handoff: { value: ":6379", from: "ssrf-port-scan", to: "ssrf-gopher-redis" },
      },
    ],
    breach: "Three flaws, one path.",
  });
});

test("a story or breach paragraph over several lines is one line of text; CRLF line ends are read too", () => {
  const chain = parseChain(withChapter(0, chapter(1, "ssrf-port-scan", [], "First line\nsecond line.")).replace(/\n/g, "\r\n"), FILE, catalog);
  assert.equal(chain.chapters[0]!.story, "First line second line.");
});

test("front matter: missing, malformed, unknown or repeated keys and bad values are ContentErrors", () => {
  bad(THREE.join("") + BREACH, /front matter must start with ---/, 1);
  bad("---\nid: test-chain\n" + THREE.join("") + BREACH, /front matter is not closed/);
  bad(GOOD.replace("id: test-chain\n", ""), /missing front matter key "id"/);
  bad(GOOD.replace("id: test-chain", "id: Test_Chain"), /id "Test_Chain" must match/, 2);
  bad(GOOD.replace("id: test-chain", "id: ab"), /id "ab" must match/, 2);
  bad(GOOD.replace("title: A test chain\n", ""), /missing front matter key "title"/);
  bad(GOOD.replace("title: A test chain", `title: ${"t".repeat(81)}`), /title is longer than 80/, 3);
  bad(GOOD.replace("summary: Three lessons in a row.\n", ""), /missing front matter key "summary"/);
  bad(GOOD.replace("summary: Three lessons in a row.", `summary: ${"s".repeat(301)}`), /summary is longer than 300/, 4);
  bad(GOOD.replace("summary:", "order: 1\nsummary:"), /unknown front matter key "order"/, 4);
  bad(GOOD.replace("summary:", "title: again\nsummary:"), /"title" is set twice/, 4);
  bad(GOOD.replace("summary:", "not a key\nsummary:"), /bad front matter line/, 4);
  bad(GOOD.replace("title: A test chain", "title: A\u0007bell"), /control character/, 3);
});

test("the body: only Chapter and The breach sections, nothing before the first", () => {
  bad(FRONT + "Some intro.\n\n" + THREE.join("") + BREACH, /text before the first chapter/, 6);
  bad(FRONT + THREE.join("") + "## Epilogue\n\nMore.\n\n" + BREACH, /unknown heading "## Epilogue"/);
  bad(withChapter(1, chapter(2, "ssrf-link-preview", [], "### A sub-heading")), /unknown heading "### A sub-heading"/);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", [], "A story.", "")), /chapter 1 has no title/);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", [], "A story.", "t".repeat(81))), /chapter 1's title is longer than 80/);
});

test("chapters are numbered 1..N in order, 3 to 6 of them", () => {
  bad(withChapter(1, chapter(3, "ssrf-link-preview")), /chapter 3 should be chapter 2/, 13);
  bad(withChapter(0, chapter(2, "ssrf-port-scan")), /chapter 2 should be chapter 1/, 6);
  bad(withChapter(0, chapter("01", "ssrf-port-scan")), /unknown heading "## Chapter 01/, 6);
  bad(FRONT + THREE.slice(0, 2).join("") + BREACH, /2 chapters: a chain has 3 to 6/);
  const seven = ["sqli-union-enumeration", "md5-unsalted", "idor-invoice-id", "fail-open-authorization", "support-agent-refund", "password-spraying", "rag-hr-leak"];
  // Seven is too many: the breach slide (one row per chapter) must fit at 1024×768 without scrolling.
  bad(FRONT + seven.map((id, i) => chapter(i + 1, id)).join("") + BREACH, /7 chapters: a chain has 3 to 6/);
  // Six is fine.
  assert.equal(parseChain(FRONT + seven.slice(0, 6).map((id, i) => chapter(i + 1, id)).join("") + BREACH, FILE, catalog).chapters.length, 6);
});

test("a chapter's lesson exists, is live and is in the chain once", () => {
  bad(withChapter(0, chapter(1, "no-such-lesson")), /unknown lesson "no-such-lesson"/, 8);
  bad(withChapter(0, chapter(1, "sqli-time-blind")), /unknown lesson "sqli-time-blind"/, 8); // paused: no content, not live
  bad(withChapter(2, chapter(3, "ssrf-port-scan")), /lesson "ssrf-port-scan" is already chapter 1/);
  bad(withChapter(0, "## Chapter 1: No lesson\n\nfix: A fix.\n\nA story.\n\n"), /chapter 1 has no lesson:/, 6);
});

test("a chapter's keys: known, once each, fix required and at most 120, notes at most 600", () => {
  bad(withChapter(0, "## Chapter 1: No fix\n\nlesson: ssrf-port-scan\n\nA story.\n\n"), /chapter 1 has no fix:/, 6);
  bad(withChapter(0, chapter(1, "ssrf-port-scan").replace("fix: Fix line 1.", `fix: ${"f".repeat(121)}`)), /fix is longer than 120/, 9);
  bad(withChapter(0, chapter(1, "ssrf-port-scan").replace("fix: Fix line 1.", "fix:")), /fix is empty/, 9);
  bad(withChapter(1, chapter(2, "ssrf-link-preview", [`notes: ${"n".repeat(601)}`])), /notes is longer than 600/, 16);
  bad(withChapter(1, chapter(2, "ssrf-link-preview", ["notes:"])), /notes is empty/, 16);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", ["colour: red"])), /unknown key "colour"/, 9);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", ["lesson: ssrf-port-scan"])), /lesson is set twice/, 9);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", ["just words"])), /expected a key line/, 9);
});

test("a chapter's story: one paragraph of at most 400 characters, no control characters", () => {
  bad(withChapter(0, "## Chapter 1: No story\n\nlesson: ssrf-port-scan\nfix: A fix.\n\n"), /chapter 1 has no story/, 6);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", [], "s".repeat(401))), /story is longer than 400/, 11);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", [], "One.\n\nTwo.")), /one story paragraph/, 13);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", [], "A\ttab.")), /control character/, 11);
});

test("story, notes, fix and The breach: backticks come in pairs", () => {
  bad(withChapter(0, chapter(1, "ssrf-port-scan", [], "A `broken story.")), /chapter 1's story has an unpaired backtick/, 11);
  bad(withChapter(1, chapter(2, "ssrf-link-preview", ["notes: Say `curl."])), /notes has an unpaired backtick/, 16);
  bad(withChapter(0, chapter(1, "ssrf-port-scan").replace("fix: Fix line 1.", "fix: Use `safeFetch.")), /fix has an unpaired backtick/, 9);
  bad(FRONT + THREE.join("") + "## The breach\n\nThree ``` flaws.\n", /The breach has an unpaired backtick/);
  // Pairs over a joined paragraph are fine.
  assert.equal(parseChain(withChapter(0, chapter(1, "ssrf-port-scan", [], "Two `a`\nand `b`.")), FILE, catalog).chapters[0]!.story, "Two `a` and `b`.");
});

test("a handoff: value | from -> to, a value of 1 to 60 characters, from an earlier chapter, to this one", () => {
  const ch2 = (h: string) => withChapter(1, chapter(2, "ssrf-link-preview", [`handoff: ${h}`]));
  bad(ch2("admin.nordvik.internal ssrf-port-scan -> ssrf-link-preview"), /handoff must read "<value> \| <from lesson> -> <to lesson>"/, 16);
  bad(ch2("admin.nordvik.internal | ssrf-port-scan ssrf-link-preview"), /handoff must read/, 16);
  // The key line is trimmed, so a missing value leaves no " | " to split at.
  bad(ch2(" | ssrf-port-scan -> ssrf-link-preview"), /handoff must read/, 16);
  bad(ch2(`${"v".repeat(61)} | ssrf-port-scan -> ssrf-link-preview`), /handoff value is longer than 60/, 16);
  bad(ch2("a\u0001b | ssrf-port-scan -> ssrf-link-preview"), /control character/, 16);
  bad(ch2("admin.nordvik.internal | ssrf-gopher-redis -> ssrf-link-preview"), /from "ssrf-gopher-redis" is not an earlier chapter's lesson/, 16);
  bad(ch2("admin.nordvik.internal | no-such-lesson -> ssrf-link-preview"), /from "no-such-lesson" is not an earlier chapter's lesson/, 16);
  bad(ch2("admin.nordvik.internal | ssrf-port-scan -> ssrf-port-scan"), /to "ssrf-port-scan" is not this chapter's lesson/, 16);
  bad(withChapter(0, chapter(1, "ssrf-port-scan", ["handoff: x | ssrf-port-scan -> ssrf-port-scan"])), /from "ssrf-port-scan" is not an earlier chapter's lesson/, 9);
  // A value may hold a "|" of its own: the last " | " splits.
  const chain = parseChain(ch2("a | b | ssrf-port-scan -> ssrf-link-preview"), FILE, catalog);
  assert.deepEqual(chain.chapters[1]!.handoff, { value: "a | b", from: "ssrf-port-scan", to: "ssrf-link-preview" });
});

test("The breach: required, once, last, one paragraph of at most 400 characters", () => {
  bad(FRONT + THREE.join(""), /no "## The breach" section/);
  bad(FRONT + THREE.join("") + "## The breach\n\n", /The breach is empty/);
  bad(FRONT + THREE.join("") + `## The breach\n\n${"b".repeat(401)}\n`, /The breach is longer than 400/);
  bad(FRONT + THREE.join("") + "## The breach\n\nOne.\n\nTwo.\n", /The breach is one paragraph/);
  bad(FRONT + THREE.join("") + BREACH + "\n" + BREACH, /"## The breach" twice/);
  bad(FRONT + THREE.join("") + BREACH + "\n" + chapter(4, "idor-invoice-id"), /chapter 4 after The breach/);
});

test("loadChains: every .md in the folder, file named after its id; no folder is no chains", async () => {
  // good/ also holds notes.txt, which is skipped: only *.md files are chains.
  assert.ok(readdirSync(fx("good")).includes("notes.txt"));
  const chains = await loadChains(fx("good"), catalog);
  assert.deepEqual(chains.map((c) => c.id), ["sample-chain"]);
  await assert.rejects(loadChains(fx("misnamed"), catalog), (e: unknown) => e instanceof ContentError && /chain "sample-chain" must be in sample-chain\.md/.test(e.message) && e.message.includes("wrong-name.md"));
  assert.deepEqual(await loadChains(fx("no-such-folder"), catalog), []);
});

test("loadChains: a folder named *.md is a ContentError, not a crash", async () => {
  const root = await mkdtemp(join(tmpdir(), "chains-"));
  try {
    await mkdir(join(root, "odd.md"));
    await assert.rejects(loadChains(root, catalog), (e: unknown) => e instanceof ContentError && e.message.includes("odd.md") && /is not a file/.test(e.message));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("loadCatalog skips exactly the chains folder, and no lab may name a category after it", async () => {
  assert.equal(CHAINS_DIR, "chains");
  const root = await mkdtemp(join(tmpdir(), "chains-"));
  try {
    await mkdir(join(root, CHAINS_DIR));
    await writeFile(join(root, CHAINS_DIR, "x.md"), "not a lesson");
    const entries = await loadCatalog(root, VARS, FIXTURE_LABS);
    assert.ok(entries.every((e) => e.id !== CHAINS_DIR));
    await mkdir(join(root, "chains-old"));
    await assert.rejects(loadCatalog(root, VARS, FIXTURE_LABS), (e: unknown) => e instanceof ContentError && /category folder "chains-old" is in no lab/.test(e.message));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  const chainsLab: Lab = { ...LABS[0]!, id: "chains-lab", categories: [{ ...LABS[0]!.categories[0]!, id: CHAINS_DIR }] };
  await assert.rejects(loadCatalog(CONTENT, VARS, [chainsLab]), (e: unknown) => e instanceof ContentError && /"chains" is the breach chains' folder/.test(e.message));
});

test("the real chains load: three chains, their lessons in the planned order", async () => {
  const chains = await loadChains(join(CONTENT, CHAINS_DIR), catalog);
  const byId = Object.fromEntries(chains.map((c) => [c.id, c.chapters.map((ch) => ch.lessonId)]));
  assert.deepEqual(byId, {
    "inside-the-network": ["ssrf-port-scan", "ssrf-link-preview", "ssrf-gopher-redis"],
    "insider-to-hr": ["password-spraying", "rag-hr-leak", "brute-force-hydra", "brute-force-no-alert"],
    "reused-password": ["sqli-union-enumeration", "md5-unsalted", "idor-invoice-id", "fail-open-authorization", "support-agent-refund"],
  });
  assert.equal(chains.find((c) => c.id === "reused-password")!.title, "One leaked table");
  assert.equal(chains.find((c) => c.id === "insider-to-hr")!.title, "A sprayed password reads the salary list");
  assert.equal(chains.find((c) => c.id === "inside-the-network")!.title, "From one webhook form to the cache");
});
