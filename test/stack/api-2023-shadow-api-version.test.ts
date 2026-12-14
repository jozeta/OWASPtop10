// API9:2023 shadow-api-version: the portal's customer API. v2 gives a customer only their own invoices (ownInvoice);
// Vulnerable still mounts v1, whose invoice and pdf routes load any id; Naive retired v1's invoice route and left the
// pdf twin; Fixed answers 410 Gone on every api/v1 path. Every answer under api/ is JSON (or, where v1 still serves
// one, a PDF), never the portal's HTML pages (Review Focus 4). Nothing is written, so there is nothing to reset.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { demoFence, inAttacker, portalBase, portalSignIn } from "./helpers.ts";

const ID = "shadow-api-version";
const LESSON = "API9-2023/inventory/shadow-api-version.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const GONE = { error: "API v1 is retired. Use /api/v2/." };
const NOT_FOUND = { error: "invoice not found" };
const NO_ENDPOINT = { error: "no such endpoint" };
const BILLED = "(Billed to: Erik Lund, Uppsala) Tj";

const jars = {} as Record<Mode, string>;
before(async () => {
  for (const m of MODES) jars[m] = await portalSignIn(portalBase(ID, m), "anna.berg", "midsommar-pole-7"); // secret-scan:allow
});

interface Answer {
  status: number;
  type: string;
  text: string;
  json: unknown;
  disposition: string;
}
/** GETs a path under the mode, as Anna by default; a `cookie` of "" asks signed out. */
async function get(mode: Mode, path: string, cookie = jars[mode]): Promise<Answer> {
  const res = await fetch(`${portalBase(ID, mode)}/${path}`, { redirect: "manual", headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(10_000) });
  const type = res.headers.get("content-type") ?? "";
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString("latin1");
  let json: unknown;
  if (type.startsWith("application/json")) json = JSON.parse(bytes.toString("utf8"));
  return { status: res.status, type, text, json, disposition: res.headers.get("content-disposition") ?? "" };
}
const isJson = (a: Answer) => a.type === "application/json; charset=utf-8";

