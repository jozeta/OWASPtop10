import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_STAFF, clearIntranetTmp, closeTraceCursors, demoFences, getPage, inAttacker, intranetBase, intranetSignIn, postForm, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// password-spraying: the intranet's staff sign-on (sso.php's handler) with a mode's throttle.
// Vulnerable has none; Naive locks an account after five failures; Fixed adds a limit per source
// address (the socket's), across accounts.

const ID = "password-spraying";
const LESSON = "A07/password-spraying/one-password.md";
const MATTIAS = A07_STAFF.find((s) => s.username === "mattias.holmgren")!;
const FROM_ADDRESS = "Too many failed sign-ins from your address. Try again in 15 minutes.";
const LOCKED = "This account is locked for 15 minutes after too many failed sign-ins.";
const FOUND = /login: mattias\.holmgren\s+password: Vinter2021!/;
const ATTACKER = "10.68.0.20";

const login = (mode: string) => `${intranetBase(ID, mode)}sso/login`;
/** One sign-in attempt from the host (through the gateway), optionally with an X-Forwarded-For the client chose. */
async function guess(mode: string, staff: string, secret: string, forwarded?: string): Promise<PageResult> {
  if (forwarded === undefined) return postForm(login(mode), { staff, secret });
  const res = await fetch(login(mode), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": forwarded },
    body: new URLSearchParams({ staff, secret }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, text: await res.text(), location: res.headers.get("location") ?? "", setCookies: res.headers.getSetCookie() };
}

/** Mattias's right password from the attacker box: the status line, then the page's alert if any. */
async function mattiasFromAttacker(mode: string): Promise<string> {
  const r = await inAttacker([`curl -s -w '\\n%{http_code}\\n' -d staff=${MATTIAS.username} --data-urlencode 'secret=${MATTIAS.secret}' http://intranet:8080/v/${ID}/${mode}/sso/login`]);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

type Fences = Record<"staffList" | "sprayVulnerable" | "guessNaive" | "sprayNaive" | "guessFixed" | "sprayFixed" | "mattiasFixed", string>;
/** The lesson's attacker fences, each checked to aim at its own mode. */
async function fences(): Promise<Fences> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 5, f.join("\n"));
  const [staffList, sprayVulnerable, sprayNaive, sprayFixed, mattiasFixed] = f as [string, string, string, string, string];
  assert.equal(staffList, "cat /opt/wordlists/a07-staff.txt | head -n 4");
  // The single-account runs are no fences any more (the brute-force lesson shows that lock); the tests still run them.
  const single = (spray: string) => spray.replace(" -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' ", " -l mattias.holmgren -P /opt/wordlists/a07-passwords.txt ");
  const [guessNaive, guessFixed] = [single(sprayNaive), single(sprayFixed)];
  for (const [fence, kind, mode] of [[sprayVulnerable, "spray", "vulnerable"], [guessNaive, "guess", "naive"], [sprayNaive, "spray", "naive"], [guessFixed, "guess", "fixed"], [sprayFixed, "spray", "fixed"]] as const) {
    assert.ok(fence.startsWith("hydra "), fence);
    assert.ok(fence.includes(`/v/${ID}/${mode}/sso/login`), fence);
    assert.ok(/ -t 4 /.test(fence), `${fence}: at most 4 tasks against the intranet (R6)`);
    assert.ok(fence.includes(" -I ") && fence.endsWith(":S=Location'"), `${fence}: -I and a success condition (R3)`);
    if (kind === "spray") assert.ok(fence.includes(" -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' "), fence);
    else assert.ok(fence.includes(" -l mattias.holmgren -P /opt/wordlists/a07-passwords.txt "), fence);
  }
  assert.ok(mattiasFixed.startsWith("curl ") && mattiasFixed.includes(`/v/${ID}/fixed/sso/login`), mattiasFixed);
  return { staffList, sprayVulnerable, guessNaive, sprayNaive, guessFixed, sprayFixed, mattiasFixed };
}

const loginLines = (out: string) => out.split("\n").filter((l) => /\slogin: \S+\s+password:/.test(l));

beforeEach(clearIntranetTmp);
afterEach(() => closeTraceCursors());

test("every mode: the sign-in page, a wrong password and the right one", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const page = await getPage(login(mode));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Nordvik sign-in<\/h1>/, mode);
    const wrong = await guess(mode, MATTIAS.username, "not-his-password");
    assert.equal(wrong.status, 200, mode);
    assert.match(wrong.text, /Wrong staff ID or password\./, mode);
    const cookie = await intranetSignIn(intranetBase(ID, mode), MATTIAS.username, MATTIAS.secret);
    const home = await getPage(intranetBase(ID, mode), cookie);
    assert.match(home.text, /Signed in as <strong>mattias\.holmgren<\/strong>/, mode);
  }
});

