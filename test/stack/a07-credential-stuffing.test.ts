import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_MAILBOXES, ORIGINS, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSignIn, postForm, readMailbox, resetA07Portal, traceCursor } from "./helpers.ts";

// credential-stuffing: the portal's sign-in against a leaked user:password list from another site.
// Vulnerable has no defence; Naive wants a one-time form token, which a client that loads the form
// first always has; Fixed screens every right password against a breach corpus: a breached one is
// answered like a wrong one, gets no session, and its owner is mailed once per 15 minutes.

const ID = "credential-stuffing";
const LESSON = "A07/credential-stuffing/leaked-list.md";
const EXPIRED = "Your sign-in form has expired. Open the sign-in page and try again.";
const NOTICE = "Your Nordvik password was found in a data breach";
const SOFIA = { user: "sofia.nyman", secret: "cloudberry-jam-3", email: "sofia.nyman@nordvik.example" }; // secret-scan:allow
const LARS = { user: "lars.holm", secret: "northern-lights-9", email: "lars.holm@nordvik.example" }; // secret-scan:allow
const TOKEN_FIELD = /<input type="hidden" name="form_token" value="([0-9a-f]{32})">/;

const login = (mode: string) => `${portalBase(ID, mode)}/login`;
const loginLines = (out: string) => out.split("\n").filter((l) => /\slogin: \S+\s+password:/.test(l));
const sessionCookie = (setCookies: string[]) => setCookies.find((c) => c.startsWith("nordvik_portal_session="));
/** How many breach notices a customer's inbox holds. */
const notices = async (who: { email: string }, until?: string) => (await readMailbox(who.email, A07_MAILBOXES[who.email]!, until)).split(`<h2>${NOTICE}</h2>`).length - 1;

/** Resets the customer portal as the presenter does (Postgres, the mail catcher, the portal): empty inboxes, no notices sent. */
async function resetPortal(): Promise<void> {
  const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
    method: "POST",
    headers: { origin: ORIGINS.presenter, "content-type": "application/json" },
    body: JSON.stringify({ scope: { kind: "service", name: "portal" } }),
    signal: AbortSignal.timeout(180_000),
  });
  assert.equal(res.status, 200, await res.text());
}

type Fences = Record<"head" | "hydraVulnerable" | "hydraNaive" | "cat" | "stuffNaive" | "hydraFixed" | "stuffFixed", string>;

/** The lesson's attacker fences, in order, each checked to aim at its own mode. */
async function fences(): Promise<Fences> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 6, f.join("\n"));
  const [head, hydraVulnerable, hydraNaive, cat, stuffNaive, stuffFixed] = f as [string, string, string, string, string, string];
  assert.equal(head, "head -n 5 /opt/wordlists/fjallgear-leak.txt");
  assert.equal(cat, "cat /opt/tools/stuff-portal.py");
  // Fixed's hydra run is no fence any more (the script covers the token and the screen); the test still runs it.
  const hydraFixed = hydraVulnerable.replace(`/v/${ID}/vulnerable/`, `/v/${ID}/fixed/`);
  for (const [fence, mode] of [[hydraVulnerable, "vulnerable"], [hydraNaive, "naive"], [hydraFixed, "fixed"]] as const) {
    assert.ok(fence.startsWith("hydra -I -t 4 -C /opt/wordlists/fjallgear-leak.txt portal -s 3000 http-post-form "), fence);
    assert.ok(fence.endsWith(`'/v/${ID}/${mode}/login:customer=^USER^&secret=^PASS^:S=Location'`), fence);
  }
  for (const [fence, mode] of [[stuffNaive, "naive"], [stuffFixed, "fixed"]] as const) {
    assert.equal(fence, `/opt/tools/stuff-portal.py ${ID}/${mode} /opt/wordlists/fjallgear-leak.txt`);
  }
  return { head, hydraVulnerable, hydraNaive, cat, stuffNaive, hydraFixed, stuffFixed };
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
  const { head, hydraVulnerable } = await fences();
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
  // The lesson's Victim sign-in, over HTTP: Sofia's leaked pair opens her invoices.
  const cookie = await portalSignIn(portalBase(ID, "vulnerable"), SOFIA.user, SOFIA.secret);
  assert.match((await getPage(`${portalBase(ID, "vulnerable")}/invoices`, cookie)).text, /<h1>Welcome back, sofia\.nyman<\/h1>/);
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
  const { cat, stuffNaive } = await fences();
  const shown = await inAttacker([cat]);
  assert.equal(shown.code, 0, shown.stderr);
  assert.ok(shown.stdout.trimEnd().split("\n").length <= 15 && shown.stdout.includes('name="form_token"'), "the script fits the screen and takes the token from the form");
  const trace = await traceCursor(ID, "portal", "naive");
  const r = await inAttacker([stuffNaive], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["sofia.nyman: 303 -> invoices", "lars.holm: 303 -> invoices", "2 hits"]);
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

