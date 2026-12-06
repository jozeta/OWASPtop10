// A08 script-without-sri's shop (R4): the checkout, where Erik pays for his wool blanket with Fjordpay's card form,
// its confirmation, and the shop's cdn/ path in front of Fjordpay's CDN (the lab has no other origin for the browser,
// as A05's assets/ fronts the bucket). Ordinary, safe code, the same in every mode: what a mode decides is which
// Fjordpay scripts the page loads, with which integrity, and under which CSP (`CheckoutAssets`, in the mode files).
// The proxy's bounds are the lab's: GET only, the mode's two Fjordpay files, 64 KiB, 3 s, nothing passed on but the
// script. The shop never stores or traces a card number; the confirmation shows its last four digits.
import { createHash } from "node:crypto";
import { request } from "node:http";
import type { Request, Response, Router } from "express";
import { strictCsp } from "../../csp.ts";
import { createStorefront } from "../../storefront.ts";
import { QUIET, html, presenterOrigin, sek, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory, ShopDeps } from "../index.ts";

/** What a mode decides: the Fjordpay scripts the checkout loads, in order, and the page's CSP. */
export interface CheckoutAssets {
  scripts: { src: string; integrity?: string }[];
  csp: "default" | "strict";
}

/** Fjordpay's two files the cdn/ path passes on: `cdn/fjordpay/v2/<file>` → the CDN's `/<mode>/fjordpay/v2/<file>`. */
export const CDN_FILES = ["checkout.js", "card-form.js"] as const;
export const CDN_HOST = "cdn.fjordpay.example";
export const MAX_SCRIPT = 64 * 1024;
const TIMEOUT_MS = 3000;
const CDN_CSP = `default-src 'none'; sandbox; frame-ancestors ${presenterOrigin}`;

/** Erik's basket and delivery details, filled in as a returning customer's are. */
const ITEM = { name: "Wool blanket, fjord blue", price: 1290 };
const ERIK = { name: "Erik Lund", address: "Storgatan 12, 411 38 Göteborg" };
const PAY = "Pay 1 290 kr";
const CHECK = "Check the card number.";
const MAX_TEXT = 100;

/** The Luhn check every card number passes. */
export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v.slice(0, MAX_TEXT) : "";
};

const scriptTag = (s: CheckoutAssets["scripts"][number]) =>
  s.integrity ? html`<script src="${s.src}" integrity="${s.integrity}" crossorigin="anonymous" data-fjordpay></script>` : html`<script src="${s.src}" data-fjordpay></script>`;

function checkoutPage(nav: ShopNav, assets: CheckoutAssets, values: { name: string; address: string }, message?: string): string {
  return storefront(
    "Checkout",
    nav,
    html`<h1>Checkout</h1>
<p class="muted">${ITEM.name} · ${sek(ITEM.price)}</p>
<p class="alert" role="alert" data-pay-unavailable hidden>Card payments are unavailable right now.</p>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
<form method="post" action="checkout" class="stack-form compact-form" autocomplete="off" data-fjordpay>
<label>Name<input name="name" value="${values.name}" maxlength="${MAX_TEXT}" ${QUIET} required></label>
<label>Delivery address<input name="address" value="${values.address}" maxlength="${MAX_TEXT}" ${QUIET} required></label>
<label>Card number · Fjordpay<input name="cardnumber" inputmode="numeric" maxlength="23" ${QUIET} required></label>
<button type="submit">${PAY}</button>
</form>
<script src="/static/a08/checkout-page.js"></script>
${assets.scripts.map(scriptTag)}`,
  );
}

const confirmationPage = (nav: ShopNav, order: number, name: string, last4: string): string =>
  storefront(
    "Order confirmed",
    nav,
    html`<h1>Thank you, ${name.split(" ")[0] ?? name}!</h1>
<p>Order #${order} is confirmed: ${ITEM.name}, ${sek(ITEM.price)}, paid by card ending ${last4}.</p>
<p class="muted">We will email you when it ships.</p>`,
  );

/** The CDN's address (`CDN_URL`, `http://<host>[:<port>]`), or undefined when it is missing or not that. */
function cdnUrl(): URL | undefined {
  try {
    const u = new URL(process.env["CDN_URL"] ?? "");
    if (u.protocol !== "http:" || u.pathname !== "/" || u.search !== "" || u.username !== "" || u.password !== "") return undefined;
    return u;
  } catch {
    return undefined;
  }
}

