import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_MAILBOXES, closeTraceCursors, demoFences, inAttacker, median, portalBase, postForm, readMailbox, resetA07Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// user-enum-messages: the portal's answers tell who has an account. Vulnerable's sign-in has one
// message for an unknown username and another for a wrong password; Naive gives the sign-in one
// message, but its reset still says "No customer uses" for a stranger's address; Fixed answers alike
// on both forms.

const ID = "user-enum-messages";
const LESSON = "A07/user-enumeration/error-messages.md";
const UNKNOWN = "No customer with that username.";
const WRONG = "Wrong password for that customer.";
const NO_CUSTOMER = "No customer uses";
const SENT = "We have sent a 6-digit code";
const CUSTOMERS = ["admin", "anna.berg", "erik.lund", "lars.holm", "sofia.nyman"];
const ADDRESSES = CUSTOMERS.map((u) => `${u}@nordvik.example`);
const ERIK = "erik.lund@nordvik.example";
const NILS = "nils.ek@nordvik.example";
const CODE_MAIL = "Your Nordvik reset code";

const at = (mode: string, path: string) => `${portalBase(ID, mode)}/${path}`;
const words = (out: string) => out.split("\n").map((l) => l.trim()).filter(Boolean).sort();

/** An answer with the headers the comparison needs besides Set-Cookie and Location. */
type Answer = PageResult & { contentType: string; cacheControl: string };

/** POSTs a form without following redirects, keeping Content-Type and Cache-Control. */
async function post(url: string, fields: Record<string, string>): Promise<Answer> {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return {
    status: res.status,
    text: await res.text(),
    location: res.headers.get("location") ?? "",
    setCookies: res.headers.getSetCookie(),
    contentType: res.headers.get("content-type") ?? "",
    cacheControl: res.headers.get("cache-control") ?? "",
  };
}
const signIn = (mode: string, customer: string) => post(at(mode, "login"), { customer, secret: "x" });
const askCode = (mode: string, address: string) => post(at(mode, "reset"), { address });
const occurrences = (text: string, s: string) => text.split(s).length - 1;

type Fences = Record<"loginVulnerable" | "loginNaive" | "resetNaive" | "loginFixed" | "resetFixed" | "loginFixedAll" | "resetFixedAll", string>;

/** The lesson's attacker fences, in order, each checked to aim at its own mode and form. */
async function fences(): Promise<Fences> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 5, f.join("\n"));
  const [loginVulnerable, loginNaive, resetNaive, loginFixedAll, resetFixedAll] = f as [string, string, string, string, string];
  // Fixed's runs with the old texts are no fences any more (they prove nothing on screen); the test still runs them.
  const loginFixed = loginNaive.replace(`/v/${ID}/naive/`, `/v/${ID}/fixed/`);
  const resetFixed = resetNaive.replace(`/v/${ID}/naive/`, `/v/${ID}/fixed/`);
  assert.equal(
    loginFixedAll,
    `ffuf -s -w /opt/wordlists/a07-customers.txt -u http://portal:3000/v/${ID}/fixed/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'customer=FUZZ&secret=x' -mr 'Invalid username or password' | wc -l`,
  );
  assert.equal(
    resetFixedAll,
    `ffuf -s -w /opt/wordlists/a07-emails.txt -u http://portal:3000/v/${ID}/fixed/reset -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'address=FUZZ' -mr 'sent a 6-digit code' | wc -l`,
  );
  for (const [fence, mode] of [[loginVulnerable, "vulnerable"], [loginNaive, "naive"], [loginFixed, "fixed"]] as const) {
    assert.equal(
      fence,
      `ffuf -s -w /opt/wordlists/a07-customers.txt -u http://portal:3000/v/${ID}/${mode}/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'customer=FUZZ&secret=x' -mr 'Wrong password for that customer'`,
    );
  }
  for (const [fence, mode] of [[resetNaive, "naive"], [resetFixed, "fixed"]] as const) {
    assert.equal(
      fence,
      `ffuf -s -w /opt/wordlists/a07-emails.txt -u http://portal:3000/v/${ID}/${mode}/reset -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'address=FUZZ' -mr 'We have sent a 6-digit code'`,
    );
  }
  return { loginVulnerable, loginNaive, resetNaive, loginFixed, resetFixed, loginFixedAll, resetFixedAll };
}

