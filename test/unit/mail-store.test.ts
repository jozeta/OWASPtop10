import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../mail/src/store.ts";
import { MAILBOXES } from "../../mail/src/mailboxes.ts";
import { inboxPage, loginPage } from "../../mail/src/views.ts";
import { MAILBOX_ADDRESSES } from "../../packages/trace/src/mailboxes.ts";

const ANNA = "anna.berg@nordvik.example";
const PRESENTER = "http://127.0.0.1:8080";
const mail = (subject: string, to = ANNA) => ({ from: "no-reply@nordvik.example", to, subject, text: `Body of ${subject}` });

test("there is one mailbox per portal customer, each with its own demo secret", () => {
  assert.deepEqual(MAILBOXES, {
    "admin@nordvik.example": "postmaster-Fjord-19", // secret-scan:allow
    "erik.lund@nordvik.example": "kanelbulle-88", // secret-scan:allow
    "anna.berg@nordvik.example": "lingon-sylt-12", // secret-scan:allow
    "sofia.nyman@nordvik.example": "skargard-sol-3", // secret-scan:allow
    "lars.holm@nordvik.example": "hamnkrog-41", // secret-scan:allow
  });
});

test("the mailboxes are exactly the addresses a victim-mail fence may name", () => {
  assert.deepEqual(Object.keys(MAILBOXES).sort(), [...MAILBOX_ADDRESSES].sort());
});

test("the inbox lists the newest message first, with an id and the time it arrived", () => {
  const store = createStore();
  const now = mock.method(Date, "now", () => 1000);
  try {
    const first = store.add(mail("first"));
    now.mock.mockImplementation(() => 2000);
    store.add(mail("second"));
    assert.ok(first && typeof first.id === "string" && first.id.length >= 16, "an opaque id");
    assert.equal(first.at, 1000);
  } finally {
    now.mock.restore();
  }
  assert.deepEqual(store.inbox(ANNA).map((m) => [m.subject, m.at]), [["second", 2000], ["first", 1000]]);
  assert.deepEqual(store.inbox(ANNA, 1).map((m) => m.subject), ["second"], "limit");
});

test("two messages with the same time keep their arrival order: the later one is listed first", () => {
  const store = createStore();
  const now = mock.method(Date, "now", () => 5000);
  try {
    for (const s of ["a", "b", "c"]) store.add(mail(s));
  } finally {
    now.mock.restore();
  }
  assert.deepEqual(store.inbox(ANNA).map((m) => m.subject), ["c", "b", "a"]);
});

test("each mailbox keeps at most 50 messages, dropping the oldest", () => {
  const store = createStore();
  for (let i = 1; i <= 60; i++) store.add(mail(`m${i}`));
  const inbox = store.inbox(ANNA, 1000);
  assert.equal(inbox.length, 50);
  assert.equal(inbox[0]?.subject, "m60");
  assert.equal(inbox.at(-1)?.subject, "m11");
  assert.equal(createStore(3).inbox(ANNA).length, 0, "an empty mailbox");
});

test("mail to an unknown recipient is dropped, and mailboxes are separate", () => {
  const store = createStore();
  assert.equal(store.add(mail("lost", "nobody@nordvik.example")), undefined);
  assert.deepEqual(store.inbox("nobody@nordvik.example"), []);
  store.add(mail("for erik", "erik.lund@nordvik.example"));
  assert.deepEqual(store.inbox(ANNA), [], "Anna does not see Erik's mail");
  assert.deepEqual(store.inbox("erik.lund@nordvik.example").map((m) => m.subject), ["for erik"]);
  // Addresses are matched without regard to case or surrounding spaces.
  assert.ok(store.add(mail("case", " Anna.Berg@Nordvik.Example ")));
  assert.deepEqual(store.inbox("ANNA.BERG@nordvik.example").map((m) => m.subject), ["case"]);
});

test("every form of the mail pages has autocomplete=\"off\" (CR6)", () => {
  const pages = [loginPage(PRESENTER, ANNA), inboxPage(PRESENTER, ANNA, [], 8082)];
  for (const p of pages) {
    const forms = p.match(/<form\b[^>]*>/g) ?? [];
    assert.ok(forms.length > 0);
    for (const f of forms) assert.match(f, /autocomplete="off"/, f);
  }
});

test("every mail page tells the presenter where it is: data-presenter-origin and /static/frame.js", () => {
  for (const p of [loginPage(PRESENTER, ANNA), loginPage(PRESENTER, ANNA, "Wrong address or password."), inboxPage(PRESENTER, ANNA, [], 8082)]) {
    assert.match(p, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:8080">/);
    assert.match(p, /<script src="\/static\/frame\.js" defer><\/script>/);
  }
  // The origin is an attribute value: escaped like any other.
  assert.ok(loginPage('x"><script>', ANNA).includes('data-presenter-origin="x&quot;&gt;&lt;script&gt;"'));
});

test("the sign-in keeps the quiet inputs and the masked text password", () => {
  const p = loginPage(PRESENTER, ANNA);
  for (const name of ["address", "secret"]) {
    const input = new RegExp(`<input name="${name}"[^>]*>`).exec(p)?.[0] ?? "";
    for (const attr of ['autocomplete="off"', "data-1p-ignore", "data-bwignore", 'data-lpignore="true"', 'data-form-type="other"', 'spellcheck="false"']) assert.ok(input.includes(attr), `${name}: ${attr}`);
  }
  assert.match(p, /<input name="secret" type="text" class="masked"/);
  assert.doesNotMatch(p, /type="password"/);
});
