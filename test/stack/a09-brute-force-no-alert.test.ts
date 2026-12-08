// A09 brute-force-no-alert: A07's hydra and password spray replayed against the intranet's staff sign-in, which has no
// limit in any mode (R5: blocking guesses is A07's lesson). Every mode writes a failure line and a sign-in line on
// Nordvik Ops · Logs; what differs is who reads them (R10). Vulnerable: no rule, so "No alerts." after a successful
// brute force. Naive: 20 failures from one address in 10 minutes alert ("Brute force from 10.68.0.20"), and a spray (13
// failures, one per account) stays under it. Fixed: 5 failures for one account in 15 minutes, and 10 across all accounts
// in 5 minutes, so hydra raises both and the spray the second. Each alert fires once per key and window, per mode.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { A07_STAFF, a09Base, closeTraceCursors, compose, demoFences, getPage, inAttacker, opsLog, resetA09Intranet } from "./helpers.ts";
import { ATTACKER_IP, BRUTE_FORCE_NO_ALERT as P } from "./a09-payloads.ts";

const ID = "brute-force-no-alert";
const LESSON = "A09/alerting/brute-force-no-alert.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const LINNEA = A07_STAFF.find((s) => s.username === "linnea.forsberg")!;
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /;
/** hydra's bound (Global Constraints: 60 s for hydra). */
const HYDRA_MS = 60_000;

beforeEach(resetA09Intranet);
afterEach(closeTraceCursors);

/** Runs a fence in the attacker box and returns its output. */
async function attack(line: string, timeoutMs = 10_000): Promise<string> {
  const r = await inAttacker([line], timeoutMs);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return r.stdout;
}

/** `n` failed sign-ins for `staff`, all at once from the attacker's box (each one a request of its own). */
async function parallelFailures(mode: Mode, staff: string, n: number): Promise<void> {
  const out = await attack(`seq ${n} | xargs -P ${n} -I{} curl -s -o /dev/null -w '%{http_code}\\n' --data-urlencode 'staff=${staff}' --data-urlencode 'secret=wrong-{}' http://10.68.0.13:8080/v/${ID}/${mode}/sso/login`, 30_000);
  assert.deepEqual(out.trim().split("\n"), Array(n).fill("200"));
}

/** One sign-in from the attacker's box; the HTTP status. */
async function signIn(mode: Mode, staff: string, secret: string): Promise<string> {
  const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
  return (await attack(`curl -s -o /dev/null -w '%{http_code}' --data-urlencode ${q(`staff=${staff}`)} --data-urlencode ${q(`secret=${secret}`)} http://10.68.0.13:8080/v/${ID}/${mode}/sso/login`)).trim();
}

/** The viewer's lines without their time stamps (each checked to have one). */
async function lines(mode: Mode): Promise<string[]> {
  return (await opsLog("intranet", ID, mode)).lines.map((l) => {
    assert.match(l, STAMP, l);
    return l.replace(STAMP, "");
  });
}

/** The viewer's alerts as title and detail. */
async function alerts(mode: Mode): Promise<{ title: string; detail: string }[]> {
  return (await opsLog("intranet", ID, mode)).alerts.map(({ title, detail }) => ({ title, detail }));
}

/** The intranet's counter files of a mode (sso.php's, under /tmp/nordvik-sso). */
async function counterFiles(mode: Mode): Promise<string[]> {
  const r = await compose("exec", "-T", "intranet", "sh", "-c", `ls /tmp/nordvik-sso 2>/dev/null | grep '^${ID}-${mode}-' || true`);
  return r.stdout.split("\n").filter((l) => l !== "");
}

/** hydra's run against Linnea: the hit, then the viewer holds at least 20 failures, the sign-in once, all on screen. */
async function hydraLands(mode: Mode): Promise<string[]> {
  const out = await attack(P.hydra(mode), HYDRA_MS);
  assert.match(out, /1 valid password found/);
  assert.match(out, P.found.hydra);
  const seen = await lines(mode);
  const failures = seen.filter((l) => l === P.failed("linnea.forsberg")).length;
  assert.ok(failures >= P.minHydraFailures, `${failures} failures:\n${seen.join("\n")}`);
  assert.deepEqual(seen.filter((l) => l !== P.failed("linnea.forsberg")), [P.signedIn("linnea.forsberg")], seen.join("\n"));
  assert.ok(seen.length <= 30, "every line fits the viewer's 30");
  return seen;
}

/** The spray: one hit (Mattias), 13 failures, one per other staff ID. */
async function sprayLands(mode: Mode): Promise<void> {
  const out = await attack(P.spray(mode), HYDRA_MS);
  assert.match(out, /1 valid password found/);
  assert.match(out, P.found.spray);
  const seen = await lines(mode);
  const failed = seen.filter((l) => l.startsWith("WARN intranet: sso: sign-in failed for "));
  assert.equal(failed.length, P.sprayFailures, seen.join("\n"));
  assert.equal(new Set(failed).size, P.sprayFailures, "one failure per staff ID");
  assert.deepEqual(seen.filter((l) => !failed.includes(l)), [P.signedIn("mattias.holmgren")]);
}

