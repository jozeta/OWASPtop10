import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { A07_MAILBOXES, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, postForm, readMailbox, resetA07Portal, traceCursor } from "./helpers.ts";

// predictable-reset-token: "Forgot your password?" emails a link whose token Vulnerable makes as
// md5("<username>:<unix seconds>"), so the five seconds around the server's Date header find Erik's;
// Naive uses milliseconds, which Anna's two requests around Erik's narrow to a few dozen candidates;
// Fixed sends 32 random bytes and stores only their SHA-256, single use, for 15 minutes.

const ID = "predictable-reset-token";
const LESSON = "A07/password-reset/predictable-token.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const ANNA = { customer: "anna.berg", email: "anna.berg@nordvik.example" };
const ERIK = { customer: "erik.lund", secret: "lingonberry-2021" }; // secret-scan:allow
const TAKEN = "taken-over-7"; // secret-scan:allow
const SENT = "If that customer exists, we have emailed a link.";
const INVALID = "This link is not valid or has expired.";
const CHOOSE = "<h1>Choose a new password</h1>";
const CHANGED = "Your password has been changed.";

const at = (mode: Mode, path: string) => `${portalBase(ID, mode)}/${path}`;
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const scope = (mode: Mode) => `'${ID}/${mode}'`;
const lines = (s: string) => s.split("\n").filter((l) => l !== "");
/** The newest reset link for `mode` in Anna's inbox, waiting for it to arrive. */
async function annaToken(mode: Mode, before?: string): Promise<string> {
  const link = new RegExp(`/v/${ID}/${mode}/reset/choose\\?token=([0-9a-f]+)`);
  const deadline = Date.now() + 5000;
  for (;;) {
    const token = link.exec(await readMailbox(ANNA.email, A07_MAILBOXES[ANNA.email]!, link))?.[1];
    if (token && token !== before) return token;
    if (Date.now() > deadline) throw new Error(`no new ${mode} reset link in Anna's inbox`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

type Fences = { cat: string; recipe: string; guess: Record<Mode, string>; sandwich: Record<"naive" | "fixed", string> };

/** The lesson's seven attacker fences (the three tools, two of them catted; Fixed's five-second guess is no fence, the test builds it). */
async function fences(): Promise<Fences> {
  const f = await demoFences(LESSON);
  const guess = (mode: Mode) => `/opt/tools/reset-guess.py erik.lund ${mode} ${TAKEN}`;
  const sandwich = (mode: Mode) => `/opt/tools/reset-sandwich.py erik.lund ${mode} ${TAKEN}`;
  assert.deepEqual(f, ["cat /opt/tools/reset-recipe.py", "/opt/tools/reset-recipe.py anna.berg vulnerable", guess("vulnerable"), guess("naive"), "cat /opt/tools/reset-sandwich.py", sandwich("naive"), sandwich("fixed")]);
  // The Victim pane: Anna's mailbox (the reset the recipe script asked for), then Erik's sign-in with the password Anna chose.
  assert.deepEqual(await demoFences(LESSON, "victim"), [A07_MAILBOXES[ANNA.email], ERIK.customer, TAKEN]);
  assert.deepEqual(await demoFences(LESSON, "victim-mail"), [ANNA.email]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["login"]);
  return { cat: f[0]!, recipe: f[1]!, guess: { vulnerable: f[2]!, naive: f[3]!, fixed: guess("fixed") }, sandwich: { naive: f[5]!, fixed: f[6]! } };
}

/** A tool fence's output lines; a tool prints one line and exits non-zero on any error, so stderr must be empty. */
async function tool(fence: string, timeoutMs = 60_000): Promise<string[]> {
  const r = await inAttacker([fence], timeoutMs);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.stderr, "", r.stderr);
  return lines(r.stdout);
}

/** The hit line of reset-guess.py and reset-sandwich.py: the token's first 8 hex digits. */
const HIT = /^(?:seconds (\d+): )?token ([0-9a-f]{8})… {2}→ reset page$/;


/** Anna's customer id, from the database. */
const annaId = async (): Promise<number> => Number((await portalSql(`SELECT id FROM customers WHERE username = '${ANNA.customer}'`)).trim());

/** Erik's password: the seed's, or the attacker's. */
async function erikHas(secret: string): Promise<boolean> {
  const r = await postForm(at("vulnerable", "login"), { customer: ERIK.customer, secret });
  return r.status === 303;
}

beforeEach(resetA07Portal);
// Leave no reset links behind: portal-app.test.ts expects the A07 tables empty.
after(resetA07Portal);
afterEach(() => closeTraceCursors());

test("every mode: the reset form asks for a username and gives one answer, with no token, known or not", async () => {
  for (const mode of MODES) {
    const form = await getPage(at(mode, "reset"));
    assert.equal(form.status, 200, mode);
    assert.match(form.text, /<form method="post" action="reset" class="row-form" autocomplete="off">/, mode);
    assert.match(form.text, /<input name="customer" autocomplete="off"/, mode);
    const known = await postForm(at(mode, "reset"), { customer: ANNA.customer });
    const stranger = await postForm(at(mode, "reset"), { customer: "nils.ek" });
    assert.equal(known.status, 200, mode);
    assert.equal(stranger.status, 200, mode);
    assert.equal(known.text, stranger.text, `${mode}: the same page for a customer and a stranger`);
    assert.ok(known.text.includes(SENT), known.text);
    assert.doesNotMatch(known.text, /token=|name="token"|[0-9a-f]{32}/, `${mode}: the answer carries no token`);
    assert.equal(Number((await portalSql(`SELECT count(*) FROM reset_tokens WHERE scope = ${scope(mode)}`)).trim()), 1, `${mode}: one link, Anna's`);
  }
});

test("every mode: a made-up token gets the invalid-link page, with no form and no Referer", async () => {
  for (const mode of MODES) {
    for (const token of ["0".repeat(32), "f".repeat(64), "not-a-token", ""]) {
      const r = await getPage(at(mode, `reset/choose?token=${token}`));
      assert.equal(r.status, 200, `${mode} ${token}`);
      assert.ok(r.text.includes(INVALID), r.text);
      assert.doesNotMatch(r.text, /<form/, "no form");
      assert.doesNotMatch(r.text, new RegExp(`value="${token || "-"}"`), "the token is not echoed");
    }
    const post = await postForm(at(mode, "reset/choose"), { token: "0".repeat(32), secret: TAKEN });
    assert.ok(post.text.includes(INVALID), post.text);
  }
});

test("vulnerable: the recipe script fits the screen; Anna's token is md5 of her name and the second", async () => {
  const f = await fences();
  const shown = await inAttacker([f.cat]);
  assert.equal(shown.code, 0, shown.stderr);
  assert.ok(shown.stdout.trimEnd().split("\n").length <= 15, shown.stdout);
  assert.match(shown.stdout, /md5\("%s:%d" % \(customer, s\)\)/, "the guess is on screen");
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const out = await tool(f.recipe);
  assert.equal(out.length, 3, out.join("\n"));
  // The second of the portal's Date header, as the script read it, checked against the clock of this test.
  const date = Number(/^portal answered at second (\d+)$/.exec(out[0]!)?.[1]);
  assert.ok(Math.abs(date - Date.now() / 1000) <= 10, out[0]);
  const token = /^token in the mail: ([0-9a-f]{32})$/.exec(out[1]!)?.[1];
  assert.ok(token, out[1]);
  const seconds = /^token = md5\("anna\.berg:(\d+)"\) {2}✓$/.exec(out[2]!)?.[1];
  assert.ok(seconds, out[2]);
  assert.equal(md5(`anna.berg:${seconds}`), token);
  assert.ok(Math.abs(Number(seconds) - date) <= 2, "the token's second is within 2 s of the Date header");
  // Stored as it is, so the link's token is the row.
  assert.equal((await portalSql(`SELECT token FROM reset_tokens WHERE scope = ${scope("vulnerable")}`)).trim(), token);
  // The token came from Anna's own inbox, the one the Victim pane opens.
  assert.ok((await annaToken("vulnerable")) === token);
  // The trace shows no piece of the stored token: 8 of its hex digits would be an offline check for a guess.
  const sql = await trace.next((e) => e["kind"] === "sql" && String(e["detail"]).includes("INSERT INTO reset_tokens"));
  const issued = await trace.next((e) => String(e["detail"]).startsWith("reset link issued for anna.berg"));
  for (const e of [sql, issued]) assert.ok(!String(e["detail"]).includes(token.slice(0, 8)), String(e["detail"]));
});

test("vulnerable: Erik's token is one of five candidates, and the reset takes his account", async () => {
  const f = await fences();
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const out = await tool(f.guess.vulnerable);
  assert.equal(out.length, 2, out.join("\n"));
  const [, seconds, prefix] = HIT.exec(out[0]!) ?? [];
  assert.ok(seconds && prefix, out[0]);
  const token = md5(`erik.lund:${seconds}`);
  assert.ok(token.startsWith(prefix), "the hit is md5 of his name and that second");
  assert.equal(out[1], `new password ${TAKEN}: ${CHANGED}`);
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "password changed for erik.lund through a reset link");
  // The lesson's Victim sign-in, over HTTP: Erik's invoices with the password Anna chose; his own no longer works.
  const cookie = await portalSignIn(portalBase(ID, "vulnerable"), ERIK.customer, TAKEN);
  assert.match((await getPage(at("vulnerable", "invoices"), cookie)).text, /<h1>Welcome back, erik\.lund<\/h1>/);
  assert.equal(await erikHas(ERIK.secret), false, "his own password no longer works");
  // Used: the link is dead now.
  assert.ok((await getPage(at("vulnerable", `reset/choose?token=${token}`))).text.includes(INVALID));
});

test("naive: second-level candidates miss", async () => {
  const f = await fences();
  assert.deepEqual(await tool(f.guess.naive), ["no match"]);
  const stored = (await portalSql(`SELECT token FROM reset_tokens WHERE scope = ${scope("naive")}`)).trim();
  assert.match(stored, /^[0-9a-f]{32}$/, "Erik got a link all the same");
  assert.equal(await erikHas(ERIK.secret), true);
});

test("naive: the sandwich finds Erik's millisecond", { timeout: 180_000 }, async () => {
  const f = await fences();
  // A window over 300 ms (a slow machine) prints 0 candidates: start again from a reset (three links per customer at most).
  let out: string[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await resetA07Portal();
    out = await tool(f.sandwich.naive);
    if (out[0] !== "0 candidates") break;
  }
  const [, n, lo, hi] = /^(\d+) candidates \(milliseconds (\d+) to (\d+)\)$/.exec(out[0]!) ?? [];
  const count = Number(n);
  assert.ok(count > 0 && count <= 300, out.join("\n"));
  assert.equal(Number(hi) - Number(lo) + 1, count, "the window is the candidates");
  assert.equal(out.length, 3, out.join("\n"));
  const [, , prefix] = HIT.exec(out[1]!) ?? [];
  // Erik's latest token is the hit (its first 8 digits), md5 of a millisecond.
  const erik = (await portalSql(`SELECT r.token FROM reset_tokens r JOIN customers c ON c.id = r.customer_id WHERE r.scope = ${scope("naive")} AND c.username = 'erik.lund' ORDER BY r.id DESC LIMIT 1`)).trim();
  assert.ok(prefix && erik.startsWith(prefix), `${out[1]} vs ${erik}`);
  const window = Array.from({ length: count }, (_, i) => Number(lo) + i);
  assert.ok(window.some((m) => md5(`erik.lund:${m}`) === erik), "Erik's millisecond is in the window");
  assert.equal(out[2], `new password ${TAKEN}: ${CHANGED}`);
  assert.equal(await erikHas(TAKEN), true);
  // Anna's two links are hers, md5 of milliseconds: the window comes from her own mail.
  for (const t of (await readMailbox(ANNA.email, A07_MAILBOXES[ANNA.email]!)).match(/naive\/reset\/choose\?token=([0-9a-f]+)/g) ?? []) assert.match(t, /token=[0-9a-f]{32}$/);
});

test("fixed: tokens are 64 hex, stored hashed, single use and expire after 15 minutes", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  assert.equal((await postForm(at("fixed", "reset"), { customer: ANNA.customer })).status, 200);
  const token = await annaToken("fixed");
  assert.match(token, /^[0-9a-f]{64}$/);
  const stored = lines(await portalSql(`SELECT token FROM reset_tokens WHERE scope = ${scope("fixed")}`));
  assert.deepEqual(stored, [sha256(token)], "only the hash is stored");
  const issued = await trace.next((e) => e["mode"] === "fixed" && String(e["detail"]).startsWith("reset link issued for anna.berg"));
  assert.doesNotMatch(JSON.stringify(issued), new RegExp(token), "the trace never shows the token");
  assert.ok(!String(issued["detail"]).includes(stored[0]!.slice(0, 8)), "nor a piece of what is stored");

  const page = await getPage(at("fixed", `reset/choose?token=${token}`));
  assert.ok(page.text.includes(CHOOSE), page.text);
  assert.ok(page.text.includes(`<input type="hidden" name="token" value="${token}">`));
  const res = await fetch(at("fixed", `reset/choose?token=${token}`));
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  // No new password: the page again, and the link still works.
  const empty = await postForm(at("fixed", "reset/choose"), { token, secret: "" });
  assert.ok(empty.text.includes(CHOOSE), empty.text);
  const done = await postForm(at("fixed", "reset/choose"), { token, secret: "anna-new-pass-1" });
  assert.ok(done.text.includes(CHANGED), done.text);
  // Used once: the same answer as a made-up token.
  const unknown = await getPage(at("fixed", `reset/choose?token=${"a".repeat(64)}`));
  const used = await getPage(at("fixed", `reset/choose?token=${token}`));
  assert.equal(used.text, unknown.text);
  assert.ok((await postForm(at("fixed", "reset/choose"), { token, secret: TAKEN })).text.includes(INVALID));
  await portalSignIn(portalBase(ID, "fixed"), ANNA.customer, "anna-new-pass-1");

  // A link older than 15 minutes is dead.
  const fresh = randomBytes(32).toString("hex");
  await portalSql(`INSERT INTO reset_tokens (scope, customer_id, token, created_at) VALUES (${scope("fixed")}, ${await annaId()}, '${sha256(fresh)}', now() - interval '16 minutes')`);
  assert.equal((await getPage(at("fixed", `reset/choose?token=${fresh}`))).text, unknown.text);
  await portalSql(`UPDATE reset_tokens SET created_at = now() - interval '14 minutes' WHERE token = '${sha256(fresh)}'`);
  assert.ok((await getPage(at("fixed", `reset/choose?token=${fresh}`))).text.includes(CHOOSE), "within 15 minutes it works");
  // The plain token, as a lookup key, opens nothing: the table holds only hashes.
  assert.ok((await getPage(at("fixed", `reset/choose?token=${sha256(fresh)}`))).text.includes(INVALID));
});

