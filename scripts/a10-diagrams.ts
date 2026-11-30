// The A10 lessons' network diagrams: one topology (docker-compose.yml's A10 networks, as CLAUDE.md's
// table lists them), with each lesson's path drawn thick in the accent colour. `npm run diagrams`
// writes presenter/public/img/diagrams/a10-<variant>.svg; test/unit/a10-diagrams.test.ts checks that
// the committed files are exactly what this script writes.
//
// The drawing is plain SVG: rectangles, lines, text and one arrow marker. No script, no styles, no
// links, no fonts to load. A fixed light palette on a white card, so it reads the same in both of the
// presenter's themes. viewBox 560 wide and text of 17 units or more: 14 px or more in a 480 px column.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const A10_DIAGRAMS = [
  "ssrf-link-preview",
  "ssrf-cloud-metadata",
  "ssrf-port-scan",
  "ssrf-blind-callback",
  "ssrf-ip-encoding",
  "ssrf-redirect",
  "ssrf-file-read",
  "ssrf-gopher-redis",
] as const;

export function diagramFile(variant: string): string {
  return `a10-${variant}.svg`;
}

const W = 560;
const C = {
  card: "#ffffff",
  ink: "#1f2933",
  muted: "#52606d",
  line: "#7b8794",
  box: "#f5f7fa",
  boxLine: "#7b8794",
  chip: "#ffffff",
  accent: "#b4361c",
  accentFill: "#fdf1ee",
  backend: "#eef4fb",
  imds: "#f4f0fa",
  internet: "#eef7f1",
};
const SANS = "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const FS = 18; // names
const FS_MONO = 17; // addresses

type NodeId = "browser" | "portal" | "worker" | "status" | "files" | "ops" | "redis" | "metadata" | "partner" | "attacker";
type RouteId = "browser-portal" | "portal-worker" | "backend" | "imds-metadata" | "internet-partner" | "internet-attacker";

interface Lesson {
  /** The <title>: what the diagram shows, for the image's accessible name. */
  title: string;
  /** One line under the drawing, in the accent colour. */
  caption: string;
  hot: NodeId[];
  routes: RouteId[];
}

const CHAIN: RouteId[] = ["browser-portal", "portal-worker"];