test("the lesson's fences: hydra per mode, the spray on Naive and Fixed, each followed by ops/logs", async () => {
  assert.deepEqual(await demoFences(LESSON), [P.hydra("vulnerable"), P.hydra("naive"), P.spray("naive"), P.hydra("fixed"), P.spray("fixed")]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), Array(5).fill("ops/logs"));
  for (const other of ["victim", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every mode: an empty viewer after a reset, the sign-in page, and Linnea's own sign-in is one line and no alert", async () => {
  for (const mode of MODES) {
    assert.deepEqual(await opsLog("intranet", ID, mode), { lines: [], alerts: [] }, mode);
    const login = await getPage(`${a09Base(ID, mode)}sso/login`);
    assert.equal(login.status, 200, mode);
    assert.match(login.text, /<h1>Nordvik sign-in<\/h1>/, mode);
    const page = await getPage(`${a09Base(ID, mode)}ops/logs`);
    assert.match(page.text, /<span class="ops-source">intranet<\/span>/);
    assert.equal(await signIn(mode, LINNEA.username, LINNEA.secret), "303", mode);
    assert.deepEqual(await lines(mode), [P.signedIn("linnea.forsberg")], mode);
    assert.deepEqual(await alerts(mode), [], mode);
  }
});

test("Vulnerable: hydra finds Kanelbulle1; the viewer holds every failure and the sign-in, and No alerts.", async () => {
  await hydraLands("vulnerable");
  assert.deepEqual(await alerts("vulnerable"), []);
  assert.match((await getPage(`${a09Base(ID, "vulnerable")}ops/logs`)).text, /<p class="ops-empty">No alerts\.<\/p>/);
});

test("Naive: hydra raises Brute force from 10.68.0.20; after a reset the spray finds Mattias with No alerts.", async () => {
  await hydraLands("naive");
  assert.deepEqual(await alerts("naive"), [P.alerts.address()]);
  await resetA09Intranet();
  await sprayLands("naive");
  assert.deepEqual(await alerts("naive"), []);
});

test("Fixed: hydra raises Brute force against linnea.forsberg and Unusual sign-in failures; after a reset the spray raises the second", async () => {
  await hydraLands("fixed");
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("linnea.forsberg"), P.alerts.all]);
  await resetA09Intranet();
  await sprayLands("fixed");
  assert.deepEqual(await alerts("fixed"), [P.alerts.all]);
});

test("40 parallel failures on one account from one address: exactly one alert per rule and key (Review Focus 5)", async () => {
  await parallelFailures("naive", "linnea.forsberg", 40);
  assert.deepEqual(await alerts("naive"), [P.alerts.address()]);
  await parallelFailures("fixed", "linnea.forsberg", 40);
  const fixed = await alerts("fixed");
  assert.equal(fixed.length, 2, JSON.stringify(fixed));
  assert.deepEqual(new Set(fixed.map((a) => a.title)), new Set([P.alerts.account("linnea.forsberg").title, P.alerts.all.title]));
  await parallelFailures("vulnerable", "linnea.forsberg", 40);
  assert.deepEqual(await alerts("vulnerable"), []);
  for (const mode of MODES) assert.equal((await lines(mode)).length, 30, `${mode}: the viewer shows the last 30 of 40 lines`);
});

test("Fixed's account rule counts the account whatever its case; another account has a count of its own", async () => {
  for (const staff of ["Linnea.Forsberg", "LINNEA.FORSBERG", "linnea.forsberg", "linnea.Forsberg"]) assert.equal(await signIn("fixed", staff, "nope"), "200");
  assert.deepEqual(await alerts("fixed"), []);
  assert.equal(await signIn("fixed", "maja.lindqvist", "nope"), "200");
  assert.deepEqual(await alerts("fixed"), [], "a failure for another account doesn't reach Linnea's five");
  assert.equal(await signIn("fixed", "linnea.forsberg", "nope"), "200");
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("linnea.forsberg")]);
});

test("each mode counts on its own: a Naive brute force leaves Fixed's and Vulnerable's logs, alerts and counters empty", async () => {
  await hydraLands("naive");
  assert.notDeepEqual(await counterFiles("naive"), []);
  for (const mode of ["vulnerable", "fixed"] as const) {
    assert.deepEqual(await opsLog("intranet", ID, mode), { lines: [], alerts: [] }, mode);
    assert.deepEqual(await counterFiles(mode), [], mode);
  }
  // Fixed's account rule still alerts at its own fifth failure, not before.
  for (let i = 1; i <= 4; i++) assert.equal(await signIn("fixed", "linnea.forsberg", `nope-${i}`), "200");
  assert.deepEqual(await alerts("fixed"), []);
  assert.equal(await signIn("fixed", "linnea.forsberg", "nope-5"), "200");
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("linnea.forsberg")]);
});

