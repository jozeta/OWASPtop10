import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_STAFF, clearIntranetTmp, closeTraceCursors, demoFences, getPage, inAttacker, intranetBase, intranetExec, intranetSignIn, postForm, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// brute-force-hydra: the intranet's staff sign-on (sso.php's handler) with a mode's throttle.
// Vulnerable has none; Naive counts failures per address, taken from X-Forwarded-For; Fixed per account.

const ID = "brute-force-hydra";
const LESSON = "A07/brute-force/hydra.md";
const LINNEA = A07_STAFF.find((s) => s.username === "linnea.forsberg")!;
const FROM_ADDRESS = "Too many failed sign-ins from your address. Try again in 15 minutes.";
const LOCKED = "This account is locked for 15 minutes after too many failed sign-ins.";
const FOUND = /login: linnea\.forsberg\s+password: Kanelbulle1/;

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

/** The lesson's attacker fences, by mode and tool, each checked to aim at its own mode. */
async function fences(): Promise<Record<"hydraVulnerable" | "hydraNaive" | "forwarded" | "ffufNaive" | "hydraFixed" | "ffufFixed", string>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 5, f.join("\n"));
  const [hydraVulnerable, hydraNaive, forwarded, ffufNaive, ffufFixed] = f as [string, string, string, string, string];
  assert.equal(forwarded, "head -3 /opt/wordlists/a07-forwarded.txt");
  // Fixed's hydra run is no fence any more (ffuf covers both claims); the test still runs it.
  const hydraFixed = hydraVulnerable.replace(`/v/${ID}/vulnerable/`, `/v/${ID}/fixed/`);
  for (const [fence, tool, mode] of [[hydraVulnerable, "hydra", "vulnerable"], [hydraNaive, "hydra", "naive"], [ffufNaive, "ffuf", "naive"], [hydraFixed, "hydra", "fixed"], [ffufFixed, "ffuf", "fixed"]] as const) {
    assert.ok(fence.startsWith(`${tool} `), fence);
    assert.ok(fence.includes(`/v/${ID}/${mode}/sso/login`), fence);
    assert.ok(/ -t 4 /.test(fence), `${fence}: at most 4 tasks against the intranet (R6)`);
    if (tool === "hydra") assert.ok(fence.includes(" -I ") && fence.endsWith(":S=Location'"), `${fence}: -I and a success condition (R3)`);
  }
  return { hydraVulnerable, hydraNaive, forwarded, ffufNaive, hydraFixed, ffufFixed };
}

const loginLines = (out: string) => out.split("\n").filter((l) => /\slogin: \S+\s+password:/.test(l));

beforeEach(clearIntranetTmp);
afterEach(() => closeTraceCursors());

test("every mode: the sign-in page, a wrong password and the right one", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const page = await getPage(login(mode));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Nordvik sign-in<\/h1>/, mode);
    const wrong = await guess(mode, LINNEA.username, "not-her-password");
    assert.equal(wrong.status, 200, mode);
    assert.match(wrong.text, /Wrong staff ID or password\./, mode);
    const cookie = await intranetSignIn(intranetBase(ID, mode), LINNEA.username, LINNEA.secret);
    const home = await getPage(intranetBase(ID, mode), cookie);
    assert.match(home.text, /Signed in as <strong>linnea\.forsberg<\/strong>/, mode);
  }
});

test("vulnerable: hydra finds Linnea's password", async () => {
  const { hydraVulnerable } = await fences();
  const trace = await traceCursor(ID, "intranet", "vulnerable");
  const r = await inAttacker([hydraVulnerable], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(loginLines(r.stdout).length, 1, r.stdout);
  assert.match(r.stdout, FOUND);
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "wrong password: linnea.forsberg");
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "signed in: linnea.forsberg");
  // Nothing held hydra back: no guess was refused.
  await assert.rejects(trace.next((e) => e["mode"] === "vulnerable" && String(e["detail"]).startsWith("sign-in refused"), 1500));
});

test("naive: the sixth failure from one address is 429, and hydra finds nothing", async () => {
  for (let i = 1; i <= 5; i++) {
    const r = await guess("naive", LINNEA.username, `wrong-${i}`);
    assert.equal(r.status, 200, `guess ${i}`);
  }
  for (const secret of ["wrong-6", LINNEA.secret]) {
    const r = await guess("naive", LINNEA.username, secret);
    assert.equal(r.status, 429, secret);
    assert.ok(r.text.includes(FROM_ADDRESS), r.text);
    assert.doesNotMatch(r.text, /<form class="signin-form"/, "the refusal has no form");
    assert.equal(r.setCookies.length, 0, "no session for a refused guess");
  }
  // hydra comes from the attacker box, another address: its own five, then 429 for the rest.
  const { hydraNaive } = await fences();
  const trace = await traceCursor(ID, "intranet", "naive");
  const r = await inAttacker([hydraNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
  assert.match(r.stdout, /0 valid password/, r.stdout);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "failed sign-ins from 10.68.0.20: 5 of 5");
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "sign-in refused (429): linnea.forsberg");
});

