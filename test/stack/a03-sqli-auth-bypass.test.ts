import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ORIGINS, cookiePair, getPage, postForm, readTrace } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const base = (mode: string) => `${ORIGINS.shop}/v/sqli-auth-bypass/${mode}`;
const login = (mode: string) => `${base(mode)}/login`;

/** A successful sign-in: a 303 to `where` with a per-mode, HttpOnly session cookie. */
function assertSignedIn(r: PageResult, mode: string, where: "admin" | "account"): string {
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, where);
  const raw = r.setCookies.find((c) => c.startsWith("nordvik_session="));
  assert.ok(raw, `a session cookie: ${JSON.stringify(r.setCookies)}`);
  assert.match(raw, /;\s*Path=\/v\/sqli-auth-bypass\//i);
  assert.match(raw, new RegExp(`Path=/v/sqli-auth-bypass/${mode}/(;|$)`, "i"));
  assert.match(raw, /;\s*HttpOnly/i);
  assert.match(raw, /;\s*SameSite=Lax/i);
  assert.match(cookiePair(r), /^nordvik_session=[0-9a-f]{64}$/);
  return cookiePair(r);
}

test("the shop home page renders and may only be framed by the presenter", async () => {
  const res = await fetch(`${ORIGINS.shop}/`);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /Nordvik/);
  assert.match(body, /<nav aria-label="Shop">/);
  assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors http:\/\/127\.0\.0\.1:\d+/);
});

test("vulnerable: a comment in the username signs in as admin and lands in the back office", async () => {
  const r = await postForm(login("vulnerable"), { customer: "admin' -- -", secret: "x" });
  const cookie = assertSignedIn(r, "vulnerable", "admin");
  const office = await getPage(`${base("vulnerable")}/admin`, cookie);
  assert.equal(office.status, 200);
  assert.match(office.text, /Welcome back, admin/);
  assert.match(office.text, /Sign out/);
  for (const page of ["orders", "customers"]) {
    const sub = await getPage(`${base("vulnerable")}/admin/${page}`, cookie);
    assert.equal(sub.status, 200, page);
    assert.match(sub.text, /Welcome back, admin/, page);
  }
  const customers = await getPage(`${base("vulnerable")}/admin/customers`, cookie);
  assert.match(customers.text, /erik\.lund@nordvik\.example/);
});

test("vulnerable: a login attempt emits a sql trace event with the exact query", async () => {
  // A unique marker proves the event is from this attempt, not from the stream's history of earlier runs.
  const marker = `x-${randomUUID()}`;
  await postForm(login("vulnerable"), { customer: "admin' -- -", secret: marker });
  const event = await readTrace("sqli-auth-bypass", (e) => e["kind"] === "sql" && String(e["detail"]).includes(marker));
  assert.ok(String(event["detail"]).includes("admin' -- -"), JSON.stringify(event));
});

test("naive: the blocklist stops '-- ' but not '#'", async () => {
  const blocked = await postForm(login("naive"), { customer: "admin' -- -", secret: "x" });
  assert.equal(blocked.status, 200);
  assert.match(blocked.text, /forbidden characters/);
  assert.equal(blocked.setCookies.length, 0);
  const bypass = await postForm(login("naive"), { customer: "admin' #", secret: "x" });
  const cookie = assertSignedIn(bypass, "naive", "admin");
  assert.match((await getPage(`${base("naive")}/admin`, cookie)).text, /Welcome back, admin/);
});

test("fixed: injection fails but the real password signs a customer in to their account", async () => {
  for (const username of ["admin' -- -", "admin' #"]) {
    const r = await postForm(login("fixed"), { customer: username, secret: "x" });
    assert.equal(r.status, 200);
    assert.match(r.text, /Invalid username or password\./);
    assert.equal(r.setCookies.length, 0);
  }
  const ok = await postForm(login("fixed"), { customer: "erik.lund", secret: "lingonberry-2021" });
  const cookie = assertSignedIn(ok, "fixed", "account");
  const account = await getPage(`${base("fixed")}/account`, cookie);
  assert.equal(account.status, 200);
  assert.match(account.text, /Welcome back, erik\.lund/);
  // A customer is no admin.
  const office = await getPage(`${base("fixed")}/admin`, cookie);
  assert.equal(office.status, 303);
  assert.match(office.location, /(^|\/)account$/);
});

test("the back office and account need a session of their own mode, and Sign out ends it", async () => {
  for (const page of ["admin", "admin/orders", "admin/customers", "account"]) {
    const r = await getPage(`${base("vulnerable")}/${page}`);
    assert.equal(r.status, 303, page);
    assert.match(r.location, /(^|\/)login$/, page);
  }
  const cookie = cookiePair(await postForm(login("vulnerable"), { customer: "admin' -- -", secret: "x" }));
  // The same token sent to Fixed mode is not a session there.
  const elsewhere = await getPage(`${base("fixed")}/admin`, cookie);
  assert.equal(elsewhere.status, 303);
  assert.match(elsewhere.location, /(^|\/)login$/);

  const out = await postForm(`${base("vulnerable")}/logout`, {}, cookie);
  assert.equal(out.status, 303);
  assert.equal(out.location, "login");
  assert.match(out.setCookies.join("\n"), /nordvik_session=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  const after = await getPage(`${base("vulnerable")}/admin`, cookie);
  assert.equal(after.status, 303);
});

test("the login form is served, and an unknown mode is a 404", async () => {
  const form = await fetch(login("vulnerable"));
  assert.equal(form.status, 200);
  assert.match(await form.text(), /<form/);
  const missing = await fetch(`${ORIGINS.shop}/v/sqli-auth-bypass/admin/login`);
  assert.equal(missing.status, 404);
});

test("no input offers saved or suggested values: browsers and password managers stay quiet", async () => {
  const body = await (await fetch(login("vulnerable"))).text();
  // No type=password: Chrome ignores autocomplete=off there and would offer to save and fill.
  assert.doesNotMatch(body, /type="password"/);
  assert.match(body, /<form method="post" action="login" class="stack-form" autocomplete="off">/);
  const inputs = [...body.matchAll(/<input [^>]*>/g)].map((m) => m[0]);
  assert.equal(inputs.length, 2);
  for (const input of inputs) {
    for (const attr of ['autocomplete="off"', "data-1p-ignore", "data-bwignore", 'data-lpignore="true"', 'data-form-type="other"', 'spellcheck="false"', 'autocapitalize="none"']) {
      assert.ok(input.includes(attr), `${input} has ${attr}`);
    }
  }
  // Names that don't read as a login: some managers (iCloud Passwords) ignore every opt-out above.
  assert.match(inputs[0]!, /name="customer"/);
  assert.match(inputs[1]!, /name="secret" type="text" class="masked"/, "the password is masked by CSS, not type=password");
  for (const input of inputs) assert.doesNotMatch(input.replace(/autocomplete="off"/, ""), /user|login|e-?mail|account|pass|pwd|\bpin\b/i, input);
  const css = await (await fetch(`${ORIGINS.shop}/static/nordvik.css`)).text();
  assert.match(css, /\.masked \{ font-family: "Nordvik Dots", monospace; \}/);
});

test("every shop page reports its address to the presenter with a static script", async () => {
  const body = await (await fetch(login("vulnerable"))).text();
  assert.match(body, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:\d+">/);
  assert.match(body, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.doesNotMatch(body, /<script>(?!<\/script>)/, "no inline script");
  const js = await fetch(`${ORIGINS.shop}/static/frame.js`);
  assert.equal(js.status, 200);
  assert.match(await js.text(), /nordvik:location/);
});
