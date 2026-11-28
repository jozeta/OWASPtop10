import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_MAILBOXES, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSignIn, postForm, readMailbox, resetA07Portal, traceCursor } from "./helpers.ts";

// credential-stuffing: the portal's sign-in against a leaked user:password list from another site.
// Vulnerable has no defence; Naive wants a one-time form token, which a client that loads the form
// first always has; Fixed screens every right password against a breach corpus and sends no session.

const ID = "credential-stuffing";
const LESSON = "A07/credential-stuffing/leaked-list.md";
const EXPIRED = "Your sign-in form has expired. Open the sign-in page and try again.";
const BREACHED = "This password appeared in a data breach on another site. Choose a new one with Forgot your password.";
const NOTICE = "Your Nordvik password was found in a data breach";
const SOFIA = { user: "sofia.nyman", secret: "cloudberry-jam-3", email: "sofia.nyman@nordvik.example" }; // secret-scan:allow
const LARS = { user: "lars.holm", secret: "northern-lights-9", email: "lars.holm@nordvik.example" }; // secret-scan:allow
const TOKEN_FIELD = /<input type="hidden" name="form_token" value="([0-9a-f]{32})">/;

const login = (mode: string) => `${portalBase(ID, mode)}/login`;
const loginLines = (out: string) => out.split("\n").filter((l) => /\slogin: \S+\s+password:/.test(l));
const sessionCookie = (setCookies: string[]) => setCookies.find((c) => c.startsWith("nordvik_portal_session="));

type Fences = Record<"head" | "hydraVulnerable" | "sofiaVulnerable" | "hydraNaive" | "loopNaive" | "hydraFixed" | "loopFixed", string>;

/** The lesson's attacker fences, in order, each checked to aim at its own mode. */
async function fences(): Promise<Fences> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 7, f.join("\n"));
  const [head, hydraVulnerable, sofiaVulnerable, hydraNaive, loopNaive, hydraFixed, loopFixed] = f as [string, string, string, string, string, string, string];
  assert.equal(head, "head -n 5 /opt/wordlists/fjallgear-leak.txt");
  for (const [fence, mode] of [[hydraVulnerable, "vulnerable"], [hydraNaive, "naive"], [hydraFixed, "fixed"]] as const) {
    assert.ok(fence.startsWith("hydra -I -t 4 -C /opt/wordlists/fjallgear-leak.txt portal -s 3000 http-post-form "), fence);
    assert.ok(fence.endsWith(`'/v/${ID}/${mode}/login:customer=^USER^&secret=^PASS^:S=Location'`), fence);
  }
  for (const [fence, mode] of [[loopNaive, "naive"], [loopFixed, "fixed"]] as const) {
    assert.ok(fence.startsWith("while IFS=: read -r u p; do "), fence);
    assert.ok(fence.includes(`~/${mode}.jar`) && fence.includes(`/v/${ID}/${mode}/login`), fence);
    assert.ok(!fence.includes(mode === "naive" ? "/fixed/" : "/naive/"), fence);
  }
  assert.ok(sofiaVulnerable.includes(`/v/${ID}/vulnerable/`) && sofiaVulnerable.includes("~/vulnerable.jar"), sofiaVulnerable);
  return { head, hydraVulnerable, sofiaVulnerable, hydraNaive, loopNaive, hydraFixed, loopFixed };
}

/** The naive mode's sign-in form, loaded, and the token it carries. */
async function formToken(): Promise<string> {
  const page = await getPage(login("naive"));
  assert.equal(page.status, 200);
  const m = TOKEN_FIELD.exec(page.text);
  assert.ok(m, "the naive sign-in form carries a form token");
  return m[1]!;
}

beforeEach(resetA07Portal);
afterEach(() => closeTraceCursors());

test("every mode: the sign-in page, and only Naive's form has a token", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const page = await getPage(login(mode));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Sign in to the customer portal<\/h1>/, mode);
    assert.equal(TOKEN_FIELD.test(page.text), mode === "naive", mode);
  }
  assert.notEqual(await formToken(), await formToken(), "a new token for every form");
});

test("vulnerable: hydra finds the two reused passwords", async () => {
  const { head, hydraVulnerable, sofiaVulnerable } = await fences();
  const first = await inAttacker([head]);
  assert.equal(first.stdout.split("\n").filter(Boolean).length, 5, first.stdout);
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const r = await inAttacker([hydraVulnerable], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const found = loginLines(r.stdout);
  assert.equal(found.length, 2, r.stdout);
  assert.match(r.stdout, /login: sofia\.nyman\s+password: cloudberry-jam-3/);
  assert.match(r.stdout, /login: lars\.holm\s+password: northern-lights-9/);
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "new session for sofia.nyman");
  const sofia = await inAttacker([sofiaVulnerable]);
  assert.equal(sofia.code, 0, sofia.stdout + sofia.stderr);
  assert.equal(sofia.stdout.trim(), "Welcome back, sofia.nyman");
});

