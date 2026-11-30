import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_MAILBOXES, ORIGINS, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSql, postForm, readMailbox, replayUseCookie, resetA07Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// mfa-code-brute-force: after the password the portal emails a sign-in code. Vulnerable's has three
// digits and no attempt limit, so ffuf tries all thousand on one pending session; Naive ends a sign-in
// after five wrong codes but keeps the same code for every sign-in within its ten minutes, so signing
// in again every five guesses covers them all; Fixed sends a new six-digit code per sign-in, five
// guesses per code (counted in one UPDATE) and three codes per customer in 15 minutes.

const ID = "mfa-code-brute-force";
const LESSON = "A07/mfa/code-brute-force.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const ERIK = { id: 2, customer: "erik.lund", secret: "lingonberry-2021", email: "erik.lund@nordvik.example" }; // secret-scan:allow
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const WRONG = "That code is wrong.";
const TOO_MANY = "Too many wrong codes. Sign in again.";
const CAPPED = "Too many sign-in attempts. Try again in 15 minutes.";
const WELCOME = "Welcome back, erik.lund";

const at = (mode: Mode, path: string) => `${portalBase(ID, mode)}/${path}`;
const scope = (mode: Mode) => `'${ID}/${mode}'`;
const cookieOf = (r: PageResult): string | undefined => r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_portal_session="));

/** Erik's password in `mode`: the 303 to the code page, and the pending session's cookie. */
async function signIn(mode: Mode, who: { customer: string; secret: string } = ERIK): Promise<string> {
  const r = await postForm(at(mode, "login"), { customer: who.customer, secret: who.secret });
  assert.equal(r.status, 303, r.text.slice(0, 300));
  assert.equal(r.location, "login/code");
  const cookie = cookieOf(r);
  assert.ok(cookie, "a session cookie");
  return cookie;
}
/** The newest code `mode` stored for Erik. */
const latestCode = async (mode: Mode) => (await portalSql(`SELECT code FROM mfa_codes WHERE scope = ${scope(mode)} AND customer_id = ${ERIK.id} ORDER BY id DESC LIMIT 1`)).trim();
const codeRows = async (mode: Mode) => Number((await portalSql(`SELECT count(*) FROM mfa_codes WHERE scope = ${scope(mode)}`)).trim());
/** A code of the right length that is not `code`. */
const another = (code: string, n = 1) => String((Number(code) + n) % 10 ** code.length).padStart(code.length, "0");
const guess = (mode: Mode, cookie: string, code: string) => postForm(at(mode, "login/code"), { code }, cookie);

/**
 * The lesson's ten attacker fences, each aimed at its own mode and jar; the stash fences hand the jar's session to the
 * attacker's page. Fixed's stash is no fence any more (Erik's own refused sign-in ends the lesson); the test builds it.
 */
async function fences() {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 10, f.join("\n"));
  const [vSignIn, vFfuf, vStash, nSignIn, nFfuf, nLoop, nStash, fSignIn, fFfuf, fLoop] = f as [string, string, string, string, string, string, string, string, string, string];
  const fStash = vStash.replaceAll("vulnerable", "fixed");
  const out = {
    vulnerable: { signIn: vSignIn, ffuf: vFfuf, stash: vStash },
    naive: { signIn: nSignIn, ffuf: nFfuf, loop: nLoop, stash: nStash },
    fixed: { signIn: fSignIn, ffuf: fFfuf, loop: fLoop, stash: fStash },
  };
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), Array(2).fill(`phish/use-cookie-${ID}`));
  assert.deepEqual(await demoFences(LESSON, "victim"), [ERIK.customer, ERIK.secret, ERIK.customer, ERIK.secret], "Erik's sign-in in Vulnerable, and again at the end of Fixed");
  for (const mode of MODES) {
    for (const fence of Object.values(out[mode])) {
      assert.ok(fence.includes(`${ID}/${mode}`), `${mode}: ${fence}`);
      // portal-login.py writes the mode's jar by default (~/<mode>.jar); every other fence names it.
      if (fence.startsWith("/opt/tools/portal-login.py ")) assert.equal(fence, `/opt/tools/portal-login.py ${ID}/${mode} erik.lund ${ERIK.secret}`);
      else assert.ok(fence.includes(`~/${mode}.jar`), `${mode}: ${fence}`);
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`~/${other}.jar`) && !fence.endsWith(`/${other}`), `${mode}: ${fence}`);
    }
    assert.equal(out[mode].stash, `/opt/tools/jar-cookie.py ~/${mode}.jar nordvik_portal_session | /opt/tools/use-cookie.py ${ID}/${mode}`);
    assert.match(out[mode].ffuf, /^ffuf -s -t 4 -w \/opt\/wordlists\/codes-3\.txt /, "ffuf stays gentle: four threads, a thousand words");
    assert.ok(out[mode].ffuf.includes(` -b "$(/opt/tools/jar-cookie.py ~/${mode}.jar)" `), out[mode].ffuf);
  }
  return out;
}

