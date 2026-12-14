// API9:2023 shadow-api-version: the portal's customer API, v2 beside the v1 a mode mounts (or retires). The PDF writer
// (bounded, every text escaped), the JSON shape, each mode's `mountV1` on a recording router, and the attacker's
// endpoint wordlist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Request, RequestHandler, Response } from "express";
import type { InvoiceRow } from "../../targets/portal/src/invoice.ts";
import { MAX_PDF_LINE, invoicePdf, pdfString } from "../../targets/portal/src/variants/shadow-api-version/pdf.ts";
import { invoiceJson } from "../../targets/portal/src/variants/shadow-api-version/api.ts";
import type { V1Kit } from "../../targets/portal/src/variants/shadow-api-version/api.ts";
import { mountV1 as vulnerable } from "../../targets/portal/src/variants/shadow-api-version/vulnerable.ts";
import { mountV1 as naive } from "../../targets/portal/src/variants/shadow-api-version/naive.ts";
import { mountV1 as fixed } from "../../targets/portal/src/variants/shadow-api-version/fixed.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";

/** Erik's first invoice, as `loadInvoice` returns it (node-postgres reads DATE as local midnight). */
const ERIK: InvoiceRow = {
  id: 1,
  public_id: "8b5204d7-d3d7-461b-8f5d-d07b00ada803",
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
};

