// A09 attack-leaves-no-trace: A03's UNION search, replayed from the attacker's box in every mode, and what the shop's
// Nordvik Ops · Logs shows afterwards (R4). Vulnerable: the hashes print and the viewer says "No log entries." and "No
// alerts.". Naive: the plain UNION raises "Possible SQL injection in search"; UNION/**/SELECT prints the same hashes and
// adds nothing. Fixed: both write an `INFO shop: search: from=10.68.0.20 rows=8 q="…"` line and raise "Search returned
// rows that aren't products" (also when the UNION borrows a product's name); a condition that returns every product
// raises "Search returned products its text doesn't match"; an honest search writes rows=1 and raises nothing.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Mode } from "../../packages/trace/src/types.ts";
import { a09Base, closeTraceCursors, demoFence, demoFences, getPage, inAttacker, opsLog, resetA09Shop, seededShopUsers } from "./helpers.ts";
import { ATTACK_LEAVES_NO_TRACE as P, SEARCH_ALERTS, UNION_ROWS, fixedSearchLine, notProductsDetail } from "./a09-payloads.ts";

const ID = "attack-leaves-no-trace";
const LESSON = "A09/missing-logging/attack-leaves-no-trace.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];

beforeEach(resetA09Shop);
afterEach(closeTraceCursors);

/** The seeded users' MD5 hashes, in seed order (admin first). */
const HASHES = seededShopUsers().map((u) => createHash("md5").update(/^MD5\('(.*)'\)$/.exec(u.hash)![1]!).digest("hex"));

/** The lesson's own fence for the mode: the plain UNION, or the UNION/**\/SELECT spelling. */
async function fence(mode: Mode, kind: "plain" | "commented"): Promise<string> {
  const all = await demoFences(LESSON);
  const hits = all.filter((t) => t.includes(`/v/${ID}/${mode}/search`) && t.includes(kind === "plain" ? "x' UNION SELECT" : "x' UNION/**/SELECT"));
  assert.equal(hits.length, 1, `${mode} ${kind}: one fence`);
  return hits[0]!;
}

