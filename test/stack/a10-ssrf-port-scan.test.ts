import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a10Base, a10SignIn, attackerTool, closeTraceCursors, compose, demoFences, inAttacker, partnerLog, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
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
type Mode = "vulnerable" | "naive" | "fixed";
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


/** The lesson's attacker fences, per mode: a sign-in, then the sweeps (Fixed has none: its refusal is shown in the Victim pane). */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.deepEqual(f, [
    `/opt/tools/portal-login.py ${ID}/vulnerable anna.berg midsommar-pole-7`,
    "/opt/tools/sweep.py hosts vulnerable",
    "/opt/tools/sweep.py ports vulnerable",
    `/opt/tools/portal-login.py ${ID}/naive anna.berg midsommar-pole-7`,
    "/opt/tools/sweep.py ports naive",
  ]);
  return { vulnerable: f.slice(0, 3), naive: f.slice(3, 5), fixed: [] };
}

/** Runs one fence in the attacker box, as the presenter's Send does (one line to the shell). */
async function run(line: string): Promise<string[]> {
  const r = await inAttacker([line]);
  assert.equal(r.code, 0, `${line}\n${r.stdout}${r.stderr}`);
  return r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
}

const signedIn = (mode: Mode) => new RegExp(`^anna\\.berg: 303 -> /v/${ID}/${mode}/integrations/webhook {2}\\(~/${mode}\\.jar: [\\w,.-]*nordvik_portal_session`);
const live = (list: string[]) => [...list.map((a) => `10.69.0.${a}  live`), `${list.length} live`];

test("the lesson's victim fences are Anna's sign-in, then the endpoints the Demo pastes", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), ["anna.berg", "midsommar-pole-7", OPS, CLOSED, DEAD, REDIS, "anna.berg", "midsommar-pole-7", CLOSED, OPS, "anna.berg", "midsommar-pole-7", OPS]);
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


test("vulnerable: the lesson's sweeps find the four live hosts, then the three open ports, Redis among them", async () => {
  const f = (await fences()).vulnerable;
  assert.match((await run(f[0]!)).join("\n"), signedIn("vulnerable"));
  assert.deepEqual(await run(f[1]!), live(HOSTS));
  assert.deepEqual(await run(f[2]!), live(OPEN), "the ports of the hosts the host sweep kept");
  // Stable: the port sweep again gives the same list (no 503s from the worker slots). The 7 s host sweep runs once, to keep the file under 30 s.
  assert.deepEqual(await run(f[2]!), live(OPEN));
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
  // The lesson's sweep reuses the hosts part 1 kept (~/live-hosts.txt); here it is written as part 1 would.
  assert.deepEqual(await run("printf '10\\n12\\n20\\n21\\n' > ~/live-hosts.txt"), []);
  const f = (await fences()).naive;
  assert.match((await run(f[0]!)).join("\n"), signedIn("naive"));
  assert.deepEqual(await run(f[1]!), live(["10:4000", "20:80"]));
  assert.deepEqual(await run(f[1]!), live(["10:4000", "20:80"]));
  // The plain trick of part 1 fails here: hosts that only answered with an error read like absent ones.
  assert.deepEqual(await run("/opt/tools/sweep.py hosts naive"), live(["20"]), "only the one host that delivered on port 80 stands out");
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


test("fixed: both sweeps say 0 live and send nothing to Ops; sweep.py without a session says so", async () => {
  const opsBefore = await standInCount("ops");
  assert.match(await attackerTool("portal-login.py", `${ID}/fixed`, "anna.berg", "midsommar-pole-7"), signedIn("fixed"));
  assert.deepEqual((await attackerTool("sweep.py", "ports", "fixed", ...HOSTS)).trim().split("\n"), ["0 live"]);
  assert.deepEqual((await attackerTool("sweep.py", "hosts", "fixed")).trim().split("\n"), ["0 live"]);
  assert.equal(await standInCount("ops"), opsBefore, "the Fixed sweeps sent nothing to Ops");
  const none = await compose("exec", "-T", "attacker", "sh", "-c", "HOME=/tmp/no-such-home /opt/tools/sweep.py hosts naive");
  assert.notEqual(none.code, 0);
  assert.match(none.stderr, /^sweep\.py: no ~\/naive\.jar: sign in first/);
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
