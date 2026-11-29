import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, cookiePair, demoFences, getPage, inAttacker, postForm, postJson, readTrace } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const LESSON = "A03/nosql-injection/login-bypass.md";
const base = (mode: string) => `${ORIGINS.shop}/v/nosqli-login-bypass/${mode}`;
const login = (mode: string) => `${base(mode)}/club/login`;
const WRONG = /Wrong member name or code\./;

/** A successful sign-in: a 303 to the club page with a per-mode, HttpOnly cookie of its own. */
function assertSignedIn(r: PageResult, mode: string): string {
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, `/v/nosqli-login-bypass/${mode}/club`);
  const raw = r.setCookies.find((c) => c.startsWith("nordvik_club="));
  assert.ok(raw, `a club cookie: ${JSON.stringify(r.setCookies)}`);
  assert.match(raw, new RegExp(`Path=/v/nosqli-login-bypass/${mode}/club(;|$)`, "i"));
  assert.match(raw, /;\s*HttpOnly/i);
  assert.match(raw, /;\s*SameSite=Lax/i);
  assert.match(cookiePair(r), /^nordvik_club=[0-9a-f]{64}$/);
  return cookiePair(r);
}

const clubPage = (mode: string, cookie: string) => getPage(base(mode) + "/club", cookie);

test("every mode signs a real member in with the form and with JSON", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    for (const r of [await postForm(login(mode), { member: "erik.lund", code: "4821" }), await postJson(login(mode), { member: "erik.lund", code: "4821" })]) {
      const page = await clubPage(mode, assertSignedIn(r, mode));
      assert.equal(page.status, 200, mode);
      assert.match(page.text, /Welcome back, Erik Lund/, mode);
      assert.match(page.text, /FIKA-20/, mode);
    }
    const wrong = await postForm(login(mode), { member: "erik.lund", code: "0000" });
    assert.equal(wrong.status, 200, mode);
    assert.match(wrong.text, WRONG);
    assert.equal(wrong.setCookies.length, 0);
  }
});

test("the club page needs a session of its own mode, and Sign out ends it", async () => {
  assert.equal((await getPage(`${base("vulnerable")}/club`)).status, 303);
  const cookie = assertSignedIn(await postJson(login("vulnerable"), { member: "erik.lund", code: "4821" }), "vulnerable");
  const elsewhere = await clubPage("fixed", cookie);
  assert.equal(elsewhere.status, 303);
  const out = await postForm(`${base("vulnerable")}/club/logout`, {}, cookie);
  assert.equal(out.status, 303);
  assert.equal((await clubPage("vulnerable", cookie)).status, 303);
});

test("vulnerable: $ne in the code signs in as Anna and shows her vouchers", async () => {
  const r = await postJson(login("vulnerable"), { member: "anna.berg", code: { $ne: null } });
  const page = await clubPage("vulnerable", assertSignedIn(r, "vulnerable"));
  assert.match(page.text, /Welcome back, Anna Berg/);
  assert.match(page.text, /Gold/);
  assert.match(page.text, /WOOL-15/);
  const staff = await postJson(login("vulnerable"), { member: "nordvik.staff", code: { $regex: "^" } });
  assert.match((await clubPage("vulnerable", assertSignedIn(staff, "vulnerable"))).text, /STAFF-40/);
});

test("vulnerable: operators in both fields sign in as Anna Berg, the first name in the member index", async () => {
  const r = await postJson(login("vulnerable"), { member: { $ne: null }, code: { $ne: null } });
  // The query uses the unique member index, where "anna.berg" sorts before "erik.lund".
  const page = await clubPage("vulnerable", assertSignedIn(r, "vulnerable"));
  assert.match(page.text, /Welcome back, Anna Berg/);
  assert.match(page.text, /WOOL-15/);
});

