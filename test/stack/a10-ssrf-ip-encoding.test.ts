import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a10Base, a10SignIn, closeTraceCursors, demoFences, inAttacker, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// ssrf-ip-encoding: the link preview again, now behind a regex over the link's text. The worker's own
// loopback status page (127.0.0.1:4001, "Nordvik fetch worker" and its fake Ledgerly key) is the target.
// Vulnerable fetches it directly. Naive's regex refuses the dotted spelling and lets decimal, hex and octal
// through (curl reads them as 127.0.0.1); its "[" rule refuses every IPv6 spelling. Fixed allows two
// sites, parses the link first (the parsed hostname is 127.0.0.1 for every encoding) and refuses all.

const ID = "ssrf-ip-encoding";
const LESSON = "A10/filter-bypass/ip-encoding.md";
const DIRECT = "http://127.0.0.1:4001/internal/status";
const DECIMAL = "http://2130706433:4001/internal/status";
const HEX = "http://0x7f000001:4001/internal/status";
const OCTAL = "http://0177.0.0.1:4001/internal/status";
const MAPPED = "http://[::ffff:127.0.0.1]:4001/internal/status";
const THREAD = "http://www.fjallgear.example/forum/winter-boots";
const KEY = "DEMO-LEDGERLY-API-KEY-NOT-REAL"; // secret-scan:allow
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

const snippet = (r: PageResult) => /<p class="muted small">([^<]*)<\/p>/.exec(r.text)?.[1];
const hasCard = (r: PageResult) => r.text.includes('<article class="link-card"');
/** The card shows the worker's status page: its name and its key. */
function assertStatusCard(r: PageResult, label: string): void {
  assert.ok(hasCard(r), `${label}: ${r.text.slice(0, 500)}`);
  const text = snippet(r) ?? "";
  assert.ok(text.startsWith("Nordvik fetch worker"), `${label}: ${text}`);
  assert.ok(text.includes(KEY), `${label}: ${text}`);
}

/** The lesson's attacker fences, per mode: the sign-in, then one fence per link. */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 12, f.join("\n"));
  const out = { vulnerable: f.slice(0, 2), naive: f.slice(2, 7), fixed: f.slice(7, 12) };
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

test("the lesson's victim fences are Anna's sign-in, then the links the Demo pastes", async () => {
  const v = await demoFences(LESSON, "victim");
  assert.deepEqual(v, ["anna.berg", "midsommar-pole-7", DIRECT, "anna.berg", "midsommar-pole-7", DIRECT, DECIMAL, HEX, OCTAL, "anna.berg", "midsommar-pole-7", DECIMAL, THREAD]);
});

test("the fetcher image's curl reads decimal, hex and octal as 127.0.0.1 (and the mapped IPv6 form too)", async () => {
  for (const link of [DIRECT, DECIMAL, HEX, OCTAL, MAPPED, "http://0x7f.1:4001/internal/status", "http://0:4001/internal/status"]) {
    const r = await preview("vulnerable", link);
    assertStatusCard(r, link);
  }
});

test("vulnerable: the preview shows the worker's status page and its key", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  assertStatusCard(await preview("vulnerable", DIRECT), "direct");
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 127\.0\.0\.1:4001 \(the worker itself\): curl GET http:\/\/127\.0\.0\.1:4001\/internal\/status → 200 text\/plain/);
});

test("vulnerable: an ordinary link still previews (the feature works)", async () => {
  const r = await preview("vulnerable", THREAD);
  assert.ok(r.text.includes("<h2>Which winter boots for Abisko?"));
});

test("naive: the dotted address is refused; decimal, hex and octal get the same page", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const refused = await preview("naive", DIRECT);
  assert.ok(refused.text.includes(INTERNAL_REFUSAL));
  assert.ok(!hasCard(refused) && !refused.text.includes(KEY));
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: http://127.0.0.1 matches the internal-address pattern → refused");
  for (const [name, link, written] of [["decimal", DECIMAL, "http://2130706433"], ["hex", HEX, "http://0x7f000001"], ["octal", OCTAL, "http://0177.0.0.1"]] as const) {
    assertStatusCard(await preview("naive", link), name);
    await trace.next((e) => e["mode"] === "naive" && e["detail"] === `naive filter: ${written} does not match the internal-address pattern → allowed`);
  }
  // The pattern's "[" rule refuses every IPv6 spelling, the mapped one included.
  const mapped = await preview("naive", MAPPED);
  assert.ok(mapped.text.includes(INTERNAL_REFUSAL) && !hasCard(mapped));
  assert.ok((await preview("naive", "http://localhost:4001/internal/status")).text.includes(INTERNAL_REFUSAL));
  assert.ok((await preview("naive", "http://10.69.0.20/")).text.includes(INTERNAL_REFUSAL));
});

