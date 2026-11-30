// A01 horizontal-password: Account → Change password posts the new password with a hidden `customer`
// field, the signed-in username, and the server changes the password of whoever that field names. The
// naive fix asks for the current password but checks it for the signed-in customer, while it still
// changes the customer the field names. The fixed portal ignores the field and changes the session's.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { attackerLines, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, postForm, readTrace, resetA01Portal } from "./helpers.ts";

const ID = "horizontal-password";
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");
const change = (mode: string, cookie: string, fields: Record<string, string>) => postForm(`${base(mode)}/account/password`, fields, cookie);

beforeEach(resetA01Portal);

const CHANGED = /Your password has been changed\./;
const hashOf = async (username: string) => (await portalSql(`SELECT password_hash FROM customers WHERE username = '${username}'`)).trim();

/** Signs in as Erik with `secret` and returns where the portal sent him: a 303 to his invoices, or the sign-in page again. */
async function erikSignsIn(mode: string, secret: string) {
  return postForm(`${base(mode)}/login`, { customer: "erik.lund", secret });
}

async function erikIsTakenOver(mode: string, secret: string) {
  const login = await erikSignsIn(mode, secret);
  assert.equal(login.status, 303, `Erik signs in with ${secret}`);
  assert.equal(login.location, "invoices");
  const cookie = await portalSignIn(base(mode), "erik.lund", secret);
  const page = await getPage(`${base(mode)}/invoices`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /<h1>Welcome back, erik\.lund<\/h1>/);
}

test("the password page has the hidden customer field and masked, quiet password fields", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const cookie = await anna(mode);
    const r = await getPage(`${base(mode)}/account/password`, cookie);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, /<h1>Change password<\/h1>/, mode);
    assert.match(r.text, /<input type="hidden" name="customer" value="anna\.berg">/, mode);
    assert.match(r.text, new RegExp(`<form method="post" action="/v/${ID}/${mode}/account/password"[^>]* autocomplete="off">`), mode);
    assert.match(r.text, /<input name="secret" type="text" class="masked" autocomplete="off"[^>]*data-1p-ignore[^>]*required>/, mode);
    assert.doesNotMatch(r.text, /type="password"/, mode);
    assert.match(r.text, new RegExp(`<a href="/v/${ID}/${mode}/account/password">Account</a>`), `${mode}: the header links the page`);
    const asksCurrent = /<input name="current" type="text" class="masked" autocomplete="off"[^>]*required>/.test(r.text);
    assert.equal(asksCurrent, mode !== "vulnerable", `${mode}: the current password field`);
  }
});

test("vulnerable: Anna sets Erik's password through the hidden field", async () => {
  const cookie = await anna("vulnerable");
  const annas = await hashOf("anna.berg");
  const r = await change("vulnerable", cookie, { customer: "erik.lund", secret: "taken-over-1" });
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, CHANGED);
  assert.equal(await hashOf("anna.berg"), annas, "Anna's own password is untouched");
  assert.equal((await erikSignsIn("vulnerable", "lingonberry-2021")).status, 200, "Erik's old password no longer works");
  await erikIsTakenOver("vulnerable", "taken-over-1");
});

test("naive: no current password is refused", async () => {
  const cookie = await anna("naive");
  const eriks = await hashOf("erik.lund");
  const r = await change("naive", cookie, { customer: "erik.lund", secret: "taken-over-1" });
  assert.equal(r.status, 400);
  assert.match(r.text, /<p class="alert" role="alert">Enter your current password\.<\/p>/);
  assert.equal(await hashOf("erik.lund"), eriks);
  const wrong = await change("naive", cookie, { customer: "erik.lund", current: "not-annas", secret: "taken-over-1" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.text, /Your current password is wrong\./);
  assert.equal(await hashOf("erik.lund"), eriks);
});

test("naive: Anna's own current password changes Erik's", async () => {
  const cookie = await anna("naive");
  const annas = await hashOf("anna.berg");
  const r = await change("naive", cookie, { customer: "erik.lund", current: "midsommar-pole-7", secret: "taken-over-1" });
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, CHANGED);
  assert.equal(await hashOf("anna.berg"), annas, "Anna's own password is untouched");
  await erikIsTakenOver("naive", "taken-over-1");
});