test("fixed: a breached password is answered like a wrong one, gets no session, and the customer is mailed", { timeout: 300_000 }, async () => {
  await resetPortal();
  const trace = await traceCursor(ID, "portal", "fixed");
  const breached = await postForm(login("fixed"), { customer: SOFIA.user, secret: SOFIA.secret });
  const wrong = await postForm(login("fixed"), { customer: SOFIA.user, secret: "not-her-password" });
  // No oracle: the right but breached pair and a wrong one get byte-identical answers.
  assert.equal(breached.status, wrong.status);
  assert.equal(breached.text, wrong.text);
  assert.deepEqual(breached.setCookies, wrong.setCookies);
  assert.equal(breached.location, wrong.location);
  assert.equal(breached.status, 200);
  assert.match(breached.text, /Invalid username or password\./);
  assert.doesNotMatch(breached.text, /breach/);
  assert.equal(sessionCookie(breached.setCookies), undefined, "no session");
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "breached password for sofia.nyman: no session");
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === `mail to ${SOFIA.email}: ${NOTICE}`);
  await assert.rejects(trace.next((e) => e["mode"] === "fixed" && e["detail"] === "new session for sofia.nyman", 1500));
  assert.equal(await notices(SOFIA, NOTICE), 1);
});

test("fixed: hydra and the loop find nothing, and each breached customer gets one notice, not one per attempt", { timeout: 300_000 }, async () => {
  await resetPortal();
  const { hydraFixed, stuffFixed } = await fences();
  const trace = await traceCursor(ID, "portal", "fixed");
  const h = await inAttacker([hydraFixed], 120_000);
  assert.equal(h.code, 0, h.stdout + h.stderr);
  assert.deepEqual(loginLines(h.stdout), [], h.stdout);
  assert.match(h.stdout, /0 valid password/, h.stdout);
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === `mail to ${LARS.email}: ${NOTICE}`);
  const loop = await inAttacker([stuffFixed], 120_000);
  assert.equal(loop.code, 0, loop.stdout + loop.stderr);
  assert.equal(loop.stdout.trim(), "no match", "no 303");
  for (let i = 0; i < 3; i++) await postForm(login("fixed"), { customer: SOFIA.user, secret: SOFIA.secret });
  // Sofia was screened five times (hydra, the loop, three posts) and Lars twice: one mail each.
  await new Promise((r) => setTimeout(r, 1500));
  // The lesson ends in Sofia's mailbox in the Victim pane: its fences name her address and her mailbox password.
  assert.deepEqual(await demoFences(LESSON, "victim-mail"), [SOFIA.email]);
  assert.equal((await demoFences(LESSON, "victim")).at(-1), A07_MAILBOXES[SOFIA.email]);
  assert.equal(await notices(SOFIA, NOTICE), 1);
  assert.equal(await notices(LARS, NOTICE), 1);
});

test("fixed: a password not in the corpus still signs in", async () => {
  const cookie = await portalSignIn(portalBase(ID, "fixed"), "erik.lund", "lingonberry-2021"); // secret-scan:allow
  const invoices = await getPage(`${portalBase(ID, "fixed")}/invoices`, cookie);
  assert.match(invoices.text, /<h1>Welcome back, erik\.lund<\/h1>/);
  // His old Fjallgear password (in the leak and the corpus) is not his Nordvik password: just wrong.
  const old = await postForm(login("fixed"), { customer: "erik.lund", secret: "lingon-2019" });
  assert.match(old.text, /Invalid username or password\./);
});
