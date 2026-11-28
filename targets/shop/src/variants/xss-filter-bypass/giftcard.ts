import type { Request, Router } from "express";
import { createStorefront } from "../../storefront.ts";
import { GIFT_AMOUNTS, Safe, giftcardPage, html, sek } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** What a mode makes of the message: markup for the card, or a refusal. */
export type Clean = (note: string) => Safe | "refused";

export const NOTE_MAX = 300;

const first = (req: Request, name: string): string => (typeof req.query[name] === "string" ? req.query[name] : "");

/**
 * The gift card designer: `giftcard?to=&note=&amount=` previews the card. Basic formatting (`<b>`,
 * `<i>`) is allowed in the message, so every mode has to do something with the message's HTML
 * (`clean`); the recipient is escaped in every mode, the amount is one of the fixed ones, and the
 * message is at most 300 characters.
 */
export function giftcardRouter(deps: ShopDeps, clean: Clean, csp?: string): Router {
  const sf = createStorefront(deps, { links: [{ href: "/giftcard", label: "Gift cards" }], ...(csp !== undefined ? { csp } : {}) });
  sf.router.get("/giftcard", (req, res) => {
    const page = (card?: Parameters<typeof giftcardPage>[1], message?: string) =>
      res.type("html").setHeader("cache-control", "no-store").send(giftcardPage(sf.nav(req), card, message));
    const note = first(req, "note");
    if (note === "") return void page();
    if (note.length > NOTE_MAX) return void page(undefined, `A message can have at most ${NOTE_MAX} characters.`);
    const asked = first(req, "amount");
    const amount = (GIFT_AMOUNTS as readonly string[]).includes(asked) ? asked : "500";
    const cleaned = clean(note);
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `gift note: ${note} → ${cleaned === "refused" ? "refused" : cleaned.value}` });
    if (cleaned === "refused") return void page(undefined, "Your message contains HTML we don't allow.");
    const to = first(req, "to").trim() || "you";
    page({ to: html`For ${to}`, note: cleaned, amount: sek(Number(amount)) });
  });
  return sf.router;
}