/** The Victim pane's side of a stash: the attacker's page sets the session on the mode's path and lands on the invoices. */
async function landing(mode: Mode): Promise<PageResult> {
  const r = await replayUseCookie(ID, mode);
  assert.equal(r.status, 303, `${mode}: the session is stashed`);
  assert.match(r.setCookies[0]!, new RegExp(`^nordvik_portal_session=[0-9a-f]{64}; Path=/v/${ID}/${mode}/; HttpOnly; SameSite=Lax$`));
  assert.equal(r.location, `${ORIGINS.portal}/v/${ID}/${mode}/invoices`);
  return r.landing;
}
/** portal-login.py's line for Erik: the password was right, the session waits for the code (the jar may hold other lessons' cookies too). */
const signedInLine = (mode: Mode) => new RegExp(`^erik\\.lund: 303 -> /v/${ID}/${mode}/login/code {2}\\(~/${mode}\\.jar: [a-z_,]*nordvik_portal_session[a-z_,]*\\)$`);
const STASHED = /^Stashed nordvik_portal_session for mfa-code-brute-force\/[a-z]+ \(64 chars\)\./;

/** Fence output (stdout lines), the lines in one shell. */
async function shell(run: string[], timeoutMs = 60_000): Promise<string[]> {
  const r = await inAttacker(run, timeoutMs);
  assert.equal(r.stderr, "", r.stderr);
  return r.stdout.split("\n").slice(0, -1);
}

/**
 * Signs Erik in from the attacker box with the mode's first fence until his code is not among the
 * first words ffuf tries: a code like 003 would fall inside Naive's five guesses.
 */
async function signInAwayFromStart(mode: "naive" | "fixed", fence: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    assert.match((await shell([fence])).join("\n"), signedInLine(mode));
    if (mode === "fixed" || Number(await latestCode(mode)) >= 20) return;
    assert.ok(attempt < 5, "a code past 019 within five tries");
    await resetA07Portal();
  }
}

beforeEach(resetA07Portal);
// Leave no codes behind: portal-app.test.ts expects the A07 tables empty.
after(resetA07Portal);
afterEach(() => closeTraceCursors());

test("every mode: the password alone gets the code page, not the invoices", async () => {
  for (const mode of MODES) {
    const wrong = await postForm(at(mode, "login"), { customer: ERIK.customer, secret: "not-his" });
    assert.equal(wrong.status, 200);
    assert.ok(wrong.text.includes("Invalid username or password."), wrong.text);
    assert.equal(cookieOf(wrong), undefined, `${mode}: no session for a wrong password`);
    const cookie = await signIn(mode);
    const page = await getPage(at(mode, "login/code"), cookie);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes(`Enter the ${mode === "fixed" ? 6 : 3}-digit code we emailed to e•••@nordvik.example.`), page.text);
    assert.match(page.text, /<form method="post" action="\/v\/mfa-code-brute-force\/[a-z]+\/login\/code" class="row-form" autocomplete="off">/);
    assert.doesNotMatch(page.text, /name="code"[^>]*value=/, `${mode}: the page carries no code`);
    for (const path of ["invoices", "admin"]) {
      const r = await getPage(at(mode, path), cookie);
      assert.equal(r.status, 303, `${mode} ${path}: a pending sign-in is not signed in`);
      assert.equal(r.location, `/v/${ID}/${mode}/login`);
    }
    // No session, no code page; and a code without a pending sign-in never answers 303.
    assert.equal((await getPage(at(mode, "login/code"))).status, 303);
    const stray = await postForm(at(mode, "login/code"), { code: await latestCode(mode) });
    assert.equal(stray.status, 200, `${mode}: ${stray.text.slice(0, 200)}`);
  }
});