/** GETs `path` from the CDN with Host cdn.fjordpay.example: the status and body, or an error word. TIMEOUT_MS bounds both
 * the whole fetch and any silence in it. */
function fromCdn(origin: URL, path: string): Promise<{ status: number; body: Buffer } | { error: "timed out" | "failed" | "too large" }> {
  return new Promise((done) => {
    const deadline = setTimeout(() => {
      req.destroy();
      resolve({ error: "timed out" });
    }, TIMEOUT_MS);
    const resolve = (answer: { status: number; body: Buffer } | { error: "timed out" | "failed" | "too large" }) => {
      clearTimeout(deadline);
      done(answer);
    };
    const req = request({ host: origin.hostname, port: origin.port || 80, path, method: "GET", headers: { host: CDN_HOST }, timeout: TIMEOUT_MS }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_SCRIPT) {
          req.destroy();
          resolve({ error: "too large" });
          return;
        }
        chunks.push(c);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 502, body: Buffer.concat(chunks) }));
      res.on("error", () => resolve({ error: "failed" }));
    });
    req.setTimeout(TIMEOUT_MS, () => {
      req.destroy();
      resolve({ error: "timed out" });
    });
    req.on("error", () => resolve({ error: "failed" }));
    req.end();
  });
}

export function checkoutShop(deps: ShopDeps, assets: CheckoutAssets): Router {
  const trace = (kind: "fetch" | "note", detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind, detail });
  let nextOrder = 2087;

  const serveCdn = async (file: string, res: Response) => {
    res.setHeader("Content-Security-Policy", CDN_CSP);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    const origin = cdnUrl();
    const path = `/${deps.mode}/fjordpay/v2/${file}`;
    const answer = origin ? await fromCdn(origin, path) : ({ error: "failed" } as const);
    if ("error" in answer || answer.status !== 200) {
      trace("fetch", `cdn: GET ${CDN_HOST}${path} → ${"error" in answer ? answer.error : answer.status}`);
      res.status(502).type("text").send("Bad gateway");
      return;
    }
    const sha = createHash("sha256").update(answer.body).digest("hex").slice(0, 12);
    trace("fetch", `cdn: GET ${CDN_HOST}${path} → 200, ${answer.body.length} bytes, sha256 ${sha}…`);
    res.status(200).type("text/javascript; charset=utf-8").send(answer.body);
  };

  const sf = createStorefront(deps, {
    landing: "checkout",
    ...(assets.csp === "strict" ? { csp: strictCsp(presenterOrigin) } : {}),
    extend(router, ctx) {
      // The brand and Shop links lead to the mode's base: here, the checkout.
      router.get("/", (_req, res) => res.redirect(303, `${ctx.base}/checkout`));
      for (const file of CDN_FILES) {
        router.get(`/cdn/fjordpay/v2/${file}`, (_req, res, next) => {
          serveCdn(file, res).catch(next);
        });
      }
    },
  });
  sf.router.get("/checkout", (req, res) => {
    res.type("html").setHeader("cache-control", "no-store");
    res.send(checkoutPage(sf.nav(req), assets, ERIK));
  });
  sf.router.post("/checkout", (req, res) => {
    const values = { name: field(req, "name").trim() || ERIK.name, address: field(req, "address").trim() || ERIK.address };
    const raw = typeof (req.body as Record<string, unknown> | undefined)?.["cardnumber"] === "string" ? ((req.body as Record<string, string>)["cardnumber"] ?? "") : "";
    const digits = raw.length <= 23 && /^[\d ]*$/.test(raw) ? raw.replace(/ /g, "") : "";
    res.type("html").setHeader("cache-control", "no-store");
    if (digits.length < 12 || digits.length > 19 || !luhn(digits)) {
      res.status(422).send(checkoutPage(sf.nav(req), assets, values, CHECK));
      return;
    }
    const order = nextOrder++;
    trace("note", `checkout: order #${order} paid by card ending ${digits.slice(-4)}`);
    res.send(confirmationPage(sf.nav(req), order, values.name, digits.slice(-4)));
  });
  return sf.router;
}

/** A mode's router: the shared checkout on that mode's Fjordpay scripts. */
export const withAssets =
  (assets: CheckoutAssets): ModeFactory =>
  (deps) =>
    checkoutShop(deps, assets);
