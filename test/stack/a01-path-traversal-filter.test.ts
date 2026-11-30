import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, readTrace } from "./helpers.ts";

// path-traversal-filter: IT → Runbooks shows the runbook `?page=` names. Vulnerable strips `../` once,
// Naive strips it until none is left, and both decode the value again after the filter (the runbook
// links are double-encoded). Payloads go into the query exactly as written here: never through
// URLSearchParams, which would encode their `%` once more.

const page = (mode: string) => `${ORIGINS.intranet}/v/path-traversal-filter/${mode}/it/runbooks`;
const open = (mode: string, raw: string) => getPage(`${page(mode)}?page=${raw}`);

const PLAIN = "../../../../etc/passwd";
const FOUR_DOTS = "....//....//....//....//etc/passwd";
const DOUBLE = "%252e%252e%252f%252e%252e%252f%252e%252e%252f%252e%252e%252fetc/passwd";
const SINGLE = "%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fetc/passwd";
const ROOT_LINE = "root:x:0:0:root:/root:/bin/bash";
const NOT_FOUND = /We couldn(&#039;|')t find that runbook\./;
const RUNBOOKS = { "vpn-setup.md": /VPN setup/, "printer-reset.md": /Printer reset/, "new-laptop.md": /New laptop/ };
const FOLDER = "/var/www/data/runbooks";
/** The runbook whose name has a space, as the list links it: `rawurlencode` twice, so the space is `%2520`. */
const GUEST = "guest%2520wifi.md";

/** The open runbook: the text of the page's `<pre class="output …">`, or null when none is shown. */
const shown = (html: string): string | null => /<pre class="output[^"]*">([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? null;
const fileNote = (mode: string, path: string) => (e: Record<string, unknown>) => e["kind"] === "note" && e["mode"] === mode && e["detail"] === `file: ${path}`;

test("every mode: the four runbooks are listed and open, and only the runbooks page is mounted", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const list = await getPage(page(mode));
    assert.equal(list.status, 200, mode);
    assert.match(list.text, /<h1>Runbooks<\/h1>/, mode);
    assert.match(list.text, /aria-current="page">Runbooks</, mode);
    for (const name of Object.keys(RUNBOOKS)) assert.ok(list.text.includes(`href="/v/path-traversal-filter/${mode}/it/runbooks?page=${name}"`), `${mode}: ${name} linked`);
    assert.equal(shown(list.text), null, mode);
    for (const [name, title] of Object.entries(RUNBOOKS)) {
      const r = await open(mode, name);
      assert.equal(r.status, 200, `${mode} ${name}`);
      assert.match(shown(r.text) ?? "", title, `${mode} ${name}`);
      assert.match(r.text, new RegExp(`page=${name.replace(".", "\\.")}" aria-current="page"`), `${mode}: ${name} marked open`);
    }
    // The name with a space travels encoded twice, and opens (and is marked open) from that link.
    assert.ok(list.text.includes(`href="/v/path-traversal-filter/${mode}/it/runbooks?page=${GUEST}"`), `${mode}: guest wifi.md linked`);
    const guest = await open(mode, GUEST);
    assert.equal(guest.status, 200, `${mode} ${GUEST}`);
    assert.match(shown(guest.text) ?? "", /^Guest Wi-Fi\n/, `${mode} ${GUEST}`);
    assert.match(guest.text, new RegExp(`page=${GUEST}" aria-current="page">Guest Wi-Fi<`), `${mode}: guest wifi.md marked open`);
    const other = await getPage(`${ORIGINS.intranet}/v/path-traversal-filter/${mode}/hr/policies`);
    assert.equal(other.status, 404, `${mode}: the mode mounts only the runbooks page`);
  }
});

test("vulnerable: ../ is stripped, ....// survives it", async () => {
  const plain = await open("vulnerable", PLAIN);
  assert.equal(plain.status, 404);
  assert.match(plain.text, NOT_FOUND);
  assert.equal(shown(plain.text), null);
  await readTrace("path-traversal-filter", fileNote("vulnerable", `${FOLDER}/etc/passwd`));

  const r = await open("vulnerable", FOUR_DOTS);
  assert.equal(r.status, 200);
  const text = shown(r.text) ?? "";
  assert.ok(text.startsWith(`${ROOT_LINE}\n`), text);
  assert.ok(text.split("\n").length <= 14, "capped at 14 lines");
  await readTrace("path-traversal-filter", fileNote("vulnerable", `${FOLDER}/${PLAIN}`));
});

test("naive: the loop removes ....//", async () => {
  const r = await open("naive", FOUR_DOTS);
  assert.equal(r.status, 404);
  assert.match(r.text, NOT_FOUND);
  assert.ok(!r.text.includes("root:x:"));
  await readTrace("path-traversal-filter", fileNote("naive", `${FOLDER}/etc/passwd`));
  // A single-encoded ../ is decoded by the query parser before the filter, so the loop sees it too.
  const single = await open("naive", SINGLE);
  assert.equal(single.status, 404);
  assert.ok(!single.text.includes("root:x:"));
});

