// A09 secrets-in-logs: the portal's request log on Nordvik Ops · Logs (R4, R7, R8). Vulnerable: Erik's sign-in (the
// victim bot) writes `secret=lingonberry-2021` into the log, and portal-login.py signs in as Erik with it. Naive: the
// sign-in says `secret=***`, but Erik's reset link (the bot asks for it and opens it) is logged with its token, and that
// token still sets his password. Fixed: an allowlist (method, route, status, customer); no line holds the password or a
// token, and Erik's own link still works.
import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { a09Base, closeTraceCursors, demoFence, demoFences, getPage, inAttacker, opsLog, postForm, presenterApi, resetA09Portal } from "./helpers.ts";
import { SECRETS_IN_LOGS as P } from "./a09-payloads.ts";

const ID = "secrets-in-logs";
const LESSON = "A09/sensitive-data/secrets-in-logs.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const SIGN_IN_BOT = "erik-follows-portal-link login?next=invoices";
const RESET_BOT = "erik-opens-reset-link";
const CHANGED = "Your password has been changed.";
const CHOOSE = "<h1>Choose a new password</h1>";
const TAKEN = "taken-from-the-log-9"; // secret-scan:allow

beforeEach(resetA09Portal);
// Leave Erik his own password and no reset links behind (portal-app.test.ts expects the A07 tables empty).
after(resetA09Portal);
afterEach(closeTraceCursors);

/** The viewer's lines without their time stamps. */
const untimed = (lines: string[]) =>
  lines.map((l) => {
    assert.match(l, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /, l);
    return l.replace(/^\S+ /, "");
  });

/** The mode's viewer, lines untimed. */
async function viewer(mode: Mode): Promise<{ lines: string[]; alerts: unknown[] }> {
  const v = await opsLog("portal", ID, mode);
  return { lines: untimed(v.lines), alerts: v.alerts };
}

/** Has the victim bot (Erik) run the Demo's victim-bot fence number `index` (0-based) in `mode`. */
async function bot(mode: Mode, index: number): Promise<{ ok: boolean; log: string[] }> {
  const r = await presenterApi("/api/victim/run", { variant: ID, mode, step: 2, index });
  assert.equal(r.status, 200, r.text);
  return JSON.parse(r.text) as { ok: boolean; log: string[] };
}
const signIn = (mode: Mode) => bot(mode, 0);
const resetLink = (mode: Mode) => bot(mode, 2);

/** The bot's reset run, checked step by step; returns the link it landed on. */
async function openResetLink(mode: Mode): Promise<string> {
  const run = await resetLink(mode);
  assert.equal(run.ok, true, JSON.stringify(run));
  assert.deepEqual(run.log.slice(0, 3), ["signed in to Fjordpost Mail", `asked for a reset link for ${P.customer}`, 'opened "Reset your Nordvik password"']);
  assert.equal(run.log.length, 4, JSON.stringify(run.log));
  const m = /^clicked the link → (http:\/\/127\.0\.0\.1:8082\/v\/secrets-in-logs\/(\w+)\/reset\/choose\?token=[0-9a-f]{64})$/.exec(run.log[3]!);
  assert.ok(m, run.log[3]);
  assert.equal(m[2], mode);
  return m[1]!;
}

/** Erik's sign-in with `secret` in `mode`: his invoices page, or null when it is refused. */
async function signInAsErik(mode: Mode, secret: string): Promise<string | null> {
  const r = await postForm(`${a09Base(ID, mode)}login`, { customer: P.customer, secret });
  if (r.status !== 303) return null;
  const cookie = r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_portal_session="))!;
  return (await getPage(new URL(r.location, a09Base(ID, mode)).href, cookie)).text;
}

/** Chooses `secret` through the reset link `link` (its token, as the page's form posts it). */
async function chooseThrough(link: string, secret: string): Promise<string> {
  const token = new URL(link).searchParams.get("token")!;
  const r = await postForm(new URL("choose", link).href, { token, secret });
  assert.equal(r.status, 200, r.text.slice(0, 500));
  return r.text;
}

