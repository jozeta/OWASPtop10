import { test } from "node:test";
import assert from "node:assert/strict";
import type { Response } from "express";
import { strictCsp } from "../../targets/shop/src/csp.ts";
import { setSessionCookie } from "../../targets/shop/src/session.ts";
import { FEATURED, Safe, customersPage, dashboardPage, giftcardPage, loginPage, ordersPage, productCards, productPage, searchPage, storesPage, supportInboxPage, supportPage, trackPage } from "../../targets/shop/src/views.ts";

const nav = { base: "/v/x/vulnerable", links: [{ href: "/v/x/vulnerable/track", label: "Track order" }] };
const admin = { username: "admin", role: "admin" };

test("the back office pages render the lesson's links from nav.links", () => {
  const stats = { revenue: 1, orders: 0, customers: 0, open: 0 };
  for (const out of [
    dashboardPage(nav, admin, stats, []),
    ordersPage(nav, admin, []),
    customersPage(nav, admin, []),
  ]) {
    assert.match(out, /<a href="\/v\/x\/vulnerable\/track">Track order<\/a>/);
  }
  assert.doesNotMatch(dashboardPage({ base: "/v/x/vulnerable" }, admin, stats, []), /Track order/);
});

test("trackPage: a generic failure is a sentence, a database error keeps its detail", () => {
  const generic = trackPage(nav, "10014", { kind: "error", shown: "Please try again.", generic: true });
  assert.match(generic, /We couldn't look up that order\. Please try again\./);
  const detail = trackPage(nav, "10014", { kind: "error", shown: "XPATH syntax error: 'x'" });
  assert.match(detail, /We couldn't look up that order: XPATH syntax error/);
});

test("productCards truncates a long name with its full value in title, and says 'Showing 6 of N'", () => {
  const long = "x".repeat(300);
  const rows = Array.from({ length: FEATURED + 4 }, (_, i) => ({ name: i === 0 ? long : `n${i}`, price_sek: 1 }));
  const out = productCards(rows).toString();
  assert.match(out, new RegExp(`<h2 title="${long}">${long}</h2>`));
  assert.match(out, new RegExp(`Showing ${FEATURED} of ${FEATURED + 4}`));
  assert.doesNotMatch(productCards(rows.slice(0, FEATURED)).toString(), /Showing/);
});

test("productCards escapes the title attribute", () => {
  const out = productCards([{ name: `"><script>alert(1)</script>`, price_sek: 1 }]).toString();
  assert.doesNotMatch(out, /<script>/);
});

test("loginPage renders a notice above the form", () => {
  const out = loginPage({ base: "/v/x/vulnerable" }, undefined, new Safe("<b>x</b>"));
  assert.ok(out.includes('<p class="notice" role="status"><b>x</b>'));
  assert.ok(out.indexOf('class="notice"') < out.indexOf("<form"));
  assert.doesNotMatch(loginPage({ base: "" }), /class="notice"/);
});

test("loginPage shows a notice in place of the tagline, so the page still fits the pane", () => {
  assert.match(loginPage({ base: "" }), /Track your orders/);
  assert.doesNotMatch(loginPage({ base: "" }, undefined, new Safe("Signed out.")), /Track your orders/);
  // Notice and alert together: the app never renders this page (the sign-in form posts without a
  // msg), so this only pins that the view itself copes with both.
  const failed = loginPage({ base: "" }, "Invalid username or password.", new Safe("Signed out."));
  assert.match(failed, /class="notice"/);
  assert.match(failed, /role="alert">Invalid username or password\./);
});

test("giftcardPage puts the recipient before the note", () => {
  const out = giftcardPage({ base: "/v/x/vulnerable" }, { to: new Safe("Ann"), note: new Safe("Hi"), amount: "500 SEK" });
  assert.ok(out.indexOf('class="gift-to"') > -1);
  assert.ok(out.indexOf('class="gift-to"') < out.indexOf('class="gift-note"'));
  assert.match(out, /class="gift-amount"/);
});

test("giftcardPage has a quiet form for the recipient, the message and the three amounts", () => {
  const out = giftcardPage({ base: "/v/x/vulnerable" });
  assert.match(out, /<form method="get" action="\/v\/x\/vulnerable\/giftcard"/);
  assert.match(out, /name="to" maxlength="40" autocomplete="off"/);
  assert.match(out, /name="note" maxlength="300" autocomplete="off"/);
  assert.deepEqual([...out.matchAll(/<option value="(\d+)">/g)].map((m) => m[1]), ["250", "500", "1000"]);
  assert.doesNotMatch(out, /class="gift-card"/);
});

test("the XSS pages render their parts and escape the rest", () => {
  const nav = { base: "/v/x/vulnerable" };
  const product = { name: "Wool", price_sek: 1, description: "d" };
  const p = productPage(nav, product, [new Safe('<p class="review">ok</p>')]);
  assert.ok(p.indexOf('class="stock"') < p.indexOf('class="review"'));
  assert.match(p, /In stock, ships in 2–3 days/);
  assert.match(p, /name="nickname"[^>]*maxlength="24"/);
  assert.match(storesPage(nav, "/static/stores.js"), /<script src="\/static\/stores\.js" defer><\/script>/);
  assert.match(supportPage(nav, "Thanks, we'll get back to you within a day."), /Thanks, we&#39;ll get back/);
  const inbox = supportInboxPage(nav, { username: "admin", role: "admin" }, [{ topic: "Order", order: "10014", when: "2026-11-27", body: new Safe("hello") }]);
  assert.match(inbox, /hello/);
  const s = searchPage(nav, `"><b>`, new Safe(""), { heading: new Safe("<h1>H</h1>"), script: new Safe("<i>S</i>") });
  assert.match(s, /value="&quot;&gt;&lt;b&gt;"/);
  assert.match(s, /<h1>H<\/h1>/);
});

test("strictCsp allows only the shop's own scripts and the presenter as frame parent", () => {
  const csp = strictCsp("http://127.0.0.1:8080");
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors http:\/\/127\.0\.0\.1:8080/);
});

test("setSessionCookie is HttpOnly unless a lesson turns it off", () => {
  const seen: string[] = [];
  const res = { cookie: (_n: string, _v: string, o: Record<string, unknown>) => seen.push(JSON.stringify(o)) } as unknown as Response;
  setSessionCookie(res, "/v/x/", "t");
  setSessionCookie(res, "/v/x/", "t", { httpOnly: false });
  assert.match(seen[0]!, /"httpOnly":true/);
  assert.match(seen[1]!, /"httpOnly":false/);
});
