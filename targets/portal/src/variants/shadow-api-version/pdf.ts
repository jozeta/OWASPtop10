// An invoice as a one-page PDF, for API v1's `invoices/<id>/pdf`. Ordinary, safe code, the same in every mode: five lines
// of Helvetica text in an uncompressed content stream, so `grep -a Tj` reads them. Every text is cut to MAX_PDF_LINE
// characters and escaped (`pdfString`), so the file is bounded and no value can end a string or add an operator.
import type { InvoiceRow } from "../../invoice.ts";
import { day, sek } from "../../views.ts";

/** The most characters of one text line, before escaping (an escape at most doubles it). */
export const MAX_PDF_LINE = 80;

/**
 * Text for a PDF literal string `( … )`: `\`, `(` and `)` escaped with a backslash, and every code point outside
 * printable ASCII (control characters, line breaks, anything non-ASCII) a `?`, so the standard font can draw it and no
 * line break splits the operator.
 */
export function pdfString(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x20 || c > 0x7e) out += "?";
    else if (ch === "\\" || ch === "(" || ch === ")") out += `\\${ch}`;
    else out += ch;
  }
  return out;
}

const cut = (s: string): string => Array.from(s).slice(0, MAX_PDF_LINE).join("");

/** The invoice as PDF 1.4: one A4 page, Helvetica 11, the five lines from the top left, a correct xref table. */
export function invoicePdf(inv: InvoiceRow): Buffer {
  const lines = [
    "Nordvik AB",
    `Invoice ${inv.number}`,
    `Billed to: ${inv.full_name}, ${inv.city}`,
    `${inv.description}: ${sek(inv.amount_sek)}`,
    `Issued ${day(inv.issued)}, due ${day(inv.due)}, ${inv.status}`,
  ];
  const content = `BT\n/F1 11 Tf\n14 TL\n56 780 Td\n${lines.map((l) => `(${pdfString(cut(l))}) Tj`).join("\nT*\n")}\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    // Every byte of the content is ASCII, so its length in characters is its length in bytes; the line break before
    // endstream is not part of it.
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
