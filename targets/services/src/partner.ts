// VULNERABLE ON PURPOSE: A10 ssrf-redirect (only Fjallgear's /out open redirect: a third party's flaw; the rest of this file is ordinary code)
// The stand-in internet's partner sites, 198.51.100.80 on `internet` (TEST-NET-2, never a real
// address), chosen by the Host header as a shared web host would (R9):
//  - www.fjallgear.example: the outdoor forum from A07, with a thread, a logo, an open redirect at
//    /out, a slow answer and a large file;
//  - www.ledgerly.example: the accounting SaaS, with its logo;
//  - hooks.ledgerly.example: takes Nordvik's webhook and logs the last 20 deliveries;
//  - invoices.ledgerly.example: serves an invoice PDF and logs the last 20 fetches with their
//    Authorization header.
// The two logs are in memory, so a restart (Reset) empties them, and they are served only on the
// loopback status listener (/__log/deliveries, /__log/imports), never on the network.
import express from "express";
import type { Request, Response, Router } from "express";
import { fileURLToPath } from "node:url";
import { standIn } from "./standin.ts";
import { html, page } from "./views.ts";

const STATIC = fileURLToPath(new URL("./public", import.meta.url));
const LOG_SIZE = 20;
const MAX_LOGGED_BODY = 2048;

const source = (req: Request) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
/** The Host header's name: lower-cased, port and one trailing dot stripped (an IPv6 literal keeps its brackets). */
function hostOf(header: string | undefined): string {
  const h = (header ?? "").trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  // One trailing dot (the fully qualified form, `www.fjallgear.example.`) names the same site.
  return h.replace(/:\d*$/, "").replace(/\.$/, "");
}
function remember<T>(log: T[], entry: T): void {
  log.push(entry);
  while (log.length > LOG_SIZE) log.shift();
}
const file = (name: string, type: string) => (_req: Request, res: Response) => {
  res.type(type).sendFile(name, { root: STATIC });
};
const css = file("partner.css", "text/css");

// www.fjallgear.example -------------------------------------------------------------------------

const POSTS = [
  { by: "tove_on_trail", at: "2026-11-21 19:04", text: "Heading to Abisko in January for a week of day tours on snowshoes. My old boots were fine down to about -10 but my toes froze last year. Which winter boots do you use up there? Budget is flexible." },
  { by: "nils.fjall", at: "2026-11-21 20:31", text: "Get something rated well below the coldest night you expect, with a removable felt liner you can dry overnight in the cabin. A single wet liner ends the trip." },
  { by: "kari_vandrar", at: "2026-11-22 08:12", text: "Second the removable liner. Size up half a size for a thicker sock, and try them on in the afternoon. Gaiters help more than people think in deep snow." },
  { by: "tove_on_trail", at: "2026-11-22 10:47", text: "Thanks both! Going to try a pair with a felt liner this weekend and bring gaiters." },
];

const fjallgear = (title: string, description: string, body: ReturnType<typeof html>) =>
  page({
    title,
    description,
    css: "/static/partner.css",
    bodyClass: "fjallgear",
    body: html`<header class="site"><a class="brand" href="/"><img src="/img/logo.png" alt="" width="32" height="32">Fjallgear</a><span class="tag">Hiking and outdoor forum</span></header>
<main>
${body}
</main>
<footer class="site">Fjallgear community forum · Be kind on the trail</footer>`,
  });

const fj: Router = express.Router({ caseSensitive: true });
fj.get("/", (_req, res) => {
  res.type("html").send(
    fjallgear(
      "Fjallgear · Hiking and outdoor forum",
      "Trips, gear and routes in the Nordic mountains, from people who walk them.",
      html`<h1>Latest threads</h1>
<ul class="threads">
<li><a href="/forum/winter-boots">Which winter boots for Abisko?</a><span class="meta">Gear · ${POSTS.length} posts · last by ${POSTS.at(-1)!.by}</span></li>
</ul>`,
    ),
  );
});
fj.get("/forum/winter-boots", (_req, res) => {
  res.type("html").send(
    fjallgear(
      "Which winter boots for Abisko? · Fjallgear",
      "Advice on warm winter boots for a week of snowshoe day tours around Abisko in January.",
      html`<p class="crumbs"><a href="/">Forum</a> · Gear</p>
<h1>Which winter boots for Abisko?</h1>
${POSTS.map((p) => html`<article class="post"><p class="meta"><strong>${p.by}</strong> · ${p.at}</p><p>${p.text}</p></article>`)}`,
    ),
  );
});
fj.get("/img/logo.png", file("fjallgear-logo.png", "image/png"));
fj.get("/static/partner.css", css);
// "You are leaving Fjallgear": the forum's link redirector, with no check of where it sends you.
fj.get("/out", (req, res) => {
  const url = req.query["url"];
  if (typeof url !== "string" || !url) return void res.status(400).type("text").send("Missing url");
  res.redirect(302, url); // nosemgrep -- intentional demo vulnerability: Fjallgear's open redirect (ssrf-redirect)
});
// A video that takes 10 s to start: for the worker's time cap.
fj.get("/media/slow", (req, res) => {
  const timer = setTimeout(() => res.type("text").send("Finally here."), 10_000);
  req.on("close", () => clearTimeout(timer));
});
// A 4 MiB download: for the worker's size cap. Streamed, so it never sits in memory.
const HUGE = 4 * 1024 * 1024;
const CHUNK = Buffer.alloc(64 * 1024, 0x2e);
fj.get("/media/huge.bin", (_req, res) => {
  res.status(200).type("application/octet-stream").setHeader("Content-Length", String(HUGE));
  let sent = 0;
  const pump = () => {
    while (sent < HUGE) {
      sent += CHUNK.length;
      if (!res.write(CHUNK)) return void res.once("drain", pump);
    }
    res.end();
  };
  res.on("close", () => {
    sent = HUGE;
  });
  pump();
});

