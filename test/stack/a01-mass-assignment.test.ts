// A01 mass-assignment: Account → Profile saves name, email and city with `PATCH api/profile`. The
// handler gives the JSON body to a generic helper that writes every key that looks like a column
// name, and `role` is a column. The naive fix refuses a `role` key, but the helper writes the keys
// unquoted and Postgres folds unquoted identifiers to lower case: `ROLE` is `role`. The fixed portal
// reads exactly full_name, email and city and refuses anything else. A session keeps the role it was
// signed in with, so the new role takes effect at the next sign-in.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { attackerLines, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, postForm, readTrace, resetA01Portal } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "mass-assignment";
const MODES = ["vulnerable", "naive", "fixed"] as const;
const LESSON = "A01/mass-assignment/role-in-profile.md";
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");

beforeEach(resetA01Portal);

/** A value unique to this run, carried in the query string so the trace notes can be told apart (the history is never cleared). */
const marker = () => `m${100_000 + randomInt(1_000_000)}`;
const annas = async (column: "role" | "city" | "full_name" | "email") => (await portalSql(`SELECT ${column} FROM customers WHERE username = 'anna.berg'`)).trim();

const PROFILE = { full_name: "Anna Berg", email: "anna.berg@nordvik.example", city: "Lund" };
const ROLE = { city: "Lund", role: "admin" };
const UPPER = { city: "Lund", ROLE: "admin" };

