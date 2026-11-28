import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, getQuery, inAttacker, readTrace } from "./helpers.ts";

// path-traversal: HR → Policies joins `?doc=` onto the policies folder and shows the file.

const page = (mode: string) => `${ORIGINS.intranet}/v/path-traversal/${mode}/hr/policies`;
const open = (mode: string, doc: string) => getQuery(page(mode), { doc });

const PASSWD = "../../../../etc/passwd";
const SALARIES = "../hr-restricted/salaries-2026.txt";
const ROOT_LINE = "root:x:0:0:root:/root:/bin/bash";
const SALARY_LINE = /Viktor Strand[^\n]*People and culture partner/;
const ONLY_TXT = "Only policy documents (.txt) can be opened.";
const NOT_FOUND = /We couldn(&#039;|')t find that document\./;
const DOCS = { "employee-handbook.txt": /Employee handbook/, "travel-policy.txt": /Travel policy/, "holiday-calendar-2026.txt": /Holiday calendar 2026/ };

/** The open document: the text of the page's `<pre class="output …">`, or null when none is shown. */
const shown = (html: string): string | null => /<pre class="output[^"]*">([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? null;

test("every mode: the list of the three documents, and the travel policy opens", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const list = await getQuery(page(mode), {});
    assert.equal(list.status, 200, mode);
    assert.match(list.text, /<h1>Policies<\/h1>/, mode);
    assert.match(list.text, /aria-current="page">Policies</, mode);
    for (const name of Object.keys(DOCS)) assert.ok(list.text.includes(`href="/v/path-traversal/${mode}/hr/policies?doc=${name}"`), `${mode}: ${name} linked`);
    assert.equal(shown(list.text), null, mode);
    const r = await open(mode, "travel-policy.txt");
    assert.equal(r.status, 200, mode);
    assert.match(shown(r.text) ?? "", /Travel policy/, mode);
    const other = await getPage(`${ORIGINS.intranet}/v/path-traversal/${mode}/it/network`);
    assert.equal(other.status, 404, `${mode}: the mode mounts only the policies page`);
  }
});

test("every mode: the open document is marked in the list by its file name, however the path spells it", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    for (const doc of ["travel-policy.txt", "./travel-policy.txt"]) {
      const r = await open(mode, doc);
      assert.equal(r.status, 200, `${mode} ${doc}`);
      assert.match(r.text, /doc=travel-policy\.txt" aria-current="page">Travel policy</, `${mode} ${doc}`);
    }
  }
});

test("vulnerable: ../ reads /etc/passwd", async () => {
  const r = await open("vulnerable", PASSWD);
  assert.equal(r.status, 200);
  const text = shown(r.text) ?? "";
  assert.ok(text.startsWith(`${ROOT_LINE}\n`), text);
  assert.ok(text.split("\n").length <= 14, "capped at 14 lines");
  await readTrace("path-traversal", (e) => e["kind"] === "note" && e["mode"] === "vulnerable" && e["detail"] === `file: /var/www/data/policies/${PASSWD}`);
});

test("naive: a path without .txt is refused by the extension check", async () => {
  const r = await open("naive", PASSWD);
  assert.equal(r.status, 400);
  assert.ok(r.text.includes(ONLY_TXT), r.text);
  assert.equal(shown(r.text), null);
  assert.ok(!r.text.includes("root:x:"));
});

test("naive: a .txt outside the folder is read", async () => {
  const r = await open("naive", SALARIES);
  assert.equal(r.status, 200);
  assert.match(shown(r.text) ?? "", SALARY_LINE);
  await readTrace("path-traversal", (e) => e["kind"] === "note" && e["mode"] === "naive" && e["detail"] === `file: /var/www/data/policies/${SALARIES}`);
});

