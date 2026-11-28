import { after, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, inAttacker, portalSql, postForm, timed } from "./helpers.ts";

const forgot = (mode: string, address: string) => postForm(`${ORIGINS.portal}/v/sqli-time-blind/${mode}/forgot`, { address });

const SAME = /If that address has an account, we(?:'|&#39;)ve sent a reset code\. Enter it below\./;
const STACKED = "x'; SELECT pg_sleep(3) --";
const SUBQUERY = "x' AND (SELECT 1 FROM pg_sleep(3))=1 --";
const SLOW_MS = 2500;
const FAST_MS = 1500;

after(async () => {
  await portalSql("UPDATE customers SET password_hash = crypt('nordvik-admin-demo-only', gen_salt('bf', 8)) WHERE username = 'admin'; DELETE FROM password_resets");
});

test("every mode answers a real and an unknown address with the same page", { timeout: 30_000 }, async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const real = await forgot(mode, "erik.lund@nordvik.example");
    const unknown = await forgot(mode, "nobody@nowhere.example");
    const broken = await forgot(mode, "x'");
    for (const r of [real, unknown, broken]) {
      assert.equal(r.status, 200, mode);
      assert.match(r.text, SAME, mode);
      assert.match(r.text, /href="reset"/, mode);
    }
    const strip = (t: string) => t.replace(/value="[^"]*"/g, "");
    assert.equal(strip(real.text), strip(unknown.text), `${mode}: identical pages`);
  }
  const form = await getPage(`${ORIGINS.portal}/v/sqli-time-blind/vulnerable/forgot`);
  const input = /<input [^>]*>/.exec(form.text)?.[0] ?? "";
  assert.match(input, /name="address"/);
  for (const attr of ['autocomplete="off"', "data-1p-ignore", "data-bwignore", 'data-lpignore="true"', 'data-form-type="other"', 'spellcheck="false"']) {
    assert.ok(input.includes(attr), `${input} has ${attr}`);
  }
  assert.match(form.text, /<a href="\/v\/sqli-time-blind\/vulnerable\/forgot">Forgot password<\/a>/);
});

test("vulnerable: a stacked pg_sleep delays the answer by three seconds", { timeout: 30_000 }, async () => {
  const fast = await timed(() => forgot("vulnerable", "erik.lund@nordvik.example"));
  assert.ok(fast.ms < FAST_MS, `normal request took ${fast.ms} ms`);
  const slow = await timed(() => forgot("vulnerable", STACKED));
  assert.ok(slow.ms >= SLOW_MS, `stacked sleep took ${slow.ms} ms`);
  assert.match(slow.value.text, SAME);
});

test("naive: a semicolon is refused, so the stacked sleep is fast, but a subquery sleeps", { timeout: 30_000 }, async () => {
  const stacked = await timed(() => forgot("naive", STACKED));
  assert.ok(stacked.ms < FAST_MS, `stacked took ${stacked.ms} ms`);
  assert.match(stacked.value.text, SAME);
  const sub = await timed(() => forgot("naive", SUBQUERY));
  assert.ok(sub.ms >= SLOW_MS, `subquery took ${sub.ms} ms`);
  assert.match(sub.value.text, SAME);
});

test("fixed: neither payload delays", { timeout: 30_000 }, async () => {
  for (const p of [STACKED, SUBQUERY]) {
    const r = await timed(() => forgot("fixed", p));
    assert.ok(r.ms < FAST_MS, `${p} took ${r.ms} ms`);
    assert.match(r.value.text, SAME);
  }
});

test("the lesson's commands read the admin's reset code, reset the password and open the back office", { timeout: 150_000 }, async () => {
  await portalSql("DELETE FROM password_resets");
  const fences = await demoFences("A03/sql-injection/time-blind.md");
  assert.equal(fences.length, 6);
  for (const f of fences) assert.ok(!f.includes("\n"), `one line: ${f}`);
  // The admin's code exists once the first command has asked for it.
  const r = await inAttacker(fences, 120_000);
  assert.equal(r.code, 0, r.stderr);
  const code = /code: (\d{6})/.exec(r.stdout)?.[1];
  assert.ok(code, r.stdout);
  const real = (await portalSql("SELECT code FROM password_resets WHERE customer_id = (SELECT id FROM customers WHERE username = 'admin') ORDER BY id DESC LIMIT 1")).trim();
  assert.equal(code, real);
  assert.match(r.stdout, /303 ->/);
  assert.match(r.stdout, /Welcome back, admin/);
});