test("vulnerable: the spray finds Mattias", async () => {
  const { staffList, sprayVulnerable } = await fences();
  const names = await inAttacker([staffList]);
  assert.equal(names.code, 0, names.stderr);
  assert.deepEqual(names.stdout.trim().split("\n"), ["ingrid.sandberg", "gustav.eklund", "maja.lindqvist", "oskar.persson"]);
  const trace = await traceCursor(ID, "intranet", "vulnerable");
  const r = await inAttacker([sprayVulnerable], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(loginLines(r.stdout).length, 1, r.stdout);
  assert.match(r.stdout, FOUND);
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "wrong password: ingrid.sandberg");
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "signed in: mattias.holmgren");
  await assert.rejects(trace.next((e) => e["mode"] === "vulnerable" && String(e["detail"]).startsWith("sign-in refused"), 1500));
});

test("naive: guessing one account locks it", async () => {
  const { guessNaive } = await fences();
  const trace = await traceCursor(ID, "intranet", "naive");
  const r = await inAttacker([guessNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
  assert.match(r.stdout, /0 valid password/, r.stdout);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "failed sign-ins for mattias.holmgren: 5 of 5");
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "sign-in refused (429): mattias.holmgren");
  // From another address too: the lock is the account's.
  const locked = await guess("naive", MATTIAS.username, MATTIAS.secret);
  assert.equal(locked.status, 429);
  assert.ok(locked.text.includes(LOCKED), locked.text);
  assert.doesNotMatch(locked.text, /<form class="signin-form"/, "the refusal has no form");
  assert.equal(locked.setCookies.length, 0, "no session for a refused guess");
});

test("naive: the spray, one failure per account, finds him", async () => {
  const { sprayNaive } = await fences();
  const trace = await traceCursor(ID, "intranet", "naive");
  const r = await inAttacker([sprayNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(loginLines(r.stdout).length, 1, r.stdout);
  assert.match(r.stdout, FOUND);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "failed sign-ins for ingrid.sandberg: 1 of 5");
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "signed in: mattias.holmgren");
  await assert.rejects(trace.next((e) => e["mode"] === "naive" && String(e["detail"]).startsWith("sign-in refused"), 1500));
  await assert.rejects(trace.next((e) => e["mode"] === "naive" && /: [2-9] of 5$/.test(String(e["detail"])), 500), "never a second failure for one account");
});

test("fixed: the spray is cut off after five failures from one source, and Mattias's right password is then refused", async () => {
  // In a fresh state his right password signs in from the attacker box: the limit, not the password, refuses it below.
  assert.match(await mattiasFromAttacker("fixed"), /\n303\n$/);
  await clearIntranetTmp();
  const { sprayFixed, mattiasFixed } = await fences();
  const trace = await traceCursor(ID, "intranet", "fixed");
  const r = await inAttacker([sprayFixed], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
  assert.match(r.stdout, /0 valid password/, r.stdout);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === `failed sign-ins from ${ATTACKER}: 5 of 5`);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "sign-in refused (429): mattias.holmgren");
  await assert.rejects(trace.next((e) => e["mode"] === "fixed" && e["detail"] === "signed in: mattias.holmgren", 1500));
  // The lesson's fence: his right password from the attacker box is refused with the source page.
  const refused = await inAttacker([mattiasFixed]);
  assert.equal(refused.code, 0, refused.stderr);
  assert.match(refused.stdout, /Too many failed sign-ins from your address\. Try again in 15 minutes\./);
  const page = await mattiasFromAttacker("fixed");
  assert.match(page, /\n429\n$/);
  assert.ok(page.includes(FROM_ADDRESS), page);
  assert.doesNotMatch(page, /<form class="signin-form"/);
  // The plain guess finds nothing either.
  const { guessFixed } = await fences();
  const g = await inAttacker([guessFixed], 120_000);
  assert.equal(g.code, 0, g.stdout + g.stderr);
  assert.deepEqual(loginLines(g.stdout), [], g.stdout);
  // A refused guess costs no account anything: Mattias signs in from his own desk.
  await intranetSignIn(intranetBase(ID, "fixed"), MATTIAS.username, MATTIAS.secret);
});

