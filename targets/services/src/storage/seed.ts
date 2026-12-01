// What every mode's bucket (`nordvik-shop-assets-<mode>`) holds: the shop's three product images and,
// uploaded to the same bucket by the warehouse's label printer, the day's shipping labels (R18). All
// fictional people and addresses. The SVGs are shapes and text only: no script, link, foreignObject or
// external reference, so a label opened straight from the bucket runs nothing.
import { createHash } from "node:crypto";
import type { StoredObject } from "./xml.ts";

const LAST_MODIFIED = "2021-11-30T07:12:00.000Z";
const SVG = 'xmlns="http://www.w3.org/2000/svg"';

const product = (title: string, shapes: string): string =>
  `<svg ${SVG} width="320" height="240" viewBox="0 0 320 240">` +
  `<rect width="320" height="240" fill="#f4f1ea"/>${shapes}` +
  `<text x="160" y="222" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#3b3a36" text-anchor="middle">${title}</text></svg>\n`;

const PRODUCTS: Record<string, string> = {
  "products/wool-blanket.svg": product(
    "Wool blanket",
    '<rect x="70" y="40" width="180" height="150" rx="6" fill="#9c3d2e"/>' +
      '<rect x="70" y="70" width="180" height="12" fill="#e8dcc4"/><rect x="70" y="148" width="180" height="12" fill="#e8dcc4"/>' +
      '<rect x="120" y="40" width="12" height="150" fill="#e8dcc4"/><rect x="188" y="40" width="12" height="150" fill="#e8dcc4"/>',
  ),
  "products/birch-cutting-board.svg": product(
    "Birch cutting board",
    '<rect x="60" y="60" width="170" height="110" rx="14" fill="#d9b98a"/>' +
      '<rect x="230" y="100" width="40" height="30" rx="8" fill="#d9b98a"/><circle cx="256" cy="115" r="7" fill="#f4f1ea"/>' +
      '<line x1="80" y1="90" x2="210" y2="90" stroke="#c49f6c" stroke-width="2"/><line x1="80" y1="140" x2="210" y2="140" stroke="#c49f6c" stroke-width="2"/>',
  ),
  "products/lingonberry-jam.svg": product(
    "Lingonberry jam",
    '<rect x="115" y="40" width="90" height="24" rx="4" fill="#5d6b4a"/>' +
      '<rect x="105" y="64" width="110" height="126" rx="16" fill="#b3263a"/>' +
      '<rect x="120" y="100" width="80" height="50" rx="4" fill="#f4f1ea"/>' +
      '<circle cx="145" cy="125" r="6" fill="#b3263a"/><circle cx="160" cy="118" r="6" fill="#b3263a"/><circle cx="175" cy="125" r="6" fill="#b3263a"/>',
  ),
};

interface Recipient {
  order: number;
  name: string;
  street: string;
  city: string;
  phone: string;
}

const RECIPIENTS: Recipient[] = [
  { order: 1042, name: "Erik Lund", street: "Kungsgatan 12", city: "753 21 Uppsala", phone: "070-000 00 02" },
  { order: 1043, name: "Anna Berg", street: "Södra Förstadsgatan 8", city: "211 43 Malmö", phone: "070-000 00 03" },
  { order: 1044, name: "Sofia Nyman", street: "Storgatan 21", city: "972 31 Luleå", phone: "070-000 00 04" },
];

/** A barcode drawn with rects: bar widths from the order number's digits (decoration, not a real symbology). */
function barcode(order: number, x0: number, y: number, height: number): string {
  const digits = `00${order}${order * 7}`.split("").map(Number);
  const bars: string[] = [];
  let x = x0;
  for (const [i, d] of digits.entries()) {
    for (const w of [1 + (d % 3), 1 + ((d + i) % 2), 2 + ((d * 3) % 2)]) {
      bars.push(`<rect x="${x}" y="${y}" width="${w}" height="${height}" fill="#111"/>`);
      x += w + 2 + ((d + w) % 2);
    }
  }
  return bars.join("");
}

const FONT = 'font-family="Helvetica, Arial, sans-serif"';

const label = (r: Recipient): string =>
  `<svg ${SVG} width="400" height="240" viewBox="0 0 400 240">` +
  '<rect width="400" height="240" fill="#fff"/><rect x="4" y="4" width="392" height="232" fill="none" stroke="#111" stroke-width="2"/>' +
  `<text x="16" y="24" ${FONT} font-size="10" fill="#111">Nordvik AB · Return address Hamngatan 4, 411 06 Göteborg</text>` +
  '<line x1="4" y1="34" x2="396" y2="34" stroke="#111" stroke-width="1"/>' +
  `<text x="16" y="74" ${FONT} font-size="26" font-weight="bold" fill="#111">${r.name}</text>` +
  `<text x="16" y="102" ${FONT} font-size="18" fill="#111">${r.street}</text>` +
  `<text x="16" y="126" ${FONT} font-size="18" fill="#111">${r.city}</text>` +
  `<text x="16" y="150" ${FONT} font-size="14" fill="#111">${r.phone}</text>` +
  barcode(r.order, 16, 166, 46) +
  `<text x="384" y="226" ${FONT} font-size="14" font-weight="bold" fill="#111" text-anchor="end">Order ${r.order}</text>` +
  "</svg>\n";

const stored = (key: string, text: string): StoredObject => {
  const body = Buffer.from(text, "utf8");
  return { key, body, contentType: "image/svg+xml", etag: `"${createHash("md5").update(body).digest("hex")}"`, lastModified: LAST_MODIFIED };
};

/** The six objects, sorted by key (as S3 lists them). */
export const OBJECTS: readonly StoredObject[] = [
  ...RECIPIENTS.map((r) => stored(`labels/2021-11-30/order-${r.order}.svg`, label(r))),
  ...Object.entries(PRODUCTS).map(([key, svg]) => stored(key, svg)),
].sort((a, b) => (a.key < b.key ? -1 : 1));