test("Erik is mailed every code", async () => {
  const newest = (inbox: string) => /Your sign-in code is (\d+)\./.exec(inbox)?.[1];
  for (const mode of MODES) {
    for (let i = 0; i < 2; i++) {
      await signIn(mode);
      const code = await latestCode(mode);
      assert.match(code, mode === "fixed" ? /^\d{6}$/ : /^\d{3}$/);
      const inbox = await readMailbox(ERIK.email, A07_MAILBOXES[ERIK.email]!, `Your sign-in code is ${code}.`);
      assert.equal(newest(inbox), code, `${mode}, sign-in ${i + 1}: the newest mail has the latest code`);
    }
  }
});

test("vulnerable: ffuf finds the code and the session is Erik's", { timeout: 120_000 }, async () => {
  const f = (await fences()).vulnerable;
  const trace = await traceCursor(ID, "portal", "vulnerable");
  assert.match((await shell([f.signIn])).join("\n"), signedInLine("vulnerable"));
  const code = await latestCode("vulnerable");
  assert.match((await shell([f.stash]))[0]!, STASHED);
  assert.equal((await landing("vulnerable")).status, 303, "before the code: the session is sent to the code page, not the invoices");
  const out = await shell([f.ffuf, f.stash], 100_000);
  assert.equal(out[0], code);
  assert.match(out[1]!, STASHED);
  const welcomed = await landing("vulnerable");
  assert.equal(welcomed.status, 200);
  assert.ok(welcomed.text.includes(WELCOME), "the Victim pane shows Erik's invoices");
  await trace.next((e) => e["kind"] === "session" && e["detail"] === "sign-in code accepted for erik.lund");
  // Nothing counted the thousand guesses.
  assert.equal((await portalSql(`SELECT attempts FROM mfa_codes WHERE scope = ${scope("vulnerable")}`)).trim(), "0");
});

test("vulnerable: wrong codes never end the sign-in", async () => {
  const cookie = await signIn("vulnerable");
  const code = await latestCode("vulnerable");
  for (let i = 1; i <= 8; i++) {
    const r = await guess("vulnerable", cookie, another(code, i));
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(WRONG), r.text);
  }
  const right = await guess("vulnerable", cookie, code);
  assert.equal(right.status, 303);
  assert.equal(right.location, `/v/${ID}/vulnerable/invoices`);
  assert.ok((await getPage(at("vulnerable", "invoices"), cookie)).text.includes(WELCOME));
});

test("naive: the fifth wrong code ends the sign-in", async () => {
  const cookie = await signIn("naive");
  const code = await latestCode("naive");
  for (let i = 1; i <= 4; i++) {
    const r = await guess("naive", cookie, another(code, i));
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(WRONG), r.text);
    assert.match(r.text, /<form method="post"/);
  }
  const fifth = await guess("naive", cookie, another(code, 5));
  assert.equal(fifth.status, 200);
  assert.ok(fifth.text.includes(TOO_MANY), fifth.text);
  assert.doesNotMatch(fifth.text, /<form/, "no form, only Sign in again");
  // The sign-in is gone: the right code now gets no session.
  const right = await guess("naive", cookie, code);
  assert.equal(right.status, 200, right.text.slice(0, 200));
  assert.equal((await getPage(at("naive", "invoices"), cookie)).status, 303);
});

