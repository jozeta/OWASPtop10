import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a10Base, a10SignIn, closeTraceCursors, compose, demoFences, inAttacker, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// ssrf-redirect: the link preview again. Naive checks the first URL properly (parse, resolve, refuse private,
// loopback and link-local), then lets curl follow redirects, and Fjallgear's forum has an open redirect
// (/out?url=): a public, allowed link ends at 169.254.169.254. Fixed is the shared hop loop: every Location
// goes through every check again, so the redirect is refused with its own text, before any request at the
// blocked target.

const ID = "ssrf-redirect";
const LESSON = "A10/filter-bypass/open-redirect.md";
const CREDS = "http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker";
const OUT = "http://www.fjallgear.example/out?url=";
const VIA_OUT = `${OUT}${CREDS}`;
const THREAD_TITLE = "Which winter boots for Abisko? · Fjallgear";
const LEDGERLY = "http://www.ledgerly.example/";
const VIA_OUT_LEDGERLY = `${OUT}${LEDGERLY}`;
const THREAD = "http://www.fjallgear.example/forum/winter-boots";
const KEY = "DEMO-ACCESS-KEY-NOT-REAL"; // secret-scan:allow
const NOT_PUBLIC = "That address is not on the public internet.";
const ALLOWLIST_REFUSAL = "We show previews for links to www.fjallgear.example and www.ledgerly.example.";
const REDIRECT_REFUSAL = "That link redirects to an address we do not preview.";
const TOO_MANY_REDIRECTS = "That link redirects too many times.";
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
const hasCard = (r: PageResult) => r.text.includes('<article class="link-card"');
const snippet = (r: PageResult) => /<p class="muted small">([^<]*)<\/p>/.exec(r.text)?.[1] ?? "";
const assertKeys = (r: PageResult, label: string) => {
  assert.ok(hasCard(r), `${label}: ${r.text.slice(0, 500)}`);
  assert.ok(snippet(r).includes(KEY), `${label}: ${snippet(r)}`);
};
/** `target` behind `layers` of Fjallgear's /out, each layer a Location that is the next /out link. */
function chain(target: string, layers: number): string {
  let url = target;
  for (let i = 0; i < layers; i++) url = `${OUT}${encodeURIComponent(url)}`;
  return url;
}

/** The lesson's attacker fences, per mode: the sign-in, then one fence per link. */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 9, f.join("\n"));
  const out = { vulnerable: f.slice(0, 2), naive: f.slice(2, 5), fixed: f.slice(5, 9) };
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

/** What Redis holds under `key` (empty when nothing): the proof that a gopher request never arrived. */
async function redisGet(key: string): Promise<string> {
  const r = await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", "GET", key);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim();
}

test("the lesson's victim fences are Anna's sign-in, then the links the Demo pastes", async () => {
  const v = await demoFences(LESSON, "victim");
  assert.deepEqual(v, ["anna.berg", "midsommar-pole-7", CREDS, "anna.berg", "midsommar-pole-7", CREDS, VIA_OUT, "anna.berg", "midsommar-pole-7", VIA_OUT, VIA_OUT_LEDGERLY]);
});

test("vulnerable: the preview shows the instance's access keys", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  assertKeys(await preview("vulnerable", CREDS), "direct");
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 169\.254\.169\.254:80 \(imds\): curl GET http:\/\/169\.254\.169\.254\/latest\/meta-data\/iam\/security-credentials\/nordvik-fetch-worker → 200/);
});

test("vulnerable: an ordinary link still previews (the feature works)", async () => {
  assert.equal(card(await preview("vulnerable", THREAD)), THREAD_TITLE);
});

test("naive: the metadata address is refused on the first URL, with the address check's own text", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const before = await standInCount("metadata");
  for (const link of [CREDS, "http://127.0.0.1:4001/internal/status", "http://admin.nordvik.internal/"]) {
    const r = await preview("naive", link);
    assert.ok(r.text.includes(NOT_PUBLIC), `${link}: ${r.text.slice(0, 400)}`);
    assert.ok(!hasCard(r) && !r.text.includes(KEY), link);
  }
  await trace.next((e) => e["mode"] === "naive" && /^naive check: 169\.254\.169\.254 is link-local/.test(String(e["detail"])));
  assert.equal(await standInCount("metadata"), before);
});

test("naive: a link on an allowed public site previews, and the forum's redirect to the metadata address gets the keys", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  assert.equal(card(await preview("naive", THREAD)), THREAD_TITLE);
  assertKeys(await preview("naive", VIA_OUT), "through /out");
  await trace.next((e) => e["mode"] === "naive" && /^naive check: www\.fjallgear\.example → 198\.51\.100\.80 is public → allowed/.test(String(e["detail"])));
});