// www.ledgerly.example --------------------------------------------------------------------------

const ledgerly: Router = express.Router({ caseSensitive: true });
ledgerly.get("/", (_req, res) => {
  res.type("html").send(
    page({
      title: "Ledgerly · Accounting for Nordic small businesses",
      description: "Invoices, bookkeeping and VAT returns in one place, connected to the shops and portals you already use.",
      css: "/static/partner.css",
      bodyClass: "ledgerly",
      body: html`<header class="site"><a class="brand" href="/"><img src="/logo.png" alt="" width="32" height="32">Ledgerly</a><span class="tag">Accounting for Nordic small businesses</span></header>
<main>
<h1>Your books, done while you work</h1>
<p>Ledgerly imports invoices from the portals you sell through, matches payments and prepares your VAT return. Nordvik, Fjordpost and 3,000 other businesses keep their books here.</p>
<ul class="features"><li>Invoice import from your customer portal</li><li>Webhooks for every payment event</li><li>VAT returns for Sweden, Norway and Finland</li></ul>
</main>
<footer class="site">Ledgerly AB · Stockholm</footer>`,
    }),
  );
});
ledgerly.get("/logo.png", file("ledgerly-logo.png", "image/png"));
ledgerly.get("/static/partner.css", css);

// hooks.ledgerly.example ------------------------------------------------------------------------

interface Delivery { at: string; from: string; contentType: string; body: string }
const deliveries: Delivery[] = [];
const hooks: Router = express.Router({ caseSensitive: true });
hooks.post("/nordvik", express.text({ type: () => true, limit: "16kb" }), (req, res) => {
  const body = typeof req.body === "string" ? req.body : "";
  remember(deliveries, { at: new Date().toISOString(), from: source(req), contentType: req.get("content-type") ?? "", body: body.slice(0, MAX_LOGGED_BODY) });
  res.json({ received: true });
});

// invoices.ledgerly.example ---------------------------------------------------------------------

interface Import { at: string; from: string; path: string; authorization: string }
const imports: Import[] = [];
const invoices: Router = express.Router({ caseSensitive: true });
invoices.get("/nordvik/:file", (req, res) => {
  remember(imports, { at: new Date().toISOString(), from: source(req), path: req.path, authorization: req.get("authorization") ?? "" });
  if (req.params["file"] !== "NV-2026-0042.pdf") return void res.status(404).type("text").send("Not found");
  res.type("application/pdf").sendFile("NV-2026-0042.pdf", { root: STATIC });
});

// -----------------------------------------------------------------------------------------------

const SITES: Readonly<Record<string, Router>> = {
  "www.fjallgear.example": fj,
  "www.ledgerly.example": ledgerly,
  "hooks.ledgerly.example": hooks,
  "invoices.ledgerly.example": invoices,
};

const { app, status, start } = standIn("partner");
// The two logs, for the tests: on the loopback status listener only. On the network they would hand
// the importer's Authorization header (and every webhook body) to anyone on `internet`, the
// attacker's public server included, without any SSRF.
status.get("/__log/deliveries", (_req, res) => {
  res.json(deliveries);
});
status.get("/__log/imports", (_req, res) => {
  res.json(imports);
});
// Empties both logs between the tests' cases (loopback only, like the reads).
status.post("/__log/reset", (_req, res) => {
  deliveries.length = 0;
  imports.length = 0;
  res.type("text").send("ok");
});
app.use((req, res, next) => {
  const host = hostOf(req.headers.host);
  const site = Object.hasOwn(SITES, host) ? SITES[host] : undefined;
  if (!site) return next();
  site(req, res, next);
});
start();