test("fixed: both are 404, the trace shows no file outside the folder, the three documents open", async () => {
  const marker = `m${Date.now()}`;
  for (const doc of [PASSWD, SALARIES, `../policies/travel-policy.txt`, "/etc/passwd", "..", ".", `${marker}.txt`]) {
    const r = await open("fixed", doc);
    if (doc === "../policies/travel-policy.txt") {
      // basename() keeps only the name: the traversal is gone and the known document opens.
      assert.equal(r.status, 200, doc);
      assert.match(shown(r.text) ?? "", /Travel policy/, doc);
      continue;
    }
    assert.equal(r.status, 404, doc);
    assert.match(r.text, NOT_FOUND, doc);
    assert.equal(shown(r.text), null, doc);
    assert.ok(!r.text.includes("root:x:") && !r.text.includes("Viktor Strand"), doc);
  }
  await readTrace("path-traversal", (e) => e["mode"] === "fixed" && e["detail"] === `refused: ${marker}.txt`);
  const outside = (e: Record<string, unknown>) => e["mode"] === "fixed" && typeof e["detail"] === "string" && e["detail"].startsWith("file:") && !/^file: \/var\/www\/data\/policies\/[a-z0-9-]+\.txt$/.test(e["detail"]);
  await assert.rejects(readTrace("path-traversal", outside, 1500), "no fixed trace names a file outside the folder");
  for (const [name, title] of Object.entries(DOCS)) {
    const r = await open("fixed", name);
    assert.equal(r.status, 200, name);
    assert.match(shown(r.text) ?? "", title, name);
    await readTrace("path-traversal", (e) => e["mode"] === "fixed" && e["detail"] === `file: /var/www/data/policies/${name}`);
  }
  const missing = await open("fixed", "nope.txt");
  for (const doc of [PASSWD, SALARIES]) assert.equal((await open("fixed", doc)).text, missing.text, `${doc}: the same page as a missing document`);
  const odd = await getPage(`${page("fixed")}?doc[]=x`);
  assert.equal(odd.status, 404, "a non-string doc is not found");
});

test("a missing document is the 404 page, not a PHP warning", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    // A folder ends in no `.txt`, so Naive refuses it before reading; the others read nothing either.
    for (const doc of ["nope.txt", "nope\0.txt", "../hr-restricted/nope.txt", ...(mode === "naive" ? [] : ["../hr-restricted"])]) {
      const r = await open(mode, doc);
      assert.equal(r.status, 404, `${mode} ${JSON.stringify(doc)}`);
      assert.match(r.text, NOT_FOUND, mode);
      assert.match(r.text, /<h1>Policies<\/h1>/, mode);
      assert.doesNotMatch(r.text, /Warning|Fatal|Something went wrong/, mode);
    }
  }
});

test("the document is escaped and capped at 14 lines", async () => {
  // employee-handbook.txt is longer than 14 lines and has a `<` in it.
  const r = await open("vulnerable", "employee-handbook.txt");
  const text = shown(r.text) ?? "";
  assert.equal(text.split("\n").length, 14, text);
  assert.ok(text.includes("&lt;"), "escaped");
  assert.ok(!/<(?!\/?pre)/.test(text), "no raw tags");
});

test("the lesson's attacker-terminal fences: root's passwd line on Vulnerable, two 404s on Fixed", async () => {
  const fences = await demoFences("A01/path-traversal/file-read.md");
  assert.equal(fences.length, 2);
  for (const fence of fences) assert.ok(!fence.includes("\n"), "one line");
  const vuln = await inAttacker([fences[0]!]);
  assert.equal(vuln.code, 0, vuln.stderr);
  assert.equal(vuln.stdout.trim().split("\n")[0], ROOT_LINE, vuln.stdout);
  const fixed = await inAttacker([fences[1]!]);
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.equal(fixed.stdout, `404 ${PASSWD}\n404 ${SALARIES}\n`);
});

test("the lesson's victim links are the brief's payloads", async () => {
  const links = await demoFences("A01/path-traversal/file-read.md", "victim-link");
  // Vulnerable: the travel policy and /etc/passwd; Naive: the salaries; Fixed: its own two.
  assert.deepEqual(links, ["hr/policies?doc=travel-policy.txt", `hr/policies?doc=${PASSWD}`, `hr/policies?doc=${SALARIES}`, `hr/policies?doc=${PASSWD}`, `hr/policies?doc=${SALARIES}`]);
});