test("fixed: every spelling is refused before any request, and the trace says the parsed hostname is 127.0.0.1", async () => {
  const before = { ops: await standInCount("ops"), metadata: await standInCount("metadata") };
  const spellings: [string, string][] = [
    [DIRECT, "127.0.0.1"],
    [DECIMAL, "127.0.0.1"],
    [HEX, "127.0.0.1"],
    [OCTAL, "127.0.0.1"],
    ["http://0x7f.1:4001/internal/status", "127.0.0.1"],
    ["http://127.1:4001/internal/status", "127.0.0.1"],
    ["http://0:4001/internal/status", "0.0.0.0"],
    ["http://[::1]:4001/internal/status", "[::1]"],
    [MAPPED, "[::ffff:7f00:1]"],
  ];
  for (const [link, host] of spellings) {
    // A fresh cursor per link: only this link's note can satisfy the assertion.
    const trace = await traceCursor(ID, "portal", "fixed");
    const r = await preview("fixed", link);
    assert.ok(r.text.includes(ALLOWLIST_REFUSAL), `${link}: ${r.text.slice(0, 400)}`);
    assert.ok(!hasCard(r) && !r.text.includes(KEY), link);
    assert.ok(!r.text.includes("4001") && !r.text.includes("2130706433"), `${link}: the refusal page does not echo the link`);
    const note = await trace.next((e) => e["mode"] === "fixed" && e["kind"] === "note");
    assert.equal(note["detail"], `fixed: ${host} is not an allowed host → refused`, link);
    await closeTraceCursors();
  }
  assert.equal(await standInCount("ops"), before.ops);
  assert.equal(await standInCount("metadata"), before.metadata);
});

test("fixed: the Fjallgear thread still previews, from the pinned address", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const r = await preview("fixed", THREAD);
  assert.ok(r.text.includes("<h2>Which winter boots for Abisko?"));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: www.fjallgear.example → 198.51.100.80 (pinned)");
});

test("fixed: a redirect from an allowed site to the status page in any spelling is refused at that hop", async () => {
  for (const to of [DECIMAL, HEX, OCTAL, MAPPED]) {
    const r = await preview("fixed", `http://www.fjallgear.example/out?url=${encodeURIComponent(to)}`);
    assert.ok(r.text.includes(ALLOWLIST_REFUSAL), `${to}: ${r.text.slice(0, 400)}`);
    assert.ok(!hasCard(r) && !r.text.includes(KEY), to);
  }
});

test("the lesson's attacker fences: the key on Vulnerable, the refusal and three bypasses on Naive, the allowlist on Fixed", async () => {
  const f = await fences();
  const [vLogin, vKey] = await runFences(f.vulnerable);
  assert.equal(vLogin, `303 -> http://portal:3000/v/${ID}/vulnerable/messages`);
  assert.equal(vKey, KEY);

  const [nLogin, nRefused, nDecimal, nHex, nOctal] = await runFences(f.naive);
  assert.equal(nLogin, `303 -> http://portal:3000/v/${ID}/naive/messages`);
  assert.equal(nRefused, INTERNAL_REFUSAL);
  assert.deepEqual([nDecimal, nHex, nOctal], [KEY, KEY, KEY]);

  const [fLogin, fDecimal, fHex, fOctal, fThread] = await runFences(f.fixed);
  assert.equal(fLogin, `303 -> http://portal:3000/v/${ID}/fixed/messages`);
  assert.deepEqual([fDecimal, fHex, fOctal], [ALLOWLIST_REFUSAL, ALLOWLIST_REFUSAL, ALLOWLIST_REFUSAL]);
  assert.equal(fThread, "Which winter boots for Abisko?");
});
