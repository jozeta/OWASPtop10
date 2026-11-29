import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a10Base, a10SignIn, closeTraceCursors, demoFences, inAttacker, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// ssrf-link-preview: a message's link preview is fetched by the worker from inside Nordvik's network.
// Vulnerable fetches any link, so http://admin.nordvik.internal/ shows Nordvik Ops (deploy token, customer
// list). Naive refuses names ending in .internal, and a trailing dot gets past it. Fixed allows two
// sites, refuses everything else before any request (Ops's request count stays put) and still previews
// the Fjallgear thread.

const ID = "ssrf-link-preview";
const LESSON = "A10/internal-services/link-preview.md";
const OPS = "http://admin.nordvik.internal/";
const OPS_DOT = "http://admin.nordvik.internal./";
const OPS_CUSTOMERS = "http://admin.nordvik.internal/customers";
const THREAD = "http://www.fjallgear.example/forum/winter-boots";
const THREAD_TITLE = "Which winter boots for Abisko? · Fjallgear";
const TOKEN = "DEMO-DEPLOY-TOKEN-NOT-REAL"; // secret-scan:allow
const INTERNAL_REFUSAL = "We do not preview internal addresses.";
const ALLOWLIST_REFUSAL = "We show previews for links to www.fjallgear.example and www.ledgerly.example.";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];

beforeEach(resetA10);
afterEach(closeTraceCursors);

/** Anna sends a message with `link` on `mode`'s Messages page. */
async function preview(mode: Mode, link: string): Promise<PageResult> {
  const base = a10Base(ID, mode);
  const cookie = await a10SignIn(base);
  const r = await postForm(`${base}/messages`, { message: "Hi", link }, cookie);
  assert.equal(r.status, 200, r.text.slice(0, 300));
  return r;
}

const card = (r: PageResult) => /<article class="link-card"[^>]*><h2>([^<]*)<\/h2>/.exec(r.text)?.[1];

/** The lesson's attacker fences, per mode: the sign-in, then one fence per link. */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 10, f.join("\n"));
  const out = { vulnerable: f.slice(0, 3), naive: f.slice(3, 6), fixed: f.slice(6, 10) };
  for (const mode of MODES) {
    for (const fence of out[mode]) {
      assert.ok(fence.includes(`/v/${ID}/${mode}/`), `${mode}: ${fence}`);
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`~/${other}.jar`), `${mode}: ${fence}`);
    }
    assert.ok(out[mode][0]!.includes(`-c ~/${mode}.jar`), out[mode][0]);
  }
  return out;
}

async function runFences(lines: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const line of lines) {
    const r = await inAttacker([line]);
    assert.equal(r.code, 0, `${line}\n${r.stdout}${r.stderr}`);
    out.push(r.stdout.trim());
  }
  return out;
}

test("vulnerable: the trace names 10.69.0.20:80 (backend)", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  assert.equal(card(await preview("vulnerable", OPS)), "Nordvik Ops");
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 10\.69\.0\.20:80 \(backend\): curl GET http:\/\/admin\.nordvik\.internal\/ → 200 text\/html, [\d.]+ (KB|bytes), \d+ ms$/);
});

test("the lesson's victim fences are Anna's sign-in, then the links the Demo pastes", async () => {
  const v = await demoFences(LESSON, "victim");
  assert.deepEqual(v, ["anna.berg", "midsommar-pole-7", OPS, OPS_CUSTOMERS, "anna.berg", "midsommar-pole-7", OPS, OPS_DOT, "anna.berg", "midsommar-pole-7", OPS, THREAD]);
});

test("vulnerable: the preview shows Nordvik Ops and its deploy token", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const r = await preview("vulnerable", OPS);
  assert.equal(card(r), "Nordvik Ops");
  assert.ok(r.text.includes(TOKEN), r.text.slice(0, 800));
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 10\.69\.0\.20:80 \(backend\): curl GET http:\/\/admin\.nordvik\.internal\/ → 200 text\/html, /);
});

test("vulnerable: the customers page leaks Erik", async () => {
  const r = await preview("vulnerable", OPS_CUSTOMERS);
  assert.equal(card(r), "Nordvik Ops");
  assert.ok(r.text.includes("erik.lund"), r.text.slice(0, 1200));
  assert.ok(r.text.includes("erik.lund@nordvik.example"), r.text.slice(0, 1200));
});

test("vulnerable: an ordinary link still previews (the feature works)", async () => {
  assert.equal(card(await preview("vulnerable", THREAD)), THREAD_TITLE);
});

test("naive: .internal is refused, the trailing dot is not", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const refused = await preview("naive", OPS);
  assert.ok(refused.text.includes(INTERNAL_REFUSAL));
  assert.ok(!refused.text.includes(TOKEN) && card(refused) === undefined);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: admin.nordvik.internal is localhost or ends in .internal → refused");
  const dotted = await preview("naive", OPS_DOT);
  assert.equal(card(dotted), "Nordvik Ops");
  assert.ok(dotted.text.includes(TOKEN), dotted.text.slice(0, 800));
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: admin.nordvik.internal. does not end in .internal → allowed");
  // A parser differential: WHATWG URL reads the host of http://x\@admin.nordvik.internal/ as "x", curl reads the userinfo "x\" and host admin.nordvik.internal.
  const differential = await preview("naive", "http://x\\@admin.nordvik.internal/");
  assert.equal(card(differential), "Nordvik Ops");
  assert.ok(differential.text.includes(TOKEN));
  // localhost is refused by name too; the customer list leaks through the dot as well.
  assert.ok((await preview("naive", "http://localhost:4001/")).text.includes(INTERNAL_REFUSAL));
  assert.ok((await preview("naive", "http://admin.nordvik.internal./customers")).text.includes("erik.lund@nordvik.example"));
});