/** Asserts two answers are the same, byte for byte: status, body, Set-Cookie, Location, Content-Type and Cache-Control. */
function sameAnswer(a: Answer, b: Answer, what: string): void {
  assert.equal(a.status, b.status, `${what}: status`);
  assert.equal(a.text, b.text, `${what}: body`);
  assert.deepEqual(a.setCookies, b.setCookies, `${what}: Set-Cookie`);
  assert.equal(a.location, b.location, `${what}: Location`);
  assert.equal(a.contentType, b.contentType, `${what}: Content-Type`);
  assert.equal(a.cacheControl, b.cacheControl, `${what}: Cache-Control`);
}

beforeEach(resetA07Portal);
afterEach(() => closeTraceCursors());

test("the lesson's victim fences are the two usernames, the password and the two addresses", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), ["nils.ek", "x", "erik.lund", "x", NILS, ERIK]);
});

test("vulnerable: the two sign-in messages tell customers from strangers", async () => {
  const stranger = await signIn("vulnerable", "nils.ek");
  const customer = await signIn("vulnerable", "erik.lund");
  assert.equal(stranger.status, 200);
  assert.equal(customer.status, 200);
  assert.ok(stranger.text.includes(UNKNOWN), stranger.text);
  assert.ok(!stranger.text.includes(WRONG));
  assert.ok(customer.text.includes(WRONG), customer.text);
  assert.ok(!customer.text.includes(UNKNOWN));
  assert.deepEqual(customer.setCookies, [], "a wrong password starts no session");
  // The right password still signs in.
  const right = await postForm(at("vulnerable", "login"), { customer: "erik.lund", secret: "lingonberry-2021" }); // secret-scan:allow
  assert.equal(right.status, 303);
  assert.equal(right.location, "invoices");
});

test("vulnerable: ffuf prints exactly the five usernames", { timeout: 180_000 }, async () => {
  const { loginVulnerable } = await fences();
  const r = await inAttacker([loginVulnerable], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(words(r.stdout), CUSTOMERS, r.stdout);
});

test("naive: the sign-in answers alike, the reset does not", { timeout: 300_000 }, async () => {
  sameAnswer(await signIn("naive", "erik.lund"), await signIn("naive", "nils.ek"), "naive sign-in");
  const stranger = await signIn("naive", "nils.ek");
  assert.match(stranger.text, /Invalid username or password\./);
  const { loginNaive, resetNaive } = await fences();
  const login = await inAttacker([loginNaive], 120_000);
  assert.equal(login.code, 0, login.stdout + login.stderr);
  assert.deepEqual(words(login.stdout), [], login.stdout);
  // The reset still tells them apart.
  const nils = await askCode("naive", NILS);
  assert.equal(nils.status, 200);
  assert.ok(nils.text.includes(`${NO_CUSTOMER} ${NILS}.`), nils.text);
  assert.ok(!nils.text.includes(SENT));
  const trace = await traceCursor(ID, "portal", "naive");
  const reset = await inAttacker([resetNaive], 120_000);
  assert.equal(reset.code, 0, reset.stdout + reset.stderr);
  assert.deepEqual(words(reset.stdout), [...ADDRESSES].sort(), reset.stdout);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === `mail to ${ERIK}: ${CODE_MAIL}`);
});