test("naive: ffuf stops after five, and ten parallel wrong codes count five", async () => {
  const f = (await fences()).naive;
  await signInAwayFromStart("naive", f.signIn);
  assert.deepEqual(await shell([f.ffuf], 100_000), [], "ffuf finds nothing");
  assert.match((await shell([f.stash]))[0]!, STASHED);
  assert.equal((await landing("naive")).status, 303, "no code found: the stashed session never reaches the invoices");

  const cookie = await signIn("naive");
  const code = await latestCode("naive");
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => guess("naive", cookie, another(code, i + 1))));
  // Four plain refusals and the fifth that ends it; the rest find the sign-in gone.
  assert.equal(answers.filter((r) => r.text.includes(WRONG)).length, 4, "four plain refusals");
  assert.ok(answers.filter((r) => r.text.includes(TOO_MANY)).length >= 1, "the fifth ends it");
  assert.ok(answers.every((r) => r.status === 200));
  assert.equal((await guess("naive", cookie, code)).status, 200, "the session is gone");
});

test("naive: signing in again keeps the same code, and the loop finds it", { timeout: 240_000 }, async () => {
  await signIn("naive");
  const code = await latestCode("naive");
  await signIn("naive");
  await signIn("naive");
  assert.equal(await latestCode("naive"), code, "the same code for every sign-in");
  assert.equal(await codeRows("naive"), 1, "one code row");

  const f = (await fences()).naive;
  const out = await shell([f.loop, f.stash], 220_000);
  assert.equal(out[0], `303 ${code}`);
  assert.match(out[1]!, STASHED);
  const welcomed = await landing("naive");
  assert.equal(welcomed.status, 200);
  assert.ok(welcomed.text.includes(WELCOME), "the Victim pane shows Erik's invoices");
});

test("fixed: the code has six digits", { timeout: 120_000 }, async () => {
  const f = (await fences()).fixed;
  assert.match((await shell([f.signIn])).join("\n"), signedInLine("fixed"));
  assert.match(await latestCode("fixed"), /^\d{6}$/);
  // No three-digit word is a six-digit code, and the first five use this one up.
  assert.deepEqual(await shell([f.ffuf], 100_000), [], "nothing found");
  assert.equal((await portalSql(`SELECT attempts FROM mfa_codes WHERE scope = ${scope("fixed")}`)).trim(), "5");
  // The jar's session is still waiting for a code: handed to the attacker's page, it lands nowhere near the invoices.
  assert.match((await shell([f.stash]))[0]!, STASHED);
  const refused = await landing("fixed");
  assert.equal(refused.status, 303);
  assert.equal(refused.location, `/v/${ID}/fixed/login`, "the used-up sign-in sends the session back to the sign-in page, as the lesson says");
});

test("fixed: the lesson's fences in the lesson's order: sign in, ffuf, the loop, then Erik's own sign-in is refused", { timeout: 240_000 }, async () => {
  const f = (await fences()).fixed;
  const all = await demoFences(LESSON);
  assert.deepEqual(all.slice(-3), [f.signIn, f.ffuf, f.loop], "the lesson orders the Fixed fences this way");
  assert.match((await shell([f.signIn])).join("\n"), signedInLine("fixed"));
  assert.deepEqual(await shell([f.ffuf], 100_000), []);
  assert.match((await shell([f.stash]))[0]!, STASHED, "the jar still holds the session, so there is something to hand over");
  const refused = await landing("fixed");
  assert.equal(refused.status, 303);
  assert.equal(refused.location, `/v/${ID}/fixed/login`);
  assert.deepEqual(await shell([f.loop], 220_000), []);
  // The lesson's last two fences: Erik's own sign-in in the Victim pane, over HTTP, gets the cap.
  const own = await postForm(at("fixed", "login"), { customer: ERIK.customer, secret: ERIK.secret });
  assert.equal(own.status, 200, own.text.slice(0, 200));
  assert.ok(own.text.includes(CAPPED), own.text.slice(0, 400));
});

