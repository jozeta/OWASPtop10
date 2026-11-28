import { test } from "node:test";
import assert from "node:assert/strict";
import { FEATURED, customersPage, dashboardPage, ordersPage, productCards, trackPage } from "../../targets/shop/src/views.ts";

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