test("fixed: sign-in and reset bodies are byte-identical for erik.lund and nils.ek, status included", { timeout: 300_000 }, async () => {
  const erik = await signIn("fixed", "erik.lund");
  const nils = await signIn("fixed", "nils.ek");
  sameAnswer(erik, nils, "fixed sign-in");
  assert.equal(erik.status, 200);
  assert.match(erik.text, /Invalid username or password\./);
  // The reset echoes the address the form typed (in its notice and its field), so only that is set aside.
  const erikCode = await askCode("fixed", ERIK);
  const nilsCode = await askCode("fixed", NILS);
  // The same number of mentions in both, so a mention only a customer gets can't hide behind the mask.
  const blank = (r: Answer, address: string): Answer => ({ ...r, text: r.text.split(address).join("ADDRESS") });
  assert.ok(occurrences(erikCode.text, ERIK) > 0);
  assert.equal(occurrences(erikCode.text, ERIK), occurrences(nilsCode.text, NILS), "the address is echoed as often for both");
  sameAnswer(blank(erikCode, ERIK), blank(nilsCode, NILS), "fixed reset");
  assert.ok(!nilsCode.text.includes(NO_CUSTOMER) && !erikCode.text.includes(SENT));
  const { loginFixed, resetFixed, loginFixedAll, resetFixedAll } = await fences();
  for (const fence of [loginFixed, resetFixed]) {
    const r = await inAttacker([fence], 120_000);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.deepEqual(words(r.stdout), [], r.stdout);
  }
  // A matcher for the answer Fixed does give hits all 30 names and all 30 addresses: they look alike.
  for (const fence of [loginFixedAll, resetFixedAll]) {
    const r = await inAttacker([fence], 120_000);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.trim(), "30", fence);
  }
});

test("fixed: the reset's code step answers a stranger's address like a customer's wrong code (CR1)", async () => {
  // Erik asks for a code and types a wrong one; Nils has no code at all. Both read the same.
  await askCode("fixed", ERIK);
  const guess = (address: string) => post(at("fixed", "reset"), { address, code: "000000", secret: "cr1-new-secret" });
  const blank = (r: Answer, address: string): Answer => ({ ...r, text: r.text.split(address).join("ADDRESS") });
  const erik = await guess(ERIK);
  const nils = await guess(NILS);
  assert.match(erik.text, /That code is wrong or has expired\. Ask for a new one\./);
  sameAnswer(blank(erik, ERIK), blank(nils, NILS), "fixed code step");
  // A customer with no code (Anna never asked) answers the same as well.
  const ANNA = "anna.berg@nordvik.example";
  sameAnswer(blank(await guess(ANNA), ANNA), blank(nils, NILS), "fixed code step, no code asked for");
});

test("fixed: a wrong password for a customer takes as long as an unknown name (SEC2)", { timeout: 120_000 }, async () => {
  const time = async (customer: string) => {
    const t0 = performance.now();
    const r = await signIn("fixed", customer);
    const ms = performance.now() - t0;
    assert.match(r.text, /Invalid username or password\./);
    return ms;
  };
  await time("erik.lund");
  await time("nils.ek");
  const known: number[] = [];
  const unknown: number[] = [];
  for (let i = 0; i < 15; i++) {
    known.push(await time("erik.lund"));
    unknown.push(await time("nils.ek"));
  }
  const gap = median(known) - median(unknown);
  console.log(`fixed erik.lund median ${median(known).toFixed(1)} ms, nils.ek median ${median(unknown).toFixed(1)} ms`);
  // bcrypt at cost 8 is about 10 ms here: a check that skipped it for strangers shows that gap.
  assert.ok(Math.abs(gap) < 5, `medians differ by ${gap.toFixed(1)} ms`);
});

test("fixed: the reset still mails Erik a code", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const r = await askCode("fixed", ERIK);
  assert.equal(r.status, 200);
  assert.match(r.text, /If erik\.lund@nordvik\.example is registered, we have sent a 6-digit code to it\./);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === `mail to ${ERIK}: ${CODE_MAIL}`);
  const inbox = await readMailbox(ERIK, A07_MAILBOXES[ERIK]!, CODE_MAIL);
  assert.ok(inbox.includes(CODE_MAIL), inbox.slice(0, 500));
  // No mail for a stranger: nobody holds that address.
  await askCode("fixed", NILS);
  await assert.rejects(trace.next((e) => e["detail"] === `mail to ${NILS}: ${CODE_MAIL}`, 1500));
});