const LESSONS: Record<(typeof A10_DIAGRAMS)[number], Lesson> = {
  "ssrf-link-preview": {
    title: "The A10 network: the link preview goes from the portal through the fetch worker to Nordvik Ops on backend.",
    caption: "Link preview → Nordvik Ops on backend",
    hot: ["ops"],
    routes: [...CHAIN, "backend"],
  },
  "ssrf-cloud-metadata": {
    title: "The A10 network: the logo import goes from the portal through the fetch worker to the metadata service on imds.",
    caption: "Logo import → the metadata service on imds",
    hot: ["metadata"],
    routes: [...CHAIN, "imds-metadata"],
  },
  "ssrf-port-scan": {
    title: "The A10 network: the webhook test sweeps backend and finds the fetch worker on port 4000, Nordvik Ops on 80 and Redis on 6379.",
    caption: "Webhook test → every host and port on backend",
    hot: ["worker", "ops", "redis"],
    routes: [...CHAIN, "backend"],
  },
  "ssrf-blind-callback": {
    title: "The A10 network: the invoice import goes from the portal through the fetch worker to the attacker on internet, with the Ledgerly key.",
    caption: "Invoice import → the attacker on internet",
    hot: ["attacker"],
    routes: [...CHAIN, "internet-attacker"],
  },
  "ssrf-ip-encoding": {
    title: "The A10 network: the link preview of 2130706433 reaches the fetch worker's own status page on 127.0.0.1 port 4001.",
    caption: "Preview of 2130706433 → 127.0.0.1:4001",
    hot: ["status"],
    routes: CHAIN, // the worker fetches from itself: its own status page lights up
  },
  "ssrf-redirect": {
    title: "The A10 network: first the link preview asks Fjallgear on internet, which answers 302; then the fetch worker follows it to the metadata service on imds.",
    caption: "1 Fjallgear answers 302 → 2 the metadata service",
    hot: ["partner", "metadata"],
    routes: [...CHAIN, "internet-partner", "imds-metadata"],
  },
  "ssrf-file-read": {
    title: "The A10 network: the logo import of a file:// link reads the fetch worker's own files, no network needed.",
    caption: "Logo import of file:// → the worker's own files",
    hot: ["files"],
    routes: CHAIN, // no network: the worker reads its own files
  },
  "ssrf-gopher-redis": {
    title: "The A10 network: the webhook test over gopher:// goes from the portal through the fetch worker to Redis on backend.",
    caption: "Webhook over gopher:// → Redis on backend",
    hot: ["redis"],
    routes: [...CHAIN, "backend"],
  },
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

interface Line {
  text: string;
  mono?: boolean;
  bold?: boolean;
  muted?: boolean;
  /** Right-aligned on the first line's baseline. */
  right?: boolean;
}

function text(x: number, y: number, l: Line): string {
  const family = l.mono ? MONO : SANS;
  const size = l.mono ? FS_MONO : FS;
  const weight = l.bold ? ` font-weight="600"` : "";
  const anchor = l.right ? ` text-anchor="end"` : "";
  return `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}"${weight}${anchor} fill="${l.muted ? C.muted : C.ink}">${esc(l.text)}</text>`;
}

/** A box: a name in bold, then lines under it; `right` sits at the right edge of the first line. */
function node(id: NodeId, hot: boolean, x: number, y: number, w: number, h: number, name: string, lines: Line[], right?: string): string {
  const parts = [
    `<g data-node="${id}"${hot ? ` data-hot="true"` : ""}>`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${hot ? C.accentFill : C.chip}" stroke="${hot ? C.accent : C.boxLine}" stroke-width="${hot ? 3 : 1.25}"/>`,
    text(x + 12, y + 23, { text: name, bold: true }),
  ];
  if (right !== undefined) parts.push(text(x + w - 12, y + 23, { text: right, mono: true, right: true }));
  lines.forEach((l, i) => parts.push(text(x + 12, y + 45 + i * 22, l)));
  parts.push("</g>");
  return parts.join("\n");
}

/** A network: a tinted frame with its name and subnet. */
function network(name: string, subnet: string, fill: string, x: number, y: number, w: number, h: number, twoLines: boolean): string {
  const head = twoLines
    ? [text(x + 12, y + 26, { text: name, bold: true }), text(x + 12, y + 48, { text: subnet, mono: true, muted: true })]
    : [text(x + 12, y + 28, { text: name, bold: true }), text(x + w - 12, y + 28, { text: subnet, mono: true, muted: true, right: true })];
  return [`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${C.boxLine}" stroke-width="1.25" stroke-dasharray="6 4"/>`, ...head].join("\n");
}

// The layout, in viewBox units. Left and right margins (x 24 and 536) carry the routes to imds and internet.
const L = {
  x: 40,
  w: 480,
  top: 16,
  worker: { y: 100, h: 106 },
  backend: { y: 230, h: 164 },
  bottom: { y: 418, h: 206 },
  half: 234,
};
const H = 680;

/** Each route as points; the last segment ends at the target's edge with an arrow. */
function routePoints(r: RouteId): [number, number][] {
  const wy = L.worker.y + 53; // the worker's middle
  const chipY = L.bottom.y + 60; // the first chip in imds and internet
  switch (r) {
    case "browser-portal":
      return [[216, 46], [262, 46]];
    case "portal-worker":
      return [[392, 76], [392, L.worker.y - 2]];
    case "backend":
      return [[280, L.worker.y + L.worker.h], [280, L.backend.y - 2]];
    case "imds-metadata":
      return [[L.x, wy], [24, wy], [24, chipY + 38], [L.x + 10, chipY + 38]];
    case "internet-partner":
      return [[L.x + L.w, wy], [536, wy], [536, chipY + 38], [L.x + L.w - 10, chipY + 38]];
    case "internet-attacker":
      return [[L.x + L.w, wy], [536, wy], [536, chipY + 82 + 26], [L.x + L.w - 10, chipY + 82 + 26]];
  }
}

function route(r: RouteId, hot: boolean): string {
  const pts = routePoints(r).map(([x, y]) => `${x},${y}`).join(" ");
  const attrs = hot
    ? `stroke="${C.accent}" stroke-width="5" marker-end="url(#arrow-hot)" data-path="true"`
    : `stroke="${C.line}" stroke-width="2" marker-end="url(#arrow)"`;
  return `<polyline points="${pts}" fill="none" stroke-linejoin="round" ${attrs}/>`;
}

const ALL_ROUTES: RouteId[] = ["browser-portal", "portal-worker", "backend", "imds-metadata", "internet-partner", "internet-attacker"];

/** The SVG of one lesson's diagram. */
export function diagram(variant: string): string {
  const lesson = (LESSONS as Record<string, Lesson | undefined>)[variant];
  if (lesson === undefined) throw new Error(`no A10 diagram for "${variant}"`);
  const hot = (id: NodeId) => lesson.hot.includes(id);
  const half2 = L.x + L.w - L.half;
  const chipW = L.half - 24;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t">`,
    `<title id="t">${esc(lesson.title)}</title>`,
    `<defs>`,
    `<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.line}"/></marker>`,
    `<marker id="arrow-hot" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.accent}"/></marker>`,
    `</defs>`,
    `<rect class="card" width="${W}" height="${H}" fill="${C.card}"/>`,
    // The networks first, so the boxes and routes sit on top.
    network("backend", "10.69.0.0/24", C.backend, L.x, L.backend.y, L.w, L.backend.h, false),
    network("imds", "169.254.169.0/24", C.imds, L.x, L.bottom.y, L.half, L.bottom.h, true),
    network("internet", "198.51.100.0/24", C.internet, half2, L.bottom.y, L.half, L.bottom.h, true),
    // The worker's frame: the fetch worker itself, its loopback page and its files.
    `<g data-node="worker"${hot("worker") ? ` data-hot="true"` : ""}>`,
    `<rect x="${L.x}" y="${L.worker.y}" width="${L.w}" height="${L.worker.h}" rx="8" fill="${hot("worker") ? C.accentFill : C.box}" stroke="${hot("worker") ? C.accent : C.boxLine}" stroke-width="${hot("worker") ? 3 : 1.25}"/>`,
    text(L.x + 12, L.worker.y + 28, { text: "Fetch worker", bold: true }),
    text(L.x + L.w - 12, L.worker.y + 28, { text: "10.69.0.10:4000", mono: true, right: true }),
    `</g>`,
    node("browser", false, L.x, L.top, 176, 60, "Customer", [{ text: "browser", bold: true }]),
    node("portal", false, 264, L.top, 256, 60, "Portal", [{ text: "nordvik 10.68.0.12", mono: true }]),
    node("status", hot("status"), L.x + 12, L.worker.y + 42, 222, 52, "Status page", [{ text: "127.0.0.1:4001", mono: true }]),
    node("files", hot("files"), L.x + 246, L.worker.y + 42, 222, 52, "Its own files", [{ text: "file:///etc/passwd", mono: true }]),
    node("ops", hot("ops"), L.x + 12, L.backend.y + 42, L.w - 24, 52, "Nordvik Ops", [{ text: "admin.nordvik.internal", mono: true, muted: true }], "10.69.0.20:80"),
    node("redis", hot("redis"), L.x + 12, L.backend.y + 100, L.w - 24, 52, "Redis", [{ text: "cache.nordvik.internal", mono: true, muted: true }], "10.69.0.21:6379"),
    node("metadata", hot("metadata"), L.x + 12, L.bottom.y + 60, chipW, 76, "Metadata service", [{ text: "169.254.169.254", mono: true }, { text: "instance-data", mono: true, muted: true }]),
    node("partner", hot("partner"), half2 + 12, L.bottom.y + 60, chipW, 76, "Partner sites", [{ text: "198.51.100.80", mono: true }, { text: "Fjallgear, Ledgerly", muted: true }]),
    node("attacker", hot("attacker"), half2 + 12, L.bottom.y + 142, chipW, 52, "Attacker", [{ text: "198.51.100.20:8000", mono: true }]),
  ];
  for (const r of ALL_ROUTES) if (!lesson.routes.includes(r)) out.push(route(r, false));
  for (const r of lesson.routes) out.push(route(r, true));
  if (variant === "ssrf-redirect") {
    // Fjallgear's answer, beside the internet frame's name: the worker follows it to the metadata service.
    out.push(`<rect x="${L.x + L.w - 68}" y="${L.bottom.y + 12}" width="56" height="26" rx="4" fill="${C.accent}"/>`);
    out.push(`<text x="${L.x + L.w - 40}" y="${L.bottom.y + 31}" font-family="${MONO}" font-size="${FS_MONO}" font-weight="600" text-anchor="middle" fill="#ffffff">302</text>`);
    // The two hops in order, on the margins they run down: 1 to Fjallgear (right), 2 to the metadata service (left).
    const midY = Math.round((L.worker.y + 53 + L.bottom.y + 98) / 2);
    for (const [n, r, x] of [[1, "internet-partner", 536], [2, "imds-metadata", 24]] as const) {
      out.push(`<g data-step="${n}" data-route="${r}">`);
      out.push(`<circle cx="${x}" cy="${midY}" r="13" fill="${C.accent}" stroke="${C.card}" stroke-width="2"/>`);
      out.push(`<text x="${x}" y="${midY + 6}" font-family="${SANS}" font-size="${FS_MONO}" font-weight="700" text-anchor="middle" fill="#ffffff">${n}</text>`);
      out.push(`</g>`);
    }
  }
  out.push(`<line x1="${L.x}" y1="${H - 26}" x2="${L.x + 30}" y2="${H - 26}" stroke="${C.accent}" stroke-width="5"/>`);
  out.push(`<text x="${L.x + 42}" y="${H - 20}" font-family="${SANS}" font-size="${FS}" font-weight="600" fill="${C.accent}">${esc(lesson.caption)}</text>`);
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}

const DIR = fileURLToPath(new URL("../presenter/public/img/diagrams/", import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(DIR, { recursive: true });
  for (const v of A10_DIAGRAMS) writeFileSync(`${DIR}${diagramFile(v)}`, diagram(v));
  console.log(`wrote ${A10_DIAGRAMS.length} diagrams to presenter/public/img/diagrams/`);
}
