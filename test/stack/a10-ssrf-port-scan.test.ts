import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a10Base, a10SignIn, closeTraceCursors, demoFences, inAttacker, partnerLog, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// ssrf-port-scan: the portal's "Send a test event" is fetched by the worker, and what the page says about
// the delivery maps the backend network. Vulnerable reports curl's error text, the status and the address,
// so a sweep finds the four live hosts and then the open ports, Redis among them. Naive hides the error
// text but still says "delivered" for anything that speaks HTTP, which maps those services. Fixed allows
// one registered hook, refuses every other endpoint with one text before any connection (Ops's request
// count stays put) and still delivers the test event to Ledgerly.

const ID = "ssrf-port-scan";
const LESSON = "A10/port-scanning/webhook-test.md";
const OPS = "http://admin.nordvik.internal/";
const REDIS = "http://10.69.0.21:6379/";
const CLOSED = "http://10.69.0.20:81/";
const DEAD = "http://10.69.0.30/";
const HOOK = "http://hooks.ledgerly.example/nordvik";
const REFUSAL = "Webhooks can only go to a registered integration (hooks.ledgerly.example).";
const NAIVE_FAILURE = "We could not deliver the test event.";
const HOSTS = ["10", "12", "20", "21"];
const OPEN = ["10:4000", "20:80", "21:6379"];
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const started = Date.now();

beforeEach(resetA10);
afterEach(closeTraceCursors);
after(() => {
  const seconds = (Date.now() - started) / 1000;
  console.log(`# a10-ssrf-port-scan: ${seconds.toFixed(1)} s in all`);
  // The limit is the lab's own on a developer machine; shared CI runners are slower, so there it is only logged.
  if (!process.env["CI"]) assert.ok(seconds < 30, `the file took ${seconds.toFixed(1)} s, the limit is 30`);
});

/** Anna sends a test event to `endpoint` on `mode`'s Webhook page. */
async function sendTest(mode: Mode, endpoint: string, cookie?: string): Promise<PageResult> {
  const base = a10Base(ID, mode);
  const r = await postForm(`${base}/integrations/webhook`, { endpoint }, cookie ?? (await a10SignIn(base)));
  assert.equal(r.status, 200, r.text.slice(0, 300));
  return r;
}

/** The answer the page shows: its notice or alert, as text. */
const answer = (r: PageResult) => /<p class="(?:notice|alert)" role="(?:status|alert)">([^<]*)<\/p>/.exec(r.text)?.[1] ?? `no answer in: ${r.text.slice(0, 300)}`;

/** The lesson's attacker fences, per mode. */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 14, f.join("\n"));
  const out = { vulnerable: f.slice(0, 4), naive: f.slice(4, 9), fixed: f.slice(9, 14) };
  for (const mode of MODES) {
    for (const fence of out[mode]) {
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`~/${other}.jar`), `${mode}: ${fence}`);
      assert.ok(!/\s(-K|--config|--next|-:|--url|--proto)/.test(fence), `no curl or ffuf option that changes the target: ${fence}`);
      if (fence.startsWith("ffuf")) {
        assert.match(fence, /(^| )-t 4( |$)/, `every ffuf fence keeps to the worker's four slots: ${fence}`);
        assert.ok(fence.includes(`/v/${ID}/${mode}/integrations/webhook`), `${mode}: ${fence}`);
        assert.ok(fence.includes(`~/${mode}.jar`), `${mode}: ${fence}`);
      }
    }
    assert.ok(out[mode][0]!.includes(`-c ~/${mode}.jar`), out[mode][0]);
  }
  return out;
}

/** Runs one fence in the attacker box, as the presenter's Send does (one line to the shell). */
async function run(line: string): Promise<string[]> {
  const r = await inAttacker([line]);
  assert.equal(r.code, 0, `${line}\n${r.stdout}${r.stderr}`);
  return r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
}

test("the lesson's victim fences are Anna's sign-in, then the endpoints the Demo pastes", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), ["anna.berg", "midsommar-pole-7", OPS, CLOSED, DEAD, REDIS, "anna.berg", "midsommar-pole-7", OPS, CLOSED, "anna.berg", "midsommar-pole-7", OPS, HOOK]);
});

test("vulnerable: the page says what happened, the status and address, or curl's error", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const base = a10Base(ID, "vulnerable");
  const cookie = await a10SignIn(base);
  assert.match(answer(await sendTest("vulnerable", OPS, cookie)), /^Delivered: HTTP 404 from 10\.69\.0\.20 port 80 in \d+ ms$/);
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 10\.69\.0\.20:80 \(backend\): curl POST http:\/\/admin\.nordvik\.internal\/ → 404 /);
  assert.match(answer(await sendTest("vulnerable", CLOSED, cookie)), /^Could not deliver: \(7\) Failed to connect to 10\.69\.0\.20 port 81 after \d+ ms/);
  assert.match(answer(await sendTest("vulnerable", DEAD, cookie)), /^Could not deliver: \(28\) Failed to connect to 10\.69\.0\.30 port 80 after \d+ ms: Timeout was reached$/);
  assert.match(answer(await sendTest("vulnerable", REDIS, cookie)), /^Could not deliver: \(52\) Empty reply from server$/);
});

