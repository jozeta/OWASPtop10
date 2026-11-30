// The customer portal as an app: sign-in, invoices, back office, password reset, trace and address
// reporting. It runs on the plain portal at /app, which belongs to no lesson (the portal has no
// lesson variants until sqli-time-blind and sqli-stacked-rce come back).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { A01_PORTAL_SEED, A07_MAILBOXES, ORIGINS, cookiePair, getPage, portalSql, postForm, median, readMailbox, readTrace, resetA01Portal, resetA07Portal } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const base = `${ORIGINS.portal}/app`;

after(async () => {
  await portalSql("DELETE FROM password_resets");
});

/** A successful sign-in: a 303 to `where` with a per-mode, HttpOnly portal session cookie. */
function assertSignedIn(r: PageResult, where: "admin" | "invoices"): string {
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, where);
  const raw = r.setCookies.find((c) => c.startsWith("nordvik_portal_session="));
  assert.ok(raw, `a portal session cookie: ${JSON.stringify(r.setCookies)}`);
  assert.match(raw, /;\s*Path=\/app\/(;|$)/i);
  assert.match(raw, /;\s*HttpOnly/i);
  assert.match(raw, /;\s*SameSite=Lax/i);
  assert.match(cookiePair(r), /^nordvik_portal_session=[0-9a-f]{64}$/);
  return cookiePair(r);
}

const signIn = (customer: string, secret: string) => postForm(`${base}/login`, { customer, secret });

test("a customer signs in and sees their invoices", async () => {
  const cookie = assertSignedIn(await signIn("erik.lund", "lingonberry-2021"), "invoices");
  const page = await getPage(`${base}/invoices`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /Welcome back, erik\.lund/);
  assert.match(page.text, /NV-2021-0187/);
  // Only their own invoices.
  assert.doesNotMatch(page.text, /NV-2021-0102/);
});

test("the admin signs in to the back office with the customers list", async () => {
  const cookie = assertSignedIn(await signIn("admin", "nordvik-admin-demo-only"), "admin"); // secret-scan:allow
  const page = await getPage(`${base}/admin`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /Welcome back, admin/);
  assert.match(page.text, /anna\.berg@nordvik\.example/);
  assert.match(page.text, /Open invoices/);
});

test("a wrong password is refused", async () => {
  const r = await signIn("erik.lund", "not-the-password");
  assert.equal(r.status, 200);
  assert.match(r.text, /Invalid username or password\./);
  assert.equal(r.setCookies.length, 0);
});

test("a customer on the back office goes to their invoices, and a visitor to sign in", async () => {
  const cookie = assertSignedIn(await signIn("anna.berg", "midsommar-pole-7"), "invoices");
  const office = await getPage(`${base}/admin`, cookie);
  assert.equal(office.status, 303);
  assert.equal(office.location, `/app/invoices`);
  const visitor = await getPage(`${base}/invoices`);
  assert.equal(visitor.status, 303);
  assert.equal(visitor.location, `/app/login`);
});

test("signing out ends the session", async () => {
  const cookie = assertSignedIn(await signIn("sofia.nyman", "cloudberry-jam-3"), "invoices");
  const out = await postForm(`${base}/logout`, {}, cookie);
  assert.equal(out.status, 303);
  assert.equal((await getPage(`${base}/invoices`, cookie)).status, 303);
});

test("a reset code dies after five wrong attempts, even for the right code", async () => {
  await portalSql("DELETE FROM password_resets");
  await portalSql("INSERT INTO password_resets (scope, customer_id, code) SELECT 'plain/fixed', id, '424242' FROM customers WHERE username = 'lars.holm'");
  const attempt = (code: string) => postForm(`${base}/reset`, { address: "lars.holm@nordvik.example", code, secret: "new-secret-for-test" });
  for (let i = 1; i <= 5; i++) {
    const r = await attempt("000000");
    assert.equal(r.status, 200, `attempt ${i}`);
    assert.match(r.text, /That code is wrong or has expired\./, `attempt ${i}`);
  }
  const sixth = await attempt("424242");
  assert.equal(sixth.status, 200);
  assert.match(sixth.text, /That code is wrong or has expired\. Ask for a new one\./);
  // The password is unchanged.
  assertSignedIn(await signIn("lars.holm", "northern-lights-9"), "invoices");
});