/** PATCHes the profile API with a JSON body (a string is sent as it is), as profile.js and the lesson's curl do. */
async function patch(mode: string, body: unknown, cookie?: string, query = ""): Promise<PageResult & { type: string }> {
  const res = await fetch(`${base(mode)}/api/profile${query}`, {
    method: "PATCH",
    redirect: "manual",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, text: await res.text(), location: res.headers.get("location") ?? "", setCookies: res.headers.getSetCookie(), type: res.headers.get("content-type") ?? "" };
}

const json = (r: PageResult): unknown => JSON.parse(r.text);

/** Signs Anna in again and returns where the sign-in sent her (`admin` or `invoices`) and the new session. */
async function signInAgain(mode: string): Promise<{ landing: string; cookie: string }> {
  const r = await postForm(`${base(mode)}/login`, { customer: "anna.berg", secret: "midsommar-pole-7" });
  assert.equal(r.status, 303, `${mode}: ${r.text.slice(0, 200)}`);
  return { landing: r.location, cookie: r.setCookies[0]!.split(";")[0]! };
}

/** The back office as the app shows it to an admin: the greeting, and Anna in the customer list with the admin badge. */
async function assertBackOffice(mode: string, cookie: string): Promise<void> {
  const office = await getPage(`${base(mode)}/admin`, cookie);
  assert.equal(office.status, 200, `${mode}: ${office.location}`);
  assert.match(office.text, /<span class="greeting">Welcome back, anna\.berg<\/span><span class="role">admin<\/span>/, mode);
  assert.match(office.text, /<span class="person">anna\.berg <span class="role">admin<\/span><\/span>/, mode);
}

const noteFor = (mode: string, m: string) => readTrace(ID, (e) => e["mode"] === mode && e["kind"] === "note" && String(e["detail"]).includes(m));

test("vulnerable: role in the body makes Anna an admin", async () => {
  const cookie = await anna("vulnerable");
  const m = marker();
  const r = await patch("vulnerable", ROLE, cookie, `?run=${m}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(json(r), { ok: true });
  assert.equal(await annas("role"), "admin");
  assert.equal(await annas("city"), "Lund");
  const note = await noteFor("vulnerable", m);
  assert.equal(note["detail"], `profile: PATCH /api/profile?run=${m}: anna.berg sent city, role → saved`);
  await readTrace(ID, (e) => e["mode"] === "vulnerable" && e["kind"] === "sql" && String(e["detail"]).startsWith("UPDATE customers SET city = $1, role = $2 WHERE id = $3\n-- params: [\"Lund\",\"admin\",3]"));

  // Her session still holds the role it was signed in with: the back office sends her to her invoices.
  const old = await getPage(`${base("vulnerable")}/admin`, cookie);
  assert.equal(old.status, 303);
  assert.match(old.location, /\/invoices$/);
  // A new sign-in reads the role from the database: she lands in the back office.
  const again = await signInAgain("vulnerable");
  assert.equal(again.landing, "admin");
  await assertBackOffice("vulnerable", again.cookie);
});

test("naive: role is refused, ROLE is folded to role by Postgres", async () => {
  const cookie = await anna("naive");
  const m = marker();
  const refused = await patch("naive", ROLE, cookie, `?run=${m}`);
  assert.equal(refused.status, 400, refused.text);
  assert.deepEqual(json(refused), { error: "You can't change your role." });
  assert.equal(await annas("role"), "customer");
  assert.equal(await annas("city"), "Malmo", "nothing of the refused body is saved");
  assert.equal((await noteFor("naive", m))["detail"], `profile: PATCH /api/profile?run=${m}: anna.berg sent city, role → refused: You can't change your role.`);

  const m2 = marker();
  const folded = await patch("naive", UPPER, cookie, `?run=${m2}`);
  assert.equal(folded.status, 200, folded.text);
  assert.deepEqual(json(folded), { ok: true });
  assert.equal(await annas("role"), "admin", "SET ROLE = … wrote the role column");
  assert.equal((await noteFor("naive", m2))["detail"], `profile: PATCH /api/profile?run=${m2}: anna.berg sent city, ROLE → saved`);
  await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "sql" && String(e["detail"]).startsWith("UPDATE customers SET city = $1, ROLE = $2 WHERE id = $3"));
  const again = await signInAgain("naive");
  assert.equal(again.landing, "admin");
  await assertBackOffice("naive", again.cookie);
});

test("fixed: unknown fields are refused and the role is unchanged", async () => {
  const cookie = await anna("fixed");
  for (const [body, key] of [[ROLE, "role"], [UPPER, "ROLE"], [{ ...PROFILE, role: "admin" }, "role"], [{ ...PROFILE, password_hash: "x" }, "password_hash"]] as const) {
    const m = marker();
    const r = await patch("fixed", body, cookie, `?run=${m}`);
    assert.equal(r.status, 400, `${key}: ${r.text}`);
    assert.deepEqual(json(r), { error: `Unexpected field: ${key}.` }, key);
    assert.match(String((await noteFor("fixed", m))["detail"]), /→ refused: Unexpected field/, key);
  }
  assert.equal(await annas("role"), "customer");
  assert.equal(await annas("city"), "Malmo");
  // Each field is checked: missing, empty, too long or not text.
  for (const [body, error] of [
    [{ email: PROFILE.email, city: "Lund" }, "Enter your name (at most 96 characters)."],
    [{ ...PROFILE, full_name: "x".repeat(97) }, "Enter your name (at most 96 characters)."],
    [{ ...PROFILE, email: "anna.berg" }, "Enter an email address (at most 128 characters)."],
    [{ ...PROFILE, email: `${"a".repeat(120)}@nordvik.example` }, "Enter an email address (at most 128 characters)."],
    [{ ...PROFILE, city: "" }, "Enter your city (at most 64 characters)."],
    [{ ...PROFILE, city: 7 }, "Enter your city (at most 64 characters)."],
  ] as const) {
    const r = await patch("fixed", body, cookie);
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${r.text}`);
    assert.deepEqual(json(r), { error }, JSON.stringify(body));
  }
  assert.equal(await annas("city"), "Malmo");
  const again = await signInAgain("fixed");
  assert.equal(again.landing, "invoices");
  const office = await getPage(`${base("fixed")}/admin`, again.cookie);
  assert.equal(office.status, 303);
  assert.match(office.location, /\/invoices$/);
});

test("every mode saves a legitimate profile", async () => {
  for (const mode of MODES) {
    await resetA01Portal();
    const cookie = await anna(mode);
    const page = await getPage(`${base(mode)}/account/profile`, cookie);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Profile<\/h1>/, mode);
    assert.match(page.text, /<form [^>]*data-profile[^>]*autocomplete="off"|<form [^>]*autocomplete="off"[^>]*data-profile/, mode);
    assert.match(page.text, /<input name="full_name" value="Anna Berg" [^>]*autocomplete="off"[^>]*data-1p-ignore/, mode);
    assert.match(page.text, /<input name="address" value="anna\.berg@nordvik\.example" /, mode);
    assert.match(page.text, /<input name="city" value="Malmo" /, mode);
    assert.doesNotMatch(page.text, /type="password"/, mode);
    assert.match(page.text, /<script src="\.\.\/profile\.js" defer><\/script>/, mode);
    assert.doesNotMatch(page.text, /<script(?![^>]*\bsrc=)[^>]*>/, `${mode}: no inline script`);
    assert.match(page.text, new RegExp(`<a href="/v/${ID}/${mode}/account/profile">Account</a>`), mode);

    const r = await patch(mode, PROFILE, cookie);
    assert.equal(r.status, 200, `${mode}: ${r.text}`);
    assert.deepEqual(json(r), { ok: true }, mode);
    assert.equal(await annas("city"), "Lund", mode);
    assert.equal(await annas("role"), "customer", mode);
    const shown = await getPage(`${base(mode)}/account/profile`, cookie);
    assert.match(shown.text, /<input name="city" value="Lund" /, mode);
    const again = await signInAgain(mode);
    assert.equal(again.landing, "invoices", mode);
  }
});

test("profile.js is the same in every mode and sends full_name, email and city", async () => {
  const scripts = new Set<string>();
  for (const mode of MODES) {
    const r = await getPage(`${base(mode)}/profile.js`);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, /method: "PATCH"/, mode);
    assert.match(r.text, /JSON\.stringify\(\{ full_name: [^,]+, email: [^,]+, city: [^}]+\}\)/, mode);
    assert.doesNotMatch(r.text, /innerHTML/, mode);
    scripts.add(r.text);
  }
  assert.equal(scripts.size, 1);
});

test("a bad key is a 400, not a SQL error page", async () => {
  for (const mode of MODES) {
    const cookie = await anna(mode);
    for (const body of [{ "x; DROP": 1 }, { "city = 'x', role": "admin" }, '{"city":', "[]", "{}", { username: "admin" }]) {
      const r = await patch(mode, body, cookie);
      assert.equal(r.status, 400, `${mode} ${JSON.stringify(body)}: ${r.text}`);
      assert.match(r.type, /^application\/json/, `${mode} ${JSON.stringify(body)}`);
      const error = (json(r) as { error: string }).error;
      assert.ok(typeof error === "string" && error.length > 0, `${mode} ${JSON.stringify(body)}`);
      assert.doesNotMatch(r.text, /syntax|column|relation|permission|at Object|node_modules/i, `${mode} ${JSON.stringify(body)}`);
    }
    // No session: 401, and nothing is written.
    const none = await patch(mode, ROLE);
    assert.equal(none.status, 401, mode);
    assert.deepEqual(json(none), { error: "Sign in first." }, mode);
  }
  assert.equal(await annas("role"), "customer");
  assert.equal(await annas("city"), "Malmo");
  assert.equal((await portalSql("SELECT count(*) FROM customers WHERE role = 'admin'")).trim(), "1");
});

test("the lesson's fences make Anna an admin on vulnerable and naive, not on fixed", async () => {
  const fences = await demoFences(LESSON);
  assert.equal(fences.length, 8, String(fences.length));
  for (const f of fences) assert.ok(!f.includes("\n"), "one line");
  // Anna's sign-ins and the landing are in the Victim pane: once before the update, then after it in every part.
  assert.deepEqual(await demoFences(LESSON, "victim"), Array(4).fill(["anna.berg", "midsommar-pole-7"]).flat());
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["login"]);
  const of = (mode: string) => fences.filter((f) => f.includes(`mass-assignment/${mode}`));
  for (const mode of MODES) assert.equal(of(mode)[0], `/opt/tools/portal-login.py mass-assignment/${mode} anna.berg midsommar-pole-7`, mode);
  assert.equal(of("vulnerable")[1], `curl -s -b ~/vulnerable.jar -w '\\n' -X PATCH http://portal:3000/v/mass-assignment/vulnerable/api/profile -H 'content-type: application/json' -d '{"city":"Lund","role":"admin"}'`);
  const vulnerable = await inAttacker(of("vulnerable"));
  assert.equal(vulnerable.code, 0, vulnerable.stderr);
  assert.deepEqual(attackerLines(vulnerable.stdout), ["anna.berg: 303 -> /v/mass-assignment/vulnerable/invoices  (~/vulnerable.jar: nordvik_portal_session)", '{"ok":true}']);
  // The Victim pane's sign-in after the update lands in the back office.
  const again = await signInAgain("vulnerable");
  assert.equal(again.landing, "admin");
  await assertBackOffice("vulnerable", again.cookie);
  // The lesson resets the portal before the naive part: Anna is an admin in every mode now (one database).
  assert.equal(await annas("role"), "admin");
  await resetA01Portal();
  const naive = await inAttacker(of("naive"));
  assert.equal(naive.code, 0, naive.stderr);
  assert.deepEqual(attackerLines(naive.stdout), ["anna.berg: 303 -> /v/mass-assignment/naive/invoices  (~/naive.jar: nordvik_portal_session)", `{"error":"You can't change your role."}`, '{"ok":true}']);
  assert.match(of("naive")[2]!, /"ROLE":"admin"/);
  const naiveAgain = await signInAgain("naive");
  assert.equal(naiveAgain.landing, "admin");
  await assertBackOffice("naive", naiveAgain.cookie);
  // And again before the fixed part.
  await resetA01Portal();
  const fixed = await inAttacker(of("fixed"));
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.deepEqual(attackerLines(fixed.stdout), ["anna.berg: 303 -> /v/mass-assignment/fixed/invoices  (~/fixed.jar: nordvik_portal_session)", '{"error":"Unexpected field: role."}', '{"error":"Unexpected field: ROLE."}']);
  assert.equal((await signInAgain("fixed")).landing, "invoices", "the Victim pane's sign-in lands on My invoices");
  assert.equal(await annas("role"), "customer");
});