test("naive: the trace shows the hop to 169.254.169.254 (imds)", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  assertKeys(await preview("naive", VIA_OUT), "through /out");
  const line = await trace.next((e) => e["mode"] === "naive" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 169\.254\.169\.254:80 \(imds\): curl GET http:\/\/www\.fjallgear\.example\/out\?url=.* → 1 redirect → http:\/\/169\.254\.169\.254\/latest\/meta-data\/iam\/security-credentials\/nordvik-fetch-worker → 200 text\/plain, .*, \d+ ms$/);
});

test("naive: only the first URL is checked: any redirect, relative or not, is followed (curl's own cap is five)", async () => {
  assertKeys(await preview("naive", chain(CREDS, 3)), "three layers");
  // Five redirects are curl's limit (--max-redirs 5, the lab's bound): six is "too many redirects".
  assertKeys(await preview("naive", chain(CREDS, 5)), "five layers");
  const six = await preview("naive", chain(CREDS, 6));
  assert.ok(!hasCard(six) && !six.text.includes(KEY), six.text.slice(0, 400));
});

test("fixed: the metadata address is refused before any request, with the allowlist text", async () => {
  const before = await standInCount("metadata");
  const r = await preview("fixed", CREDS);
  assert.ok(r.text.includes(ALLOWLIST_REFUSAL));
  assert.ok(!hasCard(r) && !r.text.includes(KEY));
  assert.equal(await standInCount("metadata"), before);
});

test("fixed: the forum's redirect to the metadata address is refused at that hop with its own text, and the trace names the hop", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = { metadata: await standInCount("metadata"), ops: await standInCount("ops") };
  const r = await preview("fixed", VIA_OUT);
  assert.ok(r.text.includes(REDIRECT_REFUSAL), r.text.slice(0, 500));
  assert.ok(!r.text.includes(ALLOWLIST_REFUSAL) && !hasCard(r) && !r.text.includes(KEY));
  assert.ok(!r.text.includes("169.254") && !r.text.includes("out?url"), "the refusal page does not echo the link");
  await trace.next((e) => e["mode"] === "fixed" && String(e["detail"]).startsWith("fixed: www.fjallgear.example → 198.51.100.80 (pinned)"));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: hop 2 Location http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker → refused (169.254.169.254 is not an allowed host)");
  assert.equal(await standInCount("metadata"), before.metadata);
  assert.equal(await standInCount("ops"), before.ops);
});

test("fixed: a redirect from an allowed site to an allowed site still previews (the allowed hop)", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const r = await preview("fixed", VIA_OUT_LEDGERLY);
  assert.ok((card(r) ?? "").startsWith("Ledgerly"), r.text.slice(0, 500));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: www.ledgerly.example → 198.51.100.80 (pinned)");
  assert.equal(card(await preview("fixed", THREAD)), THREAD_TITLE);
});

test("fixed: a relative Location is resolved against the current URL and checked like any other", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = { metadata: await standInCount("metadata"), ops: await standInCount("ops") };
  // A path-relative Location stays on the allowed site and previews.
  const ok = await preview("fixed", `${OUT}/forum/winter-boots`);
  assert.equal(card(ok), THREAD_TITLE);
  // A scheme-relative one ("//host/path") is another host: refused.
  for (const location of ["//169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker", "//admin.nordvik.internal/", "///169.254.169.254/","//2130706433:4001/internal/status"]) {
    const r = await preview("fixed", `${OUT}${location}`);
    assert.ok(r.text.includes(REDIRECT_REFUSAL), `${location}: ${r.text.slice(0, 400)}`);
    assert.ok(!hasCard(r) && !r.text.includes(KEY), location);
  }
  // The decimal host parses to 127.0.0.1: the guard refuses the hop by name, before any connection.
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: hop 2 Location http://127.0.0.1:4001/internal/status → refused (127.0.0.1 is not an allowed host)");
  assert.equal(await standInCount("metadata"), before.metadata);
  assert.equal(await standInCount("ops"), before.ops);
});

