import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSql, postForm, resetA07Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// mfa-step-skipped: the same two-step sign-in (password, then an emailed six-digit code). Vulnerable's
// password step starts a session marked "code pending" and every page takes it, so the attacker with
// Erik's password skips the code page and opens his invoices. Naive checks the code only on the pages
// a sign-in lands on (My invoices, the back office), so Account still opens. Fixed starts no session
// until the code: the password step keeps a separate pending record, and every page sends the
// attacker to sign in.

const ID = "mfa-step-skipped";
const LESSON = "A07/mfa/step-skipped.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const ERIK = { id: 2, customer: "erik.lund", secret: "lingonberry-2021" }; // secret-scan:allow
const WELCOME = "Welcome back, erik.lund";
const REFUNDS = "Refunds go to SE00 1111 2222 3333 4444 5555";
/** The pages a signed-in customer can open (Erik is a customer: the back office sends him to his invoices). */
const PROTECTED = ["invoices", "admin", "account"];

const at = (mode: Mode, path: string) => `${portalBase(ID, mode)}/${path}`;
const scope = (mode: Mode) => `'${ID}/${mode}'`;
const cookie = (r: PageResult, name: string): string | undefined => r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`));
const SESSION = "nordvik_portal_session";
const PENDING = "nordvik_portal_pending";

/** Erik's password in `mode`: the 303 to the code page, and the cookie it set. */
async function signIn(mode: Mode): Promise<PageResult> {
  const r = await postForm(at(mode, "login"), { customer: ERIK.customer, secret: ERIK.secret });
  assert.equal(r.status, 303, r.text.slice(0, 300));
  assert.equal(r.location, "login/code");
  return r;
}
const latestCode = async (mode: Mode) => (await portalSql(`SELECT code FROM mfa_codes WHERE scope = ${scope(mode)} AND customer_id = ${ERIK.id} ORDER BY id DESC LIMIT 1`)).trim();

/** The lesson's ten attacker fences, each aimed at its own mode and jar. */
async function fences() {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 10, f.join("\n"));
  const [vSignIn, vWelcome, nSignIn, nWelcome, nStatus, nAccount, fSignIn, fWelcome, fStatus, fAccount] = f as [string, string, string, string, string, string, string, string, string, string];
  const out = {
    vulnerable: { signIn: vSignIn, welcome: vWelcome },
    naive: { signIn: nSignIn, welcome: nWelcome, status: nStatus, account: nAccount },
    fixed: { signIn: fSignIn, welcome: fWelcome, status: fStatus, account: fAccount },
  };
  for (const mode of MODES) {
    for (const fence of Object.values(out[mode])) {
      assert.ok(fence.includes(`/${ID}/${mode}/`), `${mode}: ${fence}`);
      assert.ok(fence.includes(`~/${mode}.jar`), `${mode}: ${fence}`);
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`~/${other}.jar`), `${mode}: ${fence}`);
    }
  }
  return out;
}

/** Fence output (stdout lines), the lines in one shell. */
async function shell(run: string[]): Promise<string[]> {
  const r = await inAttacker(run);
  assert.equal(r.stderr, "", r.stderr);
  return r.stdout.split("\n").slice(0, -1);
}
const signedInTo = (mode: Mode, page: string) => `303 -> http://portal:3000/v/${ID}/${mode}/${page}`;

beforeEach(resetA07Portal);
// Leave no codes behind: portal-app.test.ts expects the A07 tables empty.
after(resetA07Portal);
afterEach(() => closeTraceCursors());

test("every mode: the password gets the code page and a new six-digit code", async () => {
  for (const mode of MODES) {
    const wrong = await postForm(at(mode, "login"), { customer: ERIK.customer, secret: "not-his" });
    assert.equal(wrong.status, 200);
    assert.ok(wrong.text.includes("Invalid username or password."), wrong.text);
    assert.equal(wrong.setCookies.length, 0, `${mode}: no cookie for a wrong password`);
    const r = await signIn(mode);
    const jar = (cookie(r, SESSION) ?? cookie(r, PENDING))!;
    assert.ok(jar, `${mode}: a cookie`);
    assert.match(await latestCode(mode), /^\d{6}$/);
    const page = await getPage(at(mode, "login/code"), jar);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes("Enter the 6-digit code we emailed to e•••@nordvik.example."), page.text);
    assert.doesNotMatch(page.text, /name="code"[^>]*value=/, `${mode}: the page carries no code`);
    // Without a pending sign-in there is no code page.
    assert.equal((await getPage(at(mode, "login/code"))).location, `/v/${ID}/${mode}/login`);
  }
});