test("the Demo's fences are the brief's: 10 in all, no victim fence", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim-bot"), [SIGN_IN_BOT, SIGN_IN_BOT, RESET_BOT, SIGN_IN_BOT, RESET_BOT]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["ops/logs", "ops/logs", "ops/logs", "ops/logs"]);
  assert.deepEqual(await demoFences(LESSON), [`/opt/tools/portal-login.py secrets-in-logs/vulnerable ${P.customer} ${P.secret}`]);
  for (const other of ["victim", "victim-mail", "attacker-web"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every mode's ops/logs is the portal's Nordvik Ops · Logs, empty after a reset, and is never logged itself", async () => {
  for (const mode of MODES) {
    const page = await getPage(`${a09Base(ID, mode)}ops/logs`);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /Nordvik Ops · Logs/);
    assert.match(page.text, /<span class="ops-source">portal<\/span>/);
    assert.deepEqual(await opsLog("portal", ID, mode), { lines: [], alerts: [] }, mode);
  }
});

test("Vulnerable: Erik's sign-in writes his password into the log, and portal-login.py signs in as Erik with it", { timeout: 60_000 }, async () => {
  const run = await signIn("vulnerable");
  assert.equal(run.ok, true, JSON.stringify(run));
  assert.deepEqual(run.log, ["signed in → http://127.0.0.1:8082/v/secrets-in-logs/vulnerable/invoices"]);
  assert.deepEqual(await viewer("vulnerable"), {
    lines: ["INFO portal: http: GET /login?next=invoices 200", P.signInLine.vulnerable, "INFO portal: http: GET /invoices 200"],
    alerts: [],
  });
  const r = await inAttacker([await demoFence(LESSON, "attacker-terminal", "portal-login.py")], 10_000);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "erik.lund: 303 -> /v/secrets-in-logs/vulnerable/invoices  (~/vulnerable.jar: nordvik_portal_session)");
  // The attacker's own sign-in is the newest line: the password again, without the form's `next`.
  const after = await viewer("vulnerable");
  assert.equal(after.lines.at(-1), "INFO portal: http: POST /login 303 customer=erik.lund&secret=lingonberry-2021");
  // And the session the attacker got is Erik's.
  const page = await signInAsErik("vulnerable", P.secret);
  assert.ok(page !== null);
  assert.match(page, /<h1>Welcome back, erik\.lund<\/h1>/);
});

test("Naive: the sign-in says secret=***, but the reset link is logged with a token that sets Erik's password", { timeout: 90_000 }, async () => {
  const run = await signIn("naive");
  assert.equal(run.ok, true, JSON.stringify(run));
  const signedIn = await viewer("naive");
  assert.deepEqual(signedIn.lines, ["INFO portal: http: GET /login?next=invoices 200", P.signInLine.naive, "INFO portal: http: GET /invoices 200"]);
  for (const l of signedIn.lines) assert.ok(!l.includes(P.secret), l);
  const link = await openResetLink("naive");
  const { lines, alerts } = await viewer("naive");
  assert.deepEqual(alerts, []);
  // T3-A1: the payoff is the newest line.
  assert.deepEqual(lines.slice(-3), ["INFO portal: http: GET /reset 200", "INFO portal: http: POST /reset 200 customer=erik.lund", lines.at(-1)]);
  const m = P.linkLine.naive.exec(lines.at(-1)!);
  assert.ok(m, lines.at(-1));
  assert.equal(m[1], new URL(link).searchParams.get("token"), "the logged token is the one Erik's mail carried");
  // Anyone who reads that line chooses Erik's password with it, and signs in as Erik.
  const fromLog = new URL(`reset/choose?token=${m[1]}`, a09Base(ID, "naive")).href;
  assert.match((await getPage(fromLog)).text, new RegExp(CHOOSE));
  assert.match(await chooseThrough(fromLog, TAKEN), new RegExp(CHANGED));
  const page = await signInAsErik("naive", TAKEN);
  assert.ok(page !== null, "the password chosen from the log signs Erik in");
  assert.match(page, /<h1>Welcome back, erik\.lund<\/h1>/);
  assert.equal(await signInAsErik("naive", P.secret), null, "his own password no longer works");
});