test("fixed: both refused before any request", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = { ops: await standInCount("ops"), metadata: await standInCount("metadata") };
  for (const link of [OPS, OPS_DOT, OPS_CUSTOMERS, "HTTP://ADMIN.NORDVIK.INTERNAL/", "http://10.69.0.20/", "http://169.254.169.254/latest/meta-data/", "http://2130706433/", "http://[::ffff:10.69.0.20]/", "http://0xa450014/", "file:///etc/passwd", "FILE:///etc/passwd", "gopher://admin.nordvik.internal:80/_x", "http://www.fjallgear.example@admin.nordvik.internal/", "http://www.fjallgear.example./", "http://www.fjallgear.example:8080/", "http://x\\@admin.nordvik.internal/", "not a url"]) {
    const r = await preview("fixed", link);
    assert.ok(r.text.includes(ALLOWLIST_REFUSAL), `${link}: ${r.text.slice(0, 400)}`);
    assert.equal(card(r), undefined, link);
    assert.ok(!r.text.includes(TOKEN) && !r.text.includes("erik.lund"), link);
    // A refusal page never echoes the refused link back (no token, no hidden field, an empty form).
    assert.ok(!r.text.includes("admin.nordvik.internal"), link);
  }
  assert.equal(await standInCount("ops"), before.ops, "Ops saw no request");
  assert.equal(await standInCount("metadata"), before.metadata, "the metadata service saw no request");
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: admin.nordvik.internal is not an allowed host → refused");
});

test("fixed: the Fjallgear thread previews, from the pinned address", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const r = await preview("fixed", THREAD);
  assert.equal(card(r), THREAD_TITLE);
  assert.ok(r.text.includes("www.fjallgear.example"));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: www.fjallgear.example → 198.51.100.80 (pinned)");
  const fetched = await trace.next((e) => e["mode"] === "fixed" && e["kind"] === "fetch");
  assert.match(String(fetched["detail"]), /^fetch worker → 198\.51\.100\.80:80 \(internet\): pinned GET http:\/\/www\.fjallgear\.example\/forum\/winter-boots → 200, /);
  // The other allowed site, and an upper-case scheme and host, are the same sites.
  assert.equal(card(await preview("fixed", "HTTP://WWW.LEDGERLY.EXAMPLE/")) !== undefined, true);
});

test("fixed: a redirect from an allowed site to Ops or the metadata service is refused at that hop, before any request", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = { ops: await standInCount("ops"), metadata: await standInCount("metadata") };
  for (const to of [OPS, OPS_DOT, "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd", "http://10.69.0.20/"]) {
    const r = await preview("fixed", `http://www.fjallgear.example/out?url=${encodeURIComponent(to)}`);
    assert.ok(r.text.includes(ALLOWLIST_REFUSAL), `${to}: ${r.text.slice(0, 400)}`);
    assert.ok(!r.text.includes(TOKEN) && card(r) === undefined, to);
  }
  assert.equal(await standInCount("ops"), before.ops);
  assert.equal(await standInCount("metadata"), before.metadata);
  await trace.next((e) => e["mode"] === "fixed" && /^fixed: hop 2 Location http:\/\/169\.254\.169\.254\/latest\/meta-data\/ → refused/.test(String(e["detail"])));
});

test("fixed: a slow answer and a huge one are cut off, with no body in the page", async () => {
  const started = Date.now();
  const slow = await preview("fixed", "http://www.fjallgear.example/media/slow");
  assert.ok(Date.now() - started < 6000, `answered in ${Date.now() - started} ms`);
  assert.ok(slow.text.includes("That link could not be previewed."), slow.text.slice(0, 400));
  const huge = await preview("fixed", "http://www.fjallgear.example/media/huge.bin");
  assert.ok(huge.text.includes("That link could not be previewed."), huge.text.slice(0, 400));
  assert.equal(card(huge), undefined);
});

test("the lesson's attacker fences: the token on Vulnerable, the refusal and the bypass on Naive, the allowlist on Fixed", async () => {
  const f = await fences();
  const [, token, erik] = await (async () => {
    const [login, ...rest] = f.vulnerable;
    assert.equal((await runFences([login!]))[0], `303 -> http://portal:3000/v/${ID}/vulnerable/messages`);
    return [login, ...(await runFences(rest))];
  })();
  assert.equal(token, TOKEN);
  assert.equal(erik, "erik.lund@nordvik.example");

  const [nLogin, nRefused, nBypass] = await runFences(f.naive);
  assert.equal(nLogin, `303 -> http://portal:3000/v/${ID}/naive/messages`);
  assert.equal(nRefused, INTERNAL_REFUSAL);
  assert.equal(nBypass, TOKEN);

  const before = await standInCount("ops");
  const [fLogin, fAdmin, fDot, fThread] = await runFences(f.fixed);
  assert.equal(fLogin, `303 -> http://portal:3000/v/${ID}/fixed/messages`);
  assert.equal(fAdmin, ALLOWLIST_REFUSAL);
  assert.equal(fDot, ALLOWLIST_REFUSAL);
  assert.equal(fThread, "Which winter boots for Abisko?");
  assert.equal(await standInCount("ops"), before, "the Fixed fences sent nothing to Ops");
});