for (const mode of MODES) {
  test(`${mode}: the Developers page documents v2 and the change from v1, in the portal's own layout`, async () => {
    const a = await get(mode, "developers", "");
    assert.equal(a.status, 200);
    assert.match(a.text, /Nordvik Customer API/);
    assert.match(a.text, /GET \/api\/v2\/invoices<\/code>/);
    assert.match(a.text, /GET \/api\/v2\/invoices\/\{id\}<\/code>/);
    assert.match(a.text, /March 2021: API v2 replaces API v1, which the Nordvik app 3\.x used\./);
    assert.match(a.text, /<script src="\/static\/frame\.js" defer><\/script>/);
    assert.match(a.text, /data-presenter-origin="/);
    assert.doesNotMatch(a.text, /api\/v1/, "the reference never lists v1's routes");
  });

  test(`${mode}: v2 lists Anna's four invoices, gives her her own, and not Erik's; signed out is a 401`, async () => {
    const list = await get(mode, "api/v2/invoices");
    assert.equal(list.status, 200);
    assert.ok(isJson(list), list.type);
    const invoices = (list.json as { invoices: Array<{ number: string; customer: string }> }).invoices;
    assert.deepEqual(invoices.map((i) => i.number), ["NV-2021-0102", "NV-2021-0159", "NV-2021-0192", "NV-2021-0205"]);
    assert.ok(invoices.every((i) => i.customer === "Anna Berg"));
    const own = await get(mode, "api/v2/invoices/4");
    assert.equal(own.status, 200);
    assert.match(own.text, /^ {2}"customer": "Anna Berg",$/m);
    const erik = await get(mode, "api/v2/invoices/1");
    assert.equal(erik.status, 404);
    assert.deepEqual(erik.json, NOT_FOUND);
    for (const path of ["api/v2/invoices", "api/v2/invoices/4"]) {
      const out = await get(mode, path, "");
      assert.equal(out.status, 401, path);
      assert.deepEqual(out.json, { error: "sign in first" }, path);
    }
  });
}

test("vulnerable: v1 gives Anna Erik's invoice as JSON and as a PDF", async () => {
  const j = await get("vulnerable", "api/v1/invoices/1");
  assert.equal(j.status, 200);
  assert.ok(isJson(j));
  assert.match(j.text, /^ {2}"customer": "Erik Lund",$/m);
  assert.equal((j.json as { number: string }).number, "NV-2021-0101");
  const p = await get("vulnerable", "api/v1/invoices/1/pdf");
  assert.equal(p.status, 200);
  assert.equal(p.type, "application/pdf");
  assert.equal(p.disposition, 'inline; filename="NV-2021-0101.pdf"');
  assert.ok(p.text.startsWith("%PDF-1.4"));
  assert.ok(p.text.includes(BILLED));
  const out = await get("vulnerable", "api/v1/invoices/1", "");
  assert.equal(out.status, 401);
  assert.deepEqual(out.json, { error: "sign in first" });
});

test("naive: v1's invoice is 410 Gone with no data, and its pdf twin still gives Erik's invoice", async () => {
  const j = await get("naive", "api/v1/invoices/1");
  assert.equal(j.status, 410);
  assert.deepEqual(j.json, GONE);
  const p = await get("naive", "api/v1/invoices/1/pdf");
  assert.equal(p.status, 200);
  assert.equal(p.type, "application/pdf");
  assert.ok(p.text.includes(BILLED));
});

test("fixed: v1's invoice and pdf are both 410 Gone with no data, signed in or not", async () => {
  for (const cookie of [jars.fixed, ""]) {
    for (const path of ["api/v1/invoices/1", "api/v1/invoices/1/pdf"]) {
      const a = await get("fixed", path, cookie);
      assert.equal(a.status, 410, path);
      assert.deepEqual(a.json, GONE, path);
    }
  }
});

// Review Focus 4: path and id variants. What each mode answers: "erik" (Erik's invoice as JSON), "pdf" (Erik's invoice
// as a PDF), or a JSON error body.
type Want = "erik" | "pdf" | typeof GONE | typeof NOT_FOUND | typeof NO_ENDPOINT;
const VARIANTS: Array<[string, Want, Want, Want]> = [
  ["api/V1/invoices/1", "erik", GONE, GONE],
  ["api/v1/invoices/1/", "erik", GONE, GONE],
  ["api/v1/invoices/1/pdf/", "pdf", "pdf", GONE],
  ["api/V1/invoices/1/pdf", "pdf", "pdf", GONE],
  ["api/V1/INVOICES/1/PDF", "pdf", "pdf", GONE],
  ["api/v1.0/invoices/1", NO_ENDPOINT, NO_ENDPOINT, NO_ENDPOINT],
  ["api/v1//invoices/1", NO_ENDPOINT, NO_ENDPOINT, GONE],
  ["api/v3/invoices/1", NO_ENDPOINT, NO_ENDPOINT, NO_ENDPOINT],
  ["api/v1", NO_ENDPOINT, NO_ENDPOINT, GONE],
  ["api/v1/invoices/1/status", NO_ENDPOINT, NO_ENDPOINT, GONE],
  ["api", NO_ENDPOINT, NO_ENDPOINT, NO_ENDPOINT],
  ["api/v2/invoices/1/pdf", NO_ENDPOINT, NO_ENDPOINT, NO_ENDPOINT],
  ...["0", "abc", "1e3", "-1", "1234567"].flatMap((id): Array<[string, Want, Want, Want]> => [
    [`api/v1/invoices/${id}`, NOT_FOUND, GONE, GONE],
    [`api/v1/invoices/${id}/pdf`, NOT_FOUND, NOT_FOUND, GONE],
    [`api/v2/invoices/${id}`, NOT_FOUND, NOT_FOUND, NOT_FOUND],
  ]),
];

for (const [i, mode] of MODES.entries()) {
  test(`${mode}: every path and id variant answers JSON (or v1's PDF where it still serves one), never HTML`, async () => {
    for (const row of VARIANTS) {
      const [path] = row;
      const want = row[i + 1] as Want;
      const a = await get(mode, path);
      const where = `${mode} ${path}`;
      if (want === "erik") {
        assert.equal(a.status, 200, where);
        assert.ok(isJson(a), where);
        assert.equal((a.json as { customer: string }).customer, "Erik Lund", where);
      } else if (want === "pdf") {
        assert.equal(a.status, 200, where);
        assert.equal(a.type, "application/pdf", where);
        assert.ok(a.text.includes(BILLED), where);
      } else {
        assert.ok(isJson(a), `${where}: ${a.type}`);
        assert.equal(a.status, want === GONE ? 410 : 404, where);
        assert.deepEqual(a.json, want, where);
      }
      assert.doesNotMatch(a.text, /<html/i, where);
      // v2 never gives another customer's invoice; Fixed never gives one on any v1 form; Naive only through the pdf.
      if (mode === "fixed" || path.includes("/v2/")) assert.doesNotMatch(a.text, /Erik/, where);
      if (mode === "naive" && !/\/pdf\/?$/i.test(path)) assert.doesNotMatch(a.text, /Erik/, where);
    }
  });
}

test("the Demo's fences, from the attacker box, print what the lesson says", async () => {
  const fence = (match: RegExp) => demoFence(LESSON, "attacker-terminal", match);
  const v = await inAttacker([await fence(/portal-login\.py shadow-api-version\/vulnerable/), await fence(/vulnerable\/api\/v2\/invoices\/1$/), await fence(/vulnerable\/api\/v1\/invoices\/1$/)]);
  assert.equal(v.code, 0, v.stderr);
  assert.match(v.stdout, /"error": "invoice not found"/);
  assert.match(v.stdout, /"customer": "Erik Lund"/);

  const signIn = await inAttacker([await fence(/portal-login\.py shadow-api-version\/naive/)]);
  assert.equal(signIn.code, 0, signIn.stderr);
  const n = await inAttacker([await fence(/naive\/api\/v1\/invoices\/1$/)]);
  assert.match(n.stdout, /"error": "API v1 is retired\. Use \/api\/v2\/\."/);
  const ffuf = await inAttacker([await fence(/^ffuf /)]);
  assert.equal(ffuf.code, 0, ffuf.stderr);
  assert.equal(ffuf.stdout.trim(), "pdf");
  const pdf = await inAttacker([await fence(/naive\/api\/v1\/invoices\/1\/pdf \| grep -a Tj$/)]);
  assert.equal(pdf.code, 0, pdf.stderr);
  assert.ok(pdf.stdout.split("\n").includes(BILLED), pdf.stdout);

  const f = await inAttacker([
    await fence(/portal-login\.py shadow-api-version\/fixed/),
    await fence(/fixed\/api\/v1\/invoices\/1$/),
    await fence(/fixed\/api\/v1\/invoices\/1\/pdf$/),
    await fence(/fixed\/api\/v2\/invoices\/1$/),
  ]);
  assert.equal(f.code, 0, f.stderr);
  assert.equal((f.stdout.match(/"error": "API v1 is retired\. Use \/api\/v2\/\."/g) ?? []).length, 2, f.stdout);
  assert.match(f.stdout, /"error": "invoice not found"/);
  assert.doesNotMatch(f.stdout, /Erik/);
});
