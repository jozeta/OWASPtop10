import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptAttackerLocation, acceptLocation, acceptMessage, fallbackAddress, modePrefix, MAX_ADDRESS } from "../../presenter/client/victim-address.ts";

const ORIGIN = "http://127.0.0.1:8081";
const PREFIX = `${ORIGIN}/v/sqli-auth-bypass/vulnerable/`;
const msg = (href: unknown, type: unknown = "nordvik:location") => ({ type, href });

test("the mode prefix is the frame's /v/<variant>/<mode>/ path on its origin", () => {
  assert.equal(modePrefix(`${ORIGIN}/v/sqli-auth-bypass/vulnerable/login`, ORIGIN), PREFIX);
  assert.equal(modePrefix(`${ORIGIN}/v/sqli-auth-bypass/fixed/admin/orders`, ORIGIN), `${ORIGIN}/v/sqli-auth-bypass/fixed/`);
  assert.equal(modePrefix("http://evil.example/v/a/b/c", ORIGIN), null);
  assert.equal(modePrefix(`${ORIGIN}/static/x`, ORIGIN), null);
});

test("an address in the current mode is accepted", () => {
  assert.equal(acceptLocation(msg(`${PREFIX}admin`), PREFIX), `${PREFIX}admin`);
  assert.equal(acceptLocation(msg(PREFIX), PREFIX), PREFIX);
});

test("anything else is refused, including a late report from the previous mode", () => {
  const refused: unknown[] = [
    null,
    "nordvik:location",
    msg(`${PREFIX}x`, "other"),
    msg(42),
    msg(`${ORIGIN}/v/sqli-auth-bypass/fixed/login`), // the old document, after the switch
    msg(`${ORIGIN}/`),
    msg("http://127.0.0.1:80810/v/sqli-auth-bypass/vulnerable/x"), // a lookalike port
    msg("http://evil.example/v/x"),
    msg(`javascript:alert(1)//${PREFIX}`),
    msg(`${PREFIX}${"a".repeat(MAX_ADDRESS)}`),
    msg(`${PREFIX}x\ny`),
  ];
  for (const m of refused) assert.equal(acceptLocation(m, PREFIX), null, JSON.stringify(m));
});

test("the limit is 2048 characters", () => {
  assert.equal(MAX_ADDRESS, 2048);
  const longest = `${PREFIX}${"a".repeat(MAX_ADDRESS - PREFIX.length)}`;
  assert.equal(longest.length, MAX_ADDRESS);
  assert.equal(acceptLocation(msg(longest), PREFIX), longest);
});

// The attacker's pages (A01): the frame may show the collector's /csrf/ and /phish/ pages too. Their
// reports must come from the frame's data-attacker-origin and name a page in the current mode.
const COLLECTOR = "http://127.0.0.1:8091";
const ctx = (mode: string, src = `${ORIGIN}/v/sqli-auth-bypass/${mode}/login`) => ({ origin: ORIGIN, attackerOrigin: COLLECTOR, src, variant: "sqli-auth-bypass", mode });

test("a collector report for an attacker page in the current mode is accepted", () => {
  const href = `${COLLECTOR}/csrf/refund/naive`;
  assert.equal(acceptMessage(COLLECTOR, msg(href), ctx("naive", href)), href);
  assert.equal(acceptMessage(COLLECTOR, msg(`${href}?a=1#b`), ctx("naive")), `${href}?a=1#b`);
  assert.equal(acceptMessage(COLLECTOR, msg(`${COLLECTOR}/phish/portal/naive`), ctx("naive")), `${COLLECTOR}/phish/portal/naive`);
  assert.equal(acceptAttackerLocation(msg(href), COLLECTOR, "naive"), href);
  // D2: the out-of-band callbacks page reports like the other attacker pages.
  assert.equal(acceptMessage(COLLECTOR, msg(`${COLLECTOR}/loot/oob/naive`), ctx("naive")), `${COLLECTOR}/loot/oob/naive`);
});

test("only the listed attacker pages are accepted, not any name of an attacker kind", () => {
  for (const href of [`${COLLECTOR}/loot/x/naive`, `${COLLECTOR}/loot/oobx/naive`, `${COLLECTOR}/csrf/nosuchpage/naive`, `${COLLECTOR}/phish/other/naive`]) {
    assert.equal(acceptAttackerLocation(msg(href), COLLECTOR, "naive"), null, href);
  }
});

test("a collector report is refused when the current mode is empty or not a plain word", () => {
  // With mode "" the page pattern would end in "/": `/csrf/refund/` must not pass.
  assert.equal(acceptAttackerLocation(msg(`${COLLECTOR}/csrf/refund/`), COLLECTOR, ""), null);
  assert.equal(acceptAttackerLocation(msg(`${COLLECTOR}/csrf/refund/a/b`), COLLECTOR, "a/b"), null);
  assert.equal(acceptAttackerLocation(msg(`${COLLECTOR}/csrf/refund/NAIVE`), COLLECTOR, "NAIVE"), null);
  assert.equal(acceptAttackerLocation(msg(`${COLLECTOR}/csrf/refund/${"a".repeat(21)}`), COLLECTOR, "a".repeat(21)), null);
});