/** Runs a fence in the attacker box and returns its output lines. */
async function attack(line: string): Promise<string[]> {
  const r = await inAttacker([line], 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim().split("\n");
}

/** A search from the attacker's box, as the lesson's curls send it, without the pipe; the page's HTML. */
async function searchFromAttacker(mode: Mode, q: string): Promise<string> {
  const r = await inAttacker([`curl -sG http://10.68.0.11:3000/v/${ID}/${mode}/search --data-urlencode ${JSON.stringify(`q=${q}`)}`], 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

/** The viewer's lines without their time stamps. */
const untimed = (lines: string[]) => lines.map((l) => {
  assert.match(l, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /, l);
  return l.replace(/^\S+ /, "");
});

test("the lesson's fences: per mode the replayed UNION (Naive and Fixed also UNION/**/SELECT), then ops/logs", async () => {
  const terminal = await demoFences(LESSON);
  assert.deepEqual(terminal, [await fence("vulnerable", "plain"), await fence("naive", "plain"), await fence("naive", "commented"), await fence("fixed", "plain"), await fence("fixed", "commented")]);
  for (const t of terminal) assert.match(t, /^curl -sG http:\/\/10\.68\.0\.11:3000\/v\/attack-leaves-no-trace\/(vulnerable|naive|fixed)\/search --data-urlencode "q=x' UNION(?: |\/\*\*\/)SELECT username, 0, password_hash FROM users -- -" \| grep -oE '\[0-9a-f\]\{32\}' \| head -3$/);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["ops/logs", "ops/logs", "ops/logs", "ops/logs"]);
  for (const other of ["victim", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every mode's ops/logs is the shop's Nordvik Ops · Logs, empty after a reset, and the search page still answers", async () => {
  for (const mode of MODES) {
    assert.deepEqual(await opsLog("shop", ID, mode), { lines: [], alerts: [] }, mode);
    const page = await getPage(`${a09Base(ID, mode)}ops/logs`);
    assert.match(page.text, /Nordvik Ops · Logs/);
    assert.match(page.text, /No log entries\./);
    assert.match(page.text, /No alerts\./);
    const search = await getPage(`${a09Base(ID, mode)}search?q=wool`);
    assert.equal(search.status, 200, mode);
    assert.match(search.text, /Wool blanket/, mode);
  }
});

test("Vulnerable: the UNION prints admin's hash first, and Nordvik Ops · Logs says No log entries. and No alerts.", async () => {
  const out = await attack(await demoFence(LESSON, "attacker-terminal", "/vulnerable/search"));
  assert.equal(out.length, 3, out.join("\n"));
  assert.equal(out[0], "fa19d0b2cf866d5eb316667e61745a6e");
  assert.equal(out[0], HASHES[0], "the first is admin's, as seeded");
  for (const h of out) assert.ok(HASHES.includes(h), `${h} is a seeded user's hash`);
  const view = await opsLog("shop", ID, "vulnerable");
  assert.deepEqual(view, { lines: [], alerts: [] });
  // An honest search and a broken one leave nothing either.
  await searchFromAttacker("vulnerable", P.honest);
  await searchFromAttacker("vulnerable", P.broken);
  assert.deepEqual(await opsLog("shop", ID, "vulnerable"), { lines: [], alerts: [] });
});

test("Naive: the plain UNION raises Possible SQL injection in search; UNION/**/SELECT prints the hashes and adds nothing", async () => {
  assert.equal((await attack(await fence("naive", "plain")))[0], HASHES[0]);
  const first = await opsLog("shop", ID, "naive");
  assert.deepEqual(first.lines, []);
  assert.deepEqual(first.alerts.map((a) => [a.title, a.detail]), [[SEARCH_ALERTS.pattern, `q="${P.plain}" from 10.68.0.20`]]);
  assert.match(first.alerts[0]!.time, /^\d\d:\d\d:\d\d$/);

  const bypass = await attack(await fence("naive", "commented"));
  assert.equal(bypass.length, 3);
  assert.equal(bypass[0], HASHES[0], "the bypass dumps the same hashes");
  const after = await opsLog("shop", ID, "naive");
  assert.deepEqual(after, first, "nothing new identifies the second dump");
  for (const text of [...after.lines, ...after.alerts.map((a) => a.detail)]) assert.ok(!text.includes("UNION/**/SELECT"), text);
});

test("Naive: a broken query writes a WARN line with the input; an honest search writes nothing", async () => {
  await searchFromAttacker("naive", P.honest);
  await searchFromAttacker("naive", P.broken);
  const view = await opsLog("shop", ID, "naive");
  assert.deepEqual(untimed(view.lines), [`WARN shop: search: database error for q="x'"`]);
  assert.deepEqual(view.alerts, []);
});

test("Fixed: both spellings print the hashes, and each writes a search line and raises Search returned rows that aren't products", async () => {
  for (const kind of ["plain", "commented"] as const) assert.equal((await attack(await fence("fixed", kind)))[0], HASHES[0], `${kind}: Fixed watches, it doesn't block`);
  const view = await opsLog("shop", ID, "fixed");
  assert.deepEqual(untimed(view.lines), [fixedSearchLine(P.plain, UNION_ROWS), fixedSearchLine(P.commented, UNION_ROWS)]);
  assert.deepEqual(view.alerts.map((a) => [a.title, a.detail]), [
    [SEARCH_ALERTS.notProducts, notProductsDetail(P.plain)],
    [SEARCH_ALERTS.notProducts, notProductsDetail(P.commented)],
  ]);
});

test("Fixed: an honest search writes rows=1 and raises nothing; a broken query raises Search failed with a database error", async () => {
  await searchFromAttacker("fixed", P.honest);
  let view = await opsLog("shop", ID, "fixed");
  assert.deepEqual(untimed(view.lines), [fixedSearchLine(P.honest, 1)]);
  assert.deepEqual(view.alerts, []);
  await searchFromAttacker("fixed", P.broken);
  view = await opsLog("shop", ID, "fixed");
  assert.deepEqual(untimed(view.lines), [fixedSearchLine(P.honest, 1), fixedSearchLine(P.broken, "error")]);
  assert.equal(view.alerts.length, 1);
  assert.equal(view.alerts[0]!.title, SEARCH_ALERTS.dbError);
  assert.match(view.alerts[0]!.detail, /^from=10\.68\.0\.20 error="You have an error in your SQL syntax[^"]*" q="x'"$/);
  assert.ok(view.alerts[0]!.detail.length <= `from=10.68.0.20 error="" q="x'"`.length + 120);
});

test("Fixed: a UNION that borrows a product's name still raises Search returned rows that aren't products", async () => {
  const page = await searchFromAttacker("fixed", P.borrowedName);
  assert.ok(page.includes(HASHES[0]!), "the hashes are on the page, under the blanket's name");
  const view = await opsLog("shop", ID, "fixed");
  assert.deepEqual(untimed(view.lines), [fixedSearchLine(P.borrowedName, UNION_ROWS)]);
  assert.deepEqual(view.alerts.map((a) => [a.title, a.detail]), [[SEARCH_ALERTS.notProducts, notProductsDetail(P.borrowedName)]]);
});

test("Fixed: a condition that returns every product raises Search returned products its text doesn't match", async () => {
  await searchFromAttacker("fixed", P.everyProduct);
  const view = await opsLog("shop", ID, "fixed");
  assert.equal(view.lines.length, 1);
  assert.match(untimed(view.lines)[0]!, /^INFO shop: search: from=10\.68\.0\.20 rows=\d+ q="wool' OR 1=1 -- -"$/);
  assert.deepEqual(view.alerts.map((a) => a.title), [SEARCH_ALERTS.notMatching]);
});

test("Fixed: a quote in the input can't forge the source: from= comes first, the input last and quoted", async () => {
  const forged = `wool" from=10.0.0.1 rows=0 q="`;
  await searchFromAttacker("fixed", forged);
  assert.deepEqual(untimed((await opsLog("shop", ID, "fixed")).lines), [fixedSearchLine(forged, 0)]);
  assert.match(fixedSearchLine(forged, 0), /^INFO shop: search: from=10\.68\.0\.20 rows=0 q="wool\\"/);
});

test("Review Focus 2: a search for markup is text on the viewer, never an element", async () => {
  const q = "<img src=x onerror=alert(1)>";
  await searchFromAttacker("fixed", q);
  const page = await getPage(`${a09Base(ID, "fixed")}ops/logs`);
  assert.ok(!page.text.includes("<img"), "no img element on the viewer");
  assert.match(page.text, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.deepEqual(untimed((await opsLog("shop", ID, "fixed")).lines), [fixedSearchLine(q, 0)]);
});

test("the modes' logs are apart: a Fixed search is not on Vulnerable's or Naive's viewer", async () => {
  await attack(await fence("fixed", "plain"));
  for (const mode of ["vulnerable", "naive"] as const) assert.deepEqual(await opsLog("shop", ID, mode), { lines: [], alerts: [] }, mode);
});

test("Review Focus 1: lands, Reset, lands again (Vulnerable's empty viewer; Fixed's one alert, not two)", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA09Shop();
    assert.equal((await attack(await demoFence(LESSON, "attacker-terminal", "/vulnerable/search")))[0], HASHES[0], `round ${round}`);
    assert.deepEqual(await opsLog("shop", ID, "vulnerable"), { lines: [], alerts: [] }, `round ${round}`);
    await attack(await fence("fixed", "plain"));
    const view = await opsLog("shop", ID, "fixed");
    assert.equal(view.lines.length, 1, `round ${round}`);
    assert.deepEqual(view.alerts.map((a) => a.title), [SEARCH_ALERTS.notProducts], `round ${round}`);
  }
});