test("invoicePdf: a PDF 1.4 file whose xref offsets point at their objects, with the invoice's lines as Tj text", () => {
  const pdf = invoicePdf(ERIK);
  const text = pdf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"), "starts with the header");
  assert.ok(text.trimEnd().endsWith("%%EOF"), "ends with %%EOF");
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n?$/.exec(text)?.[1]);
  assert.ok(text.slice(startxref).startsWith("xref\n0 6\n"), "startxref points at the xref table");
  const entries = text.slice(startxref).split("\n").slice(3, 8);
  assert.equal(entries.length, 5);
  for (const [i, e] of entries.entries()) {
    assert.match(e, /^\d{10} 00000 n $/, `entry ${i + 1}`);
    assert.ok(text.slice(Number(e.slice(0, 10))).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1} is where the xref says`);
  }
  // The stream's /Length ends exactly at endstream.
  const m = /\/Length (\d+) >>\nstream\n/.exec(text)!;
  const start = m.index + m[0].length;
  assert.ok(text.slice(start + Number(m[1])).startsWith("\nendstream"), "the stream's length is exact");
  const lines = text.split("\n").filter((l) => l.endsWith(" Tj"));
  assert.deepEqual(lines, [
    "(Nordvik AB) Tj",
    "(Invoice NV-2021-0101) Tj",
    "(Billed to: Erik Lund, Uppsala) Tj",
    "(Birch wood cutting board, Dala horse: 548 SEK) Tj",
    "(Issued 2021-09-03, due 2021-10-03, paid) Tj",
  ]);
  assert.match(text, /\/BaseFont \/Helvetica/);
  assert.match(text, /\/F1 11 Tf/);
  assert.match(text, /\/MediaBox \[0 0 595 842\]/);
});

test("pdfString escapes the string delimiters and the backslash, and turns anything outside printable ASCII into ?", () => {
  assert.equal(pdfString("a(b)\\c"), "a\\(b\\)\\\\c");
  assert.equal(pdfString("Malmö"), "Malm?");
  assert.equal(pdfString("a\nb\rc\td\u0000e\u007f"), "a?b?c?d?e?");
  assert.equal(pdfString("😀"), "?", "one ? per code point");
});

test("invoicePdf is bounded and escapes every text it writes, whatever the row holds", () => {
  const evil: InvoiceRow = {
    ...ERIK,
    number: "X) Tj ET (",
    full_name: "\\) Tj\n/F1 99 Tf (",
    city: "Malmö",
    description: "x".repeat(10_000),
    status: "paid)",
  };
  const pdf = invoicePdf(evil);
  const text = pdf.toString("latin1");
  assert.ok(pdf.length < 2048, `bounded: ${pdf.length} bytes`);
  const lines = text.split("\n").filter((l) => l.endsWith(" Tj"));
  assert.equal(lines.length, 5, "exactly the five text lines");
  for (const l of lines) {
    const inner = l.slice(1, -4);
    assert.ok(l.startsWith("(") && l.endsWith(") Tj"));
    // No unescaped delimiter inside: every ( ) \ is preceded by an odd run of backslashes.
    assert.doesNotMatch(inner.replace(/\\[\\()]/g, ""), /[\\()]/, l);
    assert.doesNotMatch(inner, /[^\x20-\x7e]/, l);
    assert.ok(inner.length <= MAX_PDF_LINE * 2, l);
  }
  assert.ok(lines.includes("(Billed to: \\\\\\) Tj?/F1 99 Tf \\(, Malm?) Tj"), lines.join("\n"));
  assert.ok(!/\/F1 99 Tf\n/.test(text), "no injected operator");
});

test("invoiceJson: the keys in order, the customer's name and the dates as YYYY-MM-DD", () => {
  const j = invoiceJson(ERIK);
  assert.deepEqual(Object.keys(j), ["id", "number", "customer", "email", "city", "description", "amount_sek", "status", "issued", "due"]);
  assert.deepEqual(j, {
    id: 1,
    number: "NV-2021-0101",
    customer: "Erik Lund",
    email: "erik.lund@nordvik.example",
    city: "Uppsala",
    description: "Birch wood cutting board, Dala horse",
    amount_sek: 548,
    status: "paid",
    issued: "2021-09-03",
    due: "2021-10-03",
  });
});

/** A router that records each route a mode registers: its method, its path(s) and its handlers. */
function recorder() {
  const routes: Array<{ method: string; path: unknown; handlers: unknown[] }> = [];
  const router = {
    get: (path: unknown, ...handlers: unknown[]) => (routes.push({ method: "get", path, handlers }), router),
    all: (path: unknown, ...handlers: unknown[]) => (routes.push({ method: "all", path, handlers }), router),
    post: (path: unknown, ...handlers: unknown[]) => (routes.push({ method: "post", path, handlers }), router),
    use: (path: unknown, ...handlers: unknown[]) => (routes.push({ method: "use", path, handlers }), router),
  };
  return { routes, router: router as never };
}

/** A V1Kit that records what a route asked of it; `signedIn` decides what `user` answers. */
function fakeKit(signedIn: boolean) {
  const calls: string[] = [];
  const gone: RequestHandler = () => calls.push("gone");
  const kit: V1Kit = {
    user: () => (calls.push("user"), signedIn ? { id: 3, username: "anna.berg", role: "customer", csrf: "0".repeat(64) } : undefined),
    anyInvoice: async () => (calls.push("anyInvoice"), ERIK),
    sendInvoice: (_res, inv) => calls.push(`sendInvoice ${inv?.number ?? "none"}`),
    sendPdf: (_res, inv) => calls.push(`sendPdf ${inv?.number ?? "none"}`),
    gone,
  };
  return { kit, calls, gone };
}

const run = async (h: unknown) => (h as (req: Request, res: Response) => Promise<void>)({ params: { id: "1" } } as unknown as Request, {} as Response);

test("vulnerable mounts v1's invoice and pdf routes, each loading any invoice once signed in", async () => {
  const { routes, router } = recorder();
  const { kit, calls } = fakeKit(true);
  vulnerable(router, kit);
  assert.deepEqual(routes.map((r) => [r.method, r.path, r.handlers.length]), [
    ["get", "/api/v1/invoices/:id", 1],
    ["get", "/api/v1/invoices/:id/pdf", 1],
  ]);
  await run(routes[0]!.handlers[0]);
  await run(routes[1]!.handlers[0]);
  assert.deepEqual(calls, ["user", "anyInvoice", "sendInvoice NV-2021-0101", "user", "anyInvoice", "sendPdf NV-2021-0101"]);
  const out = fakeKit(false);
  const r2 = recorder();
  vulnerable(r2.router, out.kit);
  await run(r2.routes[0]!.handlers[0]);
  assert.deepEqual(out.calls, ["user"], "signed out: nothing loaded");
});

test("naive retires v1's invoice route with gone and leaves its pdf twin loading any invoice", async () => {
  const { routes, router } = recorder();
  const { kit, calls, gone } = fakeKit(true);
  naive(router, kit);
  assert.deepEqual(routes.map((r) => [r.method, r.path, r.handlers.length]), [
    ["get", "/api/v1/invoices/:id", 1],
    ["get", "/api/v1/invoices/:id/pdf", 1],
  ]);
  assert.equal(routes[0]!.handlers[0], gone);
  assert.notEqual(routes[1]!.handlers[0], gone);
  await run(routes[1]!.handlers[0]);
  assert.deepEqual(calls, ["user", "anyInvoice", "sendPdf NV-2021-0101"]);
});

test("fixed registers exactly one route: every v1 path answers gone", () => {
  const { routes, router } = recorder();
  const { kit, gone } = fakeKit(true);
  fixed(router, kit);
  assert.equal(routes.length, 1);
  assert.equal(routes[0]!.method, "all");
  assert.deepEqual(routes[0]!.path, ["/api/v1", "/api/v1/*splat"]);
  assert.deepEqual(routes[0]!.handlers, [gone]);
});

test("the variant is registered in all three modes", () => {
  const v = VARIANTS["shadow-api-version"];
  assert.ok(v);
  assert.deepEqual(Object.keys(v).sort(), ["fixed", "naive", "vulnerable"]);
});

test("api-endpoints.txt: 30 to 40 self-authored words, one per line, pdf the only one a v1 invoice route answers", () => {
  const text = readFileSync(new URL("../../attacker/wordlists/api-endpoints.txt", import.meta.url), "utf8");
  assert.ok(text.endsWith("\n") && !text.includes("\r"));
  const words = text.trimEnd().split("\n");
  assert.ok(words.length >= 30 && words.length <= 40, `${words.length} words`);
  assert.equal(new Set(words).size, words.length, "no duplicates");
  for (const w of words) assert.match(w, /^[a-z][a-z0-9-]{1,23}$/, w);
  assert.ok(words.includes("pdf"));
  for (const w of ["attachments", "download", "export", "history", "items", "lines", "print", "receipt", "share", "status"]) assert.ok(words.includes(w), w);
});