test("a collector report for another mode, the loot page or anything else is refused", () => {
  // The same page, but the presenter is in another mode now.
  assert.equal(acceptMessage(COLLECTOR, msg(`${COLLECTOR}/csrf/refund/naive`), ctx("vulnerable")), null);
  for (const href of [
    `${COLLECTOR}/`,
    `${COLLECTOR}/log.txt`,
    `${COLLECTOR}/pages/frame.js`,
    `${COLLECTOR}/csrf/refund/naive/x`,
    `${COLLECTOR}/csrf/../naive`,
    `${COLLECTOR}/loot/refund/naive`,
    `${COLLECTOR}/csrf/Refund/naive`,
    `${COLLECTOR}/csrf/refund/naivex`,
    `${COLLECTOR}0/csrf/refund/naive`,
    `${COLLECTOR}@evil.example/csrf/refund/naive`,
    `http://evil.example/csrf/refund/naive`,
    `${COLLECTOR}/csrf/refund/naive?x\ny`,
    `${COLLECTOR}/csrf/refund/naive?${"a".repeat(MAX_ADDRESS)}`,
  ]) {
    assert.equal(acceptMessage(COLLECTOR, msg(href), ctx("naive")), null, href);
  }
  assert.equal(acceptMessage(COLLECTOR, msg(`${COLLECTOR}/csrf/refund/naive`, "other"), ctx("naive")), null);
  // A collector page can't claim a target address, and a target can't claim a collector page.
  assert.equal(acceptMessage(COLLECTOR, msg(`${ORIGIN}/v/sqli-auth-bypass/naive/login`), ctx("naive")), null);
  assert.equal(acceptMessage(ORIGIN, msg(`${COLLECTOR}/csrf/refund/naive`), ctx("naive")), null);
  // Any other origin is refused outright; without an attacker origin, collector reports are too.
  assert.equal(acceptMessage("http://evil.example", msg(`${COLLECTOR}/csrf/refund/naive`), ctx("naive")), null);
  assert.equal(acceptMessage(COLLECTOR, msg(`${COLLECTOR}/csrf/refund/naive`), { ...ctx("naive"), attackerOrigin: undefined }), null);
  assert.equal(acceptMessage("", msg(`${COLLECTOR}/csrf/refund/naive`), { ...ctx("naive"), attackerOrigin: "" }), null);
});

test("the target's rules are unchanged through acceptMessage", () => {
  const c = ctx("vulnerable", `${PREFIX}login`);
  assert.equal(acceptMessage(ORIGIN, msg(`${PREFIX}admin`), c), `${PREFIX}admin`);
  assert.equal(acceptMessage(ORIGIN, msg(`${ORIGIN}/v/sqli-auth-bypass/fixed/login`), c), null);
  assert.equal(acceptMessage(ORIGIN, msg(`${PREFIX}admin`), { ...c, src: "http://evil.example/v/sqli-auth-bypass/vulnerable/" }), null);
});

test("a frame sent to an attacker page that lands back on the target reports under the lesson's own mode", () => {
  // The decoy posts to the target, or the phishing form redirects there: the frame's src is still the
  // collector's page, so the prefix comes from the lesson's variant and the current mode.
  const c = ctx("vulnerable", `${COLLECTOR}/csrf/refund/vulnerable`);
  assert.equal(acceptMessage(ORIGIN, msg(`${PREFIX}admin`), c), `${PREFIX}admin`);
  assert.equal(acceptMessage(ORIGIN, msg(`${ORIGIN}/v/sqli-auth-bypass/fixed/admin`), c), null);
  assert.equal(acceptMessage(ORIGIN, msg(`${ORIGIN}/v/other-lesson/vulnerable/admin`), c), null);
  assert.equal(acceptMessage(ORIGIN, msg(`${ORIGIN}/`), c), null);
  // Only when the src is the collector's: any other src without a prefix still accepts nothing.
  assert.equal(acceptMessage(ORIGIN, msg(`${PREFIX}admin`), { ...c, src: "about:blank" }), null);
  assert.equal(acceptMessage(ORIGIN, msg(`${PREFIX}admin`), { ...c, attackerOrigin: undefined }), null);
  // A variant or mode that isn't a plain name builds no prefix.
  assert.equal(acceptMessage(ORIGIN, msg(`${PREFIX}admin`), { ...c, variant: "" }), null);
  assert.equal(acceptMessage(ORIGIN, msg(`${ORIGIN}/v/a/b/vulnerable/x`), { ...c, variant: "a/b" }), null);
});

