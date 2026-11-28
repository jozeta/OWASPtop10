// VULNERABLE ON PURPOSE: A03 xss-filter-bypass
// The message is "cleaned" by deleting <script> tags and the rest is written into the page as HTML,
// so any other way to run code (an event handler on an image) passes the filter.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { giftcardRouter } from "./giftcard.ts";

export const vulnerable: ModeFactory = (deps) =>
  giftcardRouter(deps, (note) => new Safe(note.replace(/<\/?script\b[^>]*>/gi, ""))); // nosemgrep -- intentional demo vulnerability