test("fixed: after five wrong codes the right one (from Postgres) is refused", async () => {
  const cookie = await signIn("fixed");
  const code = await latestCode("fixed");
  for (let i = 1; i <= 5; i++) {
    const r = await guess("fixed", cookie, another(code, i));
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(WRONG), `${i}: ${r.text}`);
  }
  const right = await guess("fixed", cookie, code);
  assert.equal(right.status, 200, right.text.slice(0, 200));
  assert.ok(right.text.includes(TOO_MANY), right.text);
  assert.doesNotMatch(right.text, /<form/);
  assert.equal((await getPage(at("fixed", "invoices"), cookie)).status, 303);
  assert.equal((await portalSql(`SELECT attempts FROM mfa_codes WHERE scope = ${scope("fixed")}`)).trim(), "5");
});

test("fixed: ten parallel wrong codes get at most five checks", async () => {
  const cookie = await signIn("fixed");
  const code = await latestCode("fixed");
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => guess("fixed", cookie, another(code, i + 1))));
  assert.equal(answers.filter((r) => r.text.includes(WRONG)).length, 5, "five checked");
  // The rest are refused unchecked (or, once one of them has ended it, find the sign-in gone).
  assert.ok(answers.filter((r) => r.text.includes(TOO_MANY)).length >= 1);
  assert.ok(answers.every((r) => r.status === 200));
  assert.equal((await portalSql(`SELECT attempts FROM mfa_codes WHERE scope = ${scope("fixed")}`)).trim(), "5");
});

test("fixed: a new code per sign-in, used once", async () => {
  const cookie = await signIn("fixed");
  const first = await latestCode("fixed");
  const later = await signIn("fixed");
  const second = await latestCode("fixed");
  assert.equal(await codeRows("fixed"), 2, "a new code row per sign-in");
  // Only the newest code counts.
  if (first !== second) assert.ok((await guess("fixed", cookie, first)).text.includes(WRONG));
  const ok = await guess("fixed", later, second);
  assert.equal(ok.status, 303);
  assert.equal(ok.location, `/v/${ID}/fixed/invoices`);
  assert.ok((await getPage(at("fixed", "invoices"), later)).text.includes(WELCOME));
  // Used: the same code on the other pending session gets no session.
  assert.equal((await guess("fixed", cookie, second)).status, 200);
});

test("the fourth sign-in within 15 minutes gets no code", async () => {
  // Wrong passwords issue no code, so they don't count toward Erik's three.
  for (let i = 0; i < 5; i++) assert.equal((await postForm(at("fixed", "login"), { customer: ERIK.customer, secret: `wrong-${i}` })).status, 200);
  for (let i = 0; i < 3; i++) await signIn("fixed");
  const fourth = await postForm(at("fixed", "login"), { customer: ERIK.customer, secret: ERIK.secret });
  assert.equal(fourth.status, 200);
  assert.ok(fourth.text.includes(CAPPED), fourth.text);
  assert.equal(cookieOf(fourth), undefined, "no session");
  assert.equal(await codeRows("fixed"), 3);
  // Another customer is not affected.
  await signIn("fixed", ANNA);
  // And parallel sign-ins can't slip past the three.
  await resetA07Portal();
  const answers = await Promise.all(Array.from({ length: 6 }, () => postForm(at("fixed", "login"), { customer: ERIK.customer, secret: ERIK.secret })));
  assert.equal(answers.filter((r) => r.status === 303).length, 3);
  assert.equal(answers.filter((r) => r.text.includes(CAPPED)).length, 3);
  assert.equal(await codeRows("fixed"), 3);
});

test("fixed: the lesson's loop finds nothing", { timeout: 240_000 }, async () => {
  const f = (await fences()).fixed;
  await signInAwayFromStart("fixed", f.signIn);
  assert.deepEqual(await shell([f.ffuf, f.loop], 220_000), []);
  assert.equal((await getPage(at("fixed", "invoices"))).status, 303);
  assert.ok(await codeRows("fixed") <= 3, "at most three codes");
});