test("CR7: without a report the bar shows the host of the last reported address, not the src's", () => {
  const PORTAL = "http://127.0.0.1:8082";
  const COLLECTOR = "http://127.0.0.1:8091";
  const src = `${PORTAL}/v/open-redirect/vulnerable/login?next=http://127.0.0.1:8091/phish/portal/vulnerable`;
  // The sign-in's redirect took the frame to the look-alike, which reported; a later page didn't.
  assert.equal(fallbackAddress(`${COLLECTOR}/phish/portal/vulnerable`, src, PORTAL, COLLECTOR), `${COLLECTOR}/…`);
  // The look-alike's 303 back to the portal, which reported.
  assert.equal(fallbackAddress(`${PORTAL}/v/open-redirect/vulnerable/invoices`, `${COLLECTOR}/phish/portal/vulnerable`, PORTAL, COLLECTOR), `${PORTAL}/…`);
  // Before any report: the src's host.
  assert.equal(fallbackAddress(null, src, PORTAL, COLLECTOR), `${PORTAL}/…`);
  assert.equal(fallbackAddress(null, `${COLLECTOR}/csrf/refund/naive`, PORTAL, COLLECTOR), `${COLLECTOR}/…`);
  assert.equal(fallbackAddress(null, `${COLLECTOR}/csrf/refund/naive`, PORTAL), `${PORTAL}/…`);
  assert.equal(fallbackAddress("not a url", src, PORTAL, COLLECTOR), `${PORTAL}/…`);
});

// Fjordpost Mail (D1): a victim-mail fence opens the mailbox in the Victim pane. The mail app is not
// per mode, so any address on the mail origin counts, but only from the mail origin.
const MAIL = "http://127.0.0.1:8092";
const mailCtx = (src = `${MAIL}/login?address=anna.berg%40nordvik.example`) => ({ ...ctx("vulnerable", src), mailOrigin: MAIL });

test("a mail report from the mail origin is accepted for any path on it", () => {
  for (const href of [`${MAIL}/`, `${MAIL}/login?address=anna.berg%40nordvik.example`, `${MAIL}/login`]) {
    assert.equal(acceptMessage(MAIL, msg(href), mailCtx()), href, href);
  }
  // Also while the frame's src is still a target page (the mailbox was opened from a link in it).
  assert.equal(acceptMessage(MAIL, msg(`${MAIL}/`), mailCtx(`${PREFIX}login`)), `${MAIL}/`);
});

test("mail reports are accepted from the mail origin only, and name only the mail origin", () => {
  // Another origin can't claim a mail address, and the mail origin can't claim another's.
  assert.equal(acceptMessage(ORIGIN, msg(`${MAIL}/`), mailCtx()), null);
  assert.equal(acceptMessage(COLLECTOR, msg(`${MAIL}/`), mailCtx()), null);
  assert.equal(acceptMessage("http://evil.example", msg(`${MAIL}/`), mailCtx()), null);
  assert.equal(acceptMessage(MAIL, msg(`${PREFIX}admin`), mailCtx()), null);
  assert.equal(acceptMessage(MAIL, msg(`${COLLECTOR}/csrf/refund/vulnerable`), mailCtx()), null);
  for (const href of [MAIL, `${MAIL}0/`, `${MAIL}@evil.example/`, `${MAIL}/x\ny`, `${MAIL}/${"a".repeat(MAX_ADDRESS)}`]) {
    assert.equal(acceptMessage(MAIL, msg(href), mailCtx()), null, href);
  }
  assert.equal(acceptMessage(MAIL, msg(`${MAIL}/`, "other"), mailCtx()), null);
  // Without a mail origin on the frame, nothing from it is accepted.
  assert.equal(acceptMessage(MAIL, msg(`${MAIL}/`), { ...mailCtx(), mailOrigin: undefined }), null);
  assert.equal(acceptMessage("", msg(`${MAIL}/`), { ...mailCtx(), mailOrigin: "" }), null);
  // The target's rules are unchanged with a mail origin present.
  assert.equal(acceptMessage(ORIGIN, msg(`${ORIGIN}/v/sqli-auth-bypass/fixed/login`), mailCtx(`${PREFIX}login`)), null);
});

test("without a report, a mail page shows the mail host", () => {
  assert.equal(fallbackAddress(null, `${MAIL}/login?address=x`, ORIGIN, COLLECTOR, MAIL), `${MAIL}/…`);
  assert.equal(fallbackAddress(`${MAIL}/`, `${PREFIX}login`, ORIGIN, COLLECTOR, MAIL), `${MAIL}/…`);
  assert.equal(fallbackAddress(null, `${PREFIX}login`, ORIGIN, COLLECTOR, MAIL), `${ORIGIN}/…`);
});
