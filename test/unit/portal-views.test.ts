import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceNotFound, printPage } from "../../targets/portal/src/invoice.ts";
import type { InvoiceRow } from "../../targets/portal/src/invoice.ts";
import { accountPage } from "../../targets/portal/src/settings.ts";
import { createSessions } from "../../targets/portal/src/session.ts";
import { codePage, maskEmail } from "../../targets/portal/src/mfa.ts";
import { loginPage, notFoundPage } from "../../targets/portal/src/views.ts";

const invoice = (over: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id: 1,
  public_id: "6f1c2a1e-0000-4000-8000-000000000001",
  number: "NV-2021-0101",
  description: "Birch wood cutting board, Dala horse",
  amount_sek: 548,
  status: "paid",
  issued: new Date(2021, 8, 3),
  due: new Date(2021, 9, 3),
  customer_id: 2,
  full_name: "Erik Lund",
  city: "Uppsala",
  email: "erik.lund@nordvik.example",
  ...over,
});

test("printPage shows the invoice, who it is billed to and when it is due, and escapes the name", () => {
  const out = printPage(invoice());
  assert.match(out, /Invoice NV-2021-0101/);
  assert.match(out, /Billed to Erik Lund, Uppsala/);
  assert.match(out, /548 SEK/);
  assert.match(out, /2021-10-03/);
  assert.match(out, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.doesNotMatch(out, /<header/, "the print view has no header nav");
  const evil = printPage(invoice({ full_name: "<b>Erik</b>" }));
  assert.match(evil, /Billed to &lt;b&gt;Erik&lt;\/b&gt;, Uppsala/);
  assert.doesNotMatch(evil, /<b>Erik/);
});

test("invoiceNotFound is the same string for any nav with the same base", () => {
  const base = "/v/idor-invoice-id/fixed";
  const links = [{ href: `${base}/account`, label: "Account" }];
  const a = invoiceNotFound({ base, links, user: { username: "anna.berg", role: "customer" } });
  const b = invoiceNotFound({ base, links, user: { username: "erik.lund", role: "customer" } });
  const c = invoiceNotFound({ base, links });
  assert.equal(a, b);
  assert.equal(a, c);
  assert.match(a, /We couldn't find that invoice\./);
  assert.doesNotMatch(a, /anna\.berg|erik\.lund/);
});

test("accountPage with no parts shows the three sections and no form", () => {
  const out = accountPage(
    { base: "/v/csrf-get/vulnerable", user: { username: "erik.lund", role: "customer" } },
    { einvoiceEmail: "erik.lund@nordvik.example", refundIban: "SE00 1111 2222 3333 4444 5555", delegates: [], sharedWithMe: [] },
    {},
  );
  assert.match(out, /E-invoices go to erik\.lund@nordvik\.example/);
  assert.match(out, /Refunds go to SE00 1111 2222 3333 4444 5555/);
  assert.match(out, /People who can see your invoices: nobody/);
  assert.doesNotMatch(out, /<form(?![^>]*action="[^"]*logout")/, "no form but sign-out");
});

test("accountPage lists delegates and what is shared with you, and escapes them", () => {
  const out = accountPage(
    { base: "/x", user: { username: "anna.berg", role: "customer" } },
    { einvoiceEmail: "a@x", refundIban: "SE00", delegates: ["<i>lars</i>"], sharedWithMe: [{ owner: "erik.lund", fullName: "Erik Lund", invoices: 3 }] },
    { message: "Saved.", status: 200 },
  );
  assert.match(out, /People who can see your invoices: &lt;i&gt;lars&lt;\/i&gt;/);
  assert.match(out, /Erik Lund/);
  assert.match(out, /Saved\./);
});

test("the login page carries a hidden next with the escaped value", () => {
  const out = loginPage({ base: "/app" }, undefined, '"><script>x</script>');
  assert.match(out, /<input type="hidden" name="next" value="&quot;&gt;&lt;script&gt;x&lt;\/script&gt;">/);
  assert.match(loginPage({ base: "/app" }), /<input type="hidden" name="next" value="">/);
});

test("notFoundPage is a page in the portal's layout, linking to its base", () => {
  const out = notFoundPage({ base: "/v/nope/vulnerable" });
  assert.match(out, /<header class="bar">/);
  assert.match(out, /href="\/v\/nope\/vulnerable\/"/);
  assert.match(out, /We couldn't find that page\./);
});

test("a session carries its own 64-hex CSRF token", () => {
  const sessions = createSessions();
  const a = sessions.get(sessions.create({ id: 2, username: "erik.lund", role: "customer" }))!;
  const b = sessions.get(sessions.create({ id: 2, username: "erik.lund", role: "customer" }))!;
  assert.match(a.csrf, /^[0-9a-f]{64}$/);
  assert.notEqual(a.csrf, b.csrf);
});

test("ownInvoice: a failing owner lookup (only for the trace) still gives the 404, and notes the refusal", async () => {
  const { ownInvoice } = await import("../../targets/portal/src/invoice.ts");
  const events: Array<{ kind: string; detail: string }> = [];
  let calls = 0;
  const db = {
    query: async () => {
      calls++;
      if (calls === 1) return { rows: [] }; // the owner-filtered query: not this customer's
      throw new Error("connection lost"); // the advisory owner lookup
    },
  };
  const ctx = { db, trace: (e: { kind: string; detail: string }) => events.push(e), variant: "idor-invoice-id", mode: "fixed" } as unknown as Parameters<typeof ownInvoice>[0];
  assert.equal(await ownInvoice(ctx, { id: 1 }, 3), undefined);
  assert.equal(calls, 2);
  // It doesn't know whose invoice it was, so it says only that the lookup failed.
  assert.ok(events.some((e) => e.kind === "note" && e.detail === "owner check: invoice 1: could not look up the owner → refused"), JSON.stringify(events));
});

test("portal: <main> carries data-customer only when a page asks for it", async () => {
  const { html, portal } = await import("../../targets/portal/src/views.ts");
  assert.match(portal("Overview", { base: "/app" }, html`<h1>x</h1>`, { customer: 3 }), /<main data-customer="3"><h1>x<\/h1><\/main>/);
  assert.match(portal("Overview", { base: "/app" }, html`<h1>x</h1>`), /<main><h1>x<\/h1><\/main>/);
});

test("widget: a mode's load runs inside the script, which renders without HTML strings", async () => {
  const { widget } = await import("../../targets/portal/src/variants/idor-uuid-leak/overview.ts");
  const script = widget(`
    const mine = await getJson("api/invoices?status=open");
  `);
  assert.match(script, /^ {4}const mine = await getJson\("api\/invoices\?status=open"\);$/m);
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(script, /\.filter\(/, "the shared part never filters: only a mode's load may");
});

test("sameToken: only the exact token matches, and an empty one never does", async () => {
  const { sameToken } = await import("../../targets/portal/src/settings.ts");
  const token = "a".repeat(64);
  assert.equal(sameToken(token, token), true);
  assert.equal(sameToken("b".repeat(64), token), false);
  assert.equal(sameToken(token.slice(0, 63), token), false, "a shorter token, without timingSafeEqual throwing");
  assert.equal(sameToken(`${token}a`, token), false);
  // The same string length, a different byte length: the length check is on bytes, so no throw.
  const multibyte = `é${"a".repeat(63)}`;
  assert.equal(multibyte.length, token.length);
  assert.equal(sameToken(multibyte, token), false);
  assert.equal(sameToken(token, multibyte), false);
  assert.equal(sameToken("", ""), false);
  assert.equal(sameToken("", token), false);
});

test("codePage asks for the code, escapes the masked address, and has no form when form: false", () => {
  const nav = { base: "/v/mfa/vulnerable" };
  const out = codePage(nav, { masked: maskEmail("erik.lund@nordvik.example"), digits: 3 });
  assert.match(out, /Enter the 3-digit code we emailed to e•••@nordvik\.example\./);
  assert.match(out, /<form method="post" action="\/v\/mfa\/vulnerable\/login\/code"[^>]*autocomplete="off"/);
  assert.match(out, /name="code" [^>]*type="text" class="masked"/);
  assert.match(out, /maxlength="3"/);
  assert.doesNotMatch(out, /type="password"/);
  const evil = codePage(nav, { masked: '<b>"x"</b>', digits: 6, message: "That code is wrong." });
  assert.match(evil, /&lt;b&gt;&quot;x&quot;&lt;\/b&gt;/);
  assert.doesNotMatch(evil, /<b>/);
  assert.match(evil, /<p class="alert" role="alert">That code is wrong\.<\/p>/);
  const closed = codePage(nav, { masked: "e•••@nordvik.example", digits: 3, message: "Too many attempts.", form: false });
  assert.doesNotMatch(closed, /<form/);
  assert.doesNotMatch(closed, /type="hidden"/);
  assert.match(closed, /href="\/v\/mfa\/vulnerable\/login"/);
});

test("maskEmail keeps the first letter and the domain", () => {
  assert.equal(maskEmail("anna.berg@nordvik.example"), "a•••@nordvik.example");
  assert.equal(maskEmail("x"), "•••");
});
