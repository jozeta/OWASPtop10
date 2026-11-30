// A01 idor-uuid-leak: invoice pages moved to `invoice/<uuid>`, but the Overview's "Open invoices"
// widget fetches `api/invoices?status=open` and keeps the signed-in customer's rows in the browser:
// the API answers with every customer's open invoices, UUIDs included. The naive fix filters on the
// server by a `customer` parameter the widget sends; the fixed portal filters by the session.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { A01_PORTAL_SEED, demoFences, getPage, portalBase, portalSignIn, postForm, portalSql, readTrace, resetA01Portal } from "./helpers.ts";

const ID = "idor-uuid-leak";
const base = (mode: string) => portalBase(ID, mode);
const anna = (mode: string) => portalSignIn(base(mode), "anna.berg", "midsommar-pole-7");

beforeEach(resetA01Portal);

const ERIKS = /Billed to Erik Lund, Uppsala/;
const NOT_FOUND = /We couldn't find that invoice\./;

interface Row {
  public_id: string;
  number: string;
  customer_id: number;
  amount_sek: number;
  due: string;
}

/** The public UUID of an invoice, from the database (as an attacker could never read it). */
const uuidOf = async (number: string) => (await portalSql(`SELECT public_id FROM invoices WHERE number = '${number}'`)).trim();

async function listing(mode: string, cookie: string, query: string): Promise<Row[]> {
  const r = await getPage(`${base(mode)}/api/invoices?${query}`, cookie);
  assert.equal(r.status, 200, r.text);
  const rows = JSON.parse(r.text) as Row[];
  assert.ok(Array.isArray(rows));
  return rows;
}

test("vulnerable: the listing returns every customer's open invoices, and a leaked UUID opens Erik's", async () => {
  const cookie = await anna("vulnerable");
  const signIn = await getPage(`${base("vulnerable")}/overview`, cookie);
  assert.equal(signIn.status, 200);
  assert.match(signIn.text, /<main data-customer="3">/);
  assert.match(signIn.text, /<ul class="open-invoices"[^>]*><\/ul>/, "the widget's list starts empty");
  assert.match(signIn.text, /<script src="overview\.js" defer><\/script>/);

  const rows = await listing("vulnerable", cookie, "status=open");
  assert.deepEqual([...new Set(rows.map((r) => r.customer_id))].sort(), [2, 3, 4, 5]);
  const eriks = rows.find((r) => r.number === "NV-2021-0187");
  assert.ok(eriks, "Erik's open invoice is in Anna's listing");
  assert.equal(eriks.customer_id, 2);
  assert.equal(eriks.public_id, await uuidOf("NV-2021-0187"));
  assert.equal(eriks.due, "2021-12-20");
  assert.equal(eriks.amount_sek, 414);

  const page = await getPage(`${base("vulnerable")}/invoice/${eriks.public_id}`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /Invoice NV-2021-0187/);
  assert.match(page.text, ERIKS);
});

test("naive: the server filters by the customer parameter, which the client controls", async () => {
  const cookie = await anna("naive");
  const own = await listing("naive", cookie, "status=open");
  assert.deepEqual(own.map((r) => r.number), ["NV-2021-0192", "NV-2021-0205"]);
  assert.ok(own.every((r) => r.customer_id === 3));

  const eriks = await listing("naive", cookie, "status=open&customer=2");
  assert.deepEqual(eriks.map((r) => [r.number, r.customer_id]), [["NV-2021-0187", 2]]);
  assert.equal(eriks[0]!.public_id, await uuidOf("NV-2021-0187"));

  const page = await getPage(`${base("naive")}/invoice/${eriks[0]!.public_id}`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /Invoice NV-2021-0187/);
  assert.match(page.text, ERIKS);
});

test("naive: the trace shows the listing bound to the customer the client sent", async () => {
  const cookie = await anna("naive");
  const marker = 100_000 + randomInt(1_000_000); // unique to this run: the trace history is never cleared
  assert.deepEqual(await listing("naive", cookie, `status=open&customer=${marker}`), []);
  const event = await readTrace(ID, (e) => e["mode"] === "naive" && e["kind"] === "sql" && String(e["detail"]).includes(`-- params: [${marker}]`));
  assert.match(String(event["detail"]), /WHERE customer_id = \$1/);
});

test("fixed: the listing ignores the parameter, and Erik's UUID is a 404 like a random one", async () => {
  const cookie = await anna("fixed");
  for (const query of ["status=open", "status=open&customer=2"]) {
    const rows = await listing("fixed", cookie, query);
    assert.deepEqual(rows.map((r) => [r.number, r.customer_id]), [["NV-2021-0192", 3], ["NV-2021-0205", 3]], query);
  }
  const ownUuid = await uuidOf("NV-2021-0192");
  const own = await getPage(`${base("fixed")}/invoice/${ownUuid}`, cookie);
  assert.equal(own.status, 200);
  assert.match(own.text, /Billed to Anna Berg, Malmo/);

  const random = randomUUID(); // also this run's trace marker
  const missing = await getPage(`${base("fixed")}/invoice/${random}`, cookie);
  assert.equal(missing.status, 404);
  assert.match(missing.text, NOT_FOUND);
  const eriks = await getPage(`${base("fixed")}/invoice/${await uuidOf("NV-2021-0187")}`, cookie);
  assert.equal(eriks.status, 404);
  assert.equal(eriks.text, missing.text, "the same body as an invoice that doesn't exist");
  const event = await readTrace(ID, (e) => e["mode"] === "fixed" && e["kind"] === "note" && String(e["detail"]).includes(random));
  assert.match(String(event["detail"]), /^owner check: .* does not exist → refused$/);
});

