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

interface ModeFences {
  mail: string;
  seconds: string;
  sandwich?: string;
  tokens?: string;
  candidates?: string;
  loop?: string;
  choose: string;
  signIn: string;
}
type Fences = { vulnerable: ModeFences & { own: string; read: string; pattern: string } } & Record<"naive" | "fixed", Required<ModeFences>>;

/** The lesson's 23 attacker fences, each checked to aim at its own mode and its own files. */
async function fences(): Promise<Fences> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 23, f.join("\n"));
  const [mail, own, read, pattern, seconds, choose, signIn] = f.slice(0, 7) as [string, string, string, string, string, string, string];
  const later = (mode: "naive" | "fixed", g: string[]) => {
    const [m, s, sandwich, tokens, candidates, loop, c, si] = g as [string, string, string, string, string, string, string, string];
    return { mail: m, seconds: s, sandwich, tokens, candidates, loop, choose: c, signIn: si };
  };
  const out: Fences = { vulnerable: { mail, own, read, pattern, seconds, choose, signIn }, naive: later("naive", f.slice(7, 15)), fixed: later("fixed", f.slice(15, 23)) };
  for (const mode of MODES) {
    for (const fence of Object.values(out[mode])) {
      if (fence.includes("python3 -c 'import hashlib") && mode === "vulnerable") continue; // the pattern check names no URL
      if (fence.startsWith("curl -s -c ~/mail-")) assert.ok(fence.includes(`~/mail-${mode}.jar`), `${mode}: ${fence}`);
      else assert.ok(fence.includes(`/${mode}/`) || fence.includes(`-${mode}.`), `${mode}: ${fence}`);
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`-${other}.`), `${mode}: ${fence}`);
    }
    assert.ok(out[mode].seconds.startsWith("tok=; "), "the guess starts with no token left from an earlier mode");
  }
  for (const mode of ["naive", "fixed"] as const) assert.ok(out[mode].loop.startsWith("tok=; "), out[mode].loop);
  return out;
}

/** Fence output (stdout), the lines in one shell so the variables carry over. */
async function shell(run: string[], timeoutMs = 60_000): Promise<string[]> {
  const r = await inAttacker(run, timeoutMs);
  assert.equal(r.stderr, "", r.stderr);
  return r.stdout.split("\n").slice(0, -1);
}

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

test("vulnerable: Anna's token is md5 of her name and the second", async () => {
  const f = (await fences()).vulnerable;
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const out = await shell([f.mail, f.own, "sleep 1", f.read, f.pattern]);
  assert.equal(out.length, 3, out.join("\n"));
  const [date, token, found] = out as [string, string, string];
  assert.match(date, /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/);
  assert.match(token, /^[0-9a-f]{32}$/);
  const seconds = /^\['anna\.berg:(\d+)'\]$/.exec(found)?.[1];
  assert.ok(seconds, found);
  assert.equal(md5(`anna.berg:${seconds}`), token);
  assert.ok(Math.abs(Number(seconds) - Date.parse(date) / 1000) <= 2);
  // Stored as it is, so the link's token is the row.
  assert.equal((await portalSql(`SELECT token FROM reset_tokens WHERE scope = ${scope("vulnerable")}`)).trim(), token);
  // The trace shows no piece of the stored token: 8 of its hex digits would be an offline check for a guess.
  const sql = await trace.next((e) => e["kind"] === "sql" && String(e["detail"]).includes("INSERT INTO reset_tokens"));
  const issued = await trace.next((e) => String(e["detail"]).startsWith("reset link issued for anna.berg"));
  for (const e of [sql, issued]) assert.ok(!String(e["detail"]).includes(token.slice(0, 8)), String(e["detail"]));
});

test("vulnerable: Erik's token is one of five candidates, and the reset takes his account", async () => {
  const f = (await fences()).vulnerable;
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const out = await shell([f.seconds, f.choose, f.signIn]);
  assert.equal(out.length, 3, out.join("\n"));
  const [token, changed, welcome] = out as [string, string, string];
  assert.match(token, /^[0-9a-f]{32}$/);
  assert.equal(changed, CHANGED);
  assert.equal(welcome, "Welcome back, erik.lund");
  assert.equal(await erikHas(ERIK.secret), false, "his own password no longer works");
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "password changed for erik.lund through a reset link");
  // Used: the link is dead now.
  assert.ok((await getPage(at("vulnerable", `reset/choose?token=${token}`))).text.includes(INVALID));
});

test("naive: second-level candidates miss", async () => {
  const f = (await fences()).naive;
  const out = await shell([f.seconds]);
  assert.deepEqual(out, [""], "no token found");
  const stored = (await portalSql(`SELECT token FROM reset_tokens WHERE scope = ${scope("naive")}`)).trim();
  assert.match(stored, /^[0-9a-f]{32}$/, "Erik got a link all the same");
  assert.equal(await erikHas(ERIK.secret), true);
});

test("naive: the sandwich finds Erik's millisecond", { timeout: 120_000 }, async () => {
  const f = (await fences()).naive;
  await shell([f.mail]);
  let count = 0;
  for (let attempt = 0; attempt < 2 && (count === 0 || count > 300); attempt++) {
    const out = await shell([f.sandwich, "sleep 1", f.tokens, f.candidates]);
    assert.equal(out.length, 6, out.join("\n"));
    for (const t of out.slice(3, 5)) assert.match(t, /^[0-9a-f]{32}$/);
    assert.notEqual(out[3], out[4], "two different links");
    count = Number(out[5]);
  }
  assert.ok(count > 0 && count <= 300, `the window was ${count} ms`);
  const candidates = lines((await inAttacker(["cat ~/ms-naive.txt"])).stdout).map(Number);
  assert.equal(candidates.length, count);
  // Erik's latest token is md5 of one of the candidates.
  const erik = (await portalSql(`SELECT r.token FROM reset_tokens r JOIN customers c ON c.id = r.customer_id WHERE r.scope = ${scope("naive")} AND c.username = 'erik.lund' ORDER BY r.id DESC LIMIT 1`)).trim();
  assert.ok(candidates.some((m) => md5(`erik.lund:${m}`) === erik), "Erik's millisecond is in the window");
  const out = await shell([f.loop, f.choose, f.signIn]);
  assert.deepEqual(out, [erik, CHANGED, "Welcome back, erik.lund"]);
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
  const f = (await fences()).fixed;
  const out = await shell([f.mail, f.seconds, f.sandwich, "sleep 1", f.tokens, f.candidates, f.loop, f.choose, `${f.signIn}; true`]);
  assert.equal(out.length, 8, out.join("\n"));
  assert.equal(out[0], "", "the five seconds find nothing");
  for (const t of out.slice(4, 6)) assert.match(t!, /^[0-9a-f]{64}$/);
  assert.equal(out[6], "0", "no millisecond makes her tokens");
  assert.equal(out[7], "", "the loop finds nothing");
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