test("Fixed: an allowlist, no password and no token anywhere, and Erik's own reset link still works", { timeout: 90_000 }, async () => {
  const run = await signIn("fixed");
  assert.equal(run.ok, true, JSON.stringify(run));
  const link = await openResetLink("fixed");
  const { lines, alerts } = await viewer("fixed");
  assert.deepEqual(alerts, []);
  assert.deepEqual(lines, [
    "INFO portal: http: GET /login 200 customer=-",
    P.signInLine.fixed,
    "INFO portal: http: GET /invoices 200 customer=erik.lund",
    "INFO portal: http: GET /reset 200 customer=-",
    "INFO portal: http: POST /reset 200 customer=erik.lund",
    P.linkLine.fixed,
  ]);
  for (const l of lines) for (const never of P.fixedNever) assert.doesNotMatch(l, never, l);
  // Erik's own link: the page asks for a new password, and choosing one through it works.
  assert.match((await getPage(link)).text, new RegExp(CHOOSE));
  assert.match(await chooseThrough(link, TAKEN), new RegExp(CHANGED));
  assert.ok((await signInAsErik("fixed", TAKEN)) !== null);
  for (const l of (await viewer("fixed")).lines) for (const never of P.fixedNever) assert.doesNotMatch(l, never, l);
});

test("a logged body field holding markup is text on the viewer, and Fixed quotes a customer name that would fake a field", async () => {
  const markup = "<img src=x onerror=alert(1)>";
  for (const mode of MODES) {
    await postForm(`${a09Base(ID, mode)}login`, { customer: markup, secret: "x" });
    const page = await getPage(`${a09Base(ID, mode)}ops/logs`);
    assert.ok(!page.text.includes("<img"), `${mode}: no element from the log`);
  }
  // Vulnerable and Naive write the body form-encoded; Fixed writes the name as quoted text, which the viewer escapes.
  assert.ok((await getPage(`${a09Base(ID, "fixed")}ops/logs`)).text.includes("&quot;&lt;img src=x onerror=alert(1)&gt;&quot;"));
  assert.equal((await viewer("vulnerable")).lines.at(-1), `INFO portal: http: POST /login 200 ${new URLSearchParams({ customer: markup, secret: "x" })}`);
  assert.equal((await viewer("fixed")).lines.at(-1), `INFO portal: http: POST /login 200 customer=${JSON.stringify(markup)}`);
  await postForm(`${a09Base(ID, "fixed")}login`, { customer: "x 303 customer=admin", secret: "x" });
  assert.equal((await viewer("fixed")).lines.at(-1), 'INFO portal: http: POST /login 200 customer="x 303 customer=admin"');
});

test("a line in one mode is absent from the other two", { timeout: 60_000 }, async () => {
  assert.equal((await signIn("vulnerable")).ok, true);
  for (const mode of ["naive", "fixed"] as const) assert.deepEqual(await opsLog("portal", ID, mode), { lines: [], alerts: [] }, mode);
});

test("lands, Reset, lands again: Vulnerable's password line after each reset", { timeout: 90_000 }, async () => {
  for (const round of [1, 2]) {
    assert.equal((await signIn("vulnerable")).ok, true, `round ${round}`);
    const { lines } = await viewer("vulnerable");
    assert.deepEqual(lines.filter((l) => l.includes(P.secret)), [P.signInLine.vulnerable], `round ${round}`);
    await resetA09Portal();
    assert.deepEqual(await opsLog("portal", ID, "vulnerable"), { lines: [], alerts: [] }, `round ${round}: emptied`);
  }
});