test("naive: a new X-Forwarded-For per guess walks past the counter", async () => {
  const { forwarded, ffufNaive } = await fences();
  const list = await inAttacker([forwarded]);
  assert.equal(list.code, 0, list.stderr);
  assert.deepEqual(list.stdout.trim().split("\n"), ["203.0.113.1", "203.0.113.2", "203.0.113.3"], "three made-up addresses on screen");
  const trace = await traceCursor(ID, "intranet", "naive");
  // The whole 40-line list goes through the bypass, far below the counter's 500 tracked keys.
  const r = await inAttacker([ffufNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const hits = r.stdout.split("\n").filter((l) => l.trim() !== "");
  assert.equal(hits.length, 1, r.stdout);
  assert.match(hits[0]!, /Kanelbulle1/);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "failed sign-ins from 203.0.113.22: 1 of 5");
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "signed in: linnea.forsberg");
  await assert.rejects(trace.next((e) => e["mode"] === "naive" && String(e["detail"]).startsWith("sign-in refused"), 1500));
  // From the host the same trick: six wrong guesses, each from a new address, none refused.
  for (let i = 1; i <= 6; i++) assert.equal((await guess("naive", LINNEA.username, `wrong-${i}`, `198.51.100.${i}`)).status, 200, `guess ${i}`);
});

test("fixed: the account locks after five failures; the right password is then refused", async () => {
  // In a fresh state the right password signs in: the lock, not the password, refuses it below.
  await intranetSignIn(intranetBase(ID, "fixed"), LINNEA.username, LINNEA.secret);
  await clearIntranetTmp();
  const trace = await traceCursor(ID, "intranet", "fixed");
  for (let i = 1; i <= 5; i++) assert.equal((await guess("fixed", LINNEA.username, `wrong-${i}`)).status, 200, `guess ${i}`);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "failed sign-ins for linnea.forsberg: 5 of 5");
  const locked = await guess("fixed", LINNEA.username, LINNEA.secret);
  assert.equal(locked.status, 429);
  assert.ok(locked.text.includes(LOCKED), locked.text);
  assert.doesNotMatch(locked.text, /<form class="signin-form"/);
  assert.equal(locked.setCookies.length, 0);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "sign-in refused (429): linnea.forsberg");
  // The staff ID is counted as one account however it is spelt.
  assert.equal((await guess("fixed", "Linnea.Forsberg", LINNEA.secret)).status, 429);
  // An account that does not exist locks the same way, with the same page.
  for (let i = 1; i <= 5; i++) await guess("fixed", "nobody.here", `wrong-${i}`);
  const unknown = await guess("fixed", "nobody.here", "anything");
  assert.equal(unknown.status, 429);
  assert.equal(unknown.text, locked.text, "the same page whether or not the account exists");
  // Other staff are not affected.
  const maja = A07_STAFF.find((s) => s.username === "maja.lindqvist")!;
  await intranetSignIn(intranetBase(ID, "fixed"), maja.username, maja.secret);
  // And hydra finds nothing.
  const { hydraFixed } = await fences();
  const r = await inAttacker([hydraFixed], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
});

test("fixed: X-Forwarded-For changes nothing", async () => {
  for (let i = 1; i <= 5; i++) assert.equal((await guess("fixed", LINNEA.username, `wrong-${i}`, `198.51.100.${i}`)).status, 200, `guess ${i}`);
  const r = await guess("fixed", LINNEA.username, LINNEA.secret, "198.51.100.99");
  assert.equal(r.status, 429);
  assert.ok(r.text.includes(LOCKED));
  await clearIntranetTmp();
  const { ffufFixed } = await fences();
  const trace = await traceCursor(ID, "intranet", "fixed");
  const out = await inAttacker([ffufFixed], 120_000);
  assert.equal(out.code, 0, out.stdout + out.stderr);
  assert.equal(out.stdout.trim(), "", "ffuf finds no 303");
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "sign-in refused (429): linnea.forsberg");
  await assert.rejects(trace.next((e) => e["mode"] === "fixed" && e["detail"] === "signed in: linnea.forsberg", 1500));
  // The lesson ends on Linnea's own sign-in after the run: her right password, the locked page.
  const own = await guess("fixed", LINNEA.username, LINNEA.secret);
  assert.equal(own.status, 429);
  assert.ok(own.text.includes(LOCKED), own.text);
});