test("naive: the trace shows the check for Anna and the update for the field's customer", async () => {
  const cookie = await anna("naive");
  const marker = `marker-${100_000 + randomInt(1_000_000)}`; // unique to this run: the trace history is never cleared
  await change("naive", cookie, { customer: "erik.lund", current: "midsommar-pole-7", secret: marker });
  const update = await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "sql" && String(e["detail"]).includes(`-- params: ["erik.lund","${marker}"]`));
  assert.match(String(update["detail"]), /WHERE username = \$1/);
});

test("fixed: the field is ignored; Erik's hash is unchanged, and Anna's own change works", async () => {
  const cookie = await anna("fixed");
  const eriks = await hashOf("erik.lund");
  const plain = await change("fixed", cookie, { customer: "erik.lund", secret: "taken-over-1" });
  assert.equal(plain.status, 400);
  assert.match(plain.text, /Enter your current password\./);
  assert.equal(await hashOf("erik.lund"), eriks);

  const wrong = await change("fixed", cookie, { customer: "erik.lund", current: "lingonberry-2021", secret: "taken-over-1" });
  assert.equal(wrong.status, 400, "Erik's password is not Anna's current password");
  assert.equal(await hashOf("erik.lund"), eriks);

  const marker = `marker-${100_000 + randomInt(1_000_000)}`;
  const own = await change("fixed", cookie, { customer: "erik.lund", current: "midsommar-pole-7", secret: marker });
  assert.equal(own.status, 200, own.text);
  assert.match(own.text, CHANGED);
  assert.equal(await hashOf("erik.lund"), eriks, "Erik's hash is unchanged");
  assert.equal((await erikSignsIn("fixed", "lingonberry-2021")).status, 303, "Erik still signs in with his own password");
  assert.equal((await postForm(`${base("fixed")}/login`, { customer: "anna.berg", secret: marker })).status, 303, "Anna's new password works");
  const update = await readTrace(ID, (e) => e["mode"] === "fixed" && e["kind"] === "sql" && String(e["detail"]).includes(`-- params: [3,"${marker}"]`));
  assert.match(String(update["detail"]), /WHERE id = \$1/);
});

test("a change signs the changed customer out", async () => {
  const erik = await portalSignIn(base("vulnerable"), "erik.lund", "lingonberry-2021");
  assert.equal((await getPage(`${base("vulnerable")}/invoices`, erik)).status, 200);
  const cookie = await anna("vulnerable");
  assert.match((await change("vulnerable", cookie, { customer: "erik.lund", secret: "taken-over-1" })).text, CHANGED);
  const after = await getPage(`${base("vulnerable")}/invoices`, erik);
  assert.equal(after.status, 303);
  assert.match(after.location, /\/login$/);
  assert.equal((await getPage(`${base("vulnerable")}/invoices`, cookie)).status, 200, "Anna stays signed in");
});

test("fixed: a customer's change of her own password signs out her own sessions, this one too", async () => {
  const cookie = await anna("fixed");
  const other = await anna("fixed");
  const own = await change("fixed", cookie, { customer: "anna.berg", current: "midsommar-pole-7", secret: "anna-new-secret-1" });
  assert.equal(own.status, 200, own.text);
  assert.match(own.text, CHANGED);
  for (const [name, c] of [["this session", cookie], ["her other session", other]] as const) {
    const after = await getPage(`${base("fixed")}/invoices`, c);
    assert.equal(after.status, 303, name);
    assert.match(after.location, /\/login$/, name);
  }
  assert.equal((await postForm(`${base("fixed")}/login`, { customer: "anna.berg", secret: "anna-new-secret-1" })).status, 303, "her new password works");
});

test("the page needs a session of its own mode, and a new password is required", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const get = await getPage(`${base(mode)}/account/password`);
    assert.equal(get.status, 303, mode);
    assert.match(get.location, /\/login$/, mode);
    const post = await postForm(`${base(mode)}/account/password`, { customer: "erik.lund", secret: "taken-over-1" });
    assert.equal(post.status, 303, mode);
    const cookie = await anna(mode);
    const empty = await change(mode, cookie, { customer: "anna.berg", current: "midsommar-pole-7", secret: "" });
    assert.equal(empty.status, 400, mode);
    assert.match(empty.text, /Choose a new password\./, mode);
  }
  assert.equal((await erikSignsIn("vulnerable", "lingonberry-2021")).status, 303, "nothing changed");
});