test("a reset with the right code changes the secret, and the code works only once", async () => {
  await portalSql("DELETE FROM password_resets");
  await portalSql("INSERT INTO password_resets (scope, customer_id, code) SELECT 'plain/fixed', id, '135790' FROM customers WHERE username = 'sofia.nyman'");
  const fields = { address: "sofia.nyman@nordvik.example", code: "135790", secret: "a-new-cloudberry" };
  try {
    const r = await postForm(`${base}/reset`, fields);
    assert.equal(r.status, 200);
    assert.match(r.text, /Your password has been changed\./);
    assertSignedIn(await signIn("sofia.nyman", "a-new-cloudberry"), "invoices");
    assert.match((await postForm(`${base}/reset`, fields)).text, /That code is wrong or has expired\. Ask for a new one\./);
  } finally {
    await portalSql("UPDATE customers SET password_hash = crypt('cloudberry-jam-3', gen_salt('bf', 8)) WHERE username = 'sofia.nyman'");
  }
});

test("a code older than 15 minutes has expired", async () => {
  await portalSql("DELETE FROM password_resets");
  await portalSql("INSERT INTO password_resets (scope, customer_id, code, created_at) SELECT 'plain/fixed', id, '246810', now() - interval '16 minutes' FROM customers WHERE username = 'lars.holm'");
  const r = await postForm(`${base}/reset`, { address: "lars.holm@nordvik.example", code: "246810", secret: "x-new" });
  assert.match(r.text, /That code is wrong or has expired\. Ask for a new one\./);
});

test("asking for a code creates one for a registered address and answers the same for any address", async () => {
  await portalSql("DELETE FROM password_resets");
  const known = await postForm(`${base}/reset`, { address: "erik.lund@nordvik.example" });
  const unknown = await postForm(`${base}/reset`, { address: "nobody@nordvik.example" });
  assert.equal(known.status, 200);
  assert.match(known.text, /we have sent a 6-digit code/i);
  assert.match(unknown.text, /we have sent a 6-digit code/i);
  const codes = await portalSql("SELECT code FROM password_resets r JOIN customers c ON c.id = r.customer_id WHERE c.username = 'erik.lund'");
  assert.match(codes.trim(), /^\d{6}$/);
  assert.equal((await portalSql("SELECT count(*) FROM password_resets")).trim(), "1");
});