test("naive: a double-encoded ../ passes the filter and is decoded after it", async () => {
  const r = await open("naive", DOUBLE);
  assert.equal(r.status, 200);
  const text = shown(r.text) ?? "";
  assert.ok(text.startsWith(`${ROOT_LINE}\n`), text);
  await readTrace("path-traversal-filter", fileNote("naive", `${FOLDER}/${PLAIN}`));
});

test("fixed: every payload is a 404 and the runbooks open", async () => {
  const marker = `m${Date.now()}.md`;
  for (const raw of [PLAIN, FOUR_DOTS, DOUBLE, SINGLE, "/etc/passwd", "%252fetc%252fpasswd", "..", ".", "%252e%252e", marker]) {
    const r = await open("fixed", raw);
    assert.equal(r.status, 404, raw);
    assert.match(r.text, NOT_FOUND, raw);
    assert.equal(shown(r.text), null, raw);
    assert.ok(!r.text.includes("root:x:"), raw);
  }
  await readTrace("path-traversal-filter", (e) => e["mode"] === "fixed" && e["detail"] === `refused: ${marker}`);
  const outside = (e: Record<string, unknown>) => e["mode"] === "fixed" && typeof e["detail"] === "string" && e["detail"].startsWith("file:") && !/^file: \/var\/www\/data\/runbooks\/[a-z0-9 -]+\.md$/.test(e["detail"]);
  await assert.rejects(readTrace("path-traversal-filter", outside, 1500), "no fixed trace names a file outside the folder");
  // basename() keeps only the name: a path that ends in a runbook's name opens that runbook.
  const inside = await open("fixed", "%252e%252e%252fvpn-setup.md");
  assert.equal(inside.status, 200);
  assert.match(shown(inside.text) ?? "", /VPN setup/);
  const missing = await open("fixed", "nope.md");
  for (const raw of [PLAIN, FOUR_DOTS, DOUBLE]) assert.equal((await open("fixed", raw)).text, missing.text, `${raw}: the same page as a missing runbook`);
  const odd = await getPage(`${page("fixed")}?page[]=x`);
  assert.equal(odd.status, 404, "a non-string page is not found");
});

test("a missing runbook or a NUL byte is the 404 page, not a PHP warning", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    for (const raw of ["nope.md", "nope%00.md", "nope%2500.md", "%252e%252e"]) {
      const r = await open(mode, raw);
      assert.equal(r.status, 404, `${mode} ${raw}`);
      assert.match(r.text, NOT_FOUND, `${mode} ${raw}`);
      assert.match(r.text, /<h1>Runbooks<\/h1>/, mode);
      assert.doesNotMatch(r.text, /Warning|Fatal|Something went wrong/, mode);
    }
  }
});

test("the runbook is escaped", async () => {
  // printer-reset.md has a `<` in it.
  const text = shown((await open("vulnerable", "printer-reset.md")).text) ?? "";
  assert.ok(text.includes("&lt;"), "escaped");
  assert.ok(!/<(?!\/?pre)/.test(text), "no raw tags");
});

test("the lesson has no attacker-terminal step: everything is in the Victim pane", async () => {
  assert.deepEqual(await demoFences("A01/path-traversal/filter-bypass.md"), []);
});

test("the lesson's victim links are the brief's payloads", async () => {
  const links = await demoFences("A01/path-traversal/filter-bypass.md", "victim-link");
  // Vulnerable: the VPN runbook, the plain ../ and the four dots; Naive: the four dots refused, the list,
  // the space-named runbook's own link, the double encoding; Fixed: its own two.
  assert.deepEqual(links, [
    "it/runbooks?page=vpn-setup.md",
    `it/runbooks?page=${PLAIN}`,
    `it/runbooks?page=${FOUR_DOTS}`,
    `it/runbooks?page=${FOUR_DOTS}`,
    "it/runbooks",
    `it/runbooks?page=${GUEST}`,
    `it/runbooks?page=${DOUBLE}`,
    `it/runbooks?page=${FOUR_DOTS}`,
    `it/runbooks?page=${DOUBLE}`,
  ]);
  // The space-named runbook's link is exactly what the list links to, so opening it is the click.
  const list = await getPage(page("naive"));
  assert.ok(list.text.includes(`href="/v/path-traversal-filter/naive/it/runbooks?page=${GUEST}"`), "the list's Guest Wi-Fi link");
  const naive = (await Promise.all([FOUR_DOTS, DOUBLE].map((raw) => open("naive", raw)))).map((r) => r.status);
  assert.deepEqual(naive, [404, 200], "Naive refuses the four dots, then the double encoding lands");
});

test("the browser's URL parser keeps %25 as sent", async () => {
  const links = await demoFences("A01/path-traversal/filter-bypass.md", "victim-link");
  const base = `${ORIGINS.intranet}/v/path-traversal-filter/naive/`;
  for (const link of links.filter((l) => l.includes("%25"))) {
    const url = new URL(link, base);
    assert.ok(url.search.includes(link.includes("%252e") ? "%252e" : "%2520"), url.href);
    assert.equal(url.href, base + link, "Open in Victim sends exactly the fence");
  }
  for (const link of links.filter((l) => l.includes("....//"))) assert.equal(new URL(link, base).href, base + link, "the query keeps ....// as written");
});