test("vulnerable: the trace shows the filter with the operator", async () => {
  const marker = `m-${Date.now()}`;
  await postJson(login("vulnerable"), { member: marker, code: { $ne: null } });
  const event = await readTrace("nosqli-login-bypass", (e) => e["kind"] === "nosql" && String(e["detail"]).includes(marker));
  assert.match(String(event["detail"]), /^members\.findOne\(/);
  assert.ok(String(event["detail"]).includes('{"$ne":null}'), JSON.stringify(event));
});

test("a form can't send an object: the typed text is just a wrong code", async () => {
  const r = await postForm(login("vulnerable"), { member: "anna.berg", code: '{"$ne": null}' });
  assert.equal(r.status, 200);
  assert.match(r.text, WRONG);
  assert.equal(r.setCookies.length, 0);
  const encoded = await postForm(login("vulnerable"), { member: "anna.berg", code: "%7B%22%24ne%22%3Anull%7D" });
  assert.match(encoded.text, WRONG);
  const form = await fetch(login("vulnerable"));
  const body = await form.text();
  assert.match(body, /name="member"/);
  assert.match(body, /name="code"/);
  assert.match(body, /<form method="post" action="login" class="stack-form" autocomplete="off">/);
});

test("naive: $ne is refused, $gt gets through", async () => {
  for (const body of [{ member: "anna.berg", code: { $ne: null } }, { member: { $ne: null }, code: { $ne: null } }]) {
    const r = await postJson(login("naive"), body);
    assert.equal(r.status, 400);
    assert.match(r.text, /Invalid request\./);
    assert.equal(r.setCookies.length, 0);
  }
  const r = await postJson(login("naive"), { member: "anna.berg", code: { $gt: "" } });
  assert.match((await clubPage("naive", assertSignedIn(r, "naive"))).text, /Welcome back, Anna Berg/);
});

test("fixed: objects are refused, strings are compared with $eq", async () => {
  const bodies = [
    { member: "anna.berg", code: { $ne: null } },
    { member: { $ne: null }, code: { $ne: null } },
    { member: "nordvik.staff", code: { $regex: "^" } },
    { member: "anna.berg", code: { $gt: "" } },
  ];
  for (const body of bodies) {
    const r = await postJson(login("fixed"), body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.text, WRONG);
    assert.equal(r.setCookies.length, 0);
  }
  const marker = `f-${Date.now()}`;
  await postJson(login("fixed"), { member: marker, code: "1" });
  const event = await readTrace("nosqli-login-bypass", (e) => e["kind"] === "nosql" && String(e["detail"]).includes(marker));
  assert.ok(String(event["detail"]).includes('"$eq"'), JSON.stringify(event));
  const ok = await postJson(login("fixed"), { member: "erik.lund", code: "4821" });
  assert.match((await clubPage("fixed", assertSignedIn(ok, "fixed"))).text, /Welcome back, Erik Lund/);
});

test("the lesson's commands open Anna's club page from the attacker box", { timeout: 90_000 }, async () => {
  const fences = await demoFences(LESSON);
  const signIn = fences.find((c) => c.includes("/vulnerable/club/login"));
  const open = fences.find((c) => c.includes("/vulnerable/club |") || c.includes("/vulnerable/club "));
  assert.ok(signIn && open, fences.join("\n---\n"));
  for (const f of fences) assert.ok(!f.includes("\n"), `one line: ${f}`);
  const r = await inAttacker([signIn, open]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^303 -> .*\/vulnerable\/club$/m);
  assert.match(r.stdout, /Welcome back, Anna Berg/);
  assert.match(r.stdout, /WOOL-15/);
  // The naive variant of the same two lines.
  const naive = await inAttacker([signIn.replace("/vulnerable/", "/naive/"), open.replace("/vulnerable/", "/naive/")]);
  assert.match(naive.stdout, /^400 -> $/m);
  const bypass = fences.find((c) => c.includes("/naive/club/login") && c.includes("$gt"));
  assert.ok(bypass, "a naive bypass fence with $gt");
  const r3 = await inAttacker([bypass, open.replace("/vulnerable/", "/naive/")]);
  assert.match(r3.stdout, /Welcome back, Anna Berg/);
});

test("the two other operator bodies are fences, and each signs in", { timeout: 90_000 }, async () => {
  const fences = await demoFences(LESSON);
  const open = fences.find((c) => c.includes("/vulnerable/club |"));
  assert.ok(open, "the page fence");
  const cases = [
    { body: '"$ne":null},"code"', welcome: /Welcome back, [A-Z][a-z]+ [A-Z][a-z]+/ },
    { body: '"$regex":"^"', welcome: /STAFF-40/ },
  ];
  for (const { body, welcome } of cases) {
    const fence = fences.find((c) => c.includes("/vulnerable/club/login") && c.includes(body));
    assert.ok(fence, `a fence with ${body}`);
    assert.ok(!fence.includes("\n"), "one line");
    const r = await inAttacker([fence, open]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^303 -> .*\/vulnerable\/club$/m, body);
    assert.match(r.stdout, welcome, body);
  }
});