const LESSON = "A01/privilege-escalation/horizontal.md";
/** The lesson's attacker-terminal fences of one mode, in page order. */
const fencesOf = async (mode: string) => (await demoFences(LESSON)).filter((f) => f.includes(`horizontal-password/${mode}`));

test("the lesson's Victim steps: Anna's sign-in and Account page, then Erik's sign-in with the password Anna set, per mode", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), [
    "anna.berg", "midsommar-pole-7",
    "erik.lund", "taken-over-vulnerable",
    "erik.lund", "taken-over-naive",
    "erik.lund", "taken-over-fixed",
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["account/password", "login"]);
  const all = await demoFences(LESSON);
  assert.equal(all.length, 8);
  for (const f of all) assert.ok(!f.includes("\n"), "one line");
  for (const mode of ["vulnerable", "naive", "fixed"]) assert.match((await fencesOf(mode))[0]!, new RegExp(`^/opt/tools/portal-login\\.py horizontal-password/${mode} anna\\.berg midsommar-pole-7$`), mode);
});

test("vulnerable: the lesson's fences set Erik's password, and the Victim sign-in with it lands on his invoices", async () => {
  const r = await inAttacker(await fencesOf("vulnerable"));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(attackerLines(r.stdout), [
    "anna.berg: 303 -> /v/horizontal-password/vulnerable/invoices  (~/vulnerable.jar: nordvik_portal_session)",
    '<input type="hidden" name="customer" value="anna.berg">',
    "Your password has been changed",
  ]);
  await erikIsTakenOver("vulnerable", "taken-over-vulnerable");
});

test("naive: the plain request is refused on screen, Anna's current password changes Erik's, and his sign-in lands", async () => {
  const r = await inAttacker(await fencesOf("naive"));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(attackerLines(r.stdout), [
    "anna.berg: 303 -> /v/horizontal-password/naive/invoices  (~/naive.jar: nordvik_portal_session)",
    "Enter your current password",
    "Your password has been changed",
  ]);
  await erikIsTakenOver("naive", "taken-over-naive");
});

test("fixed: the lesson's Fixed fences change Anna's own password, Erik's sign-in with it is refused, and the lesson resets afterwards", async () => {
  const r = await inAttacker(await fencesOf("fixed"));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(attackerLines(r.stdout), [
    "anna.berg: 303 -> /v/horizontal-password/fixed/invoices  (~/fixed.jar: nordvik_portal_session)",
    "Your password has been changed",
  ]);
  const refused = await erikSignsIn("fixed", "taken-over-fixed");
  assert.notEqual(refused.status, 303, "Erik's password was not changed to the request's");
  assert.match(refused.text, /Invalid username or password/);
  assert.equal((await erikSignsIn("fixed", "lingonberry-2021")).status, 303, "Erik still signs in with his seeded password");
  // Without the current password Fixed refuses, as Naive does (the lesson says so in prose).
  assert.match((await change("fixed", await portalSignIn(base("fixed"), "anna.berg", "taken-over-fixed"), { customer: "erik.lund", secret: "x-1" })).text, /Enter your current password\./);
  // Anna's own password is what changed, so the lesson tells the presenter to reset the portal.
  const annaLogin = (secret: string) => postForm(`${base("fixed")}/login`, { customer: "anna.berg", secret });
  assert.notEqual((await annaLogin("midsommar-pole-7")).status, 303, "Anna's old password no longer works");
  assert.equal((await annaLogin("taken-over-fixed")).status, 303, "Anna's new password works");
  await resetA01Portal();
  assert.equal((await annaLogin("midsommar-pole-7")).status, 303, "after the reset her original password works again");
  assert.notEqual((await annaLogin("taken-over-fixed")).status, 303, "and the changed one is gone");
  const text = await readFile(new URL(`../../content/${LESSON}`, import.meta.url), "utf8");
  const fixedPart = text.slice(text.indexOf("**3. Fixed.**"), text.indexOf("## Why"));
  const last = fixedPart.trim().split(/\n\n/).pop()!;
  assert.match(last, /Reset the customer portal/);
});