test("every mode: a password change through one link kills the customer's other live links", async () => {
  const anna = await annaId();
  for (const mode of MODES) {
    const first = randomBytes(16).toString("hex");
    const second = randomBytes(16).toString("hex");
    // Vulnerable and Naive look a token up as it is, Fixed by its SHA-256.
    const kept = (token: string) => (mode === "fixed" ? sha256(token) : token);
    await portalSql(`INSERT INTO reset_tokens (scope, customer_id, token) VALUES (${scope(mode)}, ${anna}, '${kept(first)}'), (${scope(mode)}, ${anna}, '${kept(second)}')`);
    assert.ok((await getPage(at(mode, `reset/choose?token=${second}`))).text.includes(CHOOSE), `${mode}: the second link is live`);
    assert.ok((await postForm(at(mode, "reset/choose"), { token: first, secret: "anna-new-pass-1" })).text.includes(CHANGED), mode);
    assert.ok((await getPage(at(mode, `reset/choose?token=${second}`))).text.includes(INVALID), `${mode}: the second link died with the change`);
    assert.ok((await postForm(at(mode, "reset/choose"), { token: second, secret: TAKEN })).text.includes(INVALID), mode);
  }
});

test("fixed: both attacks leave Erik's password unchanged", { timeout: 120_000 }, async () => {
  const f = await fences();
  assert.deepEqual(await tool(f.guess.fixed), ["no match"], "the five seconds find nothing");
  assert.deepEqual(await tool(f.sandwich.fixed), ["0 candidates"], "no millisecond makes her tokens");
  // Her links are 64 hex characters now, with no clock in them.
  const links = (await readMailbox(ANNA.email, A07_MAILBOXES[ANNA.email]!)).match(/fixed\/reset\/choose\?token=[0-9a-f]+/g) ?? [];
  assert.ok(links.length >= 2, links.join("\n"));
  for (const t of links) assert.match(t, /token=[0-9a-f]{64}$/);
  assert.equal(await erikHas(TAKEN), false);
  assert.equal(await erikHas(ERIK.secret), true);
});