test("every portal page reports its address to the presenter and has no inline script", async () => {
  const admin = assertSignedIn(await signIn("admin", "nordvik-admin-demo-only"), "admin"); // secret-scan:allow
  const erik = assertSignedIn(await signIn("erik.lund", "lingonberry-2021"), "invoices");
  const pages: Array<[string, string | undefined]> = [
    [`${ORIGINS.portal}/`, undefined],
    [`${base}/`, undefined],
    [`${base}/login`, undefined],
    [`${base}/reset`, undefined],
    [`${base}/invoices`, erik],
    [`${base}/admin`, admin],
  ];
  for (const [url, cookie] of pages) {
    const r = await getPage(url, cookie);
    assert.equal(r.status, 200, url);
    assert.match(r.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:\d+">/, url);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, url);
    assert.doesNotMatch(r.text, /<script(?![^>]*\bsrc=)[^>]*>/, `${url} has an inline script`);
  }
  const frame = await getPage(`${ORIGINS.portal}/static/frame.js`);
  assert.equal(frame.status, 200);
  assert.match(frame.text, /nordvik:location/);
});

test("the portal home, at / and at /app, links to sign in at /app", async () => {
  for (const url of [`${ORIGINS.portal}/`, `${base}/`]) {
    const r = await getPage(url);
    assert.match(r.text, /Customer portal/, url);
    assert.match(r.text, /href="\/app\/login"/, url);
  }
});

test("asking for codes is capped at three unused ones per customer in 15 minutes, with the same reply (S1)", async () => {
  await portalSql("DELETE FROM password_resets");
  const ask = () => postForm(`${base}/reset`, { address: "erik.lund@nordvik.example" });
  const first = await ask();
  for (let i = 2; i <= 5; i++) {
    const r = await ask();
    assert.equal(r.status, 200, `request ${i}`);
    assert.equal(r.text, first.text, `request ${i} gets the same neutral reply`);
  }
  const count = (await portalSql("SELECT count(*) FROM password_resets r JOIN customers c ON c.id = r.customer_id WHERE c.username = 'erik.lund'")).trim();
  assert.equal(count, "3", "no new code past the third");
  // Codes older than 15 minutes, or used ones, don't count against the cap.
  await portalSql("UPDATE password_resets SET created_at = now() - interval '16 minutes'");
  await ask();
  assert.equal((await portalSql("SELECT count(*) FROM password_resets WHERE created_at > now() - interval '15 minutes'")).trim(), "1");
});

test("a reset code works only in its own mount (CR3)", async () => {
  await portalSql("DELETE FROM password_resets");
  const lesson = `${ORIGINS.portal}/v/user-enum-messages/fixed`;
  const erik = "erik.lund@nordvik.example";
  await postForm(`${base}/reset`, { address: erik });
  const appCode = (await portalSql("SELECT code FROM password_resets WHERE scope = 'plain/fixed'")).trim();
  try {
    // The lesson mode has no code of its own: /app's code is no code there.
    const r = await postForm(`${lesson}/reset`, { address: erik, code: appCode, secret: "cr3-not-this-one" });
    assert.match(r.text, /That code is wrong or has expired\./);
    assertSignedIn(await signIn("erik.lund", "lingonberry-2021"), "invoices");
  } finally {
    await resetA01Portal();
    await portalSql("DELETE FROM password_resets");
  }
});

test("the cap on codes, and so the guesses, are one budget per customer across every mount (CR3b)", async () => {
  await portalSql("DELETE FROM password_resets");
  const lesson = `${ORIGINS.portal}/v/user-enum-messages/fixed`;
  const erik = "erik.lund@nordvik.example";
  const count = async () => (await portalSql("SELECT scope, count(*) FROM password_resets GROUP BY scope ORDER BY scope")).trim();
  try {
    // Three codes in /app block a fourth in the lesson mode.
    for (let i = 0; i < 3; i++) await postForm(`${base}/reset`, { address: erik });
    await postForm(`${lesson}/reset`, { address: erik });
    assert.equal(await count(), "plain/fixed|3");
    // Guesses spent in one mount count in the other: two codes' guesses in /app and one code's in
    // the lesson mode use up the window's whole budget.
    await portalSql("DELETE FROM password_resets");
    const guess = (at: string) => postForm(`${at}/reset`, { address: erik, code: "000000", secret: "cr3b-not-this-one" });
    for (const at of [base, base, lesson]) {
      await postForm(`${at}/reset`, { address: erik });
      for (let i = 0; i < 5; i++) await guess(at);
    }
    assert.equal(await count(), "plain/fixed|2\nuser-enum-messages/fixed|1");
    for (const at of [lesson, base]) await postForm(`${at}/reset`, { address: erik });
    assert.equal(await count(), "plain/fixed|2\nuser-enum-messages/fixed|1", "no new code in either mount");
    // Even the right code of the lesson mode is refused now: its five guesses are spent.
    const right = (await portalSql("SELECT code FROM password_resets WHERE scope = 'user-enum-messages/fixed'")).trim();
    assert.match((await postForm(`${lesson}/reset`, { address: erik, code: right, secret: "cr3b-not-this-one" })).text, /That code is wrong or has expired\./);
    assertSignedIn(await signIn("erik.lund", "lingonberry-2021"), "invoices");
  } finally {
    await resetA01Portal();
    await portalSql("DELETE FROM password_resets");
  }
});

test("a password reset ends the customer's existing sessions and says so (CR5)", async () => {
  await portalSql("DELETE FROM password_resets");
  await portalSql("INSERT INTO password_resets (scope, customer_id, code) SELECT 'plain/fixed', id, '864209' FROM customers WHERE username = 'sofia.nyman'");
  const old = assertSignedIn(await signIn("sofia.nyman", "cloudberry-jam-3"), "invoices");
  const other = assertSignedIn(await signIn("anna.berg", "midsommar-pole-7"), "invoices");
  assert.equal((await getPage(`${base}/invoices`, old)).status, 200);
  try {
    const r = await postForm(`${base}/reset`, { address: "sofia.nyman@nordvik.example", code: "864209", secret: "a-new-cloudberry" });
    assert.match(r.text, /Your password has been changed\./);
    assert.match(r.text, /signed out/);
    const after = await getPage(`${base}/invoices`, old);
    assert.equal(after.status, 303, "the old session is gone");
    assert.equal(after.location, "/app/login");
    assert.equal((await getPage(`${base}/invoices`, other)).status, 200, "another customer's session stays");
  } finally {
    await portalSql("UPDATE customers SET password_hash = crypt('cloudberry-jam-3', gen_salt('bf', 8)) WHERE username = 'sofia.nyman'");
  }
});

test("a sign-in emits a sql trace event", async (t) => {
  // The presenter accepts and streams events only for variants in its catalogue, and the plain
  // portal at /app traces nothing. This test waits for the time-blind lesson
  // (content/A03/sql-injection/time-blind.md): it signs in on that lesson's own mount, and skips until
  // the lesson is back. (The lesson page, not the trace stream: the stream sends its headers only
  // with the first event.)
  if ((await getPage(`${ORIGINS.presenter}/v/sqli-time-blind`)).status === 404) {
    t.skip("the presenter has no sqli-time-blind lesson yet");
    return;
  }
  const marker = `x-${randomUUID()}`;
  await postForm(`${ORIGINS.portal}/v/sqli-time-blind/fixed/login`, { customer: marker, secret: "whatever" });
  const event = await readTrace("sqli-time-blind", (e) => e["kind"] === "sql" && String(e["detail"]).includes(marker));
  assert.equal(event["service"], "portal");
  assert.match(String(event["detail"]), /SELECT id, username, role FROM customers WHERE username = \$1 AND password_hash = crypt\(\$2, password_hash\)/);
  assert.match(String(event["detail"]), /-- params: /);
});

test("the seed has public ids, due dates, settings for every customer and no delegates", async () => {
  assert.equal((await portalSql("SELECT count(*) FROM invoices WHERE public_id IS NULL")).trim(), "0");
  assert.equal((await portalSql("SELECT count(DISTINCT public_id) FROM invoices")).trim(), (await portalSql("SELECT count(*) FROM invoices")).trim());
  assert.equal((await portalSql("SELECT count(*) FROM invoices WHERE due <> issued + 30")).trim(), "0");
  const settings = (await portalSql("SELECT c.id, s.einvoice_email = c.email, s.refund_iban FROM customers c JOIN customer_settings s ON s.customer_id = c.id ORDER BY c.id")).trim().split("\n");
  assert.deepEqual(settings, [
    "1|t|SE00 1111 2222 3333 4444 5559",
    "2|t|SE00 1111 2222 3333 4444 5555",
    "3|t|SE00 1111 2222 3333 4444 5556",
    "4|t|SE00 1111 2222 3333 4444 5557",
    "5|t|SE00 1111 2222 3333 4444 5558",
  ]);
  assert.equal((await portalSql("SELECT count(*) FROM delegates")).trim(), "0");
  // The ids the lessons name.
  assert.equal((await portalSql("SELECT string_agg(id::text, ',' ORDER BY id) FROM invoices WHERE customer_id = 2")).trim(), "1,2,3");
  assert.equal((await portalSql("SELECT string_agg(id::text, ',' ORDER BY id) FROM invoices WHERE customer_id = 3")).trim(), "4,5,6,13");
  // The public ids are fixed in the seed, so a lesson can name Erik's.
  for (const [number, id] of Object.entries(A01_PORTAL_SEED.publicIds)) assert.equal((await portalSql(`SELECT public_id FROM invoices WHERE number = '${number}'`)).trim(), id, number);
  assert.equal((await portalSql("SELECT number || '|' || status || '|' || amount_sek || '|' || issued FROM invoices WHERE id = 13")).trim(), "NV-2021-0205|open|452|2021-12-01");
  assert.equal((await portalSql("SELECT username FROM customers WHERE id = 1")).trim(), "admin");
});

test("the portal role may write only the columns the lessons write", async () => {
  // Privileges are checked when the statement is planned, so WHERE false changes nothing either way.
  const asPortal = (sql: string) => portalSql(`SET ROLE portal; ${sql}`);
  await assert.rejects(asPortal("UPDATE customers SET username = 'x' WHERE false"), /permission denied/);
  await asPortal("UPDATE customers SET role = role, full_name = full_name, email = email, city = city, password_hash = password_hash WHERE false");
  await asPortal("UPDATE invoices SET status = status WHERE false");
  await assert.rejects(asPortal("UPDATE invoices SET amount_sek = 0 WHERE false"), /permission denied/);
  await asPortal("SELECT * FROM customer_settings WHERE false");
  await asPortal("UPDATE customer_settings SET refund_iban = refund_iban WHERE false");
  await asPortal("INSERT INTO customer_settings SELECT * FROM customer_settings WHERE false");
  await assert.rejects(asPortal("DELETE FROM customer_settings WHERE false"), /permission denied/);
  await asPortal("INSERT INTO delegates SELECT * FROM delegates WHERE false");
  await asPortal("DELETE FROM delegates WHERE false");
  await assert.rejects(asPortal("UPDATE delegates SET owner_id = owner_id WHERE false"), /permission denied/);
});

test("an unknown portal page is a 404 in the portal's layout with frame.js", async () => {
  for (const [url, home] of [
    [`${ORIGINS.portal}/v/idor-invoice-id/vulnerable/x`, "/v/idor-invoice-id/vulnerable/"],
    [`${ORIGINS.portal}/v/nope/vulnerable/x`, "/app/"],
    [`${base}/nope`, "/app/"],
  ] as const) {
    const r = await getPage(url);
    assert.equal(r.status, 404, url);
    assert.match(r.text, /<header class="bar">/, url);
    assert.match(r.text, /We couldn't find that page\./, url);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, url);
    assert.ok(r.text.includes(`class="brand" href="${home}"`), `${url} links home to ${home}`);
  }
});

test("A01_PORTAL_SEED is the seed in init.sql", async () => {
  const sql = await readFile(new URL("../../targets/portal/db/init.sql", import.meta.url), "utf8");
  const customers = [...sql.matchAll(/^\s*\('([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*crypt\('([^']+)', gen_salt\('bf', 8\)\),\s*'(\w+)'\)/gm)].map((m) => ({
    username: m[1],
    fullName: m[2],
    email: m[3],
    city: m[4],
    secret: m[5],
    role: m[6],
  }));
  assert.deepEqual(customers, A01_PORTAL_SEED.customers.map((c) => ({ username: c.username, fullName: c.fullName, email: c.email, city: c.city, secret: c.secret, role: c.role })));
  assert.deepEqual(A01_PORTAL_SEED.customers.map((c) => c.id), [1, 2, 3, 4, 5]);
  const statuses = [...sql.matchAll(/^\s*\(\d+, 'NV-[^']+', '[^']*',\s*\d+, '(\w+)',/gm)].map((m) => m[1]);
  assert.deepEqual(statuses, A01_PORTAL_SEED.invoiceStatuses);
  const settings = [...sql.matchAll(/^\s*\((\d+), '([^']+)', '(SE[^']+)'\)/gm)].map((m) => ({ id: Number(m[1]), email: m[2], iban: m[3] }));
  assert.deepEqual(settings, A01_PORTAL_SEED.customers.map((c) => ({ id: c.id, email: c.email, iban: c.iban })));
});

test("resetA01Portal restores a changed password, role, status and setting", async () => {
  await portalSql(`UPDATE customers SET password_hash = crypt('changed', gen_salt('bf', 8)), role = 'admin', full_name = 'X', city = 'Y' WHERE username = 'anna.berg';
    UPDATE invoices SET status = 'paid' WHERE id = 3;
    UPDATE customer_settings SET refund_iban = 'SE00 9999 8888 7777 6666 5555', einvoice_email = 'billing@nordvik-outlet.example' WHERE customer_id = 2;
    INSERT INTO delegates (owner_id, delegate_id) VALUES (2, 3)`);
  await resetA01Portal();
  assert.equal((await portalSql("SELECT role, full_name, city FROM customers WHERE username = 'anna.berg'")).trim(), "customer|Anna Berg|Malmo");
  assert.equal((await portalSql("SELECT status FROM invoices WHERE id = 3")).trim(), "open");
  assert.equal((await portalSql("SELECT einvoice_email, refund_iban FROM customer_settings WHERE customer_id = 2")).trim(), "erik.lund@nordvik.example|SE00 1111 2222 3333 4444 5555");
  assert.equal((await portalSql("SELECT count(*) FROM delegates")).trim(), "0");
  assertSignedIn(await signIn("anna.berg", "midsommar-pole-7"), "invoices");
  assertSignedIn(await signIn("admin", "nordvik-admin-demo-only"), "admin"); // secret-scan:allow
});

const A07_TABLES = ["mfa_codes", "reset_tokens", "remember_tokens"];

test("the A07 tables exist, are empty, and the portal role may not delete codes or tokens", async () => {
  for (const table of A07_TABLES) assert.equal((await portalSql(`SELECT count(*) FROM ${table}`)).trim(), "0", table);
  for (const table of ["mfa_codes", "reset_tokens"]) {
    await assert.rejects(portalSql(`SET ROLE portal; DELETE FROM ${table}`), /permission denied/, table);
  }
  // A remember-me token is deleted when it is used or the customer signs out: that one it may delete.
  await portalSql("SET ROLE portal; DELETE FROM remember_tokens");
  // A code or token is only counted and used up: its value, owner and scope never change.
  const asPortal = (sql: string) => portalSql(`SET ROLE portal; ${sql}`);
  await asPortal("UPDATE mfa_codes SET attempts = attempts, used_at = used_at WHERE false");
  await asPortal("UPDATE reset_tokens SET used_at = used_at WHERE false");
  await asPortal("UPDATE password_resets SET attempts = attempts, used_at = used_at WHERE false");
  for (const sql of [
    "UPDATE mfa_codes SET code = code WHERE false",
    "UPDATE mfa_codes SET customer_id = customer_id WHERE false",
    "UPDATE reset_tokens SET token = token WHERE false",
    "UPDATE reset_tokens SET scope = scope WHERE false",
    "UPDATE password_resets SET code = code WHERE false",
    "UPDATE password_resets SET scope = scope WHERE false",
    "UPDATE password_resets SET created_at = created_at WHERE false",
  ]) {
    await assert.rejects(asPortal(sql), /permission denied/, sql);
  }
});

test("asking for a reset code takes as long for a registered address as for an unknown one", { timeout: 120_000 }, async () => {
  // The mail goes out after the answer, so a registered address takes the same path as an unknown one.
  const time = async (address: string) => {
    await portalSql("DELETE FROM password_resets");
    const start = performance.now();
    const r = await postForm(`${base}/reset`, { address });
    const ms = performance.now() - start;
    assert.equal(r.status, 200);
    return ms;
  };
  await time("lars.holm@nordvik.example"); // warm-up
  const known: number[] = [];
  const unknown: number[] = [];
  for (let i = 0; i < 15; i++) {
    known.push(await time("lars.holm@nordvik.example"));
    unknown.push(await time("nobody.here@nordvik.example"));
  }
  const gap = median(known) - median(unknown);
  assert.ok(Math.abs(gap) < 15, `medians differ by ${gap.toFixed(1)} ms (known ${median(known).toFixed(1)}, unknown ${median(unknown).toFixed(1)})`);
  await portalSql("DELETE FROM password_resets");
});

test("the plain reset mails its code to the customer", { timeout: 60_000 }, async () => {
  await portalSql("DELETE FROM password_resets");
  const anna = "anna.berg@nordvik.example";
  const r = await postForm(`${base}/reset`, { address: anna });
  assert.equal(r.status, 200);
  const code = (await portalSql("SELECT code FROM password_resets r JOIN customers c ON c.id = r.customer_id WHERE c.username = 'anna.berg'")).trim();
  assert.match(code, /^\d{6}$/);
  const inbox = await readMailbox(anna, A07_MAILBOXES[anna]!, `Your code is ${code}.`);
  assert.ok(inbox.includes("Your Nordvik reset code"), "the subject");
  assert.ok(inbox.includes(`Your code is ${code}. It is valid for 15 minutes.`), "the code that password_resets holds");
});

test("resetA07Portal empties the A07 tables", async () => {
  await portalSql(`INSERT INTO mfa_codes (scope, customer_id, code) VALUES ('test/fixed', 2, '417');
    INSERT INTO reset_tokens (scope, customer_id, token) VALUES ('test/fixed', 2, 'abc');
    INSERT INTO remember_tokens (scope, customer_id, token_hash) VALUES ('test/fixed', 2, repeat('a', 64));
    INSERT INTO password_resets (scope, customer_id, code) VALUES ('test/fixed', 2, '123456')`);
  await resetA07Portal();
  for (const table of [...A07_TABLES, "password_resets"]) assert.equal((await portalSql(`SELECT count(*) FROM ${table}`)).trim(), "0", table);
});