test("fixed: guessing one account is cut off at the sixth failure as well", async () => {
  const { guessFixed } = await fences();
  const trace = await traceCursor(ID, "intranet", "fixed");
  const r = await inAttacker([guessFixed], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
  assert.match(r.stdout, /0 valid password/, r.stdout);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === `failed sign-ins from ${ATTACKER}: 5 of 5`);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "failed sign-ins for mattias.holmgren: 5 of 5");
  await assert.rejects(trace.next((e) => e["mode"] === "fixed" && /: [6-9] of 5$/.test(String(e["detail"])), 1500));
  // The account lock still holds from another source.
  const locked = await guess("fixed", MATTIAS.username, MATTIAS.secret);
  assert.equal(locked.status, 429);
  assert.ok(locked.text.includes(LOCKED), locked.text);
});

test("fixed: X-Forwarded-For does not reset the source limit", async () => {
  const others = A07_STAFF.filter((s) => s.username !== MATTIAS.username);
  for (let i = 0; i < 5; i++) assert.equal((await guess("fixed", others[i]!.username, "Vinter2021!", `198.51.100.${i + 1}`)).status, 200, `guess ${i + 1}`);
  const r = await guess("fixed", MATTIAS.username, MATTIAS.secret, "198.51.100.99");
  assert.equal(r.status, 429);
  assert.ok(r.text.includes(FROM_ADDRESS), r.text);
  assert.equal(r.setCookies.length, 0);
  // And the cut-off source is the gateway's, not the attacker box: that one still gets its own five.
  assert.match(await mattiasFromAttacker("fixed"), /\n303\n$/);
});

test("fixed: a cut-off source can't lock out an account by guessing on", async () => {
  // Five failures on made-up IDs cut the attacker box off; then 25 more guesses at Mattias.
  const flood = await inAttacker([`for i in $(seq 1 5); do curl -s -o /dev/null -d staff=user-$i -d secret=x http://intranet:8080/v/${ID}/fixed/sso/login; done; for i in $(seq 1 25); do curl -s -o /dev/null -d staff=${MATTIAS.username} -d secret=wrong-$i http://intranet:8080/v/${ID}/fixed/sso/login; done`], 120_000);
  assert.equal(flood.code, 0, flood.stderr);
  assert.match(await mattiasFromAttacker("fixed"), /\n429\n$/, "the attacker box is cut off");
  // The refused guesses were never checked and counted nowhere: from his own desk he signs in.
  await intranetSignIn(intranetBase(ID, "fixed"), MATTIAS.username, MATTIAS.secret);
});

test("fixed: ten parallel wrong guesses on ten accounts get at most five password checks", async () => {
  const trace = await traceCursor(ID, "intranet", "fixed");
  const answers = await Promise.all(A07_STAFF.slice(0, 10).map((s) => guess("fixed", s.username, "parallel-guess")));
  const statuses = answers.map((a) => a.status).sort();
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429, 429, 429, 429, 429], "the attempt is reserved before the password check, under one lock");
  for (const a of answers.filter((x) => x.status === 429)) assert.ok(a.text.includes(FROM_ADDRESS));
  await trace.next((e) => e["mode"] === "fixed" && /^failed sign-ins from \S+: 5 of 5$/.test(String(e["detail"])));
  await assert.rejects(trace.next((e) => e["mode"] === "fixed" && /: [6-9] of 5$/.test(String(e["detail"])), 1500), "never more than five failures");
});

test("naive: ten parallel wrong guesses on one account get at most five password checks", async () => {
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => guess("naive", MATTIAS.username, `parallel-${i}`)));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 200, 200, 200, 200, 429, 429, 429, 429, 429]);
  for (const a of answers.filter((x) => x.status === 429)) assert.ok(a.text.includes(LOCKED));
});

test("fixed: a right password does not count as a failure", async () => {
  const others = A07_STAFF.filter((s) => s.username !== MATTIAS.username);
  for (let i = 0; i < 4; i++) assert.equal((await guess("fixed", others[i]!.username, "Vinter2021!")).status, 200, `guess ${i + 1}`);
  assert.equal((await guess("fixed", MATTIAS.username, MATTIAS.secret)).status, 303, "the right password, with four failures");
  assert.equal((await guess("fixed", others[4]!.username, "Vinter2021!")).status, 200, "the sign-in gave its attempt back: this is failure five");
  assert.equal((await guess("fixed", MATTIAS.username, MATTIAS.secret)).status, 429, "now cut off");
});