test("every mode: at most three live links per customer in 15 minutes, with the same answer (CR5)", async () => {
  const anna = await annaId();
  const rows = async (mode: Mode, where = "") => Number((await portalSql(`SELECT count(*) FROM reset_tokens WHERE scope = ${scope(mode)} AND customer_id = ${anna}${where}`)).trim());
  for (const mode of MODES) {
    const first = await postForm(at(mode, "reset"), { customer: ANNA.customer });
    for (let i = 2; i <= 5; i++) {
      const r = await postForm(at(mode, "reset"), { customer: ANNA.customer });
      assert.equal(r.status, 200, `${mode} ${i}`);
      assert.equal(r.text, first.text, `${mode} ${i}: the same answer past the cap`);
    }
    assert.equal(await rows(mode), 3, `${mode}: no link past the third`);
    // Expired links don't count.
    await portalSql(`UPDATE reset_tokens SET created_at = now() - interval '16 minutes' WHERE scope = ${scope(mode)}`);
    await postForm(at(mode, "reset"), { customer: ANNA.customer });
    assert.equal(await rows(mode, " AND created_at > now() - interval '15 minutes'"), 1, mode);
  }
  // Another customer has a cap of their own.
  assert.equal((await postForm(at("fixed", "reset"), { customer: "erik.lund" })).status, 200);
  assert.equal(Number((await portalSql(`SELECT count(*) FROM reset_tokens r JOIN customers c ON c.id = r.customer_id WHERE r.scope = ${scope("fixed")} AND c.username = 'erik.lund'`)).trim()), 1);
});