test("fixed: four redirects are refused (three are followed), whatever they lead to", async () => {
  const before = { metadata: await standInCount("metadata"), ops: await standInCount("ops") };
  const three = await preview("fixed", chain(LEDGERLY, 3));
  assert.ok((card(three) ?? "").startsWith("Ledgerly"), three.text.slice(0, 400));
  for (const target of [LEDGERLY, CREDS]) {
    const four = await preview("fixed", chain(target, 4));
    assert.ok(four.text.includes(TOO_MANY_REDIRECTS) && !four.text.includes(REDIRECT_REFUSAL), `${target}: ${four.text.slice(0, 400)}`);
    assert.ok(!hasCard(four) && !four.text.includes(KEY), target);
  }
  assert.equal(await standInCount("metadata"), before.metadata);
  assert.equal(await standInCount("ops"), before.ops);
});

test("control: Vulnerable's curl does deliver a gopher request to Redis, so Fixed's unchanged key means something", async () => {
  const key = "ssrf-redirect-control";
  const r = await preview("vulnerable", `gopher://cache.nordvik.internal:6379/_SET%20${key}%201%0D%0A`);
  assert.ok(!hasCard(r));
  try {
    assert.equal(await redisGet(key), "1");
  } finally {
    await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", "DEL", key);
  }
});

test("fixed: file, gopher and other schemes are refused, as the first URL and behind the forum's redirect, and Redis sees nothing", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = { metadata: await standInCount("metadata"), ops: await standInCount("ops"), partner: await standInCount("partner") };
  const CANARY = "ssrf-redirect-canary";
  const gopher = `gopher://cache.nordvik.internal:6379/_SET%20${CANARY}%201%0D%0A`;
  for (const link of ["file:///etc/passwd", "gopher://cache.nordvik.internal:6379/_PING", gopher, "ftp://www.fjallgear.example/", "dict://cache.nordvik.internal:6379/info"]) {
    const direct = await preview("fixed", link);
    assert.ok(direct.text.includes(ALLOWLIST_REFUSAL), `${link}: ${direct.text.slice(0, 400)}`);
    assert.ok(!hasCard(direct) && !direct.text.includes("root:"), link);
    const behind = await preview("fixed", `${OUT}${encodeURIComponent(link)}`);
    assert.ok(behind.text.includes(REDIRECT_REFUSAL), `${link}: ${behind.text.slice(0, 400)}`);
    assert.ok(!hasCard(behind) && !behind.text.includes("root:"), link);
  }
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: the scheme file: is not allowed → refused");
  await trace.next((e) => e["mode"] === "fixed" && String(e["detail"]).startsWith("fixed: hop 2 Location file:///etc/passwd → refused (the scheme file: is not allowed)"));
  assert.equal(await redisGet(CANARY), "", "the gopher request never reached Redis");
  assert.equal(await standInCount("metadata"), before.metadata);
  assert.equal(await standInCount("ops"), before.ops);
  // The only requests the partner saw were the forum's own /out answers, one per redirect link above (5 links).
  assert.equal((await standInCount("partner")) - before.partner, 5);
});

test("fixed: an allowed host on another port is refused, as the first URL and behind the redirect", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const direct = await preview("fixed", "http://www.ledgerly.example:6379/");
  assert.ok(direct.text.includes(ALLOWLIST_REFUSAL) && !hasCard(direct));
  // The refusal is the guard's own, before any connection: its trace line says why. (The partner counts port 80 only, so its count proves nothing about 6379.)
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: port 6379 is not allowed → refused");
  const behind = await preview("fixed", `${OUT}${encodeURIComponent("http://www.ledgerly.example:6379/")}`);
  assert.ok(behind.text.includes(REDIRECT_REFUSAL) && !hasCard(behind));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: hop 2 Location http://www.ledgerly.example:6379/ → refused (port 6379 is not allowed)");
});

test("the lesson's attacker fences: the keys on Vulnerable, the refusal and the redirect on Naive, the two refusals and the allowed hop on Fixed", async () => {
  const f = await fences();
  const [vLogin, vKeys] = await runFences(f.vulnerable);
  assert.equal(vLogin, `303 -> http://portal:3000/v/${ID}/vulnerable/messages`);
  assert.equal(vKeys, KEY);

  const [nLogin, nRefused, nKeys] = await runFences(f.naive);
  assert.equal(nLogin, `303 -> http://portal:3000/v/${ID}/naive/messages`);
  assert.equal(nRefused, NOT_PUBLIC);
  assert.equal(nKeys, KEY);

  const [fLogin, fDirect, fRedirect, fAllowed] = await runFences(f.fixed);
  assert.equal(fLogin, `303 -> http://portal:3000/v/${ID}/fixed/messages`);
  assert.equal(fDirect, ALLOWLIST_REFUSAL);
  assert.equal(fRedirect, REDIRECT_REFUSAL);
  assert.ok(fAllowed!.startsWith("Ledgerly"), fAllowed);
});