test("naive: a post without a fresh form token is refused, and the refusal carries no token", async () => {
  for (const extra of [{}, { form_token: "0".repeat(32) }, { form_token: "" }] as Record<string, string>[]) {
    const r = await postForm(login("naive"), { customer: SOFIA.user, secret: SOFIA.secret, ...extra });
    assert.equal(r.status, 200, JSON.stringify(extra));
    assert.ok(r.text.includes(EXPIRED), r.text);
    assert.doesNotMatch(r.text, /form_token/, "the refusal has no token to reuse");
    assert.doesNotMatch(r.text, /<form method="post"[^>]*\/login"/, "the refusal has no sign-in form");
    assert.equal(sessionCookie(r.setCookies), undefined, "no session");
  }
  // A token works once.
  const token = await formToken();
  const once = await postForm(login("naive"), { customer: SOFIA.user, secret: SOFIA.secret, form_token: token });
  assert.equal(once.status, 303, once.text);
  const twice = await postForm(login("naive"), { customer: SOFIA.user, secret: SOFIA.secret, form_token: token });
  assert.equal(twice.status, 200);
  assert.ok(twice.text.includes(EXPIRED));
  // hydra posts the form without loading it first: every guess is refused.
  const { hydraNaive } = await fences();
  const r = await inAttacker([hydraNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(loginLines(r.stdout), [], r.stdout);
  assert.match(r.stdout, /0 valid password/, r.stdout);
});

test("naive: loading the form before each post passes", async () => {
  const { loopNaive } = await fences();
  const trace = await traceCursor(ID, "portal", "naive");
  const r = await inAttacker([loopNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["303 sofia.nyman", "303 lars.holm"]);
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "new session for lars.holm");
  // The same from the host: load the form, post its token with the leaked pair, and Sofia's invoices open.
  const token = await formToken();
  const signIn = await postForm(login("naive"), { customer: SOFIA.user, secret: SOFIA.secret, form_token: token });
  assert.equal(signIn.status, 303);
  assert.equal(signIn.location, "invoices");
  const cookie = sessionCookie(signIn.setCookies)!.split(";")[0]!;
  const invoices = await getPage(`${portalBase(ID, "naive")}/invoices`, cookie);
  assert.match(invoices.text, /<h1>Welcome back, sofia\.nyman<\/h1>/);
});

test("fixed: a breached password gets a notice and no session, and the customer is mailed", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const r = await postForm(login("fixed"), { customer: SOFIA.user, secret: SOFIA.secret });
  assert.equal(r.status, 200);
  assert.ok(r.text.includes(BREACHED), r.text);
  assert.doesNotMatch(r.text, /<form method="post"[^>]*\/login"/, "the refusal has no sign-in form");
  assert.equal(sessionCookie(r.setCookies), undefined, "no session");
  assert.match(await readMailbox(SOFIA.email, A07_MAILBOXES[SOFIA.email]!, NOTICE), new RegExp(NOTICE));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === `mail to ${SOFIA.email}: ${NOTICE}`);
  await assert.rejects(trace.next((e) => e["mode"] === "fixed" && e["detail"] === "new session for sofia.nyman", 1500));
  // A wrong password is still just wrong: no notice, nothing mailed.
  const wrong = await postForm(login("fixed"), { customer: LARS.user, secret: "not-his-password" });
  assert.match(wrong.text, /Invalid username or password\./);
  // hydra and the loop find nothing, and Lars is mailed too.
  const { hydraFixed, loopFixed } = await fences();
  const h = await inAttacker([hydraFixed], 120_000);
  assert.equal(h.code, 0, h.stdout + h.stderr);
  assert.deepEqual(loginLines(h.stdout), [], h.stdout);
  assert.match(h.stdout, /0 valid password/, h.stdout);
  const loop = await inAttacker([loopFixed], 120_000);
  assert.equal(loop.stdout.trim(), "", "no 303");
  assert.equal(loop.code, 1, "grep found no 303 line");
  assert.match(await readMailbox(LARS.email, A07_MAILBOXES[LARS.email]!, NOTICE), new RegExp(NOTICE));
});

test("fixed: a password not in the corpus still signs in", async () => {
  const cookie = await portalSignIn(portalBase(ID, "fixed"), "erik.lund", "lingonberry-2021"); // secret-scan:allow
  const invoices = await getPage(`${portalBase(ID, "fixed")}/invoices`, cookie);
  assert.match(invoices.text, /<h1>Welcome back, erik\.lund<\/h1>/);
  // His old Fjallgear password (in the leak and the corpus) is not his Nordvik password: just wrong.
  const old = await postForm(login("fixed"), { customer: "erik.lund", secret: "lingon-2019" });
  assert.match(old.text, /Invalid username or password\./);
  assert.ok(!old.text.includes(BREACHED));
});