test("every route needs a session of its own mode, and an invoice id that is not a UUID is a 404", async () => {
  const uuid = await uuidOf("NV-2021-0192");
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    for (const path of ["overview", `invoice/${uuid}`]) {
      const r = await getPage(`${base(mode)}/${path}`);
      assert.equal(r.status, 303, `${mode} ${path}`);
      assert.match(r.location, /\/login$/, `${mode} ${path}`);
    }
    const api = await getPage(`${base(mode)}/api/invoices?status=open`);
    assert.equal(api.status, 401, `${mode} api`);
    assert.doesNotMatch(api.text, /NV-2021/);
  }
  const cookie = await anna("vulnerable");
  for (const path of ["invoice/6", "invoice/abc", `invoice/${uuid}x`, `invoice/${uuid.slice(1)}`]) {
    const r = await getPage(`${base("vulnerable")}/${path}`, cookie);
    assert.equal(r.status, 404, path);
    assert.match(r.text, NOT_FOUND, path);
  }
  const bad = await getPage(`${base("vulnerable")}/api/invoices?status=paid`, cookie);
  assert.equal(bad.status, 400);
});

test("a sign-in lands on the overview, and My invoices links each invoice by its UUID", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const r = await postForm(`${base(mode)}/login`, { customer: "anna.berg", secret: "midsommar-pole-7" });
    assert.equal(r.status, 303, mode);
    assert.equal(r.location, "overview", mode);
  }
  const cookie = await anna("vulnerable");
  const list = await getPage(`${base("vulnerable")}/invoices`, cookie);
  assert.match(list.text, new RegExp(`<a href="invoice/${await uuidOf("NV-2021-0102")}">NV-2021-0102</a>`));
});

test("the widget script filters client-side only in vulnerable", async () => {
  const scripts: Record<string, string> = {};
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const r = await getPage(`${base(mode)}/overview.js`);
    assert.equal(r.status, 200, mode);
    scripts[mode] = r.text;
  }
  assert.match(scripts["vulnerable"]!, /\.filter\(/);
  assert.match(scripts["vulnerable"]!, /"api\/invoices\?status=open"/);
  assert.doesNotMatch(scripts["naive"]!, /\.filter\(/);
  assert.match(scripts["naive"]!, /api\/invoices\?status=open&customer=/);
  assert.doesNotMatch(scripts["fixed"]!, /\.filter\(/);
  assert.doesNotMatch(scripts["fixed"]!, /customer=/);
});

test("the lesson runs in the Victim pane: each mode's sign-in, its links, and Erik's seeded UUID", async () => {
  const LESSON = "A01/idor/leaked-uuid.md";
  const uuid = await uuidOf("NV-2021-0187");
  assert.equal(uuid, A01_PORTAL_SEED.publicIds["NV-2021-0187"], "the seed's fixed UUID");
  assert.deepEqual(await demoFences(LESSON), [], "no attacker-terminal step");
  assert.deepEqual(await demoFences(LESSON, "victim"), ["anna.berg", "midsommar-pole-7", "anna.berg", "midsommar-pole-7", "anna.berg", "midsommar-pole-7"]);
  const links = await demoFences(LESSON, "victim-link");
  assert.deepEqual(links, [
    "api/invoices?status=open", `invoice/${uuid}`,
    "api/invoices?status=open", "api/invoices?status=open&customer=2", `invoice/${uuid}`,
    "api/invoices?status=open&customer=2", `invoice/${uuid}`,
  ]);
  // Each mode's links, as Anna, land where the lesson says.
  const v = await anna("vulnerable");
  assert.ok((await listing("vulnerable", v, "status=open")).some((r) => r.customer_id === 2 && r.public_id === uuid), "Vulnerable: Erik's row and UUID in the answer");
  assert.match((await getPage(`${base("vulnerable")}/${links[1]}`, v)).text, ERIKS);
  const n = await anna("naive");
  assert.ok((await listing("naive", n, "status=open")).every((r) => r.customer_id === 3), "Naive refuses the plain listing's other customers");
  assert.deepEqual((await listing("naive", n, "status=open&customer=2")).map((r) => r.public_id), [uuid]);
  assert.match((await getPage(`${base("naive")}/${links[4]}`, n)).text, ERIKS);
  const f = await anna("fixed");
  assert.ok((await listing("fixed", f, "status=open&customer=2")).every((r) => r.customer_id === 3), "Fixed: Anna's own rows");
  const refused = await getPage(`${base("fixed")}/${links[6]}`, f);
  assert.equal(refused.status, 404);
  assert.match(refused.text, NOT_FOUND);
  assert.doesNotMatch(refused.text, /Erik Lund/);
});