test("a staff ID with markup and a line break is text on the viewer, in a line and in Fixed's alert", async () => {
  const staff = "<img src=x onerror=alert(1)>\nINFO forged";
  for (let i = 0; i < 5; i++) assert.equal(await signIn("fixed", staff, `nope-${i}`), "200");
  const page = await getPage(`${a09Base(ID, "fixed")}ops/logs`);
  assert.ok(!page.text.includes("<img"), "the viewer escapes the logged markup");
  const seen = await lines("fixed");
  assert.equal(seen.length, 5, seen.join("\n"));
  for (const l of seen) assert.equal(l, P.failed("<img src=x onerror=alert(1)>\\nINFO forged"));
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("<img src=x onerror=alert(1)>\\ninfo forged")]);
});

test("lands, Reset, lands again", async () => {
  for (let round = 1; round <= 2; round++) {
    if (round === 2) await resetA09Intranet();
    assert.deepEqual(await opsLog("intranet", ID, "vulnerable"), { lines: [], alerts: [] }, `round ${round}: empty first`);
    await hydraLands("vulnerable");
    assert.deepEqual(await alerts("vulnerable"), [], `round ${round}`);
  }
  // Naive's alert too: its counter starts again after the reset.
  await hydraLands("naive");
  assert.deepEqual(await alerts("naive"), [P.alerts.address()]);
  await resetA09Intranet();
  await hydraLands("naive");
  assert.deepEqual(await alerts("naive"), [P.alerts.address()]);
});

test("a 3000-byte staff ID is cut to 256 bytes with a marker, so the line keeps its source; Fixed's alert title too", async () => {
  const long = "y".repeat(3000);
  for (const mode of MODES) {
    assert.equal(await signIn(mode, long, "nope"), "200", mode);
    const [line] = await lines(mode);
    assert.match(line!, new RegExp(`^WARN intranet: sso: sign-in failed for y{256}…\\(\\+2744 bytes, sha256:[0-9a-f]{8}\\) from ${ATTACKER_IP.replaceAll(".", "\\.")}$`), mode);
  }
  for (let i = 0; i < 4; i++) assert.equal(await signIn("fixed", long, `nope-${i}`), "200");
  const [alert] = await alerts("fixed");
  assert.match(alert!.title, /^Brute force against y{236}…\(\+2764 bytes, sha256:[0-9a-f]{8}\)$/);
});

test("a log or counter that can't be written doesn't break the sign-in: the page still answers (fail open)", async () => {
  // A folder where the file should be: opening it fails, as a full or broken /tmp would.
  await compose("exec", "-T", "intranet", "sh", "-c", `mkdir -p /tmp/ops/log/${ID}-vulnerable.log && mkdir -p -m 700 /tmp/nordvik-sso/${ID}-naive-ip.json /tmp/nordvik-sso/${ID}-fixed-all.json`);
  for (const mode of MODES) {
    const wrong = await getPage(`${a09Base(ID, mode)}sso/login`);
    assert.equal(wrong.status, 200, mode);
    assert.equal(await signIn(mode, "linnea.forsberg", "nope"), "200", `${mode}: the wrong password's page`);
    assert.equal(await signIn(mode, LINNEA.username, LINNEA.secret), "303", `${mode}: the right one signs in`);
  }
  // Fixed's other rule still counts: one broken rule doesn't silence the next.
  for (let i = 0; i < 4; i++) assert.equal(await signIn("fixed", "linnea.forsberg", `nope-${i}`), "200");
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("linnea.forsberg")]);
});

test("a count that drops below the threshold and reaches it again doesn't alert twice in the window", async () => {
  for (let i = 1; i <= 5; i++) assert.equal(await signIn("fixed", "linnea.forsberg", `nope-${i}`), "200");
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("linnea.forsberg")]);
  // The oldest failure leaves the window (as it would after 15 minutes of a slow, steady attack): the count is 4 ...
  const dropped = await compose("exec", "-T", "intranet", "php", "-r", `$f = '/tmp/nordvik-sso/${ID}-fixed-account.json'; $d = json_decode(file_get_contents($f), true); foreach ($d as $k => $t) { sort($t); array_shift($t); $d[$k] = $t; } file_put_contents($f, json_encode($d));`);
  assert.equal(dropped.code, 0, dropped.stderr);
  // ... and the next failure makes it 5 again: still the one alert.
  assert.equal(await signIn("fixed", "linnea.forsberg", "nope-6"), "200");
  assert.deepEqual(await alerts("fixed"), [P.alerts.account("linnea.forsberg")]);
});

test("the attacker's address is the socket's, never X-Forwarded-For", async () => {
  const out = await attack(`curl -s -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 10.20.4.17' --data 'staff=linnea.forsberg&secret=nope' http://10.68.0.13:8080/v/${ID}/naive/sso/login`);
  assert.equal(out.trim(), "200");
  assert.deepEqual(await lines("naive"), [P.failed("linnea.forsberg", ATTACKER_IP)]);
});
