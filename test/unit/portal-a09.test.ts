// A09 on the portal (P-F22): secrets-in-logs' three `requestLine`s, each called with the requests the lesson makes (the
// sign-in, the reset request, the reset link, a signed-in page) and with hostile values, and the plumbing's own pieces
// (what it reads off a request). The routes, the viewer and the bot are the stack tier's
// (test/stack/a09-secrets-in-logs.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { LoggedRequest } from "../../targets/portal/src/variants/secrets-in-logs/logger.ts";
import { formOf, loggedCustomer, skipped } from "../../targets/portal/src/variants/secrets-in-logs/logger.ts";
import { requestLine as vulnerable } from "../../targets/portal/src/variants/secrets-in-logs/vulnerable.ts";
import { requestLine as naive } from "../../targets/portal/src/variants/secrets-in-logs/naive.ts";
import { requestLine as fixedLine } from "../../targets/portal/src/variants/secrets-in-logs/fixed.ts";

const TOKEN = "3f".repeat(32);
/** Erik's sign-in as his browser posts it: the form's hidden `next` first (P-F4). */
const SIGN_IN: LoggedRequest = { method: "POST", url: "/login", path: "/login", status: 303, body: { next: "invoices", customer: "erik.lund", secret: "lingonberry-2021" } }; // secret-scan:allow
const ASK: LoggedRequest = { method: "POST", url: "/reset", path: "/reset", status: 200, body: { customer: "erik.lund" } };
const LINK: LoggedRequest = { method: "GET", url: `/reset/choose?token=${TOKEN}`, path: "/reset/choose", status: 200, body: {} };
const CHOOSE: LoggedRequest = { method: "POST", url: "/reset/choose", path: "/reset/choose", status: 200, body: { token: TOKEN, secret: "new-pass-1" } };
const INVOICES: LoggedRequest = { method: "GET", url: "/invoices", path: "/invoices", status: 200, body: {}, customer: "erik.lund" };
/** Fixed's view of a request: the customer as the plumbing hands it over (the session's, else the form's). */
const fixed = (r: LoggedRequest): string => {
  const customer = loggedCustomer(r.customer, r.body);
  const rest: LoggedRequest = { method: r.method, url: r.url, path: r.path, status: r.status, body: r.body };
  const line = fixedLine(customer === undefined ? rest : { ...rest, customer });
  assert.ok(line !== null, "Fixed writes a line for every request");
  return line;
};

test("Vulnerable writes the full URL and the whole form body: the password and the token", () => {
  assert.equal(vulnerable(SIGN_IN), "POST /login 303 next=invoices&customer=erik.lund&secret=lingonberry-2021");
  assert.equal(vulnerable(ASK), "POST /reset 200 customer=erik.lund");
  assert.equal(vulnerable(LINK), `GET /reset/choose?token=${TOKEN} 200`);
  assert.equal(vulnerable(CHOOSE), `POST /reset/choose 200 token=${TOKEN}&secret=new-pass-1`);
  assert.equal(vulnerable(INVOICES), "GET /invoices 200");
});

test("Naive masks password and secret in the body, and keeps the URL's query (the reset link's token)", () => {
  assert.equal(naive(SIGN_IN), "POST /login 303 next=invoices&customer=erik.lund&secret=***");
  assert.equal(naive({ ...SIGN_IN, body: { password: "x", customer: "a" } }), "POST /login 303 password=***&customer=a");
  assert.equal(naive(LINK), `GET /reset/choose?token=${TOKEN} 200`);
  // The token in a form body is no password field either.
  assert.equal(naive(CHOOSE), `POST /reset/choose 200 token=${TOKEN}&secret=***`);
  assert.equal(naive(INVOICES), "GET /invoices 200");
});

test("Fixed writes an allowlist: method, the route without its query, status and the customer", () => {
  assert.equal(fixed(SIGN_IN), "POST /login 303 customer=erik.lund");
  assert.equal(fixed(ASK), "POST /reset 200 customer=erik.lund");
  assert.equal(fixed(LINK), "GET /reset/choose 200 customer=-");
  assert.equal(fixed(CHOOSE), "POST /reset/choose 200 customer=-");
  assert.equal(fixed(INVOICES), "GET /invoices 200 customer=erik.lund");
  for (const r of [SIGN_IN, ASK, LINK, CHOOSE, INVOICES]) {
    const line = fixed(r);
    assert.ok(!line.includes("lingonberry"), line);
    assert.ok(!line.includes(TOKEN), line);
    assert.ok(!/secret=|token=/.test(line), line);
  }
});

test("Fixed: an untrusted value is one quoted, capped word, so it can't pass for another field or another customer", () => {
  // A customer name typed into the form with spaces and a field of its own: quoted, the real fields stay in front.
  assert.equal(fixed({ ...SIGN_IN, status: 200, body: { customer: "x 303 customer=admin" } }), 'POST /login 200 customer="x 303 customer=admin"');
  assert.equal(fixed({ ...SIGN_IN, body: { customer: 'a"b' } }), 'POST /login 303 customer="a\\"b"');
  // "-" is how Fixed writes "nobody": a customer typed as "-" is quoted, so the two never look alike.
  assert.equal(fixed({ ...SIGN_IN, body: { customer: "-" } }), 'POST /login 303 customer="-"');
  assert.equal(fixed({ ...SIGN_IN, body: { customer: "" } }), "POST /login 303 customer=-");
  // Markup and control characters: quoted text (the store escapes controls again; the viewer escapes markup).
  assert.equal(fixed({ ...SIGN_IN, body: { customer: "<img src=x onerror=alert(1)>" } }), 'POST /login 303 customer="<img src=x onerror=alert(1)>"');
  assert.equal(fixed({ ...SIGN_IN, body: { customer: "a\nb" } }), 'POST /login 303 customer="a\\nb"');
  // A long value is cut before it is quoted.
  const long = fixed({ ...SIGN_IN, body: { customer: "e".repeat(3000) } });
  assert.equal(long, `POST /login 303 customer="${"e".repeat(64)}"`);
  // An odd path is quoted and cut too.
  assert.equal(fixed({ ...LINK, path: `/${"a".repeat(300)}` }), `GET "/${"a".repeat(199)}" 200 customer=-`);
  assert.equal(fixed({ ...LINK, path: "/a%20b" }), "GET /a%20b 200 customer=-");
});

test("the plumbing: the form body as strings only, the customer (session first, else the form's), and what it never logs", () => {
  assert.deepEqual(formOf({ next: "invoices", customer: "erik.lund", list: ["a", "b"], n: 1 }), { next: "invoices", customer: "erik.lund" });
  assert.deepEqual(formOf(undefined), {});
  assert.deepEqual(formOf("text"), {});
  assert.equal(loggedCustomer("erik.lund", { customer: "anna.berg" }), "erik.lund");
  assert.equal(loggedCustomer(undefined, { customer: "anna.berg" }), "anna.berg");
  assert.equal(loggedCustomer(undefined, { customer: "" }), undefined);
  assert.equal(loggedCustomer(undefined, {}), undefined);
  for (const p of ["/ops/logs", "/ops", "/ops/x"]) assert.equal(skipped(p), true, p);
  for (const p of ["/login", "/operations", "/reset/choose", "/"]) assert.equal(skipped(p), false, p);
});