test("vulnerable: a code-pending session opens My invoices", async () => {
  const f = (await fences()).vulnerable;
  const trace = await traceCursor(ID, "portal", "vulnerable");
  assert.deepEqual(await shell([f.signIn]), [signedInTo("vulnerable", "login/code")]);
  await trace.next((e) => e["kind"] === "session" && e["detail"] === "new session for erik.lund, sign-in code pending");
  assert.deepEqual(await shell([f.welcome]), [WELCOME]);
  // And over HTTP: every page takes the pending session.
  const pending = cookie(await signIn("vulnerable"), SESSION)!;
  const invoices = await getPage(at("vulnerable", "invoices"), pending);
  assert.equal(invoices.status, 200);
  assert.ok(invoices.text.includes(WELCOME), invoices.text);
  const account = await getPage(at("vulnerable", "account"), pending);
  assert.equal(account.status, 200);
  assert.ok(account.text.includes(REFUNDS), account.text);
  // The code was never used.
  assert.equal((await portalSql(`SELECT count(*) FROM mfa_codes WHERE scope = ${scope("vulnerable")} AND used_at IS NOT NULL`)).trim(), "0");
});

test("naive: My invoices asks for the code, Account does not", async () => {
  const f = (await fences()).naive;
  assert.deepEqual(await shell([f.signIn]), [signedInTo("naive", "login/code")]);
  assert.deepEqual(await shell([f.welcome, "true"]), [], "no invoices");
  assert.deepEqual(await shell([f.status]), [signedInTo("naive", "login/code")]);
  assert.deepEqual(await shell([f.account]), [`${REFUNDS}.`]);

  const pending = cookie(await signIn("naive"), SESSION)!;
  for (const path of ["invoices", "admin"]) {
    const r = await getPage(at("naive", path), pending);
    assert.equal(r.status, 303, `${path}: ${r.text.slice(0, 200)}`);
    assert.equal(r.location, `/v/${ID}/naive/login/code`, path);
  }
  const account = await getPage(at("naive", "account"), pending);
  assert.equal(account.status, 200);
  assert.ok(account.text.includes(REFUNDS), account.text);  // Even the listed pages open under another spelling: the router ignores case and a trailing slash.
  for (const path of ["Invoices", "invoices/"]) {
    const r = await getPage(at("naive", path), pending);
    assert.equal(r.status, 200, `${path}: ${r.location}`);
    assert.ok(r.text.includes(WELCOME), `${path}: ${r.text.slice(0, 200)}`);
  }
});

test("fixed: the password step sets no session cookie, and every page sends the attacker to sign in", async () => {
  const f = (await fences()).fixed;
  assert.deepEqual(await shell([f.signIn]), [signedInTo("fixed", "login/code")]);
  assert.deepEqual(await shell([f.welcome, "true"]), []);
  assert.deepEqual(await shell([f.status]), [signedInTo("fixed", "login")]);
  assert.deepEqual(await shell([f.account, "true"]), []);
  const jar = await shell([`awk '$6=="${SESSION}"{print "session"} $6=="${PENDING}"{print "pending"}' ~/fixed.jar`]);
  assert.deepEqual(jar, ["pending"], "the jar holds only the pending record");

  const r = await signIn("fixed");
  assert.equal(cookie(r, SESSION), undefined, "no session cookie");
  const pending = cookie(r, PENDING)!;
  assert.ok(pending, "a pending cookie");
  const raw = r.setCookies.find((c) => c.startsWith(`${PENDING}=`))!;
  assert.match(raw, /; Path=\/v\/mfa-step-skipped\/fixed(;|$)/);
  assert.match(raw, /; HttpOnly/);
  // The pending record's token as a session cookie opens nothing either.
  const asSession = `${SESSION}=${pending.split("=")[1]}`;
  for (const jarCookie of [pending, asSession, `${pending}; ${asSession}`]) {
    for (const path of PROTECTED) {
      const page = await getPage(at("fixed", path), jarCookie);
      assert.equal(page.status, 303, `${path} with ${jarCookie}`);
      assert.equal(page.location, `/v/${ID}/fixed/login`, path);
    }
  }
});