test("fixed: a flood of 600 made-up staff IDs never locks a real account", async () => {
  const flood = await intranetExec("require '/var/www/src/app.php'; for ($i = 0; $i < 600; $i++) { nordvik_counter_add('brute-force-hydra-fixed', 'junk-' . $i, 900); }");
  assert.equal(flood.code, 0, flood.stderr);
  await intranetSignIn(intranetBase(ID, "fixed"), LINNEA.username, LINNEA.secret);
  for (let i = 1; i <= 5; i++) await guess("fixed", LINNEA.username, `wrong-${i}`);
  assert.equal((await guess("fixed", LINNEA.username, LINNEA.secret)).status, 429, "her own failures still lock her");
});

for (const mode of ["naive", "fixed"] as const) {
  test(`${mode}: ten parallel wrong guesses get at most five password checks, the rest the refusal`, async () => {
    const trace = await traceCursor(ID, "intranet", mode);
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => guess(mode, LINNEA.username, `parallel-${i}`)));
    const statuses = answers.map((a) => a.status).sort();
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429, 429, 429, 429, 429], "the attempt is reserved before the password check, under one lock");
    for (const a of answers.filter((x) => x.status === 429)) assert.ok(a.text.includes(mode === "fixed" ? LOCKED : FROM_ADDRESS));
    await trace.next((e) => e["mode"] === mode && String(e["detail"]).endsWith(": 5 of 5"));
    await assert.rejects(trace.next((e) => e["mode"] === mode && /: [6-9] of 5$/.test(String(e["detail"])), 1500), "never more than five failures");
  });
}

test("fixed: a right password does not count as a failure", async () => {
  for (let i = 1; i <= 4; i++) assert.equal((await guess("fixed", LINNEA.username, `wrong-${i}`)).status, 200, `guess ${i}`);
  assert.equal((await guess("fixed", LINNEA.username, LINNEA.secret)).status, 303, "the right password, with four failures");
  assert.equal((await guess("fixed", LINNEA.username, "wrong-5")).status, 200, "the sign-in gave its attempt back: this is failure five");
  assert.equal((await guess("fixed", LINNEA.username, LINNEA.secret)).status, 429, "now locked");
});

test("fixed: past the counter's 500 made-up IDs, an unknown ID is no longer counted, while a real one still locks", async () => {
  // The lesson says so: a bounded counter can't keep every made-up ID. Past the cap an unknown ID is
  // answered as a plain wrong password and never locks; real staff are always counted.
  const flood = await intranetExec("require '/var/www/src/app.php'; for ($i = 0; $i < 600; $i++) { nordvik_counter_add('brute-force-hydra-fixed', 'junk-' . $i, 900); }");
  assert.equal(flood.code, 0, flood.stderr);
  const trace = await traceCursor(ID, "intranet", "fixed");
  const maja = A07_STAFF.find((s) => s.username === "maja.lindqvist")!;
  const wrongReal = await guess("fixed", maja.username, "wrong-1");
  assert.equal(wrongReal.status, 200, "an unlocked real account: a wrong password");
  for (let i = 1; i <= 7; i++) {
    const r = await guess("fixed", "nobody.new", `wrong-${i}`);
    assert.equal(r.status, 200, `unknown guess ${i}: uncounted, a plain wrong password`);
    assert.equal(r.text, wrongReal.text, "the same page as a wrong password for a real account");
  }
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "failed sign-ins for nobody.new: not counted");
  for (let i = 1; i <= 5; i++) assert.equal((await guess("fixed", LINNEA.username, `wrong-${i}`)).status, 200, `Linnea guess ${i}`);
  const locked = await guess("fixed", LINNEA.username, LINNEA.secret);
  assert.equal(locked.status, 429, "a real account still counts and locks after five");
  assert.ok(locked.text.includes(LOCKED));
});

test("a throttled answer is not a hydra hit", async () => {
  // The attacker box's own address is used up first, so every guess hydra makes is refused with
  // 429, the right one included: with a success condition on Location, none of them is a hit.
  const { hydraNaive } = await fences();
  const used = await inAttacker([`for i in 1 2 3 4 5; do curl -s -o /dev/null -d staff=linnea.forsberg -d secret=wrong-$i http://intranet:8080/v/${ID}/naive/sso/login; done`]);
  assert.equal(used.code, 0, used.stderr);
  const trace = await traceCursor(ID, "intranet", "naive");
  const r = await inAttacker([hydraNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "sign-in refused (429): linnea.forsberg");
  await assert.rejects(trace.next((e) => e["mode"] === "naive" && String(e["detail"]).startsWith("wrong password"), 1500), "every guess was refused before the password check");
});