test("vulnerable: the sweep finds the four live hosts and the three open ports, Redis among them (the same twice)", async () => {
  const f = (await fences()).vulnerable;
  assert.deepEqual(await run(f[0]!), [`303 -> http://portal:3000/v/${ID}/vulnerable/integrations/webhook`]);
  assert.deepEqual(await run(f[1]!), HOSTS);
  assert.deepEqual((await run(f[2]!)), [], "writing the host list prints nothing");
  assert.deepEqual(await run(f[3]!), OPEN);
  // Stable: the port sweep again gives the same list (no 503s from the worker slots). The 7 s host sweep is run twice by hand (task report), not here, to keep the file under 30 s.
  assert.deepEqual(await run(f[3]!), OPEN);
});

test("naive: the error text is gone, delivered still maps 10:4000 and 20:80", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const base = a10Base(ID, "naive");
  const cookie = await a10SignIn(base);
  assert.equal(answer(await sendTest("naive", OPS, cookie)), "Test event delivered (HTTP 404).");
  for (const endpoint of [CLOSED, DEAD, REDIS]) {
    const r = await sendTest("naive", endpoint, cookie);
    assert.equal(answer(r), `Could not deliver: ${NAIVE_FAILURE}`, endpoint);
    assert.ok(!/refused|timed out|Empty reply|curl/i.test(r.text.replace(/<nav[\s\S]*?<\/nav>/, "")), `no curl text for ${endpoint}`);
  }
  await trace.next((e) => e["mode"] === "naive" && /^naive: the error text is hidden/.test(String(e["detail"])));
  const f = (await fences()).naive;
  assert.deepEqual(await run(f[0]!), [`303 -> http://portal:3000/v/${ID}/naive/integrations/webhook`]);
  assert.deepEqual(await run(f[1]!), ["30"], "every one of the 30 hosts reads the same");
  assert.deepEqual(await run(f[2]!), []);
  assert.deepEqual(await run(f[3]!), [], "no port separates by its error");
  assert.deepEqual(await run(f[4]!), ["10:4000", "20:80"]);
  assert.deepEqual(await run(f[4]!), ["10:4000", "20:80"]);
});

test("fixed: every scan request gets the byte-identical refusal and nothing connects", async () => {
  const base = a10Base(ID, "fixed");
  const cookie = await a10SignIn(base);
  const opsBefore = await standInCount("ops");
  const partnerBefore = await standInCount("partner");
  const scan = [
    ...Array.from({ length: 30 }, (_, i) => `http://10.69.0.${i + 1}/`),
    ...HOSTS.flatMap((h) => [21, 22, 25, 80, 443, 3000, 4000, 4001, 5432, 6379, 8000, 8080].map((p) => `http://10.69.0.${h}:${p}/`)),
    OPS, REDIS, CLOSED, DEAD, "http://hooks.ledgerly.example:8080/", "http://hooks.ledgerly.example@10.69.0.20/", "http://[::ffff:10.69.0.20]/", "http://169.254.169.254/", "gopher://10.69.0.21:6379/_PING", "file:///etc/passwd", "HTTP://ADMIN.NORDVIK.INTERNAL/",
  ];
  const first = await sendTest("fixed", scan[0]!, cookie);
  assert.equal(answer(first), REFUSAL);
  for (const endpoint of scan) {
    const r = await sendTest("fixed", endpoint, cookie);
    assert.equal(r.text, first.text, `the refusal for ${endpoint} differs`);
  }
  assert.ok(!first.text.includes("10.69"), "the refusal does not echo the endpoint");
  assert.equal(await standInCount("ops"), opsBefore, "Ops saw no request");
  assert.equal(await standInCount("partner"), partnerBefore, "the partner saw no request");
});

test("fixed: the lesson's sweep finds nothing, the same refusal for every request", async () => {
  const opsBefore = await standInCount("ops");
  const f = (await fences()).fixed;
  assert.deepEqual(await run(f[0]!), [`303 -> http://portal:3000/v/${ID}/fixed/integrations/webhook`]);
  assert.deepEqual(await run(f[1]!), [], "no host separates");
  assert.deepEqual(await run(f[2]!), []);
  assert.deepEqual(await run(f[3]!), [], "no port separates");
  assert.deepEqual(await run(f[4]!), ["Test event delivered (HTTP 200)"]);
  assert.equal(await standInCount("ops"), opsBefore, "the Fixed sweep sent nothing to Ops");
});

test("fixed: the Ledgerly hook receives the test event", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const r = await sendTest("fixed", HOOK);
  assert.equal(answer(r), "Test event delivered (HTTP 200).");
  assert.ok(!/ms|10\.69|198\.51/.test(answer(r)), "no address and no timing in the answer");
  const log = await partnerLog("deliveries");
  assert.equal(log.length, 1);
  assert.equal(log[0]!["contentType"], "application/json");
  assert.deepEqual(JSON.parse(log[0]!["body"]!), { event: "test", source: "nordvik-portal" });
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: hooks.ledgerly.example → 198.51.100.80 (pinned)");
});