test("fixed: with the code (from Postgres) Erik gets his invoices", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const pending = cookie(await signIn("fixed"), PENDING)!;
  const code = await latestCode("fixed");
  const wrong = await postForm(at("fixed", "login/code"), { code: code === "000000" ? "000001" : "000000" }, pending);
  assert.equal(wrong.status, 200);
  assert.ok(wrong.text.includes("That code is wrong."), wrong.text);
  assert.equal(cookie(wrong, SESSION), undefined);
  const right = await postForm(at("fixed", "login/code"), { code }, pending);
  assert.equal(right.status, 303, right.text.slice(0, 300));
  assert.equal(right.location, `/v/${ID}/fixed/invoices`);
  const session = cookie(right, SESSION)!;
  assert.ok(session, "the session starts with the code");
  assert.ok(right.setCookies.some((c) => c.startsWith(`${PENDING}=;`)), "the pending record is cleared");
  await trace.next((e) => e["kind"] === "session" && e["detail"] === "sign-in code accepted for erik.lund");
  const invoices = await getPage(at("fixed", "invoices"), session);
  assert.equal(invoices.status, 200);
  assert.ok(invoices.text.includes(WELCOME), invoices.text);
  const account = await getPage(at("fixed", "account"), session);
  assert.ok(account.text.includes(REFUNDS), account.text);
  // The pending record is used up: the same code again starts nothing.
  const again = await postForm(at("fixed", "login/code"), { code }, pending);
  assert.equal(again.status, 200);
  assert.equal(cookie(again, SESSION), undefined);
});

test("every mode: after five wrong codes even the right one is refused, and a new sign-in's code lands on the invoices", async () => {
  for (const mode of MODES) {
    let r = await signIn(mode);
    let jar = (cookie(r, SESSION) ?? cookie(r, PENDING))!;
    const code = await latestCode(mode);
    const other = code === "000000" ? "000001" : "000000";
    for (let i = 1; i <= 5; i++) {
      const g = await postForm(at(mode, "login/code"), { code: other }, jar);
      assert.equal(g.status, 200);
      assert.ok(g.text.includes("That code is wrong."), `${mode} ${i}: ${g.text}`);
    }
    const late = await postForm(at(mode, "login/code"), { code }, jar);
    assert.equal(late.status, 200, `${mode}: the sign-in is over`);
    assert.ok(late.text.includes("Too many wrong codes. Sign in again."), late.text);
    assert.doesNotMatch(late.text, /<form/);
    assert.equal((await postForm(at(mode, "login/code"), { code }, jar)).status, 200, `${mode}: and stays over`);
    r = await signIn(mode);
    jar = (cookie(r, SESSION) ?? cookie(r, PENDING))!;
    const ok = await postForm(at(mode, "login/code"), { code: await latestCode(mode) }, jar);
    assert.equal(ok.status, 303, `${mode}: ${ok.text.slice(0, 200)}`);
    assert.equal(ok.location, `/v/${ID}/${mode}/invoices`);
    const session = cookie(ok, SESSION) ?? jar;
    assert.ok((await getPage(at(mode, "invoices"), session)).text.includes(WELCOME), mode);
  }
});

test("fixed: at most three codes per customer in 15 minutes; the fourth sign-in gets no code and no pending record (SEC1)", async () => {
  const CAPPED = "Too many sign-in attempts. Try again in 15 minutes.";
  const codes = async () => Number((await portalSql(`SELECT count(*) FROM mfa_codes WHERE scope = ${scope("fixed")} AND customer_id = ${ERIK.id}`)).trim());
  for (let i = 0; i < 3; i++) await signIn("fixed");
  const fourth = await postForm(at("fixed", "login"), { customer: ERIK.customer, secret: ERIK.secret });
  assert.equal(fourth.status, 200);
  assert.ok(fourth.text.includes(CAPPED), fourth.text);
  assert.equal(cookie(fourth, PENDING), undefined, "no pending record");
  assert.equal(cookie(fourth, SESSION), undefined, "no session");
  assert.equal(await codes(), 3);
  // Parallel sign-ins can't slip past the three either.
  await resetA07Portal();
  const answers = await Promise.all(Array.from({ length: 6 }, () => postForm(at("fixed", "login"), { customer: ERIK.customer, secret: ERIK.secret })));
  assert.equal(answers.filter((r) => r.status === 303).length, 3);
  assert.equal(answers.filter((r) => r.text.includes(CAPPED)).length, 3);
  assert.equal(await codes(), 3);
});
