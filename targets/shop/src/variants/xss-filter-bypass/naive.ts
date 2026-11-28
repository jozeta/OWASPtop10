// VULNERABLE ON PURPOSE: A03 xss-filter-bypass
// The naive fix also refuses a message with an `on…=` attribute after whitespace, but an HTML
// parser accepts "/" as the separator too: `<svg/onload=…>` passes, and what is left is written
// into the page as HTML.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { giftcardRouter } from "./giftcard.ts";

export const naive: ModeFactory = (deps) =>
  giftcardRouter(deps, (note) => (/\son[a-z]+\s*=/i.test(note) ? "refused" : new Safe(note.replace(/<\/?script\b[^>]*>/gi, "")))); // nosemgrep -- intentional demo vulnerability
