import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../mail/src/store.ts";
import { MAILBOXES } from "../../mail/src/mailboxes.ts";
import { inboxPage, loginPage } from "../../mail/src/views.ts";

const ANNA = "anna.berg@nordvik.example";
const mail = (subject: string, to = ANNA) => ({ from: "no-reply@nordvik.example", to, subject, text: `Body of ${subject}` });

test("there is one mailbox per portal customer, each with its own demo secret", () => {
  assert.deepEqual(MAILBOXES, {
    "admin@nordvik.example": "admin-mail-demo-only", // secret-scan:allow
    "erik.lund@nordvik.example": "erik-mail-demo-only", // secret-scan:allow
    "anna.berg@nordvik.example": "anna-mail-demo-only", // secret-scan:allow
    "sofia.nyman@nordvik.example": "sofia-mail-demo-only", // secret-scan:allow
    "lars.holm@nordvik.example": "lars-mail-demo-only", // secret-scan:allow
  });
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
  const pages = [loginPage(ANNA), inboxPage(ANNA, [], 8082)];
  for (const p of pages) {
    const forms = p.match(/<form\b[^>]*>/g) ?? [];
    assert.ok(forms.length > 0);
    for (const f of forms) assert.match(f, /autocomplete="off"/, f);
  }
});
