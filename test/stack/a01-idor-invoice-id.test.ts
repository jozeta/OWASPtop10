// A01 idor-invoice-id: "My invoices" links each invoice to `invoices/<id>`, and the page loads the
// invoice by that id without asking whose it is. The naive fix checks the owner on the page but not
// in the Print view; the fixed portal checks it in the one loader every route uses.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSignIn, resetA01Portal, traceCursor } from "./helpers.ts";

const ID = "idor-invoice-id";
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");

beforeEach(resetA01Portal);
afterEach(closeTraceCursors);

const ANNAS = /Billed to Anna Berg, Malmo/;
const ERIKS = /Billed to Erik Lund, Uppsala/;
const NOT_FOUND = /We couldn&#39;t find that invoice\.|We couldn't find that invoice\./;

test("vulnerable: Anna opens Erik's invoice by changing the id", async () => {
  const cookie = await anna("vulnerable");
  const list = await getPage(`${base("vulnerable")}/invoices`, cookie);
  assert.equal(list.status, 200);
  assert.match(list.text, /<a href="invoices\/4">NV-2021-0102<\/a>/, "My invoices links each invoice by its id");

  const own = await getPage(`${base("vulnerable")}/invoices/4`, cookie);
  assert.equal(own.status, 200);
  assert.match(own.text, /Invoice NV-2021-0102/);
  assert.match(own.text, ANNAS);
  assert.match(own.text, new RegExp(`<a href="/v/${ID}/vulnerable/invoices/4/print">Print</a>`));

  const eriks = await getPage(`${base("vulnerable")}/invoices/1`, cookie);
  assert.equal(eriks.status, 200);
  assert.match(eriks.text, /Invoice NV-2021-0101/);
  assert.match(eriks.text, ERIKS);
  // A signed-in page of the portal (the header's own links), not an error page.
  assert.match(eriks.text, /<a href="\/v\/idor-invoice-id\/vulnerable\/invoices">My invoices<\/a>/);

  const print = await getPage(`${base("vulnerable")}/invoices/1/print`, cookie);
  assert.equal(print.status, 200);
  assert.match(print.text, /<main class="print">/);
  assert.match(print.text, ERIKS);
});

test("naive: the invoice page checks the owner, the print view doesn't", async () => {
  const cookie = await anna("naive");
  const own = await getPage(`${base("naive")}/invoices/4`, cookie);
  assert.equal(own.status, 200);
  assert.match(own.text, ANNAS);
  const ownPrint = await getPage(`${base("naive")}/invoices/4/print`, cookie);
  assert.equal(ownPrint.status, 200);
  assert.match(ownPrint.text, ANNAS);

  const page = await getPage(`${base("naive")}/invoices/1`, cookie);
  assert.equal(page.status, 404);
  assert.match(page.text, NOT_FOUND);
  assert.doesNotMatch(page.text, /Erik Lund/);

  const print = await getPage(`${base("naive")}/invoices/1/print`, cookie);
  assert.equal(print.status, 200);
  assert.match(print.text, /<main class="print">/);
  assert.match(print.text, /Invoice NV-2021-0101/);
  assert.match(print.text, ERIKS);
});

test("fixed: another customer's invoice is a 404 identical to a missing one, on both routes", async () => {
  const cookie = await anna("fixed");
  const own = await getPage(`${base("fixed")}/invoices/4`, cookie);
  assert.equal(own.status, 200);
  assert.match(own.text, ANNAS);
  const ownPrint = await getPage(`${base("fixed")}/invoices/4/print`, cookie);
  assert.equal(ownPrint.status, 200);
  assert.match(ownPrint.text, ANNAS);

  const missing = await getPage(`${base("fixed")}/invoices/999`, cookie);
  assert.equal(missing.status, 404);
  assert.match(missing.text, NOT_FOUND);
  for (const path of ["invoices/1", "invoices/1/print", "invoices/999/print"]) {
    const r = await getPage(`${base("fixed")}/${path}`, cookie);
    assert.equal(r.status, 404, path);
    assert.equal(r.text, missing.text, `${path}: the same body as a missing invoice`);
  }
});

test("fixed: the trace shows the owner check", async () => {
  const cookie = await anna("fixed");
  // Only a note this request wrote counts, not one left in the history by an earlier run.
  const cur = await traceCursor(ID);
  await getPage(`${base("fixed")}/invoices/1/print`, cookie);
  const event = await cur.next((e) => e["mode"] === "fixed" && e["kind"] === "note" && /invoice 1 belongs to customer 2, session is customer 3 → refused/.test(String(e["detail"])));
  assert.equal(event["detail"], "owner check: invoice 1 belongs to customer 2, session is customer 3 → refused");
});

test("every route needs a session of its own mode, and an id that is not a number is a 404", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    for (const path of ["invoices/4", "invoices/4/print"]) {
      const r = await getPage(`${base(mode)}/${path}`);
      assert.equal(r.status, 303, `${mode} ${path}`);
      assert.match(r.location, /\/login$/, `${mode} ${path}`);
    }
  }
  const cookie = await anna("vulnerable");
  for (const path of ["invoices/abc", "invoices/0", "invoices/1234567", "invoices/abc/print"]) {
    const r = await getPage(`${base("vulnerable")}/${path}`, cookie);
    assert.equal(r.status, 404, path);
    assert.match(r.text, NOT_FOUND, path);
  }
});

test("the lesson's loop prints all five customers' names", async () => {
  const fences = await demoFences("A01/idor/numeric-id.md");
  assert.equal(fences.length, 2);
  for (const f of fences) assert.ok(!f.includes("\n"), "one line");
  assert.equal(fences[0], "/opt/tools/portal-login.py idor-invoice-id/vulnerable anna.berg midsommar-pole-7");
  const r = await inAttacker(fences);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^anna\.berg: 303 -> \/v\/idor-invoice-id\/vulnerable\/invoices {2}\(~\/vulnerable\.jar: [\w,.-]*nordvik_portal_session[\w,.-]*\)$/m);
  for (const who of ["Erik Lund, Uppsala", "Anna Berg, Malmo", "Sofia Nyman, Lulea", "Lars Holm, Ostersund", "Nordvik Administration, Gothenburg"]) {
    assert.match(r.stdout, new RegExp(`^Billed to ${who}$`, "m"), who);
  }
  assert.equal(r.stdout.match(/^Billed to /gm)?.length, 13, "one line per invoice: ids 1 to 13, the whole seed");
});
